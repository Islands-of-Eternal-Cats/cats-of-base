// Записка (спрятана, `HIDE_NOTE`).

import { meta } from "../state.js";
import { dayOf, days } from "../labels.js";
import { esc } from "../ui/text.js";
import { techLabel } from "../labels.js";

const noteEl = document.getElementById("note");

// Записка (§4.6, §12.28). Что известно о будущем — решает ядро: пока детали не
// проступили, их в снапшоте просто нет, и показывать тут нечего. Прошедшее не
// стирается — записка заодно и журнал: видно, чем кончился каждый срок.
//
// ⚠️ **Временно спрятана** (`HIDE_NOTE`), как рация в `HIDDEN_TILES`: события по
// расписанию идут в ядре как шли, прячется только их подача — как изложить
// записку в лоре, ещё не решено. Вернуть — `HIDE_NOTE = false`.
const HIDE_NOTE = true;

export function renderNotePanel(list, tick = 0) {
  const notes = list ?? [];
  if (HIDE_NOTE || !notes.length || !meta) {
    noteEl.hidden = true;
    return;
  }
  const today = dayOf(tick);
  const rows = notes.map((n) => {
    // Срок в днях, а не в тиках: «через 5780» не переводится в решение, а
    // «послезавтра» переводится. Считаем по номеру суток, а не делением
    // остатка, — иначе событие в конце дня показывалось бы «сегодня» до
    // самого утра.
    const until = dayOf(n.at) - today;
    // ⚠️ **Безусловное событие «успели» не говорит** (§12.198). `succeeded` — это
    // «база была готова», и у события без `requires` оно истинно всегда: до
    // §12.198 таких событий не было вовсе, а «Разлив у старых шахт» именно
    // такой — он ничего не требует и ничего не даёт, он **сеет очаг**. Зелёное
    // «успели» над строкой «в шахтах осядет биозаражение» читается как успех
    // ровно там, где случилась беда. Прошедшее безусловное событие просто
    // случилось, и это всё, что о нём можно сказать честно.
    //
    // Различать их можно только у прошедшего: до раскрытия `requires` пуст у
    // всех (§4.6, туман предзнания), а к своему тику событие раскрыто всегда.
    const unconditional = !(n.requires ?? []).length;
    const when = n.done
      ? unconditional
        ? '<span class="cat-sub">случилось</span>'
        : n.succeeded
          ? '<span class="good">успели</span>'
          : '<span class="warn">не успели</span>'
      : !today
        ? `через ${n.left}`
        : until <= 0
          ? "сегодня"
          : until === 1
            ? "завтра"
            : `через ${days(until)}`;
    const stamp = today ? `день ${dayOf(n.at)} — ` : "";
    const parts = [
      `<div class="cat-row"><span>${esc(n.label)}</span><b>${when}</b></div>`,
      `<div class="cat-sub">${stamp}${esc(n.detail || n.hint)}</div>`,
    ];
    // Требование показываем, только пока событие впереди: после срока важно уже
    // не «чего не хватало», а чем всё кончилось.
    if (!n.done && n.revealed && n.requires.length) {
      const needs = n.requires.map(techLabel).join(" · ");
      parts.push(
        n.ready
          ? `<div class="cat-sub good">готовы: ${esc(needs)}</div>`
          : `<div class="cat-sub warn">нужно: ${esc(needs)}</div>`,
      );
    }
    return `<div class="row${n.done ? " past" : ""}">${parts.join("")}</div>`;
  });

  // Записка кончилась — но кончился не мир, а предзнание (§4.6, §12.46).
  // Итог договаривает сама записка, потому что она же и журнал; модального
  // экрана нет намеренно: песочница не прерывается (§10), играть можно дальше.
  if (notes.every((n) => n.done)) {
    const kept = notes.filter((n) => n.succeeded).length;
    const last = Math.max(...notes.map((n) => n.at));
    rows.push(
      `<div class="row past">` +
        `<div class="cat-row"><span>Записка кончилась</span>` +
        `<b>${kept} из ${notes.length}</b></div>` +
        `<div class="cat-sub">` +
        (today ? `день ${dayOf(last)} — ` : "") +
        `дальше дат нет: база живёт вслепую</div>` +
        `</div>`,
    );
  }

  noteEl.innerHTML = `<div class="cat-name">Записка</div>${rows.join("")}`;
  noteEl.hidden = false;
}
