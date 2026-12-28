// Выбор места на карте штаба.

import { meta, missionsOut, raids, sites } from "../state.js";
import {
  cardNode,
  goAimSent,
  mapGo,
  mapHome,
  mapPick,
  mapSpot,
  nearbyPick,
  raidDone,
  raidShared,
  raidUi,
  setGoAimSent,
  setMapGo,
  setMapHome,
  setMapPick,
  setMapSpot,
} from "./state.js";
import {
  aimedRaid,
  atHome,
  fieldOfNode,
  goneRaid,
  hiddenRaid,
  ruledByOther,
  sceneRaid,
  shownRaid,
  untrustedRaid,
} from "./raids.js";
import {
  cellOf,
  raidAtSite,
  siteIndexOf,
  siteOfRaid,
  tasksAt,
} from "./places.js";
import { renderRaidWindow } from "./window.js";
import { missionLabel } from "../labels.js";
import { readNews } from "../news.js";
import { worker } from "../command.js";

// Навести карту на место вылазки: её гекс, участок или База. Идут домой — места
// у них нет: оттуда уже ушли (§12.562).
export function aimTrip(m) {
  dropMapPick();
  if (m.phase === "back") return;
  if (m.field?.live && m.field.goal !== "work") return;
  if (m.site >= 0) setMapPick(m.site);
  else if (m.spot >= 0) setMapSpot(m.spot);
  else if (meta?.missions?.[m.def]?.nearby) setMapHome(true);
}

// Идёт ли вылазка на выбранное место.
export function tripPicked(m) {
  if (sceneRaid(m) || (m.field?.live && m.field.goal !== "work")) return false;
  // Отработали и ушли: на месте их нет, а заказ свободен (§12.563).
  if (raidDone(m)) return false;
  if (mapSpot >= 0) return m.spot === mapSpot;
  if (mapPick >= 0) return m.site === mapPick;
  return atHome() && !!meta?.missions?.[m.def]?.nearby;
}

// Какая карточка отвечает за этот участок. У горящего это **зачистка**: там
// стоит кнопка, ради которой в карту и смотрят; у чистого — его собственный
// заказ. `null` — карточки нет вовсе (участок без заказов и без очага).
function cardForSite(i) {
  const st = sites[i] ?? {};
  const list = meta?.missions ?? [];
  if (st.blight != null) {
    const cure = list.findIndex(
      (m) =>
        m.cleanses && (raids[list.indexOf(m)]?.targets ?? []).includes(st.code),
    );
    if (cure >= 0) return cure;
  }
  const own = list.findIndex(
    (m, k) => m.site && siteIndexOf(m.site) === i && !goneRaid(k),
  );
  return own >= 0 ? own : null;
}

// Прокрутить колонку заказов к карточке выбранного участка. Прокрутка законна
// ровно потому, что колонка строится один раз и живёт узлами (§12.118): её
// `scrollTop` никто не отматывает.
export function scrollToSiteCard(i) {
  const def = cardForSite(i);
  if (def == null || !raidUi) return;
  const el = raidUi.cardEls.get(String(def));
  if (el && !el.hidden) el.scrollIntoView({ block: "nearest" });
}

// Навести карту на заказ — откуда бы ни пришли: участок или гекс цели.
export function aimRaid(i) {
  // «Пошарить рядом» стоит у Базы, участка у него нет (§12.349).
  if (meta?.missions?.[i]?.nearby) {
    setMapHome(true);
    return;
  }
  const at = siteOfRaid(i);
  const spot = at < 0 && aimedRaid(i) ? (raids[i]?.targets?.[0] ?? -1) : -1;
  if (at < 0 && spot < 0) return;
  setMapPick(at);
  setMapSpot(spot);
  setMapHome(false);
  setMapGo(null);
}

// Навести карту на логово: раскрытое — цель заказа, метка «?» — гекс под
// «Дойти сюда». Заражённое берёт на себя красный гекс.
export function aimLair(l) {
  setMapPick(-1);
  setMapHome(false);
  const cell = l.known || !!cellOf(l.code);
  setMapSpot(cell ? l.code : -1);
  setMapGo(cell ? null : l.at);
}

// Снять выбор на карте штаба (§12.512): ни участка, ни гекса, ни Базы.
export function clearMapPick() {
  dropMapPick();
  renderRaidWindow();
}

