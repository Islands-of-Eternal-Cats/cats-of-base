// Место на карте штаба: участок, заражённый гекс, логово, База — и что там есть.

import {
  blightArea,
  blightCells,
  lairLull,
  lairs,
  lastSnap,
  meta,
  missionsOut,
  raids,
  sites,
} from "../state.js";
import {
  cardNode,
  goAim,
  mapGo,
  mapPick,
  mapSpot,
  raidDone,
  raidShared,
  setMapSpot,
} from "./state.js";
import {
  aimedRaid,
  atHome,
  fieldOfNode,
  hasGoers,
  hiddenRaid,
  raidKey,
  ruledByOther,
  sceneRaid,
  shownRaid,
} from "./raids.js";
import { hoursText, plural, spanText } from "../ui/text.js";
import { missionLabel, nodeAt } from "../labels.js";

// Подпись, координаты и соседей вид берёт из палитры (`meta.sites`), состояние
// очага — из снимка (`snap.sites`). Прогноз («станет ступенью 3 через 240»,
// «расползётся на Старые шахты») считает **ядро** и везёт тегом `step`: второй
// экземпляр этой арифметики в JS однажды покажет стрелку не туда, куда сядет
// очаг, — тот же довод, что у `MissionSnap::phase` (§12.168).

// Индекс участка по имени из рулсета. Имена ходят только в палитре: у заказа в
// `meta.missions[i].site` лежит строка, а всё остальное считается индексом.
export function siteIndexOf(id) {
  if (!id) return -1;
  return (meta?.sites ?? []).findIndex((s) => s.id === id);
}

export function siteLabel(i) {
  const s = (meta?.sites ?? [])[i];
  return s ? s.label || s.id : "";
}

function blightLabel(i) {
  const b = (meta?.blights ?? [])[i];
  return b ? b.label || b.id : "";
}

// Что на участке — одной строкой: порода и ступень. Ступень называется всегда,
// в том числе первая: «Биозаражение» без числа не отвечает на «насколько
// поздно», а это и есть цена промедления (§12.198).
function blightWords(i) {
  const st = sites[i];
  if (!st || st.blight == null) return "";
  return `${blightLabel(st.blight)} · ступень ${st.stage} из ${st.top}`;
}

// Причина отказа у заказа, стоящего на заражённом участке.
export function siteWhy(id) {
  const i = siteIndexOf(id);
  const what = blightWords(i);
  return `${siteLabel(i)}${what ? ` — ${what}` : ""}`;
}

// Прогноз участка словом. Тег считает ядро, здесь только называем: «grow» —
// поднимется ступенью, «spread» — корень заразит участок (какой — `step_to`),
// «creep» — подползёт на соседний гекс, никого не задев (§12.494, §12.496),
// «held» — расти и ползти некуда.
function stepWords(i) {
  const st = sites[i];
  if (!st || !st.step) return "";
  if (st.step === "held") return "дальше некуда — расти и ползти некуда";
  if (st.step === "spread") {
    const names = (st.step_to ?? []).map((j) => `«${siteLabel(j)}»`).join(", ");
    return `через ${st.step_in} расползётся на ${names}`;
  }
  if (st.step === "creep") {
    // Следующий гекс — сама база (§12.497): это не «соседний гекс», а вход.
    const to = st.step_path?.[1];
    const home = meta?.outskirts?.home ?? [0, 0];
    if (to && to[0] === home[0] && to[1] === home[1])
      return `через ${st.step_in} очаг зарастит вход базы`;
    return `через ${st.step_in} очаг расползётся на соседний гекс`;
  }
  return `через ${st.step_in} станет ступенью ${st.stage + 1}`;
}

// Участок, на гексе которого стоит выбор «Дойти сюда» (§12.565); `-1` — гекс пуст.
export function goSite() {
  const aim = goAim();
  return aim
    ? (meta?.sites ?? []).findIndex((s) => s.at[0] === aim[0] && s.at[1] === aim[1])
    : -1;
}

