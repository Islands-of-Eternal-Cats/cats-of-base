// Окно справочника: что открыто, что всплывает и откуда пришли.

import { lastSnap, meta } from "../state.js";
import {
  articleKeys,
  articleLinks,
  articleStage,
  articleTarget,
  articleTitle,
  gistLinks,
  hasArticle,
  hasTeaser,
  renderArticle,
  renderGist,
  setArticleAlias,
  setArticleGate,
  setArticleTeased,
  teaserTech,
  wikiReady,
} from "../wiki.js";
import { newsWikiKey } from "../news.js";
import {
  AUTO_LABEL,
  HIDDEN_TILES,
  factionName,
  tileActions,
  tileEverBuilt,
  amountLegend,
} from "../labels.js";
import { esc, plural, signed, spanText } from "../ui/text.js";
import { amountChips, costChips, itemGlyph, tileGlyphHtml } from "../ui/glyph.js";
import { opensOf } from "./science.js";
import { paidAtEnd, placeKindOf } from "../hq/places.js";
import { portraitHtml } from "../ui/portrait.js";
import { craftItem } from "../recipes.js";
import {
  SCREENS,
  WINDOWS,
  closeOtherWindows,
  setWikiBack,
  topWindow,
  wikiBack,
} from "./manager.js";
import { hideLiveTip } from "../ui/livetip.js";
import { mkWindow } from "../ui/window.js";
import { onPanelClick } from "../ui/dom.js";
import { exitSeen } from "../state.js";
import { play } from "../sound.js";

// Восьмое окно и единственное, которое ничего не решает: ни одной команды в
// мир, только текст и перекличка палитр. Отсюда все три его особенности.
//
// ⚠️ **Оно возвращает туда, откуда открыто.** Игрок жмёт «i» у строки склада,
// читает про лом и ждёт увидеть склад обратно — а `closeOtherWindows` закрыл
// его. Прочие окна друг друга не помнят намеренно: каждое из них цель похода
// (§12.119), а справочник — сноска посреди чужого. Хранится возврат замыканием
// (`wikiBack`), а не ключом окна: у «Ящика» и «Личного дела» открытие адресно
// (клетка, кот), и по одному ключу их не восстановить.
//
// ⚠️ **Значок «i» появляется только там, где статья есть** (`wikiMark`).
// Кнопка, открывающая пустоту, — это отказ без причины (§12.53), а мёртвых
// кнопок в проекте нет ни одной.
//
// ⚠️ **Факты не переписаны, а спрошены** — `wikiFacts` читает `meta` и снимок
// теми же палитрами, что и остальной интерфейс (идиома `opensOf`, §12.126).
// Второй экземпляр цены стеллажа в тексте статьи разошёлся бы с рулсетом на
// первой же правке баланса, и заметить это можно было бы только по жалобе.
const wikiWinEl = document.getElementById("wikiwin");

export let wikiOpen = false;

let wikiKey = null;

// Пройденные статьи: «← Назад» шагает по ним, а не закрывает окно, — переход
// по ссылке внутри справочника это не смена цели, а углубление в неё.
let wikiTrail = [];

// Страница «Новые записи» (§12.441) — своим ключом в `wikiKey`, наравне с
// оглавлением (`null`): «Подробнее» кладёт её в след, и «←» из статьи ведёт
// обратно к выжимкам, а не наружу. Ключ статьи двоеточием начинаться не может.
const WIKI_DIGEST = ":digest";

// Записи, собранные на страницу «Новые записи», — ключи статей.
let wikiDigest = [];

// Статьи, объявленные выжимками, → тик, когда их поставили в очередь
// (§12.444). Тикер «новый ресурс — Лом» рядом с выжимкой о Ломе — та же
// новость второй раз, поэтому новость, открывшаяся в тот же миг, что и статья,
// тикером не встаёт. Метки на дверях она по-прежнему ставит: это не дубль.
const wikiAnnounced = new Map();

// Виды статей, которые выжимкой не всплывают (§12.445): открываются тихо и
// ждут в справочнике. Навык, параметр и перк игрок и так видит у кота —
// полоской, которая растёт у него на глазах; заказ сам встаёт карточкой в
// штабе, первой, мимо неё не пройти. Выжимка о них повторяла бы экран.
// Фракции, репутация и известность (§12.450) — тоже: о них говорит заказ в
// штабе (заказчик, «нужна репутация 30», «нужна известность 20»), а
// всплывали они на возвращении отряда пачкой, поверх его доклада.
const WIKI_SILENT = new Set(["skill", "stat", "perk", "raid", "faction"]);

// Статьи лора, которые открываются тихо (§12.450): шкалы из шапки и
// «Вылазки» — их открывает стол брифинга (§12.386), а дорога от него одна — в
// штаб, где сила, сложность и прогноз стоят на карточке заказа.
const WIKI_SILENT_KEYS = new Set(["lore:standing", "lore:fame", "lore:raids"]);

/// Открывается ли статья молча (§12.445, §12.446). Сверх видов из
/// `WIKI_SILENT` молчит постройка, которая встаёт **только ремонтом руины**
/// (стол брифинга, шлюз — `internal`, в палитре их нет): её статья
/// открывается обследованием руины (§12.384), и выжимка рассказывала бы, во
/// что превратится пыльный стол, раньше, чем игрок его починит. Что с руиной
/// делать, говорит её панель — кнопкой «Починить». Лежанка тоже встаёт
/// ремонтом, но она постройка палитры, и о ней выжимка законна.
function wikiSilent(key) {
  const [kind, id] = key.split(":");
  if (WIKI_SILENT.has(kind) || WIKI_SILENT_KEYS.has(key)) return true;
  if (kind !== "tile") return false;
  const pal = meta?.palette ?? [];
  return (
    !!pal.find((p) => p.id === id)?.internal && pal.some((p) => p.repair === id)
  );
}

// Насколько новость может опередить статью: статью замечает кадр, а за кадр
// на ×10 проходит несколько тиков.
const WIKI_NEWS_SLACK = 30;

/// Сказала ли уже эту новость выжимка (§12.444).
export function newsToldByWiki(n) {
  if (!n.opened) return false;
  const k = newsWikiKey(n);
  if (!k) return false;
  const at = wikiAnnounced.get(wikiOwnerOf(k) ?? articleTarget(k));
  return at !== undefined && n.at <= at && at - n.at <= WIKI_NEWS_SLACK;
}

