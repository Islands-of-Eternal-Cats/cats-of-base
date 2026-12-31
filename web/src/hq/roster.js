// Список слева: группы, свободные, специалисты и полоска свёрнутого списка.

import {
  goAim,
  nearBase,
} from "./places.js";
import {
  lastSnap,
  meta,
  missionsOut,
  nodes,
  raids,
  wounded,
} from "../state.js";
import { missionLabel, nodeAt, perkLabel, radioOnBase } from "../labels.js";
import {
  crewDrag,
  crewEdit,
  crewStay,
  homeReport,
  nearbyPick,
  pickedHex,
  placeKey,
  raidUi,
  rosterView,
  setPickedHex,
  setRosterView,
  setViewPlace,
  squadEdit,
  squadJoin,
  viewPlace,
} from "./state.js";
import {
  apartRaid,
  atHome,
  fieldOfNode,
  gateHint,
  jobLabel,
  leadNode,
  leadTrip,
  ledRaidOf,
  looseNode,
  mapUnmet,
  missionHolds,
  ORDERS_TIP,
  raidHead,
  raidName,
  raidOpen,
  RULED_TIP,
  ruleOfCat,
  ruleOfNode,
  ruleOfRaid,
  rulesOf,
  sceneRaid,
  squadRuled,
  takesOrders,
  tripPhase,
  tripWhere,
} from "./raids.js";
import { tripPicked } from "./aim.js";
import { capital, esc } from "../ui/text.js";
import {
  crewEditing,
  groupMark,
  groupPicked,
  isSpare,
  markTip,
  squadPicked,
} from "./pick.js";
import { tripTag } from "./trips.js";
import { statGlyph } from "../ui/glyph.js";
import {
  SQUAD_FORCE_RULE,
  crewList,
  fieldLine,
  guideMark,
} from "./crewline.js";
import { crewBox } from "../ui/crew.js";
import { portraitHtml } from "../ui/portrait.js";
import { gearSlots, roleLabel, roleSlot } from "../windows/slots.js";
import { orderChildren, setHtml } from "../ui/dom.js";

/// Полные характеристики кота словами, без единой шкалы (§12.53): подсказка на
/// портрете в штабе. Набирая отряд, игрок решает не «кто сильнее в поле» — на
/// это отвечает строка рядом, — а «кого нельзя отсюда забирать»: учёного с
/// «Наукой», носильщика с перком. Ответ на это стоит в «Личном деле», то есть
/// в другом окне и по коту за раз, а решение принимают здесь и списком.
///
/// Полосок тут нет намеренно: подсказка живёт под курсором и читается за
/// секунду, а доля до следующего уровня на выбор в отряд не влияет — влияет
/// сам уровень. Порядок тот же, что в панели кота: врождённое и перки до
/// навыков, потому что объясняют их пределы (§12.42).
export function catFacts(e) {
  const lines = [];
  const born = (meta.stats ?? [])
    .map((st, i) => `${st.label || st.id} ${e.stats?.[i] ?? 0}`)
    .concat((e.perks ?? []).map((id) => perkLabel(id)));
  if (born.length) lines.push(born.join(" · "));
  // Нулевой навык не пишем вовсе — даже с накопленным опытом: подсказку читают
  // за секунду, а «Ремесло 0» на выбор в отряд не влияет ничем и топит в себе
  // те два домена, ради которых кота с вылазки и снимают.
  const skills = (meta.skills ?? [])
    .map((def, i) => {
      const s = e.skills?.[i];
      if (!s || s.level === 0) return "";
      const capped = s.cap > 0 && s.level >= s.cap;
      // Упёршийся навык говорит об этом словом: «Наука 3 (предел)» отвечает на
      // «подучить ли его ещё», не открывая «Личное дело».
      return `${def.label || def.id} ${s.level}${capped ? " (предел)" : ""}`;
    })
    .filter(Boolean);
  lines.push(skills.length ? skills.join(" · ") : "навыков пока нет");
  return lines.join("\n");
}

// Удалить отряд (§12.469): только дома; коты становятся свободными. Первый
// клик взводит крестик, второй удаляет (§12.471); клик мимо снимает взвод.
export let squadDelArmed = null;

const jk0 = (s) => `${s.x},${s.y}`;

// Свёрнутые отряды штаба (§12.353): ключ — адрес группы «x,y», у отряда из
// одних свободных котов — его состав (§12.542). Это вид, а не
// мир, поэтому живёт в `localStorage` рядом с прочими настройками вида.
const squadFolds = new Set(
  (() => {
    try {
      return JSON.parse(localStorage.getItem("sp-squad-fold") ?? "[]");
    } catch {
      return [];
    }
  })(),
);

// Отряд в деле свёрнут, пока его не раскрыли (§12.556): его состав не меняют.
const isFolded = (key) => squadFolds.has(key) !== key.startsWith("out:");

// Свернул или раскрыл игрок — больше некому (§12.561).
export function setFold(key, folded) {
  if (folded !== key.startsWith("out:")) squadFolds.add(key);
  else squadFolds.delete(key);
  localStorage.setItem("sp-squad-fold", JSON.stringify([...squadFolds]));
}

export function rosterFolded(key) {
  // Состав правят развёрнутым: «−» стоит на строках.
  if (crewEdit === key) return false;
  // Состав, открытый из полоски, раскрыт всегда: стрелка его закрывает.
  if (rosterOnly()?.k === "group") return false;
  return isFolded(key);
}

// Адрес отряда в деле — он же ключ его свёртки: по ведущей группе, а без групп
// по составу (§12.542).
export function tripFold(m) {
  const lead =
    nodeAt(m.x, m.y) ?? nodes.find((n) => missionHolds(m, n.x, n.y));
  return `out:${lead ? `${lead.x},${lead.y}` : [...m.squad].sort().join(",")}`;
}

// Выбран ли отряд в деле. Одно выражение
// на плашку, полоску и портреты на карте.
export const tripOn = (m) => leadTrip() === m;

// Группы, у которых кто-то дома: ключ её шапки, кто на базе и их сила.
export function homeGroups() {
  const cats = lastSnap?.entities ?? [];
  return nodes.flatMap((n) => {
    const raid = missionsOut.find((m) => missionHolds(m, n.x, n.y));
    if (!raid)
      return n.crew.length
        ? [{ n, key: `${n.x},${n.y}`, force: n.force ?? 0, cats: n.crew }]
        : [];
    const home = cats.filter(
      (e) =>
        n.crew.includes(e.id) && !raid.squad.includes(e.id) && !apartRaid(e),
    );
    if (!home.length) return [];
    const force = home.reduce((a, e) => a + (e.raid.force ?? 0), 0);
    return [{ n, key: `home${n.x},${n.y}`, force, cats: home.map((e) => e.id) }];
  });
}

// Свёрнут ли список в полоску. Без карты сворачивать незачем.
const listOff = () =>
  localStorage.getItem("sp-hq-list") === "0" && !mapUnmet() && !homeReport;

// Что из списка стоит на экране: `null` — весь. Правка и перетаскивание требуют
// всех, кто дома; отряд в деле списка не открывает (§12.562).
export function rosterOnly() {
  if (!listOff()) return null;
  if (crewEdit || crewDrag?.on) return { k: "home" };
  return rosterView ?? { k: "none" };
}

// Вид списка идёт за выбором на карте: База — весь дом, другое место отпускает
// отряд, снятый выбор возвращает прежнее. Выбран отряд снаружи — База ему такое
// же место, как прочие: спрашивают «пойдут домой?», а не «кто дома».
export function settleRosterView() {
  const place = placeKey();
  if (place !== viewPlace) {
    setViewPlace(place);
    if (atHome() && !fieldOfNode(leadNode())) setRosterView({ k: "home" });
    else if (!pickedHex && rosterView?.k === "home") setRosterView(null);
  }
  const { k, key } = rosterView ?? {};
  if (k === "group" && !homeGroups().some((g) => g.key === key))
    setRosterView(null);
}

