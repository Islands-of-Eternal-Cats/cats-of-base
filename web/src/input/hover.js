// Наведение: рамка под курсором, маска постройки, подсказка у курсора.

import {
  buildRot,
  buildStruct,
  buildTile,
  lastSnap,
  mapCells,
  meta,
  mode,
  selectedCell,
  selectedUnits,
} from "../state.js";
import { worker } from "../command.js";
import {
  buildMask,
  drawPlaceable,
  setBuildMask,
  structShape,
  structSlots,
} from "../map/place.js";
import { RUBBLE_TOOL, modeChrome } from "../toolbar/mode.js";
import { HAND_DOORS, HAND_REFUSALS, HAND_WORDS } from "../hand.js";
import {
  hoverAt,
  isWalkable,
  setHoverAt,
  tileAt,
  unitAt,
} from "../map/pick.js";
import { isRubble } from "../panels/cell.js";
import { topWindow } from "../windows/manager.js";
import { app, hoverRect } from "../map/stage.js";
import { COLORS, TILE, paletteColors } from "../map/const.js";
import { dragFrom, dragTo, rectOf } from "./drag.js";

// Что уже заказано у воркера — чтобы не слать одно и то же каждым движением
// мыши: рамка меняется на каждый `pointermove`, а инструмент почти никогда.
let maskAsked = "";

export let lastHover = null; // тот же ответ по клетке под курсором — цвет рамки наведения

let hoverTile = null; // клетка под курсором (только в режиме курсора)

export let hoverDrawn = ""; // по какому ответу рамка наведения нарисована последней

// Рамка наведения спрашивает ядро о клетке под курсором — тем же
// `hand_tag`, что и выбранная клетка, но отдельным прицелом: выбранная клетка
// держит панель, а курсор бегает.
let hoverAimKey = "";

function hoverKey() {
  return hoverTile && selectedUnits.length
    ? `${selectedUnits[0]}@${hoverTile.x},${hoverTile.y}`
    : "";
}

export function syncHoverAim() {
  const key = hoverKey();
  if (key === hoverAimKey) return;
  hoverAimKey = key;
  worker.postMessage({
    type: "setHoverAim",
    aim: key && {
      key,
      id: selectedUnits[0],
      x: hoverTile.x,
      y: hoverTile.y,
    },
  });
}

// Что сейчас решает вид рамки: прицел и ответ на него. Сменилось — перерисовать.
export function hoverSig() {
  const k = hoverKey();
  const h = lastHover && lastHover.key === k ? lastHover.verb : "?";
  return `${k}|${h}`;
}

// Прямоугольник, который объект займёт, поставленный якорем в клетку.
//
// Слоты (§12.283) входят в прямоугольник: стол стоит посередине своих мест, и
// рамка без них была бы рамкой одного стола.
function structRect(shape, tx, ty) {
  let w = 0;
  let h = 0;
  for (const [dx, dy] of [...shape, ...structSlots()]) {
    if (dx + 1 > w) w = dx + 1;
    if (dy + 1 > h) h = dy + 1;
  }
  return { x: tx, y: ty, w, h };
}

// Заказать у ядра маску правила доступа под то, что игрок держит в руке и
// куда целится. Рамку шлём вместе с тайлом: внутри неё правило считается с
// накоплением, как при самой разметке, — иначе превью обещало бы девять полок
// из мазка три на три, а разметилось бы восемь.
//
// Шлём только на изменение: `pointermove` частит, а лишнее сообщение заставляет
// воркер считать маску, которую он уже посчитал.
export function askBuildMask(r) {
  const build = mode === "build";
  const structure = build ? buildStruct : -1;
  // Объект и тайл взаимно исключают друг друга, и ядро спрашивают по-разному:
  // у тайла «можно ли сюда его», у объекта «встанет ли отсюда весь штамп».
  const tile = build && structure < 0 ? (buildTile ?? -1) : -1;
  const rect = r ? [r.x, r.y, r.w, r.h] : [0, 0, 0, 0];
  const key = `${tile}:${structure}:${buildRot}:${rect.join(",")}`;
  if (key === maskAsked) return;
  maskAsked = key;
  // Курсор и ластик правилу не подчиняются. «Расчистить» — подчиняется
  // (§12.432): его маска — неразмеченный завал.
  if (tile < 0 && tile !== RUBBLE_TOOL && structure < 0 && buildMask) {
    setBuildMask(null);
    drawPlaceable();
  }
  worker.postMessage({
    type: "setBuildTile",
    tile,
    rect,
    structure,
    rot: buildRot,
  });
}

