// Запись партии для геймдизайнера (§12.704): строки замера, база браузера, выгрузка.
//
// Строку считает ядро (`Sim::probe`), снимает её воркер раз в минуту игры, а здесь
// она копится и ложится в IndexedDB: `localStorage` держит автосейв, и делить с ним
// место нельзя.

import { sendAction } from "../command.js";
import { meta } from "../state.js";
import { knobName } from "./knoblist.js";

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

/// Идущая партия: `{ run, started, names, base, rows }` (`base` — числа рулсета), пока её нет — `null`.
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

async function take({ rows, start, knobs }) {
  const run = rows[0].run;
  if (start) await begin(run, rows, knobs);
  if (current?.run !== run) return;
  // Правка на паузе снимает тот же тик ещё раз: верна последняя строка.
  if (current.rows.at(-1)?.tick === rows[0].tick) current.rows.pop();
  current.rows.push(...rows);
  await quietly((base) => {
    const store = base.transaction("rows", "readwrite").objectStore("rows");
    for (const row of rows) store.put(row);
  });
  onRows();
}

// Загрузили сохранение постарше — будущее той партии отменяется: её строки после
// этого тика описывают то, чего уже не было.
async function begin(run, fresh, knobs) {
  const tick = fresh[0].tick;
  const base = fresh[0].rules;
  const known = await quietly(async (base) => {
    const t = base.transaction(["runs", "rows"], "readwrite");
    const rows = splitNap(
      await answer(t.objectStore("rows").getAll(span(run))),
    );
    const was = await answer(t.objectStore("runs").get(run));
    if (rename(rows, was?.names.rules ?? [], knobs))
      for (const row of rows) t.objectStore("rows").put(row);
    t.objectStore("rows").delete(span(run, tick));
    return {
      rows: rows.filter((r) => r.tick < tick),
      // С какими числами партия дошла до этого места.
      rules: rows.findLast((r) => r.tick <= tick)?.rules,
      started: was?.started,
    };
  });
  const head = {
    run,
    started: known?.started ?? new Date().toISOString(),
    names: { ...namesOf(meta), rules: knobs },
    base,
  };
  if (known?.rules) restore(known.rules, fresh, knobs);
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

// Числа в строках стоят по порядку ползунков, а набор их растёт: переставить прежние
// строки под нынешний. Чего тогда не писали, того в строке нет.
function rename(rows, old, now) {
  if (String(old) === String(now)) return false;
  const from = now.map((id) => old.indexOf(id));
  for (const row of rows)
    if (row.rules) row.rules = from.map((i) => row.rules[i]);
  return true;
}

// Ядро подняло партию с числами рулсета: правки в сохранение не входят (§12.705).
function restore(known, fresh, knobs) {
  const base = fresh[0].rules;
  const rules = knobs.map((_, i) => known[i] ?? base[i]);
  const moved = knobs.map((_, i) => i).filter((i) => rules[i] !== base[i]);
  if (!moved.length) return;
  sendAction({
    type: "tune",
    names: moved.map((i) => knobs[i]),
    values: moved.map((i) => rules[i]),
  });
  // Ответ придёт через миг, а на графике перерыва в правках не было.
  for (const row of fresh) row.rules = rules;
}

// Прежде дремота шла в «отдыхают» (§12.710); сколько её там, помнят занятия строки.
function splitNap(rows) {
  for (const { cats, jobs } of rows) {
    if (cats.nap != null) continue;
    cats.nap = jobs.find(([w]) => w === "nap")?.[1] ?? 0;
    cats.rest -= cats.nap;
  }
  return rows;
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
    const rows = splitNap(
      await answer(t.objectStore("rows").getAll(span(run))),
    );
    return head && { ...head, rows };
  });
}

// --- счёт ------------------------------------------------------------------

/// Потрачено за партию: деньги входят только продажей, выходят только покупкой.
export const spentOf = (row) => row.earned - row.money;

/// Что случилось между строками: правки чисел, темы, цели, заказы. `[{ tick, kind, name }]`.
export function eventsOf({ rows, names }) {
  const events = [];
  const fresh = (now, was) => now.filter((x) => !was.includes(x));
  for (let i = 1; i < rows.length; i++) {
    const [was, { tick, ...now }] = [rows[i - 1], rows[i]];
    now.rules?.forEach((n, k) => {
      const old = was.rules?.[k] ?? n;
      if (n !== old)
        events.push({
          tick,
          kind: "tune",
          name: `${knobName(names.rules[k])}: ${old} → ${n}`,
        });
    });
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

/// Запись `b` с номерами палитр как у `a`: рулсет у партий бывает разный, а на одном
/// графике предмет должен быть один и тот же. Чего у `a` нет, встаёт в конец.
export function alignRun(b, a) {
  const same = (key) => String(a.names[key]) === String(b.names[key]);
  if (same("items") && same("factions")) return b;
  const join = (key) => [
    ...a.names[key],
    ...b.names[key].filter((x) => !a.names[key].includes(x)),
  ];
  const [items, factions] = [join("items"), join("factions")];
  const stock = items.map((x) => b.names.items.indexOf(x));
  const sides = factions.map((x) => b.names.factions.indexOf(x));
  return {
    ...b,
    names: { ...b.names, items, factions },
    rows: b.rows.map((r) => ({
      ...r,
      stock: stock.map((i) => r.stock[i] ?? [0, 0, 0]),
      standing: sides.map((i) => r.standing[i] ?? 0),
    })),
  };
}

/// Числа, с которыми партии пришли к концу записи, где они разные: `[{ name, a, b }]`.
/// `null` — одна из записей чисел не помнит: она старше ползунков.
export function rulesApart(a, b) {
  const last = (d) => {
    const rules = d.rows.at(-1).rules;
    return rules && new Map(d.names.rules.map((id, i) => [id, rules[i]]));
  };
  const [x, y] = [last(a), last(b)];
  if (!x || !y) return null;
  return [...x]
    .filter(([id, n]) => n != null && y.get(id) != null && y.get(id) !== n)
    .map(([id, n]) => ({ name: knobName(id), a: n, b: y.get(id) }));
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
    ["дремлют", (r) => r.cats.nap],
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
    ...(names.rules ?? []).map((id, i) => [id, (r) => r.rules?.[i] ?? ""]),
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