// Выбранный отряд кончил работу на выбранном месте или бросил её — место
// отпускаем (§12.562): держал его заказ, а отряд уже в пути. Кликнул игрок в
// это место снова — выбор его, и здесь он не снимается.
let placeHeld = null;

// Выбранное место, на котором при этом выборе уже видели отряд в деле. Дел там не
// осталось — отпускаем, кто бы ни был выбран (§12.670): гекс пуст, и карточка звала
// бы «Дойти сюда». Провал и отмена заказ оставляют — место тоже.
let placeWorked = "";

export function settleTripPlace() {
  const m = leadTrip();
  const held =
    m && tripPicked(m) ? `${tripFold(m)} ${placeKey()}` : null;
  if (placeWorked !== placeKey()) placeWorked = "";
  if (pickedHex && missionsOut.some(tripPicked)) placeWorked = placeKey();
  const spent = placeWorked && !atHome() && goAim();
  if (spent || (m && !held && placeHeld === `${tripFold(m)} ${placeKey()}`)) {
    setPickedHex(null);
    setRosterView(null);
    setViewPlace(placeKey());
  }
  placeHeld = held;
}

// Отмеченные без группы: в полоске их строк нет, а на вылазку они пойдут.
function railCats() {
  const ids = [...nearbyPick].filter((id) => !isSpare(id)).sort();
  if (!ids.length) return "";
  return (
    '<button class="rail-btn cats on" data-key="rail-cats" data-rail="all"' +
    ` data-tip="${esc(`Идут без группы: ${ids.join(", ")}. Клик — показать список`)}">+${ids.length}</button>`
  );
}

// Группа в полоске: клик выбирает, «+» прибавляет, «»» открывает состав (§12.652).
function railGroupHtml({ n, key, force, cats }) {
  const mark = groupMark(n);
  const open = rosterView?.key === key;
  const hint = mark && ` · Shift — ${mark === "+" ? "добавить" : "убрать"}`;
  const names = cats.map(
    (id) => id + (wounded.has(id) ? " (ранен)" : crewStay.has(id) ? " (дома)" : ""),
  );
  const look = open ? "Убрать состав с карты" : "Показать состав";
  return (
    `<button class="rail-btn${groupPicked(n) ? " on" : ""}${open ? " open" : ""}"` +
    ` data-key="rail-${key}" data-rail="group" data-at="${key}"` +
    ` data-tip="${esc(`${n.name}${hint}\n${names.join(", ")}`)}">${force}` +
    (mark
      ? `<span class="rail-mark rail-add" data-tip="${esc(`${n.name}. ${markTip(mark)}`)}">${mark}</span>`
      : "") +
    `<span class="rail-mark rail-open" data-tip="${esc(`${n.name}. ${look}`)}">${open ? "«" : "»"}</span>` +
    "</button>"
  );
}

// Полоска вместо списка: сила отрядов в деле и групп дома.
function syncRail() {
  const off = listOff();
  raidUi.rail.hidden = !off;
  if (!off) return;
  const html =
    '<button class="rail-btn unfold" data-key="rail-all" data-rail="all" data-tip="Показать список" aria-label="Показать список">»</button>' +
    missionsOut
      .filter((m) => !sceneRaid(m))
      .map((m) => {
        const key = tripFold(m);
        return (
          `<button class="rail-btn out${tripOn(m) ? " on" : ""}" style="--t:${tripTag(m).tint}"` +
          ` data-key="rail-${esc(key)}" data-rail="trip" data-at="${esc(key)}"` +
          ` data-tip="${esc(`${raidHead(m).name}: ${tripPhase(m)}`)}">${m.strength}</button>`
        );
      })
      .join("") +
    homeGroups().map(railGroupHtml).join("") +
    railCats();
  if (raidUi.railHtml === html) return;
  raidUi.railHtml = html;
  raidUi.rail.innerHTML = html;
}

// Кнопка правки состава у строки кота (§12.359): вне режима её нет вовсе.
// Кот отряда, который правят, получает «−»; кот другого отряда — «+»,
// перевод (`enlist` снимает прежнюю приписку, §12.61). `x, y` — стол отряда
// самого кота, `off` — его строка погашена (ранен, на вылазке, отряд в деле).
export function crewEditButton(e, x, y, inSquad, off) {
  if (!crewEdit) return "";
  if (crewEditing(x, y)) {
    if (!inSquad) return "";
    const n = nodeAt(x, y);
    const tip = `Исключить из «${n?.name ?? ""}»`;
    return (
      `<button class="tool crew-edit crew-out" data-key="out@${esc(e.id)}" data-id="${esc(e.id)}"` +
      ` data-x="${x}" data-y="${y}" data-tip="${esc(tip)}">−</button>`
    );
  }
  const from = nodeAt(x, y)?.name ?? "";
  return crewAddButton(
    e,
    off
      ? wounded.has(e.id)
        ? "ранен"
        : e.away
          ? "на вылазке"
          : `«${from}» в деле`
      : "",
    from,
  );
}

// «+» у кота вне отряда, который правят: свободного или из соседнего.
// `why` — почему нельзя (словом в подсказке, класс `.off`, §12.121).
function crewAddButton(e, why, from = "") {
  if (!crewEdit) return "";
  const [x, y] = crewEdit.split(",").map(Number);
  const into = nodeAt(x, y)?.name ?? "";
  const tip = why
    ? `Не зачислить: ${why}`
    : from
      ? `Перевести в «${into}» из «${from}»`
      : `Зачислить в «${into}»`;
  return (
    `<button class="tool crew-edit crew-add${why ? " off" : ""}" data-key="add@${esc(e.id)}" data-id="${esc(e.id)}"` +
    ` data-x="${x}" data-y="${y}" data-tip="${esc(tip)}">+</button>`
  );
}

// Шапка отряда: сила, состав и проводник — те самые числа, которые крутит
// список слева. Сила без заказа ничего не значит, поэтому рядом с ней сразу
// стоит, из чего она сложилась.
//
// Пока отряд в поле, узел прогноза не считает: `ready` — это «кто готов идти
// **сейчас**», а ушедшие все `away`, и шапка честно показала бы «сила 0, идут
// 0 из 3». Честно — и бесполезно: игрок смотрит сюда, чтобы узнать, чем
// кончится идущая вылазка, а не сколько лап осталось дома. Поэтому у ушедшего
// отряда шапку заполняет сама вылазка (`MissionSnap`) — теми же числами,
// какими её считает панель справа, из того же `outcome` (инвариант 14).
//
// ⚠️ **Стадию и срок шапка не называет** (§12.178): «в поле · вернутся через
// 228» стоит строкой в карточке идущей вылазки справа — там же, где написано,
// что это за вылазка и из скольки тиков сложился срок, — и второй раз слева
// это тот же ответ без своего вопроса. Шапка отвечает на «каков отряд», а не
// «где он»: сила, проводник, поимённый состав.
// Сводка отряда в его шапке (§12.356): сила и значки-итоги справа от имени,
// у каждого отряда, а не блоком над списком у одного выбранного. Числа те же,
// что считала `summaryHtml`: сила из ядра, значки — `squadStats`.
function squadHeadHtml(title, raid, node, picked = false) {
  // Вылазка есть — числа всего отряда, и на сборе, и в поле (§12.540): ядро
  // считает их по всем, кто идёт, а не по одной группе.
  const out = !!raid;
  const guide = (out ? raid.guide : node.guide) || "";
  const force = out ? raid.strength : node.crew.length ? (node.force ?? 0) : 0;
  const next =
    !out && (node.force_next ?? node.force) !== node.force
      ? `<b class="next" data-tip="Станет, когда группа наденет приписанное. Уйдёт она в том, что на ней сейчас">→ ${node.force_next}</b>`
      : "";
  // Сколько идёт или сколько дома — при имени (§12.556); у отряда в деле вместо
  // этого строка «место · что делают».
  const away = new Set(
    (lastSnap?.entities ?? [])
      .filter((e) => e.away || apartRaid(e))
      .map((e) => e.id),
  );
  const all = node.crew.length;
  const here = node.home?.length ?? node.crew.filter((id) =>
    !away.has(id) && !(picked && crewStay.has(id)),
  ).length;
  const some = out ? raidHead(raid).some : "";
  const count = some
    ? `<small data-tip="Группа ушла не вся">${some}</small>`
    : out || (all && here === all)
      ? ""
      : `<small>${all ? `${picked ? "идут" : "дома"} ${here} из ${all}` : "пусто"}</small>`;
  const lost =
    raid?.away && commsLost(raid).length
      ? `<span class="stat stat-ic bad" data-tip="Связь оборвалась">${statGlyph("relay")}</span>`
      : "";
  return (
    `<span class="squad-force" data-tip="${esc(SQUAD_FORCE_RULE)}"><b>${force}</b>${next}</span>` +
    `<span class="squad-title">${title}${count}</span>` +
    (out ? `<span class="squad-where">${esc(tripWhere(raid))}</span>` : "") +
    `<span class="squad-line">${squadStats(out, raid, node, guide)}${lost}</span>`
  );
}

