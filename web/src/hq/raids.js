// Вылазка словами: как зовётся, кто ведёт, на какой стадии, чьё правило.

import {
  exits,
  gates,
  lastSnap,
  meta,
  missionsOut,
  nodes,
  raids,
  wounded,
} from "../state.js";
import {
  itemLabel,
  missionLabel,
  nodeAt,
  radioOnBase,
  structOfTile,
} from "../labels.js";
import { orders } from "../state.js";
import {
  autoOutSeen,
  lead,
  mapGo,
  mapHome,
  mapPick,
  mapSpot,
  NEARBY_X,
  NEARBY_Y,
  nearbyPick,
  raidShared,
} from "./state.js";
import { lairAt, lairLabel, siteLabel } from "./places.js";
import { tripFold } from "./roster.js";

// Вылазка, которую кот сейчас собирает: боец — по составу, радист — по столу
// своей приписки (§12.285).
function squadMissionOf(e) {
  return (lastSnap?.missions ?? []).find(
    (m) =>
      (m.squad ?? []).includes(e.id) ||
      (e.job === "brief" && m.x === e.post_x && m.y === e.post_y),
  );
}

// Вылазка, которую дежурный подхватил уже в поле (§12.515): ключ — `pick_x/y`.
function pickedRaidOf(e) {
  if (!e || e.pick_x === -1) return null;
  return (lastSnap?.missions ?? []).find(
    (m) => m.x === e.pick_x && m.y === e.pick_y,
  );
}

// Вылазка, которую дежурный ведёт (§12.517): с самого начала (`post_lent`) или
// подхватив в поле. Приписанный к отряду радист сюда не входит — он стоит в
// самом отряде.
export function ledRaidOf(e) {
  if (e?.post_lent)
    return (lastSnap?.missions ?? []).find(
      (m) => m.x === e.post_x && m.y === e.post_y,
    );
  return pickedRaidOf(e);
}

// Имя вылазки: её отряд, а у свободных котов имени нет — тогда заказ.
export function raidName(m) {
  return nodeAt(m.x, m.y) ? raidHead(m).name : missionLabel(m.def);
}

