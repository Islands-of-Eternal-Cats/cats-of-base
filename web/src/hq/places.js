// Место на карте штаба: участок, заражённый гекс, место из `places:`, База — и что там есть.

import {
  blightArea,
  blightCells,
  lastSnap,
  mapPlaces,
  meta,
  missionsOut,
  placeLulls,
  raids,
  sites,
} from "../state.js";
import { cardNode, pickedHex, raidDone, raidShared } from "./state.js";
import {
  aimedRaid,
  fieldOfNode,
  hasGoers,
  hiddenRaid,
  onTask,
  raidKey,
  sceneRaid,
  shownRaid,
} from "./raids.js";
import { hoursText, plural, spanText } from "../ui/text.js";
import { amountWord, missionLabel } from "../labels.js";

// Подпись, координаты и соседей вид берёт из палитры (`meta.sites`), состояние
// очага — из снимка (`snap.sites`). Прогноз («станет ступенью 3 через 240»,
// «расползётся на Старые шахты») считает **ядро** и везёт тегом `step`: второй
// экземпляр этой арифметики в JS однажды покажет стрелку не туда, куда сядет
// очаг, — тот же довод, что у `MissionSnap::phase` (§12.168).

// Цель заказа из палитры (§12.632): `target: { kind, id }`. Здесь — `id` цели нужного
// вида или пусто.
export const targetId = (def, kind) =>
  def?.target?.kind === kind ? (def.target.id ?? "") : "";

// Ведут вдоль дороги участка (§12.601): вещи здесь — плата в её конце, а не находка (§12.696).
export const paidAtEnd = (def) => {
  const id = targetId(def, "site");
  return !!id && !!(meta?.sites ?? []).find((s) => s.id === id)?.road?.length;
};

// Идут ли на очаг (§12.633); на какой, решает ядро (`RaidSnap::targets`).
export const onBlight = (def) =>
  ["blight", "entrance"].includes(def?.target?.kind);

const onEntrance = (def) => def?.target?.kind === "entrance";

// Идут за пленным (§12.40).
export const forCaptive = (def) => def?.target?.kind === "captive";

// Заказ у самой базы. Зеркало `MissionRule::nearby`.
export const nearBase = (def) =>
  ["base", "entrance"].includes(def?.target?.kind);

// Индекс участка по имени из рулсета. Имена ходят только в палитре: у цели заказа
// лежит строка, а всё остальное считается индексом.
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

// Слова очага (§12.633): у породы свои (`look` в палитре), пустое — общее отсюда.
// Ветки по имени породы здесь не заводить.
const BLIGHT_WORDS = {
  root: "корень очага",
  edge: "край очага",
  cut: "край без корня — угасает",
  creeps: "очаг расползётся на соседний гекс",
  reaches: "очаг зарастит вход базы",
  spreads: "расползётся на",
  entrance: "вход зарос",
  closes: "участок заражён:",
  none: "нигде не горит — тушить нечего",
};
export const blightWord = (kind, word) =>
  meta?.blights?.[kind]?.look?.[word] || BLIGHT_WORDS[word];

export const blightTint = (kind) =>
  meta?.blights?.[kind]?.look?.tint || "#f07c70";

// Порода, за которой ходит заказ; `-1` — любая.
export const blightIndexOf = (def) =>
  (meta?.blights ?? []).findIndex((b) => b.id === targetId(def, "blight"));

const upFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);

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
  return `${blightWord(sites[i]?.blight, "closes")} ${siteLabel(i)}${what ? ` — ${what}` : ""}`;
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
    return `через ${st.step_in} ${blightWord(st.blight, "spreads")} ${names}`;
  }
  if (st.step === "creep") {
    // Следующий гекс — сама база (§12.497): это не «соседний гекс», а вход.
    const to = st.step_path?.[1];
    if (sameHex(to, homeHex()))
      return `через ${st.step_in} ${blightWord(st.blight, "reaches")}`;
    return `через ${st.step_in} ${blightWord(st.blight, "creeps")}`;
  }
  return `через ${st.step_in} станет ступенью ${st.stage + 1}`;
}

export const homeHex = () => meta?.outskirts?.home ?? [0, 0];

export const sameHex = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

// Что стоит на гексе. **Место на карте — это гекс** (§12.583): участок, логово, жила,
// очаг, База и пустой гекс отличаются только тем, что здесь нашлось. Выбор,
// подсказка, заказы и занятость спрашивают место отсюда, а не по его виду.
// `code` — ключ цели для зачистки и места (`place`, §12.631); у «?» его нет: цели там ещё нет.
export function placeAt(hex) {
  if (!hex) return null;
  const at = (o) => sameHex(o.at, hex);
  const home = sameHex(hex, homeHex());
  const site = home ? -1 : (meta?.sites ?? []).findIndex(at);
  const cell = home ? null : (blightCells.find(at) ?? null);
  const place = home ? null : (shownPlaces().find(at) ?? null);
  const code =
    sites[site]?.code ??
    cell?.code ??
    (place?.known ? place.code : -1);
  return { hex, home, site, cell, place, code };
}

