// Окно «Ресурсы».

import {
  favorites,
  hiddenItems,
  lastSnap,
  meta,
  posts,
  shiftHeld,
  shops,
  stock,
  tickers,
} from "../state.js";
import {
  autoGateHint,
  doorTileClosed,
  itemKnownName,
  itemLabel,
  itemName,
  recipeLabel,
} from "../labels.js";
import {
  dealSize,
  dealStateText,
  payHint,
  quoteOf,
  rateText,
  saleOf,
  sellOnly,
  sidesOf,
  syncTradeButtons,
  tradeButtons,
} from "../market.js";
import { sendAction } from "../command.js";
import { closeOtherWindows } from "./manager.js";
import { mkTool, onPanelClick, orderChildren } from "../ui/dom.js";
import { hideLiveTip, liveTitle } from "../ui/livetip.js";
import { newlyOpen, readNews, ruleDefsAt } from "../news.js";
import {
  endNumEdit,
  mkKeepLabel,
  numEditing,
  numPending,
} from "../ui/numedit.js";
import { costChips, itemGlyph } from "../ui/glyph.js";
import { mkWindow } from "../ui/window.js";
import { wikiMark } from "../ui/wikimark.js";
import {
  craftLabel,
  craftStateText,
  incomingByItem,
  owedByItem,
  recipesGiving,
  salvageOf,
} from "../recipes.js";
import { esc } from "../ui/text.js";

// Сюжетная вещь, которой на базе больше нет (§12.418): её строку не показывают
// ни шапка, ни «Ресурсы». Карта приходит один раз и уходит в пыльный стол, и
// навсегда оставшаяся «Карта 0» звала бы её ждать. Флаг — контент (`keepsake`),
// счёт — тот же снимок, что у шапки: склад и пол с лапами.
export function keepsakeGone(i) {
  if (!meta?.items?.[i]?.keepsake) return false;
  const st = stock[i];
  return !st || st.stored + st.loose <= 0;
}

// Глазик строки «Ресурсов» (§12.418): открытый — строка на виду, перечёркнутый
// — в группе «Скрытые». Контур, а не символ шрифта: эмодзи глаза в разных
// системах рисуется по-разному и не красится цветом кнопки.
const EYE_ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">' +
  '<path fill="currentColor" d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"/>' +
  '<path class="eye-slash" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M4 4 L20 20"/>' +
  "</svg>";

// Раскрыта ли группа «Скрытые» в окне «Ресурсы» (§12.418). Удобство вида, а не
// решение игрока о мире: помнится в браузере, как свёрнутая рейка дверей.
let hiddenOpen = false;

try {
  hiddenOpen = localStorage.getItem("sp-hidden-open") === "1";
} catch {
  /* приватное окно — живём без памяти */
}

let hiddenHead = null;

const stockWinEl = document.getElementById("stockwin");

// Кого выберет следующий клик у предмета, на котором правила ещё нет. Это не
// зеркало правила (его нет), а заготовка выбора: как только порог поставят,
// сторона уедет в ядро и читаться будет уже оттуда (§12.53).
const picked = new Map();

// Пороги автопроизводства в порядке палитры рецептов (§12.65). Число хранит
// ядро; здесь оно нужно строке окна «Склад» — и подписи, и полю правки, которое
// открывается **с него** (§12.100, §12.105, §12.108).
let stocking = [];

// Размер сделки: клик — пять штук, Shift — **полный контейнер** (§12.90).
//
// Верхнее число перестало быть константой: контейнер это свойство поста, и
// когда наука даст пост побольше, Shift вырастет вместе с ним сам. Ноль от
// ядра значит «предела нет» (синтетические миры и база без постов) — там
// остаётся прежняя двадцатка с хвостиком.
//
// Клик тоже прижимается к контейнеру: обещать пять штук там, где влезает три,
// значит показывать кнопку, которую фасад отклонит (§12.53).
// Сколько штук уйдёт за клик по рецепту: клик — штука, Shift — пять (§12.30).
// Отдельной функцией по той же причине, по которой ею стал `dealSize`: число
// читают двое — обработчик клика и подпись «×N» на кнопке, — и разойтись им
// нельзя, иначе кнопка обещает не то, что отправляет.
function craftSize(shift) {
  return shift ? 5 : 1;
}

// Подпись «×N» у кнопок заказа в окне «Склад» (§12.105): сколько уйдёт **прямо
// сейчас**, с учётом зажатого Shift. Отдельной функцией, потому что от снапшота
// не зависит вовсе — только от клавиши, — и звать её надо на каждое нажатие и
// отпускание, а не раз в кадр. Обход `wareRows` пуст, пока окно закрыто, и
// звать её оттуда всё равно безопасно.
//
// ⚠️ Меняем текст **существующего** узла и только при изменении (§12.84):
// безусловный `innerHTML` кнопки пересоздавал бы её детей каждые 16 мс, и клик
// человека, длящийся сотни миллисекунд, не доходил бы вовсе — `mousedown` попал
// бы в один `<b>`, а `mouseup` в другой, уже несуществующий.
export function syncCraftSize() {
  const qty = `×${craftSize(shiftHeld)}`;
  for (const r of wareRows) {
    for (const k of [...r.keeps, ...r.salvages]) {
      const size = k.make.querySelector(".qty");
      if (!size) continue;
      if (size.textContent !== qty) size.textContent = qty;
      size.classList.toggle("big", shiftHeld);
    }
  }
}

// Куда игрок целит излишек, пока правила ещё нет: выбор до нажатия живёт
// здесь, как `picked` у стороны строки. Поставленное правило перебивает его —
// адресат тогда приезжает из ядра.
const surplusMode = new Map();

// Уходит ли излишек этого предмета в разбор. Порядок источников тот же, что у
// `sideOf`: сперва решённое и сохранённое ядром, потом заготовка выбора, потом
// то единственное, что предмету доступно.
function tearing(item, sides) {
  const rule = saleOf(item);
  if (rule) return rule.faction === null || rule.faction === undefined;
  // Сбыт не изучен — дорога у излишка одна, и она в разбор (§12.240). Иначе
  // строка звала бы «сбывать сверх —» предмет, который продать ещё некуда:
  // ворота «Автопродажи» стоят за «Торговой сетью» (§12.229), а строку
  // держит открытой разбор. Спрошено раньше заготовки выбора: прицел «на
  // продажу», оставшийся с прошлого клика, не обязан переживать закрытую дорогу.
  if (autoGateHint("sales")) return true;
  const picked = surplusMode.get(item);
  if (picked) return picked === "salvage";
  return !sides.length;
}

// Отправить правило излишка выбранному адресату (§12.115). Одна команда на два
// адресата — потому что и слот в ядре один: `setSalvage` стирает продажу, а
// `setSale` стирает разбор, как смена покупателя стирает прежнего.
function sendSurplus(item, sides, keep, tear = tearing(item, sides)) {
  if (tear) {
    sendAction({ type: "setSalvage", item, keep });
  } else {
    sendAction({ type: "setSale", faction: sideOf(item, sides), item, keep });
  }
}

// Почему рецепт не заказать. «Мастерской нет» и «все станки заняты» — разные
// новости: первую чинят стройкой первой мастерской, вторую — второй, и
// молчащая кнопка не сказала бы ни того, ни другого (§4.4, §12.55).
function shopsBusyHint() {
  return shops > 0
    ? `Все мастерские заняты: заказов ${shops} из ${shops}. Постройте ещё ` +
        "или отмените заказ — кнопка в панели самого станка"
    : "Нет мастерской";
}

