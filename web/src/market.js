// Торговля: курс, размер сделки и причины отказа — одни на ленту и на окна.

import {
  fame,
  meta,
  money,
  postFree,
  postLot,
  posts,
  prices,
  sales,
  shiftHeld,
  standing,
  stock,
  stores,
} from "./state.js";
import { liveTitle } from "./ui/livetip.js";

export const tradeButtons = []; // кнопки сделок — гасим, когда все посты заняты (§12.55)

/// Отгружена ли сделка — **одно выражение на всех**, кто про это спрашивает.
///
/// У продажи таймер идёт с той минуты, когда контейнер набит целиком (§12.68),
/// поэтому `left > 0` и значит «уже уехало, ждём расчёта», а не «осталось
/// столько-то». Спрашивают об этом двое — плашка сделки и сводка в шапке окна
/// «Склад» (§12.107), — и второй экземпляр этого сравнения однажды разойдётся с
/// первым: игрок увидит «набирают» в окне и «отгружено» в панели про одну и ту
/// же сделку. Тот же довод, по которому состояние заказа называет одна
/// `craftStateText`.
export function dealIsShipped(d) {
  return d.left > 0;
}

/// Состояние сделки словом. Словарь общий с плашкой (`renderTradePanel`):
/// покупке показывать нечего, кроме того, что она едет, — контейнер набивает
/// продавец, а не коты.
export function dealStateText(d) {
  if (d.buying) return "в пути";
  return dealIsShipped(d) ? "отгружено" : "набирают";
}

/// Курс фракции по предмету — из снапшота, где его посчитало ядро тем же
/// выражением, каким его посчитает заказ (§12.44). Второй арифметики цены в JS
/// быть не должно.
export function quoteOf(faction, item) {
  return prices.find((p) => p.faction === faction && p.item === item);
}

export function dealSize(shift) {
  const lot = postLot > 0 ? postLot : 25;
  return shift ? lot : Math.min(5, lot);
}

// Сколько предмета база вправе выставить на продажу — **то же самое, чем она
// платит** (§12.69): склад минус бронь. Учтённым база распоряжается наружу,
// неучтённое (пол, лапы, ячейки постов) годится только на стройку внутри.
//
// Отсюда и то, что считать здесь нечего: это ровно главное число из шапки, и
// кнопка гаснет тогда же, когда игрок видит в шапке ноль. До §12.69 продажа
// брала откуда угодно, и «сколько можно продать» было третьим смыслом слова
// «есть» — не выводимым ни из одного числа на экране.
function sellableOf(item) {
  const st = stock[item] ?? { stored: 0, booked: 0 };
  return st.stored - st.booked;
}

// Доступность сделки: пост считает ядро, деньги и товар — арифметика над уже
// названными им числами. Причину отказа называем словом: молчащая кнопка
// читается как поломка.
//
// Размер сделки следует за Shift, а не узнаётся в момент клика: кнопка,
// одинаково горящая на пять и на двадцать пять, врёт ровно тогда, когда хватает
// на первое и не хватает на второе.
// Можно ли эту сделку прямо сейчас — и если нет, то почему словом.
//
// **Одно место на оба экрана** (§12.100): кнопки стоят и в окне «Склад», и в
// ленте тикеров, а лента перерисовывается целиком каждым снапшотом, то есть
// своими узлами в `tradeButtons` числиться не может. Разведи эту арифметику по
// двум местам — и один экран однажды покажет живую кнопку, которую фасад
// отклонит (§12.26, §12.53). Пост считает ядро, деньги и товар — арифметика над
// уже названными им числами.
//
// Размер сделки следует за Shift, а не узнаётся в момент клика: кнопка,
// одинаково горящая на пять и на двадцать пять, врёт ровно тогда, когда хватает
// на первое и не хватает на второе.
export function tradeState(fi, ii, buying, qty) {
  const q = quoteOf(fi, ii);
  if (!q || (buying && sellOnly(ii))) return null;
  const unit = buying ? q.buy : q.sell;
  const total = unit * qty;
  const broke = buying && money < total;
  const free = buying ? 0 : sellableOf(ii);
  const empty = !buying && free < qty;
  // Расписание видно вперёд — это и есть разница между планированием и
  // караулом с секундомером (§12.40). В строку оно не идёт (§12.100): там
  // стоит дельта к прошлой фазе, а прогноз распирал бы её.
  const next = buying ? q.next_buy : q.next_sell;
  const ahead =
    q.next_in > 0 && next !== unit
      ? ` · через ${q.next_in} станет ${next}¤`
      : "";
  // Правило автопродажи живёт своей строкой (§12.88), и кнопка «Продать»
  // обязана про него сказать: иначе игрок, у которого излишек уходит сам,
  // ищет причину не там, где принимал решение (§12.64).
  const rule = buying ? null : saleOf(ii);
  const auto = rule
    ? ` · излишек сверх ${rule.keep} уходит «${
        (meta.factions ?? [])[rule.faction]?.label ?? "?"
      }» сам`
    : "";
  // **Ворота на сам товар — первая причина отказа, и только у покупки**
  // (§12.150). Считает их ядро (`unlocked`/`welcome` в строке курса) теми же
  // выражениями, что и `Sim::trade`: второй экземпляр однажды показал бы живой
  // кнопку, которую фасад отклонит (инвариант 14). Стоят они впереди поста и
  // денег намеренно — «постройте пост» бессмысленный совет тому, кому этот
  // товар всё равно не продадут.
  const gate = buying ? offerGate(fi, ii, q) : null;
  const title = gate
    ? gate
    : !posts
      ? "Нужен «Торговый пост»"
      : !postFree
        ? // Ячейка занята либо сделкой, либо непойманным привозом (§12.68):
          // второй случай игрок чинит сам, и сказать об этом надо здесь.
          `Свободных ячеек нет: разгрузите пост или постройте ещё один`
        : broke
          ? `Нужно ${total}¤ за ${qty}, у вас ${money}¤`
          : empty
            ? // Названное число — это «свободно», а не «есть»: под открытой
              // сделкой товар базе уже не принадлежит (§12.50), и без этой
              // оговорки отказ спорит с счётчиком в шапке.
              `Свободно к продаже ${Math.max(0, free)}, нужно ${qty}`
            : `${unit}¤ за штуку · ${qty} шт. = ${total}¤${
                shiftHeld
                  ? ""
                  : ` · Shift — полный контейнер (${dealSize(true)})`
              }${ahead}${auto}`;
  return { q, unit, ready: !gate && postFree > 0 && !broke && !empty, title };
}

