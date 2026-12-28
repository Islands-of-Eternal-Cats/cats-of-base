// Куда можно поставить то, что в руке: подсветка по маске ядра.

import { buildRot, buildStruct, meta, mode } from "../state.js";
import { COLORS, TILE } from "./const.js";
import { placeGfx } from "./stage.js";

// Маска правила доступа (§12.111) на текущий инструмент: байт на клетку, `1` —
// поставить можно. Считает её **ядро** и присылает каждым кадром вместе со
// снимком; `null` значит «правило к этому тайлу не применимо» (полке проход
// нужен, полу и лежанке — нет). Второй экземпляр правила в JS однажды разошёлся
// бы с воротами и показал зелёной клетку, которую фасад отклонит (§12.53).
export let buildMask = null;

// Силуэт объекта в руке, уже повёрнутый: `[[dx, dy, тайл], ...]` от левого
// верхнего угла. Считает его **ядро** и присылает все четыре четверти разом
// (§12.162) — поворот это правило, и посчитанный второй раз здесь он однажды
// нарисует рамку, которую фасад отклонит (инвариант 14).
export function structShape() {
  // ⚠️ Режим спрашивается **здесь**, а не только у вызывающего: силуэт рисуется
  // из `updateHover`, который зовётся и в курсоре тоже, — и объект, оставшийся
  // в руке после ухода из «Постройки», рисовал бы себя вечно. Хуже того,
  // зелёным: маску в курсоре не заказывают вовсе, а без маски отказ не
  // показывается, и на карте висел бы силуэт, обещающий постройку, которой
  // никто не просил.
  if (mode !== "build" || buildStruct < 0) return null;
  return meta?.structures?.[buildStruct]?.shapes[buildRot % 4] ?? null;
}

// Свободные слоты объекта в руке (§12.283), уже повёрнутые: `[[dx, dy], ...]`
// от того же угла, что и силуэт. Считает ядро — по той же причине.
export function structSlots() {
  if (mode !== "build" || buildStruct < 0) return [];
  return meta?.structures?.[buildStruct]?.slots?.[buildRot % 4] ?? [];
}

// Зелёные клетки «сюда можно» (§12.302) — та же маска, что даёт кресты в
// рамке, только по всей карте. Своей арифметики здесь нет: считает ядро, и
// второй экземпляр правила показал бы зелёной клетку, которую фасад отклонит
// (инвариант 14). Без маски (`null` — правило к тайлу не применимо, ластик,
// курсор) слой пуст: «можно везде» мы не знаем.
//
// У объекта-штампа маска отвечает про **якорь** — «встанет ли отсюда весь
// штамп», — и якорь это левый верхний угол. Покрась его одного, и область
// читалась бы сдвинутой влево-вверх от комнаты, куда объект на деле встаёт.
// Поэтому красится **след**: все клетки, которые займёт хоть одна разрешённая
// постановка (силуэт и свободные слоты, тот же, что рисует рамка). Это не
// правило, а геометрия уже посчитанного ответа: силуэт и слоты присылает ядро.
function placeableArea() {
  if (!buildMask || mode !== "build") return null;
  const shape = structShape();
  if (!shape) return buildMask;
  const W = meta.width;
  const H = buildMask.length / W;
  const foot = [...shape.map(([dx, dy]) => [dx, dy]), ...structSlots()];
  const area = new Uint8Array(buildMask.length);
  for (let i = 0; i < buildMask.length; i++) {
    if (!buildMask[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    for (const [dx, dy] of foot) {
      const fx = x + dx;
      const fy = y + dy;
      if (fx < W && fy < H) area[fy * W + fx] = 1;
    }
  }
  return area;
}

export function drawPlaceable() {
  placeGfx.clear();
  const area = placeableArea();
  if (!area) return;
  const W = meta.width;
  const H = area.length / W;
  const ok = (x, y) => x >= 0 && y >= 0 && x < W && y < H && area[y * W + x];
  let any = false;
  for (let i = 0; i < area.length; i++) {
    if (!area[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    placeGfx.rect(x * TILE + 3, y * TILE + 3, TILE - 6, TILE - 6);
    any = true;
  }
  if (!any) return;
  // Одна заливка на все квадраты: путь общий, и это один разбор фигуры, а не
  // по разбору на клетку.
  placeGfx.fill({ color: COLORS.placeable, alpha: 0.16 });
  // Граница области — ярко (§12.302): бледные квадраты говорят «тут можно»,
  // а край отвечает на вопрос, который задают глазами, — «докуда». Ребро
  // рисуется с разрешённой стороны, полосой внутри клетки: у двух областей,
  // разделённых одной запрещённой клеткой, края не сливаются в один.
  const B = 2;
  for (let i = 0; i < area.length; i++) {
    if (!area[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    const px = x * TILE;
    const py = y * TILE;
    if (!ok(x, y - 1)) placeGfx.rect(px, py, TILE, B);
    if (!ok(x, y + 1)) placeGfx.rect(px, py + TILE - B, TILE, B);
    if (!ok(x - 1, y)) placeGfx.rect(px, py, B, TILE);
    if (!ok(x + 1, y)) placeGfx.rect(px + TILE - B, py, B, TILE);
  }
  placeGfx.fill({ color: COLORS.placeable, alpha: 0.9 });
}

export function setBuildMask(v) {
  buildMask = v;
}
