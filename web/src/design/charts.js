// Графики геймдизайнера (§12.704): чистая разметка SVG, без состояния и событий.

import { esc } from "../ui/text.js";

// Порядок цветов проверен на различимость при дальтонизме; соседи в нём и стоят рядом.
export const INK = ["#338ced", "#e76624", "#00a888", "#8b6fe0", "#d28e05", "#e24d8b"];

const PAD = { left: 52, right: 12, top: 8, bottom: 20 };

const num = (n) => n.toLocaleString("ru", { maximumFractionDigits: 2 });

/// Круглые деления от `lo` до `hi`, обязательно с нулём.
function ticksOf(lo, hi, want) {
  const raw = Math.max(hi - lo, 1) / want;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].find((k) => k * pow >= raw) * pow);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step)
    out.push(v);
  return out;
}

/// Поле графика: `x` — тик в пиксели, `y` — значение в пиксели.
function frame({ width, height, from, to, lo, hi, day }) {
  const right = width - PAD.right;
  const floor = height - PAD.bottom;
  const grid = hi > lo ? ticksOf(lo, hi, height < 130 ? 2 : 4) : [0, 1];
  const [bottom, top] = [grid[0], grid.at(-1)];
  const x = (t) =>
    PAD.left + ((t - from) / Math.max(1, to - from)) * (right - PAD.left);
  const y = (v) => floor - ((v - bottom) / (top - bottom)) * (floor - PAD.top);
  let svg = "";
  for (const v of grid) {
    svg +=
      `<line class="dz-grid${v === 0 ? " zero" : ""}" x1="${PAD.left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/>` +
      `<text class="dz-tick" x="${PAD.left - 6}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`;
  }
  return {
    svg: svg + days({ x, from, to, day, floor, width }),
    x,
    y,
  };
}

// Подписи суток: не чаще, чем влезает.
function days({ x, from, to, day, floor, width }) {
  if (!day) return "";
  const room = Math.max(1, Math.floor((width - PAD.left - PAD.right) / 64));
  const total = (to - from) / day;
  const step =
    [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100].find((s) => total / s <= room) ?? 200;
  let svg = "";
  for (let d = Math.ceil(from / day / step) * step; d * day <= to; d += step)
    svg += `<text class="dz-tick" x="${x(d * day)}" y="${floor + 15}" text-anchor="middle">${num(d)} сут</text>`;
  return svg;
}

// Штрих — миг, когда поправили число (§12.705): что было до него и что после.
const wrap = ({ marks, ...box }, label, body) => {
  const { width, height } = box;
  const cuts = [...new Set(marks.map((t) => xOf(box, t).toFixed(1)))]
    .map(
      (x) =>
        `<line class="dz-cut" x1="${x}" x2="${x}" y1="${PAD.top}" y2="${height - PAD.bottom}"/>`,
    )
    .join("");
  return (
    `<svg width="${width}" height="${height}" role="img" aria-label="${esc(label)}">${body}${cuts}` +
    `<line class="dz-cross" y1="${PAD.top}" y2="${height - PAD.bottom}" visibility="hidden"/></svg>`
  );
};

/// Линии: `series` — `[{ name, color, get }]`, `get(row)` отдаёт число или `null`.
/// `other` — строки второй партии (§12.708): те же ряды штрихом.
export function lines(box, rows, label, series, { max, other = [] } = {}) {
  const all = series
    .flatMap((s) => [...rows, ...other].map(s.get))
    .filter((v) => v != null);
  const f = frame({
    ...box,
    lo: Math.min(0, ...all),
    hi: max ?? Math.max(1, ...all),
  });
  const path = (s, list, dash) => {
    if (!list.length) return "";
    const points = list
      .filter((r) => s.get(r) != null)
      .map((r) => `${f.x(r.tick).toFixed(1)},${f.y(s.get(r)).toFixed(1)}`);
    return `<polyline class="dz-line${dash}" stroke="${s.color}" points="${points.join(" ")}"/>`;
  };
  const paths = [
    ...series.map((s) => path(s, other, " other")),
    ...series.map((s) => path(s, rows, "")),
  ];
  return wrap(box, label, f.svg + paths.join(""));
}