// Страница «Новые записи» держит игрока, пока он не нажал «Ок» (§12.442):
// клик мимо окна, дверь, «База», Escape и клавиши гаснут. Иначе всплывшее
// посреди жеста — кот разбирает завал, игрок уже тянется к «Базе» — пропадало
// тем же кликом, ни разу не показавшись. «Закрыть» у статьи, открытой
// «Подробнее», возвращает к выжимкам, а не наружу.
export let wikiHeld = false;

// Что открылось бы само, пока страница держит (штаб на открытом выходе,
// доклад вернувшегося кота): встаёт следом за «Ок», а не поверх выжимок.
let wikiAfter = [];

/// Открыть окно сам, без жеста игрока: сейчас или следом за «Ок» (§12.442).
export function whenWikiFree(open) {
  if (wikiHeld) wikiAfter.push(open);
  else open();
}

/// «Ок» на странице «Новые записи» — единственный выход из неё (§12.442).
function wikiAcknowledge() {
  wikiHeld = false;
  closeWikiWindow();
  const after = wikiAfter;
  wikiAfter = [];
  for (const open of after) open();
}

// Какой палитре принадлежит ключ. Список ровно тот же, что в `newsText` и
// `opensOf`: справочник не заводит своего реестра сущностей, он говорит о тех,
// что уже есть.
const WIKI_LISTS = {
  tile: () => meta?.palette,
  item: () => meta?.items,
  topic: () => meta?.research,
  recipe: () => meta?.recipes,
  raid: () => meta?.missions,
  recruit: () => meta?.recruits,
  faction: () => meta?.factions,
  skill: () => meta?.skills,
  stat: () => meta?.stats,
  perk: () => meta?.perks,
  structure: () => meta?.structures,
};

// Запись палитры по ключу статьи: `{ kind, id, def, entry }`. `def` — индекс,
// он же ключ ко всему остальному интерфейсу; `-1`, если записи нет (статья про
// правило или чистый лор).
function wikiEntry(key) {
  const [kind, id] = String(key).split(":");
  const list = WIKI_LISTS[kind]?.() ?? [];
  const def = list.findIndex((x) => x.id === id);
  return { kind, id, def, entry: def >= 0 ? list[def] : null };
}

// Как статья называется. Заголовок из файла старше палитры: у `lore:` палитры
// нет вовсе, а у правила ярлык живёт в виде (`AUTO_LABEL`).
function wikiName(key) {
  const own = articleTitle(key);
  if (own) return own;
  const { kind, id, entry } = wikiEntry(key);
  if (entry) return entry.label || entry.id;
  if (kind === "rule") return AUTO_LABEL[id] ?? id;
  return id ?? String(key);
}

// Живые факты о записи — **перекличкой палитр**, а не строкой в тексте
// (§12.204, идиома `opensOf`). Цена стеллажа, вход рецепта, опасность заказа
// меняются правкой рулсета, и переписанные в статью они разошлись бы с игрой
// молча: заметить это можно было бы только по жалобе игрока, заплатившего
// другое число.
//
// Набор фактов у каждого вида свой и намеренно короткий: справочник отвечает
// на «что это и зачем», а «сколько сейчас на складе» — вопрос к самому складу
// (§12.80). Дублировать сюда состояние партии нельзя.
function wikiFacts(key) {
  const { kind, id, entry } = wikiEntry(key);
  const rows = [];
  const add = (what, value) => {
    if (value) rows.push([what, value]);
  };
  const known = lastSnap?.techs ?? [];
  const techName = (t) =>
    (meta?.research ?? []).find((r) => r.id === t)?.label || t;
  // Грани статьи (§12.265): тема, которая её открывает, уже стоит строкой
  // «Изучение», и «Открывает: Пробоотборник» в статье «Пробоотборник» —
  // ссылка на саму себя.
  const facets = wikiFacetsOf(key);
  const facetTopic = facets.some((k) => k.startsWith("topic:"));
  if (kind === "tile" && entry) {
    add("Цена", costChips(entry.cost));
    add(
      "Открывает",
      entry.tech && !facetTopic ? esc(techName(entry.tech)) : "",
    );
    add("Роль", esc(tileRoleWords(entry)));
  }
  if (kind === "item" && entry) {
    // Что с предметом делают — теми же свойствами, какими это решает ядро
    // (§12.29: `force` делает вещь надеваемой ровно так же, как `capacity`
    // делает тайл складом). Второго списка «во что годится» не заводим.
    const uses = [];
    if (entry.force > 0) uses.push("надевается в поле");
    if (entry.slot === "back") uses.push("носится за спиной");
    if (entry.nutrition > 0) uses.push("идёт в еду");
    if (entry.mends > 0) uses.push("ускоряет лечение");
    add("Годен", uses.join(" · "));
    if (entry.pockets > 0)
      add(entry.slot === "back" ? "Вмещает" : "Карманы", `ещё ${plural(entry.pockets, "вещь", "вещи", "вещей")} за ходку`);
    if (entry.force) add("Сила", signed(entry.force));
    // Состояние штуки (§12.317): сколько выходов у новой вещи и на сколько
    // лечений хватает аптечки — спрошено у рулсета, а не переписано в текст.
    if (entry.wear > 0)
      add("Выдерживает", plural(entry.wear, "выход", "выхода", "выходов"));
    if (entry.uses > 0)
      add(
        "Заряды",
        plural(entry.uses, "применение", "применения", "применений"),
      );
    // Кто вещь носит (§12.269): то же `skills`, что держит ворота приписки.
    add(
      "Носит",
      [...(entry.skills ?? new Map())]
        .map(([id, n]) => {
          const s = (meta.skills ?? []).find((k) => k.id === id);
          return `кот с «${esc(s?.label || id)}» ${n}`;
        })
        .join(", "),
    );
    add(
      "Понимание",
      entry.requires?.length && !facetTopic
        ? esc(techName(entry.requires[0]))
        : "",
    );
  }
  if (kind === "topic" && entry) {
    // Образец — отдельной строкой от платы (§12.133): вскрытие везёт вещь
    // ногами в лабораторию, и это другое обещание, чем «спишется со склада».
    add("Плата", costChips(entry.cost));
    add("Образец", costChips(entry.specimen));
    add("Даёт", costChips(entry.gives));
    add("Допуск", entry.level > 0 ? `«Наука» ${entry.level}` : "");
    add("Открывает", esc(opensOf(entry, known)));
  }
  if (kind === "recipe" && entry) {
    // Вход у рецепта зовётся `cost` — тем же словом, что и цена тайла: с точки
    // зрения базы это одно и то же, потраченное имущество (§12.30).
    add(entry.salvage ? "Что разбирают" : "Из чего", costChips(entry.cost));
    add("Что выходит", costChips(entry.gives));
  }
  if (kind === "raid" && entry) {
    // У места (§12.631) сложность и добыча свои у каждой ступени.
    const place = placeKindOf(entry);
    const ranks = place?.ranks ?? [];
    add(
      "Сложность",
      !ranks.length && entry.danger > 0 ? String(entry.danger) : "",
    );
    add("Известность", entry.requires > 0 ? `от ${entry.requires}` : "");
    // Добыча под завесой (§12.131): незнакомое называется «??», как в карточке
    // заказа, — тем же `veiled`, а не вторым правилом показа.
    // Где добычу видно на глаз (§12.698), там и справочник знает не больше.
    const i = meta.missions.indexOf(entry);
    const lies = meta.lies?.[i] ?? [0, []];
    const rankLies = meta.place_lies?.[meta.places.indexOf(place)] ?? [];
    if (!ranks.length && lies[0]) add("Лежит", amountChips(...lies, true));
    else if (!ranks.length) add(paidAtEnd(entry) ? "Награда" : "Добыча", costChips(entry.loot, true));
    ranks.forEach((r, k) =>
      add(
        r.label || place.label,
        `<span class="wiki-fact-line wiki-rank">сложность ${r.danger} ${amountChips(...(rankLies[k] ?? [0, []]), !place.look?.named)}</span>`,
      ),
    );
    if (lies[0] || ranks.length) add("На глаз, штук", amountLegend());
    if (place) {
      const { grows, tips } = place;
      add("Растёт", grows > 0 ? `ступень за ${spanText(grows)}` : "");
      add(
        "Подсказка",
        tips > 0 && entry.patron
          ? `${esc(factionName(entry.patron))} называет место при доверии от ${tips}`
          : "",
      );
    }
    add("Заказчик", entry.patron ? esc(factionName(entry.patron)) : "");
  }
  if (kind === "rule") {
    const gate = (meta?.auto_gates ?? []).find((g) => g.kind === id);
    add("Открывает", gate?.tech && !facetTopic ? esc(gate.tech) : "");
  }
  const line = (html) => `<span class="wiki-fact-line">${html}</span>`;
  for (const f of facets) {
    const { kind: fk, entry: fe } = wikiEntry(f);
    if (!fe) continue;
    if (fk === "topic") {
      // Изучение показывается всегда: «как это понять» — вопрос, который
      // возникает раньше ответа, и тема в окне «Наука» стоит с той же ценой.
      const parts = [costChips(fe.cost), costChips(fe.specimen)].filter(
        Boolean,
      );
      if (fe.level > 0) parts.push(`«Наука» ${fe.level}`);
      add("Изучение", line(parts.join(" · ") || "даром"));
    }
    // Рецепт — только открытый: статья знает не больше базы (§12.251).
    if (fk === "recipe" && wikiOwnGate(f)) {
      // Метка снимается тем же показом: окно строится на открытии статьи
      // и кадром не перерисовывается, так что прочитанное гаснет к следующему.
      wikiAdded.delete(f);
      const added = "";
      if (fe.salvage) add("Разбор", line("→ " + costChips(fe.gives) + added));
      else {
        add(
          "Производство",
          line(`${costChips(fe.cost)} → ${costChips(fe.gives)}${added}`),
        );
      }
    }
  }
  if (!rows.length) return "";
  return (
    '<div class="wiki-facts">' +
    rows
      .map(
        ([what, value]) =>
          `<div class="wiki-fact"><span>${esc(what)}</span><span>${value}</span></div>`,
      )
      .join("") +
    "</div>"
  );
}

