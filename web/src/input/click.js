// Клик в режиме курсора: выбор кота и клетки, приказ.

import {
  lastSnap,
  mapCells,
  meta,
  orders,
  selectedCell,
  selectedUnits,
  setSelectedCell,
  setSelectedUnits,
} from "../state.js";
import { updateSelectionOverlay } from "../map/marks.js";
import { worker } from "../command.js";
import {
  HAND_DOORS,
  HAND_REFUSALS,
  HAND_WORDS,
  handAimKey,
  handOnCell,
  lastHand,
} from "../hand.js";
import { isWalkable, tileAt, unitAt } from "../map/pick.js";
import { openRaidWindow } from "../hq/window.js";
import { cellSection } from "../panels/cell.js";
import { openOnly, sections } from "../toolbar/sections.js";

// Выбрать кота; `add` (Shift) — добавить в отряд или убрать из него.
export function selectUnit(id, add) {
  if (!add) setSelectedUnits([id]);
  else if (selectedUnits.includes(id))
    setSelectedUnits(selectedUnits.filter((u) => u !== id));
  else selectedUnits.push(id);
  updateSelectionOverlay();
}

// Режим курсора. Приказ здесь **двухшаговый** (§12.58): первый клик по клетке
// только показывает, что на ней (и выбирает кота, если тот там стоит), а
// отправляет туда котов повторный клик по **той же** клетке.
//
// Так дороже ровно то, чем пользуются редко. Приказ в этой игре — намеренная
// оговорка к единственному правилу ввода (§12.16: «игрок размечает работу,
// исполнителя выбирает симуляция»), и в петле игры его нет вовсе: уборка,
// снаряжение, сон и дремота на котах, остальное — рамки и кнопки. А осмотр
// клетки нужен постоянно, и он теперь ничего не стоит и ничем не грозит.
//
// Таймера двойного клика нет намеренно: «повторный» здесь значит «клетка уже
// выбрана», и передумать можно сколько угодно долго — как и не спешить.
export function command(global, add) {
  const t = tileAt(global);
  if (!t) return;
  const same =
    selectedCell && selectedCell.x === t.tx && selectedCell.y === t.ty;
  // Панель следует за кликом всегда, даже когда тот же клик отдаёт приказ:
  // иначе клетку под котом не осмотреть вовсе — клик по ней выбирает кота, и
  // получается замкнутый круг.
  setSelectedCell({ x: t.tx, y: t.ty });
  revealSection(t.tx, t.ty);
  const hit = unitAt(t.tx, t.ty);
  // Shift — чистый набор отряда, обеими руками: приказа он не даёт никогда, и
  // клетку под собой не взводит. Иначе шаг «набрал троих» пришлось бы считать
  // первым кликом, и четвёртый Shift-клик угонял бы отряд.
  if (add) {
    if (hit) selectUnit(hit, true);
    else updateSelectionOverlay();
    return;
  }
  // Повторный клик по клетке с котом, когда никто не выбран, снова выбирает
  // его: снятие выделения (второй клик) оставляет клетку выбранной, и без этой
  // оговорки третий клик уходил бы в приказ пустому списку — то есть молча не
  // делал бы ничего.
  if (!same || (hit && !selectedUnits.length)) {
    if (hit) selectUnit(hit);
    else updateSelectionOverlay();
    return;
  }
  // Повторный клик, которому нечего приказать, снимает выделение, как Escape
  // (§12.430, §12.537): иначе он не делал бы ничего.
  if (cellDeselects()) {
    clearSelection();
    return;
  }
  const hand = handOnCell();
  if (hand && HAND_DOORS[hand]) {
    // Окно открывается **на клике**, а не когда кот дошёл (§12.349, §12.101):
    // второй клик — осознанный жест, и что откроется, подсказка назвала
    // заранее. Кот идёт к шлюзу, только когда в штабе выбрано дело.
    if (hand === "nearby") openRaidWindow(null, null, selectedUnits);
    else {
      const e = lastSnap?.entities?.find((u) => u.id === selectedUnits[0]);
      if (e && e.crew_x !== -1) openRaidWindow(e.crew_x, e.crew_y);
      else openRaidWindow();
    }
    return;
  }
  if (hand && HAND_WORDS[hand]) {
    // Метки приказа нет: работают с соседней клетки, и встать на эту кот не обязан.
    for (const id of selectedUnits) {
      worker.postMessage({ type: "move", id, x: t.tx, y: t.ty });
      orders.delete(id);
    }
  } else if (cellReleases()) {
    setSelectedUnits([]);
  } else if (isWalkable(t.tx, t.ty)) {
    // Приказ уходит каждому выбранному: коты друг друга не блокируют, и толпа
    // на одной клетке — законное состояние (см. `set_target` в ядре).
    for (const id of selectedUnits) {
      worker.postMessage({ type: "move", id, x: t.tx, y: t.ty });
      orders.set(id, { x: t.tx, y: t.ty });
    }
  }
  updateSelectionOverlay();
}

