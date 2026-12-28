// Нажатия на карту: рамка стройки и сноса, постановка штампа.

import { play } from "../sound.js";
import { buildRot, buildStruct, buildTile, mode } from "../state.js";
import { worker } from "../command.js";
import { app, hoverRect } from "../map/stage.js";
import { updateHover } from "./hover.js";
import { tileAt } from "../map/pick.js";
import { command } from "./click.js";
import { openOnly } from "../toolbar/sections.js";
import { selectCursor, toolInHand } from "../toolbar/mode.js";

export let dragFrom = null; // якорь рамки (клетка, где нажали), null = не тянем

export let dragTo = null; // текущий угол рамки; переживает выход курсора за карту

// режим постройки: игрок тянет рамку, отпускание применяет её целиком
export function rectOf(a, b) {
  return {
    x: Math.min(a.tx, b.tx),
    y: Math.min(a.ty, b.ty),
    w: Math.abs(a.tx - b.tx) + 1,
    h: Math.abs(a.ty - b.ty) + 1,
  };
}

// Один жест — одно сообщение: решение по рамке принимает ядро, а не рендер.
// Здесь оно принято быть и не может — списки чертежей и куч у нас из последнего
// снапшота, а на ×10 он отстаёт от симуляции на несколько тиков.
function applyDrag() {
  if (!dragFrom || !dragTo) return;
  const rect = rectOf(dragFrom, dragTo);
  play("blueprint");
  worker.postMessage({ type: "build", ...rect, tile: buildTile });
}

// `global` — где отпустили кнопку: подсветка сразу возвращается к одной клетке
// под курсором. Без этого рамка висела бы на экране до следующего движения мыши
// и читалась как «что-то ещё выделено».
export function endDrag(apply, global) {
  // В режиме стройки карта только строит и стирает: клик по коту застраивает
  // клетку под ним, а не выбирает его. Режим виден целиком — стены опущены,
  // поверх сетка, — и выбор кота посреди разметки читался бы как промах.
  // Выбрать кота — выйти из «Постройки».
  if (dragFrom && apply) applyDrag();
  dragFrom = null;
  dragTo = null;
  hoverRect.clear();
  if (global) updateHover(global);
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initDrag() {
  app.stage.on("pointerdown", (e) => {
    // Правая и средняя кнопки двигают камеру (§12.321) и в мир ничего не шлют.
    if (e.button !== 0) return;
    if (mode === "cursor") {
      command(e.global, e.shiftKey);
      return;
    }
    const t = tileAt(e.global);
    if (!t) return;
    // Клик по клетке в режиме стройки без инструмента — выход из режима, как
    // Escape (§12.457): раздел сворачивается, режим уходит. Клетку он при этом
    // не выбирает — один жест, одно действие.
    if (!toolInHand()) {
      openOnly(null);
      if (mode !== "cursor") selectCursor();
      return;
    }
    // Объект ставится одним кликом: размер у него свой, и тянуть его рамкой
    // значило бы дать игроку выбрать то, что уже выбрано в рулсете (§12.162).
    if (buildStruct >= 0) {
      worker.postMessage({
        type: "place",
        structure: buildStruct,
        x: t.tx,
        y: t.ty,
        rot: buildRot,
      });
      return;
    }
    dragFrom = t;
    dragTo = t;
    updateHover(e.global);
  });
  app.stage.on("pointermove", (e) => {
    const t = tileAt(e.global);
    if (dragFrom && t) dragTo = t;
    updateHover(e.global);
  });
  app.stage.on("pointerup", (e) => endDrag(true, e.global));
  // Курсор ушёл со сцены — применяем последнюю рамку в пределах карты: бросать
  // уже нарисованное выделение обиднее, чем применить его на клетку меньше.
  app.stage.on("pointerupoutside", (e) => endDrag(true, e.global));
}