export const homeHex = () => meta?.outskirts?.home ?? [0, 0];

export const sameHex = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

// Что стоит на гексе. **Место на карте — это гекс** (§12.583): участок, логово,
// очаг, База и пустой гекс отличаются только тем, что здесь нашлось. Выбор,
// подсказка, заказы и занятость спрашивают место отсюда, а не по его виду.
// `code` — ключ цели для зачистки и логова; у «?» его нет: цели там ещё нет.
export function placeAt(hex) {
  if (!hex) return null;
  const at = (o) => sameHex(o.at, hex);
  const home = sameHex(hex, homeHex());
  const site = home ? -1 : (meta?.sites ?? []).findIndex(at);
  const cell = home ? null : (blightCells.find(at) ?? null);
  const lair = home ? null : (shownLairs().find(at) ?? null);
  const code =
    sites[site]?.code ?? cell?.code ?? (lair?.known ? lair.code : -1);
  return { hex, home, site, cell, lair, code };
}

// Гекс по ключу цели; `null` — цели на карте уже нет.
export function hexOfCode(code) {
  if (!(code >= 0)) return null;
  const site = sites.findIndex((st) => st.code === code);
  return (
    (lairAt(code) ?? cellOf(code))?.at ?? meta?.sites?.[site]?.at ?? null
  );
}

// Гекс выбранного места — чем бы оно ни было. По нему ядро считает путь отряда
// (§12.581). `null` — не выбрано ничего.
export function pickedHex() {
  if (atHome()) return homeHex();
  if (mapSpot >= 0) return hexOfCode(mapSpot);
  if (mapPick >= 0) return meta?.sites?.[mapPick]?.at ?? null;
  return goAim();
}

// Где стоит заказ: гекс его места или первой цели; `null` — нигде.
export function hexOfRaid(i) {
  const m = meta?.missions?.[i];
  if (!m) return null;
  if (m.nearby || m.home) return homeHex();
  if (m.site) return meta?.sites?.[siteIndexOf(m.site)]?.at ?? null;
  return aimedRaid(i) ? hexOfCode(raids[i]?.targets?.[0] ?? -1) : null;
}

// Стоит ли заказ на этом гексе. `trip` — выбранный отряд снаружи: «Пошарить
// рядом» ему у Базы не предлагают (§12.559; ворота — в ядре, `field_gate`).
export function raidHere(i, hex, trip = null) {
  const m = meta?.missions?.[i];
  const p = placeAt(hex);
  if (!m || !p) return false;
  if (m.nearby) return p.home && !trip?.field;
  if (m.home) return p.home;
  if (m.site) return p.site >= 0 && siteIndexOf(m.site) === p.site;
  // Цели считает **ядро** (`RaidSnap::targets`, инвариант 14).
  if (aimedRaid(i))
    return p.code >= 0 && (raids[i]?.targets ?? []).includes(p.code);
  // Без места — вылазка за своим: у Базы и там, где держат пленного.
  return p.home || (p.site >= 0 && heldAt(p.site));
}

const heldAt = (site) =>
  (lastSnap?.entities ?? []).some((e) => e.captive && e.held_at === site);

// Есть ли на гексе задания: выбираем их, а не «Дойти сюда» (§12.558). «?» логова
// — не задание: к нему идут на разведку.
export const hasTasks = (hex) =>
  (meta?.missions ?? []).some((_, i) => shownRaid(i) && raidHere(i, hex));

// Идёт ли вылазка на этот гекс или работает на нём.
export function tripAt(m, hex) {
  const p = placeAt(hex);
  if (!p || sceneRaid(m) || (m.field?.live && m.field.goal !== "work"))
    return false;
  // Отработали и ушли: на месте их нет, а заказ свободен (§12.563).
  if (raidDone(m)) return false;
  const def = meta?.missions?.[m.def];
  if (p.home) return !!(def?.nearby || def?.home);
  if (p.site >= 0) return m.site === p.site;
  return p.code >= 0 && m.spot === p.code;
}

