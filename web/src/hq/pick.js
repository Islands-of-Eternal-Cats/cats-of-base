// Кто идёт: выбранные группы и свободные коты.

import { sendAction, worker } from "../command.js";
import {
  crewEdit,
  crewStay,
  lead,
  nearbyPick,
  pickedHex,
  placeKey,
  raidUi,
  setCrewEdit,
  setLead,
  setPickedHex,
  setRenameDue,
  setRosterView,
  setTripReveal,
  setViewPlace,
  squadJoin,
} from "./state.js";
import { lastSnap, missionsOut, nodes } from "../state.js";
import {
  leadNode,
  leadTrip,
  missionHolds,
  pickAt,
  sceneRaid,
  squadRuled,
  takesOrders,
} from "./raids.js";
import { renderRaidWindow } from "./window.js";
import { nodeAt } from "../labels.js";
import { tripFold } from "./roster.js";
import { tripPoint } from "./trips.js";
import { plural } from "../ui/text.js";

// «+» — зачислить в отряд, который правят (свободного или из соседнего
// отряда: `enlist` сам снимает прежнюю приписку, §12.61); «−» — исключить.
export const crewAdd = (b) => {
  if (b.classList.contains("off")) return;
  const [x, y] = [Number(b.dataset.x), Number(b.dataset.y)];
  sendAction({ type: "enlist", id: b.dataset.id, x, y });
  focusOnJoin(b.dataset.id, x, y);
};

export const crewOut = (b) => {
  if (b.classList.contains("off")) return;
  sendAction({
    type: "dismiss",
    id: b.dataset.id,
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
  });
};

export function crewEditRow(pick) {
  const b = pick.closest(".crew-row")?.querySelector(".crew-edit");
  if (b) (b.classList.contains("crew-out") ? crewOut : crewAdd)(b);
}

// Сменить выбранный отряд (§12.584) — единственная дорога. Взятые с прежним
// снимаются вместе с ним. `alone` — и отметки свободных тоже: отряд в деле и
// правка состава смеси не берут.
export function pickLead(at, alone = false) {
  setLead(at && { x: at.x, y: at.y });
  squadJoin.clear();
  if (alone) {
    nearbyPick.clear();
    syncNearbyPick();
  }
}

// Взят ли отряд в вылазку: ведущий или добавленный (§12.489).
export function squadPicked(x, y) {
  const n = leadNode();
  return (n?.x === x && n?.y === y) || squadJoin.has(`${x},${y}`);
}

// Взята ли шапка дома: группа — выбором, остаток ушедшей (§12.616) — отметками.
export const groupPicked = (n) =>
  n.busy
    ? restCats(n).some((id) => nearbyPick.has(id))
    : squadPicked(n.x, n.y);

const restCats = (n) => (n.crew ?? []).filter(isSpare);

// Взята ли она одна, без других групп и отмеченных котов.
export function groupAlone(n) {
  const now = leadNode();
  const team = now && !now.busy;
  if (!groupPicked(n)) return false;
  if (!n.busy) return !squadJoin.size && !nearbyPick.size;
  const ids = restCats(n);
  return !team && [...nearbyPick].every((id) => ids.includes(id));
}

// Что сделают «+» и Shift+клик по группе дома (§12.652): `+` — добавить к
// выбранным, `−` — убрать, пусто — добавлять не к чему. Одно выражение на
// полоску и список.
export function groupMark(n) {
  if (crewEdit || squadRuled(n) || (n.busy && !restCats(n).length)) return "";
  if (groupPicked(n)) return groupAlone(n) ? "" : "−";
  const now = leadNode();
  return (now && !now.busy) || nearbyPick.size ? "+" : "";
}

export const markTip = (mark) =>
  mark === "+"
    ? "Добавить к выбранным (Shift+клик по группе)"
    : "Убрать из выбранных (Shift+клик по группе)";

