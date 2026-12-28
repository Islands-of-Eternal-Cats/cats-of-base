// Значок «i» — дверь в справочник (§12.204).

import { articleTarget, hasArticle } from "../wiki.js";
import { esc } from "./text.js";

// Значок «i» рядом с вещью: «i» говорит «справка», а не «спроси».
// ⚠️ Ключ у кнопки обязателен (`data-key`): панели
// перерисовываются кадром, и пара `mousedown`/`mouseup` ловится по нему
// (§12.84). Пишется он с ключом статьи внутри — один и тот же значок стоит у
// десятка строк, и по одному `data-def` они поделили бы обработчик.
export function wikiMark(key, extra = "", text = "i") {
  key = articleTarget(key);
  if (!hasArticle(key)) return "";
  return (
    `<button class="tool wiki-mark${extra ? " " + extra : ""}" ` +
    `data-key="wiki${key}" data-go="${esc(key)}" ` +
    `data-tip="Что это такое">${text}</button>`
  );
}