// Всё имущество базы, курсы всех сторон и оба порога — одной таблицей: строка
// на предмет. До §12.100 это жило в пяти местах (фишка в шапке и её подсказка,
// «Рынок: <фракция>» по разделу на каждую, «Сбыт», «держать N» в
// «Производстве»), и ни одно не отвечало на вопрос целиком.
//
// ⚠️ **Строится один раз при открытии и дальше синхронизируется на месте.**
// Идиома тулбара, а не панели, и с соседним модалом (`#raidwin`, §12.71) она
// **противоположная**: тот перерисовывается целиком каждым снапшотом. Здесь так
// нельзя — в окне живут поля порогов, а их убивает ровно перерисовка: §12.84
// (пересозданные дети кнопки съедают клик), §12.87 (удержание считает от числа,
// снятого на нажатии), §12.89 (набор досылается, когда устоялся), §12.92
// (подпись на время правки становится `<input>`). Числа здесь меняются каждым
// кадром, так что спасительное сравнение HTML из штаба не сработало бы ни разу.
export let stockWinOpen = false;

// Строка красных предупреждений в шапке окна: чего базе не хватает, чтобы
// показанное вообще работало (§12.100).
let warnEl = null;

// Указатель «Новое: …» в шапке окна «Склад» (§12.120).
let freshEl = null;

let busyEl = null;

// Строки предметов, пока окно открыто. Массив живёт от открытия до закрытия:
// узлы в нём переиспользуются, и на этом держится вся работа порогов.
const wareRows = [];

export function openStockWindow() {
  if (stockWinOpen) return;
  closeOtherWindows("stock");
  stockWinOpen = true;
  buildStockWindow();
  syncStockWindow();
  stockWinEl.hidden = false;
}

export function closeStockWindow() {
  if (!stockWinOpen) return;
  // Новость гаснет там, где её видно целиком (§12.120): пока окно открыто,
  // указатель в шапке и есть весь ответ на «что нового». Обе новости этого
  // окна — и новое умение, и новый ресурс (§12.136).
  readNews("recipe");
  readNews("item");
  // Правило видно целиком: полоска «сбывать сверх N» и «делать до N» стоит
  // теперь в каждой строке окна, и указывать на одну из сорока незачем.
  readNews("rule", ruleDefsAt("stock"));
  // Уход из окна — конец набора (§12.89): открытую правку досылаем, иначе
  // число не доедет до ядра и не попадёт в автосейв.
  endNumEdit(true);
  stockWinOpen = false;
  wareRows.length = 0;
  tradeButtons.length = 0;
  stockWinEl.hidden = true;
  stockWinEl.innerHTML = "";
  // Узел, над которым висела подсказка, сейчас исчезнет: `mouseleave` по
  // удалённому элементу браузер не шлёт, и подсказка осталась бы висеть поверх
  // карты навсегда.
  hideLiveTip();
}

// Кто сторона этой строки: **одна на всю строку**, и ей адресованы все её
// решения — и разовая сделка, и порог автопродажи, и тикер (§12.100).
//
// Порядок источников не случаен: сперва то, что игрок уже решил и что хранит
// ядро, потом заготовка выбора, потом первый торгующий. «Продавать тому, кто в
// этот тик даёт больше» ядру посчитать нетрудно, и ровно поэтому нельзя
// (§12.87): правило обыгрывало бы игрока на его же расписании.
function sideOf(item, sides) {
  return (
    saleOf(item)?.faction ??
    tickers.find((t) => t.item === item)?.faction ??
    picked.get(item) ??
    sides[0]
  );
}