// Суммарные свойства отряда в сводке (§12.340) — строкой значков с числом:
// вычет сложности проводником, тропы и прибор сбора. Чего нет, того
// и нет в строке: отсутствие перка не новость (§12.256).
//
// ⚠️ **Тропы и связь не складываются в одно «время в пути»**, хотя оба режут
// дорогу. Тропы режут её целиком, а радист ускоряет только часть (`linked_span`
// в ядре), значит их сумма своя у каждого заказа, — и посчитанная здесь она
// была бы вторым экземпляром правила срока (инвариант 14). Точный срок по
// заказу стоит в его карточке, из ядра (`NodeOrder::cast`).
//
// Числа — из ядра: вычет — `guide_cut` проводника, тропы и сбор — `trails` и
// `samples` (у ушедшего — замороженные на вылазке).
//
// Связи здесь нет (§12.527): дежурный приходит и уходит, это не свойство
// группы. Кто ведёт ушедших и сколько это даёт, говорит `tripCard`, прогноз со
// связью — срок в карточке заказа.
function squadStats(away, raid, node, guide) {
  const src = away ? raid : node;
  const chip = (glyph, text, tip, cls = "") =>
    `<span class="stat stat-ic on${cls}" data-tip="${esc(tip)}">${statGlyph(glyph)}${text}</span>`;
  const out = [];
  const lead = (lastSnap?.entities ?? []).find((e) => e.id === guide);
  const cut = lead?.raid.guide_cut ?? 0;
  if (cut > 0) {
    out.push(
      chip("guide", `−${cut} %`, `Сложность заказов −${cut} %: ведёт ${guide}`),
    );
  }
  if (src?.trails) {
    out.push(
      chip(
        "trails",
        `−${src.trails} %`,
        `Знание троп: дорога отряда −${src.trails} %`,
      ),
    );
  }
  if (src?.samples) {
    out.push(
      chip(
        "sampling",
        `<b class="bad">+${src.samples} %</b>`,
        `Сбор образцов: отряд привезёт образцы, работа на месте +${src.samples} %`,
      ),
    );
  }
  return out.length
    ? `<div class="crew-field squad-stats"><span class="stat-row">${out.join("")}</span></div>`
    : "";
}

// Остаток группы, чей отряд ушёл без него: шапка с тем, кто дома, и их строки.
// Они свободны на одну вылазку (§12.616): шапка берёт всех, строка — одного.
function homeRest(n, stays, rows) {
  const picks = stays.filter((id) => nearbyPick.has(id));
  const on = picks.length > 0;
  const ids = on ? picks : stays;
  const cats = (lastSnap?.entities ?? []).filter((e) => ids.includes(e.id));
  const force = cats.reduce((a, e) => a + (e.raid.force ?? 0), 0);
  const [lead] = cats
    .filter((e) => (e.raid.guide_step ?? 0) > 0)
    .sort((a, b) => b.raid.guide_step - a.raid.guide_step || (a.id < b.id ? -1 : 1));
  const roads = cats
    .flatMap((e) => e.perks ?? [])
    .map((id) => (meta?.perks ?? []).find((p) => p.id === id)?.road ?? 0);
  const node = {
    ...n,
    home: ids,
    force,
    force_next: force,
    guide: lead?.id ?? null,
    trails: Math.max(0, ...roads),
  };
  const key = `home${n.x},${n.y}`;
  const folded = rosterFolded(key);
  const head = {
    key,
    sel: {
      x: n.x,
      y: n.y,
      on,
      raid: true,
      rest: true,
      still: !stays.some(isSpare),
      foldKey: key,
      folded,
      html: squadHeadHtml(esc(n.name), null, node, on),
    },
    rows: [],
  };
  return folded ? [head] : [head, { key: `${key}:rows`, inner: true, rows }];
}

