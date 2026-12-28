// Размер клетки, цвета карты и действия с ними. Ни от кого в `map/` не
// зависит: только его здесь и можно читать при загрузке (§12.571).

export const TILE = 28;

export const COLORS = {
  bg: 0x0e0f13,
  empty: 0x14161d, // непостроенная (непроходимая) ячейка
  gridLine: 0x262c3a,
  // Пейнт-овер (ветка `paintover`): материалы, а не отладочные оттенки.
  rock: 0x16171c, // скала за стенами базы
  rockSpeck: 0x1e2027, // крап на скале
  floor: 0x3a3e47, // бетон пола, к нему подмешивается цвет комнаты
  seam: 0x1c1e24, // шов между плитами
  wall: 0x4a4e5a, // стена по периметру базы
  wallLight: 0x676c7a, // блик по верху стены
  shadow: 0x000000,
  select: 0x6cf0a0, // выбор кота / метка цели / взведённая клетка
  act: 0xffc857, // наведение с котом в руке: приказ сделает дело с вещью или откроет дверь
  placeable: 0x6cf0a0, // режим стройки: сюда тайл в руке поставить можно (§12.302)
  cell: 0x9fb0ff, // осмотренная клетка: уголки вокруг того, о чём говорит панель
  erase: 0xff5566,
  // Хром режима стройки. Цвет самого тайла для этого не годится: тайлы тёмные
  // (пол — почти фон), и плашка с рамкой вокруг карты в нём не читались бы —
  // то есть режим снова стал бы тихим. Тайл показывается свотчем внутри плашки.
  build: 0x7fa6ff,
  stuck: 0xff9a3c, // кот замурован / приказ невыполним
  scrap: 0xc9a227, // материал по умолчанию, если палитра предметов пуста
  rest: 0x7fd6b5, // сон: бодрость в панели и «зззз» над спящим котом
  study: 0xb08fde, // учёба: книжка над котом, сидящим за партой
  craft: 0x6ee0e8, // производство: полоска прогресса в ячейке станка (§12.155)
  wound: 0xff5566, // ранение: крест над лежачим — тот же красный, что у стирания
  unit: {
    cat_excellent: 0xe0c060,
    cat_helper: 0x8fb8de,
  },
  unitDefault: 0xcccccc,
};

export let paletteColors = []; // number[]

export let itemColors = []; // number[] — цвет предмета по индексу палитры items

/// Детерминированный шум по клетке: фактура не должна мерцать между
/// перерисовками карты.
export function cellNoise(x, y, k = 0) {
  let h = (x * 374761393 + y * 668265263 + k * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/// Смесь двух цветов: `t` = доля второго.
export function mixColor(a, b, t) {
  const ch = (sh) => {
    const x = (a >> sh) & 0xff;
    const y = (b >> sh) & 0xff;
    return Math.round(x + (y - x) * t) & 0xff;
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export function shade(c, t) {
  return mixColor(c, t < 0 ? 0x000000 : 0xffffff, Math.abs(t));
}

// Цвет предмета по индексу палитры; палитры может не быть (схема без items).
export function itemColor(item) {
  return itemColors[item] ?? COLORS.scrap;
}

export function setPaletteColors(v) {
  paletteColors = v;
}

export function setItemColors(v) {
  itemColors = v;
}