// Выбор отряда в штабе (§12.489, §12.652) — одно выражение на шапку, полоску и
// строку кота. Клик оставляет выбранной одну эту группу, повторный снимает;
// `add` — прибавляет её к выбору или убирает из него. Отряд в деле выбирается
// один: его колонка — карточка идущей вылазки, смешивать его не с кем. Правку
// состава любая смена выбора снимает (§12.359).
export function pickSquad(x, y, add = false) {
  const n = pickAt(x, y);
  // Отряд правила не выбирается (§12.438): причина — в подсказке шапки.
  if (!n || squadRuled(n)) return;
  ({ x, y } = n);
  const key = `${x},${y}`;
  const now = leadNode();
  const here = now?.x === x && now?.y === y;
  setCrewEdit(null);
  // Отряд, который слушает приказы (§12.498, §12.531), повторным кликом
  // снимается, как отряд дома: его выбирают командовать, и снятый выбор — это
  // «приказов больше не даю».
  const field =
    n.busy && takesOrders(missionsOut.find((m) => missionHolds(m, x, y)));
  if (n.busy) {
    // Отряд в деле, который приказов не слушает, не снимается (§12.362): снятый
    // выбор подменял его карточку вылазки чужими заказами.
    pickLead(field && here ? null : n, true);
  } else if (!add) {
    pickLead(groupAlone(n) ? null : n, true);
  } else if (here) {
    // Снят ведущий — ведёт следующий взятый, иначе идут одни отмеченные.
    const [next, ...rest] = squadJoin;
    pickLead(next ? nodeAt(...next.split(",").map(Number)) : null);
    for (const k of rest) squadJoin.add(k);
  } else if (squadJoin.has(key)) {
    squadJoin.delete(key);
  } else if (now && !now.busy) {
    squadJoin.add(key);
  } else {
    // Ведущего нет или он в деле — этот отряд становится ведущим; отметки
    // свободных остаются (у отряда в деле их не бывает).
    pickLead(n);
  }
  renderRaidWindow();
}

let crewStaySent = "";

export function syncStay() {
  const cats = lastSnap?.entities ?? [];
  for (const id of crewStay) {
    const e = cats.find((c) => c.id === id);
    const n = e && nodeAt(e.crew.x, e.crew.y);
    if (!n || n.busy || squadRuled(n) || !squadPicked(n.x, n.y))
      crewStay.delete(id);
  }
  const key = [...crewStay].join(",");
  if (key === crewStaySent) return;
  crewStaySent = key;
  worker.postMessage({ type: "setStay", units: [...crewStay] });
}

// Клик по коту взятой группы (§12.524): оставить дома или вернуть. Последнего
// идущего не оставляют — снимается вся группа.
export function toggleStay(id, n) {
  if (crewStay.has(id)) crewStay.delete(id);
  else if (n.crew.some((c) => c !== id && !crewStay.has(c))) crewStay.add(id);
  else return pickSquad(n.x, n.y, true);
  syncStay();
  renderRaidWindow();
}

// Выбрать отряд в деле — с карты, из списка или из полоски; повторно — снять.
// Места его задания это не выбирает: щёлкнули по отряду — ответ о нём (§12.582).
export function pickTrip(m) {
  if (sceneRaid(m)) return;
  const key = tripFold(m);
  const off = leadTrip() === m && !pickedHex;
  setPickedHex(null);
  setRosterView(null);
  setViewPlace(placeKey());
  setCrewEdit(null);
  if (off) pickLead(null, true);
  else {
    leadTo(m);
    setTripReveal(tripPoint(m));
  }
  renderRaidWindow();
  raidUi?.crew
    .querySelector(`[data-trip="${CSS.escape(key)}"]`)
    ?.scrollIntoView({ block: "nearest" });
}

// Отряды, взятые вместе с ведущим `x, y` (§12.489), — клетками подряд, как их
// ждут `launchNodes` и `sortie`.
export function joinedCells(x, y) {
  return [...squadJoin]
    .map((k) => k.split(",").map(Number))
    .filter(([jx, jy]) => {
      const n = nodeAt(jx, jy);
      return n && !n.busy && !squadRuled(n) && !(jx === x && jy === y);
    })
    .flat();
}

// Единственный кот базы, если он свободен (§12.373): в списке штаба больше
// никого нет — ни в отрядах, ни на вылазке, ни в плену. Иначе `null`.
export function soloFreeCat() {
  const all = lastSnap?.entities ?? [];
  const free = lastSnap?.free ?? [];
  return all.length === 1 && free.length === 1 && free[0] === all[0].id
    ? free[0]
    : null;
}

// Единственный отряд дома, и никого больше выбирать не из кого (§12.390):
// ни другого отряда дома, ни свободного кота на базе. Ключ — клетка стола,
// а не узел: узлы снимка пересоздаются каждым кадром.
export function soloFreeSquad() {
  // Отряд правила не в счёт (§12.438): он не выбирается.
  const home = nodes.filter((n) => !n.busy && !squadRuled(n));
  if (home.length !== 1) return null;
  return anyLooseCat() ? null : `${home[0].x},${home[0].y}`;
}

// Каким `soloFreeSquad` был в прошлый раз — по той же причине, что `soloSeen`.
export let soloSquadSeen = null;

// Состав выбранного отряда, пока он в деле (§12.684): `teams` — его группы, ключи
// «x,y», ведущая первой; `cats` — все, кто ушёл. Вернулся — выбранными остаются
// они же, и отряд можно послать снова.
let away = null;