// Занят ли заказ на этом гексе другой вылазкой (§12.389, §12.486): у зачистки и
// логова занята только эта цель.
function raidTaken(i, hex) {
  const key = raidKey(i, targetAt(i, hex));
  return missionsOut.some(
    (t) => t.def === i && !raidDone(t) && raidKey(i, t.spot) === key,
  );
}

// Заказы гекса, которые предложит карточка, — одно выражение на неё и на
// подсказку Shift. Занятый стоит, только если на нём работают вместе
// (§12.564), и тому, кого там ещё нет.
export function openOrders(hex, node, trip) {
  const joins = (trip || hasGoers(node)) && !(trip && tripAt(trip, hex));
  return (meta?.missions ?? [])
    .map((_, i) => i)
    .filter(
      (i) =>
        raidHere(i, hex, trip) &&
        shownRaid(i) &&
        !ruledByOther(i, node) &&
        (!raidTaken(i, hex) || (joins && raidShared(i))),
    );
}

// Подсказка места, какое бы оно ни было: что там, если имени на карте нет, и что
// сделает Shift, пока есть кому идти (§12.560).
export function placeTip(hex) {
  const p = placeAt(hex);
  const words = p.site < 0 && !p.lair ? cellWords(p.cell) : "";
  return [words, rushTip(p)].filter(Boolean).join(" · ");
}

function rushTip({ hex, home, site }) {
  const node = cardNode;
  const trip = fieldOfNode(node);
  if (!node || (!trip && (node.busy || !hasGoers(node)))) return "";
  if (trip && home) return "Shift — сразу домой";
  if (hasTasks(hex)) {
    // Имени неразведанного места подсказка не выдаёт (§12.320).
    if (sites[site]?.met === false) return "";
    const open = openOrders(hex, node, trip);
    return open.length === 1 ? `Shift — сразу: ${missionLabel(open[0])}` : "";
  }
  return "Дойти сюда; Shift — сразу";
}

// Есть ли на участке дело: заказ (закрытый доверием тоже), отряд в деле или
// пленный. Дела нет — место выбирается гексом под «Дойти сюда» (§12.565).
export function siteBusy(i) {
  return (
    (meta?.missions ?? []).some((_, k) => !hiddenRaid(k) && raidHere(k, meta.sites[i].at)) ||
    missionsOut.some(
      (m) =>
        m.site === i &&
        !raidDone(m) &&
        !(m.field?.live && m.field.goal !== "work"),
    ) ||
    heldAt(i)
  );
}

// Какой участок выбран прямо сейчас; `-1` — никакого (§12.553). Одно выражение на
// карту, на кнопку заказа и на прокрутку — иначе кружок подсветится один, а
// отряд уйдёт на другой.
export function pickedSite() {
  return mapPick;
}

// Зарос ли вход (§12.497): гекс базы в области очагов, которую считает ядро.
export function entranceOvergrown() {
  const home = meta?.outskirts?.home ?? [0, 0];
  return blightArea.some((c) => c[0] === home[0] && c[1] === home[1]);
}

// Имя заказа на заросший вход (§12.497) — из палитры, а не строкой в коде.
export function entranceLabel() {
  return (meta?.missions ?? []).find((m) => m.home)?.label ?? "Расчистить вход";
}

// Цель зачистки, выбранная игроком на карте (§12.199): выбранный участок, если
// на нём и правда горит нужная порода. Иначе `null` — и кнопка гаснет с
// причиной словом, а не отправляет отряд туда, куда игрок не показывал.
//
// Список целей считает **ядро** (`RaidSnap::targets`) — тем же выражением,
// каким заявка выберет цель, — здесь только сверяемся с выбором (инвариант 14).
//
// С §12.495 цель — **гекс**, ключом из ядра: выбранный красный гекс без
// участка (`mapSpot`) или гекс выбранного участка (`SiteSnap::code`).
export const pickedTarget = (def) => targetAt(def, pickedHex());