// Как вещь выглядит — тем же словарём, каким она нарисована в игре (§12.109):
// глиф предмета, тайл его цветом с глифом роли, портрет кандидата. Рецепт
// рисуется своим предметом (`craftItem` — то же правило, что у значка на
// карте). Картинки нет — нет и узла: пустая рамка читалась бы битым файлом.
function wikiPicture(key) {
  const { kind, def, entry } = wikiEntry(key);
  if (!entry) return "";
  let inner = "";
  if (kind === "item") inner = itemGlyph(def, "wiki-glyph");
  if (kind === "recipe") {
    const it = craftItem(def);
    if (it >= 0) inner = itemGlyph(it, "wiki-glyph");
  }
  if (kind === "tile") {
    inner =
      `<span class="wiki-tile" style="background:${entry.color}">` +
      tileGlyphHtml(def, "wiki-glyph") +
      "</span>";
  }
  if (kind === "recruit") inner = portraitHtml(entry.sprite, "wiki-portrait");
  if (kind === "structure") inner = wikiStructPlan(entry);
  return inner ? `<div class="wiki-pic">${inner}</div>` : "";
}

// Объект-штамп — планом (§12.447): его клетки цветом своих тайлов с глифом
// роли, свободные слоты — стульями. Тем же силуэтом (`shapes[0]`, `slots[0]`),
// каким он встаёт под курсором, а не отдельной картинкой: план, разошедшийся
// с палитрой, рассказывал бы о другом объекте.
function wikiStructPlan(d) {
  const cells = d.shapes?.[0] ?? [];
  const slots = d.slots?.[0] ?? [];
  if (!cells.length) return "";
  const all = [...cells, ...slots];
  const w = Math.max(...all.map(([x]) => x)) + 1;
  const h = Math.max(...all.map(([, y]) => y)) + 1;
  const pal = meta?.palette ?? [];
  const html = [
    ...slots.map(
      ([x, y]) =>
        `<span class="wiki-plan-seat" style="grid-column:${x + 1};grid-row:${y + 1}"></span>`,
    ),
    ...cells.map(
      ([x, y, ti]) =>
        `<span class="wiki-plan-cell" style="grid-column:${x + 1};grid-row:${y + 1};` +
        `background:${pal[ti]?.color ?? "#555"}">${tileGlyphHtml(ti, "wiki-plan-glyph")}</span>`,
    ),
  ].join("");
  return (
    `<span class="wiki-plan" style="--cols:${w};--rows:${h};` +
    `--n:${Math.max(w, h)}">${html}</span>`
  );
}

