// Пол, стены и знаки комнат.

import { mapCells, meta, setMapCells } from "../state.js";
import { Graphics } from "pixi.js";
import {
  COVERS_CELL,
  drawGlass,
  drawGrid,
  drawOblique,
  sconceCells,
} from "../oblique.js";
import { tileDefAt } from "../labels.js";
import {
  COLORS,
  TILE,
  cellNoise,
  mixColor,
  paletteColors,
  shade,
} from "./const.js";
import { glassGfx, gridGfx, lighting, tileLayer } from "./stage.js";
import { view34, wallsDown } from "./view.js";
import { drawFurniture } from "./furniture.js";
import { tileGlyphContext } from "./glyphs.js";

/// Связные области одного типа тайла (4-связность) — то, что игрок называет
/// комнатой.
///
/// Нужны они ровно для одного: глиф роли ставится **один раз на область**, а не
/// на каждую клетку (§12.109). По клетке он повторял информацию столько раз,
/// сколько клеток в комнате: склад в сорок пять ячеек сообщал «склад» сорок пять
/// раз, и карта превращалась в штриховку, из-под которой не читались ни кучи, ни
/// коты, ни сделки. Сорок пятый ящик не говорит ничего, чего не сказал первый.
///
/// Счётность слотов (§12.55) при этом цела: каждую клетку по-прежнему размечают
/// заливка и сетка, а считают их по ним, а не по значкам — сорок одинаковых
/// значков считать как раз труднее, чем сорок пустых квадратов.
function tileRegions() {
  const w = meta.width;
  const h = meta.height;
  const seen = new Uint8Array(w * h);
  const out = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start]) continue;
    seen[start] = 1;
    const tile = mapCells[start];
    if (tile < 0) continue;
    // Обход в ширину от первой невиданной клетки. Помечаем при постановке в
    // очередь, а не при снятии: иначе клетка с двумя увиденными соседями
    // попадёт в область дважды и сместит центр.
    const cells = [];
    const queue = [start];
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    while (queue.length) {
      const at = queue.pop();
      const x = at % w;
      const y = (at - x) / w;
      cells.push(at);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (seen[ni] || mapCells[ni] !== tile) continue;
        seen[ni] = 1;
        queue.push(ni);
      }
    }
    out.push({ tile, cells, minX, maxX, minY, maxY });
  }
  return out;
}