function targetAt(def, hex) {
  const targets = raids[def]?.targets ?? [];
  // Зачистка входа (§12.497): цель у неё одна — гекс базы, и выбирать её на
  // карте незачем: заказ стоит у самой базы.
  if (meta?.missions?.[def]?.home) return targets[0] ?? null;
  const at = placeAt(hex)?.code ?? -1;
  return targets.includes(at) ? at : null;
}

// Заказ на логова — из палитры; `-1` — в рулсете его нет.
export function huntDef() {
  return (meta?.missions ?? []).findIndex((m) => m.hunts);
}

// Логова, которые уже показываем: до открытия заказа известностью карта о
// рейдерах молчит — брать их ещё не с кем.
export function shownLairs() {
  return raids[huntDef()]?.unlocked ? lairs : [];
}

export function lairAt(code) {
  return shownLairs().find((l) => l.code === code) ?? null;
}

function lairRank(rank) {
  return meta?.lairs?.ranks?.[rank - 1] ?? null;
}

export function lairLabel(l) {
  return l.known ? (lairRank(l.rank)?.label ?? "Логово") : "Видели рейдеров";
}

// Стоянка логова в палитре: по ней помечена новость «видели рейдеров».
export function lairCamp(l) {
  return (meta?.lairs?.camps ?? []).findIndex(
    (c) => c[0] === l.at[0] && c[1] === l.at[1],
  );
}

// Что логово сделает дальше — словом; шаг и срок считает ядро
// (`LairSnap::step`, `step_in`).
function lairStepWords(l) {
  if (l.held) return "гекс зарос: логово замерло, пока его не выжгут";
  if (
    missionsOut.some(
      (m) => m.def === huntDef() && m.spot === l.code && m.phase === "work",
    )
  )
    return "отряд уже на месте — логово не растёт";
  if (l.step === "grow") {
    const next = lairRank(l.rank + 1)?.label;
    return `через ${spanText(l.step_in)} ${next ? `станет: ${next}` : "вырастет"}`;
  }
  if (l.step === "send") return `через ${spanText(l.step_in)} вышлет новый дозор`;
  // Часы стоят по одной из двух причин, и обе чинит разгром (§12.53).
  return lairs.length >= (meta?.lairs?.max ?? 0)
    ? `новых дозоров не высылает: логов на карте уже ${lairs.length}`
    : "новых дозоров не высылает: садиться им негде";
}

// Затишье (§12.552): пустая от рейдеров карта иначе читалась бы как «больше их
// не будет». Пока логова стоят, срок уже назван у лагеря.
function lullLine() {
  return !shownLairs().length && lairLull > 0 && raids[huntDef()]?.unlocked
    ? `рейдеров не видно: затишье ещё ${spanText(lairLull)}`
    : "";
}

// Заказ глазами цели: у логова сложность, добыча и награда — по ступени, как в
// `lairs::ranked`; исход и сроки по-прежнему считает ядро.
export function rankedDef(i, spot) {
  const def = (meta.missions ?? [])[i] ?? {};
  const l = def.hunts && spot != null ? lairAt(spot) : null;
  const rank = l?.known ? lairRank(l.rank) : null;
  if (!rank) return def;
  const { danger, loot, fame, standing } = rank;
  return { ...def, danger, loot, fame, standing };
}

// Заражённый гекс по ключу цели; `null` — гекс не горит.
export function cellOf(code) {
  return blightCells.find((c) => c.code === code) ?? null;
}

