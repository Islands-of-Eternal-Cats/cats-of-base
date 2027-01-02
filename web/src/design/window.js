// Окно «Метрики» (§12.704): графики записанной партии. Открыто только с `?design=1`.
//
// Каркас строится один раз на открытие и на смену партии, дальше меняются одни
// графики: кнопок внутри них нет, и пересобирать разметку там можно (§12.84).

import { download, stamp } from "../game/save.js";
import { esc, plural } from "../ui/text.js";
import { mkTool, setHtml } from "../ui/dom.js";
import { mkWindow } from "../ui/window.js";
import { hideLiveTip } from "../ui/livetip.js";
import { closeOtherWindows } from "../windows/manager.js";
import { INK, lines, shares, squeeze, strip, tickAt, xOf } from "./charts.js";
import { buildKnobs, syncKnobs } from "./knobs.js";
import {
  csvOf,
  current,
  eventsOf,
  listRuns,
  readRun,
  spentOf,
  watchRows,
} from "./record.js";

export let designOpen = false;

const BUSY = [
  ["work", "Работают"],
  ["walk", "Идут"],
  ["rest", "Отдыхают и лечатся"],
  ["idle", "Без дела"],
  ["away", "Вне базы"],
].map(([key, name], i) => ({ name, color: INK[i], get: (r) => r.cats[key] }));

const LANES = [
  { kind: "tune", name: "Правки" },
  { kind: "topic", name: "Темы" },
  { kind: "goal", name: "Цели" },
  { kind: "raid", name: "Заказы" },
];
const KIND = { tune: "правка", topic: "тема", goal: "цель", raid: "заказ" };

const SPANS = [
  [0, "Вся партия"],
  [5, "Последние 5 суток"],
  [1, "Последние сутки"],
];

const MONEY = [
  { name: "На счету", color: INK[0], get: (r) => r.money },
  { name: "Заработано всего", color: INK[1], get: (r) => r.earned },
  { name: "Потрачено всего", color: INK[2], get: spentOf },
];

const levels = (key) => [
  { name: "Средняя", color: INK[0], get: (r) => r[key]?.mean ?? null },
  { name: "У худшего кота", color: INK[1], get: (r) => r[key]?.min ?? null },
];

let el = null;
let body = null;
let runPick = null;
let knobs = null;
let tip = null;
// Какая партия на экране; пусто — идущая.
let run = null;
let data = null;
let days = 0;
// Графики на экране: `{ host, height, rows, draw, say }`.
let plots = [];
let skeleton = "";
// Номер загрузки: ответ базы, которого уже не ждут, не рисуем.
let asked = 0;

export function initDesign() {
  el = document.getElementById("designwin");
  watchRows(() => {
    if (!designOpen) return;
    syncKnobs();
    if (run === null || run === current.run) show();
  });
  window.addEventListener("resize", () => designOpen && data && draw());
}

export function closeDesignWindow() {
  designOpen = false;
  el.hidden = true;
  tip?.remove();
  tip = null;
  plots = [];
  skeleton = "";
  hideLiveTip();
}

export function openDesignWindow() {
  closeOtherWindows("design");
  hideLiveTip();
  designOpen = true;
  el.hidden = false;
  const win = mkWindow(el, "Метрики", closeDesignWindow);
  win.list.classList.add("dz");
  win.list.append(buildFilters());
  knobs = buildKnobs();
  win.list.append(knobs);
  body = document.createElement("div");
  win.list.append(body);
  body.addEventListener("mousemove", hover);
  body.addEventListener("mouseleave", unhover);
  win.list.addEventListener("scroll", unhover);
  tip = document.createElement("div");
  tip.className = "dz-tip";
  tip.hidden = true;
  document.body.append(tip);
  run = null;
  fillRuns();
  show();
}

