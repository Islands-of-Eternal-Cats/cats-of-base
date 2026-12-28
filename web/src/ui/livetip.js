// Живая подсказка — одна на всё приложение: текст в `data-tip`, узел `#livetip`.

const liveTipEl = document.getElementById("livetip");

// Живая подсказка (§12.107). Нативный `title` браузер рисует **один раз**, в
// момент показа: запись в атрибут открытую подсказку не перерисовывает, и та,
// что висит над числом, тикающим каждый кадр, показывает вчерашний день (у
// сводки заказов это видно глазом — в подсказке «осталось 15», а строкой выше
// уже «×10»). Поэтому у живых чисел подсказка своя: узел переписывается, пока
// висит.
//
// Заводится она **по элементу**, а не по месту вызова: текст ставит тот же код,
// что рисует строку, и обновляется он тем же кадром. Нативный `title` у такого
// элемента ставить нельзя — иначе подсказок будет две.
// ⚠️ **Нативного `title` в живых панелях быть не должно вовсе.** Запись в
// атрибут — даже той же строкой — сбрасывает браузеру таймер всплытия, а панели
// и окна зовут свои `sync*` каждым кадром (~16 мс): подсказка не успевает
// показаться **ни разу**. А в ленте тикеров хуже: узел кнопки живёт один кадр,
// и всплывать нечему в принципе. Так молчали все кнопки, у которых причина
// отказа названа словом (§12.53, §12.71), — в том числе закрытый кандидат в
// «Найме». Пятое лицо тех же граблей, что `onPanelClick` и покадровые `sync*`
// (§12.84): узел выглядит живым, а событие браузер не выдаёт.
//
// Поэтому подсказка в проекте одна и своя: узел `#livetip`, текст — в
// `data-tip` у элемента. Атрибут переживает и покадровую запись (ставим только
// на изменении), и пересборку узла (`innerHTML` несёт его с собой), а висящая
// подсказка перерисовывается на месте — числа в ней тикают.
//
// Ловится она **делегированием на документ**, а не слушателем на каждом узле:
// половина адресатов пересоздаётся кадром, и вешать на них по три слушателя
// значит вешать их шестьдесят раз в секунду. Это тот же довод, по которому
// кнопки панелей идут через `onPanelClick`.
let liveTipFor = null;

export function liveTitle(el, text) {
  const s = text ?? "";
  if ((el.dataset.tip ?? "") === s) return;
  if (s) el.dataset.tip = s;
  else delete el.dataset.tip;
  if (liveTipFor === el) showLiveTip(el);
}

let lastPointer = null;

document.addEventListener("mouseover", (e) => {
  lastPointer = { x: e.clientX, y: e.clientY };
  aimLiveTip();
});

document.addEventListener("mousemove", (e) => {
  lastPointer = { x: e.clientX, y: e.clientY };
  if (liveTipFor && !liveTipFor.isConnected) aimLiveTip();
  moveLiveTip();
});

document.addEventListener("mouseleave", () => {
  lastPointer = null;
  hideLiveTip();
});

// ⚠️ **Прицел берётся с точки, а не с события.** Половина адресатов
// пересоздаётся кадром (лента тикеров переписывается вся, §12.100), и узел, над
// которым висит подсказка, исчезает **не двигая мышь**: `mouseleave` по нему не
// придёт, `mouseover` по новому — тоже. Поэтому цель переспрашиваем у точки под
// курсором, и делает это тот же кадр, что и перерисовал ленту (`refreshLiveTip`
// в конце снапшота). Без этого подсказка над «Продать ×5» либо гасла на первом
// же кадре, либо навсегда замирала на вчерашнем числе.
function aimLiveTip() {
  if (!lastPointer) return hideLiveTip();
  const at = document.elementFromPoint(lastPointer.x, lastPointer.y);
  const el = at?.closest?.("[data-tip]");
  if (el) showLiveTip(el);
  else hideLiveTip();
}

export function refreshLiveTip() {
  if (!lastPointer) return;
  if (!liveTipFor || !liveTipFor.isConnected) aimLiveTip();
  else showLiveTip(liveTipFor);
}

function showLiveTip(el) {
  const tip = el.dataset.tip ?? "";
  // У двери рейки подписи нет (§12.311): её имя идёт первой строкой подсказки.
  const door = tip && el.querySelector?.(":scope > [data-door]")?.dataset.door;
  const text = door ? `${door}\n${tip}` : tip;
  // Пустой текст и спрятанный элемент — не «подсказка без слов», а её
  // отсутствие: заказов нет, и говорить не о чем.
  if (!text || el.hidden) {
    hideLiveTip();
    return;
  }
  liveTipFor = el;
  if (liveTipEl.textContent !== text) liveTipEl.textContent = text;
  liveTipEl.hidden = false;
  // ⚠️ **Место подсказке назначает показ, а не движение мыши.** Всплывает она
  // и без него — прицел берётся с точки под курсором (`aimLiveTip`), — и
  // поставленная только в `mousemove` она осталась бы там, где её застало
  // прошлое движение: у левого края экрана на первой же подсказке партии.
  moveLiveTip();
}

// Ставим по курсору и зажимаем в окно: подсказка у правого края таблицы иначе
// уезжает за экран, а прокрутки у неё нет. Точка — та же `lastPointer`, что и у
// прицела: второго представления «где курсор» в проекте быть не должно.
function moveLiveTip() {
  if (liveTipEl.hidden || !lastPointer) return;
  const box = liveTipEl.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const x = Math.min(lastPointer.x + 14, vw - box.width - 8);
  const y = Math.min(lastPointer.y + 18, vh - box.height - 8);
  liveTipEl.style.left = `${Math.max(8, x)}px`;
  liveTipEl.style.top = `${Math.max(8, y)}px`;
}

export function hideLiveTip() {
  liveTipFor = null;
  liveTipEl.hidden = true;
}
