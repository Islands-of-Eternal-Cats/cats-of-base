// Выбор места на карте штаба.

import { meta } from "../state.js";
import {
  goAimSent,
  homeReport,
  lead,
  nearbyPick,
  pickedHex,
  raidUi,
  setGoAimSent,
  setLead,
  setPickedHex,
} from "./state.js";
import { shownRaid } from "./raids.js";
import {
  hexOfRaid,
  placeAt,
  raidHere,
  sameHex,
  tripAt,
} from "./places.js";
import { renderRaidWindow } from "./window.js";
import { endHomeReport } from "./map.js";
import { pickLead } from "./pick.js";
import { readNews } from "../news.js";
import { worker } from "../command.js";

// Идёт ли вылазка на выбранное место.
export const tripPicked = (m) => tripAt(m, pickedHex);

// Навести карту на заказ — откуда бы ни пришли.
export function aimRaid(i) {
  setPickedHex(hexOfRaid(i));
}

// Клик по месту: выбор, а не отправка — решает карточка (§12.509). Повторный
// снимает (§12.512). Отряд и отметки котов не трогает (§12.488). Заодно гаснут
// новости места: игрок пошёл смотреть именно его (§12.245).
export function pickPlace(hex) {
  if (sameHex(pickedHex, hex)) return clearMapPick();
  // Отряд, которому не приказать, место отпускает: идти туда не ему.
  if (lead?.trip != null) setLead(null);
  setPickedHex(hex);
  const { place } = placeAt(hex);
  if (place) for (const kind of ["place", "place_found"]) readNews(kind, [place.slot]);
  readNews(
    "raid",
    (meta?.missions ?? [])
      .map((_, k) => k)
      .filter((k) => shownRaid(k) && raidHere(k, hex)),
  );
  renderRaidWindow();
  raidUi?.cards.firstElementChild?.scrollIntoView({ block: "nearest" });
}

// Снять выбор на карте штаба (§12.512).
export function clearMapPick() {
  setPickedHex(null);
  renderRaidWindow();
}

// Шаг назад в штабе — один на Escape и «×» карточки (§12.709): сперва место, потом
// те, кто выбран. Снимать нечего — ничего и не делает: штаб он не закрывает.
export function stepBackInRaid() {
  if (homeReport) return endHomeReport();
  if (pickedHex) return clearMapPick();
  if (!lead && !nearbyPick.size) return;
  pickLead(null, true);
  renderRaidWindow();
}

// Shift + клик по карте — отправить сразу (§12.560): место выбирается обычным
// кликом, а карточка нажимает свою же кнопку. Второй дороги в поле нет, и отказы
// те же. Решать есть что — карточка остаётся: заданий несколько, идти нельзя,
// прогноз неполный или есть предупреждение.
let rushTill = 0;

export function rushMap() {
  setPickedHex(null);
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

// Кто выбран и, если место названо, гекс: `[x, y]` или `[x, y, q, r]`.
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