export function drawMap(map) {
  setMapCells(map.cells);
  // ⚠️ `removeChildren` узлы **не разрушает**, а `Graphics` держит геометрию в
  // кэше рендерера до `destroy()` (см. `scrapGfx`). Здесь узлы приходится
  // пересобирать — их число и форма зависят от самой карты, — поэтому снятые
  // разрушаем явно. Зовётся `drawMap` только на росте `map_version`
  // (инвариант 3), но за партию это сотни вызовов: каждый достроенный тайл.
  for (const n of tileLayer.removeChildren()) n.destroy();
  const W = meta.width;
  const H = meta.height;
  const at = (x, y) =>
    x < 0 || y < 0 || x >= W || y >= H ? -1 : mapCells[y * W + x];
  // Вид 3/4 (прототип, `oblique.js`): свой пол, стены в разрезе и мебель
  // коробками; глифы ролей и свет — общие с плоским видом.
  if (view34) {
    const [ground, faces, props, caps] = [0, 0, 0, 0].map(() => new Graphics());
    drawOblique({
      lowered: wallsDown,
      ground,
      faces,
      props,
      caps,
      at,
      W,
      H,
      T: TILE,
      palette: meta.palette ?? [],
      tints: paletteColors,
      tileDefAt,
      noise: cellNoise,
      shade,
      mix: mixColor,
      rock: COLORS.rock,
      rockSpeck: COLORS.rockSpeck,
    });
    tileLayer.addChild(ground, faces, props, caps);
    lighting.setSconces(sconceCells(at, W, H, cellNoise));
    gridGfx.clear();
    if (wallsDown) drawGrid(gridGfx, W, H, TILE);
    glassGfx.clear();
    drawGlass(glassGfx, {
      at,
      W,
      H,
      T: TILE,
      palette: meta.palette ?? [],
    });
    drawRoleGlyphs();
    return;
  }
  glassGfx.clear();
  gridGfx.clear();
  lighting.setSconces([]);
  const g = new Graphics();
  const T = TILE;
  // 1. Скала: сплошной тёмный камень с крапом. Сетки на пустоте нет — там
  // строить пока нечего, и клетки читались как «незаполненная таблица».
  g.rect(0, 0, W * T, H * T).fill(COLORS.rock);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) >= 0) continue;
      const n = cellNoise(x, y);
      // Камень: крупные размытые пятна чуть светлее и чуть темнее фона —
      // низкий контраст, иначе крап читается звёздным небом.
      const cnt = 1 + Math.floor(n * 2);
      for (let i = 0; i < cnt; i++) {
        const nx = cellNoise(x, y, 10 + i);
        const ny = cellNoise(x, y, 20 + i);
        const rr = 4 + cellNoise(x, y, 30 + i) * 9;
        const light = cellNoise(x, y, 35 + i) > 0.5;
        g.circle(x * T + nx * T, y * T + ny * T, rr).fill({
          color: light ? COLORS.rockSpeck : 0x121317,
          alpha: 0.32,
        });
      }
      // Трещина — тонкая ломаная у каждой третьей клетки.
      if (n > 0.66) {
        const sx = x * T + cellNoise(x, y, 40) * T;
        const sy = y * T + cellNoise(x, y, 41) * T;
        g.moveTo(sx, sy)
          .lineTo(
            sx + (cellNoise(x, y, 42) - 0.5) * T,
            sy + cellNoise(x, y, 43) * T * 0.8,
          )
          .lineTo(sx + (cellNoise(x, y, 44) - 0.5) * T * 1.4, sy + T * 0.9)
          .stroke({ color: 0x0f1014, width: 1, alpha: 0.7 });
      }
    }
  }

  // 2. Пол: бетон, тонированный цветом комнаты, плитами со швом. Цвет из
  // рулсета не выброшен — он подмешан, так что «какая это комната» по-прежнему
  // читается оттенком, а материал у всех один.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = at(x, y);
      if (v < 0) continue;
      const tint = paletteColors[v] ?? COLORS.floor;
      const n = cellNoise(x, y, 1);
      const base = shade(mixColor(COLORS.floor, tint, 0.38), (n - 0.5) * 0.12);
      g.rect(x * T, y * T, T, T).fill(base);
      // Шов: тонкая тёмная линия справа и снизу, блик слева и сверху.
      g.rect(x * T, y * T, T, 1).fill({ color: 0xffffff, alpha: 0.05 });
      g.rect(x * T, y * T, 1, T).fill({ color: 0xffffff, alpha: 0.04 });
      g.rect(x * T, y * T + T - 1, T, 1).fill({
        color: COLORS.seam,
        alpha: 0.9,
      });
      g.rect(x * T + T - 1, y * T, 1, T).fill({
        color: COLORS.seam,
        alpha: 0.9,
      });
      // Потёртость — пятно у каждой четвёртой плиты.
      if (n > 0.75) {
        g.ellipse(
          x * T + T * (0.3 + cellNoise(x, y, 2) * 0.4),
          y * T + T * (0.3 + cellNoise(x, y, 3) * 0.4),
          T * 0.22,
          T * 0.14,
        ).fill({ color: 0x000000, alpha: 0.12 });
      }
    }
  }

  // 3. Стены: полоса по **наружному** краю клетки пола — в соседней скале.
  // Изнутри стена съедала по четверти клетки с каждой стороны, и коридор в одну
  // клетку показывал пола вполовину; мебель, кучи и коты у стены на неё
  // заезжали. Скала непроходима, на ней не стоит ничего — стене там и место.
  // Две стены в перемычке скалы в одну клетку берут 0.48 клетки и не сходятся;
  // толще 0.5 их делать нельзя. За краем карты полоса ложится на фон рендерера,
  // он того же цвета, что скала.
  const wt = T * 0.24;
  // Полосы стен — в свой узел, который ляжет **поверх** мебели: стена теперь
  // снаружи клетки, и всё, что из клетки вылезло (кромка гаража, спинка
  // стула), она обрезает сама, а не ждёт, пока кто-то проверит каждый рисунок.
  // Тени и перегородки остаются на полу, под мебелью.
  const w = new Graphics();
  const wallAt = (x, y) => at(x, y) < 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) < 0) continue;
      const px = x * T;
      const py = y * T;
      const up = wallAt(x, y - 1);
      const down = wallAt(x, y + 1);
      const left = wallAt(x - 1, y);
      const right = wallAt(x + 1, y);
      // Тень от стены — на пол, от самого его края.
      if (up) {
        g.rect(px, py, T, wt * 0.8).fill({ color: COLORS.shadow, alpha: 0.28 });
      }
      if (left) {
        g.rect(px, py, wt * 0.6, T).fill({ color: COLORS.shadow, alpha: 0.2 });
      }
      if (up) {
        w.rect(px, py - wt, T, wt).fill(COLORS.wall);
        w.rect(px, py - wt, T, 2).fill(COLORS.wallLight);
      }
      if (down) {
        w.rect(px, py + T, T, wt).fill(shade(COLORS.wall, -0.15));
        w.rect(px, py + T, T, 2).fill(COLORS.wallLight);
      }
      if (left) {
        w.rect(px - wt, py, wt, T).fill(shade(COLORS.wall, -0.05));
        w.rect(px - wt, py, 2, T).fill(COLORS.wallLight);
      }
      if (right) {
        w.rect(px + T, py, wt, T).fill(shade(COLORS.wall, -0.1));
        w.rect(px + T + wt - 2, py, 2, T).fill(shade(COLORS.wallLight, -0.2));
      }
      // Внешние углы: полосы снаружи не перекрываются, как перекрывались
      // внутри, и в диагональной клетке скалы остался бы вырез. Внутренние
      // углы закрывают полосы двух соседних клеток пола сами.
      // Светлые кромки полос продолжаются через угол — без них квадрат
      // читался провалом между двумя гранями.
      if (up && left) {
        w.rect(px - wt, py - wt, wt, wt).fill(COLORS.wall);
        w.rect(px - wt, py - wt, wt, 2).fill(COLORS.wallLight);
        w.rect(px - wt, py - wt, 2, wt).fill(COLORS.wallLight);
      }
      if (up && right) {
        w.rect(px + T, py - wt, wt, wt).fill(COLORS.wall);
        w.rect(px + T, py - wt, wt, 2).fill(COLORS.wallLight);
        w.rect(px + T + wt - 2, py - wt, 2, wt).fill(
          shade(COLORS.wallLight, -0.2),
        );
      }
      if (down && left) {
        w.rect(px - wt, py + T, wt, wt).fill(shade(COLORS.wall, -0.05));
        w.rect(px - wt, py + T, 2, wt).fill(COLORS.wallLight);
      }
      if (down && right) {
        w.rect(px + T, py + T, wt, wt).fill(shade(COLORS.wall, -0.1));
        w.rect(px + T + wt - 2, py + T, 2, wt).fill(
          shade(COLORS.wallLight, -0.2),
        );
      }
      // Внутренние перегородки между комнатами разного типа — тонкая линия:
      // это не стена, а граница зоны, через неё ходят.
      const v = at(x, y);
      if (at(x + 1, y) >= 0 && at(x + 1, y) !== v) {
        g.rect(px + T - 1.5, py, 1.5, T).fill({ color: 0x000000, alpha: 0.45 });
      }
      if (at(x, y + 1) >= 0 && at(x, y + 1) !== v) {
        g.rect(px, py + T - 1.5, T, 1.5).fill({ color: 0x000000, alpha: 0.45 });
      }
    }
  }
  // Внутренние углы: там сходятся полосы двух соседних клеток пола, и их
  // светлые кромки шли сквозь квадрат перекрытия крестом. Закрываем его
  // ровной заливкой вторым проходом — первый ещё мог бы нарисовать поверх.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) >= 0) continue;
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        if (at(x + dx, y) < 0 || at(x, y + dy) < 0) continue;
        const cx = dx < 0 ? x * T : x * T + T - wt;
        const cy = dy < 0 ? y * T : y * T + T - wt;
        w.rect(cx, cy, wt, wt).fill(shade(COLORS.wall, -0.08));
      }
    }
  }
  tileLayer.addChild(g);

  // 4. Мебель — отдельным узлом поверх пола и стен, по клетке.
  const f = new Graphics();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = at(x, y);
      if (v < 0) continue;
      const def = (meta.palette ?? [])[v];
      if (!def) continue;
      drawFurniture(
        f,
        def.id,
        x,
        y,
        paletteColors[v] ?? COLORS.floor,
        cellNoise(x, y, 7),
      );
    }
  }
  tileLayer.addChild(f);
  tileLayer.addChild(w);
  drawRoleGlyphs();
}

