// Слот радиста группы и его список (спрятан, §12.483).

import { statGlyph } from "../ui/glyph.js";
import { esc } from "../ui/text.js";
import { setSlotPick, slotPick } from "../windows/slots.js";
import { HIDE_SQUAD_RADIO } from "./state.js";
import { EDIT_HINT } from "./roster.js";
import { crewEditing } from "./pick.js";
import { lastSnap, wounded } from "../state.js";
import { nodeAt } from "../labels.js";
import { setHtml } from "../ui/dom.js";
import { relayLevel, roadCut, roadCutWord } from "./raids.js";

// Слот радиста (§12.357). Радист у отряда один, и вопрос «кто радист» — про
// отряд, а не про кота: поэтому вместо кнопки рации у каждого кота — одно
// место под составом, по клику список кандидатов (идиома слота снаряжения,
// §12.293). Адрес слота — стол отряда: `data-id="@x,y"`.
export function radioSlotButton(x, y, op) {
  const open =
    slotPick?.host === "raid" &&
    slotPick.slot === "radio" &&
    slotPick.id === `@${x},${y}`;
  const edit = crewEditing(x, y) && !HIDE_SQUAD_RADIO;
  const tip = op?.post_lent
    ? `Дежурный радист: ${op.id} — ведёт отряд на этой вылазке и вернётся в пул (§12.468). ${edit ? "Клик — назначить своего" : EDIT_HINT}`
    : op
      ? `Радист: ${op.id}. ${edit ? "Клик — сменить или снять" : EDIT_HINT}`
      : `Радист не назначен: отряд уйдёт без связи. ${edit ? "Клик — выбрать" : EDIT_HINT}`;
  return (
    `<button class="tool crew-slot crew-radio ${op ? "worn" : "empty"}${open ? " open" : ""}${edit ? "" : " lock"}"` +
    ` data-id="@${x},${y}" data-slot="radio" data-tip="${esc(tip)}">${statGlyph("relay")}</button>`
  );
}

// Пустое место радиста — строка во всю ширину: слот и подпись. «Отряд уйдёт
// без связи» не пишем — пустой слот говорит это сам.
export function radioSlotHtml(n) {
  const open =
    slotPick?.host === "raid" &&
    slotPick.slot === "radio" &&
    slotPick.id === `@${n.x},${n.y}`;
  const edit = crewEditing(n.x, n.y);
  // Своего радиста нет — связь даст дежурный, если будет свободен на сборе
  // (§12.468). Кого позовут, считает ядро (`operator`, `operator_lent`).
  const duty = n.operator_lent && n.operator ? n.operator : "";
  const tip = duty
    ? `Своего радиста нет: на сбор позовут дежурного ${duty}, если он будет свободен. Отряд его не ждёт. ${edit ? "Клик — назначить своего" : EDIT_HINT}`
    : `Радист сидит за рацией на базе и сокращает отряду дорогу. Своего нет — позовут дежурного, если он есть. ${edit ? "Клик — выбрать" : EDIT_HINT}`;
  const text = duty ? `Радист · дежурный ${esc(duty)}` : "Радист · не назначен";
  return (
    `<button class="tool crew-slot crew-radio wide empty${open ? " open" : ""}${edit ? "" : " lock"}"` +
    ` data-id="@${n.x},${n.y}" data-slot="radio"` +
    ` data-tip="${esc(tip)}">` +
    `${statGlyph("relay")}<span class="radio-text">${text}</span></button>`
  );
}

