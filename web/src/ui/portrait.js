// Портрет кота и метка «не потянет» на нём.

import { meterLabel } from "../labels.js";
import { esc } from "./text.js";
import { statGlyph } from "./glyph.js";
import { lastSnap } from "../state.js";

/// Адрес портрета — и списку, и карте штаба (там он `<image>` внутри SVG).
export const portraitUrl = (sprite) =>
  sprite
    ? `${import.meta.env.BASE_URL}portraits/${encodeURIComponent(sprite)}.png`
    : "";

/// Портрет кота (§12.109). Ключ — `sprite` из рулсета, тот же, которым красится
/// силуэт на карте: коты в списках звались `excellent / sp2 / sp3`, и отряд
/// набирался из трёх строк текста.
///
/// Сюда ушёл концепт-арт из `mockup/`, и это единственное место, где он
/// работает: на тайле в 40 px фотореализм превращается в пятно, а в панели для
/// него есть и место, и повод — решение о коте принимают, глядя на его строку.
///
/// `<img>` с постоянным `src`, а не инлайн: штаб перерисовывается **целиком
/// каждым кадром** (§12.71), и всё остальное браузер взял бы из сети шестьдесят
/// раз в секунду. По тому же адресу файла он отдаёт кэш.
export function portraitHtml(sprite, cls = "", tip = "") {
  if (!sprite) return "";
  return (
    `<img class="portrait ${cls}"${tip ? ` data-tip="${esc(tip)}"` : ""} src="${portraitUrl(sprite)}" ` +
    // Нет файла под этот `sprite` — прячем сам узел: рулсет заводит котов без
    // спроса у вида, и битая картинка в списке хуже, чем её отсутствие.
    `alt="" aria-hidden="true" onerror="this.hidden=true">`
  );
}

// Метка «не потянет» на портрете (§12.555): красное кольцо со значком причины —
// из-за него не уйти, серый значок без кольца — уйти не мешает, но работать его
// не поставить. Кто это, считает ядро (`short` · `weak`), здесь только вид.
export function pipLack(id, shorts, weak = [], slept = false) {
  const bad = shorts?.find((s) => s.unit === id);
  const s = bad ?? weak?.find((o) => o.unit === id);
  if (!s) return { cls: "", tip: "", mark: "" };
  const text = shortWhy(s, slept);
  return {
    cls: bad ? " lack" : "",
    tip: bad ? `не потянет: ${text}` : `работу не потянет: ${text}`,
    mark: `<span class="pip-lack${bad ? "" : " soft"}">${statGlyph(s.why)}</span>`,
  };
}

// Портрет с именем под ним — в карточках заказа, вылазки и гекса (§12.556).
export function facePip(id, tips, cls = "", mark = "", attrs = "") {
  const e = (lastSnap?.entities ?? []).find((u) => u.id === id);
  const tip = [
    id,
    e?.raid_force != null ? `сила ${e.raid_force}` : "",
    ...tips,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    `<span class="pip cat${cls}"${attrs} data-tip="${esc(tip)}">` +
    `<span class="pip-ring">${portraitHtml(e?.sprite, "pip-face")}${mark}</span>` +
    `<span class="pip-name">${esc(id)}</span></span>`
  );
}

// Строка «не потянет» в карточке заказа полевого отряда (§12.498): кот и его
// недостача из ядра (`FieldOrder::short`, тот же `field_gap`, что у ворот).
const FIELD_SHORT = {
  tired: (p) => `не хватит бодрости на ${p} %`,
  hungry: (p) => `не хватит сытости на ${p} %`,
  hurt: () => "ранен",
  meter: (p, c) => `«${meterLabel(c.meter)}» — не хватит ${p} %`,
};

export function shortWhy(c, slept = false) {
  const text = (FIELD_SHORT[c.why] ?? (() => c.why))(c.pct, c);
  return slept && c.why === "tired" ? `${text}, даже выспавшись` : text;
}

// Кто именно — видно и на портретах (`pipLack`), строка держит причину и долю.
export function fieldShortText(list, slept = false) {
  return (list ?? []).map((c) => `${c.unit}: ${shortWhy(c, slept)}`).join(" · ");
}
