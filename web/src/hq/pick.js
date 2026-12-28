// Кто идёт: выбранные группы и свободные коты.

import { sendAction, worker } from "../command.js";
import {
  crewEdit,
  crewStay,
  nearbyPick,
  placeKey,
  raidHome,
  raidUi,
  raidWinAt,
  rosterView,
  setCrewEdit,
  setRaidHome,
  setRaidWinAt,
  setRenameDue,
  setRosterView,
  setTripReveal,
  setViewPlace,
  squadJoin,
} from "./state.js";
import { lastSnap, missionsOut, nodes } from "../state.js";
import {
  missionHolds,
  pickAt,
  sceneRaid,
  squadRuled,
  takesOrders,
} from "./raids.js";
import { renderRaidWindow } from "./window.js";
import { nodeAt } from "../labels.js";
import { clearMapPick, dropMapPick } from "./aim.js";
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

// Взят ли отряд в вылазку: ведущий или добавленный (§12.489).
export function squadPicked(x, y) {
  return (
    (!raidHome && raidWinAt?.x === x && raidWinAt?.y === y) ||
    squadJoin.has(`${x},${y}`)
  );
}

// Выбор отряда в штабе (§12.489) — одно выражение на шапку и строку кота.
// Отряд дома прибавляется к выбору (или снимается с него), отряд в деле
// выбирается один: его колонка — карточка идущей вылазки, смешивать его не с
// кем. Правку состава любая смена выбора снимает (§12.359).
export function pickSquad(x, y) {
  const n = pickAt(x, y);
  // Отряд правила не выбирается (§12.438): причина — в подсказке шапки.
  if (!n || squadRuled(n)) return;
  ({ x, y } = n);
  const key = `${x},${y}`;
  const lead = raidHome ? null : raidWinAt && pickAt(raidWinAt.x, raidWinAt.y);
  const leadHere = lead && lead.x === x && lead.y === y;
  setCrewEdit(null);
  // Отряд, который слушает приказы (§12.498, §12.531), повторным кликом
  // снимается, как отряд дома: его выбирают командовать, и снятый выбор — это
  // «приказов больше не даю».
  const field =
    n.busy && takesOrders(missionsOut.find((m) => missionHolds(m, x, y)));
  if (field && leadHere) {
    setRaidHome(true);
    setRaidWinAt(null);
  } else if (n.busy) {
    // Отряд в деле повторным кликом не снимается (§12.362): снятый выбор
    // подменял его карточку вылазки чужими заказами. Полевого это не касается.
    setRaidHome(false);
    setRaidWinAt({ x, y });
    nearbyPick.clear();
    squadJoin.clear();
  } else if (leadHere) {
    // Снят ведущий — ведёт следующий взятый, иначе идут одни отмеченные.
    const [next] = squadJoin;
    if (next) {
      squadJoin.delete(next);
      const [nx, ny] = next.split(",").map(Number);
      setRaidWinAt({ x: nx, y: ny });
    } else {
      setRaidHome(true);
      setRaidWinAt(null);
    }
  } else if (squadJoin.has(key)) {
    squadJoin.delete(key);
  } else if (lead && !lead.busy) {
    squadJoin.add(key);
  } else {
    // Ведущего нет или он в деле — этот отряд становится ведущим; отметки
    // свободных остаются (у отряда в деле их не бывает).
    setRaidHome(false);
    setRaidWinAt({ x, y });
    squadJoin.clear();
  }
  syncNearbyPick();
  renderRaidWindow();
}

let crewStaySent = "";

