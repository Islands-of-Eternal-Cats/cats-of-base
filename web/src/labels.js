// Чем что зовётся и открыто ли оно: подписи палитр и причины словом. Только
// чтение `meta` и снимка — ни узлов, ни команд.

import { autoOpen, lastSnap, meta, nodes, stock } from "./state.js";
import { esc, plural, signed } from "./ui/text.js";
import { mapCells } from "./state.js";

// Есть ли на базе рация, за которой дежурить есть зачем (§12.285): радист
// отряда садится за любую. Считает ядро (`radio_ready`, §12.477) тем же
// выражением, каким зов решает, звать ли радиста.
export const radioOnBase = () => !!lastSnap?.radio_ready;

// Радист есть, а рации нет (§12.477): сесть ему некуда, отряды уходят без
// связи. Стройку называем, только когда рация открыта в палитре (§12.126).
export function noRadioWhy() {
  if (radioOnBase()) return "";
  const i = (meta?.palette ?? []).findIndex((d) => d?.relay && d.comms > 0);
  const name = i >= 0 ? meta.palette[i].label || meta.palette[i].id : "рация";
  return i >= 0 && (lastSnap?.tiles_open ?? [])[i] !== false
    ? `рации на базе нет — отряды уходят без связи. Поставьте «${name}»`
    : "рации на базе нет — отряды уходят без связи";
}

// Как правило зовётся на экране. Подача, а не механика, поэтому живёт в виде
// (§12.46): ядро о словах не знает, оно возит ключ.
export const AUTO_LABEL = {
  crafting: "запас в мастерской",
  sales: "сбыт излишков",
  raids: "автовылазки",
  study: "учёба в простое",
  tidy: "автоуборка",
};

// Сколько лежит на глаз (§12.698): номер слова даёт ядро (`UnitRules::amount`).
const AMOUNT_WORDS = ["пусто", "единицы", "мало", "средне", "много", "очень много"];
export const amountWord = (k) =>
  AMOUNT_WORDS[Math.min(k ?? 0, AMOUNT_WORDS.length - 1)];

// Границы слов — для подсказки и справочника.
export function amountLegend() {
  const tops = meta?.amounts ?? [];
  if (!tops.length) return "";
  return [
    ...tops.map((n, k) => `${amountWord(k + 1)} — до ${n}`),
    `${amountWord(tops.length + 1)} — больше ${tops[tops.length - 1]}`,
  ].join(", ");
}

// Что отряд унесёт оттуда, где добычу видно на глаз (`missions::Grab`).
export const haulWords = (h) =>
  h?.all ? "всё, что лежит" : h?.most > 0 ? `до ${h.most} шт.` : "ничего";

// Ключ правила по индексу палитры. ⚠️ **Порядок приезжает из ядра**
// (`AutoRules::gates`, §12.202) и здесь не переписан: по нему же считается
// `def` новости, и второй список из трёх строк увёл бы клик не в ту дверь.
export function autoKind(def) {
  return (meta?.auto_gates ?? [])[def]?.kind ?? "";
}

// Отказ ворот автоматики словом (§12.53): «нужна какая-то наука» не говорит
// ничего, поэтому называем тему по имени. `null` — ворота открыты.
export function autoGateHint(kind) {
  if (autoOpen[kind]) return null;
  const name = (meta?.auto_gates ?? []).find((g) => g.kind === kind)?.tech;
  return name ? `Нужно исследование «${name}»` : "Нужно исследование";
}

// Постройки, которые в рулсете есть, но игроку пока не показываются.
//
// Это **не** ворота (§12.27) и **не** `internal` (§12.163): первые про «сначала
// другое», вторые про «никогда», а здесь третий случай — механика недоделана.
// Список пуст с §12.277: рация ускоряет дорогу отряда, и радист у неё — решение
// игрока, так что предлагать её есть зачем.
//
// **Список в коде, а не в рулсете, намеренно.** Механизм спрятать тайл контентом
// есть (`tech`, §12.126), но отпечаток рулсета хеширует YAML байт в байт
// (`save::fingerprint`), и правка контента ради временного скрытия стёрла бы
// игроку автосейв. Спрятать снова — дописать `id` в список.
export const HIDDEN_TILES = new Set([]);

/// Номер суток, считая с первых. Ноль в `meta.day` = календаря нет.
export function dayOf(tick) {
  const len = meta?.day ?? 0;
  return len > 0 ? Math.floor(tick / len) + 1 : 0;
}