// Состав: заголовок группы и строка кота — свои узлы, а группы (§12.73) — это
// порядок строк, поэтому кот, сменивший группу, переезжает **своим узлом**, а
// не пересобирается заново.
// Левая колонка штаба — **один список на все вылазки** (§12.349): отряды
// группами, под каждым шапка-переключатель, ниже свободные коты. На заказ
// идёт либо выбранный отряд, либо отмеченные свободные — выбор одного снимает
// другое. Отдельной вкладки у свободных нет: вкладка разводила одно окно на
// две функции отрисовки, и они расходились молча (пропал список слота).
// `sel` — выбранный отряд или `null` (идут отмеченные свободные).
// Когда вернутся: у ушедших — остаток, тем же числом, что в
// карточке идущей вылазки («вернутся через N»); у собирающихся срока ещё нет.
function crewGroups(sel) {
  // Порядок списка: сперва то, что можно отправить, — отряды дома и свободные
  // коты, — ниже занятые вылазкой, по остатку до возвращения: кто вернётся
  // раньше, тот выше. Ещё не ушедшим остаток — весь срок.
  const idle = [];
  const busy = [];
  // Отряды на автомиссии (§12.400) — своей группой между свободными и ушедшими:
  // правило расписало их, на чужой заказ они не идут, — и дома, и в поле.
  //
  // Отряд правила (§12.525) — один блок: строка правила или полоса вылазки, под
  // ней его группы и свободные коты.
  const ruleBlocks = new Map(
    rulesOf().map((r) => [r.id, { r, teams: [], cats: [] }]),
  );
  // Чьей шапкой говорит вылазка: свободные, ушедшие с отрядом (§12.365),
  // встают строками под составом этого отряда, а не своей группой с той же
  // подписью заказа. Ведущий стол (`m.x, m.y`) важнее присоединённого.
  // Вылазка в деле — один блок: полоса вылазки один раз, под ней все её
  // отряды (ведущий первым) и свободные коты, ушедшие с ними (§12.489).
  const raidBlocks = new Map();
  const blockOf = (m) => {
    let b = raidBlocks.get(m);
    if (!b) {
      b = { m, lead: [], rest: [], free: null };
      raidBlocks.set(m, b);
    }
    return b;
  };
  // Остатки ушедших групп: строки у них — как у свободных, `rowOf` ниже.
  const rests = [];
  const acc = { idle, ruleBlocks, blockOf, rests };
  for (const n of nodes) nodeGroups(n, sel, acc);
  // Свободные (§12.353, §12.359): клик по коту отмечает его идти без отряда;
  // в отряд зачисляет «+», который стоит только в правке состава.
  const free = lastSnap?.free ?? [];
  const cats = (lastSnap?.entities ?? [])
    .filter((e) => e.crew.x === -1 || apartRaid(e))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ctx = {
    sel,
    free,
    ...pickedGuide(),
    unfit: new Set(lastSnap?.outskirts?.unfit ?? []),
  };
  const rowOf = (e) => looseRow(e, ctx);
  for (const { slot, n, stays } of rests) {
    const own = stays
      .map((id) => (lastSnap?.entities ?? []).find((e) => e.id === id))
      .filter(Boolean);
    slot.push(...homeRest(n, stays, own.map(rowOf)));
  }
  const rows = [];
  // Специалисты дома (§12.475, было «Дежурные радисты» §12.472) — своей
  // группой под «Без отряда»: это служба базы, а не свободные руки.
  const duty = [];
  const dutyCats = [];
  const raidRows = new Map();
  for (const e of cats) {
    const m = outOf(e);
    const rule = ruleOfCat(e.id);
    if (rule) ruleBlocks.get(rule.id).cats.push(rowOf(e));
    else if (!m) {
      const spec = e.role && !e.away;
      (spec ? duty : rows).push(rowOf(e));
      if (spec) dutyCats.push(e);
    }
    else {
      if (!raidRows.has(m)) raidRows.set(m, []);
      raidRows.get(m).push(rowOf(e));
    }
  }
  const freeGroups = [];
  // Тащат кота из отряда — «Без отряда» стоит и пустой: это зона броска
  // (§12.392), и без неё вычеркнуть последнего свободного было бы некуда.
  if (rows.length || crewDrag?.on)
    freeGroups.push({ key: "free", head: "Без группы", drop: "free", rows });
  const gaps = dutyGaps(dutyCats);
  if (duty.length || gaps || crewDrag?.on)
    freeGroups.push({
      key: "duty",
      head: "Специалисты на базе",
      drop: "spec",
      gaps,
      rows: duty,
    });
  for (const [m, r] of raidRows) {
    // Сцена (§12.490): ни срока, ни полосы добычи — кот просто снаружи.
    if (sceneRaid(m)) {
      busy.push({
        eta: Infinity,
        groups: [{ key: `out${m.def}@${m.x},${m.y}`, head: "", rows: r }],
      });
      continue;
    }
    if (raidBlocks.has(m)) {
      raidBlocks.get(m).free = r;
      continue;
    }
    // Вылазка без групп (§12.523) — той же плашкой, что отряд с группами
    // (§12.542). Со столом она выбирается шапкой: ей приказывают снаружи.
    busy.push({
      eta: m.eta,
      groups: freePlate(m, r),
    });
  }
  for (const b of raidBlocks.values()) {
    const m = b.m;
    const teams = [...b.lead, ...b.rest];
    busy.push({ eta: m.eta, groups: raidPlate(m, teams, b.free) });
  }
  const ruled = ruledGroups(ruleBlocks, busy);
  busy.sort((a, b) => a.eta - b.eta);
  // Сверху те, кто на вылазке, ниже база (§12.556).
  const out = [];
  if (busy.length)
    out.push(
      { key: "sec-out", head: "На вылазке", section: true, rows: [] },
      ...busy.flatMap((b) => b.groups.map((g) => ({ ...g, out: true }))),
    );
  const home = [...idle.flat(), ...ruled];
  if (home.length && busy.length)
    out.push({ key: "sec-home", head: "На базе", section: true, rows: [] });
  out.push(...home);
  out.push(...freeGroups);
  return out;
}

// Плашка отряда в деле (§12.540) — одна на вылазку, сколько бы групп и
// свободных котов в неё ни вошло, и одна и та же на сборе и в поле: сила и
// значки — итог по всем. Под ней состав: группы подписаны именем, когда в
// отряде есть кто-то ещё, а сворачивается он целиком.
function raidPlate(m, teams, free, ruled = false) {
  const lead = nodeAt(m.x, m.y) ?? teams[0].n;
  const foldKey = tripFold(m);
  const folded = rosterFolded(foldKey);
  const key = `sq${lead.x},${lead.y}`;
  const plate = {
    key,
    sel: {
      x: lead.x,
      y: lead.y,
      on: tripOn(m),
      busy: true,
      raid: true,
      // Отряд слушает приказы (§12.498, §12.531) — его выбор подсвечивается
      // акцентом, как у группы дома: клик по гексу и «Отправить» адресованы
      // ему.
      field: takesOrders(m),
      ruled,
      foldKey,
      folded,
      tint: tripTag(m).tint,
      rule: ruled ? ruleOfRaid(m) : null,
      html: squadHeadHtml(esc(raidHead(m).name), m, lead),
    },
    rows: [],
  };
  if (folded) return [plate];
  const named = teams.flatMap(({ groups }) => groups);
  if (free?.length)
    named.push({ key: `${key}:free`, head: "", inner: true, rows: free });
  return [plate, ...named];
}

// То же для отряда из одних свободных котов (§12.542). Ключ свёртки — состав,
// а не стол: стол достанется следующей вылазке, и та приехала бы свёрнутой.
function freePlate(m, rows, ruled = false) {
  const loose = looseNode(m);
  const foldKey = tripFold(m);
  const folded = rosterFolded(foldKey);
  const plate = {
    key: foldKey,
    sel: {
      x: m.x,
      y: m.y,
      on: tripOn(m),
      busy: true,
      loose: true,
      field: takesOrders(m),
      ruled,
      // Без стола приказов снаружи не берут — выбирать такой отряд незачем.
      still: m.solo,
      foldKey,
      folded,
      tint: tripTag(m).tint,
      rule: ruled ? ruleOfRaid(m) : null,
      html: squadHeadHtml(esc(raidHead(m).name), m, loose),
    },
    rows: [],
  };
  return folded
    ? [plate]
    : [plate, { key: `${foldKey}:rows`, head: "", inner: true, rows }];
}

// Группа и её состав — в список, под вылазку или под правило.
function nodeGroups(n, sel, acc) {
  const groups = [];
  // Взят в вылазку — ведущий или добавленный (§12.489): одна рамка на обоих.
  const on =
    sel === n || (!!sel && !sel.busy && squadJoin.has(`${n.x},${n.y}`));
  const raid = missionsOut.find((m) => missionHolds(m, n.x, n.y));
  const rule = ruleOfNode(n);
  if (rule) acc.ruleBlocks.get(rule.id).teams.push({ n, groups });
  else if (raid) {
    const b = acc.blockOf(raid);
    (raid.x === n.x && raid.y === n.y ? b.lead : b.rest).push({ n, groups });
  } else acc.idle.push(groups);
  // Своя шапка — только у группы дома: в деле плашка одна на отряд
  // (`raidPlate`), и сворачивается он весь.
  const folded = !raid && rosterFolded(`${n.x},${n.y}`);
  if (!raid) groups.push({
    key: `sq${n.x},${n.y}`,
    sel: {
      x: n.x,
      y: n.y,
      on,
      busy: n.busy,
      ruled: squadRuled(n),
      folded,
      html: squadHeadHtml(esc(n.name), null, n, on),
    },
    rows: [],
  });
  if (folded) return;
  const list = crewList(lastSnap, n.x, n.y);
  if (list.length) nodeRows(n, list, raid, groups, acc);
}