// Чем кот занят — словами. Ключ считает ядро (`Busy::job`), текст живёт здесь,
// как подписи тайлов и навыков: симуляция знает задачи, а не язык (§12.41).
//
// У каждой задачи две формулировки — «идёт» и «делает», и различает их маршрут.
// Без этого панель врала бы ровно в тот момент, когда игрок в неё смотрит:
// «лечит раненого» о коте, который только вышел с другого конца базы.
export function jobLabel(e) {
  const going = !!e.moving;
  switch (e.job) {
    // Ушедшего с базы объясняют отдельные строки: «на вылазке» и «в плену» —
    // разные решения игрока, а не одно состояние (§12.40).
    case "away":
      return "";
    case "heal":
      return going ? "идёт в лазарет" : "лежит: раны заживают";
    case "eat":
      return going ? "идёт есть" : "ест";
    // Приказ спящего не поднимает, пока включено «Беречь себя» (§12.51), — и
    // молчать об этом нельзя: игрок только что кликнул, а кот не двинулся.
    // Знание тут местное, из тех же `orders`, которыми рисуется метка цели:
    // ядру про «кому уже приказали» рассказывать нечего (§12.41).
    case "rest":
      if (going) return "идёт спать";
      return orders.has(e.id) ? "спит: приказ подождёт" : "спит";
    // Дремота — не сон: кот выспался до потолка места и добирает бодрость, пока
    // базе нечем его занять (§12.52). Поднимает его что угодно, и сказать это
    // надо прямо: иначе «спит» и «дремлет» игрок прочтёт одинаково и решит, что
    // приказ то работает, то нет.
    //
    // С §12.328 «поднимется сразу» — подсказкой, а не текстом: это урок на один
    // раз, а строка стоит у кота всю его дремоту. Словом остаётся «дремлет» —
    // оно и отличает её от «спит»; подсказку вешают те, кто строку рисует
    // (`JOB_TIPS`).
    case "nap":
      return "дремлет";
    case "treat":
      return going ? "идёт к раненому" : "лечит раненого";
    case "equip":
      return going ? "идёт за снаряжением" : "снаряжается";
    // Боец отряда (§12.337): что он делает, зависит от стадии сбора, а не от
    // задачи — задача у него одна (`Squad`) от «Отправить» до шлюза. Стадию
    // везёт вылазка (`briefing`, `march`), вид её только называет. До §12.337
    // бойцы за столом «ждали отряд» весь брифинг, а радист рядом его слушал.
    case "squad":
    // Радист на брифинге своего отряда (§12.286): стул за столом, а не рация, —
    // и слова у него те же, что у бойцов рядом: одна ветка на обоих.
    case "brief": {
      const m = squadMissionOf(e);
      if (going) return m?.march ? "идёт к шлюзу" : "идёт к столу";
      return m?.briefing ? "слушает брифинг" : "ждёт отряд";
    }
    case "haul":
      return e.carrying > 0
        ? `несёт ${itemLabel(e.carrying_item)}`
        : "идёт за грузом";
    case "research":
      return going ? "идёт в лабораторию" : "исследует";
    case "craft":
      return going ? "идёт в мастерскую" : "работает в мастерской";
    case "study":
      return going ? "идёт к парте" : "учится";
    // Учитель и ученик без учителя (§12.258): оба слова считает ядро —
    // вывести их из клетки в JS значило бы повторить правило пары «парта —
    // место учителя» вторым экземпляром.
    case "teach":
      return going ? "идёт учить" : "учит";
    case "wait_teacher":
      return "ждёт учителя";
    case "wait_pupil":
      return "ждёт ученика";
    case "relay": {
      // Дежурный под шапкой вылазки не стоит (§12.517), и какую группу он
      // ведёт, говорит только это слово.
      if (going) return "идёт к рации";
      const m = ledRaidOf(e);
      if (!m) return "держит связь с отрядом";
      // За рацию он садится ещё на брифинге (§12.519): вести пока некого.
      return `${m.away ? "ведёт" : "поведёт"}: ${raidName(m)}`;
    }
    case "build":
      return going ? "идёт на площадку" : "строит";
    case "demolish":
      return going ? "идёт разбирать" : "разбирает";
    // Приказ без маршрута — это и есть `stuck`, и он подписан отдельно.
    case "order":
      return going ? "идёт по приказу" : "";
    default:
      return "без дела";
  }
}

// Уровень «Связи» кота и подпись навыка (§12.330).
export function relayLevel(e) {
  const si = (meta.skills ?? []).findIndex((d) => d.id === "relay");
  return {
    lvl: si >= 0 ? (e.skills?.[si]?.level ?? 0) : 0,
    name: (meta.skills ?? [])[si]?.label || "Связь",
  };
}

// Ключ занятости заказа (§12.315): у зачистки — заказ и гекс-цель (§12.495,
// ключ `spot` из ядра), у прочих — один заказ. Тот же ключ, каким ядро
// (`mission_on`) отклонит заявку.
export function raidKey(def, site) {
  return aimedRaid(def) ? `${def}@${site}` : `${def}`;
}

// Заказ, чью цель — гекс — выбирают на карте: зачистка очага (§12.495) или
// логово рейдеров (§12.552). Зеркало `MissionRule::targeted`.
export function aimedRaid(def) {
  const m = meta?.missions?.[def];
  return !!(m?.cleanses || m?.hunts);
}

/// Сюжетный выход (`auto` у заказа, §12.435) — **сцена, а не вылазка**
/// (§12.490): решения в нём нет (уходит сам, один кот, без риска), и полоса
/// «осталось 7 · работают» обещала механику, к которой игроку нечего
/// приложить. Ядро ведёт его обычной миссией, а вид прячет из панели
/// «Вылазки» и из штаба: игрок смотрит, как кот выходит, на карте, а
/// вернувшись, кот докладывает (§12.436).
export function sceneRaid(m) {
  return !!meta?.missions?.[m?.def]?.auto;
}