/// «2 дня», «5 дней», «21 день» — без этого записка читается как машинный лог.
export function days(n) {
  return plural(n, "день", "дня", "дней");
}

// Пояснения к занятию, которые сама строка не несёт (§12.328): ключ — `e.job`.
export const JOB_TIPS = {
  nap: "Выспался и добирает бодрость, пока нечем заняться: поднимется на первую же работу или приказ",
};

// Что за тайл стоит на клетке (по палитре), или `null` на пустоте.
export function tileDefAt(x, y) {
  if (!meta || !mapCells) return null;
  const t = mapCells[y * meta.width + x];
  return t >= 0 ? meta.palette[t] : null;
}

// Кого ждёт приписанный ученик (§12.344): учителю не прийти — причина словом,
// одна на все места, где о ней говорят (карточка парты, «Личное дело», список
// слота). Тег и имя считает ядро (`skills::tutor_for`); пусто — ждать не надо.
const TUTOR_GONE = {
  field: (n) => `${n} в поле`,
  squad: (n) => `${n} в деле с отрядом`,
  radio: (n) => `${n} у рации`,
  class: (n) => `${n} учит другой класс`,
  // С §12.345 ученик не ждёт за партой и короткого перерыва учителя.
  heal: (n) => `${n} ранен`,
  sleep: (n) => `${n} спит`,
  // Учитель сам сидит учеником на идущем уроке (§12.347).
  lesson: (n) => `${n} сам учится`,
  busy: (n) => `${n} занят, скоро освободится`,
};

export function tutorWaitWord(e) {
  if (!e?.learn.tutor_wait) return "";
  if (e.learn.tutor_wait === "none") return "ждёт учителя: учить некому";
  const say = TUTOR_GONE[e.learn.tutor_wait];
  return say
    ? `ждёт учителя: ${say(esc(e.learn.tutor_name ?? ""))}`
    : "ждёт учителя";
}

// Свои шкалы кота (§12.634): имя, цвет и слова — из палитры `meters`, пустое слово
// заменяет общее. Ветки по имени шкалы здесь не заводить.
export function meterLabel(i) {
  const m = (meta?.meters ?? [])[i];
  return m?.label || m?.id || "?";
}

export function meterWord(i, word) {
  const own = (meta?.meters ?? [])[i]?.look?.[word];
  if (own) return own;
  return {
    low: "мало: пойдёт восполнить",
    empty: "пусто",
  }[word];
}

// Действия на месте (§12.640): слова несёт палитра `actions`, ветки по имени действия
// здесь не заводить. Шкалу там зовут по `id`: своя — из палитры, общих три.
const SCALE_LABEL = {
  energy: "Бодрость",
  food: "Сытость",
  health: "Здоровье",
};

function scaleLabel(id) {
  if (SCALE_LABEL[id]) return SCALE_LABEL[id];
  return meterLabel((meta?.meters ?? []).findIndex((m) => m.id === id));
}

export const actionWord = (def, going) => {
  const look = (meta?.actions ?? [])[def]?.look;
  return (going ? look?.going : look?.doing) || "занят";
};

/// Что делают на этом тайле — по строке на действие: «восполняет: Мана».
export function tileActions(id) {
  return (meta?.actions ?? [])
    .filter((a) => a.tile === id)
    .map((a) => {
      const named = (up) =>
        [...a.scales]
          .filter(([, s]) => s.tick > 0 === up)
          .map(([scale]) => scaleLabel(scale))
          .join(", ");
      const costs = named(false);
      return `восполняет: ${named(true)}${costs ? ` · тратит: ${costs}` : ""}`;
    });
}

// Набор `{шкала: число}` из палитры — парами «номер, число».
export const meterCounts = (set) =>
  (meta?.meters ?? [])
    .map((m, i) => [i, set instanceof Map ? set.get(m.id) : set?.[m.id]])
    .filter(([, n]) => n > 0);

// Рецепт и тема — по индексу палитры, как предмет: их `def` в снапшоте это
// номер записи, а не имя (в отличие от технологии).
export function recipeLabel(def) {
  const d = (meta.recipes ?? [])[def];
  return d?.label || d?.id || "?";
}