// Строки состава одной группы.
function nodeRows(n, list, raid, groups, acc) {
  // Ушедшие вторым отрядом стоят под его плашкой (§12.616).
  const apart = (r) =>
    (lastSnap?.entities ?? []).some((e) => e.id === r.id && apartRaid(e));
  const rows = list.filter((r) => !apart(r)).map((r) => ({
    id: `${n.x},${n.y}:${r.id}`,
    html: r.html,
  }));
  // Ушли не все: оставшиеся стоят на базе той же группой (§12.556).
  const stays = raid
    ? n.crew.filter((id) => !raid.squad.includes(id) && !apart({ id }))
    : [];
  if (stays.length) {
    const mine = (r) => stays.some((id) => r.id === `${n.x},${n.y}:${id}`);
    const slot = [];
    acc.idle.push(slot);
    // Порядок строк — как в группе (`crewList`).
    acc.rests.push({ slot, n, stays: list.map((r) => r.id).filter((id) => stays.includes(id)) });
    for (const r of rows.filter(mine)) rows.splice(rows.indexOf(r), 1);
  }
  groups.push({
    key: `sq${n.x},${n.y}:crew`,
    inner: true,
    head: "",
    // Состав — зона броска (§12.392). Отряд в деле — тоже зона: на нём бросок
    // отвечает причиной.
    drop: `${n.x},${n.y}`,
    rows,
  });
}

function pickedGuide() {
  // Ведёт один на всю вылазку: свободных сравниваем и с котами взятых групп.
  const gs = meta.guide_stat ?? -1;
  const picked = (lastSnap?.entities ?? [])
    .filter(
      (e) =>
        nearbyPick.has(e.id) ||
        (e.crew.x !== -1 &&
          squadPicked(e.crew.x, e.crew.y) &&
          !nodeAt(e.crew.x, e.crew.y)?.busy &&
          !crewStay.has(e.id)),
    )
    .sort(
      (a, b) =>
        (b.raid.guide_step ?? 0) - (a.raid.guide_step ?? 0) ||
        (b.stats?.[gs] ?? 0) - (a.stats?.[gs] ?? 0) ||
        (a.id < b.id ? -1 : 1),
    );
  const led = picked[0]?.raid.guide_step ?? 0;
  return { led, guide: led > 0 ? picked[0].id : null };
}

// Чем кот занят вместо вылазки.
function looseWhy(e) {
  if (wounded.has(e.id)) return "ранен";
  if (e.captive) return "в плену";
  if (e.away) return "";
  return jobLabel(e) || "";
}

// Ушедшие «Пошарить рядом» (§12.349) отряда не имеют, но заняты так же:
// своя группа на вылазку, внизу вместе с отрядами в деле. Туда же —
// свободные, взятые с отрядом (§12.365): к столу они не приписаны, и в
// составе отряда их нет.
// Дежурного радиста здесь нет (§12.517): вёл он вылазку с начала или
// подхватил в поле, место у него одно — «Специалисты», а в вылазке его
// называет строка «связь» (`tripCard`).
const outOf = (e) => missionsOut.find((m) => m.squad.includes(e.id));

// Строка кота вне группы: свободного, специалиста или ушедшего без неё.
function looseRow(e, { sel, free, led, guide, unfit }) {
  const home = e.crew.x === -1 ? null : nodeAt(e.crew.x, e.crew.y);
  const note = looseWhy(e);
  // Клик по строке всегда отмечает кота идти без отряда (§12.359): зачисляет
  // только «+» в режиме правки. Раньше та же строка при выбранном отряде
  // зачисляла в него, и осмотр кота становился приказом незаметно.
  const can = free.includes(e.id);
  const on = can && nearbyPick.has(e.id);
  // Специалист остаётся на базе, пока его не выбрали (§12.475, §12.480):
  // отметка берёт его бойцом на одну вылазку, роль при этом сохраняется.
  const spec = !e.away && !!e.role;
  const duty = spec && e.on_call;
  const keeps = spec
    ? `. Специализация «${roleLabel(e.role)}» сохранится`
    : "";
  // Отметка идёт вместе с выбранными отрядами (§12.489).
  const tip = looseTip(e, { can, on, keeps, home, note, sel });
  // Радисту некуда сесть (§12.477) — причина словом, красным, вместо занятия:
  // она и объясняет, почему отряд ушёл без связи.
  const stranded = spec && e.role === "radio" && !radioOnBase();
  // Отмеченный, но сейчас не готовый (спит, ранен; §12.482): та же рамка,
  // что у неготового бойца отряда. Список — из ядра (`outskirts.unfit`, тем
  // же выражением, что ворота). «Пошарить рядом» уходит без него, дальняя
  // вылазка ждёт — слова верны для обоих: «сейчас не пойдёт».
  const unready = on && unfit.has(e.id);
  const out = outOf(e);
  const trip = e.away && !e.captive ? out : null;
  const noteText = looseNote(e, { stranded, unready, duty, trip, home, note });
  // Ушедший свободный кот отмечаться не может, зато его отряду можно
  // приказать (§12.531): клик по строке выбирает вылазку, как у кота группы.
  const orders = !!trip && takesOrders(trip);
  // Специалист сидит дома, пока его не отметили: «поведёт он» ему не
  // предлагаем, а реакция и так видна в строке (§12.617).
  const compass = out
    ? guideMark(e, Infinity, null, out.guide)
    : spec && !on
      ? ""
      : guideMark(e, led, null, guide);
  const pick =
    (orders
      ? `<button class="tool crew-pick" data-x="${trip.x}" data-y="${trip.y}"`
      : `<button class="tool crew-pick nearby-pick${on ? " on" : ""}${unready ? " idle" : ""}${can ? "" : " off"}"`) +
    ` data-key="npick@${esc(e.id)}" data-id="${esc(e.id)}"` +
    ` data-tip="${esc(orders ? ORDERS_TIP : tip)}">` +
    portraitHtml(e.sprite, "crew-face", catFacts(e)) +
    '<span class="crew-text">' +
    `<span class="crew-id"><b>${esc(e.id)}</b>${
      compass
    }` +
    (noteText
      ? `<i class="crew-note${stranded || unready || wounded.has(e.id) ? " bad" : ""}"` +
        `${note && note !== noteText ? ` data-tip="${esc(capital(note))}"` : ""}>${esc(noteText)}</i>`
      : "") +
    "</span>" +
    fieldLine(e, led, null, out ? out.guide : guide) +
    "</span></button>";
  return {
    id: `free:${e.id}`,
    html: pick + roleSlot(e) + gearSlots(e) + looseBox(e, { on, can, trip, home }),
  };
}

function looseTip(e, { can, on, keeps, home, note, sel }) {
  return can
    ? on
      ? "Не пойдёт: клик"
      : sel && !sel.busy
        ? `Отметить: пойдёт вместе с выбранными группами${keeps}`
        : `Отметить: пойдёт без группы${keeps}`
    : ruleOfCat(e.id) || (home && squadRuled(home))
      ? "На автомиссии: его водит правило. Вернуть в руки — снять правило (×)"
      : `Не пойдёт: ${note || "занят"}`;
}

function looseNote(e, { stranded, unready, duty, trip, home, note }) {
  const led = duty ? ledRaidOf(e) : null;
  return stranded
    ? "рации нет"
    : unready
      ? note || "не готов"
      : led
        ? `ведёт: ${raidName(led)}`
        : e.role && !wounded.has(e.id) && !e.captive
          ? roleLabel(e.role).toLowerCase()
          : trip
            ? home
              ? trip.part
                ? ""
                : `из «${home.name}»`
              : "без группы"
            : note;
}