// Почему этот товар нельзя купить у этой стороны — словом, или `null`, если
// можно (§12.150).
//
// Ворота считает ядро и везёт их в строке курса; здесь только слова, ровно как
// `trustGap` даёт слова к `welcome` у заказа и кандидата (§12.24). Числа порога
// живут в `meta.factions[*].prices` — той же палитре, из которой `sidesOf`
// узнаёт, кто чем торгует.
function offerGate(faction, item, q) {
  if (!q || (q.unlocked && q.welcome)) return null;
  const line = priceLine(faction, item);
  if (!q.unlocked) {
    const want = line?.requires ?? 0;
    return `Известности не хватает: нужно ${want}, у вас ${fame}`;
  }
  return trustGap(line?.needs) ?? "С вами об этом ещё не говорят";
}

// Строка прайса из палитры: пороги ворот и расписание, как их записал рулсет.
//
// `prices` у фракции приезжает `Map`, а не объектом — та же идиома, что у цены
// и добычи (см. `costChips`): `Object.entries` на нём молча вернёт пусто, и
// причина отказа осталась бы без числа.
function priceLine(faction, item) {
  const prices = (meta.factions ?? [])[faction]?.prices;
  const id = (meta.items ?? [])[item]?.id;
  if (!prices || !id) return null;
  return prices instanceof Map ? prices.get(id) : prices[id];
}

// Кнопки сделок в окне «Склад»: состояние на них наводит `tradeState`, а сам
// список узлов живёт, пока окно открыто (§12.100).
export function syncTradeButtons() {
  const qty = dealSize(shiftHeld);
  for (const b of tradeButtons) {
    const fi = Number(b.dataset.faction);
    const ii = Number(b.dataset.item);
    const buying = !!b.dataset.buying;
    const st = tradeState(fi, ii, buying, qty);
    if (!st) continue;
    // ⚠️ Гасим **классом**, а не `disabled` (§12.53, §12.71): по выключенному
    // элементу браузер не шлёт событий мыши, и причина отказа, которую только
    // что посчитал `tradeState`, не показалась бы **никогда**. До §12.100 эти
    // кнопки стояли в тулбаре и гасились `disabled` — то есть молчали ровно
    // тогда, когда игроку и надо было объяснить, почему сделка не идёт.
    b.classList.toggle("off", !st.ready);
    b.classList.toggle("on", st.ready);
    const size = b.querySelector(".qty");
    if (size) {
      size.textContent = `×${qty}`;
      size.classList.toggle("big", shiftHeld);
    }
    liveTitle(b, st.title);
  }
}

// Курс словом: число и то, куда оно шагнуло с прошлой фазы (§12.100).
//
// Дельта, а не прогноз вперёд: строка одна, и «через 240 станет 7¤» её
// распирает. Прогноз при этом не потерян — он в подсказке кнопки (`tradeState`),
// там же, где жил и до §12.100.
export function rateText(q, buying) {
  if (!q) return "—";
  const now = buying ? q.buy : q.sell;
  const was = buying ? q.prev_buy : q.prev_sell;
  // `next_in === 0` — расписание не меняется вовсе: сравнивать не с чем, и
  // стрелка обещала бы движение, которого не будет.
  if (!q.next_in || was === now) return `${now}¤`;
  const up = now > was;
  return `${now}¤ <i class="delta ${up ? "up" : "down"}">${up ? "▲+" : "▼−"}${Math.abs(now - was)}</i>`;
}