// Гекс очага словом (§12.495): корень или край, ступень, отрезан ли.
export function cellWords(c) {
  if (!c) return "";
  const kind = c.root
    ? "корень очага"
    : c.cut
      ? "край без корня — угасает"
      : "край очага";
  return `${blightLabel(c.blight)} · ${kind} · ступень ${c.stage}`;
}

// Сколько ещё лежит на участке (§12.546): запас открытого заказа, который здесь
// стоит. `null` — считать нечего или заказ игроку ещё не показан.
function siteReserve(site) {
  const k = (meta?.missions ?? []).findIndex(
    (m, i) => m.reserve > 0 && raidHere(i, meta.sites[site].at),
  );
  return k >= 0 && raids[k]?.unlocked ? raids[k].reserve : null;
}

// Участок, где у отряда дело (§12.318): цель идущей вылазки — она заморожена в
// заявке (§12.22) и едет из ядра (`MissionSnap::site`), — иначе участок заказа
// его правила автовылазки (§12.294) — тем же выражением, каким правило метится
// на карте: у зачистки цель выбирают при отправке (§12.199), и заранее места
// у неё нет. `-1` — дела нет, и выбор на карте не трогают.
export function nodeSite(x, y) {
  const m = missionsOut.find((o) => o.x === x && o.y === y);
  if (m) return m.site ?? -1;
  const auto = nodeAt(x, y)?.auto ?? -1;
  if (auto < 0) return -1;
  return siteIndexOf(meta?.missions?.[auto]?.site) ?? -1;
}

// Что происходит на участке — одной строкой (§12.198, §12.546): очаг и его
// следующий шаг или остаток места. Всё из ядра. Пусто — сказать нечего.
function siteAbout(i) {
  const st = sites[i] ?? {};
  if (st.met === false) return "";
  if (st.blight != null) return [blightWords(i), stepWords(i)].filter(Boolean).join(" · ");
  const rest = siteReserve(i);
  if (rest && !rest.share)
    return rest.next > 0 ? `наберётся через ${hoursText(rest.next)}` : "вычищено";
  return "";
}

// Вторая строка подписи участка: дело места, остаток или счёт заказов.
export function siteLine(i) {
  if (sites[i]?.met === false) return "";
  const rest = siteReserve(i);
  if (sites[i]?.blight == null && rest?.share > 0) return `лежит ${rest.share} %`;
  const n = (meta?.missions ?? []).filter(
    (_, k) => shownRaid(k) && raidHere(k, meta.sites[i].at),
  ).length;
  return (
    siteAbout(i) || (n ? plural(n, "заказ", "заказа", "заказов") : "заказов нет")
  );
}

// Выбранное на карте место словом — шапка карточки: где это и что там сейчас.
// `null` — не выбрано ничего.
export function pickedPlace() {
  if (atHome())
    return {
      name: "База",
      about: entranceOvergrown()
        ? `вход зарос — «${entranceLabel()}»`
        : "",
      tip: lullLine(),
    };
  if (goAim()) {
    const seen = shownLairs().find(
      (l) => l.at[0] === mapGo[0] && l.at[1] === mapGo[1],
    );
    if (seen)
      return { name: lairLabel(seen), about: `${hoursText(seen.seen)} назад` };
    const i = goSite();
    if (i < 0) return { name: "Гекс", about: "" };
    return sites[i]?.met === false
      ? { name: "Неизвестное место", about: "" }
      : { name: siteLabel(i), about: siteAbout(i) };
  }
  if (mapSpot >= 0) {
    const l = lairAt(mapSpot);
    if (l) return { name: lairLabel(l), about: lairStepWords(l) };
    // Выжгли, пока смотрели, — выбор снимается сам.
    const c = cellOf(mapSpot);
    if (!c) {
      setMapSpot(-1);
      return null;
    }
    return { name: c.root ? "Корень очага" : "Гекс очага", about: cellWords(c) };
  }
  const i = pickedSite();
  return i >= 0 ? { name: siteLabel(i), about: siteAbout(i) } : null;
}