function buildStockWindow() {
  wareRows.length = 0;
  tradeButtons.length = 0;
  stockWinEl.innerHTML = "";

  // Рамка — общая на все реестры (§12.118); своё у склада начинается со сводки.
  const { box, top, close, list } = mkWindow(
    stockWinEl,
    "Ресурсы",
    () => closeStockWindow(),
    false,
  );

  // Что делается прямо сейчас (§12.107) — **в одну линию с заголовком**: оранжевым
  // называется само окно, а серым рядом идёт то, что в нём происходит. Своей
  // строкой сводка занимала место, отвечая на вопрос, который чаще всего звучит
  // «ничего» (заказов нет — строки нет вовсе).
  //
  // Живёт она в окне, а не в панели «Заказы», потому что панель накрыта самим
  // модалом — то же столкновение, из-за которого §12.101 запретил открывать
  // окна кликом по карте. Без неё клик по «Произвести» не отвечает ничем:
  // запас в строке вырастет через сотни тиков.
  busyEl = document.createElement("div");
  busyEl.className = "win-busy";
  busyEl.hidden = true;
  // Подсказка у неё **живая** (`liveTitle`, а не `title`): числа в ней тикают
  // каждым кадром, а нативную подсказку браузер рисует один раз при показе.
  top.insertBefore(busyEl, close);

  // Предупреждения — одной строкой на всё окно, а не по строке на предмет:
  // «нет торгового поста» шесть раз подряд это не шесть новостей (§12.80).
  warnEl = document.createElement("div");
  warnEl.className = "win-warn";
  box.insertBefore(warnEl, list);

  // Указатель «Новое: …» (§12.120). Группой сверху, как в «Науке» и «Найме»,
  // здесь нельзя: порядок строк в этом окне принадлежит игроку — его решает
  // `★` (§12.112), — и перетасовка отняла бы у закладки её единственный смысл.
  // Поэтому строки не двигаются, а новое **называется по имени** и по клику
  // прокручивает к себе. Прокрутка законна ровно потому, что окно строится один
  // раз при открытии (§12.118): узел строки живёт всё время, пока оно открыто, —
  // в перерисовываемой панели тот же приём умер бы через 16 мс.
  //
  // Строка одна на окно, перечислением, а не по строке на предмет: «нет
  // торгового поста» шесть раз подряд — не шесть новостей (§12.80).
  freshEl = document.createElement("div");
  freshEl.className = "win-fresh";
  freshEl.hidden = true;
  box.insertBefore(freshEl, list);

  (meta.items ?? []).forEach((it, item) => {
    const sides = sidesOf(item);
    const row = document.createElement("div");
    row.className = "ware-row";

    // Избранное — первым в строке: это про саму строку и её место в списке, и
    // глаз ищет его в одном столбце, а не в конце строк разной длины. Ворот у
    // него нет вовсе — закрепить можно и то, чем не торгует никто (§12.100).
    const fav = mkTool("★", () =>
      sendAction({ type: "setFavorite", item, on: !favorites.includes(item) }),
    );
    fav.classList.add("toggle", "ware-fav");
    // Глазик (§12.418) — рядом со звездой и по тому же доводу: про саму строку,
    // а не про запас. Скрытая строка уезжает в группу «Скрытые» внизу списка,
    // правила на предмете работают как работали.
    const eye = mkTool(EYE_ICON, () =>
      sendAction({ type: "setHidden", item, on: !hiddenItems.includes(item) }),
    );
    eye.classList.add("toggle", "ware-eye");
    const marks = document.createElement("div");
    marks.className = "ware-marks";
    marks.append(fav, eye);
    row.appendChild(marks);

    const name = document.createElement("div");
    name.className = "ware-name";
    // Глиф рядом с подписью, а не вместо неё (§12.109): у строки склада имя
    // есть, и значок здесь опознаёт предмет с той же скоростью, с какой он
    // опознаётся в шапке и в ценах, — один словарь на все экраны.
    // Подпись живёт своим узлом: к ней кадром дописывается «(?)» у предмета,
    // которого база ещё не поняла (§12.131).
    name.innerHTML = itemGlyph(item, "sw-glyph");
    const label = document.createElement("span");
    label.textContent = it.label || it.id;
    name.appendChild(label);
    // Значок «i» в справочник (§12.204) — **перед** глифом и именем (§12.218):
    // он про саму вещь, а не про её запас, и место у него одно на все шесть
    // строк проекта. Строится один раз вместе со строкой: окно складское
    // (§12.118), и статья у предмета за партию не меняется.
    name.insertAdjacentHTML("afterbegin", wikiMark(`item:${it.id}`));
    row.appendChild(name);

    // Числа — идиома шапки: главное и `+22` серым, без подписей. Расклад на три
    // числа §12.53 живёт в подсказке, где он и стоит сегодня.
    const num = document.createElement("div");
    num.className = "ware-num";
    row.appendChild(num);

    // Правила строки: сперва «делать до» (по рецепту, §12.65), потом «сбывать
    // сверх» (по предмету, §12.88).
    const rules = document.createElement("div");
    rules.className = "ware-rules";
    row.appendChild(rules);

    const keeps = [];
    const many = recipesGiving(item).length > 1;
    for (const { r, i: def } of recipesGiving(item)) {
      const line = document.createElement("div");
      line.className = "keep";
      const key = `stock:${def}`;
      const read = () => stocking[def] ?? 0;
      const write = (min) => sendAction({ type: "setStock", recipe: def, min });
      const label = mkKeepLabel(key, read, write);
      // Кнопка заказа — в конце строки своего порога (§12.105): «делать до N» и
      // разовый заказ это одно решение с двух сторон, и цена у них общая. Она же
      // и держит цену фишками — теми же, что у тайлов: полоска порога умеет
      // пропасть (нет технологии автоматики, нет мастерской), а кнопка остаётся,
      // и уехавшая с полоской цена исчезала бы вместе с правилом.
      //
      // Что рецепт **даёт**, здесь не пишем: строка и есть этот предмет, а
      // повторять то, подо чем стоишь, нельзя (§12.80). В тулбаре кнопка была
      // сама по себе, и «что выходит» ей приходилось называть.
      const make = mkTool(
        `<span>Произвести</span><b class="qty">×${craftSize(false)}</b>`,
        (e) =>
          sendAction({
            type: "craft",
            recipe: def,
            count: craftSize(e.shiftKey),
          }),
      );
      make.classList.add("toggle", "ware-make");
      // Цена — **под** кнопкой, а не внутри неё: фишек у рецепта бывает одна, а
      // бывает три, и вшитая в подпись цена делала кнопки разной ширины —
      // столбец переставал читаться столбцом (тот же довод, по которому
      // `.ware-rules .keep` вообще сетка).
      //
      // Стоит она **в пустой клетке следующей строки** — той, что напротив
      // «сбывать сверх»: своей строкой цена растила бы каждую строку рецепта на
      // свою высоту, а колонка заказа у порога сбыта пуста всегда. Держит это
      // не сетка (строки порога — отдельные гриды, общих колонок у них нет), а
      // выкладка поверх (`.ware-craft.under`), и включает её `syncStockWindow`,
      // только если следующая строка видима: у последней строки предмета этого
      // места нет, и цена там встаёт обычным потоком.
      const craft = document.createElement("div");
      craft.className = "ware-craft";
      const cost = document.createElement("div");
      cost.className = "ware-cost";
      cost.innerHTML = costChips(r.cost);
      craft.append(make, cost);
      line.append(label, craft);
      // **Имя рецепта — только когда рецептов больше одного** (§12.100): при
      // единственном оно повторяет то, подо чем стоит, а повторяющая соседа
      // строка лишняя (§12.80).
      if (many) {
        const who = document.createElement("span");
        who.className = "ware-recipe";
        who.textContent = r.label || r.id;
        line.appendChild(who);
      }
      // Почему порог молчит (§12.239): материала нет даже на штуку, и правило
      // ждёт его у себя, а не на станке. Отдельной строкой под порогом — в
      // колонку поля слово не влезет, а подсказка причину не показывает, пока
      // на неё не навели (§12.53).
      const why = document.createElement("span");
      why.className = "keep-why";
      why.hidden = true;
      line.appendChild(why);
      rules.appendChild(line);
      keeps.push({ line, label, make, craft, why, key, def });
    }

    // Разбор (§12.114): кнопка стоит в строке того, что разбирают, и порога у
    // неё нет — правило «держать ткани до N» рвало бы надетые комбинезоны без
    // спроса, а решение необратимо (§12.44). Поэтому в колонке порога пусто, а
    // цена фишками говорит, что **выходит**: здесь это и есть новость, тогда
    // как у обычного рецепта выход написан именем строки.
    const salvages = [];
    const manySalvage = salvageOf(item).length > 1;
    for (const { r, i: def } of salvageOf(item)) {
      const line = document.createElement("div");
      line.className = "keep";
      const take = mkTool(
        `<span>Разобрать</span><b class="qty">×${craftSize(false)}</b>`,
        (e) =>
          sendAction({
            type: "craft",
            recipe: def,
            count: craftSize(e.shiftKey),
          }),
      );
      take.classList.add("toggle", "ware-make");
      const craft = document.createElement("div");
      craft.className = "ware-craft";
      const out = document.createElement("div");
      out.className = "ware-cost";
      // Стрелка не украшение: под «Произвести» такие же фишки означают цену, и
      // без неё выход разбора читался бы как «столько это стоит» — то есть
      // ровно наоборот (§12.114).
      out.innerHTML = `<span class="ware-out">→</span>` + costChips(r.gives);
      craft.append(take, out);
      // Колонка порога у разбора пуста и заполнителя не просит: `.ware-craft`
      // стоит в сетке явным `grid-column: 2` (§12.105), а пустая подпись
      // `.keep-val` нарисовала бы пунктир поля, которого здесь нет.
      line.append(craft);
      if (manySalvage) {
        const who = document.createElement("span");
        who.className = "ware-recipe";
        who.textContent = r.label || r.id;
        line.appendChild(who);
      }
      rules.appendChild(line);
      salvages.push({ line, make: take, craft, def });
    }

    // Правило излишка (§12.115): **одно на предмет**, а куда он уходит —
    // продажа названной стороне или разбор — поле этого правила. Двух правил
    // тут быть не может: «продавать сверх 10» и «разбирать сверх 5» меряют один
    // и тот же излишек одного склада, и предмет сверх десяти подходит под оба.
    let sale = null;
    const canTear = salvageOf(item).length > 0;
    if (sides.length || canTear) {
      const line = document.createElement("div");
      line.className = "keep";
      const key = `sale:${item}`;
      const read = () => saleOf(item)?.keep ?? 0;
      const write = (keep) => sendSurplus(item, sides, keep);
      const label = mkKeepLabel(key, read, write);
      line.append(label);
      // Переключатель адресата — **один глиф** в жёлобе слева от числа, идиома
      // `★` и `◉` из этой же строки. Он про **это** правило и ни про что
      // больше: сторона строки по-прежнему одна на сделки и тикер (§12.100), а
      // правило лишь выбирает, ей излишек или мастерской. Куда он уходит
      // сейчас, говорит сам глагол в подписи — «сбывать» против «разбирать», —
      // поэтому второй раз писать это на кнопке незачем (§12.80).
      let dest = null;
      if (sides.length && canTear) {
        dest = mkTool("⇄", () => {
          // Набранное, но не отданное ядру, едет к **новому** адресату — тем
          // же приёмом, что и при смене покупателя: `endNumEdit(false)` гасит
          // правку, не записывая её прежнему.
          const typed = numPending(key);
          endNumEdit(false);
          // ⚠️ Куда переключаем, считаем **один раз и явно**, и с этим же
          // ответом шлём команду. Пересчитать его внутри `sendSurplus` нельзя:
          // `tearing` спрашивает сперва **действующее правило** (ядро —
          // источник правды, §12.100), а оно на этот миг ещё старое, — и
          // команда уходила бы прежнему адресату. Со стоящим правилом это
          // выглядело как намертво мёртвая кнопка: клик есть, ответа нет.
          const tear = !tearing(item, sides);
          surplusMode.set(item, tear ? "salvage" : "sale");
          const keep = typed ?? saleOf(item)?.keep ?? 0;
          if (keep > 0) sendSurplus(item, sides, keep, tear);
          syncStockWindow();
        });
        dest.classList.add("toggle", "ware-dest");
        // Тот же довод, что у кнопки стороны: `blur` пришёл бы раньше `click`
        // и записал набранное прежнему адресату.
        dest.addEventListener("mousedown", (e) => e.preventDefault());
        // **Первым в DOM, а не последним.** Колонку ему задаёт стиль, а строку —
        // авторазмещение, и оно идёт по порядку детей: поставь его после
        // подписи, и он уедет во второй ряд, потому что первый курсор уже
        // прошёл мимо первой колонки.
        line.prepend(dest);
      }
      rules.appendChild(line);
      sale = { line, label, key, dest };
    }

    // Торговый блок. Тикер стоит здесь, а не рядом с избранным: у него в данных
    // **сторона**, и переключатель обязан стоять при своём поле — два чекбокса
    // подряд различались бы только глифом (§12.100).
    const trade = document.createElement("div");
    trade.className = "ware-trade";
    row.appendChild(trade);

    const tick = mkTool("◉", () => {
      if (tick.classList.contains("off")) return; // причина уже в подсказке
      sendAction({
        type: "setTicker",
        item,
        faction: sideOf(item, sides),
        on: !tickers.some((t) => t.item === item),
      });
    });
    tick.classList.add("toggle", "ware-tick");
    trade.appendChild(tick);

    let side = null;
    let rate = null;
    let sell = null;
    let none = null;
    if (sides.length) {
      // Сторона перебирается кликом по кругу — идиома «Сбыта» (§12.88). Колонка
      // на фракцию растёт вбок и умирает на четвёртой; список сторон не растёт.
      side = mkTool("", () => {
        if (sides.length < 2) return;
        const now = sideOf(item, sides);
        const next = sides[(sides.indexOf(now) + 1) % sides.length];
        picked.set(item, next);
        // Сторона у строки одна, и ей адресованы все её решения: смена стороны
        // переписывает и правило автопродажи, и тикер — сразу, а не «когда-
        // нибудь». Иначе игрок видит одну сторону, а торгуют с другой (§12.88).
        // Набранное, но ещё не отданное ядру, едет к новому покупателю вместе
        // с правилом — и **не** уезжает к старому: `endNumEdit(false)` гасит
        // правку, не записывая её.
        const typed = numPending(`sale:${item}`);
        endNumEdit(false);
        const keep = typed ?? saleOf(item)?.keep ?? 0;
        if (keep > 0)
          sendAction({ type: "setSale", faction: next, item, keep });
        if (tickers.some((t) => t.item === item))
          sendAction({ type: "setTicker", item, faction: next, on: true });
        syncStockWindow();
      });
      side.classList.add("toggle", "ware-side");
      // Клик по стороне не гасит открытое поле фокусом: `blur` пришёл бы раньше
      // `click` и записал набранное **прежнему** покупателю, а строка тут же
      // прыгнула бы обратно на него (сторона берётся из действующего правила).
      side.addEventListener("mousedown", (e) => e.preventDefault());
      trade.appendChild(side);

      rate = document.createElement("span");
      rate.className = "ware-rate";
      trade.appendChild(rate);

      // **Кнопка здесь одна, и это «Продать»** (§12.150). Покупка уехала в своё
      // окно целиком: окно «Склад» отвечает на «что у базы есть и какие правила
      // это двигают», а купить можно и то, чего база не видела ни разу, — такой
      // строки здесь нет вовсе (§12.131). Две кнопки в двух окнах про одно
      // действие — то же, что §12.75 убрала из тулбара.
      sell = mkTool(`<span>Продать</span><b class="qty">×5</b>`, (ev) => {
        // Клик — пять штук, Shift — полный контейнер (§12.90).
        const count = dealSize(ev.shiftKey);
        sendAction({
          type: "trade",
          faction: sideOf(item, sides),
          item,
          count,
          buying: false,
        });
      });
      sell.classList.add("toggle");
      sell.dataset.item = item;
      sell.dataset.buying = "";
      trade.appendChild(sell);
      tradeButtons.push(sell);
    } else {
      none = document.createElement("span");
      none.className = "ware-none";
      none.textContent = "никто не берёт";
      trade.appendChild(none);
    }

    list.appendChild(row);
    wareRows.push({
      item,
      row,
      fav,
      eye,
      name,
      label,
      num,
      keeps,
      salvages,
      sale,
      // Есть ли у предмета разбор вообще: строка правила спрашивает это каждым
      // кадром, а палитра рецептов за партию не меняется.
      canTear,
      tick,
      side,
      rate,
      sell,
      none,
      sides,
      it,
    });
  });

  // Группа «Скрытые» (§12.418): заголовок-кнопка под обычными строками,
  // свёрнутая по умолчанию. Скрытое не исчезает совсем — иначе вернуть строку
  // было бы нечем, — а уходит под заголовок со счётом.
  hiddenHead = mkTool("", () => {
    hiddenOpen = !hiddenOpen;
    try {
      localStorage.setItem("sp-hidden-open", hiddenOpen ? "1" : "0");
    } catch {
      /* без памяти — только на эту вкладку */
    }
    syncStockWindow();
  });
  hiddenHead.classList.add("toggle", "ware-hidden-head");
  hiddenHead.hidden = true;
  list.appendChild(hiddenHead);
}