// Чего не хватает складу на этот набор — и что с этим делать (§12.53).
//
// «На складе нечем заплатить» звучит издевательски, когда нужное лежит кучей в
// двух шагах: платит склад (§12.24), а игрок видит базу целиком. Поэтому отказ
// называет и то, сколько есть, и то, сколько валяется мимо склада. Числа —
// из снапшота, считает их ядро.
//
// ⚠️ **Совет при этом различает «склада нет» и «лежит не там»** (§12.215): со
// §12.215 партия начинается без единой складской клетки, и «уберите на склад»
// звало бы убрать туда, чего нет, — то есть было бы отказом без выхода. Это та
// же развилка, что у лабораторий (§12.124, §12.132): первое чинится стройкой,
// второе ожиданием уборки. Счёт складов приходит из ядра (`stores`), как
// `shops` и `posts`, — по карте в JS его не пересчитывают.
export function payHint(cost) {
  const entries =
    cost instanceof Map ? [...cost.entries()] : Object.entries(cost ?? {});
  const items = meta.items ?? [];
  const short = [];
  for (const [id, need] of entries) {
    const i = items.findIndex((it) => it.id === id);
    const st = stock[i] ?? { stored: 0, loose: 0, booked: 0 };
    const free = Math.max(0, st.stored - st.booked);
    if (free >= need) continue;
    const tail = st.loose
      ? `, ещё ${st.loose} валяется — ` +
        (stores > 0 ? "уберите на склад" : "постройте склад, и коты уберут")
      : "";
    short.push(`${items[i]?.label || id} ${free} из ${need}${tail}`);
  }
  return short.join(" · ");
}

// Действующее правило по предмету — из снапшота (§12.88). Правило одно, и
// адресат приезжает вместе с числом: второго источника ни того, ни другого
// в JS быть не должно. `faction: null` значит «в разбор» (§12.115).
export function saleOf(item) {
  return sales.find((s) => s.item === item);
}

/// Кто из фракций не доверяет базе настолько, чтобы дать этот заказ, — и
/// насколько не хватает. Само «дают или нет» решает ядро (`welcome`); здесь
/// только слова для игрока: молчащая кнопка читается как поломка (§12.24).
export function trustGap(needs) {
  const b = trustBlocker(needs);
  if (!b) return null;
  const f = (meta.factions ?? [])[b.faction];
  return `${f?.label || f?.id} вам не доверяет: нужно ${b.want}, у вас ${b.have}`;
}

// Первая фракция, чьего доверия не хватает, числами: `trustGap` пишет из неё
// фразу, а окно «Найм» группирует по ней кандидатов (§12.473). Само «дают или
// нет» по-прежнему решает ядро (`welcome`) — здесь только **кто** и **сколько**.
export function trustBlocker(needs) {
  const factions = meta.factions ?? [];
  // `BTreeMap` из рулсета приезжает сюда как `Map`, а не как объект — тот же
  // случай, что у цены и добычи (см. `costChips`). `Object.entries` на нём молча
  // вернул бы пусто, и отказ остался бы без причины.
  const entries =
    needs instanceof Map ? [...needs.entries()] : Object.entries(needs ?? {});
  for (const [id, want] of entries) {
    const i = factions.findIndex((f) => f.id === id);
    if (i < 0) continue;
    const have = standing[i] ?? 0;
    if (have < want) return { faction: i, want, have };
  }
  return null;
}

// Стороны, которые вообще торгуют этим предметом. Из палитры, а не из снапшота:
// окно может открыться раньше первого курса, а прайс — контент (см. `costChips`,
// `prices` приезжает `Map`).
// Уникальный продукт (§12.416): его добывают коты базы, а снаружи только
// берут — строки покупки у него нет ни в окне, ни в ленте. Флаг контента из
// палитры, как и сам прайс (`sidesOf`); `quote` в ядре отказывает по нему же.
export function sellOnly(item) {
  return !!(meta.items ?? [])[item]?.unique;
}

export function sidesOf(item) {
  const id = (meta.items ?? [])[item]?.id;
  return (meta.factions ?? [])
    .map((fac, fi) => ({ fac, fi }))
    .filter(({ fac }) => {
      const list =
        fac.prices instanceof Map
          ? [...fac.prices.keys()]
          : Object.keys(fac.prices ?? {});
      return list.includes(id);
    })
    .map(({ fi }) => fi);
}
