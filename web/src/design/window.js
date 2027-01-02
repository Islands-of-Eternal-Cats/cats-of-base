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
  alignRun,
  csvOf,
  current,
  eventsOf,
  listRuns,
  readRun,
  rulesApart,
  spentOf,
  watchRows,
} from "./record.js";

export let designOpen = false;

const BUSY = [
  ["work", "Работают"],
  ["walk", "Идут"],
  ["rest", "Отдыхают и лечатся"],
  ["nap", "Дремлют: нет задачи"],
  ["idle", "Без дела"],
  ["away", "Вне базы"],
].map(([key, name], i) => ({ name, color: INK[i], get: (r) => r.cats[key] }));

// Дремота — тоже «нет задачи» (§12.52): простой базы — это обе доли вместе.
const working = (r) => r.cats.work;
const spare = (r) => r.cats.nap + r.cats.idle;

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
// С какой сравнить (§12.708): `undefined` — ни с какой, пусто — с идущей.
let otherRun;
let other = null;
let otherPick = null;
// Записанные партии для обоих списков и прочитанные целиком: прошедшая не меняется.
let listed = [];
let listedFor;
const read = new Map();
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
    if (listedFor !== current.run) fillRuns();
    const live = (id) => id === null || id === current.run;
    if (live(run) || live(otherRun)) show();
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
  read.clear();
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
  otherRun = undefined;
  fillRuns();
  show();
}