let handKey = "";

export function syncHandAim() {
  const key = handAimKey();
  if (key === handKey) return;
  handKey = key;
  worker.postMessage({
    type: "setHandAim",
    aim: selectedCell && {
      key,
      id: selectedUnits[0] ?? "",
      x: selectedCell.x,
      y: selectedCell.y,
    },
  });
}

// Клик по функциональной клетке раскрывает её раздел тулбара (§12.55). Это
// **только вид**: ни одной команды отсюда не уходит, и решение по-прежнему
// принимается в одном месте — просто игрок туда попадает, ткнув в комнату.
//
// Открываем на первом клике, а не на втором: осмотр и есть «покажи, что тут», а
// второй клик занят приказом.
function revealSection(tx, ty) {
  if (!mapCells || !meta) return;
  const tile = mapCells[ty * meta.width + tx];
  const def = tile >= 0 ? meta.palette[tile] : null;
  const section = def ? cellSection(def) : null;
  // Раздела нет — раскрывать нечего, и уже открытый не трогаем: захлопывать
  // палитру на каждый клик по полу значит отбирать у игрока инструмент.
  if (section && sections.some((s) => s.title === section)) openOnly(section);
}

// Что сделает повторный клик по выбранной клетке. Обе половины считаются одним
// местом на троих читателей — сам клик, уголки на карте и строка в панели: то,
// что игрок видит обещанным, и то, что он получает, обязано быть одним
// выражением, иначе обещание однажды разойдётся с делом (§4.4).
//
// Отпустит — если единственный выбранный кот стоит на этой самой клетке: слать
// его туда, где он уже есть, нечего.
function cellReleases() {
  if (!selectedCell || selectedUnits.length !== 1) return false;
  return unitAt(selectedCell.x, selectedCell.y) === selectedUnits[0];
}

// Снимет выделение — если приказывать некому или нечего. Котов не выбрано и на
// клетке кота нет (§12.430; с котом на клетке второй клик снова выбирает его,
// см. `command`) — либо выбраны, но клетка им не отвечает (§12.537): скала, на
// которую не встать, или отказ, уже названный в панели. Ответ ядра про эту
// клетку ещё не пришёл — не решаем: полка и завал тоже непроходимы, а приказ
// у них есть.
function cellDeselects() {
  if (!selectedCell) return false;
  const { x, y } = selectedCell;
  if (!selectedUnits.length) return !unitAt(x, y);
  if (lastHand?.key !== handAimKey()) return false;
  const hand = handOnCell();
  return hand ? !!HAND_REFUSALS[hand] : !isWalkable(x, y);
}

// Взведена — если по клетке есть кого отправить и есть куда идти.
export function cellIsArmed() {
  if (!selectedCell || !selectedUnits.length) return false;
  return isWalkable(selectedCell.x, selectedCell.y) && !cellReleases();
}

// Снять выделение целиком: и клетку, и котов.
export function clearSelection() {
  setSelectedCell(null);
  setSelectedUnits([]);
  updateSelectionOverlay();
}