// Кого только что послали с базы (§12.684): `{x, y}` ведущей группы или `ids`
// котов без групп. `hex` — ключ пустого гекса из «Дойти сюда»: карточки похода на
// нём нет, и он снимается.
let sent = null;

export function noteSent(who) {
  sent = { ...who, tick: lastSnap?.tick ?? 0 };
}

// Отряд ушёл с базы — выбранным остаётся он же. Группа держит выбор сама, а
// отметки котов без групп с уходом гаснут: вместо них выбираем их вылазку. Ждём
// снимка, а не клика: отказало ядро — набранный состав цел. Игрок успел выбрать
// другого — его выбор не трогаем.
export function settleSent() {
  if (!sent) return;
  const { x, y, ids, hex, tick } = sent;
  const gone = ids
    ? !ids.some((id) => (lastSnap.free ?? []).includes(id))
    : nodeAt(x, y)?.busy;
  if (!gone) {
    if ((lastSnap.tick ?? 0) > tick + 30) sent = null;
    return;
  }
  sent = null;
  if (hex && hex === placeKey()) setPickedHex(null);
  if (ids) {
    for (const id of ids) nearbyPick.delete(id);
    syncNearbyPick();
    const m = missionsOut.find((o) => ids.some((id) => o.squad.includes(id)));
    if (m && !sceneRaid(m) && !lead && !nearbyPick.size) leadTo(m);
  }
}

// Выбрать вылазку. Приказать ей нельзя (автоповтор, «Пошарить рядом») — только
// смотреть.
function leadTo(m) {
  pickLead(pickAt(m.x, m.y), true);
  if (!leadNode()) setLead({ trip: tripFold(m) });
}

// Сверить выбор со снимком: кадр за кадром выбранный отряд уходит, возвращается
// или пропадает. Пропал или встал на правило (§12.438) — не выбран никто:
// другого отряда вид за игрока не берёт (§12.584).
export function settleLead() {
  const m = lead && leadTrip();
  const at = leadNode();
  // Группа, ушедшая в составе чужого отряда, отдаёт выбор ему (§12.540).
  if (at) setLead({ x: at.x, y: at.y });
  if (m) {
    away = {
      teams: [[m.x, m.y], ...(m.joined ?? [])]
        .filter(([x, y]) => nodeAt(x, y))
        .map(([x, y]) => `${x},${y}`),
      cats: m.squad,
    };
    return;
  }
  const back = away;
  away = null;
  if (!at) setLead(null);
  if (!back || (at ? !back.teams.includes(`${at.x},${at.y}`) : back.teams.length))
    return;
  // Вернулись: ведёт верхняя из групп — дома они стоят порядком `nodes`, и выбор
  // иначе оказался бы на съехавшей вниз (§12.505). Остальные взяты вместе с ней.
  const [top, ...rest] = nodes.filter(
    (n) => !n.busy && !squadRuled(n) && back.teams.includes(`${n.x},${n.y}`),
  );
  if (top) setLead({ x: top.x, y: top.y });
  for (const n of rest) squadJoin.add(`${n.x},${n.y}`);
  const cats = back.cats.filter((id) => (lastSnap.free ?? []).includes(id));
  for (const id of cats) nearbyPick.add(id);
  if (cats.length) syncNearbyPick();
}

// Кого выбрать, когда окно открыли, не назвав отряда (дверь тулбара): первый
// свободный, иначе первый по порядку.
export const firstLead = () =>
  nodes.find((n) => !n.busy && !squadRuled(n)) ??
  nodes.find((n) => !squadRuled(n)) ??
  null;

// Кот ушёл в отряд (§12.412): `{id, x, y, tick}` — чего ждём от ядра. Когда
// кот встал в состав и свободных на базе не осталось, этот
// отряд выбирается: отмечать больше некого, а идти теперь ему. Команда могла
// не пройти — тогда ожидание гаснет само через пару секунд мира.
// `x`/`y` пусты — ждём любой отряд (новый, §12.504: ключ его виду заранее не
// известен); `fresh` — это новый отряд: выбрать его в любом случае и открыть
// правку с полем имени (`renameDue`).
let joinFocus = null;

export function focusOnJoin(id, x, y, fresh = false) {
  joinFocus = { id, x, y, fresh, tick: lastSnap?.tick ?? 0 };
}

// Есть ли на базе кот без отряда — то же выражение, что в `soloFreeSquad`.
function anyLooseCat() {
  return (lastSnap?.entities ?? []).some(
    (e) =>
      !e.away &&
      !(e.crew.x !== -1) &&
      !(e.post.x !== -1 && nodeAt(e.post.x, e.post.y)),
  );
}

