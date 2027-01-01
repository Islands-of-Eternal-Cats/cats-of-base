// Глифы разметкой (§12.109) и цена фишками.

import {
  DOOR_GLYPHS,
  FACTION_GLYPHS,
  ITEM_GLYPHS,
  STAT_GLYPHS,
  TILE_GLYPHS,
  tileGlyphKey,
} from "../glyphs.js";
import { amountWord } from "../labels.js";
import { meta, stock } from "../state.js";

/// Вставляет `<symbol>`-спрайт в документ. Зовётся один раз при старте: панели
/// перерисовываются каждым кадром через `innerHTML`, и `<use href="#...">` —
/// единственная форма, при которой контур не пересобирается по сотне раз в
/// секунду. Прячем не через `hidden` (его перебивает `display` из вёрстки —
/// на этом уже попадались), а собственным `display: none`.
export function installGlyphSprite() {
  const sym = (prefix, table) =>
    Object.entries(table)
      .map(
        ([id, d]) =>
          `<symbol id="g-${prefix}-${id}" viewBox="0 0 24 24">` +
          `<path d="${d}"/></symbol>`,
      )
      .join("");
  document.body.insertAdjacentHTML(
    "afterbegin",
    '<svg id="glyph-sprite" style="display:none" aria-hidden="true">' +
      sym("item", ITEM_GLYPHS) +
      sym("tile", TILE_GLYPHS) +
      sym("door", DOOR_GLYPHS) +
      sym("stat", STAT_GLYPHS) +
      sym("faction", FACTION_GLYPHS) +
      "</svg>",
  );
}

/// Разметка одного глифа. `color` идёт инлайном, потому что краска у предмета
/// приезжает из рулсета, а не из темы: контур залит `currentColor`.
export function glyphHtml(sym, color, cls = "") {
  return (
    `<svg class="glyph ${cls}" style="color:${color}" aria-hidden="true">` +
    `<use href="#${sym}"/></svg>`
  );
}

/// Глиф предмета по индексу палитры `items:`.
///
/// Рулсет — контент, и предмет в нём заводится без спроса у вида: у своего
/// глифа для него нет, и падать на этом нельзя. Такой предмет остаётся цветным
/// квадратиком — ровно тем, чем были все шестеро до §12.109.
export function itemGlyph(i, cls = "") {
  const it = (meta?.items ?? [])[i];
  if (!it) return "";
  return ITEM_GLYPHS[it.id]
    ? glyphHtml(`g-item-${it.id}`, it.color, cls)
    : `<i class="chip" style="background:${it.color}"></i>`;
}

/// Знак стороны по её `id` (§12.659) — один на шапку и карточку заказа.
export function factionGlyph(id) {
  const f = (meta?.factions ?? []).find((v) => v.id === id);
  if (!f) return "";
  return FACTION_GLYPHS[id]
    ? glyphHtml(`g-faction-${id}`, f.color)
    : `<i class="chip" style="background:${f.color}"></i>`;
}

/// Глиф тайла по индексу палитры `tiles:`. У «Пола» его нет — это фон, а не
/// роль, — и пустая строка здесь законный ответ, а не промах.
export function tileGlyphHtml(i, cls = "") {
  const t = (meta?.palette ?? [])[i];
  const key = tileGlyphKey(t);
  if (!key) return "";
  return glyphHtml(`g-tile-${key}`, t.color, cls);
}

// Значок характеристики в строке отряда (§12.328). Краска — `currentColor`:
// цвет даёт обёртка, а не сам глиф.
export function statGlyph(id) {
  return glyphHtml(`g-stat-${id}`, "currentColor", "stat-g");
}

// Цена тайла: по цветной фишке на каждый нужный предмет. Порядок — как в
// палитре предметов, чтобы он совпадал со счётчиками в шапке (в самой цене
// он алфавитный: в рулсете это отображение).
// `veiled` — показывать ли незнакомое игроку «??» вместо глифа (§12.131).
//
// Включают его **две** строки (§12.426): цена ремонта руины — она сама находка,
// и деталь в ней называется, только когда её принесли, — и добыча заказа
// вылазки: обещание
// принести то, чего база ещё не видела, интереснее названного, а первое
// знакомство должно случаться в момент, когда кот тащит это к шлюзу, а не в
// таблице заказов. Везде остальное (цена тайла, цена темы, вход рецепта, «не
// хватает» у площадки) флаг не ставится и ставиться не должен: там предмет
// назван **требованием**, и скрытая цена — это отказ без причины (§12.53).
//
// Число при этом видно всегда: «сколько» — не спойлер, а вес решения.
export function costChips(cost, veiled = false) {
  // serde-wasm-bindgen отдаёт YAML-отображение настоящим `Map`, а не объектом:
  // цена приходит как `Map { "scrap" => 1 }`.
  const entries =
    cost instanceof Map ? [...cost.entries()] : Object.entries(cost ?? {});
  if (!entries.length) return "";
  const chips = (meta.items ?? [])
    .map((it, i) => {
      const found = entries.find(([id]) => id === it.id);
      if (!found) return "";
      const known = !veiled || (stock[i] ?? {}).seen;
      const mark = known
        ? itemGlyph(i)
        : `<i class="chip veiled" data-tip="Что это — узнаете, когда принесут">??</i>`;
      return `${mark}${found[1]}`;
    })
    .filter(Boolean)
    .join(" ");
  return `<span class="cost">${chips}</span>`;
}

// Что лежит на месте, на глаз (§12.698): строки ядра `[предмет, номер слова]`. Слово одно на
// все предметы, которых столько же, — иначе пять пар не помещаются в строку.
export function amountChips(rows, veiled = false) {
  const levels = [...new Set(rows.map(([, k]) => k))].sort((a, b) => b - a);
  const marks = (k) =>
    rows
      .filter((r) => r[1] === k)
      .map(([i]) =>
        !veiled || (stock[i] ?? {}).seen
          ? itemGlyph(i)
          : `<i class="chip veiled" data-tip="Что это — узнаете, когда принесут">??</i>`,
      )
      .join("");
  return `<span class="cost amounts">${levels
    .map((k) => `<span class="amount">${amountWord(k)} ${marks(k)}</span>`)
    .join(" ")}</span>`;
}

// Дверь рейки (§12.311, §12.316): глиф и подпись (её прячет узкая рейка). Имя едет в `data-door`, его первой
// строкой показывает подсказка, и причина отказа остаётся под ним словом.
export function doorHtml(key, name) {
  return `<svg class="glyph door-glyph" data-door="${name}" aria-label="${name}"><use href="#g-door-${key}"/></svg><span class="door-label">${name}</span>`;
}