// Роль клетки словами — те же свойства тайла, которыми её знает ядро.
// Существительными, а не значками: значок стоит у предмета и у роли на карте
// (§12.109), а здесь строка объясняет, чем эта роль отличается от соседней.
function tileRoleWords(t) {
  const words = [];
  if (t.capacity > 0) words.push(`хранит ${t.capacity}`);
  if (t.rest > 0) words.push("на ней спят");
  if (t.heal > 0) words.push("лечат раненых");
  words.push(...tileActions(t.id));
  if (t.teaches?.length) words.push("учат");
  if (t.lab) words.push("ведут науку");
  if (t.shop) words.push("делают вещи");
  if (t.trade) words.push("торгуют");
  if (t.gate) words.push("уходят на вылазку");
  if (t.muster) words.push("собирается отряд");
  if (t.relay) words.push("держат связь");
  if (t.solid) words.push("непроходима");
  return words.join(" · ");
}

/// Открыть статью. `back` — чем восстановить окно, из которого пришли; без
/// него закрытие просто вернёт игрока на карту (так открывается дверь тулбара).
///
/// ⚠️ **Переход внутри справочника `back` не трогает.** Игрок, ушедший из
/// склада в «Лом», оттуда в «Стеллаж», а оттуда в «Материаловедение», всё ещё
/// возвращается в склад: цель похода не менялась, менялась глубина сноски.
function openWiki(key, back) {
  // `null` — оглавление: у двери тулбара адресата нет, она ведёт «в
  // справочник вообще».
  const page = key === null || key === WIKI_DIGEST;
  if (!page) key = articleTarget(key);
  if (!page && !hasArticle(key)) return;
  if (!wikiOpen) {
    // Запоминаем возврат **до** `closeOtherWindows`: он погасит то окно, из
    // которого мы и пришли, и спросить его будет уже не у кого.
    setWikiBack(back ?? null);
    wikiTrail = [];
    closeOtherWindows("wiki");
    wikiOpen = true;
  } else if (wikiKey !== key) {
    // Оглавление (`null`) кладём в след наравне со статьёй: игрок, пришедший
    // из него, ждёт вернуться в него же, а не наружу.
    wikiTrail.push(wikiKey);
  }
  wikiKey = key;
  // Прочитанная статья — уже не новость, как бы игрок до неё ни дошёл
  // (ссылкой, значком «i», оглавлением): модалом «Новая запись» она после
  // этого не всплывает.
  if (!page) {
    wikiQueue = wikiQueue.filter((q) => articleTarget(q) !== key);
  }
  buildWikiWindow();
  wikiWinEl.hidden = false;
}

export function closeWikiWindow() {
  if (!wikiOpen) return;
  // Держит страница выжимок (§12.442): из статьи — назад к ним, с самой
  // страницы — никуда, выход один — «Ок».
  if (wikiHeld) {
    if (wikiKey !== WIKI_DIGEST) {
      wikiKey = WIKI_DIGEST;
      wikiTrail = [];
      buildWikiWindow();
    }
    return;
  }
  wikiOpen = false;
  wikiDigest = [];
  wikiKey = null;
  wikiTrail = [];
  wikiWinEl.hidden = true;
  wikiWinEl.innerHTML = "";
  // Узел, над которым висела подсказка, сейчас исчезнет: `mouseleave` по
  // удалённому элементу браузер не шлёт (§12.125).
  hideLiveTip();
  const back = wikiBack;
  setWikiBack(null);
  back?.();
}

/// Шаг назад по прочитанному. Дошли до начала — закрываем окно, то есть
/// возвращаемся туда, откуда пришли: «Назад» у последней статьи и «Закрыть»
/// отвечают на один вопрос, и разные ответы у них были бы ловушкой.
function wikiGoBack() {
  // ⚠️ Пусто и `null` — разные вещи: `null` это оглавление, законная страница
  // справочника. Спроси тут `if (!prev)`, и «Назад» из первой статьи закрывало
  // бы окно вместо возврата в оглавление, из которого игрок в неё и вошёл.
  if (!wikiTrail.length) {
    closeWikiWindow();
    return;
  }
  wikiKey = wikiTrail.pop();
  buildWikiWindow();
}

/// Окно строится **на каждой статье заново**, и это не нарушение §12.118:
/// запрет там про покадровую пересборку, а здесь пересборку заказывает сам
/// игрок кликом — ровно как открытие окна. Синхронизировать тут нечего: текст
/// статьи не меняется от тика, а факты справочник берёт на момент открытия.
/// Дверь тулбара: справочник «вообще», без адресата. Отсюда виден весь лор,
/// в том числе статьи, ни к какой вещи не привязанные (`lore:`) — без двери
/// они были бы недостижимы, потому что значок «i» стоит только у вещей.
export function openWikiDoor() {
  openWiki(null, null);
}

/// Оглавление: все статьи группами, в порядке разделов. Считается **по самим
/// статьям**, а не по второму списку в коде: написали новую — она встала в
/// оглавление сама, и забыть её негде.
function wikiIndexHtml() {
  const groups = [
    ["Мир", "lore"],
    ["Постройки", "tile"],
    ["Объекты", "structure"],
    ["Вещи", "item"],
    ["Наука", "topic"],
    ["Миссии", "raid"],
    ["Коты", "recruit"],
    ["Стороны", "faction"],
    ["Навыки", "skill"],
    ["Врождённое", "stat"],
    ["Перки", "perk"],
    ["Правила", "rule"],
  ];
  const keys = articleKeys();
  return groups
    .map(([title, kind]) => {
      const mine = keys.filter((k) => k.startsWith(kind + ":"));
      if (!mine.length) return "";
      const links = mine
        .map(
          (k) =>
            `<button class="wiki-link" data-key="wikitoc${k}" ` +
            `data-go="${esc(k)}">${esc(wikiName(k))}` +
            "</button>",
        )
        .join("");
      return `<div class="wiki-group"><div class="wiki-group-head">${esc(title)}</div>${links}</div>`;
    })
    .filter(Boolean)
    .join("");
}

