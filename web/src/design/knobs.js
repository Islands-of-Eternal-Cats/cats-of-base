// Ползунки чисел баланса (§12.705): стоят в окне «Метрики», над графиками.
//
// Где стоит число, говорит последний замер: своей копии вид не держит. Узлы живут всё
// время, пока окно открыто, и меняются на месте, иначе ползунок терялся бы под рукой.

import { sendAction } from "../command.js";
import { mkTool } from "../ui/dom.js";
import { liveTitle } from "../ui/livetip.js";
import { current } from "./record.js";
import { inWords, pagesOf } from "./knoblist.js";

let rows = [];
let note = null;
let resetAll = null;
let yaml = null;
// Страницы ползунков: `{ tab, grid, title, knobs }`. Открытую помним между окнами.
let pages = [];
let page = 0;
// Блок и набор чисел, под который он собран: у партии с аддоном мебель своя.
let box = null;
let built = "";

/// Блок ползунков. Строится на каждое открытие окна.
export function buildKnobs() {
  box = document.createElement("details");
  box.className = "dz-knobs";
  box.open = true;
  fill();
  syncKnobs();
  return box;
}

const idsNow = () => current?.names.rules ?? [];

function fill() {
  rows = [];
  built = String(idsNow());
  box.innerHTML = "<summary>Числа игры</summary>";
  const tabs = document.createElement("div");
  tabs.className = "dz-filters";
  pages = pagesOf(idsNow()).map(([title, groups], i) =>
    mkPage(title, groups, i),
  );
  tabs.append(...pages.map((p) => p.tab));
  const foot = document.createElement("div");
  foot.className = "dz-filters";
  resetAll = mkTool("Вернуть все", () =>
    send(rows.map((k) => [k.id, baseOf(k.id)])),
  );
  liveTitle(resetAll, "Поставить числа, как в рулсете");
  const copy = mkTool("Скопировать YAML", copyYaml);
  liveTitle(copy, "Тронутые разделы целиком, у мебели — её числа");
  note = document.createElement("span");
  note.className = "dz-note";
  note.setAttribute("role", "status");
  foot.append(resetAll, copy, note);
  yaml = document.createElement("pre");
  yaml.className = "dz-yaml";
  yaml.hidden = true;
  box.append(tabs, ...pages.map((p) => p.grid), foot, yaml);
  openPage(Math.min(page, pages.length - 1));
}

function mkPage(title, groups, i) {
  const from = rows.length;
  const grid = document.createElement("div");
  grid.className = "dz-knob-grid";
  for (const [name, knobs] of groups) {
    const group = document.createElement("section");
    const head = document.createElement("h3");
    head.textContent = name;
    group.append(head, ...knobs.map(mkKnob));
    grid.append(group);
  }
  return {
    title,
    grid,
    tab: mkTool(title, () => openPage(i)),
    knobs: rows.slice(from),
  };
}

function openPage(i) {
  page = i;
  pages.forEach(({ tab, grid }, n) => {
    grid.hidden = n !== i;
    tab.classList.toggle("active", n === i);
    tab.setAttribute("aria-pressed", String(n === i));
  });
}

function mkKnob({ id, name, tip, min, max, step = 1 }) {
  const el = document.createElement("div");
  el.className = "dz-knob";
  const label = document.createElement("span");
  label.textContent = name;
  liveTitle(label, `${tip}\n${id}`);
  const field = (type) => {
    const input = document.createElement("input");
    Object.assign(input, { type, min, max, step });
    input.setAttribute("aria-label", name);
    return input;
  };
  const range = field("range");
  const exact = field("number");
  // Точное число ползунком не ограничено: что годится, решает ядро.
  exact.removeAttribute("max");
  exact.step = 1;
  const back = document.createElement("button");
  back.className = "dz-back";
  back.addEventListener("click", () => send([[id, baseOf(id)]]));
  const knob = { id, el, range, exact, back, held: false };
  // Пока тянут, меняется только число рядом; в игру уходит то, на чём отпустили.
  range.addEventListener("input", () => {
    knob.held = true;
    exact.value = range.value;
  });
  range.addEventListener("change", () => {
    knob.held = false;
    send([[id, Number(range.value)]]);
  });
  // С фокусом в ползунке клавиши игры молчат: отпустили мышь — вернуть их игре.
  range.addEventListener("pointerup", () => range.blur());
  exact.addEventListener("focus", () => (knob.held = true));
  exact.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      exact.value = String(nowOf(id));
    }
    if (e.key === "Escape" || e.key === "Enter") exact.blur();
  });
  exact.addEventListener("blur", () => {
    knob.held = false;
    const n = Math.round(Number(exact.value));
    if (exact.value.trim() !== "" && Number.isFinite(n)) send([[id, n]]);
    else syncKnobs();
  });
  el.append(label, back, range, exact);
  rows.push(knob);
  return el;
}