function looseBox(e, { on, can, trip, home }) {
  // Кот уже в вылазке, но ещё на базе (собирается, идёт к шлюзу): ядро его
  // не зачислит (`Squad`), и «+» обязан сказать это словом (§12.53).
  return !crewEdit
    ? crewBox(e.id, `npick@${e.id}`, on, !can || !!trip, "", " nearby-pick")
    : e.away
    ? crewBox(e.id, "", false, true)
    : crewAddButton(
        e,
        wounded.has(e.id)
          ? "ранен"
          : outOf(e)
            ? "уже собирается на вылазку"
            : e.post.x !== -1
              ? "держит связь с отрядом"
              : "",
        home?.name,
      );
}

// Отряды на автомиссии: ушедшие — к вылазкам (`busy`), прочие — своей группой.
function ruledGroups(ruleBlocks, busy) {
  const ruled = [];
  for (const { r, teams, cats: own } of ruleBlocks.values()) {
    // Ведущая первой: по ней отряд и назван.
    const at = ({ n }) => r.teams.findIndex(([x, y]) => x === n.x && y === n.y);
    teams.sort((a, b) => at(a) - at(b));
    const raid = missionsOut.find((m) => ruleOfRaid(m) === r);
    // В деле — такая же плашка среди вылазок, дома — полоса правила над группами.
    if (raid) {
      busy.push({
        eta: raid.eta,
        groups: teams.length
          ? raidPlate(raid, teams, own, true)
          : freePlate(raid, own, true),
      });
      continue;
    }
    ruled.push(
      { key: `rule${r.id}`, head: "", bare: true, rule: r, rows: [] },
      ...teams.flatMap((t) => t.groups),
    );
    if (own.length) ruled.push({ key: `rulec${r.id}`, head: "", rows: own });
  }
  return ruled;
}

// Кого не хватает на службе базы (§12.556): радиста красным — без него отряды
// идут без связи, — учёного спокойно. Место работы ещё не строили — молчим.
function dutyGaps(home) {
  const cats = lastSnap?.entities ?? [];
  const built = (key) =>
    (meta?.palette ?? []).some((d, i) => d?.[key] && lastSnap?.tiles_built?.[i]);
  const gap = (role, id, who, none) => {
    if (home.some((e) => e.role === role)) return "";
    // Ушёл или числится в группе — разное: второй дома, но базе не служит.
    const has = cats.filter((e) => e.role === role);
    const word = has.some((e) => e.away)
      ? `${who} на вылазке`
      : has.some((e) => e.crew.x !== -1)
        ? `${who} в группе`
        : none;
    return (
      `<button class="crew-miss" data-key="miss-${id}" data-ab="${id}" data-drop="spec:${role}"` +
      ` data-tip="Показать всех, кто умеет. Щелчок — оставить на экране">` +
      `${statGlyph(id)}${word}</button>`
    );
  };
  return (
    (radioOnBase() ? gap("radio", "relay", "радист", "нет радиста") : "") +
    (built("lab") ? gap("science", "science", "учёный", "нет учёного") : "")
  );
}

// Свёрнутый список показывает только выбранное (§12.557).
function rosterCut(groups, only) {
  if (!only) return groups;
  if (only.k === "none") return [];
  if (only.k === "home") return groups.filter((g) => !g.out && !g.section);
  let mine = false;
  return groups.filter((g) => {
    if (g.sel) mine = (g.sel.foldKey ?? `${g.sel.x},${g.sel.y}`) === only.key;
    else if (!g.inner) mine = false;
    return mine;
  });
}