function buildWikiWindow() {
  const { box, list, top } = mkWindow(wikiWinEl, "Справочник", () =>
    closeWikiWindow(),
  );
  if (wikiKey === WIKI_DIGEST) {
    // Шапки у страницы выжимок нет (§12.443): «Справочник» и плашка «Новая
    // запись» говорили то, что окно и так говорит собой, а «Закрыть» и «Ок» —
    // одно действие под двумя именами (довод «Назад» ниже). Остаётся «Ок»:
    // он стоит под тем, что прочитано.
    // `hidden` тут не годится: у `.win-top` свой `display: flex`. Отступ
    // списка под шапку уходит вместе с ней — класс на коробке.
    top.style.display = "none";
    box.classList.add("wiki-digest");
    list.innerHTML = wikiDigestHtml();
    return;
  }
  if (wikiKey === null) {
    const toc = wikiIndexHtml();
    // Пустой справочник — законное состояние: файлы могли не доехать, а игра
    // без лора работает. Молчащее окно читалось бы поломкой (§12.53).
    // Своего заголовка у оглавления нет: «Справочник» уже написан рамкой окна
    // (`mkWindow`), и второй такой строкой ниже он читался бы дублем.
    list.innerHTML =
      toc || '<div class="wiki-body"><p>Записей пока нет.</p></div>';
    return;
  }
  const title = wikiName(wikiKey);
  const links = articleLinks(wikiKey).filter((k) => k !== wikiKey);
  const also = links.length
    ? '<div class="wiki-also"><span>Смотри также:</span>' +
      links
        .map(
          (k) =>
            `<button class="wiki-link" data-key="wikialso${k}" ` +
            `data-go="${esc(k)}">${esc(wikiName(k))}</button>`,
        )
        .join("") +
      "</div>"
    : "";
  // «Назад» стоит слева от заголовка и появляется только пройдя хоть шаг:
  // кнопка, которая ведёт туда же, куда «Закрыть», — это два имени одного
  // действия, и игрок будет искать между ними разницу.
  const back = wikiTrail.length
    ? '<button class="tool wiki-back" data-key="wikiback" ' +
      'data-tip="Вернуться к прошлой статье">←</button>'
    : "";
  list.innerHTML =
    '<div class="wiki-head">' +
    back +
    `<div class="wiki-title">${esc(title)}</div>` +
    "</div>" +
    `<div class="wiki-body">${wikiPicture(wikiKey)}${renderArticle(wikiKey, wikiName)}</div>` +
    wikiFacts(wikiKey) +
    also;
}

/// Страница «Новые записи» (§12.441): строка на открывшуюся статью — картинка,
/// имя и выжимка (`::` в тексте статьи), — «Подробнее» у каждой и одно «Ок»
/// внизу. Всплывшая статья целиком читалась как энциклопедия там, где игрок
/// ждал уведомления, и её прокликивали не читая; а после первой вылазки их
/// приходило по пять, и каждая — отдельным модалом.
function wikiDigestHtml() {
  const shown = wikiDigest.filter((k) => hasArticle(k));
  // Строка, на которую уже ведёт ссылка соседней выжимки, не встаёт
  // (§12.456): «Лаборатория — здесь изучают темы» под «Антенной, которая знает,
  // как построить лабораторию» — та же новость дважды. Взаимные ссылки не
  // гасят друг друга.
  const links = new Map(shown.map((k) => [k, gistLinks(k)]));
  const rows = shown
    .filter(
      (k) =>
        !shown.some(
          (j) => j !== k && links.get(j).has(k) && !links.get(k).has(j),
        ),
    )
    .map(
      (k) =>
        '<div class="wiki-gist">' +
        wikiPicture(k) +
        '<div class="wiki-gist-main">' +
        `<div class="wiki-title">${esc(wikiName(k))}</div>` +
        `<div class="wiki-gist-text">${renderGist(k, wikiName)}</div>` +
        "</div>" +
        `<button class="tool wiki-more" data-key="wikimore${esc(k)}" ` +
        `data-go="${esc(k)}">Подробнее</button>` +
        "</div>",
    )
    .join("");
  return (
    rows +
    // Чекбокс, а не кнопка: окно не закрывается, и передумать можно тут же.
    // Вернуть потом — тем же чекбоксом в разделе «Партия».
    '<div class="wiki-gist-foot">' +
    '<label class="wiki-mute" data-tip="Новые статьи справочника не будут ' +
    'всплывать сами. Вернуть можно в разделе «Партия»">' +
    `<input type="checkbox" class="wiki-mute-box"${wikiPopups ? "" : " checked"}>` +
    "Больше не показывать</label>" +
    '<button class="tool primary wiki-ok" data-key="wikiok">Ок</button>' +
    "</div>"
  );
}

// Статья открывается вместе с вещью (§12.251): справочник знает не больше
// базы. Ворота — **те же поля снимка**, по которым сама вещь появляется на
// экране (`tiles_open` у палитры, `seen` у склада, группы окна «Наука»,
// `shownRaid` у штаба, `factions_met` у шапки), а не второй список условий:
// разойдись они, и значок «i» стоял бы у невидимого или пропадал у видимого.
// Навыки, врождённое и перки видны у кота с первого кадра — открыты всегда.
// Грань своей статьи не имеет, а статья владельца открыта, если открыт он сам
// **или любая его грань** (§12.265): изученная тема «Пробоотборник» открывает
// статью о пробоотборнике раньше, чем первый из них сделают, — одним модалом,
// а не тремя по мере того, как откроются тема, рецепт и сам предмет.
function wikiGateOpen(key) {
  if (wikiOwnerOf(key)) return false;
  return wikiOwnGate(key) || wikiFacetsOf(key).some(wikiOwnGate);
}

