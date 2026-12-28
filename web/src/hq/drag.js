// Перетаскивание котов между группами.

import { wounded } from "../state.js";
import { nodeAt } from "../labels.js";
import { ROLE_LOCK, roleLabel, setSlotPick } from "../windows/slots.js";
import { relayLevel } from "./raids.js";
import { crewDrag, raidUi, raidWinEl, setCrewDrag } from "./state.js";
import { hideLiveTip } from "../ui/livetip.js";
import { portraitHtml } from "../ui/portrait.js";
import { esc } from "../ui/text.js";
import { renderRaidWindow } from "./window.js";
import { sendAction } from "../command.js";
import { focusOnJoin } from "./pick.js";

export const DRAG_START = 6;

// Куда можно бросить этого кота и почему нельзя — словом (§12.53).
// Зоны: `free` — «Без отряда», `new` — кнопка «+ Группа», `spec` и `spec:роль` —
// специалисты, `x,y` — состав отряда, `radio@x,y` — место его радиста
// (§12.393). `null` — бросок сюда ничего не меняет.
function crewDropWhy(drag, drop) {
  if (!drop) return null;
  if (drop === "new") return wounded.has(drag.id) ? "ранен" : "";
  if (drop === "free") return drag.from || drag.cat.role ? "" : null;
  if (drop.startsWith("spec")) {
    const role = drop.slice(5);
    if (!drag.from && drag.cat.role && (!role || role === drag.cat.role))
      return null;
    return ROLE_LOCK[drag.cat.role_lock ?? ""] ?? "";
  }
  const radio = drop.startsWith("radio@");
  const [x, y] = drop.replace("radio@", "").split(",").map(Number);
  const f = drag.from;
  if (f && f.x === x && f.y === y && f.radio === radio) return null;
  const n = nodeAt(x, y);
  if (!n || n.busy) return `«${n?.name ?? ""}» в деле`;
  if (wounded.has(drag.id)) return "ранен";
  // Допуск радиста считает ядро (`may_relay`, §12.291), вид его только читает.
  if (radio && !drag.cat.may_relay)
    return `не умеет «${relayLevel(drag.cat).name}»`;
  return "";
}

// Чем кончится бросок — словами под именем у призрака (§12.556).
function crewDropWord(drag, drop) {
  if (drop === "new") return "новая группа";
  if (drop === "free") return "без группы";
  if (drop.startsWith("spec")) {
    const role = drop.slice(5) || drag.cat.role;
    return role ? roleLabel(role).toLowerCase() : "выбрать роль";
  }
  const [x, y] = drop.replace("radio@", "").split(",").map(Number);
  return `в «${nodeAt(x, y)?.name ?? ""}»`;
}

export function crewDropAt(px, py) {
  const el = document.elementFromPoint(px, py)?.closest("[data-drop]");
  return el && el.dataset.drop && raidWinEl.contains(el) ? el : null;
}

function crewDragMark(el, why) {
  for (const o of raidWinEl.querySelectorAll(".drop-ok, .drop-bad"))
    if (o !== el) o.classList.remove("drop-ok", "drop-bad");
  if (!el) return;
  el.classList.toggle("drop-ok", why === "");
  el.classList.toggle("drop-bad", !!why);
}

export function crewDragStart(d) {
  d.on = true;
  const g = document.createElement("div");
  g.className = "crew-ghost";
  g.innerHTML = `${portraitHtml(d.cat.sprite)}<span>${esc(d.id)}<small></small></span>`;
  d.ghost = g;
  d.why = g.querySelector("small");
  document.body.appendChild(g);
  document.body.classList.add("crew-dragging");
  hideLiveTip();
  // «Без группы» на время жеста стоит и пустой (`crewGroups`).
  renderRaidWindow();
  crewDragScroll();
}

// Автопрокрутка у края колонки: из верха длинного списка в низ иначе не
// дотянуться. Кадром, пока жест жив, — курсор у края стоит, а не движется.
function crewDragScroll() {
  const d = crewDrag;
  if (!d?.on) return;
  const sc = raidUi?.crew?.closest(".raidwin-col");
  if (sc) {
    const r = sc.getBoundingClientRect();
    if (d.py < r.top + 36) sc.scrollTop -= 10;
    else if (d.py > r.bottom - 36) sc.scrollTop += 10;
  }
  crewDragMove(d.px, d.py);
  requestAnimationFrame(crewDragScroll);
}

export function crewDragMove(px, py) {
  const d = crewDrag;
  const el = crewDropAt(px, py);
  const why = crewDropWhy(d, el?.dataset.drop);
  crewDragMark(why == null ? null : el, why);
  const text = why == null ? "" : why || crewDropWord(d, el.dataset.drop);
  if (d.why.textContent !== text) d.why.textContent = text;
  const g = d.ghost;
  g.classList.toggle("ok", why === "");
  g.classList.toggle("no", !!why);
  g.style.left = `${Math.min(px + 14, innerWidth - g.offsetWidth - 8)}px`;
  g.style.top = `${Math.min(py + 12, innerHeight - g.offsetHeight - 8)}px`;
  for (const row of raidWinEl.querySelectorAll(".crew-row"))
    row.classList.toggle(
      "src",
      row.querySelector(".crew-pick")?.dataset.id === d.id,
    );
}

export function crewDragEnd(drop) {
  const d = crewDrag;
  setCrewDrag(null);
  if (!d?.on) return;
  d.ghost.remove();
  document.body.classList.remove("crew-dragging");
  for (const row of raidWinEl.querySelectorAll(".crew-row.src"))
    row.classList.remove("src");
  crewDragMark(null);
  // Клик, которым кончился жест, — не клик (осмотр, отметка): гасим его.
  const eat = (ev) => {
    ev.stopPropagation();
    window.removeEventListener("mouseup", eat, true);
  };
  window.addEventListener("mouseup", eat, true);
  setTimeout(() => window.removeEventListener("mouseup", eat, true), 0);
  if (drop) {
    const where = drop.dataset.drop;
    if (crewDropWhy(d, where) === "") {
      const leave = () =>
        d.from &&
        sendAction({ type: "dismiss", id: d.id, x: d.from.x, y: d.from.y });
      if (where === "new") {
        leave();
        sendAction({ type: "newSquad", units: [d.id] });
      } else if (where === "free") {
        leave();
        if (d.cat.role) sendAction({ type: "setRole", id: d.id, role: "" });
      } else if (where.startsWith("spec")) {
        const role = where.slice(5);
        if (role || d.cat.role) {
          leave();
          if (role && role !== d.cat.role)
            sendAction({ type: "setRole", id: d.id, role });
        } else setSlotPick({ host: "raid", id: d.id, slot: "role" });
      } else if (where.startsWith("radio@")) {
        // `post_relay` сам снимает кота из бойцов и сменяет прежнего радиста.
        const [x, y] = where.slice(6).split(",").map(Number);
        sendAction({ type: "postRelay", id: d.id, x, y });
        focusOnJoin(d.id, x, y);
      } else {
        const [x, y] = where.split(",").map(Number);
        sendAction({ type: "enlist", id: d.id, x, y });
        focusOnJoin(d.id, x, y);
      }
    }
  }
  renderRaidWindow();
}
