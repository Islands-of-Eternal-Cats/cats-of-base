// Лента новостей (§12.120): стопка тикеров внизу.

import { lastSnap, meta, stock } from "../state.js";
import {
  AUTO_LABEL,
  autoKind,
  factionName,
  skillLabel,
  structOfTile,
} from "../labels.js";
import { esc } from "../ui/text.js";
import { placeLabel, placeOfNews, placeOrder } from "../hq/places.js";
import { play } from "../sound.js";
import {
  liveNews,
  markNewsSeen,
  newsKey,
  newsSeen,
  newsWikiKey,
} from "../news.js";
import { onPanelClick, orderChildren } from "../ui/dom.js";
import { wikiMark } from "../ui/wikimark.js";
import { newsToldByWiki } from "../windows/wiki.js";
import { soundQuiet } from "../state.js";
import { openNewsTarget } from "../toolbar/doors.js";

const newsEl = document.getElementById("news");

// Слово новости. Существительное со значком не годится (§12.109): «новое» —
// не вещь, которую таскают по базе, а перемена, и называется она глаголом.
function newsText(n) {
  const name = (list, i) => {
    const def = (list ?? [])[i];
    return esc(def?.label || def?.id || "?");
  };
  if (n.kind === "raid") {
    const label = name(meta?.missions, n.def);
    return n.opened ? ["открыт заказ", label] : ["заказ закрылся", label];
  }
  if (n.kind === "recruit") {
    const label = name(meta?.recruits, n.def);
    return n.opened
      ? ["на связь вышел кандидат", label]
      : ["кандидат больше не откликается", label];
  }
  if (n.kind === "recipe") {
    // Закрытий у рецепта не бывает (§12.18), но ветку пишем: молчаливое «i» на
    // экране объяснить было бы нечем.
    const label = name(meta?.recipes, n.def);
    return n.opened
      ? ["теперь умеем делать", label]
      : ["рецепт закрылся", label];
  }
  if (n.kind === "tile") {
    // Закрытий у постройки не бывает по тому же доводу, что у рецепта (§12.18),
    // — но ветку пишем: молчаливое «i» объяснить было бы нечем.
    // Внутренность штампа называем **именем штампа** (§12.358): в палитре
    // стоит он, а не его клетка, и «Стол брифинга» в ленте рядом с кнопкой
    // «Место брифинга» читался двумя разными постройками.
    const st = structOfTile(n.def);
    const label =
      st >= 0 ? name(meta?.structures, st) : name(meta?.palette, n.def);
    // Постройку открыл пришедший кот с навыком (`mastered`) — причину называем
    // **навыком, а не именем**: учёным может прийти любой кандидат, и имя в
    // тексте разошлось бы с рулсетом на первой же правке.
    // `mastered` у записи палитры — набор `{id навыка: уровень}`, то есть
    // `Map` (см. `costChips`): индексом по нему ничего не найти.
    const need = meta?.palette?.[n.def]?.mastered;
    const skillId = need instanceof Map ? [...need.keys()][0] : undefined;
    const skill = (meta?.skills ?? []).findIndex((s) => s.id === skillId);
    if (n.opened && skill >= 0) {
      // Кто открыл — тот, кто дорос до нужной ступени: берём из снимка, а не
      // из рулсета, — учёным может прийти любой кандидат.
      const lvl = need.get(skillId);
      const who = (lastSnap?.entities ?? []).find(
        (e) => (e.skills?.[skill]?.level ?? 0) >= lvl,
      );
      // «Наука» → «науку»: винительный у женского рода на -а/-я, прочее как есть.
      const acc = (w) => w.replace(/а$/, "у").replace(/я$/, "ю");
      const sk = acc(name(meta?.skills, skill).toLowerCase());
      const what = acc(label);
      if (who) return [`${esc(who.id)} знает ${sk} — можно строить`, what];
      return [`на базе знают ${sk} — можно строить`, what];
    }
    return n.opened
      ? ["в палитре появилась постройка", label]
      : ["постройка закрылась", label];
  }
  if (n.kind === "rule") {
    // Правило игрока (§12.202). Довод §12.126 и §12.136 в третий раз, и здесь
    // он сильнее всего: постройка хотя бы удлиняет палитру, предмет заводит
    // строку на складе, а изученная автоматика не кладёт на карту **ничего** —
    // полоска «сбывать сверх N» и тумблер «↻» стоят за закрытым модалом, и на
    // главном экране не меняется ни пиксель. Соседней новости, за которой
    // событие можно было бы заметить, у этих трёх тем тоже нет: ни построек,
    // ни рецептов они не открывают.
    //
    // Слово берём то же, каким тема обещала правило в строке «Открывает:
    // правила …» (`opensOf`): разойдись они, и новость отвечает не на то
    // обещание, ради которого игрок тему и брал.
    //
    // Закрытий не бывает — ворота одна технология, а технологии не забываются
    // (§12.18); ветку пишем по доводу рецепта и постройки: молчаливое «i» на
    // экране объяснить было бы нечем.
    const label = AUTO_LABEL[autoKind(n.def)] ?? "автоматика";
    return n.opened
      ? ["открылось правило", label]
      : ["правило закрылось", label];
  }
  if (n.kind === "item") {
    // Новость про **вещь**, а не про умение (§12.136): она приехала на базу
    // впервые, и до этого её строки не было на складе вовсе (§12.131).
    // Закрытий не бывает — `Seen` только растёт.
    const label = name(meta?.items, n.def);
    // Формулировка нейтральная по роду намеренно: ярлык приходит из рулсета, и
    // «попало Комбинезон» — ровно та неловкость, которой не должно быть в
    // строке, собранной из двух кусков.
    //
    // ⚠️ **У непонятого предмета новость своя, и она обязана совпадать со
    // складом** (§12.143). `Seen` и понимание — две ортогональные шкалы
    // (§12.131), и «новый ресурс: Образец» врёт по обеим сразу: ресурсом он
    // ещё не стал (ни одна механика его не берёт), а имя без «(?)» обещает
    // знание, которого у базы нет. Строка ведёт в «Склад», где стоит
    // «Образец(?)», — разойдись эти два слова, и клик по новости отвечает не
    // на неё. Второй новости «теперь понятен» не заводим: понимание приходит
    // темой, то есть решением самого игрока, и объявлять ему его же поступок
    // незачем (§12.58 про ту же границу у целей).
    const understood = stock[n.def]?.understood !== false;
    return n.opened
      ? understood
        ? ["новый ресурс", label]
        : ["появилось непонятное", `${label}(?)`]
      : ["ресурс пропал", label];
  }
  if (n.kind === "place") return placeText(placeOfNews(n.def));
  if (n.kind === "place_found") return placeFoundText(placeOfNews(n.def));
  const label = name(meta?.research, n.def);
  return n.opened
    ? ["лаборатория готова к теме", label]
    : ["тема закрылась", label];
}