const at = (id) => current.names.rules.indexOf(id);
const nowOf = (id) => current.rows.at(-1).rules[at(id)];
const baseOf = (id) => current.base[at(id)];

function send(edits) {
  const fresh = edits.filter(([id, n]) => n !== nowOf(id));
  note.textContent = "";
  yaml.hidden = true;
  if (fresh.length)
    sendAction({
      type: "tune",
      names: fresh.map(([id]) => id),
      values: fresh.map(([, n]) => n),
    });
  else syncKnobs();
}

/// Ядро правку не взяло: сказать почему и вернуть ползунок на место.
export function tuneFailed(message) {
  if (!note) return;
  note.textContent = `Не годится: ${inWords(message)}`;
  syncKnobs();
}

/// Расставить ползунки по последнему замеру идущей партии.
export function syncKnobs() {
  if (!current) return;
  if (String(idsNow()) !== built) fill();
  let changed = false;
  for (const k of rows) {
    const [now, base] = [nowOf(k.id), baseOf(k.id)];
    const moved = now !== base;
    changed ||= moved;
    k.el.classList.toggle("moved", moved);
    const text = `было ${base.toLocaleString("ru")}`;
    if (k.back.textContent !== text) k.back.textContent = text;
    liveTitle(k.back, moved ? "Вернуть, как в рулсете" : "");
    if (k.held) continue;
    if (k.range.value !== String(now)) k.range.value = String(now);
    if (k.exact.value !== String(now)) k.exact.value = String(now);
  }
  resetAll?.classList.toggle("off", !changed);
  // Правка на закрытой странице не должна забыться.
  for (const { tab, title, knobs } of pages) {
    const n = knobs.filter((k) => k.el.classList.contains("moved")).length;
    const text = n ? `${title} · правок: ${n}` : title;
    if (tab.textContent !== text) tab.textContent = text;
  }
}

/// Разделы с правками — целиком, ими заменяют прежние. Запись мебели длинная, и в ней
/// правят только названные числа: эта часть — памятка, а не замена.
function yamlOf(moved) {
  const sections = [...new Set(moved.map((id) => id.split(".")[0]))];
  return sections
    .map((section) => {
      if (section === "tiles") {
        const beds = new Map();
        for (const id of moved) {
          const [head, tile, key] = id.split(".");
          if (head !== "tiles") continue;
          beds.set(tile, [...(beds.get(tile) ?? []), `${key}: ${nowOf(id)}`]);
        }
        return [
          "# tiles: поправить в этих записях",
          ...[...beds].map(([tile, keys]) => `#   ${tile}: ${keys.join(", ")}`),
        ].join("\n");
      }
      const keys = idsNow().filter((id) => id.startsWith(`${section}.`));
      return [
        `${section}:`,
        ...keys.map((id) => `  ${id.split(".")[1]}: ${nowOf(id)}`),
      ].join("\n");
    })
    .join("\n\n");
}

async function copyYaml() {
  if (!current) return;
  const moved = rows.map((k) => k.id).filter((id) => nowOf(id) !== baseOf(id));
  if (!moved.length) {
    note.textContent = "Копировать нечего: числа как в рулсете";
    return;
  }
  const text = yamlOf(moved);
  try {
    await navigator.clipboard.writeText(`${text}\n`);
    note.textContent = "Скопировано: перенеси в core.yaml";
  } catch {
    // Буфер закрыт настройками браузера — отдать текстом, его выделят руками.
    note.textContent = "Браузер не дал скопировать, вот текст:";
    yaml.textContent = text;
    yaml.hidden = false;
  }
}