function drawRoleGlyphs() {
  // Вторым проходом — что клетка делает (§12.109). Заливка отвечает «какая это
  // комната», глиф — «зачем она». До него роль тайла жила только в цвете, то
  // есть в том, что игрок обязан выучить: склад от лаборатории отличался
  // оттенком синего.
  //
  // Проход второй, а не в том же цикле, намеренно: заливка и сетка — одна
  // `Graphics` на всю карту, а глифы делят контексты по типам, и мешать их в
  // одном узле нельзя. Дорого это не выходит — `drawMap` зовётся только когда
  // выросла `map_version`, а не каждый кадр (инвариант 3).
  for (const r of tileRegions()) {
    const ctx = tileGlyphContext(r.tile);
    if (!ctx) continue;
    if (view34 && COVERS_CELL.has(meta.palette?.[r.tile]?.id)) continue;

    // Размер — по **узкой** стороне области, а не по площади: глиф не должен
    // вылезать за комнату, а из коридора в одну клетку шириной вылезет любой,
    // кто мерит себя длиной. Потолок нужен затем же, зачем и пол: зал в
    // пол-экрана получил бы значок с полэкрана.
    const span = Math.min(r.maxX - r.minX + 1, r.maxY - r.minY + 1);

    // Ставим в клетку, ближайшую к центру тяжести области, а не в центр
    // описанного прямоугольника: у комнаты буквой «Г» тот лежит снаружи, и
    // глиф уехал бы на соседнюю комнату. Ничью разбирает номер клетки, а не
    // порядок обхода: у симметричной комнаты равноудалённых центров бывает
    // два-четыре, и обход — это история заливки, а не свойство карты.
    let sx = 0;
    let sy = 0;
    for (const at of r.cells) {
      const x = at % meta.width;
      sx += x;
      sy += (at - x) / meta.width;
    }
    const cx = sx / r.cells.length;
    const cy = sy / r.cells.length;
    let best = r.cells[0];
    let bestD = Infinity;
    for (const at of r.cells) {
      const x = at % meta.width;
      const y = (at - x) / meta.width;
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d < bestD || (d === bestD && at < best)) {
        bestD = d;
        best = at;
      }
    }

    const bx = best % meta.width;
    const by = (best - bx) / meta.width;

    // Узкая сторона **описанного прямоугольника** мерит комнату только пока та
    // прямоугольная. У области буквой «Г» (два ряда стеллажей, сходящихся
    // углом) обе стороны рамки по два и больше, а под самим знаком — коридор в
    // одну клетку, и глиф вылезал на соседнюю комнату. Поэтому размер режется
    // ещё и **местом вокруг якоря**: наибольший квадрат из клеток области с
    // центром в выбранной клетке.
    const own = new Set(r.cells);
    let k = 0;
    while (k < 3) {
      const n = k + 1;
      let fits = true;
      for (let y = by - n; y <= by + n && fits; y++) {
        for (let x = bx - n; x <= bx + n; x++) {
          // Границу карты проверяем явно: `y * width + x` при `x = -1` — это
          // последняя клетка прошлой строки, и она может оказаться своей.
          if (x < 0 || x >= meta.width || !own.has(y * meta.width + x)) {
            fits = false;
            break;
          }
        }
      }
      if (!fits) break;
      k = n;
    }
    const size =
      TILE * Math.min(2.4, Math.max(0.8, Math.min(span, k * 2 + 1) * 0.8));

    // Стоит глиф в **центре тяжести**, а не в середине выбранной клетки: у
    // области чётной ширины (стеллаж в два ряда) центр лежит на границе клеток,
    // и привязка к клетке уводит значок на полтайла вбок — он читается как
    // съехавший. Клетка нужна только затем, чтобы не улететь наружу у комнаты
    // буквой «Г», поэтому центр тяжести берётся, лишь когда он **внутри**
    // области; иначе остаётся прежняя привязка.
    const inside = r.cells.includes(
      Math.round(cy) * meta.width + Math.round(cx),
    );
    const px = inside ? cx : bx;
    const py = inside ? cy : by;
    const node = new Graphics(ctx);
    node.scale.set(size / 24);
    node.x = px * TILE + (TILE - size) / 2;
    node.y = py * TILE + (TILE - size) / 2;
    // Приглушённо: глиф — подпись комнате, а не её содержимое. Кучи лома,
    // чертежи, сделки и коты рисуются поверх и обязаны читаться первыми.
    node.alpha = 0.14;
    tileLayer.addChild(node);
  }
  lighting.rebuild(meta, mapCells, tileRegions());
}