/// Слово по тегу стадии из ядра (§12.168). Тегов три, и больше их не станет
/// без правки `missions::field_phase`: словарь закрыт с обеих сторон, поэтому запись
/// без пары здесь заметна сразу.
export const RAID_PHASE = {
  travel: "в пути",
  work: "работают",
  back: "возвращаются",
};

// Кто ведёт вылазку (§12.469): отряд по имени первой группы; правило
// и клик в штаб — у ведущего отряда, а у вылазки без отрядов — по её ключу.
export function raidHead(m) {
  const lead = nodeAt(m.x, m.y);
  const teams = [
    lead,
    ...(m.joined ?? []).map(([x, y]) => nodeAt(x, y)),
  ].filter(Boolean);
  // Имя отряду даёт первая группа, прочие — числом: «Лисы +2» (§12.524).
  const [first] = teams;
  const own = new Set(first?.crew ?? []);
  const more = (m.squad ?? []).filter((id) => !own.has(id)).length;
  const name = first
    ? first.name + (more ? ` +${more}` : "")
    : (m.squad ?? []).join(", ") || "Вылазка";
  return {
    name,
    x: lead ? lead.x : NEARBY_X,
    y: lead ? lead.y : NEARBY_Y,
    auto: ruleOfRaid(m)?.def ?? -1,
    crew: m.squad ?? [],
  };
}

/// Какой долей резать `MissionSnap::loot`: отработавший отряд несёт готовое —
/// доля в нём уже сосчитана ядром (§12.546).
export function lootShare(m) {
  return m.phase === "back" ? 100 : m.share;
}

/// Карты в штабе ещё нет (§12.435, §12.436): снаружи никто не был — или
/// сюжетный выход ещё идёт. Второе не лишнее: осмотр засчитывается на конце
/// работы (§12.244), и в кадр между ним и возвращением карта вспыхивала бы
/// раньше доклада.
export function mapUnmet() {
  return lastSnap?.home_met === false || (autoOutSeen?.size ?? 0) > 0;
}

// Отряд на работающем правиле автовылазки (§12.400, §12.438) — расписан, а не
// свободен: в штабе он не выбирается вовсе. Выбрать отряд значит собраться
// его куда-то отправить, а на чужой заказ ядро его не отпустит
// (`AutoRaids::of`); свой заказ правило водит само. Либо правило, либо
// ручная отправка: вернуть отряд в руки — × в его строке правила (паузы у
// правила с §12.440 нет).
export function squadRuled(n) {
  return !!n && n.auto >= 0;
}

// Слушает ли вылазка приказы снаружи (§12.531): и полевая, и с приказом
// «выполни и вернись» — в пути и на дороге домой. Решает ядро: у собирающихся,
// работающих с базы, на автоправиле и у «Пошарить рядом» поля нет
// (`MissionSnap::field`).
export const ORDERS_TIP =
  "Отряд слушает приказы: клик — выбрать, дальше гекс или участок на карте";

export const takesOrders = (m) => !!m?.field;

// Отряды на автоповторе (§12.525) — список ядра. Ищут правило по группе, по
// свободному коту и по идущей вылазке: у отряда без групп другого адреса нет.
export const rulesOf = () => lastSnap?.rules ?? [];

export function ruleOfNode(n) {
  return n
    ? rulesOf().find((r) => r.teams.some(([x, y]) => x === n.x && y === n.y))
    : undefined;
}

export const ruleOfCat = (id) => rulesOf().find((r) => r.units.includes(id));

export function ruleOfRaid(m) {
  return rulesOf().find(
    (r) =>
      r.teams.some(([x, y]) => missionHolds(m, x, y)) ||
      r.units.some((id) => m.squad.includes(id)),
  );
}

// Расписан ли заказ чужим правилом. Зачистка и логова не в счёт — целей у них
// несколько (§12.315).
export const ruledByOther = (i, node) =>
  !aimedRaid(i) &&
  !raidShared(i) &&
  rulesOf().some((r) => r.def === i && r !== ruleOfNode(node));