// Имя группы по её адресу (§12.300; номер, если имени игрок не дал, — решает
// ядро). Пустая строка: кот ни в чьей группе не числится (`-1, -1`). Отсекать
// минус нельзя: адрес группы с §12.469 — ключ `(TEAM_X, номер)`, а не клетка.
export function nodeNameAt(x, y) {
  return (
    (lastSnap?.nodes ?? []).find((o) => o.x === x && o.y === y)?.name ?? ""
  );
}

// Надетое: снаряжение молча прибавляет отряду силы, и без этой строки игрок не
// свяжет пропавший со склада комбинезон с выросшим прогнозом вылазки (§12.29).
// Пустой комплект показываем тоже — иначе непонятно, что он бывает.
export function gearLine(e) {
  const gear = e.outfit.worn ?? [];
  const force = gear.reduce(
    (sum, i) => sum + ((meta.items ?? [])[i]?.force ?? 0),
    0,
  );
  return gear.length
    ? `надето: ${gear.map((i) => esc(itemLabel(i))).join(" · ")} (${signed(force)} к силе)`
    : "не экипирован";
}

// Груз по местам (§12.660): лапы и карманы каждой вещи раскладывает ядро (`load.held`,
// `load.stuffed`), здесь только слова: рюкзак зовётся собой, карманы одежды — карманами.
export function loadPlaces(e) {
  const { paws, held = [], stuffed = [] } = e.load;
  const sum = (list) => list.reduce((n, [, c]) => n + c, 0);
  return [
    { label: "Лапы", list: held, n: sum(held), max: paws },
    ...stuffed.map(([item, max, list]) => ({
      label: meta.items?.[item]?.slot === "back" ? "Рюкзак" : "Карманы",
      list,
      n: sum(list),
      max,
      // Все места отведены под припасы (§12.665).
      full: max <= 0,
    })),
  ];
}

// Что в лапах и карманах одной строкой. Строка остаётся в панели, и `jobLabel` её не заменяет: «несёт
// Лом» он говорит только пока `job === "haul"`, а груз задачу переживает —
// усталость и рана отпускают кота вместе с ношей (§12.106), роняет её только
// заявка на вылазку (§12.38). У спящего с ломом в лапах панель иначе не
// сказала бы ничего, а лом при этом числится «валяющимся» в шапке.
export function pawsLine(e) {
  return loadPlaces(e)
    .filter((p) => !p.full)
    .map(({ label, list, n, max }) => {
      const what = list.map(([i]) => esc(itemLabel(i))).join(", ");
      return `${label.toLowerCase()} ${n}${max > 0 ? `/${max}` : ""}${what ? ` ${what}` : ""}`;
    })
    .join(" · ");
}

// Название вылазки по индексу палитры — панели узла и миссии говорят о ней
// одним и тем же словом.
// Разведка — обязанность без заказа (`DutySnap::SCOUT`, §12.675).
export const SCOUT = -1;
export const dutyLabel = (def) =>
  def === SCOUT ? "Разведка" : missionLabel(def);

export function missionLabel(def) {
  // Полевой отряд без заказа (§12.498): `def` −1.
  if (def < 0) return "снаружи";
  const d = (meta.missions ?? [])[def];
  return d?.label || d?.id || "вылазка";
}

export function itemLabel(item) {
  const def = (meta.items ?? [])[item];
  return def?.label || def?.id || "?";
}

// Имя предмета **для незнакомого игроку места** (§12.131): того, чего база ни
// разу не видела, зовём «??».
//
// Это не скрытие, а недосказанность, и разница принципиальна. Карточка вылазки
// по-прежнему говорит, что добыча будет и сколько её, — отказа без причины тут
// нет (§12.53); она лишь не называет вещь, которой игрок ещё не встречал.
// Назови — и первое знакомство случилось бы в таблице заказов, а не в момент,
// когда кот принёс это к шлюзу.
//
// Считает «видели» ядро (`stock[i].seen`), как и везде: в снимке нет истории.
export function itemName(item) {
  return (stock[item] ?? {}).seen ? itemLabel(item) : "??";
}

// Имя предмета так, как его знает база (§12.131), — то же самое, что стоит
// строкой в окне «Склад»: не видели вовсе — «??», видели, но не поняли —
// «Ткань(?)». Обе шкалы ортогональны, и обе называются словом, а не пустотой.
//
// Нужно это везде, где предмет назван **до** того, как игрок с ним познакомился,
// — а «Даёт: …» у темы ровно такое место: «Вскрыть комбинезон» обещает ткань
// той базе, которая про ткань ещё ничего не знает, и голое «Ткань ×2» выдавало
// бы название вперёд самого вскрытия. Второй экземпляр этой арифметики заводить
// нельзя: строка окна и строка темы обязаны звать вещь одинаково.
export function itemKnownName(item) {
  const st = stock[item] ?? {};
  if (!st.seen) return "??";
  return st.understood === false ? `${itemLabel(item)}(?)` : itemLabel(item);
}

