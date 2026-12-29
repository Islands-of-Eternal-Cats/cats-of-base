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
  veins,
} from "../state.js";
import { cardNode, pickedHex, raidDone, raidShared } from "./state.js";
import {
  aimedRaid,
  fieldOfNode,
  hasGoers,
  hiddenRaid,
  onTask,
  raidKey,
  ruledByOther,
  sceneRaid,
  shownRaid,
} from "./raids.js";
import { hoursText, plural, spanText } from "../ui/text.js";
import { missionLabel } from "../labels.js";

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
    if (sameHex(to, homeHex()))
      return `через ${st.step_in} очаг зарастит вход базы`;
    return `через ${st.step_in} очаг расползётся на соседний гекс`;
  }
  return `через ${st.step_in} станет ступенью ${st.stage + 1}`;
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
  const vein = home ? null : (veins.find(at) ?? null);
  const code =
    sites[site]?.code ??
    cell?.code ??
    vein?.code ??
    (lair?.known ? lair.code : -1);
  return { hex, home, site, cell, lair, vein, code };
}

// Гекс по ключу цели; `null` — цели на карте уже нет.
export function hexOfCode(code) {
  if (!(code >= 0)) return null;
  const site = sites.findIndex((st) => st.code === code);
  return (
    (lairAt(code) ?? veinAt(code) ?? cellOf(code))?.at ?? meta?.sites?.[site]?.at ?? null
  );
}

// Выбранный гекс, на котором дела нет: туда можно только дойти (§12.565) —
// пустой, «?» логова, тихий участок, порог Базы. Иначе `null`.
export function goAim() {
  const p = placeAt(pickedHex);
  if (!p) return null;
  const task = p.site >= 0 ? siteBusy(p.site) : p.code >= 0;
  return p.home || !task ? pickedHex : null;
}

// Где стоит заказ: гекс его места или первой цели; `null` — нигде.
export function hexOfRaid(i) {
  const m = meta?.missions?.[i];
  if (!m) return null;
  if (m.nearby || m.home) return homeHex();
  if (m.site) return meta?.sites?.[siteIndexOf(m.site)]?.at ?? null;
  return aimedRaid(i) ? hexOfCode(raids[i]?.targets?.[0] ?? -1) : null;
}

// Стоит ли заказ на этом гексе. `trip` — выбранный отряд в деле: ушедшему «Пошарить
// рядом» у Базы не предлагают (§12.559; ворота — в ядре, `field_gate`).
export function raidHere(i, hex, trip = null) {
  const m = meta?.missions?.[i];
  const p = placeAt(hex);
  if (!m || !p) return false;
  if (m.nearby) return p.home && !(trip?.field && trip.away);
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
  if (!p || sceneRaid(m) || !onTask(m)) return false;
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
  const words = p.site < 0 && !p.lair && !p.vein ? cellWords(p.cell) : "";
  return [words, rushTip(p)].filter(Boolean).join(" · ");
}

function rushTip({ hex, home, site }) {
  const node = cardNode;
  const trip = fieldOfNode(node);
  if (!node || (!trip && (node.busy || !hasGoers(node)))) return "";
  if (trip?.away && home) return "Shift — сразу домой";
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
  const { at } = meta.sites[i];
  return (
    meta.missions.some((_, k) => !hiddenRaid(k) && raidHere(k, at)) ||
    missionsOut.some((m) => tripAt(m, at)) ||
    heldAt(i)
  );
}

// Зарос ли вход (§12.497): гекс базы в области очагов, которую считает ядро.
export function entranceOvergrown() {
  return blightArea.some((c) => sameHex(c, homeHex()));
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
// участка или гекс выбранного участка (`SiteSnap::code`).
export const pickedTarget = (def) => targetAt(def, pickedHex);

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

// Жила по ключу цели (§12.620); `null` — её здесь нет.
export function veinAt(code) {
  return veins.find((v) => v.code === code) ?? null;
}

export function veinLabel(v) {
  return meta?.veins?.kinds?.[v.kind]?.label ?? "Жила";
}

// Имя того, на что идёт заказ с целью на гексе: логово или жила; пусто — ни то,
// ни другое.
export function targetLabel(code) {
  const l = lairAt(code);
  const v = veinAt(code);
  return l ? lairLabel(l) : v ? veinLabel(v) : "";
}

// Стоянка логова в палитре: по ней помечена новость «видели рейдеров».
export function lairCamp(l) {
  return (meta?.lairs?.camps ?? []).findIndex((c) => sameHex(c, l.at));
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

// Заказ глазами цели: у логова сложность, добыча и награда — по ступени, у жилы
// сложность и добыча — по породе, как в `lairs::ranked`; исход и сроки по-прежнему считает ядро.
export function rankedDef(i, spot) {
  const def = (meta.missions ?? [])[i] ?? {};
  const v = def.digs && spot != null ? veinAt(spot) : null;
  const kind = v && meta?.veins?.kinds?.[v.kind];
  if (kind) return { ...def, danger: kind.danger, loot: kind.loot };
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
  const p = placeAt(pickedHex);
  if (!p) return null;
  const { site, lair, vein, cell } = p;
  if (p.home)
    return {
      name: "База",
      about: entranceOvergrown() ? `вход зарос — «${entranceLabel()}»` : "",
      tip: lullLine(),
    };
  if (site >= 0)
    return sites[site]?.met === false
      ? { name: "Неизвестное место", about: "" }
      : { name: siteLabel(site), about: siteAbout(site) };
  if (lair)
    return {
      name: lairLabel(lair),
      about: lair.known ? lairStepWords(lair) : `${hoursText(lair.seen)} назад`,
    };
  if (vein)
    return {
      name: veinLabel(vein),
      about: vein.held ? "гекс зарос: жилу не взять, пока его не выжгут" : "",
    };
  if (cell)
    return { name: cell.root ? "Корень очага" : "Гекс очага", about: cellWords(cell) };
  return { name: "Гекс", about: "" };
}
