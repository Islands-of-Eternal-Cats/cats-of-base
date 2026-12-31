// Кто работает на заказе: два ряда портретов в карточке.

import {
  nearBase,
} from "./places.js";
import { lastSnap, meta, raids } from "../state.js";
import { fieldPlan, raidGate } from "./cards.js";
import { fieldOfNode, packedOrder } from "./raids.js";
import { crewRows } from "../ui/card.js";
import { facePip, pipLack } from "../ui/portrait.js";
import { esc } from "../ui/text.js";
import {
  cardNode,
  crewDrag,
  raidWinEl,
  setWorkDrag,
  workDrag,
} from "./state.js";
import { worker } from "../command.js";
import { onPanelClick } from "../ui/dom.js";
import { renderRaidWindow } from "./window.js";
import { hideLiveTip } from "../ui/livetip.js";
import { DRAG_START } from "./drag.js";

// Состав заказа двумя рядами портретов (§12.464, §12.522): «работают» и «ждут
// рядом». Отряд идёт на заказ любого размера, а предел меряет работников;
// прочие стоят рядом и платят простоем. Кто работает, говорит ядро
// (`Forecast::workers`, у группы дома и у отряда снаружи): без выбора
// игрока оно ставит тех, с кем прогноз лучше.
//
// Клик по портрету переводит кота в другой ряд, перетаскивание делает то же
// (`workDrag`). Мест нет — кот встаёт вместо слабейшего, и подсказка называет,
// вместо кого. Имена — в подсказке: в 18 px ряд работает счётчиком.
//
// Пустые места: до минимума — сплошной контур (меньшим составом доля и срок
// хуже), от минимума до предела — пунктир. У разведки (`stealth`) пунктира нет.
// Пока отряд ведёт чужой заказ, портретов нет (§12.182) — остаётся вилка.
function workCrew(i, node, g) {
  const fm = fieldOfNode(node);
  const plan = fm ? fieldPlan(fm, i) : null;
  const cast = plan?.cast ?? null;
  const crew = cast ? (fm.squad ?? []) : g.busy ? [] : (node.ready ?? []);
  // Работа уже идёт — состав работников заморожен до её конца.
  const live = !!cast && fm.def === i && fm.field.goal === "work";
  const works = live
    ? (fm.workers ?? [])
    : ((cast ?? node.orders?.[i]?.cast)?.workers ?? []);
  const def = (meta.missions ?? [])[i] ?? {};
  const room = nearBase(def) ? (raids[i]?.room ?? 0) : g.most;
  return {
    crew,
    works: crew.filter((id) => works.includes(id)),
    waits: crew.filter((id) => !works.includes(id)),
    limit: Math.min(g.most, room || g.most),
    frozen: live,
  };
}

// Кто станет работать, если перевести кота `id` в другой ряд. `null` — нельзя:
// последнего работника снять некем. `swap` — кого он сменит, если мест нет.
function workMove(c, id, onto) {
  if (c.frozen) return null;
  if (c.works.includes(id))
    return onto && c.waits.includes(onto)
      ? { units: [...c.works.filter((u) => u !== id), onto], swap: onto }
      : c.works.length > 1
        ? { units: c.works.filter((u) => u !== id) }
        : null;
  if (!c.waits.includes(id)) return null;
  if (c.works.length < c.limit) return { units: [...c.works, id] };
  const force = (u) =>
    (lastSnap?.entities ?? []).find((e) => e.id === u)?.raid.force ?? 0;
  const swap = c.works.includes(onto)
    ? onto
    : [...c.works].sort((a, b) => force(a) - force(b))[0];
  return { units: [...c.works.filter((u) => u !== swap), id], swap };
}

export function crewHtml(def, i, node, g, out) {
  const { need, most } = g;
  const c = workCrew(i, node, g);
  if (!c.crew.length) return "";
  const haul = packedOrder(def);
  // Место с запасом: второй ряд сменяет первый (§12.667).
  const shifts = def?.reserve > 0;
  const late = new Set(out ? [] : (node.unfit ?? []));
  const fm = fieldOfNode(node);
  const plan = fm ? fieldPlan(fm, i) : null;
  // Кто не потянет: снаружи — отряд, дома — свежий срез прогноза узла.
  const { short, weak } = plan ?? node.orders?.[i] ?? {};
  const pip = (id) => {
    const on = c.works.includes(id);
    const move = workMove(c, id);
    const lack = pipLack(id, short, weak, !plan);
    const tip = [
      lack.tip,
      late.has(id) ? "сбор его ждёт" : "",
      c.frozen
        ? on
          ? "работает"
          : shifts
            ? "сменяет и помогает нести"
            : haul
              ? "поможет нести"
              : "ждёт рядом"
        : on
          ? move
            ? `клик — пусть ${shifts ? "выйдет на смену" : haul ? "только несёт" : "ждёт рядом"}`
            : c.crew.length > 1
              ? "кто-то должен работать: поставьте другого"
              : ""
          : move?.swap
            ? `клик — работать вместо: ${move.swap}`
            : "клик — работать",
    ];
    const act = c.frozen || c.crew.length < 2 ? "" : " act";
    return facePip(
      id,
      tip,
      `${act}${late.has(id) ? " off" : ""}${on ? "" : " wait"}${lack.cls}`,
      lack.mark,
      ` data-id="${esc(id)}" data-def="${i}" data-x="${node.x}" data-y="${node.y}" data-key="pip${i}@${esc(id)}"`,
    );
  };
  return crewRows({
    works: c.works,
    waits: c.waits,
    most,
    pip,
    few:
      c.works.length < need
        ? `Заказ рассчитан на ${need} — меньшим составом доля и срок хуже`
        : "",
    zone: (side) => ` data-work="${side}" data-def="${i}"`,
    open: workDrag?.on && workDrag.def === i,
    haul,
    shifts,
  });
}