function buildFilters() {
  const row = document.createElement("div");
  row.className = "dz-filters";
  runPick = document.createElement("select");
  runPick.setAttribute("aria-label", "Партия");
  runPick.onchange = () => {
    run = runPick.value === "" ? null : Number(runPick.value);
    show();
  };
  const spanPick = document.createElement("select");
  spanPick.setAttribute("aria-label", "За какое время");
  spanPick.innerHTML = SPANS.map(
    ([n, name]) =>
      `<option value="${n}"${n === days ? " selected" : ""}>${name}</option>`,
  ).join("");
  spanPick.onchange = () => {
    days = Number(spanPick.value);
    draw();
  };
  const save = (ext, text) => () =>
    data && download(`sp-metrics-${stamp()}.${ext}`, text(data));
  row.append(
    runPick,
    spanPick,
    mkTool(
      "Скачать CSV",
      save("csv", (d) => `\ufeff${csvOf(d)}`),
    ),
    mkTool(
      "Скачать JSON",
      save("json", (d) => JSON.stringify(d)),
    ),
  );
  return row;
}

async function fillRuns() {
  const old = (await listRuns()).filter((r) => r.run !== current?.run);
  if (!designOpen) return;
  const when = (r) =>
    new Date(r.started).toLocaleString("ru", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  runPick.innerHTML =
    `<option value="">Идущая партия</option>` +
    old
      .map((r) => `<option value="${r.run}">Партия от ${when(r)}</option>`)
      .join("");
}

async function show() {
  const mine = ++asked;
  const got = run === null ? current : await readRun(run);
  if (mine !== asked || !designOpen) return;
  data = got;
  // Прошедшую партию не поправить.
  knobs.hidden = !current || run !== null;
  draw();
}

// --- раскладка -------------------------------------------------------------

const legend = (series) =>
  `<div class="dz-legend">${series
    .map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`)
    .join("")}</div>`;

const card = (key, title, series = "") =>
  `<section class="dz-card"><h3>${esc(title)}</h3>${series && legend(series)}<div class="dz-plot" data-plot="${key}"></div></section>`;

function layoutOf(items) {
  const { names } = data;
  const small = (list) => `<div class="dz-grid-cards">${list.join("")}</div>`;
  return (
    `<div class="dz-tiles"></div>` +
    card("busy", "Чем заняты коты, % времени", BUSY) +
    card("events", "Что случилось") +
    card("money", "Деньги, котоденьги", MONEY) +
    `<h2>Запасы, штук</h2>` +
    legend(STOCK(0)) +
    small([
      card("room", "Склад заполнен, %"),
      ...items.map((i) => card(`item${i}`, names.items[i])),
    ]) +
    `<h2>Состояние котов, % полной шкалы</h2>` +
    legend(levels("energy")) +
    small([
      card("energy", "Бодрость"),
      card("food", "Сытость"),
      card("health", "Здоровье"),
    ]) +
    `<h2>Известность и репутация</h2>` +
    small([
      card("fame", "Известность"),
      ...names.factions.map((f, i) => card(`side${i}`, f)),
    ]) +
    `<h2>По суткам</h2><div class="dz-table"></div>`
  );
}

const STOCK = (i) => [
  { name: "На складе", color: INK[0], get: (r) => r.stock[i]?.[0] ?? 0 },
  {
    name: "На полу и в лапах",
    color: INK[1],
    get: (r) => r.stock[i]?.[1] ?? 0,
  },
];

const filled = {
  name: "Занято",
  color: INK[0],
  get: (r) =>
    r.room[1] > 0 ? Math.round((r.room[0] / r.room[1]) * 100) : null,
};

const one = (name, get) => [{ name, color: INK[0], get }];

/// Что рисовать на месте `key`: ряды и предел шкалы.
function seriesOf(key) {
  if (key === "money") return [MONEY];
  if (key === "room") return [[filled], { max: 100 }];
  if (key === "fame") return [one("Известность", (r) => r.fame)];
  if (key.startsWith("item")) return [STOCK(Number(key.slice(4)))];
  if (key.startsWith("side")) {
    const i = Number(key.slice(4));
    return [one("Репутация", (r) => r.standing[i] ?? 0)];
  }
  return [levels(key), { max: 100 }];
}

function draw() {
  if (!data || data.rows.length < 2) {
    skeleton = "";
    plots = [];
    setHtml(
      body,
      `<p class="dz-empty">Пока мало данных: замер снимается раз в ${plural(10, "секунду", "секунды", "секунд")} игры на ×1. Сними игру с паузы и подожди.</p>`,
    );
    return;
  }
  const { names } = data;
  const last = data.rows.at(-1).tick;
  const since = days && names.day ? last - days * names.day : 0;
  const rows = data.rows.filter((r) => r.tick >= since);
  if (rows.length < 2) return;
  const items = names.items
    .map((_, i) => i)
    .filter((i) =>
      rows.some((r) => (r.stock[i]?.[0] ?? 0) + (r.stock[i]?.[1] ?? 0) > 0),
    );
  const key = `${data.run}:${items}`;
  if (key !== skeleton) {
    skeleton = key;
    body.innerHTML = layoutOf(items);
  }
  const events = eventsOf(data).filter((e) => e.tick >= since);
  // Правка — дело геймдизайнера, а не событие игры: паузу она не прерывает.
  const played = events.filter((e) => e.kind !== "tune");
  setHtml(body.querySelector(".dz-tiles"), tilesOf(rows, played));
  setHtml(body.querySelector(".dz-table"), tableOf(rows, played));
  // Сперва все ширины, потом вся запись: вперемешку браузер считал бы раскладку
  // заново на каждый график.
  const hosts = [...body.querySelectorAll(".dz-plot")];
  const wide = hosts.map((h) => h.clientWidth);
  plots = hosts.map((host, i) => plotOf(host, wide[i], rows, events));
  for (const p of plots) p.host.innerHTML = p.svg;
}

function plotOf(host, width, rows, events) {
  const key = host.dataset.plot;
  const title = host.parentElement.querySelector("h3").textContent;
  const big = key === "busy" || key === "money";
  const box = {
    width,
    height: big ? 200 : key === "events" ? 130 : 110,
    from: rows[0].tick,
    to: rows.at(-1).tick,
    day: data.names.day,
    marks: events.filter((e) => e.kind === "tune").map((e) => e.tick),
  };
  if (key === "events")
    return { host, box, events, svg: strip(box, events, title, LANES) };
  // Узкие столбики рябят: занятость одного мига случайна, её складывают по отрезкам.
  const few = squeeze(
    rows,
    Math.max(20, Math.floor(width / (key === "busy" ? 14 : 2))),
  );
  if (key === "busy")
    return {
      host,
      box,
      rows: few,
      series: BUSY,
      shares: true,
      svg: shares(box, few, title, BUSY),
    };
  const [series, limits] = seriesOf(key);
  return {
    host,
    box,
    rows: few,
    series,
    svg: lines(box, few, title, series, limits),
  };
}

// --- числа -----------------------------------------------------------------

const clock = (tick) => {
  const day = data.names.day;
  if (!day) return `тик ${tick}`;
  const hours = Math.floor(((tick % day) / day) * 24);
  return `сутки ${Math.floor(tick / day) + 1}, ${hours} ч`;
};

const inDays = (ticks) =>
  data.names.day
    ? `${(ticks / data.names.day).toLocaleString("ru", { maximumFractionDigits: 1 })} сут`
    : `${ticks} тиков`;

function busyPart(rows, get) {
  const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
  const all = sum((r) => BUSY.reduce((a, p) => a + p.get(r), 0));
  return all ? Math.round((sum(get) / all) * 100) : 0;
}

/// Самая длинная пауза без событий: где игроку было нечего ждать.
function longestPause(rows, events) {
  const at = [rows[0].tick, ...events.map((e) => e.tick), rows.at(-1).tick];
  let best = [0, 0];
  for (let i = 1; i < at.length; i++)
    if (at[i] - at[i - 1] > best[0]) best = [at[i] - at[i - 1], at[i - 1]];
  return best;
}

function tilesOf(rows, events) {
  const [pause, from] = longestPause(rows, events);
  const gain = rows.at(-1).earned - rows[0].earned;
  const span = rows.at(-1).tick - rows[0].tick;
  const tiles = [
    ["Записано", inDays(span), `${rows.length} замеров`],
    [
      "Коты работают",
      `${busyPart(rows, BUSY[0].get)} %`,
      `без дела ${busyPart(rows, BUSY[3].get)} %`,
    ],
    [
      "Самая длинная пауза",
      inDays(pause),
      `без тем, целей и заказов; началась: ${clock(from)}`,
    ],
    ["Заработано", gain.toLocaleString("ru"), "котоденег за это время"],
  ];
  return tiles
    .map(
      ([name, value, note]) =>
        `<div><span>${name}</span><b>${value}</b><small>${note}</small></div>`,
    )
    .join("");
}

/// Те же числа таблицей: сутки — строка.
function tableOf(rows, events) {
  const day = data.names.day;
  if (!day) return "";
  const byDay = Map.groupBy(rows, (r) => Math.floor(r.tick / day));
  const head = [
    "Сутки",
    "Котов",
    "Работают",
    "Без дела",
    "Вне базы",
    "Деньги",
    "Заработано",
    "Потрачено",
    "Тем, целей, заказов",
  ];
  let was = rows[0];
  const lines = [...byDay].map(([d, list]) => {
    const end = list.at(-1);
    const cells = [
      d + 1,
      BUSY.reduce((a, p) => a + p.get(end), 0),
      `${busyPart(list, BUSY[0].get)} %`,
      `${busyPart(list, BUSY[3].get)} %`,
      `${busyPart(list, BUSY[4].get)} %`,
      ...[end.money, end.earned - was.earned, spentOf(end) - spentOf(was)].map(
        (n) => n.toLocaleString("ru"),
      ),
      events.filter((e) => Math.floor(e.tick / day) === d).length,
    ];
    was = end;
    return `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
  });
  return `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${lines.join("")}</tbody></table>`;
}

