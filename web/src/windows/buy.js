// Окно «Покупка».

import { closeOtherWindows } from "./manager.js";
import { hideLiveTip, liveTitle } from "../ui/livetip.js";
import {
  dealSize,
  quoteOf,
  rateText,
  sellOnly,
  sidesOf,
  tradeButtons,
} from "../market.js";
import { meta, postFree, posts, shiftHeld } from "../state.js";
import { esc } from "../ui/text.js";
import { mkTool } from "../ui/dom.js";
import { itemGlyph } from "../ui/glyph.js";
import { mkWindow } from "../ui/window.js";
import { sendAction } from "../command.js";
import { mkRegistryHeads, orderLockedLast, setEmptyLine } from "./registry.js";
import { itemKnownName } from "../labels.js";

const buyWinEl = document.getElementById("buywin");

// Витрина внешнего рынка: закладка на фракцию, строка на товар. Своё окно, а не
// строка «Склада», по границе адресности §12.119 — но с уточнением, ради
// которого оно и заведено: **ассортимент приходит от прайса, а не от склада**.
// Строки окна «Склад» нет у предмета, которого база ни разу не видела (§12.131),
// а покупка ровно про такой предмет и нужна: она второй вход в дерево
// технологий, деньгами вместо риска. Скрытие §12.131 при этом не нарушено, а
// получает границу: оно отвечает на «что у базы есть», прайс — на «что этот
// продавец предлагает».
//
// «Купить» из окна «Склад» с §12.150 убрана: одно действие — одно место, тот же
// довод, по которому §12.75 увела заказы вылазок из тулбара в штаб. В ленте
// тикеров она осталась и там законна — это повторение уже принятого решения, и
// цена написана в той же строке.
//
// Идиома окна общая (§12.118): строится один раз при открытии, дальше
// синхронизируется на месте. Прокрутка тут будет с первой же новой фракции, а
// `innerHTML` каждым кадром отматывает `scrollTop` и съедает клик (§12.84).
export let buyWinOpen = false;

// Чья закладка раскрыта. Живёт в виде, а не в ядре: это вопрос «на что я сейчас
// смотрю», а не решение о мире, — второй `Favorites` ради него заводить нечего.
let buyFaction = 0;

let buyList = null;

let buyHeads = null;

let buyWarnEl = null;

let buyFreeEl = null;

// Закладки и строки, пока окно открыто. Строка — это `mkTool`, лежащий заодно в
// общем `tradeButtons`: состояние, цену и причину отказа ей считает тот же
// `syncTradeButtons`, что и ленте тикеров (§12.100).
const buyTabs = [];

const buyRows = [];

export function openBuyWindow() {
  if (buyWinOpen) return;
  closeOtherWindows("buy");
  buyWinOpen = true;
  buildBuyWindow();
  syncBuyWindow();
  buyWinEl.hidden = false;
}

export function closeBuyWindow() {
  if (!buyWinOpen) return;
  buyWinOpen = false;
  buyHeads = null;
  buyWarnEl = null;
  buyFreeEl = null;
  buyTabs.length = 0;
  buyRows.length = 0;
  // Строки окна лежали в общем массиве кнопок сделки — вынимаем ровно свои:
  // лента тикеров живёт своей жизнью и после закрытия окна.
  for (let i = tradeButtons.length - 1; i >= 0; i -= 1) {
    if (tradeButtons[i].dataset.buywin) tradeButtons.splice(i, 1);
  }
  buyWinEl.hidden = true;
  buyWinEl.innerHTML = "";
  // По удалённому узлу `mouseleave` не приходит — подсказка осталась бы висеть
  // над пустотой (§12.125).
  hideLiveTip();
}