function wikiOwnGate(key) {
  const snap = lastSnap;
  if (!snap) return true;
  const [kind, id] = String(key).split(":");
  const { def, entry } = wikiEntry(key);
  switch (kind) {
    case "tile":
      // Спрятанное из палитры (`HIDDEN_TILES`) спрятано и здесь: статья о
      // постройке, которую нельзя поставить, — витрина недоделанной механики.
      // Тайл, который встаёт ремонтом руины (шлюз, §12.379), ждёт ещё и
      // обследования (§12.384): пока руина «Неисследованная ячейка», игрок не
      // знает, что за ней шлюз, — и оглавление не говорит этого за неё.
      // Обследованная руина хоть раз стояла на карте (`tiles_built`,
      // монотонно): снос шлюза статью обратно не прячет.
      if (
        (meta?.palette ?? []).some((p) => p.repair === id) &&
        !tileEverBuilt(snap, (p) => p.repair === id)
      )
        return false;
      // Постройка, закрытая темой, но уже стоявшая на карте, — находка
      // (малый ящик из-под завала, §12.404): статья о вещи, которую игрок
      // держит в руках, открывается вместе с ней, а не с темой.
      return (
        def >= 0 &&
        !HIDDEN_TILES.has(id) &&
        ((snap.tiles_open ?? [])[def] !== false ||
          (!!meta?.palette?.[def]?.tech &&
            tileEverBuilt(snap, (p) => p.id === id)))
      );
    case "item": {
      // Личная вещь (§12.256) ресурсом не бывает и «виденной» не считается —
      // её статья открывается с наймом того, кто её приносит (`gear` у
      // кандидата): анализатор приходит вместе с Антенной. До своей темы
      // (`---понято---`) — короткой версией. Отдельной строкой на странице
      // «Новые записи» она не встаёт: на неё ведёт ссылка из выжимки кота
      // (§12.456, §12.458). До §12.458 статья ждала темы целиком, и ссылка
      // «анализатором» в выжимке Антенны на найме была пуста.
      if (entry?.personal) {
        return (meta?.recruits ?? []).some(
          (r, i) =>
            (r.gear ?? []).includes(id) && (snap.recruits ?? [])[i]?.hired,
        );
      }
      // Непонятая вещь (`requires`, §12.131) показывает статью, только если у
      // той есть версия «до понимания» (`---понято---`): полный текст отнял бы
      // у темы-вскрытия её смысл. Без короткой версии статья ждёт понимания.
      const st = (snap.stock ?? [])[def];
      return !!st?.seen && (st.understood !== false || hasTeaser(key));
    }
    case "topic":
      // Тема — только изученная: доступная к изучению стоит в окне «Наука» и
      // там же объясняет себя строкой «Даёт · Открывает». Статья о ней до
      // изучения рассказала бы ответ, который тема и должна добыть, а первое
      // вскрытие открывало разом полтора десятка записей — модалом каждую.
      return !!(snap.topics ?? [])[def]?.known;
    case "recipe":
      return !!(snap.recipes ?? [])[def]?.unlocked;
    case "structure":
      // Объект прячется из палитры ровно как закрытый тайл (§12.126), и тем же
      // ответом ядра открывается его статья (`structures_open`, §12.258): у
      // штампа ворота не только свои, но и всех его клеток.
      return def >= 0 && (snap.structures_open ?? [])[def] !== false;
    case "raid": {
      const r = (snap.raids ?? [])[def];
      // Заказ живёт за дверью «Вылазки» (§12.385): пока её нет (не докопались
      // до шлюза, §12.367), статья о миссии рассказывала бы о том, куда идти
      // некуда. Ворота — та же память двери `exitSeen`, монотонная.
      return !!exitSeen && !!r && (r.met || (r.unlocked && r.possible));
    }
    case "recruit": {
      const r = (snap.recruits ?? [])[def];
      return !!r && (r.hired || r.unlocked);
    }
    case "faction":
      return !!(snap.factions_met ?? [])[def];
    case "perk":
      // Перк — статья о коте, который его несёт (§12.382): пока такого на базе
      // нет, «Знание троп» в оглавлении рассказывало бы о кандидате, которого
      // игрок ещё не встретил. В плену и в поле кот базы остаётся её котом.
      return (snap.entities ?? []).some((e) => (e.perks ?? []).includes(id));
    case "skill": {
      // Навык — тем же правилом (§12.383): статья открыта, пока хоть один кот
      // базы держит его на первом уровне и выше. Ноль — «не умеет», и так же
      // его не пишет подсказка кота: накопленный опыт ниже порога навыком
      // ещё не стал.
      const si = (meta?.skills ?? []).findIndex((s) => s.id === id);
      return (
        si >= 0 &&
        (snap.entities ?? []).some((e) => (e.skills?.[si]?.level ?? 0) > 0)
      );
    }
    case "rule":
      // `auto_tidy` занято самим тумблером (§12.96), поэтому ворота уборки
      // едут полем `auto_tidy_open` (§12.401).
      return !!snap[id === "tidy" ? "auto_tidy_open" : `auto_${id}`];
    case "lore":
      return loreOpen(id, snap);
    default:
      return true;
  }
}

// Лор без вещи-владельца открывается вещью, о которой он рассказывает.
// Не названное здесь (мир, эсперы, база, вылазки, кольцо) — то, что игрок
// видит с первого кадра.
function loreOpen(id, snap) {
  const tileOpen = (has) => {
    const def = (meta?.palette ?? []).findIndex(has);
    return def >= 0 && (snap.tiles_open ?? [])[def] !== false;
  };
  switch (id) {
    case "science":
      // Статья ждёт достроенной лаборатории, а не открытой: открывает её
      // пришедший учёный, и модал «Наука» тем же кликом, что и найм, —
      // лекция поверх новости «можно строить».
      return tileEverBuilt(snap, (p) => p.lab);
    case "trade":
      return snap.money_seen || tileOpen((p) => p.trade);
    case "standing":
      return (snap.factions_met ?? []).some(Boolean);
    case "fame":
      return (snap.fame ?? 0) > 0;
    case "raids":
      // Статья — про отряд за столом брифинга, силу и плен (§12.386): первые
      // вылазки партии идут одиночками без стола, и до него она говорила бы
      // о механике, которой ещё нет. Открывается вместе со статьёй стола —
      // то есть когда стол встал в палитру, а не когда его построили.
      return wikiOwnGate("structure:muster");
    default:
      return true;
  }
}

// Одна вещь — одна статья (§12.265, обобщает §12.251). Тема, рецепт и разбор
// — не отдельные вещи, а грани той, о которой они: игрок спрашивает про
// «Пробоотборник», а не про «тему Пробоотборник», «рецепт Пробоотборник» и
// «разбор пробоотборника», и четыре одноимённых статьи с четырьмя цитатами
// читаются четырьмя разными пробоотборниками. Грань переадресуется к
// владельцу, а тот показывает её строкой фактов («Изучение», «Производство»,
// «Разбор»).
//
// Рецепт принадлежит своему предмету (разбор — входу, прочие — выходу, как
// значок `craftItem`). Тема — тому **единственному**, что она открывает
// (рецепты считаются их предметом, клетка-внутренность — своим объектом), а
// если открывает она больше — одноимённой постройке (§12.251). Тема, которая
// открывает вылазку или другие темы, остаётся своей статьёй: это ступень, а не
// грань. Считается перекличкой палитр, а не списком пар.
//
// ⚠️ Дословно `wiki_owner` в `src/tests/wiki.rs`: сторож по нему решает, какой
// статьи не должно быть в файлах, — разойдись они, и грань останется без
// владельца или с мёртвым текстом.
let wikiOwners = null;