// Имя отряда правила — как у вылазки (§12.524): первая группа и число прочих.
export function ruleName(r) {
  const first = r.teams.length ? nodeAt(...r.teams[0]) : null;
  if (!first) return r.units.join(", ");
  const all = new Set(r.units);
  for (const [x, y] of r.teams)
    for (const id of nodeAt(x, y)?.crew ?? []) all.add(id);
  for (const id of [...first.crew, ...r.home]) all.delete(id);
  return first.name + (all.size ? ` +${all.size}` : "");
}

export const RULED_TIP =
  "Группа на автомиссии: её отряд водит правило, вручную его не отправить. " +
  "Чтобы выбрать группу, снимите правило (×)";

// Короткое слово «чем отряд занят» (§12.173): одно на строку панели «Отряды»
// и вкладку штаба (§12.337). У ушедших — стадия из ядра (§12.168), у
// собирающихся — где они в сборе, у отряда дома — «дома». Вкладка до §12.337
// писала «в поле» по `node.busy`, то есть с самого «Отправить», — и отряд,
// слушающий брифинг за столом, числился ушедшим.
export function squadMark(m) {
  if (!m) return "дома";
  if (m.field?.live) return FIELD_MARK[fieldGoal(m.field)] ?? "в поле";
  if (m.away) return RAID_PHASE[m.phase] ?? "в поле";
  if (m.march) return "к шлюзу";
  if (m.briefing) return "брифинг";
  return "сбор";
}

// Чем занят отряд, который ещё не ушёл (§12.279): рассаживается за столом,
// сел и идёт к шлюзу — или сел, а двери нет. Одно выражение на строку отряда,
// штаб и карточку идущей вылазки: три разных слова про одно состояние
// разошлись бы на первой же правке.
export function gatherWord(m) {
  if (m.march) return "идут к шлюзу";
  if (m.briefing) return "брифинг за столом";
  if (exits === 0) return "сели за стол, а шлюза нет";
  return "рассаживаются за столом";
}

// Вилка состава заказа: `squad` в рулсете — либо число (минимум = предел), либо
// пара `[минимум, предел]` (§12.70). Одно место чтения на весь вид: разобрать
// эту форму в двух местах — значит однажды показать «нужно 2», когда нужно 5.
export function squadBounds(def) {
  const s = def?.squad;
  if (Array.isArray(s)) return [s[0] ?? 0, s[1] ?? s[0] ?? 0];
  return [s ?? 0, s ?? 0];
}

// Есть ли откуда выйти — и если нет, то чем это чинится, словом (§12.53).
// Имя постройки берём из палитры (`gate` у тайла), а не пишем «гараж» строкой:
// шлюз — это контент, и второе его имя в виде разошлось бы с рулсетом.
//
// Причин с §12.279 две, и чинятся они разными стройками: нет стола — нет
// отряда вовсе, нет шлюза — отряд есть, но выйти ему некуда.
//
// `tableless` — заказ рядом с базой: стола он не просит ни у кого (§12.349,
// §12.541), и причина остаётся одна — нет двери.
export function gateHint(tableless = false) {
  const named = (key, fallback) => {
    const i = (meta?.palette ?? []).findIndex((d) => d?.[key]);
    // Стол — внутренность штампа: называем то, что стоит в палитре (§12.358).
    const st = structOfTile(i);
    const t = st >= 0 ? meta.structures[st] : meta?.palette?.[i];
    return t?.label || t?.id || fallback;
  };
  if (gates === 0 && !tableless) {
    // Стол ещё закрыт (§12.349): звать строить кнопку, которой нет в палитре,
    // нельзя (§12.143) — называем, что её откроет.
    const table = (meta?.palette ?? []).findIndex((d) => d?.muster);
    const opener = table >= 0 ? meta.palette[table].raided : "";
    if (opener && (lastSnap?.tiles_open ?? [])[table] === false) {
      const def = (meta.missions ?? []).findIndex((m) => m.id === opener);
      return `отряда нет: «${named("muster", "место брифинга")}» откроется после «${missionLabel(def)}»`;
    }
    return `отряда нет: на базе нет постройки «${named("muster", "место брифинга")}» — поставьте её`;
  }
  if (exits === 0)
    return `выйти некуда: на базе нет постройки «${named("gate", "шлюз")}» — отстройте её заново`;
  return null;
}