const placeLook = (p) => meta?.places?.[p.kind]?.look ?? {};

// На карте появилось место (§12.631). Где именно — покажет карта; что именно, у
// прячущегося вида игроку ещё не известно.
function placeText(p) {
  if (!p) return ["на карте штаба", "новое место"];
  const what = meta?.places?.[p.kind]?.hidden ? placeLook(p).seen : placeLabel(p);
  return ["на карте штаба", esc(what || "новое место")];
}

// Место раскрыто (§12.554): кто нашёл — из ядра (`PlaceSnap::by`), что нашли — его
// ступень: за ней и ходили.
function placeFoundText(p) {
  if (!p) return ["обнаружено", "новое место"];
  const look = placeLook(p);
  const what = esc(placeLabel(p));
  if (p.by === "grown") return [esc(look.grown || "теперь не скрыть"), what];
  const patron = meta?.missions?.[placeOrder(p.kind)]?.patron;
  return p.by === "patron" && patron
    ? [`${esc(factionName(patron))} ${esc(look.tipped || "называет место")}`, what]
    : [esc(look.found || "обнаружено"), what];
}

// ⚠️ Стопка **строится узлами и только на изменение** (§12.118): она живёт под
// курсором, и пересозданный кадром узел съел бы клик по «×» (§12.84).
const newsRows = new Map();