let wikiOwnersMeta = null;

function wikiOwnerOf(key) {
  if (wikiOwnersMeta !== meta) {
    wikiOwnersMeta = meta;
    wikiOwners = new Map();
    const recipeOwner = (def) => {
      const it = craftItem(def);
      return it >= 0 ? `item:${meta.items[it].id}` : null;
    };
    (meta?.recipes ?? []).forEach((r, i) => {
      const o = recipeOwner(i);
      if (o) wikiOwners.set(`recipe:${r.id}`, o);
    });
    const pal = meta?.palette ?? [];
    for (const t of meta?.research ?? []) {
      const id = t.id;
      const opens = [];
      pal
        .filter((p) => p.tech === id && !p.internal)
        .forEach((p) => opens.push(`tile:${p.id}`));
      (meta?.structures ?? [])
        .filter(
          // Объект со своей технологией открывает она, а не его клетки
          // (§12.287): у большой парты клетки те же, что у парты.
          (d) =>
            d.tech === id ||
            (!d.tech &&
              (d.shapes?.[0] ?? []).some(
                ([, , ti]) => pal[ti]?.internal && pal[ti]?.tech === id,
              )),
        )
        .forEach((d) => opens.push(`structure:${d.id}`));
      (meta?.missions ?? [])
        .filter((m) => m.tech === id)
        .forEach(() => opens.push(null));
      (meta?.research ?? [])
        .filter((r) => (r.requires ?? []).includes(id))
        .forEach(() => opens.push(null));
      (meta?.recipes ?? []).forEach((r, i) => {
        if ((r.requires ?? []).includes(id)) opens.push(recipeOwner(i));
      });
      (meta?.items ?? [])
        .filter((it) => (it.requires ?? []).includes(id))
        .forEach((it) => opens.push(`item:${it.id}`));
      for (const g of meta?.auto_gates ?? []) {
        // `auto_gates` везёт ярлык темы, а не `id` (см. `opensOf`).
        if (g.tech === id || (t.label && g.tech === t.label)) {
          opens.push(`rule:${g.kind}`);
        }
      }
      const one = [...new Set(opens)];
      let owner = one.length === 1 ? one[0] : null;
      if (!owner) {
        const name = t.label || t.id;
        const tile = pal.find(
          (p) => p.tech === id && (p.label || p.id) === name,
        );
        const st = (meta?.structures ?? []).find(
          (d) => d.tech === id && (d.label || d.id) === name,
        );
        owner = tile ? `tile:${tile.id}` : st ? `structure:${st.id}` : null;
      }
      if (owner) wikiOwners.set(`topic:${id}`, owner);
    }
  }
  return wikiOwners.get(String(key)) ?? null;
}

