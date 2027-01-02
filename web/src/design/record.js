// Запись партии для геймдизайнера (§12.704): строки замера, база браузера, выгрузка.
//
// Строку считает ядро (`Sim::probe`), снимает её воркер раз в минуту игры, а здесь
// она копится и ложится в IndexedDB: `localStorage` держит автосейв, и делить с ним
// место нельзя.

import { meta } from "../state.js";

/// Инструменты геймдизайнера: `?design=1` в адресе. Без него замеров нет вовсе.
export const DESIGN = (() => {
  try {
    return new URLSearchParams(location.search).get("design") === "1";
  } catch {
    return false;
  }
})();

// Сколько партий помнить: старые уходят сами.
const KEEP_RUNS = 10;

/// Идущая партия: `{ run, started, names, rows }`, пока её нет — `null`.
export let current = null;

let onRows = () => {};

/// Кого звать, когда пришли новые строки.
export function watchRows(f) {
  onRows = f;
}

// --- база ------------------------------------------------------------------

let opened = null;

function db() {
  opened ??= new Promise((ok, fail) => {
    const ask = indexedDB.open("sp-design", 1);
    ask.onupgradeneeded = () => {
      ask.result.createObjectStore("runs", { keyPath: "run" });
      ask.result.createObjectStore("rows", { keyPath: ["run", "tick"] });
    };
    ask.onsuccess = () => ok(ask.result);
    ask.onerror = () => fail(ask.error);
  });
  return opened;
}

const answer = (ask) =>
  new Promise((ok, fail) => {
    ask.onsuccess = () => ok(ask.result);
    ask.onerror = () => fail(ask.error);
  });

const span = (run, from = 0) => IDBKeyRange.bound([run, from], [run, Infinity]);

// База недоступна (приватное окно) — запись живёт до закрытия страницы.
async function quietly(work) {
  try {
    return await work(await db());
  } catch (err) {
    console.warn("запись партии не сохраняется", err);
    return null;
  }
}

// --- запись ----------------------------------------------------------------

// Строки приходят чаще, чем открывается база: порядок держит очередь.
let queue = Promise.resolve();

/// Строки от воркера. `start` — мир сменился: новая партия или загрузка.
export function takeProbe(m) {
  queue = queue.then(() => take(m));
}

async function take({ rows, start }) {
  const run = rows[0].run;
  if (start || current?.run !== run) await begin(run, rows[0].tick);
  current.rows.push(...rows);
  await quietly((base) => {
    const store = base.transaction("rows", "readwrite").objectStore("rows");
    for (const row of rows) store.put(row);
  });
  onRows();
}

// Загрузили сохранение постарше — будущее той партии отменяется: её строки после
// этого тика описывают то, чего уже не было.
async function begin(run, tick) {
  const known = await quietly(async (base) => {
    const t = base.transaction(["runs", "rows"], "readwrite");
    t.objectStore("rows").delete(span(run, tick));
    const rows = await answer(t.objectStore("rows").getAll(span(run)));
    const was = await answer(t.objectStore("runs").get(run));
    return { rows, started: was?.started };
  });
  const head = {
    run,
    started: known?.started ?? new Date().toISOString(),
    names: namesOf(meta),
  };
  current = { ...head, rows: known?.rows ?? [] };
  await quietly(async (base) => {
    const t = base.transaction(["runs", "rows"], "readwrite");
    t.objectStore("runs").put(head);
    const all = await answer(t.objectStore("runs").getAll());
    for (const old of byDate(all).slice(KEEP_RUNS)) {
      if (old.run === run) continue;
      t.objectStore("runs").delete(old.run);
      t.objectStore("rows").delete(span(old.run));
    }
  });
}

const byDate = (runs) =>
  runs.sort((a, b) => b.started.localeCompare(a.started));

// Имена кладём рядом со строками: в строках номера палитр, а запись открывают и
// после правки рулсета.
function namesOf(meta) {
  const labels = (list) => (list ?? []).map((x) => x.label || x.id);
  return {
    day: meta.day,
    items: labels(meta.items),
    topics: labels(meta.research),
    goals: labels(meta.goals),
    raids: labels(meta.missions),
    factions: labels(meta.factions),
  };
}