// --- наведение -------------------------------------------------------------

// Черта встаёт на один и тот же миг на всех графиках: причину просадки ищут на соседнем.
function hover(e) {
  const plot = plots.find((p) => p.host.contains(e.target));
  if (!plot) return unhover();
  const at = tickAt(
    plot.box,
    e.clientX - plot.host.getBoundingClientRect().left,
  );
  const tick = plot.rows ? nearest(plot.rows, at).tick : at;
  for (const p of plots) {
    const cross = p.host.querySelector(".dz-cross");
    const x = xOf(p.box, tick);
    cross.setAttribute("x1", x);
    cross.setAttribute("x2", x);
    cross.setAttribute("visibility", "visible");
  }
  const html = plot.rows
    ? sayRow(plot, nearest(plot.rows, at))
    : sayEvents(plot, at);
  tip.hidden = !html;
  if (!html) return;
  setHtml(tip, html);
  const { width, height } = tip.getBoundingClientRect();
  const left =
    e.clientX + 14 + width > innerWidth
      ? e.clientX - 14 - width
      : e.clientX + 14;
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.min(e.clientY + 14, innerHeight - height - 8)}px`;
}

function unhover() {
  if (tip) tip.hidden = true;
  for (const p of plots)
    p.host.querySelector(".dz-cross")?.setAttribute("visibility", "hidden");
}

const nearest = (rows, tick) =>
  rows.reduce((a, b) =>
    Math.abs(b.tick - tick) < Math.abs(a.tick - tick) ? b : a,
  );

function sayRow(plot, row) {
  const sum = plot.shares && plot.series.reduce((a, s) => a + s.get(row), 0);
  const say = (s) => {
    const v = s.get(row);
    if (v == null) return "—";
    return sum ? `${Math.round((v / sum) * 100)} %` : v.toLocaleString("ru");
  };
  return (
    `<div class="dz-when">${clock(row.tick)}</div>` +
    plot.series
      .map(
        (s) =>
          `<div><i style="background:${s.color}"></i><b>${say(s)}</b> ${s.name}</div>`,
      )
      .join("")
  );
}

// Событий под курсором бывает несколько: точки ближе десяти пикселей не развести.
function sayEvents(plot, at) {
  const { box } = plot;
  const near = plot.events.filter(
    (e) => Math.abs(xOf(box, e.tick) - xOf(box, at)) < 8,
  );
  if (!near.length) return "";
  const shown = near.slice(0, 8);
  return (
    `<div class="dz-when">${clock(near[0].tick)}</div>` +
    shown
      .map((e) => `<div>${esc(e.name)} <small>${KIND[e.kind]}</small></div>`)
      .join("") +
    (near.length > 8 ? `<small>и ещё ${near.length - 8}</small>` : "")
  );
}
