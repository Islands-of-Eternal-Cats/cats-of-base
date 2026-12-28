// Метки поверх карты: выбор, цель приказа, руины.

import {
  lastSnap,
  mapCells,
  meta,
  orders,
  selectedCell,
  selectedUnits,
} from "../state.js";
import { COLORS, TILE } from "./const.js";
import {
  app,
  cellMarker,
  orderMarker,
  ruinFrames,
  ruinMarks,
} from "./stage.js";
import { units } from "./cats.js";
import { cellIsArmed } from "../input/click.js";
import { Graphics } from "pixi.js";
import { ruinGlyphContext } from "./glyphs.js";

let ruinKey = "";

export function updateSelectionOverlay() {
  // Кольцо — ребёнок узла кота (§12.140), поэтому оно едет с ним само, а здесь
  // остаётся только зажечь нужные. Ушедший на вылазку гаснет вместе со всем
  // узлом (`c.visible`), но из выбора не выпадает: вернётся — зажжётся снова.
  const chosen = new Set(selectedUnits);
  for (const [id, c] of units) c.selectRing.visible = chosen.has(id);

  const last = selectedUnits[selectedUnits.length - 1];
  const so = last ? orders.get(last) : null;
  if (so) {
    orderMarker.visible = true;
    orderMarker.x = so.x * TILE + TILE / 2;
    orderMarker.y = so.y * TILE + TILE / 2;
  } else {
    orderMarker.visible = false;
  }

  drawCellMarker();
}

// Уголки вокруг осмотренной клетки (§12.58). Взведённая — тем же зелёным, что
// кольца выбора и метка цели: «сюда пойдут» на карте и в панели обязано быть
// одной краской, иначе второй шаг приказа приходится угадывать.
function drawCellMarker() {
  cellMarker.clear();
  if (!selectedCell) return;
  const x = selectedCell.x * TILE;
  const y = selectedCell.y * TILE;
  const armed = cellIsArmed();
  const arm = TILE * 0.3; // длина уголка
  const p = 1.5; // отступ внутрь, чтобы уголки не сливались с сеткой
  for (const [cx, cy, dx, dy] of [
    [x + p, y + p, 1, 1],
    [x + TILE - p, y + p, -1, 1],
    [x + p, y + TILE - p, 1, -1],
    [x + TILE - p, y + TILE - p, -1, -1],
  ]) {
    cellMarker
      .moveTo(cx + dx * arm, cy)
      .lineTo(cx, cy)
      .lineTo(cx, cy + dy * arm);
  }
  cellMarker.stroke({
    color: armed ? COLORS.select : COLORS.cell,
    width: 2,
    alpha: armed ? 0.95 : 0.75,
  });
}

// Клетки руин (§12.376, §12.379): рамка и знак глагола — приглашение, а не
// правило: что сделает клик, решает ядро (`fix_at`, `hand_tag`). С §12.417
// тем же «?» помечен завал с находкой (`holds`): ремонт шлюза ждёт его
// детали, и без метки игрок не знает, какой из завалов разбирать.
export function syncRuins() {
  // Руина говорит сама, что с ней делать (§12.379): `examine`, потом `repair`.
  // Ворот у этого нет — кнопка в панели клетки и приказ коту работают сразу.
  const pal = meta?.palette ?? [];
  const cells = [];
  // Ремонт, чью цену база ещё не видела целиком (§12.427, §12.428), знака
  // не получает: с
  // клеткой пока ничего не сделать, а мигающий ключ звал бы к кнопке, которой
  // в панели нет. Список считает ядро (`ruins_mute`, тот же `fix_why`).
  const mute = new Set(lastSnap?.ruins_mute ?? []);
  // Куда не дотянется ни один кот (§12.431, `cells_far` из ядра), рамки нет, а
  // знак приглушён: пульс звал бы к клетке, где клик ответит «не дойти».
  const far = new Set(lastSnap?.cells_far ?? []);
  if (mapCells) {
    for (let i = 0; i < mapCells.length; i++) {
      const def = pal[mapCells[i]];
      if (def?.examine) cells.push([i, "examine"]);
      else if (def?.repair && !mute.has(i)) cells.push([i, "repair"]);
      // Завал с находкой (§12.417): `holds` у тайла — под ним что-то лежит.
      // Знак — «?», как у необследованной руины: «здесь неизвестное, клик
      // покажет». Что именно, не говорим — иначе находка не находка. Клик
      // при этом разбирает (`dismantle`), а не обследует: знак тут про
      // неизвестность, а не про глагол. С §12.418 признак — `veiled` у тайла:
      // под завалом бывает и не ящик (пыльный стол).
      else if (def?.veiled) cells.push([i, "examine"]);
    }
  }
  const key = cells
    .map(([i, v]) => `${i}${v[0]}${far.has(i) ? "f" : ""}`)
    .join(",");
  if (key === ruinKey) return;
  ruinKey = key;
  for (const n of ruinFrames.removeChildren()) n.destroy();
  for (const n of ruinMarks.removeChildren()) n.destroy();
  const W = meta.width;
  const size = TILE * 0.62;
  for (const [k, [i, verb]] of cells.entries()) {
    const x = i % W;
    const y = (i - x) / W;
    const frame = new Graphics()
      .rect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2)
      .stroke({ color: COLORS.placeable, width: 2.5 });
    // Фаза — по порядку рамки, а не случайная: детерминирована и между
    // перерисовками не скачет, пока набор руин тот же. Шаг — золотой угол
    // (137°), так что любые две соседние рамки расходятся почти в противофазу.
    // От индекса клетки фазу не брать: у шлюза и ящика стартовой карты она
    // совпала бы до 9°.
    frame.phase = (k * 2.399963) % (2 * Math.PI);
    if (far.has(i)) frame.destroy();
    else ruinFrames.addChild(frame);
    const mark = new Graphics(ruinGlyphContext(verb));
    mark.scale.set(size / 24);
    mark.x = x * TILE + (TILE - size) / 2;
    mark.y = y * TILE + (TILE - size) / 2;
    mark.tint = COLORS.placeable;
    if (far.has(i)) mark.alpha = 0.4;
    ruinMarks.addChild(mark);
  }
}

/// Слушатели и тикеры. Зовёт `main.js` — на своём месте в порядке подписки.
export function initMarks() {
  // Пульс рамки над руиной (§12.376): по настенным часам — это приглашение, а не
  // мир, и на паузе ему стоять незачем.
  app.ticker.add(() => {
    if (!ruinKey) return;
    const t = performance.now() / 260;
    for (const f of ruinFrames.children)
      f.alpha = 0.45 + 0.45 * Math.sin(t + f.phase);
  });
}
