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
  goAim,
  mapGo,
  mapPick,
  mapSpot,
  raidDone,
  setMapSpot,
} from "./state.js";
import { aimedRaid, atHome, hiddenRaid, shownRaid } from "./raids.js";
import { hoursText, plural, spanText } from "../ui/text.js";
import { nodeAt } from "../labels.js";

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

// Гекс выбранного места — чем бы оно ни было: пустой гекс, участок, очаг или логово.
// По нему ядро считает путь отряда (§12.581). `null` — не выбрано ничего.
export function pickedHex() {
  if (mapSpot >= 0) return (lairAt(mapSpot) ?? cellOf(mapSpot))?.at ?? null;
  if (mapPick >= 0) return meta?.sites?.[mapPick]?.at ?? null;
  return goAim();
}

// Есть ли на участке дело: заказ (закрытый доверием тоже), отряд в деле или
// пленный. Дела нет — место выбирается гексом под «Дойти сюда» (§12.565).
export function siteBusy(i) {
  return (
    (meta?.missions ?? []).some((_, k) => !hiddenRaid(k) && raidAtSite(k, i)) ||
    missionsOut.some(
      (m) =>
        m.site === i &&
        !raidDone(m) &&
        !(m.field?.live && m.field.goal !== "work"),
    ) ||
    (lastSnap?.entities ?? []).some((e) => e.captive && e.held_at === i)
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
export function pickedTarget(def) {
  const targets = raids[def]?.targets ?? [];
  // Зачистка входа (§12.497): цель у неё одна — гекс базы, и выбирать её на
  // карте незачем: заказ стоит у самой базы.
  if (meta?.missions?.[def]?.home) return targets[0] ?? null;
  const at = mapSpot >= 0 ? mapSpot : (sites[pickedSite()]?.code ?? -1);
  return targets.includes(at) ? at : null;
}

// Заказ стоит на выбранном гексе: зачистка (§12.495) или логово (§12.552).
export function raidAtSpot(i, code) {
  return aimedRaid(i) && (raids[i]?.targets ?? []).includes(code);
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

// Про этот ли участок заказ (§12.243). У заказа с местом — его `site`; у
// зачистки — любой участок из списка целей, который считает **ядро**
// (`RaidSnap::targets`, инвариант 14): «Выжечь очаг» стоит там, где горит, и
// нигде больше. Заказ без места (за своим) не про участок вовсе — `placeless`.
export function raidAtSite(i, site) {
  const m = (meta?.missions ?? [])[i];
  if (!m) return false;
  if (m.site) return siteIndexOf(m.site) === site;
  if (aimedRaid(i))
    return (raids[i]?.targets ?? []).includes(sites[site]?.code);
  return false;
}

// Сколько ещё лежит на участке (§12.546): запас открытого заказа, который здесь
// стоит. `null` — считать нечего или заказ игроку ещё не показан.
function siteReserve(site) {
  const k = (meta?.missions ?? []).findIndex(
    (m, i) => m.reserve > 0 && raidAtSite(i, site),
  );
  return k >= 0 && raids[k]?.unlocked ? raids[k].reserve : null;
}

export function raidPlaceless(i) {
  const m = (meta?.missions ?? [])[i];
  return !!m && !m.site && !aimedRaid(i);
}

// Куда на карте ведёт заказ: своё место, у зачистки — первая цель. `-1` — никуда.
export function siteOfRaid(i) {
  const m = (meta?.missions ?? [])[i];
  if (!m) return -1;
  if (m.site) return siteIndexOf(m.site);
  if (aimedRaid(i)) {
    const first = (raids[i]?.targets ?? [])[0];
    return sites.findIndex((st) => st.code === first);
  }
  return -1;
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

// На гексе есть задания — выбираем их, а не «Дойти сюда» (§12.558): значок
// места меньше гекса, и клик мимо значка открывал другую карточку. «?» логова
// — не задание: к нему идут на разведку.
//
// Что за задания на гексе: участок, гекс цели или База; `null` — заданий нет.
// Одно выражение на клик и на слой досягаемых гексов (`syncReach`).
export function tasksAt([q, r]) {
  const at = (h) => !!h && h[0] === q && h[1] === r;
  const some = (here) =>
    (meta?.missions ?? []).some((_, i) => shownRaid(i) && here(i));
  const site = (meta?.sites ?? []).findIndex((s) => at(s.at));
  if (site >= 0 && some((i) => raidAtSite(i, site))) return { site };
  const code = (
    blightCells.find((c) => at(c.at)) ??
    shownLairs().find((l) => l.known && at(l.at))
  )?.code;
  if (code !== undefined && some((i) => raidAtSpot(i, code))) return { code };
  if (at(meta?.outskirts?.home) && some((i) => meta.missions[i].nearby))
    return { home: true };
  return null;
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
    (_, k) => shownRaid(k) && raidAtSite(k, i),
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