export function renderNews(snap) {
  const span = meta?.news ?? 0;
  const want = liveNews(snap.news ?? []).filter((n) => {
    if (newsSeen.has(newsKey(n))) return false;
    // Заказы тикером не объявляются (§12.350): их много и они открываются и
    // закрываются вслед за картой — стопка превращалась в спам. О новом
    // заказе говорят точка на двери «Вылазки», число на участке карты и
    // группа «Только что открылись» в штабе.
    if (n.kind === "raid") return false;
    // «Видели рейдеров» про логово, которое уже раскрыли, — вчерашнее (§12.554).
    if (n.kind === "place") {
      const p = placeOfNews(n.def);
      if (p?.known && meta?.places?.[p.kind]?.hidden) return false;
    }
    // Ту же новость уже сказала выжимка справочника (§12.444).
    if (newsToldByWiki(n)) return false;
    // Ноль в рулсете значит «сами не гаснут» — тем же нулём, каким `day`
    // выключает календарь.
    return span <= 0 || snap.tick - n.at < span;
  });
  // Темы, открывшиеся пачкой, — **одна строка** (§12.258): после вскрытия
  // образца их приходит пять разом, и столбик «лаборатория готова к теме …»
  // закрывал полэкрана, называя то, что окно «Наука» и так покажет группой
  // «Только что открылись». Одна тема по-прежнему называется по имени: там
  // имя и есть новость. Строка-сводка держит ключи всех своих тем — «×» гасит
  // их разом, а клик ведёт в «Науку», как и любая новость о теме.
  const fresh = want.filter((n) => n.kind === "topic" && n.opened);
  const topics = fresh.length > 1 ? new Set(fresh) : new Set();
  const keep = new Set();
  const order = [];
  if (topics.size) {
    const key = "topic:group";
    keep.add(key);
    const row =
      newsRows.get(key) ??
      newsRow(
        key,
        { kind: "topic", def: -1 },
        '<span class="news-kind">в лаборатории появились</span>' +
          '<span class="news-label">новые темы</span>',
      );
    row.dataset.keys = fresh.map(newsKey).join("|");
    order.push(row);
  }
  for (const n of want) {
    // Тема, ждавшая учёного (§12.259), приходит с отдельной строкой-причиной
    // перед собой: кто дорос и до чего. Иначе «готова к теме» читается как
    // случайность. Кого назвать, берём из снимка: учёным может прийти любой.
    // Стопка растёт снизу вверх (`column-reverse`): причина кладётся в
    // `order` **до** темы и читается под ней.
    const cause = n.kind === "topic" && n.opened && masteryCauseRow(n);
    if (cause) {
      keep.add(cause.dataset.key);
      order.push(cause);
    }
    if (topics.has(n)) continue;
    const key = newsKey(n);
    keep.add(key);
    let row = newsRows.get(key);
    if (!row) {
      const [kind, label] = newsText(n);
      // Значок «i» стоит **до** «×» и ведёт в справочник, а сама строка
      // по-прежнему ведёт к действию (§12.204): новость это предложение
      // сделать, а не почитать, — подменять одно другим значило бы отменить
      // §12.75, где решение живёт там, где видна его цена.
      row = newsRow(
        key,
        n,
        wikiMark(newsWikiKey(n)) +
          `<span class="news-kind${n.opened ? "" : " gone"}">${kind}</span>` +
          `<span class="news-label">${label}</span>`,
      );
    }
    order.push(row);
  }
  orderChildren(newsEl, order);
  for (const [key, row] of newsRows) {
    if (keep.has(key)) continue;
    row.remove();
    newsRows.delete(key);
  }
}

// Новая строка стопки — одна разметка на всех: новость, сводка тем и причина
// (§12.594). `loud` — причина молчит: звенит тема, к которой она приложена.
function newsRow(key, { kind, def }, html, loud = true) {
  if (loud && !soundQuiet) play("news");
  const row = document.createElement("div");
  row.className = "newsrow";
  row.dataset.kind = kind;
  row.dataset.def = def;
  row.dataset.key = key;
  row.innerHTML =
    html + '<button class="tool news-x" data-tip="Прочитал">×</button>';
  newsRows.set(key, row);
  return row;
}

// Строка-причина к теме, открытой котом с навыком (`mastered`, §12.259):
// «Мурка достигает 3 лвл науки и может учить». Живёт по ключу своей темы,
// гаснет вместе с ней. Требования нет — `null`. Первый уровень тоже не повод: с ним
// приходят, а не дорастают, и учить он не даёт (§12.666).
function masteryCauseRow(n) {
  const need = meta?.research?.[n.def]?.mastered;
  if (!(need instanceof Map) || need.size === 0) return null;
  const key = `${newsKey(n)}:who`;
  const old = newsRows.get(key);
  if (old) return old;
  const [skillId, lvl] = [...need.entries()][0];
  if (lvl <= 1) return null;
  const skill = (meta?.skills ?? []).findIndex((s) => s.id === skillId);
  const who = (lastSnap?.entities ?? []).find(
    (e) => (e.skills?.[skill]?.level ?? 0) >= lvl,
  );
  const sk = skillLabel(skillId).toLowerCase().replace(/а$/, "и");
  const row = newsRow(
    key,
    n,
    `<span class="news-label"><b>${esc(who?.id ?? "Учёный")}</b> ` +
      `<span class="news-kind">достигает ${lvl} лвл ${esc(sk)} и может учить</span></span>`,
    false,
  );
  row.dataset.keys = newsKey(n);
  return row;
}

/// Слушатели панели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initNews() {
  // Клики по стопке — делегированием и парой `mousedown`/`mouseup`, как во всём
  // остальном (§12.84): узел строки живёт дольше кадра, но идиома одна.
  onPanelClick(newsEl, ".news-x", (b) => {
    const row = b.parentElement;
    // Строка-сводка тем (§12.258) гасит все свои темы разом.
    const keys = row?.dataset.keys
      ? row.dataset.keys.split("|")
      : [row?.dataset.key];
    markNewsSeen(keys.filter(Boolean));
  });
  // «×» лежит внутри строки, и `closest` находит обоих: клик по крестику иначе
  // и гасил бы новость, и открывал бы окно. Отсекаем по самой кнопке, а не по
  // порядку слушателей — на порядок здесь полагаться нельзя.
  onPanelClick(newsEl, ".newsrow", (row, e) => {
    if (e.target.closest(".news-x") || e.target.closest(".wiki-mark")) return;
    openNewsTarget(row.dataset.kind, Number(row.dataset.def));
  });
}