// --- чтение ----------------------------------------------------------------

/// Записанные партии, свежие сверху, без строк.
export const listRuns = async () =>
  byDate(
    (await quietly((b) =>
      answer(b.transaction("runs").objectStore("runs").getAll()),
    )) ?? [],
  );

/// Партия целиком.
export async function readRun(run) {
  if (current?.run === run) return current;
  return quietly(async (base) => {
    const t = base.transaction(["runs", "rows"]);
    const head = await answer(t.objectStore("runs").get(run));
    const rows = await answer(t.objectStore("rows").getAll(span(run)));
    return head && { ...head, rows };
  });
}

// --- счёт ------------------------------------------------------------------

/// Потрачено за партию: деньги входят только продажей, выходят только покупкой.
export const spentOf = (row) => row.earned - row.money;

/// Что случилось между строками: темы, цели, заказы. `[{ tick, kind, name }]`.
export function eventsOf({ rows, names }) {
  const events = [];
  const fresh = (now, was) => now.filter((x) => !was.includes(x));
  for (let i = 1; i < rows.length; i++) {
    const [was, { tick, ...now }] = [rows[i - 1], rows[i]];
    for (const t of fresh(now.topics, was.topics))
      events.push({ tick, kind: "topic", name: names.topics[t] });
    for (const g of fresh(now.goals, was.goals))
      events.push({ tick, kind: "goal", name: names.goals[g] });
    now.raids.forEach((n, r) => {
      const more = n - (was.raids[r] ?? 0);
      if (more > 0)
        events.push({
          tick,
          kind: "raid",
          name: names.raids[r] + (more > 1 ? ` ×${more}` : ""),
        });
    });
  }
  return events;
}

/// Таблица для Excel: строка на замер, столбец на число.
export function csvOf({ rows, names }) {
  const jobs = [...new Set(rows.flatMap((r) => r.jobs.map(([w]) => w)))].sort();
  const level = (name, key) => [
    [`${name}, средняя %`, (r) => r[key]?.mean ?? ""],
    [`${name}, худшая %`, (r) => r[key]?.min ?? ""],
  ];
  const columns = [
    ["тик", (r) => r.tick],
    ["сутки", (r) => (names.day ? (r.tick / names.day).toFixed(2) : "")],
    ["работают", (r) => r.cats.work],
    ["идут", (r) => r.cats.walk],
    ["отдыхают", (r) => r.cats.rest],
    ["без дела", (r) => r.cats.idle],
    ["вне базы", (r) => r.cats.away],
    ...jobs.map((w) => [
      `дело ${w}`,
      (r) => r.jobs.find(([x]) => x === w)?.[1] ?? 0,
    ]),
    ["деньги", (r) => r.money],
    ["заработано", (r) => r.earned],
    ["потрачено", spentOf],
    ["известность", (r) => r.fame],
    ...names.factions.map((f, i) => [`репутация ${f}`, (r) => r.standing[i]]),
    ...level("бодрость", "energy"),
    ...level("сытость", "food"),
    ...level("здоровье", "health"),
    ["склад занято", (r) => r.room[0]],
    ["склад мест", (r) => r.room[1]],
    ["отрядов снаружи", (r) => r.trips],
    ["тем изучено", (r) => r.topics.length],
    ["целей взято", (r) => r.goals.length],
    ["заказов выполнено", (r) => r.raids.reduce((a, n) => a + n, 0)],
    ...names.items.flatMap((name, i) => [
      [`${name}, склад`, (r) => r.stock[i]?.[0] ?? 0],
      [`${name}, пол и лапы`, (r) => r.stock[i]?.[1] ?? 0],
      [`${name}, бронь`, (r) => r.stock[i]?.[2] ?? 0],
    ]),
  ];
  const cell = (v) => `"${String(v).replaceAll('"', '""')}"`;
  return [
    columns.map(([head]) => cell(head)).join(","),
    ...rows.map((r) => columns.map(([, get]) => get(r)).join(",")),
  ].join("\n");
}