function buildBuyWindow() {
  const { box, top, close, list } = mkWindow(
    buyWinEl,
    "Покупка",
    () => closeBuyWindow(),
    true,
  );
  buyList = list;
  buyTabs.length = 0;
  buyRows.length = 0;

  // Сколько сделок ещё влезет (§12.654) — в линию с заголовком, как сводка
  // окна «Склад» (§12.107).
  buyFreeEl = document.createElement("div");
  buyFreeEl.className = "win-busy";
  buyFreeEl.hidden = true;
  top.insertBefore(buyFreeEl, close);

  // Красная строка в шапке: чего базе не хватает, чтобы показанное вообще
  // работало (§12.100). Одна на окно, а не по строке на товар: «нет торгового
  // поста» шесть раз подряд — это не шесть новостей (§12.80).
  buyWarnEl = document.createElement("div");
  buyWarnEl.className = "win-warn buy-warn";
  buyWarnEl.hidden = true;
  box.insertBefore(buyWarnEl, list);

  // Закладки сторон. Своей полосой над списком, а не заголовками групп внутри:
  // у каждой фракции свой курс на один и тот же товар, и склеенный список
  // спрашивал бы «почём» дважды в соседних строках.
  const tabs = document.createElement("div");
  tabs.className = "buy-tabs";
  (meta.factions ?? []).forEach((f, fi) => {
    const t = mkTool(
      `<i class="chip" style="background:${esc(f.color || "#888")}"></i><span>${esc(f.label || f.id)}</span>`,
      () => {
        buyFaction = fi;
        syncBuyWindow();
      },
    );
    t.classList.add("toggle");
    buyTabs.push(t);
    tabs.appendChild(t);
  });
  box.insertBefore(tabs, list);

  buyHeads = mkRegistryHeads(list, true);

  // Строка на **пару** «сторона + товар»: один и тот же предмет продают
  // несколько сторон по разной цене, и склеить их в одну строку значило бы
  // выбрать сторону за игрока (§12.88).
  (meta.factions ?? []).forEach((f, fi) => {
    for (const item of (meta.items ?? []).keys()) {
      if (!sidesOf(item).includes(fi) || sellOnly(item)) continue;
      const row = mkTool(
        `${itemGlyph(item)}<span class="buy-name"></span>` +
          `<span class="buy-rate"></span><b class="qty">×5</b>`,
        () => {
          // Погашенная классом кнопка события мыши шлёт — тем и ценна (§12.53):
          // отказ отсекаем сами, а причина уже написана подсказкой.
          if (row.classList.contains("off")) return;
          sendAction({
            type: "trade",
            faction: fi,
            item,
            count: dealSize(shiftHeld),
            buying: true,
          });
        },
      );
      row.classList.add("toggle", "buy-row");
      row.dataset.faction = fi;
      row.dataset.item = item;
      row.dataset.buying = "1";
      // Метка «строка моего окна»: по ней `closeBuyWindow` вынимает из общего
      // массива ровно свои узлы, не задев ленту тикеров.
      row.dataset.buywin = "1";
      buyRows.push({ row, fi, item });
      tradeButtons.push(row);
      list.appendChild(row);
    }
  });
}

export function syncBuyWindow() {
  if (!buyWinOpen || !buyHeads) return;
  buyTabs.forEach((t, fi) => t.classList.toggle("on", fi === buyFaction));

  for (const { row, fi, item } of buyRows) {
    // Чужая закладка — строка прячется целиком; `orderLockedLast` уводит
    // скрытые в хвост, как и в двух других реестрах.
    row.hidden = fi !== buyFaction;
    if (row.hidden) continue;
    const q = quoteOf(fi, item);
    // **Закрытая позиция стоит внизу группой, а не исчезает** (§12.137): её
    // цена и есть ответ на «ради чего расти». Скрыть её значило бы отказать
    // без причины — ровно то, что §12.53 запрещает.
    row.classList.toggle("locked", !!q && !(q.unlocked && q.welcome));
    const name = row.querySelector(".buy-name");
    // Имя ровно то же, каким предмет зовётся в окне «Склад» (§12.131): не
    // видели — «??», видели и не поняли — «Ткань(?)». Второго словаря имён
    // заводить нельзя, иначе витрина познакомит игрока раньше, чем кот принесёт.
    const label = itemKnownName(item);
    if (name.textContent !== label) name.textContent = label;
    const rate = row.querySelector(".buy-rate");
    const html = rateText(q, true);
    if (rate.innerHTML !== html) rate.innerHTML = html;
  }

  // Оба числа считает ядро: ячейку занимает и сделка, и невывезенный привоз.
  buyFreeEl.hidden = !posts;
  const free = `Свободно постов: ${postFree} из ${posts}`;
  if (buyFreeEl.textContent !== free) buyFreeEl.textContent = free;
  liveTitle(
    buyFreeEl,
    "Пост занят, пока идёт сделка и пока с него не вывезли купленное",
  );

  // Причина словом там, где она чинится стройкой, а не ростом (§12.100):
  // технологии у поста нет — прячем, ячейки нет — называем.
  // Причина словом там, где она чинится стройкой, а не ростом (§12.100). Обе
  // сюда доходят: дверь погашена, но пускает (§12.150), и красная строка — это
  // ровно то, ради чего пускает.
  const why = !posts
    ? "Нет торгового поста — покупать некуда: постройте его в разделе «Постройка»"
    : !postFree
      ? "Все ячейки постов заняты — разгрузите пост или постройте ещё один"
      : "";
  buyWarnEl.hidden = !why;
  if (why && buyWarnEl.textContent !== why) buyWarnEl.textContent = why;

  orderLockedLast(
    buyList,
    buyRows.map((r) => r.row),
    buyHeads,
  );
  setEmptyLine(
    buyHeads,
    buyRows.map((r) => r.row),
    "Эта сторона ничем не торгует",
  );
}