// Список кандидатов в радисты. Кто умеет «Связь» и сколько срежет дороги —
// из ядра (`may_relay`, `relay_boost`); группы — по цене решения: свободного
// берут даром, своего бойца — ценой его силы в поле (роли взаимоисключающие,
// §12.278), чужого — отняв у соседнего отряда.
export function syncRadioPop(at, pop) {
  const [x, y] = slotPick.id.slice(1).split(",").map(Number);
  const node = nodeAt(x, y);
  const anchor = at.root.querySelector(
    `.crew-slot[data-id="${CSS.escape(slotPick.id)}"][data-slot="radio"]`,
  );
  if (!node || !anchor) {
    setSlotPick(null);
    pop.hidden = true;
    return;
  }
  const cats = (lastSnap?.entities ?? []).filter((e) => !e.away);
  // Свой радист — привязанный; одолженный дежурный (§12.468) своим не считается.
  const cur = cats.find(
    (e) => e.post_x === x && e.post_y === y && !e.post_lent,
  );
  const busyAt = (cx, cy) => !!nodeAt(cx, cy)?.busy;
  const nameAt = (cx, cy) => nodeAt(cx, cy)?.name ?? "";
  const band = (e) =>
    !e.may_relay
      ? 3
      : e.crew_x === x && e.crew_y === y
        ? 1
        : e.crew_x !== -1 || e.post_x !== -1
          ? 2
          : 0;
  const heads = [
    "Свободные",
    "Из этой группы",
    "Из других групп",
    "Не умеют «Связь»",
  ];
  const list = cats
    .filter((e) => e !== cur)
    .sort(
      (a, b) =>
        band(a) - band(b) ||
        (b.relay_boost ?? 0) - (a.relay_boost ?? 0) ||
        (a.id < b.id ? -1 : 1),
    );
  const rows = [];
  if (cur) {
    rows.push(
      `<button class="tool slot-pick radio-pick" data-id="${esc(cur.id)}" data-x="${x}" data-y="${y}" data-off="1"` +
        ' data-tip="Снять с рации — останется в группе бойцом">' +
        `<span class="slot-name">Снять</span><span class="slot-meta">${esc(cur.id)}</span></button>`,
    );
  }
  let last = -1;
  for (const e of list) {
    const b = band(e);
    if (b !== last) {
      rows.push(`<div class="slot-group">${heads[b]}</div>`);
      last = b;
    }
    const lvl = relayLevel(e);
    // Боец этого или чужого отряда, уже ушедшего собираться, — в заявке
    // (`Squad`), и `post_relay` его не примет: состав ушедшего не переигрывают.
    const why = !e.may_relay
      ? `Не умеет «${lvl.name}» — радистом не сядет`
      : wounded.has(e.id)
        ? "Ранен"
        : node.busy && b !== 0
          ? `«${node.name}» в деле — радиста берут только из свободных`
          : e.crew_x !== -1 && busyAt(e.crew_x, e.crew_y)
            ? `«${nameAt(e.crew_x, e.crew_y)}» в деле — состав не переигрывают`
            : "";
    const meta = [];
    // Глифами, как в шапке отряда (§12.357): рация с «−N %» — тот же срез
    // дороги, что `squadStats` пишет у отряда; меч с числом — сила бойца,
    // которую отряд потеряет. Словами — в подсказке строки.
    if (e.may_relay)
      meta.push(
        `<span class="stat stat-ic on">${statGlyph("relay")}−${roadCut(e.relay_boost ?? 0)} %</span>`,
      );
    if (b === 1)
      meta.push(
        `<span class="stat stat-ic">${statGlyph("force")}${e.raid_force ?? 0}</span>`,
      );
    if (b === 2)
      meta.push(
        e.crew_x !== -1
          ? `из «${esc(nameAt(e.crew_x, e.crew_y))}»`
          : e.post_lent
            ? `дежурный у «${esc(nameAt(e.post_x, e.post_y))}»`
            : `радист «${esc(nameAt(e.post_x, e.post_y))}»`,
      );
    const facts = e.may_relay
      ? `${lvl.name} ${lvl.lvl}: дорога отряда ${roadCutWord(e.relay_boost ?? 0)}` +
        (b === 1 ? `. Сейчас боец, сила ${e.raid_force ?? 0}` : "") +
        ". "
      : "";
    const tip =
      why ||
      facts +
        (b === 1
          ? "Станет радистом: в поле не пойдёт, сила отряда пересчитается без него"
          : b === 2
            ? "Станет радистом этой группы: в прежней его больше не будет"
            : cur
              ? `Станет радистом вместо ${cur.id} — тот останется в группе бойцом`
              : "Станет радистом: сядет за рацию, когда отряд выйдет");
    rows.push(
      `<button class="tool slot-pick radio-pick${why ? " off" : ""}" data-id="${esc(e.id)}" data-x="${x}" data-y="${y}"` +
        ` data-tip="${esc(tip)}">` +
        `<span class="slot-name">${esc(e.id)}</span>` +
        `<span class="slot-meta radio-meta">${meta.join("")}</span></button>`,
    );
  }
  if (!list.length && !cur)
    rows.push(
      '<div class="slot-row empty">На базе нет котов, кого посадить за рацию</div>',
    );
  setHtml(
    pop,
    `<div class="slot-head">${esc(node.name)} · радист</div>` + rows.join(""),
  );
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const left = `${Math.round(Math.min(r.right + 6, innerWidth - pop.offsetWidth - 8))}px`;
  const top = `${Math.round(Math.max(8, Math.min(r.top, innerHeight - pop.offsetHeight - 8)))}px`;
  if (pop.style.left !== left) pop.style.left = left;
  if (pop.style.top !== top) pop.style.top = top;
}