export function syncCrewRows(sel) {
  const only = rosterOnly();
  const groups = rosterCut(crewGroups(sel), only);
  const lone = !!only && only.k !== "home";
  raidUi.crewCol.hidden = only?.k === "none";
  raidUi.crewCol.classList.toggle("beside", !!only);
  syncRail();
  const els = raidUi.crewEls;
  const keep = new Set();
  const mk = (key, cls, tag = "div") => {
    let el = els.get(key);
    if (!el) {
      el = document.createElement(tag);
      el.className = cls;
      els.set(key, el);
    }
    keep.add(key);
    return el;
  };

  // Группа — одна рамка с шапкой и строками внутри (§12.556); `inner` — строки
  // той же группы, что шапка перед ними.
  const top = [];
  const boxes = [];
  let order = top;
  for (const g of groups) {
    if (g.sel) {
      const box = mk(`box:${g.key}`, "squad-box");
      box.classList.toggle("on", !!g.sel.on);
      box.classList.toggle("out", !!g.sel.tint);
      if (g.sel.tint && box._tint !== g.sel.tint) {
        box._tint = g.sel.tint;
        box.style.setProperty("--t", g.sel.tint);
      }
      const trip = g.sel.tint ? g.sel.foldKey : "";
      if ((box.dataset.trip ?? "") !== trip) box.dataset.trip = trip;
      const drop = g.sel.loose ? "" : `${g.sel.x},${g.sel.y}`;
      if ((box.dataset.drop ?? "") !== drop) box.dataset.drop = drop;
      top.push(box);
      order = [];
      boxes.push([box, order]);
      // Шапка — две кнопки (§12.353): стрелка сворачивает состав, имя выбирает
      // отряд. Одной кнопкой на оба дела не обойтись: клик по имени уже занят
      // выбором. Стрелка маленькая и стоит поверх шапки в правом верхнем углу
      // (§12.356), а шапка — на всю ширину.
      const head = mk(`shead:${g.key}`, "squad-head");
      const fold = mk(`fold:${g.key}`, "tool squad-fold", "button");
      fold.dataset.key = `fold@${g.key}`;
      fold.dataset.fold = g.sel.foldKey ?? `${g.sel.x},${g.sel.y}`;
      const mark = g.sel.folded ? "▾" : "▴";
      if (fold.textContent !== mark) fold.textContent = mark;
      const ftip = lone
        ? "Убрать состав с карты"
        : g.sel.folded
          ? "Развернуть состав"
          : "Свернуть состав";
      if (fold.dataset.tip !== ftip) fold.dataset.tip = ftip;
      const b = mk(`sel:${g.key}`, "tool squad-sel", "button");
      b.dataset.key = `sel@${g.key}`;
      b.dataset.x = g.sel.x;
      b.dataset.y = g.sel.y;
      if (g.sel.rest) b.dataset.rest = "1";
      b.classList.toggle("on", g.sel.on);
      b.classList.toggle("away", !!g.sel.busy);
      b.classList.toggle("field", !!g.sel.field);
      // Отряд на автомиссии не выбирается (§12.438) — гасим классом, а не
      // `disabled` (§12.121), чтобы подсказка с дорогой назад показывалась.
      b.classList.toggle("ruled", !!g.sel.ruled || !!g.sel.still);
      const stip = g.sel.ruled
        ? RULED_TIP
        : g.sel.still
          ? g.sel.tint
            ? "Ушли без стола: приказов снаружи не берут, вернутся сами"
            : "Остались дома: сейчас на вылазку никто не свободен"
          : g.sel.rest
            ? "Остались дома: клик — послать отдельным отрядом"
            : "";
      if ((b.dataset.tip ?? "") !== stip) {
        if (stip) b.dataset.tip = stip;
        else delete b.dataset.tip;
      }
      // Разметка шапки — только на изменении (§12.84), и сравнивается с
      // записанной строкой, а не с `innerHTML`: браузер сериализует его по-своему,
      // и сравнение с ним переписывало бы шапку каждым кадром.
      if (b._html !== g.sel.html) {
        b._html = g.sel.html;
        b.innerHTML = g.sel.html;
      }
      // «+» и «−» — набрать несколько групп на одну вылазку (§12.652).
      const add = mk(`add:${g.key}`, "tool squad-add", "button");
      const home = !g.sel.tint && nodeAt(g.sel.x, g.sel.y);
      const sign = home ? groupMark(home) : "";
      add.dataset.key = `add@${g.key}`;
      add.dataset.x = g.sel.x;
      add.dataset.y = g.sel.y;
      add.hidden = !sign;
      if (add.textContent !== sign) add.textContent = sign;
      if (sign && add.dataset.tip !== markTip(sign)) add.dataset.tip = markTip(sign);
      // У отряда в деле (§12.540, §12.542) — только стрелка: имя и состав
      // правят у группы, а она до возвращения заморожена (§12.22); без групп
      // править и вовсе нечего.
      if (g.sel.raid || g.sel.loose) {
        const tools = mk(`tools:${g.key}`, "squad-tools");
        const kids = [add, fold];
        if (g.sel.rule) {
          const off = mk(`off:${g.key}`, "squad-off", "span");
          setHtml(off, ruleButtons(g.sel.rule));
          kids.unshift(off);
        }
        orderChildren(tools, kids);
        orderChildren(head, [b, tools]);
        order.push(head);
        continue;
      }
      // Карандаш правки состава (§12.359) — третьим узлом шапки, рядом со
      // стрелкой. У отряда в деле тусклый с причиной (§12.121): состав ушедших
      // заморожен (§12.22). В режиме он становится «Готово».
      const edit = mk(`edit:${g.key}`, "tool squad-edit", "button");
      edit.dataset.key = `edit@${g.sel.x},${g.sel.y}`;
      edit.dataset.x = g.sel.x;
      edit.dataset.y = g.sel.y;
      const editing = crewEditing(g.sel.x, g.sel.y);
      edit.classList.toggle("on", editing);
      edit.classList.toggle("off", !!g.sel.busy || !!g.sel.ruled);
      head.classList.toggle("editing", editing);
      const etip = g.sel.busy
        ? "Группа в деле — состав заморожен до возвращения"
        : g.sel.ruled
          ? "Группа на автомиссии — чтобы править её, снимите правило (×)"
          : editing
            ? "Закончить правку состава (Escape)"
            : "Изменить группу: состав, радист, имя";
      if (edit.dataset.tip !== etip) edit.dataset.tip = etip;
      const ehtml = editing ? "✓" : "✎";
      if (edit._html !== ehtml) {
        edit._html = ehtml;
        edit.innerHTML = ehtml;
      }
      // Поле переименования (§12.359) — соседом в той же шапке; без него в
      // списке `orderChildren` перекладывал бы узлы каждым кадром.
      const extra = squadEdit && squadEdit.head === head ? squadEdit.extra : [];
      // Удалить отряд (§12.469, §12.471) — крестиком рядом с карандашом, у
      // любого отряда дома. Первый клик взводит его («удалить отряд?»),
      // второй удаляет: цена — распущенный состав, — а кнопка стоит в шаге от
      // выбора отряда. Взведённый помнит модульная переменная, а не узел:
      // узел живёт, но `_html` у него пишется по ней.
      const del = mk(`del:${g.key}`, "tool squad-del", "button");
      del.dataset.key = `del@${g.sel.x},${g.sel.y}`;
      del.dataset.x = g.sel.x;
      del.dataset.y = g.sel.y;
      del.hidden = !!g.sel.busy;
      const armed = squadDelArmed === jk0(g.sel);
      del.classList.toggle("armed", armed);
      const dhtml = armed
        ? "удалить?"
        : "×";
      if (del._html !== dhtml) {
        del._html = dhtml;
        del.innerHTML = dhtml;
      }
      const dtip = armed
        ? "Ещё клик — удалить: коты станут свободными, радист — дежурным, правило снимется"
        : "Удалить группу";
      if (del.dataset.tip !== dtip) del.dataset.tip = dtip;
      // Стрелка, карандаш и крестик — одним рядом в правом верхнем углу:
      // ширина «Готово» и «удалить отряд?» меняется, и ряд раздвигается сам.
      const tools = mk(`tools:${g.key}`, "squad-tools");
      orderChildren(tools, [add, del, edit, fold]);
      orderChildren(head, [b, tools, ...extra]);
      order.push(head);
      continue;
    }
    if (!g.inner) order = top;
    if (g.head) {
      const head = mk(`head:${g.key}`, "cat-sub crew-head");
      head.classList.toggle("squad-crew", g.key.startsWith("sq"));
      head.classList.toggle("crew-section", !!g.section);
      head.classList.toggle("squad-crew", g.key.startsWith("sq") && !g.bare);
      head.classList.toggle("crew-mission", !!g.bare);
      if (head.dataset.drop !== (g.drop ?? ""))
        head.dataset.drop = g.drop ?? "";
      setHtml(head, esc(g.head) + (g.gaps ?? ""));
      order.push(head);
    }
    if (g.rule) {
      // Круг правила и его кнопка — одной строкой: подпись слева, ×
      // справа, как у полосы вылазки.
      // Правило стоит не по воле игрока (отряд великоват, ждёт сбора, прогноз
      // слабый…) — причина красным в той же строке, объяснение в подсказке:
      // иначе отряд в «Автомиссиях» выглядит исправным и молча не ходит.
      const rs = ruleState(g.rule);
      // Имя заказа режется многоточием, а причина — нет: она и есть новость.
      const name =
        `<span class="crew-rule-label">↻ ${rs.label}</span>` +
        (rs.stuck
          ? `<span class="bad"${rs.hold ? ` data-tip="${esc(rs.hold)}"` : rs.blocked ? ' data-tip="Заказ сейчас недоступен — почему, написано у его карточки"' : ""}>${rs.state}</span>`
          : "");
      const btns = ruleButtons(g.rule);
      const trip = mk(`trip:${g.key}`, "crew-trip crew-rule");
      setHtml(
        trip,
        `<div class="crew-trip-what cat-sub crew-rule-name">${name}</div>` +
          (btns ? `<div class="crew-trip-act">${btns}</div>` : ""),
      );
      order.push(trip);
    }
    if (g.section || g.bare) continue;
    const list = mk(`list:${g.key}`, "crew-list");
    // Состав отряда — с отступом под его шапкой (§12.353).
    list.classList.toggle("squad-crew", g.key.startsWith("sq"));
    // Зона броска у группы — вся рамка.
    const drop = g.inner ? null : (g.drop ?? "");
    if (drop == null) delete list.dataset.drop;
    else if (list.dataset.drop !== drop) list.dataset.drop = drop;
    order.push(list);
    const rows = g.rows.map((r) => {
      const row = mk(`row:${r.id}`, "crew-row");
      setHtml(row, r.html);
      return row;
    });
    orderChildren(list, rows);
  }
  for (const [box, kids] of boxes) orderChildren(box, kids);
  orderChildren(raidUi.crew, top);

  for (const [key, el] of els) {
    if (keep.has(key)) continue;
    el.remove();
    els.delete(key);
  }
}

// × правила автовылазки отряда (§12.67). Стоит у отряда с правилом всегда — и
// в поле, и дома (§12.400). Паузы у правила нет (§12.440): снятое правило
// возвращает отряд в руки, а вернуть круг — «↻» в карточке заказа.
export function ruleButtons(rule) {
  return (
    `<button class="tool raid-icon raid-auto" data-key="off@${rule.id}"` +
    ` data-rule="${rule.id}"` +
    ` data-tip="Отряд ходит на «${esc(missionLabel(rule.def))}» сам и держит за собой стол — снять правило, распустить отряд и отдать стол">×</button>`
  );
}

// Связь режет дорогу: срок ползёт вниз быстрее обычного, и без подписи это
// выглядит поломкой, а не радистом, который сел к рации. Связь именная (§12.278):
// говорим про радиста **этого** отряда — значком в сводке (`squadStats`).
// Оборвавшаяся связь у ушедшего отряда — словом (§12.340): число ушло в
// строку значков сводки, а оборванная связь значка не имеет — она «было и
// кончилось», и срезанное не отнимается.
function commsLost(raid) {
  if ((raid.boost ?? 0) > 0) return [];
  return raid.comms > 0 ? ["связь оборвалась"] : [];
}

