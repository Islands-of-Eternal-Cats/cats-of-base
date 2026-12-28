// Общее у окон-реестров: «Только что открылись», витрина, пустая строка.

import { orderChildren } from "../ui/dom.js";
import { newlyOpen } from "../news.js";


// Группа «Только что открылись» — **первой в списке** (§12.120).
//
// Метка у самой строки здесь не работает: тем в поздней партии два десятка, в
// окно помещается десяток, и точка у строки уезжает за пределы вида — раздел
// подсвечен, игрок раскрыл, а внутри ничего не мигает. Значит помечать надо не
// строку, а **место в списке**: идиома та же, что у четырёх групп котов в
// штабе (§12.73).
//
// Переставляем **узлы**, а не разметку, — дословно `orderWareRows`: строка
// переживает переезд вместе со слушателем и подсказкой (§12.84).
//
// Порядок внутри списка задаёт ядро (палитра), поэтому группировать здесь
// можно. В окне «Склад» так делать нельзя: там порядок принадлежит игроку
// (`★`, §12.112), и перетасовка отняла бы у закладки её единственный смысл.
export function orderNewFirst(list, buttons, kind, heads) {
  if (!list) return;
  const fresh = newlyOpen(kind);
  // Строки витрины (§12.137) в эти две группы не идут: их забирает хвост
  // ниже, и не вычти мы их здесь — «Остальное» встало бы заголовком над
  // пустотой. У «Найма» класса `locked` нет вовсе, так что фильтр там ничего
  // не меняет.
  const shown = (b) => !b.hidden && !b.classList.contains("locked");
  // Идущие темы живут **в правой колонке** (`heads.run` есть только у
  // «Науки»): узел переезжает туда целиком, со слушателем и подсказкой
  // (§12.84), а левый список их не называет — иначе `orderChildren` каждой
  // колонки тянул бы узел к себе, и окно перекладывалось бы каждым кадром.
  // Колонка стоит всегда и своей ширины: группа внутри общего списка
  // сдвигала всё под собой на каждом старте и конце темы.
  const isRun = (b) => !!heads.run && b.classList.contains("running");
  if (heads.run) {
    const running = buttons.filter((b) => shown(b) && isRun(b));
    heads.run.empty.hidden = running.length > 0;
    orderChildren(heads.run.col, [heads.run.head, ...running, heads.run.empty]);
  }
  const live = buttons.filter((b, i) => shown(b) && !isRun(b) && fresh.has(i));
  const rest = buttons.filter((b, i) => shown(b) && !isRun(b) && !fresh.has(i));
  const order = [];
  // Заголовков нет, пока нечего отделять: подпись над единственным списком —
  // это шум ровно там, где всё в порядке (§12.73).
  heads.fresh.hidden = !live.length;
  // «Остальное» отделяет что-то от чего-то: без свежих строк отделять нечего,
  // а без обычных — нечего подписывать. Второе условие не теоретическое: в
  // «Науке» бывает ровно одна открытая тема и одна витринная (§12.143), и
  // заголовок вставал над пустотой.
  // У «Науки» (`heads.run`) заголовок стоит при любом непустом списке: справа
  // всегда есть «Сейчас изучаются», и левая колонка без своего заголовка
  // начиналась бы строкой напротив подписи — колонки перекашивало.
  heads.rest.hidden = (!heads.run && !live.length) || !rest.length;
  if (live.length) order.push(heads.fresh, ...live, heads.rest);
  else order.push(heads.fresh, heads.rest);
  order.push(...rest);
  // Витрина и скрытые строки — тем же списком, а не вторым проходом
  // (§12.201): раскладку решает **одно** выражение, потому что `orderChildren`
  // молчит, только когда `want` совпал с детьми **целиком**, — а два прохода
  // спорили друг с другом и перекладывали окно каждые 16 мс.
  order.push(...lockedTail(buttons, heads));
  orderChildren(list, order);
}

// Хвост списка реестра: «пустая» подпись, витрина (§12.137) и скрытые строки.
//
// ⚠️ **Возвращает всех детей, которых не назвали выше, — заголовки в том
// числе** (§12.201). `orderChildren` сверяет `want` с `box.children` и
// сдаётся при первом же несовпадении длин: забытый в `want` заголовок значит
// перекладку списка каждым кадром, то есть мёртвые кнопки в Chrome (§12.84 —
// `mousedown` в один узел, `mouseup` в уже переставленный).
function lockedTail(buttons, heads) {
  const locked = heads.locked
    ? buttons.filter((b) => !b.hidden && b.classList.contains("locked"))
    : [];
  if (heads.locked) heads.locked.hidden = !locked.length;
  return [
    heads.empty,
    ...(heads.locked ? [heads.locked] : []),
    ...locked,
    // Скрытые строки держим в конце: узел остаётся на месте, а прятать его
    // удалением значило бы пересобирать список (§12.118).
    ...buttons.filter((b) => b.hidden),
  ];
}

// Раскладка витрины **без** деления на «только что открылись» — окно
// «Покупка» (§12.150): группа там одна, витринная, и группировать по новизне
// нечего. «Наука» этой функции не зовёт: у неё обе группы разом, и делает их
// `orderNewFirst` одним проходом (§12.201).
//
// Заголовок прячется вместе с пустой группой, как и два других (§12.73):
// подпись над ничем — шум ровно там, где всё в порядке.
export function orderLockedLast(list, buttons, heads) {
  if (!list || !heads?.locked) return;
  const plain = buttons.filter(
    (b) => !b.hidden && !b.classList.contains("locked"),
  );
  // Одним `orderChildren`, как и в «Науке» (§12.201): пока `want` не совпал с
  // детьми целиком, список перекладывается каждым кадром.
  orderChildren(list, [
    heads.fresh,
    heads.rest,
    ...plain,
    ...lockedTail(buttons, heads),
  ]);
}

export function setEmptyLine(heads, buttons, text) {
  const empty = buttons.every((b) => b.hidden);
  if (empty && heads.empty.textContent !== text) heads.empty.textContent = text;
  heads.empty.hidden = !empty;
}

export function mkRegistryHeads(list, locked) {
  const mk = (text, cls) => {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    el.hidden = true;
    list.appendChild(el);
    return el;
  };
  return {
    fresh: mk("Только что открылись", "cat-sub crew-head"),
    rest: mk("Остальное", "cat-sub crew-head"),
    // Пустой список читается как поломка окна, а не как «всё сделано»
    // (§12.79). Дверь к этому моменту уже спрятана (§12.94), так что попасть
    // сюда можно ровно одним путём: последняя строка исчезла, пока окно
    // открыто, — тема доучилась, кандидат нанялся.
    empty: mk("", "cat-sub"),
    // Третья группа есть только у «Науки» (§12.137): темы про артефакт, который
    // уже лежит на складе, а науки для него ещё нет. Внизу и своим заголовком —
    // иначе они оттеснили бы то, за что можно взяться сейчас.
    locked: locked ? mk("Пока не по зубам", "cat-sub crew-head") : null,
  };
}