// Сводка «что сейчас делается» в шапке окна (§12.107). Заказы едут в снимке
// целиком (`crafting`), здесь их только складывают по рецепту — та же
// арифметика по снимку, что `dealGroups` делает по сделкам, а не второй
// экземпляр правила.
//
// Отвечает она и на «сколько добавил мой клик»: снимок уходит в главный поток
// каждым кадром **независимо от паузы**, а заказ заводит фасад в момент
// команды, — число прыгает сразу, даже на ⏸.
function syncStockBusy() {
  const segments = [];
  const tips = [];

  // --- заказы мастерской ---------------------------------------------------
  const orders = lastSnap?.crafting ?? [];
  // По индексу рецепта в палитре, а не по порядку в снимке: тот отсортирован
  // по клетке (§12.96), и закрывшийся заказ переставлял бы соседей под
  // курсором — тот же довод, по которому ядро сортирует `deals`.
  const byDef = new Map();
  for (const c of orders) {
    const g = byDef.get(c.def) ?? { left: 0, list: [] };
    g.left += c.left;
    g.list.push(c);
    byDef.set(c.def, g);
  }
  const made = [];
  // Разбор идёт **отдельной группой** (§12.114): называется он входом, и в общей
  // куче «Комбинезон ×1» читалось бы как «делаем комбинезон» — то есть ровно
  // наоборот. Стороны сделки разведены в этой же сводке по такому же доводу.
  const torn = [];
  for (const def of [...byDef.keys()].sort((a, b) => a - b)) {
    const g = byDef.get(def);
    if (g.left <= 0) continue;
    const name = craftLabel(def);
    const salvage = !!(meta.recipes ?? [])[def]?.salvage;
    (salvage ? torn : made).push(`${name} ×${g.left}`);
    for (const c of g.list) {
      const pct = c.total > 0 ? Math.round((c.progress / c.total) * 100) : 0;
      tips.push(
        `${salvage ? "Разбор — " : ""}${name}: осталось ${c.left} шт · ` +
          `${craftStateText(c)} · ${pct} %` +
          (c.auto ? " · по порогу" : ""),
      );
    }
  }
  if (made.length) segments.push(`В работе: ${made.join(" · ")}`);
  if (torn.length) segments.push(`Разбор: ${torn.join(" · ")}`);

  // --- сделки поста (§12.109) ----------------------------------------------
  //
  // Сюда они попали по тому же доводу, по которому §12.107 завела саму сводку:
  // игрок жмёт «Продать» **внутри окна**, а отвечает на это плашка сделки в
  // правой колонке — которую **накрывает сам модал**. Ответ есть, но он лежит
  // под тем, во что игрок смотрит: то же столкновение, из-за которого §12.101
  // запретил открывать окна кликом по карте. Запас в строке при этом падает
  // сразу (товар бронируется в момент заявки, §12.50), но «стало на 25 меньше»
  // отвечает на «сколько осталось», а не на «приняли ли заказ».
  //
  // Стороны врозь и продажа первой: продают отсюда чаще, чем покупают, — а
  // главное, у покупки деньги уже списаны (§12.44), и смешать её с продажей в
  // одну кучу значило бы сложить расход с доходом.
  const deals = lastSnap?.deals ?? [];
  for (const buying of [false, true]) {
    const byItem = new Map();
    for (const d of deals) {
      if (!!d.buying !== buying) continue;
      byItem.set(d.item, (byItem.get(d.item) ?? 0) + d.count);
    }
    if (!byItem.size) continue;
    // По индексу предмета в палитре — тот же порядок, что у строк окна, чтобы
    // сводка указывала на строку, а не заставляла её искать.
    const sorted = [...byItem.keys()].sort((a, b) => a - b);
    segments.push(
      `${buying ? "Покупка" : "Продажа"}: ` +
        sorted.map((i) => `${itemLabel(i)} ×${byItem.get(i)}`).join(" · "),
    );
  }
  // Подробность — в подсказке, как у заказов: своей строки сводка не занимает.
  // Курса и точного срока здесь нет намеренно (§12.82) — это вопрос к ячейке
  // поста; тут только «что, сколько, докуда дошло и сколько за это дадут».
  for (const d of deals) {
    const who = (meta.factions ?? [])[d.faction];
    tips.push(
      `${d.buying ? "Покупка" : "Продажа"}: ${itemLabel(d.item)} ×${d.count} · ` +
        `${esc(who?.label || "—")} · ${dealStateText(d)} · ` +
        `${d.buying ? "списано" : "доход"} ${d.unit * d.count}¤`,
    );
  }

  const text = segments.join(" · ");
  if (busyEl.textContent !== text) busyEl.textContent = text;
  liveTitle(busyEl, tips.join("\n"));
  busyEl.hidden = !segments.length;
}