export function perkLabel(id) {
  const def = (meta.perks ?? []).find((p) => p.id === id);
  return def?.label || id;
}

export function skillLabel(id) {
  const def = (meta.skills ?? []).find((s) => s.id === id);
  return def?.label || id;
}

// Врождённые параметры кандидата словами: «Ум 4 · Реакция 9 · Выносливость 6».
// serde-wasm-bindgen отдаёт отображение из YAML настоящим `Map`, как и цену.
export function statsHint(stats) {
  const entries =
    stats instanceof Map ? [...stats.entries()] : Object.entries(stats ?? {});
  if (!entries.length) return "";
  return (meta.stats ?? [])
    .map((st) => {
      const found = entries.find(([id]) => id === st.id);
      return found ? `${st.label || st.id} ${found[1]}` : "";
    })
    .filter(Boolean)
    .join(" · ");
}

// Узел связи в этой клетке — или `null`. Список приходит из ядра (§12.61):
// второй экземпляр правила «где узлы» в JS однажды разойдётся с картой.
//
// Отряд живёт за столом из восьми мест (§12.279), а адресуется первым из них:
// клик по любому стулу находит его по `seats`, которые тоже считает ядро.
export function nodeAt(tx, ty) {
  return (
    (nodes ?? []).find(
      (n) =>
        (n.x === tx && n.y === ty) ||
        (n.seats ?? []).some(([sx, sy]) => sx === tx && sy === ty),
    ) ?? null
  );
}

// Сидит ли кот за партой как ученик — учится или ждёт учителя (§12.258).
// Одно выражение на все места, где спрашивают «кто за этой партой»: занята
// парта одинаково, есть учитель или нет.
export function atStudy(e) {
  return e.job === "study" || e.job === "wait_teacher";
}

// Закрыта ли ещё сама постройка, в которой работает механика за дверью
// (§12.211, §12.213). Ворота берём **у тайла** (`tiles_open`, §12.210), а не
// переписываем его условие: их считает ядро одним выражением, и второй
// экземпляр разошёлся бы с палитрой на первой же правке контента.
//
// Одно выражение на обе двери намеренно: правило у них общее, а не два похожих
// частных случая, — «Наука» стоит за лабораторией, «Покупка» за торговым
// постом, и обе прячутся ровно до той минуты, пока игра о своей постройке
// молчит.
export function doorTileClosed(snap, has) {
  const def = (meta.palette ?? []).findIndex(has);
  return def >= 0 && (snap.tiles_open ?? [])[def] === false;
}

// Стояла ли такая постройка на карте хоть раз — журнал застройки ядра
// (`tiles_built`, §12.220), монотонный: снос двери и статьи не прячет.
export function tileEverBuilt(snap, has) {
  const def = (meta?.palette ?? []).findIndex(has);
  return def >= 0 && !!(snap.tiles_built ?? [])[def];
}

// Чья внутренность этот тайл (§12.358): штамп без своей технологии, в чьей
// форме он стоит, — то же правило, каким «Открывает:» темы называет объект
// вместо его клеток (§12.287). Не внутренний тайл или ничей — `-1`.
export function structOfTile(def) {
  const pal = meta?.palette ?? [];
  if (!pal[def]?.internal) return -1;
  return (meta?.structures ?? []).findIndex(
    (d) => !d.tech && (d.shapes?.[0] ?? []).some(([, , ti]) => ti === def),
  );
}

// Как фракция зовётся — **по `id`**, а не по индексу: у заказа стороны названы
// строками (`patron`, `against`), а в снимке репутация едет числами в порядке
// палитры, и путать эти два адреса нельзя. Одно выражение на карточку заказа и
// на справочник (§12.204).
export function factionName(id) {
  const f = (meta?.factions ?? []).find((v) => v.id === id);
  return f?.label || id || "";
}

export function topicLabel(def) {
  const d = (meta.research ?? [])[def];
  return d?.label || d?.id || "?";
}

export function techLabel(id) {
  const def = (meta.research ?? []).find((r) => r.id === id);
  return def?.label || id;
}
