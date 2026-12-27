// Подача карты штаба (§12.305, §12.310): местность под участками. Только
// картинка — ни клетки, ни скорости, ни маршруты от неё не зависят, поэтому
// случайность здесь законна, а сид постоянный: окрестности базы не должны
// меняться от того, что игрок закрыл и открыл окно.

const SEED = 9173;
// Точек текстуры на единицу полотна: вблизи русла не должны мылиться.
const SCALE = 1.4;

// Детерминированный генератор (mulberry32): пятно и вода каждый раз те же.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Шум из четырёх октав; рельеф, лес и реки — три его среза в разных местах.
function makeNoise(seed) {
  const table = Float32Array.from({ length: 65536 }, rng(seed));
  const at = (x, y) => table[((x & 255) << 8) | (y & 255)];
  const value = (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    let f = x - i;
    let g = y - j;
    f = f * f * (3 - 2 * f);
    g = g * g * (3 - 2 * g);
    return (
      (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) +
      (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g
    );
  };
  return (x, y) =>
    (value(x, y) * 8 +
      value(x * 2, y * 2) * 4 +
      value(x * 4, y * 4) * 2 +
      value(x * 8, y * 8)) /
    15;
}

const clamp01 = (t) => Math.min(1, Math.max(0, t));

// Местность карты штаба — та, что в макете (§12.556): низины и нагорья, пятна
// леса, голубые русла. Сетку масштаба рисует сама карта (§12.301).
// Шум на миллионы пикселей стоит сотни миллисекунд, поэтому текстура печётся один
// раз, а в SVG едет `<image>`: фильтр `feTurbulence` пересчитывался бы на каждом
// кадре, где едет значок отряда.
const baked = new Map();

// `at` — откуда печь: местность за краем поля (§12.557) продолжает ту же, своей
// картинкой и грубее — она лежит под панелями.
export function terrainTexture(w, h, at = [0, 0], scale = SCALE) {
  const key = `${w}x${h}@${at}x${scale}`;
  if (baked.has(key)) return baked.get(key);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  const noise = makeNoise(SEED);
  const img = ctx.createImageData(canvas.width, canvas.height);
  for (let y = 0, o = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++, o += 4) {
      const u = x / scale + at[0];
      const v = y / scale + at[1];
      const height = noise(u / 190 + 7, v / 190 + 3);
      const wood = noise(u / 120 + 60, v / 120 + 40) > 0.55 ? 1 : 0;
      const flow = Math.abs(noise(u / 330 + 90, v / 330 + 20) - 0.5);
      const river = Math.max(0, 1 - flow / 0.006);
      const band = Math.floor(height * 16) % 2 ? 1.5 : 0;
      const t = clamp01((height - 0.3) / 0.4);
      img.data[o] = 14 + t * 22 - wood * 4 + river * 40 + band;
      img.data[o + 1] = 22 + t * 22 + wood * 5 + river * 68 + band;
      img.data[o + 2] = 26 + t * 20 - wood * 3 + river * 78 + band;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // JPEG: зернистый PNG такого размера весит мегабайты, а альфа здесь не нужна.
  const url = canvas.toDataURL("image/jpeg", 0.92);
  baked.set(key, url);
  return url;
}
