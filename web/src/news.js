// Что из новостей уже прочитано (§12.120). Сама лента рисуется в `main.js`.

import { lastSnap, meta } from "./state.js";
import { autoKind, structOfTile } from "./labels.js";
import { placeOfNews } from "./hq/places.js";

// За какой дверью правилом пользуются (§12.202): порог сбыта и порог запаса —
// полоски в строке предмета в окне «Склад», автовылазка — тумблер «↻» в
// карточке заказа в штабе. По этому же делению правило носит метку на дверь и
// гаснет, когда игрок её открыл и закрыл. Учёба в простое (§12.314) — галочка
// в строке навыка, то есть в «Личном деле».
export const RULE_DOOR = {
  sales: "stock",
  crafting: "stock",
  raids: "raid",
  study: "dossier",
  // Автоуборка (§12.401) — тумблер «Убирать сам» в разделе «Правила» тулбара:
  // окна у неё нет, дверь — сам раздел.
  tidy: "rules",
};

// Правила, живущие за этой дверью, — индексами палитры.
export function ruleDefsAt(door) {
  return (meta?.auto_gates ?? []).flatMap((g, i) =>
    RULE_DOOR[g.kind] === door ? [i] : [],
  );
}

// Игрок узнавал о новом заказе, кандидате или теме, только заглянув в список
// руками. Считает новости ядро (`snap.news`) — вид их только показывает и
// помнит, какие уже прочитаны.
//
// ⚠️ **Возраст новости меряется в тиках, а не в секундах** — в отличие от
// уведомления о цели (§12.58), которое гаснет по wall-clock. Разница не в
// небрежности, а в том, что это разные вещи. Цель — свершившийся факт: его
// читают и забывают, и на ×10 отмеренный тиками он мигнул бы и пропал. Новость
// — предложение действовать, и игрок вправе поставить паузу и разобрать стопку
// целиком; по секундам она таяла бы на стоящем мире, то есть пауза
// останавливала бы игру не до конца. Тот же секундомер, которому отказали
// §12.40 и §12.86. Само число — подача, и живёт оно в рулсете (`news:`, §12.46).
//
// Прочитанное помним **в localStorage, рядом с автосейвом**: перезагрузка
// страницы — единственный способ продолжить партию (§12.45), и без этого она
// либо вываливала бы стопку заново каждый раз, либо теряла бы непрочитанные
// метки. Ключ новости — вид, запись и тик: один и тот же заказ, закрывшийся и
// открывшийся снова, это две новости.
export const NEWS_SEEN_KEY = "sp-news-seen";

export let newsSeen = new Set(readNewsSeen());

function readNewsSeen() {
  try {
    return JSON.parse(localStorage.getItem(NEWS_SEEN_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function newsKey(n) {
  return `${n.kind}:${n.def}:${n.at}`;
}

export function markNewsSeen(keys) {
  let grew = false;
  for (const k of keys) {
    if (!newsSeen.has(k)) {
      newsSeen.add(k);
      grew = true;
    }
  }
  if (!grew) return;
  // Список ограничен самой лентой (ядро держит `NEWS_MAX`), но прочитанное
  // копится дольше: режем по тому же порядку величины, старое с головы.
  const keep = [...newsSeen].slice(-256);
  newsSeen = new Set(keep);
  localStorage.setItem(NEWS_SEEN_KEY, JSON.stringify(keep));
}

// Непрочитанные новости этого вида. Метка на двери и группа в окне живут
// именно по ним: тикер гаснет по времени, а «я это ещё не смотрел» — нет.
//
// ⚠️ **`defs` — не украшение, а необходимость у правил** (§12.202): три правила
// автоматики живут за двумя разными дверями, и «прочитал» у одной не значит
// «прочитал» у другой. Без среза закрытый «Склад» гасил бы и метку штаба —
// то есть стирал бы новость, которую игрок не видел.
// Новость, которую перекрыла более поздняя по той же записи, — вчерашняя:
// «открыт заказ „Выжечь очаг“» после «заказ закрылся» зовёт туда, где карточки
// уже нет, и прочитать её негде, — тикер висел бы до конца срока (§12.120).
// Лента в ядре идёт от старого к новому, значит живая — последняя по записи.
export function liveNews(list) {
  const last = new Map();
  for (const n of list) last.set(`${n.kind}:${n.def}`, n);
  return list.filter(
    (n) => last.get(`${n.kind}:${n.def}`) === n && !placeGone(n),
  );
}

// Места из новости на карте уже нет: звать некуда и назвать нечем (§12.690).
const placeGone = (n) =>
  (n.kind === "place" || n.kind === "place_found") && !placeOfNews(n.def);

export function newsPending(kind, defs = null) {
  return liveNews(lastSnap?.news ?? []).filter(
    (n) =>
      n.kind === kind &&
      (defs === null || defs.includes(n.def)) &&
      !newsSeen.has(newsKey(n)),
  );
}

// Что именно открылось и не прочитано — по этому списку строка реестра встаёт
// в группу «Только что открылись».
export function newlyOpen(kind) {
  return new Set(
    newsPending(kind)
      .filter((n) => n.opened)
      .map((n) => n.def),
  );
}

// Открыл список — значит прочитал: гасим и метку, и тикеры этого вида. По
// наведению мыши не гасим: провёл курсором мимо — это не «посмотрел».
export function readNews(kind, defs = null) {
  markNewsSeen(newsPending(kind, defs).map(newsKey));
}

// Ключ статьи справочника для новости (§12.204). Виды ленты и виды статей —
// один и тот же список записей, но адресуются по-разному: лента числом (`def`),
// справочник строкой (`id`), — и переводит между ними палитра, а не второй
// словарь. Нет палитры (или записи в ней) — нет и значка «i».
export function newsWikiKey(n) {
  if (n.kind === "rule") return `rule:${autoKind(n.def)}`;
  if (n.kind === "tile") {
    const st = structOfTile(n.def);
    const sid = st >= 0 ? meta?.structures?.[st]?.id : null;
    if (sid) return `structure:${sid}`;
  }
  const from = { raid: "missions", recruit: "recruits", topic: "research" };
  const list =
    n.kind === "tile"
      ? meta?.palette
      : n.kind === "item"
        ? meta?.items
        : n.kind === "recipe"
          ? meta?.recipes
          : meta?.[from[n.kind]];
  const id = (list ?? [])[n.def]?.id;
  return id ? `${n.kind}:${id}` : "";
}

export function setNewsSeen(v) {
  newsSeen = v;
}
