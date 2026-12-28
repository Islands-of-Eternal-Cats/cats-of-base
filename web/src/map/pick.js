// Что под точкой карты: клетка, кот.

import { mapCells, meta } from "../state.js";
import { TILE } from "./const.js";
import { world } from "./stage.js";
import { units } from "./cats.js";

// Где курсор был в последний раз. Маска приезжает **следующим кадром** после
// того, как рамку заказали, а перерисовывает рамку движение мыши, — то есть без
// этой позиции крест появлялся бы, только когда игрок дёрнет курсор ещё раз.
export let hoverAt = null;

export function tileAt(global) {
  if (!meta) return null;
  const p = world.toLocal(global);
  const tx = Math.floor(p.x / TILE);
  const ty = Math.floor(p.y / TILE);
  if (tx < 0 || ty < 0 || tx >= meta.width || ty >= meta.height) return null;
  return { tx, ty };
}

export function isWalkable(tx, ty) {
  return mapCells && mapCells[ty * meta.width + tx] >= 0;
}

// Клетка, в которой кот **нарисован** (§12.140). Не то же, что клетка ядра:
// кот числится в той, из которой вышел, пока не дойдёт, — а попадание мышью
// обязано считаться по тому, что игрок видит. На ×1 кот идёт три клетки в
// секунду и в пути находится почти всегда: считай по ядру — и клик по бегущему
// коту промахивался бы почти каждый раз.
//
// Второго реестра ради этого не заводим: узел и есть источник.
function drawnCell(c) {
  return { x: Math.floor(c.x / TILE), y: Math.floor(c.y / TILE) };
}

export function unitAt(tx, ty) {
  for (const [id, c] of units) {
    if (!c.visible) continue;
    const at = drawnCell(c);
    if (at.x === tx && at.y === ty) return id;
  }
  return null;
}

// Все коты на клетке — для панели. `unitAt` берёт первого и остаётся как есть:
// он в горячем пути `updateHover`, на каждом движении мыши. Порядок `units`
// идёт из порядка сущностей ECS и для показа недетерминирован, поэтому сортируем
// по имени: список, который сам себя перетасовывает, читается как мельтешение.
export function unitsAt(tx, ty) {
  const found = [];
  for (const [id, c] of units) {
    if (!c.visible) continue;
    const at = drawnCell(c);
    if (at.x === tx && at.y === ty) found.push(id);
  }
  return found.sort();
}

export function setHoverAt(v) {
  hoverAt = v;
}