// Все столы брифинга заняты: чинится временем или стройкой. Стройку называем,
// только когда стол открыт в палитре — звать к кнопке, которой нет, нельзя
// (§12.126); имя — то, что стоит в палитре (штамп, §12.358).
export function tablesBusyWhy() {
  // Стол отряда на автоповторе сам не освободится (§12.525).
  const wait =
    "все столы брифинга заняты — дождитесь, пока закончится вылазка" +
    (rulesOf().some((r) => r.table) ? ", снимите автоповтор (×)" : "");
  const table = (meta?.palette ?? []).findIndex((d) => d?.muster);
  if (table < 0 || (lastSnap?.tiles_open ?? [])[table] === false) return wait;
  const st = structOfTile(table);
  const t = st >= 0 ? meta.structures[st] : meta.palette[table];
  return `${wait}, или поставьте ещё «${t?.label || t?.id || "стол брифинга"}»`;
}

// Что прячут, а не гасят. Общее правило по-прежнему обратное — закрытая вылазка
// видна, потому что лестница ответственности это то, к чему игрок идёт (§4.4), —
// но исключений из него два, и оба про строки, которые никуда не зовут.
//
// **Известность не доросла** (§12.79). Прятать по ней честно ровно потому, что
// известность **только растёт** (инвариант 15): спрятанное однажды появится и
// больше не пропадёт, а пропадающая строка читалась бы как поломка. По
// репутации не прячем никогда: она знаковая и умеет падать (§12.43), поэтому
// заказ, закрытый только доверием, остаётся в списке погашенным — доверие игрок
// возвращает сам, и заказ обязан ждать его на месте.
//
// **«За своим»** (§12.71): не ступень лестницы, а ответ на событие. Пока плена
// не случилось, звать она никуда не зовёт. Появится пленный — появится и
// строка, и это само по себе новость.
//
// Оба вопроса задаём ядру (`RaidSnap`), а не считаем здесь: это те же ворота,
// которыми `launch_at` примет или отклонит заявку (§12.24, §12.40).
//
// Заказ, которого сейчас нет вовсе (§12.40, §12.199): известность не дошла
// или у заказа нет цели — за своим без пленных, зачистка без очагов. Признак
// `rescue` тут не нужен: вопрос один, считает его ядро (`RaidSnap::possible`).
//
// Это «заказа не существует», а не «пока нельзя»: по нему заказ пропадает и
// из колонки штаба, и из подписи участка на карте.
export function goneRaid(i) {
  const gates = raids[i];
  if (!gates?.unlocked) return true;
  return !(gates.possible ?? true);
}

// Что прячется из **колонки штаба** (§12.242): пропавший заказ и заказ, чьё
// место заражено. Заражённый до §12.242 стоял карточкой с причиной словом
// (§12.79), но карточка ничего не предлагала: ни кнопки, ни состава, — а
// колонка от неё росла. Ответ на «куда делся заказ» — сама карта: участок
// горит, а в колонке по нему (§12.243) стоит одна карточка зачистки
// — она же дорога к возвращению.
export function hiddenRaid(i) {
  // «Пошарить рядом» с §12.363 ходят и отряды: карточка стоит у всех, а где
  // именно — решает колонка (`here` в `syncRaidCards`: только у Базы).
  if (goneRaid(i)) return true;
  return !(raids[i]?.reachable ?? true);
}

// Заказчик не доверяет, а заказ игрок ещё **не видел открытым** (§12.246):
// известность есть, репутации нет, `met` пуст. Такой заказ карточкой не стоит —
// вместо него строка на фракцию внизу колонки — и в счёт на кружке карты не
// идёт: счёт обещает карточку по клику. Заказ, открытый хоть раз (`met` —
// монотонная память ядра, `RaidsMet`), при упавшей репутации **остаётся
// карточкой** с причиной словом и без живой кнопки: это «потерял», а не «не
// дорос», и игрок про него помнит. Ворота те же, что у строки причины
// (`RaidSnap::welcome`), второго экземпляра нет.
export function untrustedRaid(i) {
  const g = raids[i];
  return !!g?.unlocked && !g?.welcome && !g?.met;
}