// Гекс по ключу цели; `null` — цели на карте уже нет.
export function hexOfCode(code) {
  if (!(code >= 0)) return null;
  const site = sites.findIndex((st) => st.code === code);
  return (mapPlaceAt(code) ?? cellOf(code))?.at ?? meta?.sites?.[site]?.at ?? null;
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
  if (nearBase(m)) return homeHex();
  const site = targetId(m, "site");
  if (site) return meta?.sites?.[siteIndexOf(site)]?.at ?? null;
  return aimedRaid(i) ? hexOfCode(raids[i]?.targets?.[0] ?? -1) : null;
}

// Стоит ли заказ на этом гексе. `trip` — выбранный отряд в деле: ушедшему «Пошарить
// рядом» у Базы не предлагают (§12.559; ворота — в ядре, `field_gate`).
export function raidHere(i, hex, trip = null) {
  const m = meta?.missions?.[i];
  const p = placeAt(hex);
  if (!m || !p) return false;
  if (nearBase(m)) return p.home && !(trip?.field && trip.away);
  const site = targetId(m, "site");
  if (site) return p.site >= 0 && siteIndexOf(site) === p.site;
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
  if (p.home) return nearBase(def);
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
        (!raidTaken(i, hex) || (joins && sharedAt(i, targetAt(i, hex)))),
    );
}

// Подсказка места, какое бы оно ни было: что там, если имени на карте нет, и что
// сделает Shift, пока есть кому идти (§12.560).
export function placeTip(hex) {
  const p = placeAt(hex);
  const words = p.site < 0 && !p.place ? cellWords(p.cell) : "";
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
  return blightArea.some(([at]) => sameHex(at, homeHex()));
}

// Чем он зарос — словом породы.
export function entranceWord() {
  const kind = blightArea.find(([at]) => sameHex(at, homeHex()))?.[1];
  return blightWord(kind, "entrance");
}

// Имя заказа на заросший вход (§12.497) — из палитры, а не строкой в коде.
export function entranceLabel() {
  return (meta?.missions ?? []).find(onEntrance)?.label ?? "Расчистить вход";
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
  if (onEntrance(meta?.missions?.[def])) return targets[0] ?? null;
  const at = placeAt(hex)?.code ?? -1;
  return targets.includes(at) ? at : null;
}

// --- места из `places:` (§12.631) ---------------------------------------------
//
// Чем вид отличается, говорит палитра (`meta.places`), слова — её `look`; пустое слово
// заменяет общее. Ветки по имени вида здесь не заводить.

const lookOf = (p) => meta?.places?.[p.kind]?.look ?? {};

// Вид места, за которым ходит заказ; `null` — заказ не про места.
export function placeKindOf(def) {
  const id = targetId(def, "place");
  return (id && meta?.places?.find((k) => k.id === id)) || null;
}

// Заказ, которым берут места вида; `-1` — такого нет.
export function placeOrder(kind) {
  const id = meta?.places?.[kind]?.id;
  return (meta?.missions ?? []).findIndex((m) => id && targetId(m, "place") === id);
}

// Места, которые уже показываем: до открытия заказа карта о них молчит — брать их ещё
// не с кем.
export function shownPlaces() {
  return mapPlaces.filter((p) => raids[placeOrder(p.kind)]?.unlocked);
}

// Место по ключу цели; `null` — его здесь нет.
function mapPlaceAt(code) {
  return shownPlaces().find((p) => p.code === code) ?? null;
}

// Место, о котором говорит новость (`PlaceSnap::slot`).
export function placeOfNews(slot) {
  return shownPlaces().find((p) => p.slot === slot) ?? null;
}

export function placeLabel(p) {
  const kind = meta?.places?.[p.kind];
  if (!p.known) return kind?.look?.unknown || "Неизвестно что";
  return kind?.ranks?.[p.rank - 1]?.label || kind?.label || "Место";
}

// Имя места, на которое идёт заказ; пусто — места там нет.
export function targetLabel(code) {
  const p = mapPlaceAt(code);
  return p ? placeLabel(p) : "";
}

// Строка под именем на карте: сколько лежит (§12.651) или ступень, если она меняется.
export function placeLine(p) {
  if (p.reserve && meta?.missions?.[placeOrder(p.kind)]?.reserve > 0)
    return `лежит: ${amountWord(p.reserve.size)}`;
  return meta?.places?.[p.kind]?.grows > 0 ? `ступень ${p.rank}` : "";
}