/// Доли столбиками: `parts` — `[{ name, color, get }]`, в сумме сто процентов.
export function shares(box, rows, label, parts) {
  const f = frame({ ...box, lo: 0, hi: 100 });
  let svg = f.svg;
  // Ширина столбика — до следующего замера, просвет — цвет фона. Последний кончается
  // вместе с записью: вторая партия бывает длиннее.
  rows.forEach((r, i) => {
    const sum = parts.reduce((a, p) => a + p.get(r), 0);
    if (!sum) return;
    const left = f.x(r.tick);
    const next = rows[i + 1] ? f.x(rows[i + 1].tick) : f.x(box.end);
    const wide = Math.max(1, next - left - (next - left > 4 ? 1 : 0));
    let at = 0;
    for (const p of parts) {
      const share = (p.get(r) / sum) * 100;
      if (!share) continue;
      const [top, low] = [f.y(at + share), f.y(at)];
      const tall = low - top;
      svg += `<rect x="${left.toFixed(1)}" width="${wide.toFixed(1)}" y="${top.toFixed(1)}" height="${Math.max(0.5, tall - (tall > 4 ? 2 : 0)).toFixed(1)}" fill="${p.color}"/>`;
      at += share;
    }
  });
  return wrap(box, label, svg);
}

/// События дорожками: `lanes` — `[{ kind, name }]`. Вторая партия (`e.other`) — кольцами
/// под точками первой.
export function strip(box, events, label, lanes) {
  const right = box.width - PAD.right;
  const floor = box.height - PAD.bottom;
  const tall = (floor - PAD.top) / lanes.length;
  const x = (t) =>
    PAD.left +
    ((t - box.from) / Math.max(1, box.to - box.from)) * (right - PAD.left);
  const both = events.some((e) => e.other);
  let svg = days({ ...box, x, floor });
  lanes.forEach((lane, i) => {
    const y = PAD.top + tall * (i + 0.5);
    svg +=
      `<line class="dz-grid" x1="${PAD.left}" x2="${right}" y1="${y}" y2="${y}"/>` +
      `<text class="dz-tick" x="${PAD.left - 6}" y="${y + 4}" text-anchor="end">${esc(lane.name)}</text>`;
    for (const e of events)
      if (e.kind === lane.kind)
        svg += e.other
          ? `<circle class="dz-ring" cx="${x(e.tick).toFixed(1)}" cy="${y + 5}" r="4" stroke="${INK[1]}"/>`
          : `<circle class="dz-dot" cx="${x(e.tick).toFixed(1)}" cy="${both ? y - 5 : y}" r="5" fill="${INK[0]}"/>`;
  });
  return wrap(box, label, svg);
}

/// Какой тик под курсором.
export function tickAt(box, px) {
  const part = (px - PAD.left) / (box.width - PAD.left - PAD.right);
  return box.from + Math.min(1, Math.max(0, part)) * (box.to - box.from);
}

/// Где на графике этот тик.
export const xOf = (box, tick) =>
  PAD.left +
  ((tick - box.from) / Math.max(1, box.to - box.from)) *
    (box.width - PAD.left - PAD.right);

/// Сжать строки до `most` отрезков времени. Мгновенный замер шумит: за отрезок
/// занятость складывается (`cats`), прочее берётся на его конец, а худший кот — худший
/// за весь отрезок.
export function squeeze(rows, most) {
  if (rows.length <= most) return rows;
  const from = rows[0].tick;
  const size = (rows.at(-1).tick - from + 1) / most;
  const out = [];
  let slot = -1;
  for (const row of rows) {
    const at = Math.floor((row.tick - from) / size);
    if (at !== slot) {
      slot = at;
      out.push({ ...row, cats: { ...row.cats } });
      continue;
    }
    const sum = out.at(-1);
    const { tick, cats } = sum;
    for (const k of Object.keys(cats)) cats[k] += row.cats[k];
    const worst = (key) =>
      row[key] && {
        mean: row[key].mean,
        min: Math.min(row[key].min, sum[key]?.min ?? 100),
      };
    Object.assign(sum, row, {
      tick,
      cats,
      energy: worst("energy"),
      food: worst("food"),
      health: worst("health"),
    });
  }
  return out;
}