// Что встанет карточкой в колонку по клику на участок — одно выражение на
// счёт в кружке, гашение новостей по клику и саму колонку (§12.245).
export function shownRaid(i) {
  return !hiddenRaid(i) && !untrustedRaid(i);
}

// Открыт ли заказ сам по себе — без отряда и без узла (§12.78). Те же трое
// ворот, что стоят в `launch_at`, и берутся они из ядра (`RaidSnap`), а не
// считаются здесь: строка правила автовылазки обязана гаснуть ровно тогда,
// когда фасад перестаёт принимать заявку.
export function raidOpen(i) {
  const gates = raids[i];
  return !!gates?.unlocked && !!gates?.welcome && (gates?.possible ?? true);
}

// Держит ли вылазка этот стол (§12.364): ведущий или присоединённый — то же
// выражение, что `Mission::holds` в ядре.
export function missionHolds(m, x, y) {
  return (
    (m.x === x && m.y === y) ||
    (m.joined ?? []).some(([jx, jy]) => jx === x && jy === y)
  );
}

// База на карте — одно выражение на подсветку, подпись и колонку заказов.
export function atHome() {
  // Пустой гекс «Дойти сюда» (§12.509) — не База, даже без выбранного отряда.
  const home = meta?.outskirts?.home ?? [0, 0];
  const away = mapGo && (mapGo[0] !== home[0] || mapGo[1] !== home[1]);
  return mapPick < 0 && mapSpot < 0 && !away && mapHome;
}

// Вылазка без отрядов (§12.523) в форме узла: отряда у неё нет, а выбрать её
// и приказать ей снаружи можно. Адрес — её стол (`MissionSnap::x`, `y`), тот
// же, что примет приказ; сверх этого узел пуст: отметок при выбранной вылазке
// в деле не бывает, и «Окрестности» считают ноль котов. «Пошарить рядом»
// (`solo`) стола не держит и приказов не берёт — её тут нет.
function looseMission(m) {
  return !m.solo && !nodes.some((n) => n.x === m.x && n.y === m.y);
}

export function looseNode(m) {
  return {
    ...(lastSnap?.outskirts ?? {}),
    x: m.x,
    y: m.y,
    name: "Без группы",
    crew: m.squad ?? [],
    busy: true,
    loose: true,
    auto: -1,
  };
}

// Кого в штабе выбирают: отряд или вылазку без отрядов — по её адресу. Группа,
// ушедшая в составе отряда, отдаёт выбор ему (§12.540): плашка в деле одна, и
// адрес у неё — ведущая группа.
export function pickAt(x, y) {
  const m = missionsOut.find((m) => missionHolds(m, x, y));
  if (m && looseMission(m)) return looseNode(m);
  return (m && nodeAt(m.x, m.y)) || nodeAt(x, y);
}

// Кем командуют в штабе (§12.584): узел выбранной группы или вылазки; `null` —
// никем. Отряд на автомиссии не в счёт: его водит правило (§12.438).
export function leadNode() {
  const n = lead?.x == null ? null : pickAt(lead.x, lead.y);
  return n && !squadRuled(n) ? n : null;
}

// Вылазка выбранного отряда; `null` — он дома или не выбран.
export function leadTrip() {
  const n = leadNode();
  return (
    missionsOut.find((m) =>
      n ? missionHolds(m, n.x, n.y) : lead?.trip === tripFold(m),
    ) ?? null
  );
}

// Прогноз «Окрестностей» в форме узла отряда (§12.349): ядро считает его тем
// же `NodeSnap` по отмеченным свободным котам, клетка — заглушка.
export function outskirtsNode() {
  return {
    ...(lastSnap?.outskirts ?? {}),
    x: NEARBY_X,
    y: NEARBY_Y,
    name: "Окрестности",
    nearby: true,
    auto: -1,
  };
}

// Где отряд и что делает — строкой его плашки и карточки (§12.556). Стадию
// считает ядро (§12.168), вид её только называет.
const TRIP_PHASE = {
  travel: "в пути к цели",
  work: "работают на месте",
  back: "идут домой",
};