export function dropMapPick() {
  setMapPick(-1);
  setMapSpot(-1);
  setMapHome(false);
  setMapGo(null);
}

// Выбрать задания гекса. `false` — выбирать нечего; Базу выбирает `aimGo`.
function aimTasks(hex) {
  const { site, code } = tasksAt(hex) ?? {};
  if (site !== undefined) {
    pickSite(site);
    return true;
  }
  if (code === undefined) return false;
  if (mapSpot === code) {
    clearMapPick();
    return true;
  }
  setMapPick(-1);
  setMapSpot(code);
  setMapHome(false);
  setMapGo(null);
  renderRaidWindow();
  return true;
}

// Shift + клик по карте — отправить сразу (§12.560): место выбирается обычным
// кликом, а карточка нажимает свою же кнопку. Второй дороги в поле нет, и отказы
// те же. Решать есть что — карточка остаётся: заданий несколько, идти нельзя,
// прогноз неполный или есть предупреждение.
let rushTill = 0;

export function rushMap() {
  dropMapPick();
  rushTill = performance.now() + 2000;
}

export function settleRush() {
  if (!rushTill) return;
  const late = performance.now() > rushTill;
  const keys = [...raidUi.cardEls.keys()];
  const orders = keys.filter((k) => /^\d+$/.test(k));
  const el = raidUi.cardEls.get(orders[0] ?? "go");
  const go = el?.querySelector("button.card-go");
  // Прогноз «Дойти сюда» ядро считает к следующему снимку.
  if (el && !go && !orders.length && !late) return;
  rushTill = 0;
  if (orders.length > 1 || !go?.classList.contains("on")) return;
  if (el.querySelector(".card-verdict.bad, .card-warn")) return;
  for (const type of ["mousedown", "mouseup"])
    go.dispatchEvent(new MouseEvent(type, { bubbles: true }));
}

// Что сделает Shift у места — подсказкой, пока есть кому идти.
export function rushTip(here) {
  const node = cardNode;
  const out = fieldOfNode(node);
  const size = node?.nearby ? nearbyPick.size : (node?.crew?.length ?? 0);
  if (!node || (!out && (node.busy || !size))) return "";
  const open = (meta?.missions ?? [])
    .map((_, i) => i)
    .filter(
      (i) =>
        here(i) &&
        !hiddenRaid(i) &&
        !untrustedRaid(i) &&
        !ruledByOther(i, node) &&
        (raidShared(i) ||
          !missionsOut.some((m) => m.def === i && !raidDone(m))),
    );
  return open.length === 1 ? `Shift — сразу: ${missionLabel(open[0])}` : "";
}

// Выбрать участок: клик по значку или по его гексу с заданиями.
export function pickSite(i) {
  // Повторный клик по выбранному участку снимает выбор (§12.512).
  if (mapPick === i && mapSpot < 0 && !mapHome) {
    clearMapPick();
    return;
  }
  // Выбор отряда и отметки свободных котов участок не трогает (§12.488):
  // смотреть карту — осмотр, а не отказ от состава.
  setMapPick(i);
  setMapSpot(-1);
  setMapHome(false);
  setMapGo(null);
  readNews(
    "raid",
    (meta?.missions ?? [])
      .map((_, k) => k)
      .filter((k) => shownRaid(k) && raidAtSite(k, i)),
  );
  renderRaidWindow();
  scrollToSiteCard(i);
}

// Выбрать гекс под «Дойти сюда» (§12.509): осмотр, мимо `sendAction`.
export function aimGo(hex) {
  const home = meta?.outskirts?.home ?? [0, 0];
  // Повторный клик по выбранному гексу снимает выбор (§12.512).
  if (mapGo && mapGo[0] === hex[0] && mapGo[1] === hex[1]) {
    clearMapPick();
    return;
  }
  if (aimTasks(hex)) return;
  setMapGo(hex);
  setMapPick(-1);
  setMapSpot(-1);
  setMapHome(hex[0] === home[0] && hex[1] === home[1]);
  renderRaidWindow();
}

export function syncGoAim(aim) {
  const key = aim ? aim.join(",") : "";
  if (key === goAimSent) return;
  setGoAimSent(key);
  worker.postMessage(
    aim
      ? { type: "setGoAim", x: aim[0], y: aim[1], q: aim[2], r: aim[3] }
      : { type: "setGoAim" },
  );
}