// Перевести кота в другой ряд (§12.522): клик и бросок — одно решение. Своего
// списка вид не держит: выбор живёт в ядре и едет обратно со снимком.
function workToggle(i, x, y, id, onto) {
  const node = cardNode;
  if (!node || node.x !== x || node.y !== y) return;
  const c = workCrew(i, node, raidGate(i, node));
  const move = workMove(c, id, onto);
  if (move)
    worker.postMessage({
      type: "setWorkers",
      mission: i,
      units: move.units,
      crew: c.crew,
    });
}

function workZone(d, px, py) {
  const at = document.elementFromPoint(px, py);
  const zone = at?.closest("[data-work]");
  if (!zone || Number(zone.dataset.def) !== d.def || zone.dataset.work === d.from)
    return null;
  return { zone, onto: at.closest(".pip.cat")?.dataset.id };
}

function workDragEnd(hit) {
  const d = workDrag;
  setWorkDrag(null);
  if (!d?.on) return;
  d.ghost.remove();
  document.body.classList.remove("crew-dragging");
  for (const o of raidWinEl.querySelectorAll(".pips.drop-ok"))
    o.classList.remove("drop-ok");
  // Клик, которым кончился жест, — не клик.
  const eat = (ev) => ev.stopPropagation();
  window.addEventListener("mouseup", eat, true);
  setTimeout(() => window.removeEventListener("mouseup", eat, true), 0);
  if (hit) workToggle(d.def, d.x, d.y, d.id, hit.onto);
  renderRaidWindow();
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initWorkers() {
  // Что взять первым (§12.662): выбор живёт в ядре, как и работники.
  onPanelClick(raidWinEl, ".loot-first", (b) =>
    worker.postMessage({
      type: "setLootFirst",
      mission: Number(b.dataset.def),
      item: b.classList.contains("on") ? -1 : Number(b.dataset.item),
    }),
  );
  onPanelClick(raidWinEl, ".pip.act", (b) => {
    const { def, x, y, id } = b.dataset;
    workToggle(Number(def), Number(x), Number(y), id);
  });
  raidWinEl.addEventListener("pointerdown", (e) => {
    const p = e.target.closest(".pip.act");
    if (e.button !== 0 || !p || crewDrag) return;
    const { def, x, y, id } = p.dataset;
    setWorkDrag({
      ...{ def: Number(def), x: Number(x), y: Number(y), id },
      ...{ x0: e.clientX, y0: e.clientY, on: false, ghost: null },
      from: p.closest("[data-work]")?.dataset.work,
      copy: p.cloneNode(true),
    });
  });
  // Портрет — картинка, и браузер начал бы тащить её сам, оборвав наш жест.
  raidWinEl.addEventListener("dragstart", (e) => {
    if (e.target.closest(".pip")) e.preventDefault();
  });
  window.addEventListener("pointermove", (e) => {
    const d = workDrag;
    if (!d) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return;
      d.on = true;
      d.copy.removeAttribute("data-tip");
      d.ghost = document.createElement("div");
      d.ghost.className = "crew-ghost";
      d.ghost.appendChild(d.copy);
      document.body.appendChild(d.ghost);
      document.body.classList.add("crew-dragging");
      hideLiveTip();
      renderRaidWindow();
    }
    d.ghost.style.left = `${e.clientX - 9}px`;
    d.ghost.style.top = `${e.clientY - 9}px`;
    const hit = workZone(d, e.clientX, e.clientY);
    for (const o of raidWinEl.querySelectorAll(".pips.drop-ok"))
      if (o !== hit?.zone) o.classList.remove("drop-ok");
    hit?.zone.classList.add("drop-ok");
  });
  window.addEventListener("pointerup", (e) => {
    if (workDrag) workDragEnd(workZone(workDrag, e.clientX, e.clientY));
  });
  window.addEventListener("pointercancel", () => workDragEnd(null));
}