export function tripPhase(m) {
  if (m.field?.live && !(m.field.goal === "work" && m.field.work > 0))
    return m.field.camp ? "привал" : (FIELD_GOAL[fieldGoal(m.field)] ?? "");
  return m.away ? (TRIP_PHASE[m.phase] ?? "") : gatherWord(m);
}

export function tripPlace(m) {
  if (m.phase === "back" || (m.field?.live && m.field.goal !== "work"))
    return "";
  if (m.site >= 0) return siteLabel(m.site);
  if (m.spot >= 0) {
    const l = lairAt(m.spot);
    return l ? lairLabel(l) : "Гекс очага";
  }
  const def = meta?.missions?.[m.def];
  if (!def) return "";
  return def.nearby ? "База" : missionLabel(m.def);
}

export const tripWhere = (m) => [tripPlace(m), tripPhase(m)].filter(Boolean).join(" · ");

// Полевой отряд (§12.498): вылазка выбранного отряда, которой можно
// приказать, — полевая или обычная в поле (`MissionSnap::field`). Решает
// ядро: вид только ищет её по адресу отряда.
export function fieldOfNode(node) {
  if (!node) return null;
  return (
    missionsOut.find((m) => m.field && missionHolds(m, node.x, node.y)) ?? null
  );
}

// Есть ли кому идти: группа с котами или отмеченные свободные.
export const hasGoers = (node) =>
  node?.nearby ? nearbyPick.size > 0 : !!node?.crew?.length;

// Кого отправляет кнопка: группа и сколько с ней, у одних свободных — имена.
export function goersName(node) {
  if (node.nearby) return [...nearbyPick].sort().join(", ");
  const out = missionsOut.find((m) => missionHolds(m, node.x, node.y));
  if (out) return raidHead(out).name;
  const own = new Set(nodeAt(node.x, node.y)?.crew ?? []);
  const more = (node.crew ?? []).filter((id) => !own.has(id)).length;
  return (node.name ?? "") + (more && own.size ? ` +${more}` : "");
}

// Короткое слово стадии полевого отряда в заголовке группы (§12.498).
const FIELD_MARK = {
  stand: "стоят",
  walk: "идут",
  work: "на заказе",
  home: "домой",
};

// Стадия полевого отряда словом: «стоять» у идущего к гексу — это «идут».
export function fieldGoal(f) {
  return f.goal === "stand" && f.route?.length ? "walk" : f.goal;
}

export const FIELD_GOAL = {
  stand: "стоят снаружи, ждут приказа",
  walk: "идут к гексу",
  work: "идут на заказ",
  home: "идут домой",
};

// Почему связи у этой вылазки не будет (§12.515, §12.518): дежурный спит,
// ранен или ведёт другую группу — её он не бросит, — либо заняты все рации.
// Обычный случай молчит: о нём говорит срок («−50 % радист»). Кого позовут,
// решает ядро (`node.operator`); здесь только слово.
export function linkSourceOf(node) {
  if (!node?.crew?.length || node.busy || node.operator || !radioOnBase())
    return "";
  const duty = (lastSnap?.entities ?? []).filter(
    (e) => e.on_call && !e.away && !node.crew.includes(e.id),
  );
  const why = duty
    .map((e) => {
      if (wounded.has(e.id)) return `${e.id} ранен`;
      if (e.job === "rest") return `${e.id} спит`;
      const m = ledRaidOf(e);
      return m ? `${e.id} ведёт «${raidName(m)}»` : "свободной рации нет";
    })
    .filter(Boolean);
  return why.length ? `без связи: ${why.join(", ")}` : "";
}

// На сколько процентов радист сокращает дорогу (§12.277, §12.278). Ядро шлёт
// прибавку **скорости**; игроку же нужна убыль **времени**, одним словом во всех
// местах — у радиста, в шапке ушедшего отряда, у рации и в сроке заказа. Кратность
// («в 1,75 раза») и прибавка («+75 %») читались хуже: первая — делением в уме,
// вторая — как «дороги стало больше».
export function roadCut(pct) {
  return Math.round((100 * pct) / (100 + pct));
}

export function roadCutWord(pct) {
  return `короче на ${roadCut(pct)} %`;
}