// Запас места, куда ведёт заказ: у мест карты он у каждого свой (`PlaceSnap::reserve`,
// §12.651), у прочих — по заказу. `null` — не считается или цель не названа.
export const reserveAt = (i, code) =>
  meta?.missions?.[i]?.reserve > 0 ? liesAt(i, code) : null;

// Что там лежит на глаз (§12.698): запас места или добыча логова. `null` — добычу называют
// числом.
export function liesAt(i, code) {
  if (!placeKindOf(meta?.missions?.[i])) return raids[i]?.reserve ?? null;
  return (code != null && mapPlaceAt(code)?.reserve) || null;
}

// Хватит ли там и ещё одному отряду (§12.564) — по тому же месту.
export const sharedAt = (i, code) =>
  placeKindOf(meta?.missions?.[i])
    ? code != null && !!mapPlaceAt(code)?.shared
    : raidShared(i);

// Что место сделает дальше — словом; шаг и срок считает ядро (`PlaceSnap::step`,
// `step_in`).
function placeStepWords(p) {
  const kind = meta?.places?.[p.kind] ?? {};
  const look = lookOf(p);
  if (p.held) return look.held || "гекс зарос: сперва его надо выжечь";
  if (!(kind.grows > 0) && !(kind.sends > 0)) return "";
  if (
    missionsOut.some(
      (m) => m.def === placeOrder(p.kind) && m.spot === p.code && m.phase === "work",
    )
  )
    return look.busy || "отряд уже на месте";
  if (p.step === "grow") {
    const next = kind.ranks?.[p.rank]?.label;
    return `через ${spanText(p.step_in)} ${next ? `станет: ${next}` : "вырастет"}`;
  }
  if (p.step === "send")
    return `через ${spanText(p.step_in)} ${look.sends || "появится ещё одно"}`;
  if (!(kind.sends > 0)) return "";
  // Часы стоят по одной из двух причин, и обе чинит взятое место (§12.53).
  const n = mapPlaces.filter((o) => o.kind === p.kind).length;
  return n >= (kind.max ?? 0)
    ? `${look.full || "новых не будет: на карте уже"} ${n}`
    : look.cramped || "новых не будет: места на карте нет";
}

// Затишье (§12.552): пустая карта иначе читалась бы как «больше их не будет». Пока
// места стоят, срок уже назван у них. Вид без слова `lull` молчит.
function lullLine() {
  const shown = shownPlaces();
  return (meta?.places ?? [])
    .map((kind, i) =>
      kind.look?.lull &&
      placeLulls[i] > 0 &&
      raids[placeOrder(i)]?.unlocked &&
      !shown.some((p) => p.kind === i)
        ? `${kind.look.lull} ${spanText(placeLulls[i])}`
        : "",
    )
    .filter(Boolean)
    .join(" · ");
}

// Заказ глазами цели: сложность, добыча и награда места — по его ступени, как в
// `places::ranked`; исход и сроки по-прежнему считает ядро.
export function rankedDef(i, spot) {
  const def = (meta.missions ?? [])[i] ?? {};
  const kind = placeKindOf(def);
  const p = kind && spot != null ? mapPlaceAt(spot) : null;
  const rank = p?.known ? kind.ranks?.[p.rank - 1] : null;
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
  const kind = blightWord(c.blight, c.root ? "root" : c.cut ? "cut" : "edge");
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
  if (rest && !rest.size)
    return rest.next > 0 ? `наберётся через ${hoursText(rest.next)}` : "вычищено";
  return "";
}

// Вторая строка подписи участка: дело места, остаток или счёт заказов.
export function siteLine(i) {
  if (sites[i]?.met === false) return "";
  const rest = siteReserve(i);
  if (sites[i]?.blight == null && rest?.size > 0) return `лежит: ${amountWord(rest.size)}`;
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
  const { site, place, cell } = p;
  if (p.home)
    return {
      name: "База",
      about: entranceOvergrown() ? `${entranceWord()} — «${entranceLabel()}»` : "",
      tip: lullLine(),
    };
  if (site >= 0)
    return sites[site]?.met === false
      ? { name: "Неизвестное место", about: "" }
      : { name: siteLabel(site), about: siteAbout(site) };
  if (place)
    return {
      name: placeLabel(place),
      about: place.known ? placeStepWords(place) : `${hoursText(place.seen)} назад`,
    };
  if (cell)
    return { name: upFirst(blightWord(cell.blight, cell.root ? "root" : "edge")), about: cellWords(cell) };
  return { name: "Гекс", about: "" };
}
