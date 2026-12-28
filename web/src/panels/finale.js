// Поздравление с целью и финал — один модальный узел `#finale`.

import { play } from "../sound.js";
import { dayOf, days } from "../labels.js";
import { esc } from "../ui/text.js";
import { goalDef, goalPartLabel } from "./goals.js";

export const finaleEl = document.getElementById("finale");

/// Единственный модальный экран в игре — и он **не кончает партию**.
///
/// Закрыл и играешь дальше: §10 отказывает MVP в финальном акте Воланда, а тут
/// кончилось обучение, как у записки кончилось предзнание, а не мир (§12.46).
export function showFinale(goals, snap) {
  play("goal");
  const cats = snap.entities.length;
  const scrap = snap.stock?.[0];
  const stored = scrap ? scrap.stored + scrap.loose : 0;
  const day = dayOf(snap.tick);
  // Только обязательные: финал подводит итог тому, что партию держало.
  // Необязательная ачивка стоит рядом со скрытой и сюда не идёт — невзятая, она
  // напечаталась бы галочкой, которой не было (§12.158).
  const lines = goals
    .filter((g) => g.kind === "required")
    .map((g) => {
      const def = goalDef(g.def);
      const when = dayOf(g.at) ? `день ${dayOf(g.at)}` : "✓";
      return `<div class="cat-row"><span>${esc(def.label || def.id)}</span><b>${when}</b></div>`;
    })
    .join("");
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">База состоялась</div>` +
    `<div class="cat-sub">всё, что было задумано, база умеет</div>` +
    `<div class="finale-list">${lines}</div>` +
    `<div class="cat-sub">` +
    (day ? `день ${day} · ` : "") +
    `${cats} кот(ов) · ${stored} лома</div>` +
    `<div class="cat-sub">дальше целей нет — база живёт как хочет</div>` +
    `<button class="finale-close">Играть дальше</button></div>`;
  finaleEl.hidden = false;
  // Паузу ставит общий `syncModalPause`, как у любого модала.
}

// Поздравление с ачивкой (§12.159): что было сделано и **когда каждая часть**.
//
// Отдельный экран нужен ровно из-за дат: в панели у цели одна строка и одно
// число, а «лом — день 6, образцы — день 24, репутация — день 28» это рассказ о
// партии, которого больше нигде нет. Разметка та же, что у финала, и узел тот
// же: второго вида модального окна в игре нет (§12.101), а два разом — это
// окно поверх окна.
export function showAchievement(g) {
  const def = goalDef(g.def);
  const parts = def.parts ?? [];
  const lines = parts
    .map((part, i) => {
      const at = g.parts?.[i];
      const when = at !== undefined && dayOf(at) ? `день ${dayOf(at)}` : "✓";
      return `<div class="cat-row"><span>${esc(goalPartLabel(part))}</span><b>${when}</b></div>`;
    })
    .join("");
  const day = dayOf(g.at);
  // Запас до срока, а не «день N из M»: `before` это тик, и его день —
  // граница, а не длина, так что «из 31» при сроке «за 30 дней» читается
  // опечаткой. Запас же отвечает на то, чем игрок и мерил себя.
  // Срок — абсолютный тик из снимка (`g.before`): в рулсете он длительность
  // от конца пролога (§12.501), и день по `def.before` был бы не тем.
  const left = g.before ? dayOf(g.before) - day : 0;
  const spare = !g.before
    ? ""
    : left > 1
      ? ` · до срока оставалось ${days(left)}`
      : left === 1
        ? " · за день до срока"
        : " · в последний день";
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">${esc(def.label || def.id)}</div>` +
    `<div class="cat-sub">сделано всё разом, и вот когда сошлось</div>` +
    `<div class="finale-list">${lines}</div>` +
    `<div class="cat-sub">` +
    (day ? `день ${day}` : "") +
    spare +
    `</div>` +
    `<button class="finale-close">Играть дальше</button></div>`;
  finaleEl.hidden = false;
}