export function syncStockWindow() {
  if (!stockWinOpen || !meta) return;
  const recipeSnaps = lastSnap?.recipes ?? [];

  // **Три состояния, а не два** (§12.100). Технологии нет — не показываем
  // ничего: правило ещё не механика игры, и полоска «делать до —» обещала бы
  // то, чего в мире нет (§12.94). Технология есть, а ячейки нет — показываем
  // красным, **почему**: это чинится стройкой, то есть решением, которое игрок
  // может принять прямо сейчас. И только когда есть оба — обычная строка.
  //
  // Порядок важен: сперва спрашиваем технологию, потом ячейку. Наоборот —
  // и база без мастерской звала бы строить её, ещё не зная рецептов.
  const canTrade = posts > 0;
  const canCraft = shops > 0;
  const warns = [];
  // ⚠️ **Третье состояние у торговли завелось со §12.223** — до неё их было
  // два, потому что поста не закрывала никакая технология. Теперь закрывает
  // («Торговая сеть»), и правило про порядок проверок работает здесь дословно
  // так же, как у мастерской строкой ниже: пока постройка не открыта, красная
  // строка звала бы строить кнопку, которой нет в палитре (§12.126, §12.211).
  // Ворота берём **у самого тайла**, общим `doorTileClosed`: второй экземпляр
  // этого правила в JS разошёлся бы с ядром (инвариант 14).
  const tradeKnown = !doorTileClosed(lastSnap ?? {}, (p) => p.trade);
  if (!canTrade && tradeKnown)
    warns.push("Торговля недоступна: нет «Торгового поста»");
  // Про мастерскую говорим, только если рецепты уже открыты: иначе это
  // предупреждение про механику, которой у игрока ещё нет.
  const anyRecipe = recipeSnaps.some((r) => r?.unlocked);
  if (!canCraft && anyRecipe)
    warns.push("Производство недоступно: нет «Мастерской»");
  const warnHtml = warns.map((w) => `<div>${w}</div>`).join("");
  if (warnEl.innerHTML !== warnHtml) warnEl.innerHTML = warnHtml;
  warnEl.hidden = !warns.length;

  // Нового в этом окне два вида, и они про разное (§12.136).
  //
  // **Умение**: «Комбинезон» и вчера стоял в списке со своим курсом и запасом,
  // а появилась у него кнопка «Произвести» — поэтому указатель называет
  // предмет, а подсвечивается сама кнопка.
  //
  // **Ресурс**: строки не было вовсе, и теперь она есть (§12.131). Здесь
  // подсвечивать нечего — вся строка и есть новость, — поэтому указатель просто
  // ведёт к ней. Ресурсы идут первыми: «в мире появилась вещь» — событие
  // крупнее, чем «у знакомой вещи появилась кнопка».
  const freshRecipes = newlyOpen("recipe");
  const freshItems = newlyOpen("item");
  const named = [
    ...[...freshItems].map(
      (def) =>
        `<button class="win-fresh-go" data-key="freshitem${def}" ` +
        `data-kind="item" data-def="${def}">${esc(itemLabel(def))}</button>`,
    ),
    ...[...freshRecipes]
      .filter((def) => recipeSnaps[def]?.unlocked)
      .map(
        (def) =>
          `<button class="win-fresh-go" data-key="fresh${def}" ` +
          `data-kind="recipe" data-def="${def}">${esc(recipeLabel(def))}</button>`,
      ),
  ];
  const freshHtml = named.length ? `<span>Новое:</span>${named.join("")}` : "";
  if (freshEl.innerHTML !== freshHtml) freshEl.innerHTML = freshHtml;
  freshEl.hidden = !named.length;

  syncStockBusy();

  const soon = incomingByItem(lastSnap);
  const owed = owedByItem(lastSnap);
  for (const r of wareRows) {
    const st = stock[r.item] ?? {
      stored: 0,
      loose: 0,
      booked: 0,
      on_base: 0,
    };
    // **Четвёртое состояние строки, и оно раньше трёх остальных** (§12.131):
    // предмета, которого база ни разу не видела, в списке нет вовсе. Скрытие
    // считает ядро (`seen`) и только здесь да в шапке: везде, где предмет
    // назван ценой, требованием, добычей или содержимым кучи, он показывается
    // всегда — скрытая цена это отказ без причины (§12.53).
    //
    // Строки при этом строятся все и живут своими узлами: окно собирается один
    // раз при открытии (§12.118), и `hidden` — то, что меняется кадром.
    //
    // Одно исключение, и оно про кнопку: **открытый рецепт делает строку
    // видимой**, даже если предмет ещё ни разу не появлялся. «Произвести»
    // живёт в строке выхода, и первую аптечку иначе нечем было бы сделать —
    // строка спрятана, кнопка вместе с ней, и рецепт, за который заплачено
    // темой, не нажать вовсе. Знание тут и есть знакомство: раз база умеет
    // это делать, предмет ей известен.
    const makeable = r.keeps.some((k) => recipeSnaps[k.def]?.unlocked);
    // Скрытая игроком строка (§12.418) стоит под заголовком «Скрытые» и видна,
    // только пока группа раскрыта; сюжетная вещь без запаса не стоит нигде.
    r.shown = (st.seen || makeable) && !keepsakeGone(r.item);
    r.tucked = hiddenItems.includes(r.item);
    r.row.hidden = !r.shown || (r.tucked && !hiddenOpen);
    r.eye.classList.toggle("on", r.tucked);
    liveTitle(
      r.eye,
      r.tucked
        ? "Вернуть строку в список"
        : "Скрыть строку: уедет в группу «Скрытые» внизу",
    );
    if (r.row.hidden) continue;
    const free = Math.max(0, st.stored - st.booked);
    const name = esc(itemKnownName(r.item));

    // **Третье состояние строки** (§12.131): предмет виден, но база ещё не
    // поняла, что это. Он лежит, он продаётся — и больше ничего: ни одна
    // механика не берёт его в дело, поэтому кнопки производства, разбора и
    // порога у такой строки нет. Сказано это **словом**, а не пустым местом:
    // «Ткань(?)» отвечает на «почему тут ничего нельзя», а голая строка
    // читалась бы как поломка (§12.53).
    const known = st.understood !== false;
    const mark = known ? r.it.label || r.it.id : `${r.it.label || r.it.id}(?)`;
    if (r.label.textContent !== mark) r.label.textContent = mark;
    r.name.classList.toggle("unknown", !known);
    liveTitle(
      r.name,
      known
        ? ""
        : `${name}: что это такое, база пока не поняла. Лежит и продаётся; ` +
            `в дело пойдёт, когда наука её разберёт`,
    );

    // Числа и их расклад — ровно то же, что в шапке (§12.53): второй формы
    // записи тех же трёх чисел в игре быть не должно.
    const made = soon.get(r.item) ?? 0;
    const spent = owed.get(r.item) ?? 0;
    const nums =
      `<b>${free}</b>` +
      (st.loose ? `<u>+${st.loose}</u>` : "") +
      (made ? `<i>+${made}</i>` : "") +
      (spent ? `<s>−${spent}</s>` : "");
    if (r.num.innerHTML !== nums) r.num.innerHTML = nums;
    liveTitle(
      r.num,
      [
        `${name}: на складе ${st.stored}`,
        st.booked ? `забронировано ${st.booked} под сделку` : "",
        st.loose
          ? `валяется ${st.loose} — годится на стройку, но платить и ` +
            `продавать этим нельзя, пока не убрано`
          : "",
        made ? `${made} делается в мастерской` : "",
        spent ? `${spent} расписано заказам — уедет на станки` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );

    const isFav = favorites.includes(r.item);
    r.fav.classList.toggle("on", isFav);
    liveTitle(
      r.fav,
      isFav
        ? "Убрать из избранного"
        : "В избранное: строка встанет наверх списка",
    );

    // Производство (§12.65, §12.105). Число, которое меряет порог, — **в
    // подсказке**, а не в строке: две почти одинаковые цифры рядом читаются как
    // ошибка вёрстки чаще, чем как разница запасов (§12.100).
    //
    // ⚠️ **Видимость кнопки и видимость порога расходятся, и это главное здесь.**
    // Строку целиком прячет только отсутствие технологии рецепта: механики ещё
    // нет, и обещать её нечем (§12.94). Два других условия — про правило и
    // только про него: без технологии автоматики (§12.93) правила нет, а руками
    // заказать можно всегда; без мастерской правило не сработает ни разу, но
    // «нет мастерской» — это ровно то решение, к которому игрок целится, и оно
    // остаётся на месте с причиной словом (§12.94). Поэтому `hidden` висит на
    // трёх элементах порога, а не на строке: свяжи их снова, и кнопка пропадала
    // бы у базы, которой всего-то и нужно построить станок.
    const craftGate = autoGateHint("crafting");
    for (const k of r.keeps) {
      stocking[k.def] = (lastSnap?.stocking ?? [])[k.def] ?? 0;
      const min = stocking[k.def];
      const rs = recipeSnaps[k.def] ?? {};
      const open = rs.unlocked ?? false;
      if (!numEditing(k.key)) {
        k.label.textContent = min > 0 ? `делать до ${min}` : "делать до —";
      }
      k.line.classList.toggle("on", min > 0 && !craftGate);
      k.line.hidden = !open || !known;
      // Нет станка — полоски порога нет, а причина написана красным в шапке
      // окна: порог без мастерской не сработает ни разу (§12.100).
      k.label.hidden = !!craftGate || !canCraft;
      // «ждёт: Ткань» (§12.239): что именно не даёт порогу заказать, считает
      // ядро (`waits`). Пишем только на изменении — строка синхронизируется
      // каждым кадром (§12.84).
      const waits = rs.waits ?? [];
      k.why.hidden = k.label.hidden || min <= 0 || !waits.length;
      if (!k.why.hidden) {
        const text = `ждёт: ${waits.map(itemName).join(", ")}`;
        if (k.why.textContent !== text) k.why.textContent = text;
        liveTitle(
          k.why,
          "На складе не хватает даже на одну штуку. Правило закажет само, " +
            "как только материал ляжет на склад, — станок до тех пор свободен",
        );
      }
      // Есть ли под строкой рецепта место для цены: клетка колонки заказа у
      // следующей видимой строки (обычно «сбывать сверх») пуста. Нет её —
      // цена встаёт обычным потоком и строку растит.
      // Занятой она бывает у второго рецепта того же предмета (§12.100): там в
      // колонке заказа стоит его кнопка, и цена легла бы поверх неё.
      let next = k.line.nextElementSibling;
      while (next && next.hidden) next = next.nextElementSibling;
      k.craft.classList.toggle(
        "under",
        !!next && !next.querySelector(".ware-craft"),
      );
      // Подсвечиваем **кнопку**, а не строку целиком (§12.120): строка и вчера
      // отвечала за курс и запас, новое здесь — умение её заказать.
      k.make.classList.toggle("fresh", freshRecipes.has(k.def));
      liveTitle(
        k.line,
        craftGate ??
          (min > 0
            ? `Коты сами делают, пока на базе меньше ${min} шт. Сейчас на базе ` +
              `${st.on_base} — это склад вместе с полом и лапами, за вычетом ` +
              `обещанного покупателю. Клик по числу — ввести другое`
            : `Держать запас: коты будут делать сами, когда просядет. Считается ` +
              `не склад, а вся база — сейчас на ней ${st.on_base}`),
      );

      // Доступность рецепта считает ядро (технологии, мастерская, склад), здесь
      // только показываем. `shop` значит «есть куда поставить»: ячейка станка —
      // свободная или отбираемая у правила-порога (§12.97), — **или** уже
      // размеченный заказ на этот рецепт, тогда клик добавит штук (§12.96). Своя
      // работа не запирает себя же: все станки заняты деталями — деталей закажут
      // ещё. Считает всё это ядро (`spare_shop_cell`), второго экземпляра здесь
      // быть не должно.
      //
      // ⚠️ **Пустой склад кнопку гасит** (§12.129): заказ без материала ядро
      // больше не принимает — ждущий заказ держит станок и расписывает на себя
      // будущий лом. Меряется это **складом** (§12.130): валяющееся станку не
      // материал, его сперва увезёт уборка. Сколько заявка примет, считает **ядро** (`room`) — тем же
      // выражением, которым режет её `start_craft`; повторять цену рецепта в JS
      // нельзя, уже завезённое ушло со склада раньше.
      //
      // ⚠️ Гасим **классом**, а не `disabled` (§12.53, §12.71): по выключенному
      // элементу браузер не шлёт событий мыши, и подсказка не показывалась бы
      // **никогда** — а с §12.96 «все станки заняты» стало частым ответом,
      // потому что один рецепт умеет занять их все. Ровно на этих граблях уже
      // молчала кнопка «Учить» (§12.84).
      const room = rs.room ?? 0;
      const ready = open && rs.shop && room > 0;
      k.make.classList.toggle("off", !ready);
      k.make.classList.toggle("on", ready);
      liveTitle(
        k.make,
        !open
          ? "Нужна технология"
          : !rs.shop
            ? shopsBusyHint()
            : room > 0
              ? `Произвести: клик — штука, Shift — пять, но не больше ${room} — ` +
                `на столько хватает складского (валяющееся сперва уберут)`
              : `На складе не хватает даже на штуку: ${payHint(
                  (meta.recipes ?? [])[k.def]?.cost,
                )}`,
      );
    }

    // Разбор (§12.114). Ворота у кнопки те же, что у «Произвести», и считает их
    // то же ядро — расходиться им нельзя. Порога здесь нет вовсе, поэтому и
    // видимость одна: нет технологии рецепта — нет строки.
    // Открыт ли разбор **прямо сейчас** — считается по снимку, а не по палитре
    // (§12.114, §12.126). `r.canTear` говорит лишь «такой рецепт в игре есть»,
    // и повешенное на него правило «разбирать сверх N» предлагало бы дорогу,
    // которой у базы ещё нет: ядро (`set_salvage_rule`) спрашивает только
    // технологию **автоматики**, значит команда прошла бы и правило молча
    // не сработало бы ни разу — отказ без причины (§12.53).
    let liveTear = false;
    for (const k of r.salvages) {
      const rs = recipeSnaps[k.def] ?? {};
      const open = rs.unlocked ?? false;
      if (open && known) liveTear = true;
      k.line.hidden = !open || !known;
      let next = k.line.nextElementSibling;
      while (next && next.hidden) next = next.nextElementSibling;
      k.craft.classList.toggle(
        "under",
        !!next && !next.querySelector(".ware-craft"),
      );
      // **У разбора нехватка материала — отказ, а не ожидание** (§12.114d):
      // заказ на пять при одном на базе стал бы правилом «съедать каждый
      // следующий трофей», которое негде снять. Сколько заявка примет, считает
      // ядро (`room`) — тем же выражением, которым режет её `start_craft`. С
      // §12.129 это то же самое число, что у соседней кнопки: ворота у них
      // общие, и мерят они **склад** — станок снабжают только с него (§12.130).
      const room = rs.room ?? 0;
      const ready = open && rs.shop && room > 0;
      k.make.classList.toggle("off", !ready);
      k.make.classList.toggle("on", ready);
      // Разбор — такой же освоенный рецепт, и новость о нём та же (§12.120);
      // кнопка только называется иначе и стоит в строке **входа** (§12.114).
      k.make.classList.toggle("fresh", freshRecipes.has(k.def));
      liveTitle(
        k.make,
        !open
          ? "Нужна технология"
          : !rs.shop
            ? shopsBusyHint()
            : room > 0
              ? `Разобрать: клик — штука, Shift — пять, но не больше ${room} — ` +
                `столько сейчас на складе. Обратно не собрать`
              : "Разбирать нечего: на складе этого нет (валяющееся сперва уберут)",
      );
    }

    const who = r.sides.length ? sideOf(r.item, r.sides) : null;
    const fac = who === null ? null : (meta.factions ?? [])[who];

    // Порог автопродажи (§12.87, §12.88).
    if (r.sale) {
      const saleGate = autoGateHint("sales");
      const keep = saleOf(r.item)?.keep ?? 0;
      // Куда целит правило — это его же поле (§12.115), и от него зависит
      // всё остальное в строке: и глагол, и ворота, и причина отказа.
      // Прицел на разбор законен, только пока дорога туда открыта: правило,
      // поставленное ядром, перебивает всё (оно и есть источник правды), а
      // заготовка выбора при закрытом рецепте гасится — иначе строка говорила
      // бы «разбирать сверх N» о разборе, которого база не умеет.
      const ruleTears = (() => {
        const rule = saleOf(r.item);
        return !!rule && (rule.faction === null || rule.faction === undefined);
      })();
      const tears = ruleTears || (liveTear && tearing(r.item, r.sides));
      // Ворота у адресатов разные, и это не мелочь: разбор — заказ мастерской,
      // значит открывает его технология производства, а не сбыта (§12.93).
      const gate = tears ? autoGateHint("crafting") : saleGate;
      // Куда правило вообще может уйти сейчас: технология плюс место работы.
      // Считаем **обе** дороги, а не только выбранную, потому что от этого
      // зависит, показывать ли строку целиком (см. ниже).
      const canSell = !saleGate && canTrade;
      // Непонятое не разбирают (§12.131) — но **продают**, и потому строка
      // правила остаётся: у неё есть что сказать одной из двух дорог.
      const canScrap =
        known && !autoGateHint("crafting") && canCraft && liveTear;
      if (!numEditing(r.sale.key)) {
        const verb = tears ? "разбирать" : "сбывать";
        r.sale.label.textContent =
          keep > 0 ? `${verb} сверх ${keep}` : `${verb} сверх —`;
      }
      if (r.sale.dest) {
        // Дороги в разбор ещё нет — переключателя тоже: он предлагал бы выбор
        // из одного варианта, а второй его вариант не существует (§12.126).
        // То же с другой стороны (§12.240): сбыт не изучен — выбирать не из чего.
        r.sale.dest.hidden = !liveTear || !!saleGate;
        r.sale.dest.classList.toggle("on", tears);
        // Ворота **другой** стороны: переключение при стоящем правиле — это
        // команда, и ядро откажет ей по своей технологии (§12.93). Пока правила
        // нет, переключать можно всегда: это ещё не решение, а прицел.
        const otherGate = tears ? saleGate : autoGateHint("crafting");
        const stuck = keep > 0 && !!otherGate;
        r.sale.dest.classList.toggle("off", stuck);
        liveTitle(
          r.sale.dest,
          stuck
            ? otherGate
            : tears
              ? `Излишек уходит в мастерскую, на разбор. Клик — отдать его на ` +
                `продажу «${fac?.label ?? "?"}»`
              : `Излишек уходит на продажу «${fac?.label ?? "?"}». Клик — отдать ` +
                `его в мастерскую, на разбор`,
        );
      }
      // Закрыта технология выбранной дороги — число не правится вовсе, а на
      // подписи стоит причина словом: ядро такую команду отклонит (§12.93).
      r.sale.label.classList.toggle("off", !!gate);
      liveTitle(r.sale.label, gate ?? "Клик — ввести число");
      const open = tears ? canScrap : canSell;
      r.sale.line.classList.toggle("on", keep > 0 && open);
      r.sale.line.classList.toggle("off", !open);
      // ⚠️ **Строка прячется, только когда закрыты ОБЕ дороги.** Пряталась она
      // по выбранной — и переключатель адресата убивал сам себя: база без
      // мастерской, клик по `⇄`, строка уходит в `hidden` вместе с кнопкой, и
      // вернуть излишек на продажу больше нечем. Отказ, стирающий орган отказа,
      // — это не «правило пока не работает», а тупик (§12.53, §12.94: «нет
      // мастерской» это решение, к которому игрок целится, и оно остаётся на
      // месте с причиной словом). Ни туда, ни сюда — тогда строки и правда нет:
      // сказать ею нечего.
      r.sale.line.hidden = !canSell && !canScrap;
      liveTitle(
        r.sale.line,
        gate ??
          (tears && !canCraft
            ? "Разбирать негде: мастерской нет"
            : !tears && !canTrade
              ? "Сбывать некуда: торгового поста нет"
              : tears
                ? keep > 0
                  ? `Коты разбирают всё, что на складе сверх ${keep} шт. ` +
                    `(лежащее на полу не в счёт — сперва уберут; надетое не в счёт ` +
                    `вовсе). Клик по числу — ввести другое`
                  : "Отдавать излишек в разбор: всё, что на складе сверх порога, " +
                    "коты сами отнесут в мастерскую"
                : keep > 0
                  ? `Коты продают «${fac?.label ?? "?"}» всё, что на складе сверх ` +
                    `${keep} шт. (лежащее на полу не в счёт — сперва уберут).${
                      posts ? "" : " Но торгового поста ещё нет."
                    } Клик по числу — ввести другое`
                  : "Продавать излишек: всё, что на складе сверх порога, коты " +
                    "отнесут на пост сами"),
      );
    }

    // Тикер (§12.100). Сторона обязательна — без неё торговать нечем, — поэтому
    // у неторгуемого предмета кнопка гаснет классом, а не пропадает: дырка в
    // столбце читается как поломка (§12.53).
    // Весь торговый блок — тикер, сторона, курс и кнопки — прячется вместе с
    // постом: торговать без него нельзя ничем, и шесть строк мёртвых кнопок
    // говорят меньше, чем одна красная строка наверху.
    for (const node of [r.tick, r.side, r.rate, r.sell, r.none])
      if (node) node.hidden = !canTrade;

    const onTicker = tickers.some((t) => t.item === r.item);
    r.tick.classList.toggle("on", onTicker);
    r.tick.classList.toggle("off", !r.sides.length);
    liveTitle(
      r.tick,
      !r.sides.length
        ? `«${name}» не берёт никто — торговать по нему нечем`
        : onTicker
          ? "Убрать из ленты на главном экране"
          : `В ленту: строка встанет на главный экран, и по ней можно будет ` +
            `торговать с «${fac?.label ?? "?"}» в один клик`,
    );

    if (r.side) {
      const one = r.sides.length < 2;
      const label = esc(fac?.label || fac?.id || "—");
      if (r.side.textContent !== label) r.side.textContent = label;
      r.side.classList.toggle("off", one);
      liveTitle(
        r.side,
        one
          ? `Этот товар берёт только «${fac?.label ?? "?"}» — выбирать не из кого`
          : `Торгуем с «${fac?.label ?? "?"}». Клик — другая сторона; порог и ` +
              `тикер переезжают вместе с ней`,
      );
    }

    // Сторона у кнопок сделки — **не своя, а строкина**: её выбирают кликом, и
    // приколоченная в `dataset` при сборке она осталась бы от первой стороны.
    // `syncTradeButtons` читает именно `dataset`, поэтому обновляем перед ним.
    if (who !== null && r.sell) r.sell.dataset.faction = who;

    if (r.rate) {
      const q = quoteOf(who, r.item);
      const only = sellOnly(r.item);
      const html = !q
        ? "—"
        : only
          ? rateText(q, false)
          : `${rateText(q, true)}<span class="ware-sep">·</span>${rateText(q, false)}`;
      if (r.rate.innerHTML !== html) r.rate.innerHTML = html;
      liveTitle(
        r.rate,
        !q
          ? ""
          : only
            ? `Продажа ${q.sell}¤ за штуку · купить нельзя: добывают только коты` +
              (q.next_in > 0
                ? ` · через ${q.next_in} станет ${q.next_sell}¤`
                : "")
            : `Покупка ${q.buy}¤ · продажа ${q.sell}¤ за штуку` +
              (q.next_in > 0
                ? ` · через ${q.next_in} станет ${q.next_buy}¤ / ${q.next_sell}¤`
                : ""),
      );
    }
  }

  // Подпись «×N» у кнопок заказа: она зависит только от зажатого Shift, но
  // кадром её тоже надо освежить — окно могли открыть с уже зажатой клавишей.
  syncCraftSize();

  // Состояние кнопок сделки — общим `syncTradeButtons`: считает его `tradeState`,
  // одно место на окно и на ленту (§12.100).
  syncTradeButtons();

  orderWareRows();
}

// Избранные — наверх, остальные по палитре. Переставляем **узлы**, а не
// разметку: строка переживает переезд вместе со слушателями, набором в поле и
// удержанием кнопки, а `innerHTML` убил бы всё это (§12.84).
//
// Скрытые (§12.418) — после заголовка «Скрытые», тем же списком и тем же
// проходом (§12.201): второй проход спорил бы с первым о порядке каждым кадром.
function orderWareRows() {
  const list = stockWinEl.querySelector(".win-list");
  if (!list) return;
  const sorted = [...wareRows].sort((a, b) => {
    const fa = favorites.includes(a.item) ? 0 : 1;
    const fb = favorites.includes(b.item) ? 0 : 1;
    return fa - fb || a.item - b.item;
  });
  const tucked = sorted.filter((r) => r.tucked);
  const count = tucked.filter((r) => r.shown).length;
  if (hiddenHead) {
    hiddenHead.hidden = count === 0;
    const label = `${hiddenOpen ? "▾" : "▸"} Скрытые · ${count}`;
    if (hiddenHead.textContent !== label) hiddenHead.textContent = label;
  }
  const want = [
    ...sorted.filter((r) => !r.tucked).map((r) => r.row),
    ...(hiddenHead ? [hiddenHead] : []),
    ...tucked.map((r) => r.row),
  ];
  orderChildren(list, want);
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initStock() {
  // Клик по имени в указателе — прокрутка к строке этого предмета. Делегированием
  // и парой `mousedown`/`mouseup`, как всё в окнах (§12.84).
  onPanelClick(stockWinEl, ".win-fresh-go", (b) => {
    const def = Number(b.dataset.def);
    // У ресурса `def` — это сам предмет, у рецепта — рецепт, и строку по нему
    // надо ещё найти (§12.136). Ищем и среди разборов: у `salvage`-рецепта кнопка
    // стоит в строке **входа**, а не выхода (§12.114), и по `keeps` он не
    // нашёлся бы вовсе.
    const has = (list) => list.some((k) => k.def === def);
    const row =
      b.dataset.kind === "item"
        ? wareRows.find((r) => r.item === def)
        : wareRows.find((r) => has(r.keeps) || has(r.salvages));
    row?.row.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}