function buildFilters() {
  const row = document.createElement("div");
  row.className = "dz-filters";
  runPick = document.createElement("select");
  runPick.setAttribute("aria-label", "Партия");
  runPick.onchange = () => {
    run = idOf(runPick.value);
    if (otherRun === run) otherRun = undefined;
    fillPicks();
    show();
  };
  otherPick = document.createElement("select");
  otherPick.setAttribute("aria-label", "С какой партией сравнить");
  otherPick.onchange = () => {
    otherRun = otherPick.value === "none" ? undefined : idOf(otherPick.value);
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
    otherPick,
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

const idOf = (value) => (value === "" ? null : Number(value));

/// Как партию зовут в списках и на графиках.
function nameOf(id) {
  if (id === null) return "Идущая партия";
  const found = listed.find((r) => r.run === id);
  if (!found) return "Партия";
  const when = new Date(found.started).toLocaleString("ru", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `Партия от ${when}`;
}

async function fillRuns() {
  listedFor = current?.run;
  listed = (await listRuns()).filter((r) => r.run !== listedFor);
  if (designOpen) fillPicks();
}

function fillPicks() {
  const all = [null, ...listed.map((r) => r.run)];
  const options = (ids, now, word = "") =>
    ids
      .map(
        (id) =>
          `<option value="${id ?? ""}"${id === now ? " selected" : ""}>${word}${nameOf(id)}</option>`,
      )
      .join("");
  runPick.innerHTML = options(all, run);
  otherPick.innerHTML =
    `<option value="none">Не сравнивать</option>` +
    options(
      all.filter((id) => id !== run),
      otherRun,
      "Сравнить: ",
    );
}

async function load(id) {
  if (id === undefined) return null;
  if (id === null || id === current?.run) return current;
  if (!read.has(id)) read.set(id, await readRun(id));
  return read.get(id);
}

async function show() {
  const mine = ++asked;
  const got = [await load(run), await load(otherRun)];
  if (mine !== asked || !designOpen) return;
  data = got[0];
  other = data && got[1] && alignRun(got[1], data);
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

function layoutOf(items, names) {
  const small = (list) => `<div class="dz-grid-cards">${list.join("")}</div>`;
  return (
    `<div class="dz-who"></div><div class="dz-tiles"></div><p class="dz-apart"></p>` +
    card("busy", "Чем заняты коты, % времени", BUSY) +
    (other ? card("busy2", "Чем заняты коты во второй партии, %") : "") +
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

/// Строки и события партии с этого тика.
const cut = (d, since) => ({
  rows: d.rows.filter((r) => r.tick >= since),
  events: eventsOf(d).filter((e) => e.tick >= since),
});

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
  const last = data.rows.at(-1).tick;
  const { day } = data.names;
  const since = days && day ? last - days * day : 0;
  const one = { ...cut(data, since), run: data };
  if (one.rows.length < 2) return;
  const found = other && { ...cut(other, since), run: other };
  const two = found?.rows.length > 1 ? found : null;
  // Палитра второй партии не короче: чего в первой нет, стоит в ней в конце.
  const names = other ? other.names : data.names;
  const items = names.items
    .map((_, i) => i)
    .filter((i) =>
      [...one.rows, ...(two?.rows ?? [])].some(
        (r) => (r.stock[i]?.[0] ?? 0) + (r.stock[i]?.[1] ?? 0) > 0,
      ),
    );
  const key = `${data.run}:${other?.run}:${items}`;
  if (key !== skeleton) {
    skeleton = key;
    body.innerHTML = layoutOf(items, names);
  }
  setHtml(body.querySelector(".dz-who"), whoOf(two));
  setHtml(body.querySelector(".dz-tiles"), tilesOf(one, two));
  setHtml(body.querySelector(".dz-apart"), two ? apartOf() : "");
  setHtml(
    body.querySelector(".dz-table"),
    two
      ? `<h3>Первая</h3>${tableOf(one)}<h3>Вторая</h3>${tableOf(two)}`
      : tableOf(one),
  );
  // Сперва все ширины, потом вся запись: вперемешку браузер считал бы раскладку
  // заново на каждый график.
  const hosts = [...body.querySelectorAll(".dz-plot")];
  const wide = hosts.map((h) => h.clientWidth);
  plots = hosts.map((host, i) => plotOf(host, wide[i], one, two));
  for (const p of plots) p.host.innerHTML = p.svg;
}

// Кто на графиках чем нарисован.
function whoOf(two) {
  if (!other) return "";
  const second = two
    ? `<span><i class="dashed"></i>Вторая: ${nameOf(otherRun)}</span>`
    : `<span>Вторая партия короче: за это время записи нет</span>`;
  return `<span><i></i>Первая: ${nameOf(run)}</span>${second}`;
}

function apartOf() {
  const apart = rulesApart(data, other);
  if (!apart)
    return "Числа игры сравнить нельзя: одна из записей их не помнит.";
  if (!apart.length) return "Числа игры к концу записи у обеих одинаковые.";
  const list = apart.map(
    ({ name, a, b }) =>
      `${esc(name)} <b>${a.toLocaleString("ru")}</b> и <b>${b.toLocaleString("ru")}</b>`,
  );
  return `Числа игры, первая и вторая: ${list.join("; ")}.`;
}

function plotOf(host, width, one, two) {
  const key = host.dataset.plot;
  const title = host.parentElement.querySelector("h3").textContent;
  const big = key === "busy" || key === "money";
  const box = {
    width,
    height: big ? 200 : key === "events" ? 130 : 110,
    from: Math.min(one.rows[0].tick, two?.rows[0].tick ?? Infinity),
    to: Math.max(one.rows.at(-1).tick, two?.rows.at(-1).tick ?? 0),
    end: one.rows.at(-1).tick,
    day: data.names.day,
    marks: cutsOf(one),
  };
  if (key === "events") {
    const late = (two?.events ?? []).map((e) => ({ ...e, other: true }));
    const events = [...one.events, ...late];
    return { host, box, events, svg: strip(box, events, title, LANES) };
  }
  if (key === "busy2") {
    if (!two) return { host, box, events: [], svg: strip(box, [], title, []) };
    Object.assign(box, { end: two.rows.at(-1).tick, marks: cutsOf(two) });
  }
  // Узкие столбики рябят: занятость одного мига случайна, её складывают по отрезкам.
  // Отрезок у обеих партий один, иначе короткая стояла бы подробнее.
  const busy = key.startsWith("busy");
  const most = Math.max(20, Math.floor(width / (busy ? 14 : 2)));
  const few = ({ rows }) => {
    const part = (rows.at(-1).tick - rows[0].tick) / (box.to - box.from);
    return squeeze(rows, Math.max(1, Math.round(most * part)));
  };
  const rows = few(key === "busy2" ? two : one);
  if (busy)
    return {
      host,
      box,
      rows,
      series: BUSY,
      shares: true,
      svg: shares(box, rows, title, BUSY),
    };
  const [series, limits] = seriesOf(key);
  const late = two ? few(two) : [];
  return {
    host,
    box,
    rows,
    other: two && { rows: late, end: two.rows.at(-1).tick },
    series,
    svg: lines(box, rows, title, series, { ...limits, other: late }),
  };
}

const cutsOf = ({ events }) =>
  events.filter((e) => e.kind === "tune").map((e) => e.tick);

// Правка — дело геймдизайнера, а не событие игры: паузу она не прерывает.
const playedOf = ({ events }) => events.filter((e) => e.kind !== "tune");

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

function tilesOf(one, two) {
  // Партии разной длины сравнивают за общее время: иначе длинная «заработала больше».
  const end = Math.min(one.rows.at(-1).tick, two?.rows.at(-1).tick ?? Infinity);
  const sum = (part) => {
    const rows = part.rows.filter((r) => r.tick <= end);
    const events = playedOf(part).filter((e) => e.tick <= end);
    const [pause, from] = longestPause(rows, events);
    return {
      span: inDays(part.rows.at(-1).tick - part.rows[0].tick),
      count: part.rows.length,
      work: `${busyPart(rows, working)} %`,
      idle: `${busyPart(rows, spare)} %`,
      pause: inDays(pause),
      from: clock(from),
      gain: (rows.at(-1).earned - rows[0].earned).toLocaleString("ru"),
    };
  };
  const a = sum(one);
  const b = two && sum(two);
  const tiles = b
    ? [
        ["Записано", a.span, `вторая: ${b.span}`],
        ["Коты работают", a.work, `вторая: ${b.work}`],
        ["Коты без задачи", a.idle, `вторая: ${b.idle}`],
        ["Самая длинная пауза", a.pause, `вторая: ${b.pause}`],
        ["Заработано", a.gain, `вторая: ${b.gain}`],
      ]
    : [
        ["Записано", a.span, `${a.count} замеров`],
        ["Коты работают", a.work, `без задачи, с дремотой: ${a.idle}`],
        [
          "Самая длинная пауза",
          a.pause,
          `без тем, целей и заказов; началась: ${a.from}`,
        ],
        ["Заработано", a.gain, "котоденег за это время"],
      ];
  const html = tiles
    .map(
      ([name, value, note]) =>
        `<div><span>${name}</span><b>${value}</b><small>${note}</small></div>`,
    )
    .join("");
  const both = `<small class="dz-both">Кроме «Записано», всё за общее время обеих партий: до отметки «${clock(end)}»</small>`;
  return b ? html + both : html;
}

/// Те же числа таблицей: сутки — строка.
function tableOf(part) {
  const { rows } = part;
  const events = playedOf(part);
  const day = data.names.day;
  if (!day) return "";
  const byDay = Map.groupBy(rows, (r) => Math.floor(r.tick / day));
  const head = [
    "Сутки",
    "Котов",
    "Работают",
    "Без задачи",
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
      `${busyPart(list, working)} %`,
      `${busyPart(list, spare)} %`,
      `${busyPart(list, (r) => r.cats.away)} %`,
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
  const row = plot.rows && rowAt(plot.rows, plot.box.end, at);
  const late = plot.other && rowAt(plot.other.rows, plot.other.end, at);
  const tick = (row ?? late)?.tick ?? at;
  for (const p of plots) {
    const cross = p.host.querySelector(".dz-cross");
    const x = xOf(p.box, tick);
    cross.setAttribute("x1", x);
    cross.setAttribute("x2", x);
    cross.setAttribute("visibility", "visible");
  }
  let html = "";
  if (!plot.rows) html = sayEvents(plot, at);
  else if (row || late) html = sayRow(plot, row, late);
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

// Строка под курсором; `null` — запись в этом месте уже кончилась или ещё не началась.
function rowAt(rows, end, at) {
  if (at > end + EDGE || at < rows[0].tick - EDGE) return null;
  return nearest(rows, at);
}

// Полминуты игры: попасть в крайнюю точку ровно нельзя.
const EDGE = 30;

function sayRow(plot, row, late) {
  const say = (s, r) => {
    const v = r && s.get(r);
    if (v == null) return "—";
    if (!plot.shares) return v.toLocaleString("ru");
    const sum = plot.series.reduce((a, x) => a + x.get(r), 0);
    return sum ? `${Math.round((v / sum) * 100)} %` : "—";
  };
  return (
    `<div class="dz-when">${clock((row ?? late).tick)}${plot.other ? " · первая и вторая" : ""}</div>` +
    plot.series
      .map(
        (s) =>
          `<div><i style="background:${s.color}"></i><b>${say(s, row)}</b>${plot.other ? ` и <b>${say(s, late)}</b>` : ""} ${s.name}</div>`,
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
      .map(
        (e) =>
          `<div>${esc(e.name)} <small>${KIND[e.kind]}${e.other ? ", вторая" : ""}</small></div>`,
      )
      .join("") +
    (near.length > 8 ? `<small>и ещё ${near.length - 8}</small>` : "")
  );
}