// Та же маска или другая. Байт на клетку — сравнить её дешевле, чем перерисовать
// рамку, а меняется она редко: только когда игрок ведёт мышь или строят коты.
export function sameMask(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Подсказка у курсора (§12.431): что сделает клик по клетке под ним — словом,
// там, куда игрок смотрит. Панель клетки стоит в дальнем углу, и на первом
// завале партии её не читали: игрок не знал, что завал разбирают. Глагол
// приходит из ядра (`hand_tag` по прицелу наведения) — вид только называет его
// теми же словами, что панель (`HAND_WORDS`, `HAND_REFUSALS`). Без выбранного
// кота клик лишь осматривает, поэтому у завала и руины подсказка ведёт к
// кнопке панели, а не обещает разбор. На ходьбе и пустом полу молчит: «клик —
// идти» над каждой клеткой — шум.
const handTipEl = document.getElementById("handtip");

let handTipOut = true; // курсор ушёл со сцены

let handTipText = "";

function handTipFor() {
  if (handTipOut || mode !== "cursor" || !hoverTile || !meta || !mapCells)
    return ["", ""];
  if (topWindow()) return ["", ""];
  const { x, y } = hoverTile;
  if (unitAt(x, y)) return ["", ""];
  if (selectedUnits.length) {
    if (!lastHover || lastHover.key !== hoverKey()) return ["", ""];
    const v = lastHover.verb;
    if (HAND_WORDS[v]) return [`клик — ${HAND_WORDS[v]}`, "act"];
    if (HAND_DOORS[v]) return [`клик — откроется: ${HAND_DOORS[v]}`, "act"];
    if (HAND_REFUSALS[v]) return [HAND_REFUSALS[v], "no"];
    return ["", ""];
  }
  const i = y * meta.width + x;
  const def = meta.palette[mapCells[i]];
  const mute = (lastSnap?.ruins_mute ?? []).includes(i);
  const verb = isRubble(def)
    ? "Расчистить"
    : def?.examine
      ? "Исследовать"
      : def?.repair && !mute
        ? "Починить"
        : "";
  if (!verb) return ["", ""];
  const name = def.label || def.id;
  if ((lastSnap?.cells_far ?? []).includes(i))
    return [`${name}: пока не дотянуться`, "no"];
  if (selectedCell && selectedCell.x === x && selectedCell.y === y)
    return [`${name}: кнопка «${verb}» — в панели справа`, "act"];
  return [`${name}: клик — что с ним делать`, "act"];
}

export function syncHandTip() {
  if (!handTipEl) return;
  const [text, tone] = handTipFor();
  const sig = `${tone}|${text}`;
  if (sig !== handTipText) {
    handTipText = sig;
    handTipEl.textContent = text;
    handTipEl.className = tone;
    handTipEl.hidden = !text;
  }
  if (text && hoverAt) {
    // У правого и нижнего края окна подсказка встаёт по другую сторону
    // курсора — обрезанная фраза не подсказывает ничего.
    const r = app.canvas.getBoundingClientRect();
    const cx = r.left + hoverAt.x;
    const cy = r.top + hoverAt.y;
    const w = handTipEl.offsetWidth;
    const h = handTipEl.offsetHeight;
    const left = cx + 16 + w > innerWidth - 8 ? cx - 12 - w : cx + 16;
    const top = cy + 18 + h > innerHeight - 8 ? cy - 10 - h : cy + 18;
    handTipEl.style.left = `${Math.max(8, left)}px`;
    handTipEl.style.top = `${Math.max(8, top)}px`;
  }
}

export function updateHover(global) {
  setHoverAt({ x: global.x, y: global.y });
  const t = tileAt(global);
  hoverRect.clear();

  // Объект рисуется **силуэтом**, а не рамкой: у него своя форма, и Г-образный
  // штамп, показанный прямоугольником, обещал бы клетки, которых он не займёт.
  // Рамкой при этом остаётся ответ ворот: у объекта запрещена только постановка
  // целиком, и красить половину силуэта было бы враньём (§12.160).
  const shape = structShape();
  if (shape) {
    const r = t && structRect(shape, t.tx, t.ty);
    askBuildMask(r);
    if (!r) return;
    const ok = buildMask ? buildMask[r.y * meta.width + r.x] : 1;
    const m = modeChrome();
    const col = m.tint ?? m.color;
    for (const [dx, dy, tile] of shape) {
      const px = (r.x + dx) * TILE;
      const py = (r.y + dy) * TILE;
      hoverRect
        .rect(px, py, TILE, TILE)
        .fill({ color: paletteColors[tile] ?? col, alpha: 0.32 })
        .stroke({ color: col, width: 2, alpha: 0.85 });
    }
    // Свободные слоты (§12.283) — пунктиром и без заливки: штамп их не
    // строит, а держит. Видно до клика, какое место объект займёт собой.
    for (const [dx, dy] of structSlots()) {
      const px = (r.x + dx) * TILE;
      const py = (r.y + dy) * TILE;
      const seg = TILE / 4;
      for (let i = 0; i < 4; i += 2) {
        const a = i * seg + 3;
        const b = a + seg;
        hoverRect
          .moveTo(px + a, py + 3)
          .lineTo(px + b, py + 3)
          .moveTo(px + a, py + TILE - 3)
          .lineTo(px + b, py + TILE - 3)
          .moveTo(px + 3, py + a)
          .lineTo(px + 3, py + b)
          .moveTo(px + TILE - 3, py + a)
          .lineTo(px + TILE - 3, py + b);
      }
      hoverRect.stroke({ color: col, width: 1.5, alpha: 0.7 });
    }
    if (!ok) {
      // Крест один на весь объект, а не по клетке: отказ у него один.
      for (const [dx, dy] of shape) {
        const px = (r.x + dx) * TILE;
        const py = (r.y + dy) * TILE;
        hoverRect
          .rect(px + 1, py + 1, TILE - 2, TILE - 2)
          .fill({ color: COLORS.erase, alpha: 0.3 });
      }
      hoverRect
        .moveTo(r.x * TILE + 6, r.y * TILE + 6)
        .lineTo((r.x + r.w) * TILE - 6, (r.y + r.h) * TILE - 6)
        .moveTo((r.x + r.w) * TILE - 6, r.y * TILE + 6)
        .lineTo(r.x * TILE + 6, (r.y + r.h) * TILE - 6)
        .stroke({ color: COLORS.erase, width: 3, alpha: 0.95 });
    }
    return;
  }

  // Режим курсора: без выбранного кота рамки нет вовсе (клик по любой клетке
  // значит одно — осмотр, и рамка ничего не различала бы), а с котом она
  // называет цветом, что сделает приказ сюда (`hand_tag` из ядра): ход, дело
  // с вещью или дверь, отказ. Над котом — выбор: клик возьмёт его.
  if (mode === "cursor") {
    hoverTile = t ? { x: t.tx, y: t.ty } : null;
    syncHoverAim();
    hoverDrawn = hoverSig();
    syncHandTip();
    askBuildMask(null);
    if (!t || !selectedUnits.length) return;
    let col = null;
    if (unitAt(t.tx, t.ty)) col = COLORS.select;
    else {
      const k = hoverKey();
      // Ответ ещё не приехал — кадр без рамки лучше вспышки не того цвета.
      if (!lastHover || lastHover.key !== k) return;
      const v = lastHover.verb;
      if (HAND_WORDS[v] || HAND_DOORS[v]) col = COLORS.act;
      else if (v) col = COLORS.erase;
      else if (isWalkable(t.tx, t.ty)) col = COLORS.select;
    }
    if (col == null) return;
    hoverRect
      .rect(t.tx * TILE, t.ty * TILE, TILE, TILE)
      .fill({ color: col, alpha: 0.2 })
      .stroke({ color: col, width: 2, alpha: 0.85 });
    return;
  }
  hoverTile = null;
  syncHoverAim();
  syncHandTip();

  // Во время протяжки показываем всю рамку — даже если курсор ушёл за карту.
  const r = dragFrom
    ? rectOf(dragFrom, dragTo)
    : t && { x: t.tx, y: t.ty, w: 1, h: 1 };
  askBuildMask(r);
  if (!r) return;
  const m = modeChrome();
  const col = m.tint ?? m.color;
  hoverRect
    .rect(r.x * TILE, r.y * TILE, r.w * TILE, r.h * TILE)
    .fill({ color: col, alpha: 0.28 })
    .stroke({ color: col, width: 3, alpha: 0.9 });

  // Клетки, которых правило доступа не пускает (§12.111), перечёркнуты **до**
  // жеста. Рамка применяется целиком, и молча не разметившаяся её часть
  // читается как поломка: отказ обязан быть назван до клика (§12.53).
  if (!buildMask) return;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if (x < 0 || y < 0 || x >= meta.width || y >= meta.height) continue;
      if (buildMask[y * meta.width + x]) continue;
      const px = x * TILE;
      const py = y * TILE;
      hoverRect
        .rect(px + 1, py + 1, TILE - 2, TILE - 2)
        .fill({ color: COLORS.erase, alpha: 0.3 });
      hoverRect
        .moveTo(px + 6, py + 6)
        .lineTo(px + TILE - 6, py + TILE - 6)
        .moveTo(px + TILE - 6, py + 6)
        .lineTo(px + 6, py + TILE - 6)
        .stroke({ color: COLORS.erase, width: 2, alpha: 0.95 });
    }
  }
}

// Инструмент положили, а мышь стоит: рамку прежнего инструмента снимаем сами.
// Ждать маску нельзя — `askBuildMask` её уже стёр, ответ ядра (тоже пусто) с
// ней совпадёт, и рамка висела бы до следующего движения мыши.
export function redrawHover() {
  if (hoverAt) updateHover(hoverAt);
}

export function setLastHover(v) {
  lastHover = v;
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initHover() {
  app.canvas.addEventListener("pointerleave", () => {
    handTipOut = true;
    syncHandTip();
  });
  app.canvas.addEventListener("pointermove", () => {
    handTipOut = false;
  });
}