export function applyJoinFocus() {
  const f = joinFocus;
  if (!f || !lastSnap) return;
  const e = (lastSnap.entities ?? []).find((u) => u.id === f.id);
  const joined =
    e &&
    (f.x == null
      ? e.crew.x !== -1
      : e.crew.x === f.x && e.crew.y === f.y);
  if (!joined) {
    if ((lastSnap.tick ?? 0) > f.tick + 30) joinFocus = null;
    return;
  }
  joinFocus = null;
  if (f.x == null) {
    f.x = e.crew.x;
    f.y = e.crew.y;
  }
  const n = nodeAt(f.x, f.y);
  if (!n || squadRuled(n)) return;
  if (f.fresh) {
    setCrewEdit(`${f.x},${f.y}`);
    setRenameDue({ x: f.x, y: f.y });
  } else if (anyLooseCat()) return;
  pickLead(f, true);
}

// Каким `soloFreeCat` был в прошлый раз: автовыбор срабатывает на **смене**
// (окно открылось, кот вернулся с вылазки), а не каждым кадром, — иначе
// снятую игроком отметку тут же ставило бы обратно.
export let soloSeen = null;

// Отмеченных ядро должно знать: прогноз карточки «Пошарить» оно считает тем
// же `NodeSnap`, что у отряда, — по этим котам. Мир это не меняет.
export function syncNearbyPick() {
  worker.postMessage({ type: "setNearbyPick", units: [...nearbyPick] });
}

// Какие отряды выбраны в смесь (§12.469) — для прогноза `combo`; шлём только
// на изменении: окно рисуется каждым снимком.
let squadPickSent = "";

export function syncSquadPick(cells) {
  const key = cells.join(",");
  if (key === squadPickSent) return;
  squadPickSent = key;
  worker.postMessage({ type: "setSquadPick", cells });
}

export function crewEditing(x, y) {
  return crewEdit === `${x},${y}`;
}

// Остаток ушедшей группы (§12.616): в группе, но на вылазку свободен.
export const isSpare = (id) =>
  (lastSnap?.free ?? []).includes(id) &&
  (lastSnap?.entities ?? []).some((e) => e.id === id && e.crew.x !== -1);

// Шапка остатка: взять всех, кто свободен. Клик и `add` — как у `pickSquad`.
export function pickRest(x, y, add = false) {
  const n = nodeAt(x, y);
  const ids = n ? restCats(n) : [];
  if (!ids.length) return;
  const all = ids.every((id) => nearbyPick.has(id));
  const off = all && (add || groupAlone(n));
  const now = leadNode();
  if (!add || !now || now.busy) pickLead(null, !add);
  setCrewEdit(null);
  for (const id of ids) off ? nearbyPick.delete(id) : nearbyPick.add(id);
  syncNearbyPick();
  renderRaidWindow();
}

// Шапка дома, какой бы она ни была: группа или её остаток.
export const pickGroup = (n, add) =>
  (n.busy ? pickRest : pickSquad)(n.x, n.y, add);

// Что сделает «+ Отряд» сейчас (§12.504): `new` — отряд из отмеченных
// свободных, `join` — влить их в выбранный отряд дома, `off` — причина словом.
// Одно выражение на подпись, подсказку и клик.
export function squadNewPlan() {
  const free = new Set(lastSnap?.free ?? []);
  // Остаток группы (§12.616) уже в группе: переводит его правка состава.
  const cats = [...nearbyPick].filter((id) => free.has(id) && !isSpare(id));
  const named = leadNode();
  const sel = named && !named.busy ? named : null;
  const joins = [...squadJoin].filter((k) => {
    const n = nodeAt(...k.split(",").map(Number));
    return n && !n.busy && !squadRuled(n) && n !== sel;
  });
  const squads = sel ? 1 + joins.length : 0;
  if (squads > 1)
    return {
      mode: "off",
      label: "+ Группа",
      tip: "Выбрано несколько групп — группы не сливаются. Чтобы перевести котов, перетащите их",
    };
  if (!cats.length)
    return {
      mode: "off",
      label: "+ Группа",
      tip: sel
        ? `Отметьте свободных котов — они вольются в «${sel.name}»`
        : "Отметьте свободных котов — из них соберётся группа",
    };
  if (sel)
    return {
      mode: "join",
      cats,
      sel,
      label: `+ в «${sel.name}»`,
      tip: `Зачислить в «${sel.name}»: ${plural(cats.length, "кот", "кота", "котов")}`,
    };
  return {
    mode: "new",
    cats,
    label: "+ Группа",
    tip: `Новая группа из отмеченных: ${plural(cats.length, "кот", "кота", "котов")}. Стол вылазка возьмёт свободный сама`,
  };
}

export function setSoloSquadSeen(v) {
  soloSquadSeen = v;
}

export function dropAway() {
  away = null;
}

export function setSoloSeen(v) {
  soloSeen = v;
}