// Грани статьи — ключи, которые к ней переадресуются: темы первыми, потом
// рецепты (так они и стоят в дереве: сперва узнать, потом делать).
function wikiFacetsOf(key) {
  wikiOwnerOf(key);
  const out = [];
  for (const [k, o] of wikiOwners) if (o === key) out.push(k);
  return out.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

// Что было открыто прошлым снимком. `null` — базовой линии ещё нет: первый
// снимок партии (новой или загруженной) её снимает и новостью не объявляется,
// ровно как `goalsDoneSeen` и лента §12.120.
let wikiOpenSeen = null;

// Нанятые кандидаты, уже виденные выжимкой (§12.454): статья кота всплывает,
// когда он впервые встал на базе, а не когда откликнулся. `null` — базовой
// линии ещё нет, её снимает первый снимок, как у `wikiOpenSeen`.
let wikiHiredSeen = null;

// Статьи, открывшиеся и ещё не показанные. Показываются **все разом**, одной
// страницей «Новые записи» (§12.441), и только когда никакое окно не открыто:
// модал поверх штаба стёр бы ответ, за которым игрок туда пошёл (§12.101).
let wikiQueue = [];

// Всплывают ли открывшиеся статьи модалом. Выбор игрока, а не партии: живёт
// в `localStorage` рядом с видом 3/4 и звуком, новая партия его не сбрасывает.
// Выключенные модалы не гасят меток «дополнено» в оглавлении: статья
// открылась, просто без окна поверх карты.
const WIKI_POPUPS_KEY = "sp.wikiPopups";

export let wikiPopups = localStorage.getItem(WIKI_POPUPS_KEY) !== "off";

// Чекбокс «Больше не показывать» в разделе «Партия»: второй вход в тот же
// выбор, что и чекбокс внизу всплывшей статьи.
export let wikiMuteBox = null;

export function setWikiPopups(on) {
  wikiPopups = on;
  localStorage.setItem(WIKI_POPUPS_KEY, on ? "on" : "off");
  if (!on) wikiQueue = [];
  if (wikiMuteBox) wikiMuteBox.checked = !on;
}

// Грани, открывшиеся позже своей статьи (§12.265): рецепт пробоотборника,
// пришедший после статьи о нём. Статья всплывает модалом «Запись дополнена»,
// а новая строка фактов носит метку «дополнено» (и в оглавлении, если модал
// закрыли, не дочитав очередь), пока статью не откроют. `null` у базовой
// линии — как у `wikiOpenSeen`: первый снимок партии новостью не объявляется.
let wikiFacetsSeen = null;

const wikiAdded = new Set();

function noteWikiFacets(open) {
  const now = new Set();
  for (const k of open.keys()) {
    for (const f of wikiFacetsOf(k)) if (wikiOwnGate(f)) now.add(f);
  }
  if (wikiFacetsSeen !== null) {
    for (const f of now) {
      const owner = wikiOwnerOf(f);
      // Статья открылась этим же снимком — её объявит «Новая запись»,
      // и метка поверх неё сказала бы то же второй раз.
      // Модалом дополнение не всплывает (§12.441): оно почти всегда
      // приходит вместе с новостью о самой вещи, и вторая всплывашка рядом —
      // шум. Его несёт метка «дополнено» у строки фактов и в оглавлении.
      if (!wikiFacetsSeen.has(f) && wikiOpenSeen?.has(owner)) wikiAdded.add(f);
    }
  }
  wikiFacetsSeen = now;
}

/// Новый мир: что было открыто в прошлом, ему ни к чему.
export function resetWiki() {
  wikiOpenSeen = null;
  wikiHiredSeen = null;
  wikiQueue = [];
  wikiAnnounced.clear();
  // Выжимки прошлой партии новому миру ни к чему (§12.442): отпускаем
  // держащую страницу и закрываем её, а отложенное за ней — про чужой мир.
  wikiHeld = false;
  wikiAfter = [];
  closeWikiWindow();
  wikiFacetsSeen = null;
  wikiAdded.clear();
}

export function noteWikiOpened() {
  // ⚠️ Справочник грузится параллельно миру и не блокирует старт (§12.204), а
  // партия из автосейва поднимается быстрее файлов. Базовая линия, снятая до
  // них, пуста — и доехавшие статьи всплывали бы модалом «Новая запись» все
  // разом на каждой перезагрузке. Линию снимает первый снимок **после** загрузки.
  if (!wikiReady()) return;
  // Помним и версию: переход «коротко → полно» (вещь поняли) новой записью
  // не считается и модалом не всплывает (§12.441), как дополнение гранью.
  const open = new Map(articleKeys().map((k) => [k, articleStage(k)]));
  noteWikiFacets(open);
  if (wikiOpenSeen !== null) {
    for (const k of open.keys()) {
      const was = wikiOpenSeen.get(k);
      if (was !== undefined || wikiQueue.includes(k)) continue;
      if (wikiSilent(k)) continue;
      // Кандидат (§12.454): статья открывается откликом, а выжимкой всплывает
      // найм — ниже. Отклик и так виден точкой на двери «Найм».
      if (k.startsWith("recruit:")) continue;
      wikiQueue.push(k);
      if (wikiPopups) wikiAnnounced.set(k, lastSnap?.tick ?? 0);
    }
  }
  wikiOpenSeen = open;
  // Кот встал на базе впервые (§12.454) — нанятый, найденный или пришедший
  // сам: всё это `hired` у его записи.
  const hired = new Set();
  (lastSnap?.recruits ?? []).forEach((r, i) => {
    if (r?.hired) hired.add(i);
  });
  if (wikiHiredSeen !== null) {
    for (const i of hired) {
      if (wikiHiredSeen.has(i)) continue;
      const k = `recruit:${meta?.recruits?.[i]?.id}`;
      if (!open.has(k) || wikiQueue.includes(k)) continue;
      wikiQueue.push(k);
      if (wikiPopups) wikiAnnounced.set(k, lastSnap?.tick ?? 0);
    }
  }
  wikiHiredSeen = hired;
  // Базовую линию ведём и при выключенных модалах: включённые обратно, они
  // не должны вывалить всё, что открылось за это время.
  if (!wikiPopups) wikiQueue = [];
  if (!wikiQueue.length || WINDOWS.some(([, isOpen]) => isOpen())) return;
  wikiDigest = wikiQueue;
  wikiQueue = [];
  openWiki(WIKI_DIGEST, null);
  // Всплывшее окно звучит (§12.453): оно ставит партию на паузу, и тихое
  // появление легко принять за зависание.
  play("entry");
  wikiHeld = true;
}

export function setWikiMuteBox(v) {
  wikiMuteBox = v;
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initWiki() {
  // Пока страница держит, всё мимо её коробки гаснет **на захвате**, до любых
  // слушателей игры: перечислять двери, «Базу», карту и рейку поимённо значило
  // бы завести список, который однажды забудут пополнить.
  for (const type of [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "click",
    "dblclick",
    "contextmenu",
    "wheel",
  ]) {
    window.addEventListener(
      type,
      (e) => {
        if (!wikiHeld) return;
        const box = wikiWinEl.querySelector(".win-box");
        if (box && e.target instanceof Node && box.contains(e.target)) return;
        e.stopPropagation();
        e.preventDefault();
      },
      { capture: true, passive: false },
    );
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (!wikiHeld) return;
      const box = wikiWinEl.querySelector(".win-box");
      // Пробел по чекбоксу «Больше не показывать» — его законный жест.
      if (box && e.target instanceof Node && box.contains(e.target)) {
        if (e.target instanceof HTMLInputElement) return;
      }
      e.stopPropagation();
      e.preventDefault();
      // Enter на странице выжимок — то же «Ок»: прочитал, понял.
      if (e.key === "Enter" && !e.repeat && wikiKey === WIKI_DIGEST) {
        wikiAcknowledge();
      }
    },
    { capture: true },
  );
  // Клики внутри справочника — делегированием и парой `mousedown`/`mouseup`, как
  // во всех окнах (§12.84). Ключ у каждой кнопки свой (`data-key`), иначе ссылки
  // на одну статью из разных мест поделили бы обработчик.
  onPanelClick(wikiWinEl, ".wiki-link", (b) => openWiki(b.dataset.go));
  onPanelClick(wikiWinEl, ".wiki-back", () => wikiGoBack());
  onPanelClick(wikiWinEl, ".wiki-more", (b) => openWiki(b.dataset.go));
  onPanelClick(wikiWinEl, ".wiki-ok", () => wikiAcknowledge());
  // Окно справочника перестраивается только кликом игрока (`buildWikiWindow`),
  // а не кадром, поэтому родное `change` у чекбокса доходит (§12.84 тут не
  // про него). Слушатель один, на окне.
  wikiWinEl.addEventListener("change", (e) => {
    if (
      e.target instanceof HTMLInputElement &&
      e.target.matches(".wiki-mute-box")
    )
      setWikiPopups(!e.target.checked);
  });
  // Значок «i» ловится **на документе**: он стоит в десятке разных панелей и
  // окон, и вешать по слушателю на каждую — это тот же список из десяти мест,
  // который однажды забудут пополнить (довод `onPanelClick` про делегирование).
  // Возврат считается здесь же: какое окно было открыто, знает только реестр.
  onPanelClick(document, ".wiki-mark", (b) => {
    const open = topWindow();
    // Экран справочник не закрывает (§12.308): штаб и так останется под ним, а
    // возврат построил бы его заново и сбросил бы прокрутку.
    openWiki(b.dataset.go, open && !SCREENS.has(open[0]) ? open[3]() : null);
  });
  setArticleGate(wikiGateOpen);
  setArticleAlias((key) => wikiOwnerOf(key) ?? key);
  // Короткая версия — у предмета, который база видела, но ещё не поняла.
  setArticleTeased((key) => {
    const tech = teaserTech(key);
    if (tech) return !(lastSnap?.techs ?? []).includes(tech);
    const [kind] = String(key).split(":");
    if (kind !== "item") return false;
    const { def } = wikiEntry(key);
    return (lastSnap?.stock ?? [])[def]?.understood === false;
  });
}
