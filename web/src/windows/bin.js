// Окно «Что держать в ящике».

import { closeOtherWindows } from "./manager.js";
import { hideLiveTip } from "../ui/livetip.js";
import { lastSnap, meta } from "../state.js";
import { mkTool, setHtml } from "../ui/dom.js";
import { itemGlyph } from "../ui/glyph.js";
import { mkWindow } from "../ui/window.js";
import { sendAction } from "../command.js";
import { esc } from "../ui/text.js";
import { itemLabel, tileDefAt } from "../labels.js";

const binWinEl = document.getElementById("binwin");

// Единственное окно, чья дверь стоит **в панели клетки**, а не в тулбаре:
// решение адресно клетке, и §12.119 велит держать такие у самого адресата.
// §12.101 при этом цел — модал открывает не клик по карте, а отдельная кнопка
// в уже открытой карточке, то есть второй осознанный жест; а §12.80 к двери не
// применим вовсе: открыть окно ничего не стоит и отменяется закрытием.
//
// ⚠️ **Окно уносит контекст с собой** — адрес ящика в заголовке и что в нём
// лежит строкой под ним. Без этого модал накрыл бы ровно ту карточку, за
// ответом от которой игрок в него и пошёл: та же беда, из-за которой §12.110
// перенесла сводку сделок внутрь окна «Склад».
//
// Строка на предмет, а не сетка глифов: имена сканируются, а два десятка
// незнакомых контуров — нет. В карточке клетки при этом остаются только имена
// выбранного (их всегда единицы), поэтому её длина от размера рулсета не
// зависит вовсе.
export let binWinOpen = false;

// Чей ящик открыт. Клетка, а не индекс строки: ящик могут снести, пока окно
// открыто, — тогда окно закрывается само.
export let binWinAt = null;

let binHeadEl = null;

let binHintEl = null;

// Строка на **каждый** предмет палитры, невиданные спрятаны (§12.131). Узел на
// всю палитру, а не на видимые: `Seen` растёт прямо во время партии, и список,
// собранный по видимым, пришлось бы пересобирать — то есть терять прокрутку и
// съедать клик (§12.118).
const binRows = [];

export function openBinWindow(x, y) {
  closeOtherWindows("bin");
  binWinOpen = true;
  binWinAt = { x, y };
  buildBinWindow();
  syncBinWindow();
  binWinEl.hidden = false;
}

export function closeBinWindow() {
  if (!binWinOpen) return;
  binWinOpen = false;
  binWinAt = null;
  binHeadEl = null;
  binHintEl = null;
  binRows.length = 0;
  binWinEl.hidden = true;
  binWinEl.innerHTML = "";
  // По удалённому узлу `mouseleave` не приходит — подсказка осталась бы висеть
  // над пустотой (§12.125).
  hideLiveTip();
}

function buildBinWindow() {
  const { box, list } = mkWindow(
    binWinEl,
    `Ящик ${binWinAt.x}, ${binWinAt.y}`,
    () => closeBinWindow(),
    true,
  );
  binRows.length = 0;

  // Что в ящике сейчас — под заголовком, до списка: это тот самый ответ,
  // который модал накрыл собой в панели клетки.
  binHeadEl = document.createElement("div");
  binHeadEl.className = "cat-sub bin-head";
  box.insertBefore(binHeadEl, list);

  (meta.items ?? []).forEach((_, item) => {
    const row = mkTool(
      `${itemGlyph(item)}<span class="bin-name"></span>`,
      // Ворота считает ядро (§12.195): клик уходит всегда, а отклонит его фасад,
      // если клетка перестала быть ящиком. Второй экземпляр этой проверки в JS
      // однажды покажет живую строку там, где ядро откажет (инвариант 14).
      () =>
        sendAction({
          type: "setBin",
          x: binWinAt.x,
          y: binWinAt.y,
          item,
          on: !row.classList.contains("on"),
        }),
    );
    row.classList.add("toggle", "bin-row");
    binRows.push({ row, item });
    list.appendChild(row);
  });

  // «Ничего не выбрано» — словом, а не пустотой (§12.53, прецедент §12.112):
  // погашенный список читается как «не принимает ничего», то есть как поломка,
  // хотя правда ровно обратная.
  binHintEl = document.createElement("div");
  binHintEl.className = "cat-sub bin-hint";
  box.appendChild(binHintEl);
}

export function syncBinWindow() {
  if (!binWinOpen || !binWinAt) return;
  const { x, y } = binWinAt;
  // Ящик снесли, пока окно открыто, — закрываемся. Ярус спрашиваем у палитры
  // тем же способом, что и панель клетки: второго знания о том, что такое
  // ящик, в виде быть не должно.
  if (!(tileDefAt(x, y)?.priority > 0)) {
    closeBinWindow();
    return;
  }
  const snap = lastSnap;
  const accepts = new Set(
    (snap?.bins ?? []).find((b) => b.x === x && b.y === y)?.accepts ?? [],
  );
  const piles = (snap?.stacks ?? []).filter((s) => s.x === x && s.y === y);
  const held = piles.reduce((sum, s) => sum + s.count, 0);
  const cap = tileDefAt(x, y)?.capacity ?? 0;
  const what = piles.length
    ? piles.map((s) => `${esc(itemLabel(s.item))} ${s.count}`).join(" · ")
    : "пусто";
  setHtml(binHeadEl, `Занято ${held} / ${cap} · ${what}`);

  for (const { row, item } of binRows) {
    // Невиданный предмет прячется целиком (§12.131): строка ящика стала бы
    // первым местом, где игра называет вещь, о существовании которой склад
    // молчит. Считает «видели» ядро (`stock[i].seen`), как и везде.
    row.hidden = !(snap?.stock ?? [])[item]?.seen;
    if (row.hidden) continue;
    row.classList.toggle("on", accepts.has(item));
    setHtml(row.querySelector(".bin-name"), esc(itemLabel(item)));
  }
  setHtml(
    binHintEl,
    accepts.size
      ? "остальное коты увезут отсюда, а некуда — вынесут рядом"
      : "ничего не назначено — ящик ничего не принимает",
  );
}
