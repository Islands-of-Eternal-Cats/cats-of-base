// Контуры глифов для карты — один контекст на тип.

import { Graphics } from "pixi.js";
import {
  ITEM_GLYPHS,
  RUIN_GLYPHS,
  TILE_GLYPHS,
  tileGlyphKey,
} from "../glyphs.js";
import { LOOKS_LIKE } from "../oblique.js";
import { meta } from "../state.js";

const ruinGlyphCache = new Map();

export function ruinGlyphContext(verb) {
  if (!ruinGlyphCache.has(verb)) {
    ruinGlyphCache.set(
      verb,
      new Graphics().svg(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
          `<path fill="#ffffff" d="${RUIN_GLYPHS[verb]}"/></svg>`,
      ).context,
    );
  }
  return ruinGlyphCache.get(verb);
}

// Контур глифа тайла — **один `GraphicsContext` на тип**, а не на клетку.
// Складов на базе десятки, и пересобирать один и тот же контур под каждый — это
// разбор SVG в цикле по всей карте. Pixi умеет делить контекст между узлами
// (`new Graphics(ctx)`), чем мы и пользуемся.
//
// Цвет запечён в сам контекст, потому что он свойство типа, а не клетки.
const tileGlyphCache = new Map();

export function tileGlyphContext(i) {
  if (tileGlyphCache.has(i)) return tileGlyphCache.get(i);
  const def = (meta?.palette ?? [])[i];
  // Находка (§12.423) говорит о себе тем же глифом, что вещь из палитры.
  const d = def && TILE_GLYPHS[LOOKS_LIKE[def.id] ?? tileGlyphKey(def)];
  let ctx = null;
  if (d) {
    // Рулсет — контент, и кривой контур в нём не должен ронять карту: тайл
    // просто останется без значка, как «Пол», у которого его нет и так.
    try {
      ctx = new Graphics().svg(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
          `<path fill="#ffffff" d="${d}"/></svg>`,
      ).context;
    } catch (err) {
      console.warn(`глиф тайла ${def.id} не разобрался:`, err);
    }
  }
  tileGlyphCache.set(i, ctx);
  return ctx;
}

// То же для предметов: глиф груза в лапах у кота. Контекст на тип, а не на
// кота, — носильщиков бывает десяток, а типов шесть.
const itemGlyphCache = new Map();

export function itemGlyphContext(i) {
  if (itemGlyphCache.has(i)) return itemGlyphCache.get(i);
  const def = (meta?.items ?? [])[i];
  const d = def && ITEM_GLYPHS[def.id];
  let ctx = null;
  if (d) {
    try {
      ctx = new Graphics().svg(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
          `<path fill="${def.color}" d="${d}"/></svg>`,
      ).context;
    } catch (err) {
      console.warn(`глиф предмета ${def.id} не разобрался:`, err);
    }
  }
  itemGlyphCache.set(i, ctx);
  return ctx;
}