export function syncStay() {
  const cats = lastSnap?.entities ?? [];
  for (const id of crewStay) {
    const e = cats.find((c) => c.id === id);
    const n = e && nodeAt(e.crew_x, e.crew_y);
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
  else return pickSquad(n.x, n.y);
  syncStay();
  renderRaidWindow();
}

// Выбрать отряд в деле — с карты, из списка или из полоски; повторно — снять.
// Места его задания это не выбирает: щёлкнули по отряду — ответ о нём (§12.582).
export function pickTrip(m) {
  if (sceneRaid(m)) return;
  const key = tripFold(m);
  const n = pickAt(m.x, m.y);
  const mine = !raidHome && n && raidWinAt?.x === n.x && raidWinAt?.y === n.y;
  if (rosterView?.k === "trip" && rosterView.key === key) {
    if (mine) {
      setRaidHome(true);
      setRaidWinAt(null);
    }
    setRosterView(null);
    clearMapPick();
    return;
  }
  dropMapPick();
  setRosterView({ k: "trip", key });
  setViewPlace(placeKey());
  setTripReveal(tripPoint(m));
  if (n && !mine) pickSquad(n.x, n.y);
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

// Отряды смешанной вылазки, на ведущем которой стоит выбор (§12.505): ключи
// «x,y», ведущий первым. Пока вылазка в деле, её блок рисует ведущего первым,
// а дома отряды стоят порядком `nodes` — и выбор, переживший возвращение,
// оказывался на отряде, который вдруг съехал вниз. На возвращении выбор
// переходит к верхнему из вернувшихся.
export let awayTeams = null;

// Стоял ли выбор на вылазке без отрядов (§12.523) в прошлый раз.
let looseSeen = false;

export function settleReturnedPick() {
  const at = raidHome ? null : raidWinAt && pickAt(raidWinAt.x, raidWinAt.y);
  // Вылазка без отрядов кончилась (§12.523) — выбирать больше нечего: запасной
  // узел подставил бы отряд, которого игрок не выбирал.
  if (looseSeen && !at && !raidHome) {
    setRaidHome(true);
    setRaidWinAt(null);
  }
  looseSeen = !!at?.loose;
  if (!at) {
    awayTeams = null;
    return;
  }
  if (at.busy) {
    const m = missionsOut.find((m) => missionHolds(m, at.x, at.y));
    awayTeams =
      m && (m.joined ?? []).length
        ? [[m.x, m.y], ...m.joined].map(([x, y]) => `${x},${y}`)
        : null;
    return;
  }
  const teams = awayTeams;
  awayTeams = null;
  if (!teams?.includes(`${at.x},${at.y}`)) return;
  const top = nodes.find(
    (n) => !n.busy && !squadRuled(n) && teams.includes(`${n.x},${n.y}`),
  );
  if (top) setRaidWinAt({ x: top.x, y: top.y });
}

// Кот ушёл в отряд (§12.412): `{id, x, y, tick}` — чего ждём от ядра. Когда
// кот встал в состав или радистом и свободных на базе не осталось, этот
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
      !(e.crew_x !== -1) &&
      !(e.post_x !== -1 && nodeAt(e.post_x, e.post_y)),
  );
}

export function applyJoinFocus() {
  const f = joinFocus;
  if (!f || !lastSnap) return;
  const e = (lastSnap.entities ?? []).find((u) => u.id === f.id);
  const joined =
    e &&
    (f.x == null
      ? e.crew_x !== -1
      : (e.crew_x === f.x && e.crew_y === f.y) ||
        (e.post_x === f.x && e.post_y === f.y));
  if (!joined) {
    if ((lastSnap.tick ?? 0) > f.tick + 30) joinFocus = null;
    return;
  }
  joinFocus = null;
  if (f.x == null) {
    f.x = e.crew_x;
    f.y = e.crew_y;
  }
  const n = nodeAt(f.x, f.y);
  if (!n || squadRuled(n)) return;
  if (f.fresh) {
    setCrewEdit(`${f.x},${f.y}`);
    setRenameDue({ x: f.x, y: f.y });
  } else if (anyLooseCat()) return;
  setRaidWinAt({ x: f.x, y: f.y });
  setRaidHome(false);
  nearbyPick.clear();
  squadJoin.clear();
  syncNearbyPick();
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

// Что сделает «+ Отряд» сейчас (§12.504): `new` — отряд из отмеченных
// свободных, `join` — влить их в выбранный отряд дома, `off` — причина словом.
// Одно выражение на подпись, подсказку и клик.
export function squadNewPlan() {
  const free = new Set(lastSnap?.free ?? []);
  const cats = [...nearbyPick].filter((id) => free.has(id));
  const named = raidHome ? null : raidWinAt && nodeAt(raidWinAt.x, raidWinAt.y);
  const sel = named && !named.busy && !squadRuled(named) ? named : null;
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

export function setAwayTeams(v) {
  awayTeams = v;
}

export function setSoloSeen(v) {
  soloSeen = v;
}
