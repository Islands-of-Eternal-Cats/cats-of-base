// Части строки кота в списке штаба.

import { esc } from "./text.js";
import { statGlyph } from "./glyph.js";

// Галочка в конце строки кота (§12.556): идёт или нет. `still` — выбирать
// нечего (на вылазке, ранен, на автоповторе): место держится, галочки нет.
export function crewBox(id, key, on, still, at = "", cls = "") {
  if (still) return '<span class="crew-box none"></span>';
  return (
    `<button class="crew-pick crew-box${cls}${on ? " on" : ""}" data-id="${esc(id)}"` +
    ` data-key="${esc(key)}"${at} aria-pressed="${!!on}" aria-label="${esc(id)}">${on ? "✓" : ""}</button>`
  );
}

// Рация или колба с уровнем (§12.556). `own` — это его специальность: знак виден
// всегда и ярко, второе умение специалиста — тускло (`spec`), у прочих оба видны,
// только когда спросили, кто ещё умеет.
export function skillChip(id, lvl, own, spec, tip) {
  return (
    `<span class="stat stat-ic ab ab-${id}${own ? " own" : ""}${spec ? " show" : ""}" data-ab="${id}"` +
    ` data-tip="${esc(tip)}">${statGlyph(id)}${lvl}</span>`
  );
}

export function crewField(icons, notes) {
  const row = icons.length
    ? `<span class="stat-row">${icons.join("")}</span>`
    : "";
  return `<i class="crew-field">${[row, ...notes].filter(Boolean).join(" · ")}</i>`;
}