// Карточка узла, у которого уже есть вылазка. До этого здесь стояла строка
// «Пока он не вернётся, новую отсюда не отправить» и отсылка в панель справа —
// то есть окно, открытое ради решений об отряде, на время вылазки переставало
// показывать сам отряд и не давало ни одного решения о нём. Здесь их два, и оба
// касаются именно этого узла: отозвать ещё не ушедших и снять повтор.
/// Строка правила автовылазки в штабе (§12.77). Раздела тулбара, для которого
/// она была вторым потребителем, больше нет (§12.166).
///
/// Кнопок в ней больше нет: «Пауза» и «Снять» уехали значками в карточку того
/// самого заказа, на который правило и поставлено, — там же, где стоит тумблер
/// `↻`, которым его завели. Строка над колонкой повторяла имя заказа, уже
/// написанное в карточке, и занимала целый ярус ради двух кнопок. Осталась она
/// ответом на «что сейчас с правилом» словом: активно, на паузе, ждёт сбора,
/// прогноз слаб (§12.116).
// Почему правило автовылазки стоит — слово и объяснение (§12.116, §12.117).
// Одно выражение на строку правила справа  и на строку круга над
// отрядом слева (§12.400): разойдись они, и слева отряд выглядел бы
// исправным, пока справа написано «отряд великоват».
function ruleState(rule) {
  const node = rule.node;
  const label = esc(missionLabel(rule.def));
  // Правило живо, а заказ закрылся: репутация упала, известность ещё не дошла,
  // спасать стало некого. Отряд молча стоит, а строка до §12.78 говорила
  // «автовылазка» — это ровно та тишина, которую игрок читает как поломку.
  // Ворота спрашиваем у ядра (`raids[def]`, §12.24, §12.43), причину словом
  // здесь не пишем: она уже написана в штабе, у самой карточки заказа, и
  // второй её экземпляр в тулбаре однажды разойдётся с первым.
  // Закрытость заказа от паузы не зависит: усыплённое правило будят, чтобы
  // отряд пошёл, — и «Возобновить», после которого ничего не происходит,
  // читается как поломка ровно так же. Поэтому и слово одно на оба случая:
  // «недоступно» вытесняет и «автовылазка», и «пауза». Разница между
  // жёлтым «пауза» и красным «пауза» — это разница, которую игрок
  // читает как оттенок, а не как новость.
  const blocked = !raidOpen(rule.def);
  // Шлюза нет — правило стоит у всех узлов разом, и чинится это стройкой
  // (§12.53). Старше прочих причин простоя: без двери наружу не уйдёт никто.
  const nogate = gateHint(nearBase(meta.missions?.[rule.def]));
  // Правило живо и заказ открыт, а отряд стоит — и до §12.116 строка про это
  // молчала. Причин две, и они **разные**: «не в сборе» чинится временем (кто-
  // то спит, ранен или ещё в поле), а слабый прогноз — решением игрока (взять
  // ещё кота, одеть отряд, подучить «Вылазки»). Обе считает ядро (`fit`,
  // `auto_share`/`auto_fail`), и числа для слова приезжают оттуда же: считать
  // исход в JS запрещает инвариант 14 — это то же выражение, по которому
  // правило решает, идти ли (§12.117).
  //
  // Пока отряд в поле, спрашивать не о чем: `busy` вытесняет обе причины.
  const holding = !blocked && !node.busy;
  //
  // ⚠️ Порядок этих двух **тот же, что в `run_auto_raids`**: сбор спрашивается
  // до прогноза. Прогноз ядро считает по **готовым** лапам (`ready_roster_of`),
  // поэтому у отряда, который весь спит, он всегда «провал» — и строка,
  // спросившая прогноз первым, называла следствие вместо причины: игрок читал
  // «прогноз: провал» там, где правило просто ждёт, пока коты выспятся, и шёл
  // чинить состав, который чинить не нужно.
  // Стола нет (§12.525): его держат другие отряды. Спрашивается первым, как в
  // `run_auto_raids`.
  const tableless = holding && !rule.seated;
  const gathering = holding && !tableless && node.fit === false;
  // Приписанной вещи нет на базе (§12.270): правило ждёт её, а не прогноза —
  // ядро спрашивает это тоже до `auto_outcome_full`.
  const undressed = node.undressed || [];
  const naked = holding && !tableless && !gathering && undressed.length > 0;
  // Кто-то из отряда ведёт урок (§12.346): правило ждёт конца урока. В ядре
  // спрашивается тоже после снаряжения и до прогноза (`teaching_of`).
  const teachers = node.teaching || [];
  const lesson =
    holding && !tableless && !gathering && !naked && teachers.length > 0;
  const weak =
    holding &&
    !tableless &&
    !gathering &&
    !naked &&
    !lesson &&
    (node.auto_fail || node.auto_share < 100);
  // Нести нечего (§12.546): последней, как в `run_auto_raids`.
  const dry =
    holding &&
    !tableless &&
    !gathering &&
    !naked &&
    !lesson &&
    !weak &&
    rule.dry;
  const state = nogate
    ? "выйти некуда"
    : blocked
      ? "недоступно"
      : tableless
        ? "ждёт стола"
        : gathering
          ? "ждёт сбора"
          : naked
            ? "нечего надеть"
            : lesson
              ? "ждёт конца урока"
              : weak
                ? node.auto_fail
                  ? "прогноз: провал"
                  : `прогноз: ${node.auto_share} %`
                : dry
                  ? "брать нечего"
                  : "автовылазка";
  const hold = nogate
    ? nogate
    : tableless
      ? (lastSnap?.tables ?? 0)
        ? "Все столы брифинга заняты другими отрядами. Освободится стол или " +
          "встанет новый — отряд сядет за него сам"
        : "На базе нет стола брифинга — отряду негде собраться"
      : gathering
        ? "Кто-то из отряда спит, ранен или ещё не вернулся. Правило уводит " +
          "всех разом, поэтому ждёт — само, без вашего участия"
        : naked
          ? `${undressed.join(", ")}: по приписке нужна вещь, которой нет на ` +
            `базе. Правило ждёт, пока она появится, — или снимите приписку ` +
            `в «Личном деле». Отправить как есть можно вручную, сняв правило (×)`
          : lesson
            ? `${teachers.join(", ")} ведёт урок. Правило дождётся его конца, ` +
              `а не оборвёт посередине. Отправить сейчас можно вручную, ` +
              `сняв правило (×): учитель встанет с кафедры`
            : weak
              ? `Правило уводит отряд только на полной доле, а сейчас ` +
                `${
                  node.auto_fail
                    ? "прогноз — провал"
                    : `с добычи возьмут ${node.auto_share} %`
                }. Возьмите ещё кота, оденьте отряд или подучите «Вылазки» — ` +
                `и правило пойдёт само. Отправить как есть можно вручную, ` +
                `сняв правило (×)`
              : dry
                ? raids[rule.def]?.reserve?.next > 0
                  ? "Место разобрано. Правило ждёт, пока там наберётся целая " +
                    "ходка. Сходить за остатком можно вручную, сняв правило (×)"
                  : "Всё, что этот отряд умеет унести, с места уже вынесли. " +
                    "За образцами нужен прибор сбора"
                : "";
  // Слово — причина простоя, а не обычное состояние: его стоит показать
  // и у отряда в списке.
  const stuck = !!nogate || blocked || (!!hold && !node.busy);
  return { label, state, hold, blocked, nogate, stuck };
}

export function setSquadDelArmed(v) {
  squadDelArmed = v;
}
