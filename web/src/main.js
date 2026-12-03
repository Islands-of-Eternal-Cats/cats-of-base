// Главный поток: PixiJS-рендер + ввод игрока. Логики нет — рисуем данные из воркера
// и шлём команды (постройка тайлов, приказы движения).

import { Application, Container, Graphics, Text } from "pixi.js";
import {
  DOOR_GLYPHS,
  ITEM_GLYPHS,
  RUIN_GLYPHS,
  SITE_GLYPHS,
  STAT_GLYPHS,
  TILE_GLYPHS,
} from "./glyphs.js";
import { createLighting } from "./light.js";
import { blightBlob, terrainTexture } from "./terrain.js";
import {
  COVERS_CELL,
  drawGlass,
  drawGrid,
  drawOblique,
  LOOKS_LIKE,
  prop as obliqueProp,
  sconceCells,
  surfaceRise,
  wallRise,
} from "./oblique.js";
import {
  articleKeys,
  articleLinks,
  articleStage,
  articleTitle,
  hasArticle,
  hasTeaser,
  loadWiki,
  wikiReady,
  articleTarget,
  renderArticle,
  renderGist,
  gistLinks,
  setArticleAlias,
  setArticleGate,
  setArticleTeased,
  teaserTech,
} from "./wiki.js";
import {
  play,
  setBusOn,
  setMuted,
  setPaused,
  setVolume,
  soundPrefs,
} from "./sound.js";

const TILE = 28;

const COLORS = {
  bg: 0x0e0f13,
  empty: 0x14161d, // непостроенная (непроходимая) ячейка
  gridLine: 0x262c3a,
  // Пейнт-овер (ветка `paintover`): материалы, а не отладочные оттенки.
  rock: 0x16171c, // скала за стенами базы
  rockSpeck: 0x1e2027, // крап на скале
  floor: 0x3a3e47, // бетон пола, к нему подмешивается цвет комнаты
  seam: 0x1c1e24, // шов между плитами
  wall: 0x4a4e5a, // стена по периметру базы
  wallLight: 0x676c7a, // блик по верху стены
  shadow: 0x000000,
  select: 0x6cf0a0, // выбор кота / метка цели / взведённая клетка
  act: 0xffc857, // наведение с котом в руке: приказ сделает дело с вещью или откроет дверь
  placeable: 0x6cf0a0, // режим стройки: сюда тайл в руке поставить можно (§12.302)
  cell: 0x9fb0ff, // осмотренная клетка: уголки вокруг того, о чём говорит панель
  erase: 0xff5566,
  // Хром режима стройки. Цвет самого тайла для этого не годится: тайлы тёмные
  // (пол — почти фон), и плашка с рамкой вокруг карты в нём не читались бы —
  // то есть режим снова стал бы тихим. Тайл показывается свотчем внутри плашки.
  build: 0x7fa6ff,
  stuck: 0xff9a3c, // кот замурован / приказ невыполним
  scrap: 0xc9a227, // материал по умолчанию, если палитра предметов пуста
  rest: 0x7fd6b5, // сон: бодрость в панели и «зззз» над спящим котом
  study: 0xb08fde, // учёба: книжка над котом, сидящим за партой
  craft: 0x6ee0e8, // производство: полоска прогресса в ячейке станка (§12.155)
  wound: 0xff5566, // ранение: крест над лежачим — тот же красный, что у стирания
  unit: {
    cat_excellent: 0xe0c060,
    cat_helper: 0x8fb8de,
  },
  unitDefault: 0xcccccc,
};

// Правило доступа (§12.111) словом. Живёт одной строкой, потому что говорит его
// и кнопка палитры, и подсказка: крест на карте отвечает «сюда нельзя», а
// почему — обязано быть написано (§12.53).
const ACCESS_HINT =
  "Полке нужен проход: клетку, у которой полки со всех четырёх сторон, " +
  "разметить нельзя — к ней не подойти";

// Зонирование (§12.157) тем же словом. Пары свойств живут в рулсете, поэтому
// перечень несовместимых комнат **считается перекличкой палитр** (идиома
// `opensOf`), а не переписан сюда списком имён: второй список разошёлся бы с
// воротами на первой же правке контента.
const ZONING_PAIRS = [
  ["quiet", "noisy", "Нужна тишина: не ставится вплотную к"],
  ["clean", "dirty", "Нужна чистота: не ставится вплотную к"],
  ["noisy", "quiet", "Шумно: не ставится вплотную к"],
  ["dirty", "clean", "Грязно: не ставится вплотную к"],
];

// Причины отказа для этого тайла — одной строкой (§12.53). Пусто, если тайл
// правилам разметки не подчиняется вовсе.
//
// ⚠️ Перечень режется **известными технологиями**, теми же, что прячут кнопку
// (§12.126): закрытая наукой комната в палитре не показывается вовсе, и назвать
// её в чужой подсказке значит рассказать о механике, которой для игрока ещё
// нет. Поэтому подсказка и пересчитывается покадрово (`syncTileHints`), а не
// один раз при сборке палитры: открытая технология обязана дописать себя сама.
function placementHint(def, known = []) {
  const hints = [];
  // Слой (§12.237): крест на пустоте под постройкой без слова читался бы
  // поломкой. Есть ли слои вообще, решает рулсет — основанием в палитре.
  // У улучшения (§12.238) основа своя — её и называем.
  if ((meta.palette ?? []).some((t) => t.base)) {
    const on = def.on && (meta.palette ?? []).find((t) => t.id === def.on);
    // Основа названа первой: шлюз — выход наверх, но ставится на руину
    // (§12.376), а не на пустоту.
    hints.push(
      on
        ? `Ставится поверх: ${on.label || on.id}`
        : def.base || def.surface
          ? "Кладётся на пустоту"
          : "Ставится только на пол",
    );
  }
  // Верхний ряд только для выходов (§12.348): пол туда не кладётся, а на
  // карте ряд ничем не отмечен, — без слова крест на нём читался бы поломкой.
  if (def.base && (meta.palette ?? []).some((t) => t.surface))
    hints.push("Не в верхнем ряду: он только для выходов наверх");
  if (def.solid) hints.push(ACCESS_HINT);
  // Выход на поверхность (§12.348): где именно — решает ядро маской, а слово
  // говорит, почему зелёным горит один верхний ряд.
  if (def.surface) {
    hints.push("Только в верхнем ряду: это выход наверх");
    // Подход (§12.348): строят его с соседней клетки, и без слова тусклый
    // верхний ряд вдали от базы читался бы поломкой.
    hints.push("Нужен пол или шлюз рядом: оттуда его строят");
  }
  for (const [has, avoids, say] of ZONING_PAIRS) {
    if (!def[has]) continue;
    const names = (meta.palette ?? [])
      .filter((t) => t[avoids] && (!t.tech || known.includes(t.tech)))
      .map((t) => t.label || t.id);
    if (names.length) hints.push(`${say} ${names.join(", ")}`);
  }
  return hints.join(" · ");
}

// --- глифы (§12.109) -------------------------------------------------------
//
// Предмет и роль клетки рисуются значком, а не цветным квадратиком. Квадратик
// был честной краской, но пустой формой: `▪60 ▪6 ▪0 ▪0 ▪6 ▪0` в шапке — это
// шесть абстракций, которые игрок обязан выучить прежде, чем прочтёт хоть одно
// число. Краска при этом никуда не делась: глиф красится тем же цветом из
// рулсета (`currentColor`), то есть словарь не заменён, а дополнен формой.
//
// Граница у этого одна и держать её надо твёрдо: **глиф заменяет
// существительное, но никогда — причину**. Отказ кнопки, срок, доля и вилка
// состава остаются словами (§12.53, §12.71): «готовы идти 0, а нужно 1»
// пиктограммой не сказать, не соврав.
//
// Контуры лежат в `glyphs.js` одним списком на HTML и на карту — второй набор
// однажды разъедется, и паёк в шапке перестанет быть пайком в лапах у кота.

/// Вставляет `<symbol>`-спрайт в документ. Зовётся один раз при старте: панели
/// перерисовываются каждым кадром через `innerHTML`, и `<use href="#...">` —
/// единственная форма, при которой контур не пересобирается по сотне раз в
/// секунду. Прячем не через `hidden` (его перебивает `display` из вёрстки —
/// на этом уже попадались), а собственным `display: none`.
function installGlyphSprite() {
  const sym = (prefix, table) =>
    Object.entries(table)
      .map(
        ([id, d]) =>
          `<symbol id="g-${prefix}-${id}" viewBox="0 0 24 24">` +
          `<path d="${d}"/></symbol>`,
      )
      .join("");
  document.body.insertAdjacentHTML(
    "afterbegin",
    '<svg id="glyph-sprite" style="display:none" aria-hidden="true">' +
      sym("item", ITEM_GLYPHS) +
      sym("tile", TILE_GLYPHS) +
      sym("door", DOOR_GLYPHS) +
      sym("stat", STAT_GLYPHS) +
      "</svg>",
  );
}
installGlyphSprite();

/// Разметка одного глифа. `color` идёт инлайном, потому что краска у предмета
/// приезжает из рулсета, а не из темы: контур залит `currentColor`.
function glyphHtml(sym, color, cls = "") {
  return (
    `<svg class="glyph ${cls}" style="color:${color}" aria-hidden="true">` +
    `<use href="#${sym}"/></svg>`
  );
}

/// Глиф предмета по индексу палитры `items:`.
///
/// Рулсет — контент, и предмет в нём заводится без спроса у вида: у своего
/// глифа для него нет, и падать на этом нельзя. Такой предмет остаётся цветным
/// квадратиком — ровно тем, чем были все шестеро до §12.109.
// Сюжетная вещь, которой на базе больше нет (§12.418): её строку не показывают
// ни шапка, ни «Ресурсы». Карта приходит один раз и уходит в пыльный стол, и
// навсегда оставшаяся «Карта 0» звала бы её ждать. Флаг — контент (`keepsake`),
// счёт — тот же снимок, что у шапки: склад и пол с лапами.
function keepsakeGone(i) {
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

function itemGlyph(i, cls = "") {
  const it = (meta?.items ?? [])[i];
  if (!it) return "";
  return ITEM_GLYPHS[it.id]
    ? glyphHtml(`g-item-${it.id}`, it.color, cls)
    : `<i class="chip" style="background:${it.color}"></i>`;
}

/// Полные характеристики кота словами, без единой шкалы (§12.53): подсказка на
/// портрете в штабе. Набирая отряд, игрок решает не «кто сильнее в поле» — на
/// это отвечает строка рядом, — а «кого нельзя отсюда забирать»: учёного с
/// «Наукой», носильщика с перком. Ответ на это стоит в «Личном деле», то есть
/// в другом окне и по коту за раз, а решение принимают здесь и списком.
///
/// Полосок тут нет намеренно: подсказка живёт под курсором и читается за
/// секунду, а доля до следующего уровня на выбор в отряд не влияет — влияет
/// сам уровень. Порядок тот же, что в панели кота: врождённое и перки до
/// навыков, потому что объясняют их пределы (§12.42).
function catFacts(e) {
  const lines = [];
  const born = (meta.stats ?? [])
    .map((st, i) => `${st.label || st.id} ${e.stats?.[i] ?? 0}`)
    .concat((e.perks ?? []).map((id) => perkLabel(id)));
  if (born.length) lines.push(born.join(" · "));
  // Нулевой навык не пишем вовсе — даже с накопленным опытом: подсказку читают
  // за секунду, а «Ремесло 0» на выбор в отряд не влияет ничем и топит в себе
  // те два домена, ради которых кота с вылазки и снимают.
  const skills = (meta.skills ?? [])
    .map((def, i) => {
      const s = e.skills?.[i];
      if (!s || s.level === 0) return "";
      const capped = s.cap > 0 && s.level >= s.cap;
      // Упёршийся навык говорит об этом словом: «Наука 3 (предел)» отвечает на
      // «подучить ли его ещё», не открывая «Личное дело».
      return `${def.label || def.id} ${s.level}${capped ? " (предел)" : ""}`;
    })
    .filter(Boolean);
  lines.push(skills.length ? skills.join(" · ") : "навыков пока нет");
  return lines.join("\n");
}

/// Портрет кота (§12.109). Ключ — `sprite` из рулсета, тот же, которым красится
/// силуэт на карте: коты в списках звались `excellent / sp2 / sp3`, и отряд
/// набирался из трёх строк текста.
///
/// Сюда ушёл концепт-арт из `mockup/`, и это единственное место, где он
/// работает: на тайле в 40 px фотореализм превращается в пятно, а в панели для
/// него есть и место, и повод — решение о коте принимают, глядя на его строку.
///
/// `<img>` с постоянным `src`, а не инлайн: штаб перерисовывается **целиком
/// каждым кадром** (§12.71), и всё остальное браузер взял бы из сети шестьдесят
/// раз в секунду. По тому же адресу файла он отдаёт кэш.
function portraitHtml(sprite, cls = "", tip = "") {
  if (!sprite) return "";
  return (
    `<img class="portrait ${cls}"${tip ? ` data-tip="${esc(tip)}"` : ""} src="${import.meta.env.BASE_URL}portraits/${encodeURIComponent(sprite)}.png" ` +
    // Нет файла под этот `sprite` — прячем сам узел: рулсет заводит котов без
    // спроса у вида, и битая картинка в списке хуже, чем её отсутствие.
    `alt="" aria-hidden="true" onerror="this.hidden=true">`
  );
}

/// Глиф тайла по индексу палитры `tiles:`. У «Пола» его нет — это фон, а не
/// роль, — и пустая строка здесь законный ответ, а не промах.
function tileGlyphHtml(i, cls = "") {
  const t = (meta?.palette ?? [])[i];
  if (!t || !TILE_GLYPHS[t.id]) return "";
  return glyphHtml(`g-tile-${t.id}`, t.color, cls);
}

const stageEl = document.getElementById("stage");
const tickEl = document.getElementById("tick");
const perfEl = document.getElementById("perf");
const scrapEl = document.getElementById("scrap");
// Фишки склада в шапке — дверь в окно «Склад» (§12.100): числа уже стоят здесь,
// а окно это их подробность. Отдельной кнопки для этого не заводим — она стояла
// бы вплотную к тому, что и так про склад.
//
// ⚠️ Ловится это парой `mousedown`/`mouseup`, а **не** `click`, — пятое лицо тех
// же граблей, что `onPanelClick` и покадровые `sync*` (§12.84). Содержимое шапки
// переписывается `innerHTML` каждым снапшотом (~16 мс), а клик человека длится
// сотни миллисекунд: нажатие приходится на один `<span>`, отпускание — на
// другой, уже несуществующий. Chrome в этом случае отдаёт `click` живому предку
// (самому `#scrap`), Firefox не отдаёт **никому**, и дверь в склад молча
// исчезала. Семантика клика цела: нажал на числах, увёл курсор, отпустил в
// стороне — ничего не произошло.
scrapEl.style.cursor = "pointer";
scrapEl.dataset.tip = "Открыть склад";
let scrapArmed = false;
scrapEl.addEventListener("mousedown", () => {
  scrapArmed = true;
});
scrapEl.addEventListener("mouseup", () => {
  if (scrapArmed) openStockWindow();
  scrapArmed = false;
});
// Отпустили не над шапкой — взвод снимаем: иначе следующее отпускание над ней,
// уже без нажатия, откроет окно.
window.addEventListener("mouseup", () => {
  scrapArmed = false;
});
const catEl = document.getElementById("cat");
const cellEl = document.getElementById("cell");
// ⚠️ Панель клетки перерисовывается каждым снапшотом целиком, поэтому её
// единственная кнопка идёт делегированием и парой `mousedown`/`mouseup`
// (§12.80, §12.95): узел кнопки живёт один кадр, а клик человека — сотню
// миллисекунд. Регистрируется один раз, здесь, а не при отрисовке панели.
// Руина (§12.379): «Обследовать», потом «Починить» — работу берёт любой
// свободный кот; конкретного посылают приказом по самой клетке.
onPanelClick(
  cellEl,
  ".ruin-fix",
  (b) =>
    // Нечем чинить (§12.419) — кнопка тусклая, причина в подсказке.
    b.classList.contains("off") ||
    sendAction({ type: "fix", x: Number(b.dataset.x), y: Number(b.dataset.y) }),
);
// Завал (§12.381): «Расчистить» (до §12.448 «Разобрать») — тот же снос, что ластиком на клетке.
// Только эту клетку (§12.449, отменяет «берёт в руку» §12.432): инструмент в
// руке молча меняет смысл следующего клика по карте — клик по коту размечал бы
// завал под ним. Инструмент на всю базу предлагает кнопка в тулбаре, которая
// встаёт с кольцом «новое» после первого разбора.
onPanelClick(cellEl, ".rubble-clear", (b) =>
  sendAction({
    type: "dismantle",
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
  }),
);
onPanelClick(cellEl, ".store-mark", (b) =>
  sendAction({
    type: "store",
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
    w: 1,
    h: 1,
  }),
);
const missionEl = document.getElementById("mission");
const captiveEl = document.getElementById("captive");
const researchEl = document.getElementById("research");
const craftEl = document.getElementById("craft");
const dealEl = document.getElementById("deal");
const tapeEl = document.getElementById("tickers");
const watchEl = document.getElementById("watch");
const noteEl = document.getElementById("note");
const goalsEl = document.getElementById("goals");
const goalsToggleEl = document.getElementById("goals-toggle");
const finaleEl = document.getElementById("finale");
const menuEl = document.getElementById("mainmenu");
const countdownEl = document.getElementById("countdown");
const raidWinEl = document.getElementById("raidwin");
raidWinEl.classList.add("screen");
const stockWinEl = document.getElementById("stockwin");
// Реестры-окна (§12.118): «Наука» и «Найм» — списки, из которых выбирают одно
// из многих, и в колонке тулбара они не помещались.
const sciWinEl = document.getElementById("sciwin");
const hireWinEl = document.getElementById("hirewin");
const buyWinEl = document.getElementById("buywin");
const setWinEl = document.getElementById("setwin");
const binWinEl = document.getElementById("binwin");
const dossierEl = document.getElementById("dossier");

const toastsEl = document.getElementById("toasts");
const newsEl = document.getElementById("news");
const liveTipEl = document.getElementById("livetip");

// Кнопки внутри панелей вешаются **делегированием, один раз на контейнер**, и
// ловятся парой `mousedown`/`mouseup`, а не `click`.
//
// Панели перерисовываются каждым снапшотом (~16 мс) целиком, через `innerHTML`:
// прогресс тикает, и разметка честно меняется. Значит узел кнопки живёт один
// кадр, а человеческий клик длится сотню миллисекунд — между нажатием и
// отпусканием узел успевает смениться несколько раз.
//
// Делегирования на контейнер для этого **мало**, и это была вторая серия того
// же бага. Браузер шлёт `click` ближайшему общему предку нажатия и отпускания,
// то есть контейнеру, — но `event.target` у такого события это **контейнер**, а
// не кнопка, и проверка `target.closest` по классу кнопки не находит ничего.
// Обработчик молчал, кнопка «не работала».
//
// Поэтому нажатие и отпускание разбираются по отдельности: `mousedown` взводит
// (его цель — живой узел под курсором), `mouseup` спускает, если под курсором
// **свежий** узел той же кнопки. Семантика клика при этом цела: нажал на
// кнопке, увёл курсор, отпустил в стороне — ничего не произошло.
// Кнопок одного вида в панели может быть несколько (заказов теперь столько,
// сколько мастерских, §12.55), поэтому взводим не «нажали куда-то», а **чем**
// нажатое отличается от соседей: узлы живут один кадр, и сравнить их напрямую
// нельзя — сравниваем `data-def`. У панелей с единственной кнопкой он пуст, и
// поведение остаётся ровно прежним.
function onPanelClick(el, selector, send) {
  let armed = null;
  // Ключ строки: у отмен это заказ (`data-def`), у списка котов — сам кот
  // (`data-id`). Без него «нажал на одном, отпустил на другом» отдало бы
  // команду не тому: панель перерисовывается каждым кадром, и строки под
  // курсором успевают переехать.
  // `data-key` — для кнопок, у которых своего единственного ключа нет: в списке
  // отрядов (§12.66) один и тот же заказ стоит кнопкой у каждого узла, и по
  // `data-def` две такие кнопки поделили бы один взвод.
  const keyOf = (node) =>
    node?.dataset.key ?? node?.dataset.def ?? node?.dataset.id ?? "";
  el.addEventListener("mousedown", (e) => {
    const hit = e.target.closest(selector);
    armed = hit ? keyOf(hit) : null;
  });
  el.addEventListener("mouseup", (e) => {
    const hit = e.target.closest(selector);
    if (armed !== null && hit && keyOf(hit) === armed) send(hit, e);
    armed = null;
  });
}
// Отмена уходит **по клетке** и живёт в панели этой самой клетки (§12.96):
// заказов на один рецепт теперь бывает несколько, и три строки «Деталь» в общем
// списке не различить, — а ячейка различает их полностью. Вторая кнопка панели
// клетки после «на склад» (§12.95), и по тому же правилу: кнопка стоит там, что
// она меняет.
// Быстрая сделка из ленты (§12.100). Панель перерисовывается целиком каждым
// снапшотом, поэтому кнопка ловится делегированием парой `mousedown`/`mouseup`
// (§12.57), а не своим `addEventListener` на узле-однодневке. Ключ — «сторона
// сделки + предмет»: у одной строки две кнопки, и по `data-item` они поделили
// бы одну.
onPanelClick(tapeEl, ".tick-deal", (node) =>
  sendAction({
    type: "trade",
    faction: Number(node.dataset.faction),
    item: Number(node.dataset.item),
    // Размер берётся тем же выражением, что и подпись на кнопке: обещать пять,
    // а слать двадцать пять — это кнопка, которая врёт (§12.90).
    count: dealSize(shiftHeld),
    buying: !!node.dataset.buying,
  }),
);
// Снять тикер прямо из ленты (§12.100): закрепил игрок в окне, а надоел он ему
// здесь, и гонять его за этим обратно в окно — дорога в один конец. Сторона в
// команде не нужна, ключ у тикера — предмет, но фасад её принимает: снятие
// ворот не спрашивает.
onPanelClick(tapeEl, ".tick-off", (node) =>
  sendAction({
    type: "setTicker",
    item: Number(node.dataset.item),
    faction: 0,
    on: false,
  }),
);
const cancelCraftAt = (node) =>
  sendAction({
    type: "cancelCraft",
    x: Number(node.dataset.x),
    y: Number(node.dataset.y),
  });
onPanelClick(cellEl, ".craft-cancel", cancelCraftAt);
// «Снять с учёбы» (§12.147) — третья кнопка панели клетки после «на склад» и
// «Отменить», и по тому же правилу: она стоит у той клетки, о которой говорит.
// Ключ — сам кот: за партами одного домена их бывает несколько.
// Дверь в «Личное дело» из панели кота. Осмотр, а не команда: мимо
// `sendAction`, выделение не трогаем (§12.57). Делегированием — панель живёт
// один кадр (§12.84).
onPanelClick(catEl, ".cat-file", (node) => openDossier(node.dataset.id));
onPanelClick(cellEl, ".study-off", (node) =>
  sendAction({ type: "unteach", id: node.dataset.id }),
);
// «Отменить» у темы в панели лаборатории (§12.233) — дословно та, что в
// панели тем: по теме, а не по клетке (§12.132).
onPanelClick(cellEl, ".research-cancel", (b) =>
  sendAction({ type: "cancelResearch", topic: Number(b.dataset.def) }),
);
// Дверь в окно набора ящика (§12.195). Идёт **мимо `sendAction`**: это осмотр,
// а не команда (§12.57) — мир она не меняет, и гасить выделение клетки ей
// незачем, ведь закрыв окно игрок вернётся ровно к этой карточке. Тот же путь,
// что у строки «Отряд N», ведущей в штаб (§12.166).
onPanelClick(cellEl, ".bin-edit", (node) =>
  openBinWindow(Number(node.dataset.x), Number(node.dataset.y)),
);
// «Отряд N» в панели стола брифинга — та же дверь, только в штаб этого отряда.
onPanelClick(cellEl, ".squad-open", (node) =>
  openRaidWindow(Number(node.dataset.x), Number(node.dataset.y)),
);
// Отмены в панели «Заказы» нет вовсе (§12.165, сужает §12.122): карточка там
// одна на пачку, и кнопка целилась разом во все её ячейки — то есть отменяла
// то, чего в ней не перечислено. Заказ снимают там, где он назван поимённо:
// у самой ячейки (`craftCell`) или порогом в окне «Склад». Панель отвечает на
// «что сейчас делается», а решения живут у своего адресата (§12.80, §12.82).
// Тема отменяется **по себе, а не по клетке** (§12.132), в отличие от заказа:
// двух тем на один `def` не бывает никогда — тема одноразова и необратима
// (§12.18). Ключ у кнопки всё равно свой (`topic@N`): тем в панели теперь
// несколько, и по одному `data-def` `onPanelClick` их не различит (§12.66).
onPanelClick(researchEl, ".research-cancel", (b) =>
  sendAction({ type: "cancelResearch", topic: Number(b.dataset.def) }),
);
// Строка отряда ведёт в штаб этого гаража (§12.169). Это **осмотр, а не
// команда**: `sendAction` тут не при чём — он бы ещё и погасил выделенную
// клетку. Дословно то, чем была строка «Отряд N» в разделе тулбара до §12.166.
onPanelClick(missionEl, ".raid-open", (b) =>
  // Строка «Пошарить» ведёт в окрестности штаба (§12.349).
  Number(b.dataset.x) === NEARBY_X
    ? openRaidWindow(null, null, [])
    : openRaidWindow(Number(b.dataset.x), Number(b.dataset.y)),
);
// Та же дверь из панели кота: селектор один, потому что и ответ один —
// «показать этот отряд целиком». Панель кота перерисовывается кадром, значит
// делегированием, как и всё в ней (§12.84).
onPanelClick(catEl, ".raid-open", (b) =>
  openRaidWindow(Number(b.dataset.x), Number(b.dataset.y)),
);
// В панели клетки команд нет ни одной (§12.80). Состав отряда (§12.61) и
// дежурство на связи (§12.60) правились строками прямо в ней, и панель рации
// выросла в самый плотный экран игры: кнопка штаба, список всех котов базы по
// две кнопки на строку — и всё это в колонке шириной с тулбар, где ни исхода,
// ни причины отказа не помещается. Решение о вылазке принимают там, где видно
// его цену, — в штабе; панель клетки осталась осмотром, как и остальные.
//
// Штаб вылазок (§12.71). Строки списка различаются `data-id`, как отмены
// заказов различаются `data-def`: окно перерисовывается каждым снапшотом
// целиком — иначе прогноз не менялся бы от щелчка по коту, ради чего окно и
// заведено, — и без ключа две строки поделили бы один взвод. `data-in` —
// «числится ли здесь»: одна кнопка на два состояния, потому что и вопрос один —
// про этого кота и этот узел.
// Имя переименовывается только в правке состава (§12.359): карандаш стоит
// рядом с именем в карточке отряда. Он внутри кнопки-шапки (кнопка в кнопке
// недопустима, поэтому это `span`), и шапка его клик пропускает.
onPanelClick(raidWinEl, ".squad-rename", (b) => {
  const x = Number(b.dataset.x);
  const y = Number(b.dataset.y);
  if (!crewEditing(x, y)) return;
  startSquadRename(x, y);
});
onPanelClick(raidWinEl, ".home-report-go", () => endHomeReport());
onPanelClick(raidWinEl, ".crew-pick", (b) => {
  // Погашенная классом строка события мыши шлёт — тем и ценна (§12.121), —
  // поэтому отказ проверяем сами; причина написана в подсказке.
  if (b.classList.contains("nearby-pick")) return;
  // Строка кота в составе состав не меняет (§12.359): клик — осмотр, он
  // выбирает отряд этого кота. Менять состав — «+» и «−» в режиме правки:
  // одна и та же строка зачисляла, исключала или переводила из соседнего
  // отряда, смотря что было выбрано раньше, и выбор этот на глаза не попадался.
  // Отряд, уже взятый в вылазку, строка не снимает: снимает шапка (§12.489).
  const x = Number(b.dataset.x);
  const y = Number(b.dataset.y);
  if (squadPicked(x, y)) return;
  pickSquad(x, y);
});
// «Новый отряд» (§12.504): отряд собирается из отмеченных свободных котов, а при
// выбранном отряде дома они в него вливаются («+ в <имя>»). Пустой заготовки
// нет; отмечено ноль котов или взято несколько отрядов — кнопка погашена с
// причиной. Что сделает клик, считает `squadNewPlan` — одно выражение на
// подпись, подсказку и сам клик.
onPanelClick(raidWinEl, ".squad-new", (b) => {
  if (b.classList.contains("off")) return;
  const plan = squadNewPlan();
  if (plan.mode === "off") return;
  if (plan.mode === "join") {
    for (const id of plan.cats)
      sendAction({ type: "enlist", id, x: plan.sel.x, y: plan.sel.y });
  } else {
    sendAction({ type: "newSquad", units: plan.cats });
    // Новый отряд выбирается, когда встанет в снимок, и открывается в правке
    // с полем имени (§12.504): назвать его можно сразу, а не трогать — он
    // останется «Отрядом N». Модала нет: имя необязательно.
    focusOnJoin(plan.cats[0], null, null, true);
  }
  nearbyPick.clear();
  syncNearbyPick();
  renderRaidWindow();
});
// Удалить отряд (§12.469): только дома; коты становятся свободными. Первый
// клик взводит крестик, второй удаляет (§12.471); клик мимо снимает взвод.
let squadDelArmed = null;
const jk0 = (s) => `${s.x},${s.y}`;
// Клик мимо снимает взвод крестика отряда.
document.addEventListener(
  "mousedown",
  (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (squadDelArmed !== null && !t?.closest(".squad-del"))
      squadDelArmed = null;
  },
  true,
);
onPanelClick(raidWinEl, ".squad-del", (b) => {
  if (b.classList.contains("off")) return;
  const k = `${b.dataset.x},${b.dataset.y}`;
  if (squadDelArmed !== k) {
    squadDelArmed = k;
    renderRaidWindow();
    return;
  }
  squadDelArmed = null;
  sendAction({
    type: "deleteSquad",
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
  });
  crewEdit = null;
  raidWinAt = null;
  renderRaidWindow();
});
// Правка состава (§12.359): карандаш в шапке отряда включает режим и выбирает
// отряд, повторный клик («Готово») выключает. Это вид, а не мир — мимо
// `sendAction`.
onPanelClick(raidWinEl, ".squad-edit", (b) => {
  if (b.classList.contains("off")) return;
  const x = Number(b.dataset.x);
  const y = Number(b.dataset.y);
  if (crewEditing(x, y)) {
    crewEdit = null;
  } else {
    crewEdit = `${x},${y}`;
    mapHome = atHome();
    raidHome = false;
    raidWinAt = { x, y };
    nearbyPick.clear();
    squadJoin.clear();
    syncNearbyPick();
    // Свёрнутый состав правят развёрнутым: «−» стоит на строках.
    if (squadFolds.delete(`${x},${y}`))
      localStorage.setItem("sp-squad-fold", JSON.stringify([...squadFolds]));
  }
  if (slotPick?.slot === "radio") slotPick = null;
  renderRaidWindow();
});
// «+» — зачислить в отряд, который правят (свободного или из соседнего
// отряда: `enlist` сам снимает прежнюю приписку, §12.61); «−» — исключить.
onPanelClick(raidWinEl, ".crew-add", (b) => {
  if (b.classList.contains("off")) return;
  const [x, y] = [Number(b.dataset.x), Number(b.dataset.y)];
  sendAction({ type: "enlist", id: b.dataset.id, x, y });
  focusOnJoin(b.dataset.id, x, y);
});
onPanelClick(raidWinEl, ".crew-out", (b) => {
  if (b.classList.contains("off")) return;
  sendAction({
    type: "dismiss",
    id: b.dataset.id,
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
  });
});
// Перетаскивание котов между отрядами и «Без отряда» (§12.392). Жест свой, на
// pointer-событиях, а не HTML5 `draggable`: строки штаба переписываются по
// снимку, и пересобранный посреди жеста узел обрывает родной drag молча, по-
// разному в разных браузерах (те же грабли, что §12.84). Бросок — те же
// команды, что «+» и «−» в правке состава: `enlist` (перевод из соседнего
// отряда ядро делает само, §12.61) и `dismiss`. Режима правки жест не
// требует: §12.359 закрыл **клик**, который незаметно становился приказом, а
// перетаскивание намеренно по построению.
//
// Тащат по порогу в 6 px — до него это обычный клик (осмотр, отметка). После
// порога клик гасится: `mouseup` ловится на окне в фазе захвата, раньше
// `onPanelClick`. `preventDefault` на `pointerdown` нельзя — он погасил бы
// совместимые mouse-события, то есть все клики штаба.
let crewDrag = null;
const DRAG_START = 6;
// Куда можно бросить этого кота и почему нельзя — словом (§12.53).
// Зоны: `free` — «Без отряда», `x,y` — состав отряда, `radio@x,y` — место его
// радиста (§12.393). `null` — бросок сюда ничего не меняет.
function crewDropWhy(drag, drop) {
  if (!drop) return null;
  if (drop === "free") return drag.from ? "" : null;
  const radio = drop.startsWith("radio@");
  const [x, y] = drop.replace("radio@", "").split(",").map(Number);
  const f = drag.from;
  if (f && f.x === x && f.y === y && f.radio === radio) return null;
  const n = nodeAt(x, y);
  if (!n || n.busy) return `«${n?.name ?? ""}» в деле`;
  if (wounded.has(drag.id)) return "ранен";
  // Допуск радиста считает ядро (`may_relay`, §12.291), вид его только читает.
  if (radio && !drag.cat.may_relay)
    return `не умеет «${relayLevel(drag.cat).name}»`;
  return "";
}
function crewDropAt(px, py) {
  const el = document.elementFromPoint(px, py)?.closest("[data-drop]");
  return el && el.dataset.drop && raidWinEl.contains(el) ? el : null;
}
function crewDragMark(el, why) {
  for (const o of raidWinEl.querySelectorAll(".drop-ok, .drop-bad"))
    if (o !== el) o.classList.remove("drop-ok", "drop-bad");
  if (!el) return;
  el.classList.toggle("drop-ok", why === "");
  el.classList.toggle("drop-bad", !!why);
}
raidWinEl.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || crewDrag) return;
  const pick = e.target.closest(".crew-pick");
  if (!pick || !raidWinEl.contains(pick)) return;
  const cat = (lastSnap?.entities ?? []).find((c) => c.id === pick.dataset.id);
  // Ушедший и пленный не тащатся — их нет на базе. Отряд в деле заморожен
  // (§12.22). Радист тащится от места радиста своего отряда (§12.393).
  if (!cat || cat.away) return;
  const from =
    cat.post_x !== -1 && nodeAt(cat.post_x, cat.post_y)
      ? { x: cat.post_x, y: cat.post_y, radio: true }
      : cat.crew_x !== -1
        ? { x: cat.crew_x, y: cat.crew_y, radio: false }
        : null;
  if (from && nodeAt(from.x, from.y)?.busy) return;
  // Размер и копию снимаем **сейчас**, а не на пороге: строку пересобирает
  // снимок (бодрость, занятие), и запомненный узел к началу жеста уже вне
  // документа — у такого нулевой прямоугольник, и призрак улетал в угол окна.
  const row = pick.closest(".crew-row") ?? pick;
  const rect = row.getBoundingClientRect();
  crewDrag = {
    id: cat.id,
    cat,
    from,
    x0: e.clientX,
    y0: e.clientY,
    px: e.clientX,
    py: e.clientY,
    rect,
    copy: row.cloneNode(true),
    ghost: null,
    on: false,
  };
});
function crewDragStart(d) {
  d.on = true;
  const r = d.rect;
  // Обёртка с классом колонки — чтобы строка сохранила свой вид вне неё.
  const g = document.createElement("div");
  g.className = "crew-ghost raidwin-crew";
  for (const t of d.copy.querySelectorAll("[data-tip]"))
    t.removeAttribute("data-tip");
  g.appendChild(d.copy);
  g.style.width = `${r.width}px`;
  d.dx = d.x0 - r.left;
  d.dy = d.y0 - r.top;
  d.ghost = g;
  d.why = document.createElement("div");
  d.why.className = "crew-ghost-why";
  g.appendChild(d.why);
  document.body.appendChild(g);
  document.body.classList.add("crew-dragging");
  hideLiveTip();
  // «Без отряда» появляется только на время жеста (`crewGroups`).
  if (d.from) renderRaidWindow();
  crewDragScroll();
}
// Автопрокрутка у края колонки: из верха длинного списка в низ иначе не
// дотянуться. Кадром, пока жест жив, — курсор у края стоит, а не движется.
function crewDragScroll() {
  const d = crewDrag;
  if (!d?.on) return;
  const sc = raidUi?.crew?.closest(".raidwin-col");
  if (sc) {
    const r = sc.getBoundingClientRect();
    if (d.py < r.top + 36) sc.scrollTop -= 10;
    else if (d.py > r.bottom - 36) sc.scrollTop += 10;
  }
  crewDragMove(d.px, d.py);
  requestAnimationFrame(crewDragScroll);
}
function crewDragMove(px, py) {
  const d = crewDrag;
  d.ghost.style.left = `${px - d.dx}px`;
  d.ghost.style.top = `${py - d.dy}px`;
  const el = crewDropAt(px, py);
  const why = crewDropWhy(d, el?.dataset.drop);
  crewDragMark(why == null ? null : el, why);
  const text = why ? `нельзя: ${why}` : "";
  if (d.why.textContent !== text) d.why.textContent = text;
}
function crewDragEnd(drop) {
  const d = crewDrag;
  crewDrag = null;
  if (!d?.on) return;
  d.ghost.remove();
  document.body.classList.remove("crew-dragging");
  crewDragMark(null);
  // Клик, которым кончился жест, — не клик (осмотр, отметка): гасим его.
  const eat = (ev) => {
    ev.stopPropagation();
    window.removeEventListener("mouseup", eat, true);
  };
  window.addEventListener("mouseup", eat, true);
  setTimeout(() => window.removeEventListener("mouseup", eat, true), 0);
  if (drop) {
    const where = drop.dataset.drop;
    if (crewDropWhy(d, where) === "") {
      if (where === "free")
        sendAction({ type: "dismiss", id: d.id, x: d.from.x, y: d.from.y });
      else if (where.startsWith("radio@")) {
        // `post_relay` сам снимает кота из бойцов и сменяет прежнего радиста.
        const [x, y] = where.slice(6).split(",").map(Number);
        sendAction({ type: "postRelay", id: d.id, x, y });
        focusOnJoin(d.id, x, y);
      } else {
        const [x, y] = where.split(",").map(Number);
        sendAction({ type: "enlist", id: d.id, x, y });
        focusOnJoin(d.id, x, y);
      }
    }
  }
  renderRaidWindow();
}
window.addEventListener("pointermove", (e) => {
  const d = crewDrag;
  if (!d) return;
  d.px = e.clientX;
  d.py = e.clientY;
  if (!d.on) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return;
    crewDragStart(d);
  }
  crewDragMove(e.clientX, e.clientY);
});
window.addEventListener("pointerup", (e) => {
  if (!crewDrag) return;
  crewDragEnd(crewDrag.on ? crewDropAt(e.clientX, e.clientY) : null);
});
window.addEventListener("pointercancel", () => crewDrag && crewDragEnd(null));
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && crewDrag?.on) {
      e.stopPropagation();
      crewDragEnd(null);
    }
  },
  true,
);
// Строка списка радиста (§12.357): приписать или снять — те же команды, что
// раньше у кнопки рации в строке кота.
onPanelClick(raidWinEl, ".radio-pick", (b) => {
  // Не умеет «Связь» (§12.291) или в заявке: погашено классом, причина в подсказке.
  if (b.classList.contains("off")) return;
  sendAction({
    type: b.dataset.off ? "unpostRelay" : "postRelay",
    id: b.dataset.id,
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
  });
  closeSlotPop();
});
// Строка списка специализации (§12.475): «без специализации», радист, учёный.
// В штабе и в «Личном деле» — одна команда.
function pickRole(b) {
  if (b.classList.contains("off") || !slotPick) return;
  sendAction({ type: "setRole", id: slotPick.id, role: b.dataset.role ?? "" });
  closeSlotPop();
}
onPanelClick(raidWinEl, ".role-pick", pickRole);
// Слот снаряжения (§12.293): открывает список вещей для слота, повторный клик
// закрывает. Это осмотр, а не команда — мимо `sendAction`.
onPanelClick(raidWinEl, ".crew-slot", (b) => {
  // Назначение радиста отряду скрыто (§12.483).
  if (b.dataset.slot === "radio" && HIDE_SQUAD_RADIO) return;
  // Радист — часть состава (§12.354), и меняют его тоже только в правке
  // (§12.359). Слот снаряжения — нет: он про кота, а не про отряд.
  if (
    b.dataset.slot === "radio" &&
    !crewEditing(...b.dataset.id.slice(1).split(",").map(Number))
  )
    return;
  if (toggleSlot(b, "raid")) renderRaidWindow();
});
// Строка списка — приписка, та же команда, что «Носить»/«Снять» в «Личном
// деле». Замену прежней вещи в слоте делает ядро (`Sim::set_outfit`).
onPanelClick(raidWinEl, ".slot-pick", pickSlotItem);
onPanelClick(raidWinEl, ".slot-teach", teachFromSlot);
// То же в «Личном деле» (§12.297): карточка слота нажимается целиком, а
// кнопка-якорь списка — внутри неё.
onPanelClick(dossierEl, ".dos-slot", (card) => {
  const b = card.querySelector(".crew-slot");
  if (b && toggleSlot(b, "dos")) syncDossier();
});
onPanelClick(dossierEl, ".slot-pick", pickSlotItem);
// Ячейка рюкзака (§12.499): кнопка несёт готовые числа приписки.
onPanelClick(dossierEl, ".kit-btn", (b) => {
  if (b.classList.contains("off") || !dossierAt) return;
  sendAction({
    type: "setKit",
    id: dossierAt,
    slot: Number(b.dataset.slot),
    item: Number(b.dataset.item),
    count: Number(b.dataset.count),
  });
});
onPanelClick(dossierEl, ".role-pick", pickRole);
onPanelClick(dossierEl, ".slot-teach", teachFromSlot);
dossierEl.addEventListener("mousedown", (e) => {
  if (!e.target.closest(".slot-pop, .dos-slot")) closeSlotPop();
});
// Шапка отряда в общем списке (§12.349, §12.489): клик берёт отряд в
// вылазку, повторный снимает. Отрядов дома и свободных котов в одной вылазке
// бывает сколько угодно — первый взятый отряд ведущий (`launch_nodes`).
onPanelClick(raidWinEl, ".squad-sel", (b, e) => {
  if (e.target.closest(".squad-rename")) return;
  pickSquad(Number(b.dataset.x), Number(b.dataset.y));
});
// Взят ли отряд в вылазку: ведущий или добавленный (§12.489).
function squadPicked(x, y) {
  return (
    (!raidHome && raidWinAt?.x === x && raidWinAt?.y === y) ||
    squadJoin.has(`${x},${y}`)
  );
}
// Выбор отряда в штабе (§12.489) — одно выражение на шапку и строку кота.
// Отряд дома прибавляется к выбору (или снимается с него), отряд в деле
// выбирается один: его колонка — карточка идущей вылазки, смешивать его не с
// кем. Правку состава любая смена выбора снимает (§12.359).
function pickSquad(x, y) {
  const n = nodeAt(x, y);
  // Отряд правила не выбирается (§12.438): причина — в подсказке шапки.
  if (!n || squadRuled(n)) return;
  const key = `${x},${y}`;
  const lead = raidHome ? null : raidWinAt && nodeAt(raidWinAt.x, raidWinAt.y);
  const leadHere = lead && lead.x === x && lead.y === y;
  // Выбранная База переживает смену отряда (§12.355).
  mapHome = atHome();
  crewEdit = null;
  // Полевой отряд (§12.498) повторным кликом снимается, как отряд дома: его
  // выбирают командовать, и снятый выбор — это «приказов больше не даю».
  const field =
    n.busy &&
    !!missionsOut.find((m) => missionHolds(m, x, y))?.field?.live;
  if (field && leadHere) {
    raidHome = true;
    raidWinAt = null;
  } else if (n.busy) {
    // Отряд в деле повторным кликом не снимается (§12.362): снятый выбор
    // подменял его карточку вылазки чужими заказами. Полевого это не касается.
    raidHome = false;
    raidWinAt = { x, y };
    nearbyPick.clear();
    squadJoin.clear();
  } else if (leadHere) {
    // Снят ведущий — ведёт следующий взятый, иначе идут одни отмеченные.
    const [next] = squadJoin;
    if (next) {
      squadJoin.delete(next);
      const [nx, ny] = next.split(",").map(Number);
      raidWinAt = { x: nx, y: ny };
    } else {
      raidHome = true;
      raidWinAt = null;
    }
  } else if (squadJoin.has(key)) {
    squadJoin.delete(key);
  } else if (lead && !lead.busy) {
    squadJoin.add(key);
  } else {
    // Ведущего нет или он в деле — этот отряд становится ведущим; отметки
    // свободных остаются (у отряда в деле их не бывает).
    raidHome = false;
    raidWinAt = { x, y };
    squadJoin.clear();
  }
  syncNearbyPick();
  renderRaidWindow();
}
// Свёрнутые отряды штаба (§12.353): ключ — клетка стола «x,y». Это вид, а не
// мир, поэтому живёт в `localStorage` рядом с прочими настройками вида.
const squadFolds = new Set(
  (() => {
    try {
      return JSON.parse(localStorage.getItem("sp-squad-fold") ?? "[]");
    } catch {
      return [];
    }
  })(),
);
onPanelClick(raidWinEl, ".squad-fold", (b) => {
  const key = `${b.dataset.x},${b.dataset.y}`;
  if (squadFolds.has(key)) squadFolds.delete(key);
  else squadFolds.add(key);
  localStorage.setItem("sp-squad-fold", JSON.stringify([...squadFolds]));
  renderRaidWindow();
});
// Свободный кот (§12.349, §12.359): клик всегда отмечает его идти без
// отряда — зачисляет только «+» в режиме правки.
onPanelClick(raidWinEl, ".nearby-pick", (b) => {
  if (b.classList.contains("off")) return;
  // Отмеченный свободный идёт **вместе** с выбранными отрядами дома — одна
  // вылазка (§12.489). Отряд в деле или на правиле смеси не берёт: тогда
  // отметка снимает его выбор. Правку состава отметка снимает (§12.359).
  const id = b.dataset.id;
  const sel = raidHome ? null : raidWinAt && nodeAt(raidWinAt.x, raidWinAt.y);
  if (!sel || sel.busy || squadRuled(sel)) {
    raidHome = true;
    squadJoin.clear();
  }
  crewEdit = null;
  if (nearbyPick.has(id)) nearbyPick.delete(id);
  else nearbyPick.add(id);
  syncNearbyPick();
  renderRaidWindow();
});
onPanelClick(raidWinEl, ".nearby-go", (b) => {
  if (b.classList.contains("off")) return;
  const def = Number(b.dataset.def);
  const units = (lastSnap?.free ?? []).filter((id) => nearbyPick.has(id));
  if (!units.length) return;
  const site = b.dataset.site == null ? -1 : Number(b.dataset.site);
  // Дальний заказ свободные коты берут со столом (§12.469): та же вылазка, что
  // у отряда, только без отрядов. «Пошарить рядом» — как раньше, без стола.
  if (!(meta.missions ?? [])[def]?.nearby)
    sendAction({ type: "launchNodes", mission: def, cells: [], units, site });
  else sendAction({ type: "scavenge", mission: def, units, site });
  nearbyPick.clear();
  squadJoin.clear();
  syncNearbyPick();
});
onPanelClick(raidWinEl, ".raid-go", (b) => {
  // Классом, а не `disabled` (§12.121). Причина отказа у заказа написана
  // строкой `.raidwin-why` прямо над кнопкой — но правило сплошное, без
  // оговорок «здесь и так видно»: ровно этот довод оставил три кнопки немыми.
  if (b.classList.contains("off")) return;
  // «Отменить» у собирающегося отряда носит тот же класс ради вида (§12.193), а
  // отвечает на неё свой обработчик: без этой проверки один клик отдал бы две
  // команды — отзыв и новую заявку.
  if (b.classList.contains("raid-stop")) return;
  const site = b.dataset.site == null ? -1 : Number(b.dataset.site);
  const x = Number(b.dataset.x);
  const y = Number(b.dataset.y);
  // Ведущий отряд с добавленными отрядами и отмеченными свободными котами —
  // одна вылазка (§12.489): `launch_nodes`, первый стол ведущий.
  const units = (lastSnap?.free ?? []).filter((id) => nearbyPick.has(id));
  const joins = [...squadJoin]
    .map((k) => k.split(",").map(Number))
    .filter(([jx, jy]) => {
      const n = nodeAt(jx, jy);
      return n && !n.busy && !squadRuled(n) && !(jx === x && jy === y);
    });
  if (units.length || joins.length) {
    sendAction({
      type: "launchNodes",
      mission: Number(b.dataset.def),
      cells: [x, y, ...joins.flat()],
      units,
      site,
    });
    nearbyPick.clear();
    squadJoin.clear();
    syncNearbyPick();
    return;
  }
  sendAction({
    type: "launch",
    mission: Number(b.dataset.def),
    x,
    y,
    // Куда идти (§12.198): у зачистки кнопка своя на каждый очаг, у обычного
    // заказа участка нет вовсе — ядро возьмёт место самого заказа.
    site,
  });
});
// Отзыв ещё не ушедшего отряда (§12.193: пока отряд собирается у
// шлюза, «Отправить» отвечать нечем — заявка уже принята, — и на её месте стоит
// живая «Отменить»). Законен он ровно до ухода (§12.22), а `cancel_mission_at`
// адресуется столом отряда: две зачистки разных очагов по заказу не различить
// (§12.315).
onPanelClick(raidWinEl, ".raid-stop", (b) =>
  sendAction({
    type: "cancelMission",
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
    // Свободные коты стола не держат (§12.349): отзыв по заказу.
    def: b.dataset.solo ? Number(b.dataset.def) : null,
  }),
);
// Полевой отряд (§12.498): приказ «выполнить» из карточки заказа и «Домой»
// из строки вылазки. Ворота — в ядре; погашенная кнопка молчит.
onPanelClick(raidWinEl, ".field-order", (b) => {
  if (b.classList.contains("off")) return;
  sendAction({
    type: "fieldOrder",
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
    mission: Number(b.dataset.def),
    site: b.dataset.site == null ? -1 : Number(b.dataset.site),
  });
});
onPanelClick(raidWinEl, ".field-home", (b) =>
  sendAction({
    type: "fieldHome",
    x: Number(b.dataset.x),
    y: Number(b.dataset.y),
  }),
);
// Выход наружу без заказа (§12.498): выбранный отряд, отмеченные свободные —
// приданы ему (§12.500).
onPanelClick(raidWinEl, ".sortie-go", (b) => {
  if (b.classList.contains("off")) return;
  const units = (lastSnap?.free ?? []).filter((id) => nearbyPick.has(id));
  const cells = b.dataset.x == null ? [] : [Number(b.dataset.x), Number(b.dataset.y)];
  sendAction({ type: "sortie", cells, units, site: -1 });
  nearbyPick.clear();
  squadJoin.clear();
  syncNearbyPick();
});
// Причина погашенного «↻» у сборной (§12.493).
const AUTO_ONE_SQUAD =
  "Автовылазка ходит одним отрядом — зачислите котов в этот отряд, " +
  "а сборную отправляйте кнопкой «Отправить»";
onPanelClick(
  raidWinEl,
  ".raid-auto",
  (b) =>
    !b.classList.contains("off") &&
    sendAction({
      type: "setAutoRaid",
      mission: Number(b.dataset.def),
      x: Number(b.dataset.x),
      y: Number(b.dataset.y),
    }),
);
// Переключение узла внутри окна — осмотр, а не команда: `sendAction` тут не при
// чём. Отряды листаются на месте, чтобы «перекинуть кота с узла на узел» не
// требовало закрывать окно и искать вторую рацию на карте.
//
// Вкладка заодно выбирает на карте участок, где у отряда дело (§12.318):
// иначе после щелчка по вкладке колонка заказов показывает чужой участок, и
// карточку идущей вылазки приходится искать кружком вручную. Выбор при этом
// становится выбором игрока (`mapPick`), как клик по кружку.
onPanelClick(raidWinEl, ".raidwin-tab", (b) => {
  // Вкладка окрестностей (§12.349): отряд не меняется, меняется взгляд.
  if (b.dataset.home) {
    raidHome = true;
    // Окрестности открываются на базе (§12.349): там «Пошарить рядом».
    mapPick = -1;
    mapSpot = -1;
    renderRaidWindow();
    return;
  }
  raidHome = false;
  const x = Number(b.dataset.x);
  const y = Number(b.dataset.y);
  raidWinAt = { x, y };
  const at = nodeSite(x, y);
  if (at >= 0) {
    mapPick = at;
    mapSpot = -1;
  }
  renderRaidWindow();
  if (at >= 0) scrollToSiteCard(at);
});
onPanelClick(raidWinEl, ".raidwin-close", () => closeRaidWindow());
// Клик по затемнению — тот же выход, что и Escape: окно модальное, и промах
// мимо него это почти всегда «хватит».
raidWinEl.addEventListener("mousedown", (e) => {
  if (e.target === raidWinEl) closeRaidWindow();
  // Клик мимо списка слота закрывает его; клик по слоту решает сам.
  else if (!e.target.closest(".slot-pop, .crew-slot")) closeSlotPop();
});

const app = new Application();
// `resolution` + `autoDensity` — иначе на retina канвас рисуется в половину
// экранного разрешения: backing store совпадает с CSS-размером, и каждый пиксель
// карты растягивается вдвое самим дисплеем. По умолчанию Pixi берёт `1`, то есть
// вся карта была мыльной на любом экране с dpr > 1. `autoDensity` при этом
// держит CSS-размер канваса прежним — растёт только буфер.
await app.init({
  background: COLORS.rock,
  antialias: true,
  resizeTo: stageEl,
  resolution: window.devicePixelRatio || 1,
  autoDensity: true,
});
stageEl.appendChild(app.canvas);

// Справочник грузится один раз за страницу и **не блокирует старт** (§12.204):
// тексты принадлежат игре, а не партии, и партия обязана подниматься, даже
// если файлы не доехали, — тогда значков «i» просто нет. Ждать их здесь значило
// бы поставить запуск мира в зависимость от лора.
loadWiki();

// Мир: тайлы -> лом -> чертежи -> юниты -> оверлей (подсветки).
const world = new Container();
const tileLayer = new Container();
const scrapLayer = new Container(); // кучи лома на полу
const bpLayer = new Container(); // чертежи (призраки будущих тайлов)
const dealLayer = new Container(); // контейнеры сделок в ячейках постов (§12.68)
const unitLayer = new Container();
// Отладка вида (только dev): снимок мира крупным планом из консоли.
if (import.meta.env.DEV) globalThis.__sp = { app, world };
// Работа в ячейке (§12.30, §12.96, §12.132): что именно тут делают и докуда
// дошли. Слой стоит **поверх котов** намеренно: мастер стоит ровно на той
// клетке, о которой речь, и под ним значок был бы виден только тогда, когда
// кот от станка ушёл, — то есть когда работа как раз и не идёт.
const workLayer = new Container();
const overlay = new Container();
// Всё, что свет освещает, — под одним контейнером: на него вешается
// HDR-фильтр (`hdr.js`). Метки работы и оверлей стоят вне его и читаются в
// любой тьме.
const lit = new Container();
world.addChild(lit);
lit.addChild(tileLayer);
lit.addChild(scrapLayer);
// Стекло витрин над стеллажами (вид 3/4, `drawGlass`): поверх куч, но под
// котами и чертежами. Узел постоянный, перерисовывается вместе с картой.
const glassGfx = new Graphics();
lit.addChild(glassGfx);
lit.addChild(bpLayer);
lit.addChild(dealLayer);
// Нижний на экране кот рисуется поверх верхнего (§12.271): коты не входят в
// проходимость (инвариант 8) и на диагонали налезают друг на друга, а порядок
// по `y` читает наложение глубиной, а не столкновением. Ключ — `zIndex`,
// который пишет `stepUnits` вместе с позицией; Pixi пересортирует слой только
// когда ключ изменился.
unitLayer.sortableChildren = true;
// Свет (прототип, `light.js`) — двумя слоями: высветление под котами (светит
// пол и мебель, кота не пересвечивает), тень поверх котов, но под метками
// работы и оверлеем — подсказки и выбор обязаны читаться и в тени.
const lighting = createLighting(app, TILE);
// Вид 3/4 (прототип, `oblique.js`): клавиша V, выбор помнит `localStorage`
// вида — это выбор игрока о своём экране, как свет и звук.
const VIEW_KEY = "sp-view";
let view34 = (() => {
  try {
    return localStorage.getItem(VIEW_KEY) !== "flat";
  } catch {
    return true;
  }
})();
lighting.setWallRise(view34 ? wallRise(false) : 0);
if (import.meta.env.DEV)
  Object.assign(globalThis.__sp, { lighting, redrawView });
lit.addChild(lighting.glow);
lit.addChild(unitLayer);
lit.addChild(lighting.shade);
lighting.attach(lit, world, tileLayer, unitLayer, catShapes());
world.addChild(workLayer);
world.addChild(overlay);
app.stage.addChild(world);

// Кучи, чертежи и сделки рисуются **в свой постоянный `Graphics`, который
// чистится каждым кадром**, а не в новый (§12.84).
//
// Это седьмое лицо тех же граблей, и самое дорогое из всех. Три слоя из снимка
// пересобираются каждые 16 мс — данные в них и правда меняются каждый тик, тут
// пересборка законна, — но `removeChildren()` **не разрушает** снятый узел, а
// `Graphics` в Pixi v8 держит `GraphicsContext` с оттесселированной геометрией
// на стороне рендерера, и та живёт до `destroy()`. Выброшенный из дерева, но не
// разрушенный узел остаётся в кэше рендерера навсегда: на базе с полутысячей
// куч это ~280 КБ в кадр, то есть **17 МБ в секунду** на ×10 и потолок кучи в
// четыре гигабайта примерно через три минуты. Видно это не падением, а
// удушьем: FPS сползает к четырём, счётчик тиков отстаёт, потом вкладка
// замирает совсем. Рефреш не помогает — партия поднимается из автосейва, и
// утечка начинается заново с той же скоростью.
//
// `clear()` вместо нового узла оставляет тот же контекст и переписывает его на
// месте: работы столько же, мусора — нисколько. Так уже нарисованы `cellMarker`
// и `hoverRect`; ⚠️ покадровый `new Graphics()` в мировых слоях заводить нельзя.
const scrapGfx = new Graphics();
scrapLayer.addChild(scrapGfx);
const bpGfx = new Graphics();
bpLayer.addChild(bpGfx);
// Искры стройки, крошки сноса и пыль достроенной клетки — один постоянный узел
// на все частицы, `clear()` каждым кадром, как у `bpGfx`: частицы живут сотни
// миллисекунд, и узел на каждую был бы тем самым седьмым лицом граблей §12.84.
const sparkGfx = new Graphics();
bpLayer.addChild(sparkGfx);
// Портал начала партии (§12.372): открывается на пятачке посреди заваленной
// комнаты, выпускает кота и закрывается. Мира в нём нет — ни тайла, ни
// компонента: ядро ставит кота на клетку с нулевого тика, а вид только
// рассказывает, откуда он взялся. Узел постоянный (§12.84), под котами.
const portalGfx = new Graphics();
bpLayer.addChild(portalGfx);
// Завал под порталом (§12.403): кот выпадает не на пустой пятачок, а на груду
// камней, которая рассыпается, когда кольцо раскрылось. Только картинка — в
// ядре клетка пол с нулевого тика. Свой узел, рисуется один раз на старте и
// гаснет прозрачностью. **Над кольцом**, а не под ним: кольцо непрозрачно и
// шире клетки, и под ним завала не было бы видно вовсе — а так портал
// светится из-под груды по краям, пока её не разнесёт.
const portalRubbleGfx = new Graphics();
bpLayer.addChild(portalRubbleGfx);
const dealGfx = new Graphics();
dealLayer.addChild(dealGfx);

const hoverRect = new Graphics();
// Кольца выбора здесь больше нет: с §12.140 оно ребёнок узла кота, потому что
// кот едет между клетками, а оверлей знает только клетки.
const orderMarker = new Graphics();
orderMarker
  .circle(0, 0, TILE * 0.16)
  .fill({ color: COLORS.select, alpha: 0.9 })
  .circle(0, 0, TILE * 0.34)
  .stroke({ color: COLORS.select, width: 2, alpha: 0.8 });
orderMarker.visible = false;
// Осмотренная клетка (§12.58): уголки, а не заливка, — заливкой рисуется
// `hoverRect`, и два одинаковых прямоугольника читались бы как один.
const cellMarker = new Graphics();
// Сетка вида 3/4 со стройкой в руке (`drawGrid`) — в оверлее, над светом:
// внутри освещаемого слоя её гасила тень, и в тёмной скале она не читалась.
const gridGfx = new Graphics();
overlay.addChild(gridGfx);
// Куда тайл в руке поставить можно (§12.302) — по всей карте, а не только в
// рамке под курсором: крест в рамке отвечает «почему не здесь», а этот слой —
// «куда вообще», ещё до того, как игрок повёл мышь. Узел постоянный и
// перерисовывается только на смене маски (§12.84). Стоит под рамкой: рамка —
// ответ про конкретный жест и читается поверх.
const placeGfx = new Graphics();
overlay.addChild(placeGfx);
// Руины (§12.376, §12.379): пульсирующая рамка на клетке руины, пока с ней
// есть что делать, — «вот где», ещё до того, как игрок её выбрал. Узел постоянный: рамка перерисовывается только на
// смене карты или ворот, а пульс — это `alpha` в тикере.
// Рамка — свой узел на клетку (§12.417): у каждой своя фаза пульса, иначе
// два «?» на карте мигают в такт и читаются одним сигналом, а не двумя
// местами. Пересобираются они вместе со знаками и разрушаются явно (§12.84).
const ruinFrames = new Container();
overlay.addChild(ruinFrames);
// Знак над руиной (§12.379): «?» — обследовать, ключ — починить. Узлы
// пересобираются только на смене ключа `syncRuins`, снятые разрушаются явно
// (§12.84); контекст глифа общий на глагол — `destroy()` без аргументов.
const ruinMarks = new Container();
overlay.addChild(ruinMarks);
const ruinGlyphCache = new Map();
function ruinGlyphContext(verb) {
  if (!ruinGlyphCache.has(verb)) {
    ruinGlyphCache.set(
      verb,
      new Graphics().svg(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
          `<path fill="#ffffff" d="${RUIN_GLYPHS[verb]}"/></svg>`,
      ).context,
    );
  }
  return ruinGlyphCache.get(verb);
}
let ruinKey = "";
overlay.addChild(hoverRect);
overlay.addChild(orderMarker);
overlay.addChild(cellMarker);

app.stage.eventMode = "static";
app.stage.hitArea = app.screen;

const units = new Map(); // id -> Container
const unitTiles = new Map(); // id -> { x, y } (в тайлах)
const orders = new Map(); // id -> { x, y } (заданная цель, для метки)

let meta = null; // { width, height, palette, items, skills, perks }
// Сколько реального времени стоит сим-тик на ×1 — приходит из воркера в `ready`
// (§12.140). Ноль значит «мир ещё не приехал»: до него двигать нечего.
let tickMs = 0;
// Метка сборки ядра (§12.467) и её строка в «Настройках»: из какого кода
// собран WASM. Приезжает с `ready`; строка живёт в разделе «Партия».
let buildId = "";
let buildIdEl = null;
const buildLabel = () => (buildId ? `сборка ${buildId}` : "");
// Когда в последний раз сменился `snap.tick`, и какой он был. По этой отметке
// считается доля тика внутри шага: ядро знает прогресс с точностью до тика, а
// кадров между тиками десяток.
let lastTick = -1;
let tickFrac = 0;
// Во сколько раз карта растянута под размер окна (`layout`). Читают двое:
// само центрирование и текст внутри `world` — тот растеризуется в момент
// создания и без поправки на масштаб мылится.
let worldScale = 1;
let paletteColors = []; // number[]
let itemColors = []; // number[] — цвет предмета по индексу палитры items
let mapCells = null; // Int-массив состояния карты
let mode = "cursor"; // 'cursor' | 'build'
let buildTile = 0; // индекс палитры, или -1 = разобрать (в режиме build)
// «Расчистить» (§12.432, §12.448; до неё «Разбор завала»): ластик только по
// завалу, тайл `-2`. Тот же код в воркере: им он выбирает `clear_rubble_rect` и маску `rubble_mask`.
const RUBBLE_TOOL = -2;
let rubbleBtn = null; // плоская кнопка «Расчистить» — её берёт и «Расчистить» в панели
let eraseBtn = null; // плоская кнопка «Снести» — видна вместе с «Постройкой» (§12.449)
// Двери-инструменты в рейке и блок правил в «Приказах» (§12.451).
let buildDoor = null;
let ordersDoor = null;
let rulesBox = null;
// `rubble_met` прошлого снимка (§12.449): `null` — снимка этого мира ещё не
// было. Кольцо «новое» зажигает только переход `false → true` на глазах
// игрока: загруженная партия, где завал давно разбирали, кольца не получит.
let rubbleSeen = null;
// Объект-штамп в руке (§12.162): -1 = игрок держит тайл или ластик. Тайл и
// объект взаимно исключают друг друга — в руке всегда одно.
let buildStruct = -1;
// Четверть оборота у объекта в руке. Крутит её `R`; сбрасывается вместе с
// выбором инструмента, потому что «повёрнутая» — свойство жеста, а не объекта.
let buildRot = 0;
// Маска правила доступа (§12.111) на текущий инструмент: байт на клетку, `1` —
// поставить можно. Считает её **ядро** и присылает каждым кадром вместе со
// снимком; `null` значит «правило к этому тайлу не применимо» (полке проход
// нужен, полу и лежанке — нет). Второй экземпляр правила в JS однажды разошёлся
// бы с воротами и показал зелёной клетку, которую фасад отклонит (§12.53).
let buildMask = null;
// Что уже заказано у воркера — чтобы не слать одно и то же каждым движением
// мыши: рамка меняется на каждый `pointermove`, а инструмент почти никогда.
let maskAsked = "";
// Где курсор был в последний раз. Маска приезжает **следующим кадром** после
// того, как рамку заказали, а перерисовывает рамку движение мыши, — то есть без
// этой позиции крест появлялся бы, только когда игрок дёрнет курсор ещё раз.
let hoverAt = null;
let autoTidy = true; // коты сами свозят лом на склад (см. ядро, §12.16)
let tidyBtn = null; // кнопка «Убирать сам»: подсветку ей ставит снимок (§12.96)
let autoRest = true; // и сами бросают работу на исходе сил (§12.33)
// Выбор множественный: отряд на вылазку игрок набирает поимённо (§12.23), а
// один выбранный кот — это его частный случай. Панель показывает последнего.
let selectedUnits = [];
// Клетка под последним кликом: о ней говорит панель, и она же взводит приказ —
// повторный клик по ней отправляет туда выбранных котов (§12.58).
let selectedCell = null; // { x, y } в тайлах
let lastHand = null; // ответ ядра по выбранной клетке (§12.303)
let lastHover = null; // тот же ответ по клетке под курсором — цвет рамки наведения
let hoverTile = null; // клетка под курсором (только в режиме курсора)
let hoverDrawn = ""; // по какому ответу рамка наведения нарисована последней
let dragFrom = null; // якорь рамки (клетка, где нажали), null = не тянем
let dragTo = null; // текущий угол рамки; переживает выход курсора за карту
// Кот, стоявший под началом рамки. Запоминается в момент нажатия, а не читается
// на отпускании: на ×10 кот успевает уйти за время клика, а игрок целился в
// того, кого видел.
// Сколько на базе раций. С §12.152 они **не** дают лицензии на вылазку — её
// держит гараж, — и остались чистой связью: дежурный на рации прибавляет силы
// всем идущим отрядам разом (§12.60).
let relays = 0;
// Есть ли на базе рация, за которой дежурить есть зачем (§12.285): радист
// отряда садится за любую. Считает ядро (`radio_ready`, §12.477) тем же
// выражением, каким зов решает, звать ли радиста.
const radioOnBase = () => !!lastSnap?.radio_ready;
// Радист есть, а рации нет (§12.477): сесть ему некуда, отряды уходят без
// связи. Стройку называем, только когда рация открыта в палитре (§12.126).
function noRadioWhy() {
  if (radioOnBase()) return "";
  const i = (meta?.palette ?? []).findIndex((d) => d?.relay && d.comms > 0);
  const name = i >= 0 ? meta.palette[i].label || meta.palette[i].id : "рация";
  return i >= 0 && (lastSnap?.tiles_open ?? [])[i] !== false
    ? `рации на базе нет — отряды уходят без связи. Поставьте «${name}»`
    : "рации на базе нет — отряды уходят без связи";
}
// Сколько на базе мест брифинга — сколько у базы отрядов и сколько вылазок разом
// (§12.279; до него — гаражи, §12.152). Снесли все столы, и не уйдёт ни один.
// Считает ядро (`musters` в снимке) теми же объектами, по которым держит слоты
// `node_count`; второй экземпляр этого правила здесь показал бы живую кнопку,
// которую фасад отклонит (инвариант 14).
let gates = 0;
// Сколько на базе шлюзов (§12.279): слотов они не держат, но без двери севший
// за стол отряд не уйдёт никуда, и это причина словом, а не молчание (§12.53).
let exits = 0;
// Отряды поимённо (§12.61, §12.152). Состав живёт на клетке **гаража**, поэтому
// кнопка вылазки адресуется гаражом, а не списком выделенных котов: с двумя
// гаражами иначе не сказать, чей отряд идёт. Выделение котов при этом осталось осмотром и
// приказом — двух источников правды о составе быть не должно, и это ровно то,
// что §12.61 отверг.
//
// **Выбранного узла больше нет** (§12.66): узел, с которого уходят, — это тот,
// чья вкладка открыта в штабе, а не запомненный где-то в стороне клик. Дверь
// «Вылазки» адресата не называет вовсе: окно берёт первый свободный узел.
let nodes = [];
// Какой узел открыт в штабе вылазок, или `null` — штаб закрыт (§12.71). Это не
// «выбранный узел» из §12.66: тулбарная строка по-прежнему адресуется собой, а
// здесь помнится ровно то, что игрок сейчас читает в модальном окне.
let raidWinAt = null;
// Открыт ли штаб. Отдельно от `raidWinAt`: узел у окна может быть ещё не выбран
// (дверь тулбара адресата не называет) или пропасть вместе со снесённым гаражом,
// а окно при этом остаётся открытым и говорит причину словом (§12.53).
let raidWinOpen = false;
// Разметка окна с прошлого кадра: заменять её, когда она не изменилась, значит
// каждым кадром отматывать прокрутку в ноль (§12.71).
let raidUi = null;
// Заказы, чьи карточки показывались за этот визит в штаб (§12.243): гасить
// новость на закрытии можно только про них.
const raidSeenDefs = new Set();
// Последний снапшот целиком: штаб перерисовывается каждым кадром и читает из
// него состав базы (`entities`), как это делает панель клетки.
let lastSnap = null;
// Идущие вылазки целиком: строке отряда надо сказать, чем занят **его** узел, а
// не только «занят». Тот же список читает и панель миссий.
let missionsOut = [];
// Заказы, по которым отряд уже вышел: двух вылазок по одному заказу не бывает
// (§12.59), и гасить надо именно свою кнопку.
let running = new Set();
// Мастерских может быть несколько, и заказов идёт столько же (§12.55).
// Нужен только для объяснения отказа: сами ворота считает ядро (`RecipeSnap.shop`).
let shops = 0;
// Сколько на базе складских клеток (§12.215): различает «склада нет» и «лежит
// не там» — см. `payHint`.
let stores = 0;
let fame = 0; // известность — только для показа: ворота считает ядро (§12.24)
// Кто сейчас выбыл по ранению (§12.37). Держим списком id, а не пересчитываем в
// обработчике клика: ранение приходит из ядра между кликами, и кнопка вылазки
// обязана погаснуть сама, не дожидаясь, пока игрок перевыберет отряд.
let wounded = new Set();
// Кто остался в плену (§12.40). По той же причине списком: пленный появляется
// в снапшоте, а не по клику, и кнопка «За своим» обязана зажечься сама.
let captives = [];
// Ворота вылазок в порядке палитры — их считает ядро (§12.24). Известность и
// «есть ли кого спасать» здесь не пересчитываются: второй экземпляр правила
// однажды разойдётся с фасадом, и кнопка нажмётся вхолостую.
let raids = [];
// Состояние карты внешнего мира: что на каком участке растёт (§12.198).
// Подпись, координаты и соседей вид берёт из палитры `meta.sites`, а отсюда —
// только очаг и его прогноз. Считает прогноз **ядро** тем же выражением, каким
// шагает система роста: посчитай его здесь — и карта однажды пообещает одно, а
// очаг сядет в другое место (инвариант 14).
let sites = [];
// Гексы области очагов (§12.494) — из снимка (`blight_area`), считает ядро.
let blightArea = [];
// Заражённые гексы подробно (§12.495, `blight_cells`): ступень, корень, ключ
// цели. Всё красное на карте — цель «Выжечь очаг».
let blightCells = [];
// Репутация по фракциям в порядке палитры (§12.43). Нужна не для ворот — их
// считает ядро, — а чтобы назвать отказ словом: «нужно 30, у вас −10».
let standing = [];
// Курсы и сделка (§12.44). Цену считает ядро тем же выражением, каким её
// спишет заказ, — здесь только показываем.
let money = 0;
let prices = [];
// Имущество по типам: чем можно платить, что валяется и что забронировано
// (§12.53). Нужно не только шапке: отказ «на складе нечем заплатить» звучит
// издевательски, когда нужное лежит кучей в двух шагах, — и тогда подсказка
// обязана сказать, что делать.
let stock = [];
// Торговых постов может быть несколько, и сделок идёт столько же (§12.55).
// `postFree` считает ядро — это ворота, и второй их экземпляр в JS однажды
// покажет кнопку, которую фасад отклонит (§12.26).
let posts = 0;
let postFree = false;
// Сколько влезает в контейнер ячейки, которую займёт следующая сделка (§12.90);
// ноль — предела нет. Считает ядро тем же выражением, что и `trade`: разойдись
// они, и Shift обещал бы объём, который фасад отклоняет молча.
let postLot = 0;
// Открыта ли автоматика такого рода (§12.93): ворота названы технологиями в
// рулсете, а изучены они или нет — считает ядро. Ярлыки самих тем приезжают
// один раз в `meta.auto_gates`, потому что имя темы это контент.
let autoOpen = {
  sales: true,
  crafting: true,
  raids: true,
  study: true,
  tidy: true,
};

// Как правило зовётся на экране. Подача, а не механика, поэтому живёт в виде
// (§12.46): ядро о словах не знает, оно возит ключ.
const AUTO_LABEL = {
  crafting: "запас в мастерской",
  sales: "сбыт излишков",
  raids: "автовылазки",
  study: "учёба в простое",
  tidy: "автоуборка",
};

// За какой дверью правилом пользуются (§12.202): порог сбыта и порог запаса —
// полоски в строке предмета в окне «Склад», автовылазка — тумблер «↻» в
// карточке заказа в штабе. По этому же делению правило носит метку на дверь и
// гаснет, когда игрок её открыл и закрыл. Учёба в простое (§12.314) — галочка
// в строке навыка, то есть в «Личном деле».
const RULE_DOOR = {
  sales: "stock",
  crafting: "stock",
  raids: "raid",
  study: "dossier",
  // Автоуборка (§12.401) — тумблер «Убирать сам» в разделе «Правила» тулбара:
  // окна у неё нет, дверь — сам раздел.
  tidy: "rules",
};

// Ключ правила по индексу палитры. ⚠️ **Порядок приезжает из ядра**
// (`AutoRules::gates`, §12.202) и здесь не переписан: по нему же считается
// `def` новости, и второй список из трёх строк увёл бы клик не в ту дверь.
function autoKind(def) {
  return (meta?.auto_gates ?? [])[def]?.kind ?? "";
}

// Правила, живущие за этой дверью, — индексами палитры.
function ruleDefsAt(door) {
  return (meta?.auto_gates ?? []).flatMap((g, i) =>
    RULE_DOOR[g.kind] === door ? [i] : [],
  );
}

// Отказ ворот автоматики словом (§12.53): «нужна какая-то наука» не говорит
// ничего, поэтому называем тему по имени. `null` — ворота открыты.
function autoGateHint(kind) {
  if (autoOpen[kind]) return null;
  const name = (meta?.auto_gates ?? []).find((g) => g.kind === kind)?.tech;
  return name ? `Нужно исследование «${name}»` : "Нужно исследование";
}
// Зажат ли Shift: он удваивает не смысл кнопки, а её размер (пять штук против
// двадцати пяти), поэтому доступность и подпись обязаны следовать за клавишей.
// Молчащая кнопка читается как поломка — а «денег хватает на пять, но не на
// двадцать пять» без этого выглядело именно так.
let shiftHeld = false;
const tradeButtons = []; // кнопки сделок — гасим, когда все посты заняты (§12.55)
// Правила автопродажи (§12.87, §12.88): **по одному на предмет**, покупатель —
// поле правила. Хранит их ядро и везёт отдельным списком, а не полем в строке
// курса: строк у предмета столько, сколько сторон им торгует, а правило одно.
let sales = [];
// Закладки игрока (§12.100). Обе живут в ядре и переживают загрузку партии:
// зеркало в JS уже врало после загрузки у тумблера «Убирать сам» (§12.96).
// Избранное — только предметы (это порядок строк в окне), тикеры — предмет и
// сторона (это лента на главном экране и кнопки сделки в ней).
let favorites = [];
// Скрытые игроком строки окна «Ресурсы» (§12.418) — из ядра, как избранное.
let hiddenItems = [];
let tickers = [];
// Кого выберет следующий клик у предмета, на котором правила ещё нет. Это не
// зеркало правила (его нет), а заготовка выбора: как только порог поставят,
// сторона уедет в ядро и читаться будет уже оттуда (§12.53).
const picked = new Map();
// Раздел вылазок — единственный, который перерисовывается целиком (§12.66):
// строка на отряд, а состав и занятость узла меняются каждым снапшотом. Массива
// живых кнопок у него поэтому нет — только контейнер.
let raidDoor = null;
const recruitButtons = []; // кнопки найма — гасим по известности и складу
const topicButtons = []; // кнопки тем — гасим по технологиям, складу и допуску
// Двери реестров в тулбаре (§12.118): на них же стоит метка «внутри есть
// непрочитанное» (§12.120). Числа рядом с ней нет намеренно — «+3» говорит
// «загляни», но не говорит, что именно, а это ровно тот отказ без причины,
// который запрещает §12.53. Что открылось, названо словом в самой стопке, а
// внутри окна стоит группой.
let sciDoor = null;
let hireDoor = null;
let stockDoor = null;
let buyDoor = null;
// Две двери без ворот — «Личные дела» и «Справочник». Узлы им нужны вне
// `buildToolbar` ровно ради полосы вкладок экрана (§12.301): она зеркалит
// двери тулбара, а не держит свой список.
let filesDoor = null;
let wikiDoor = null;
let setDoor = null;
// Пороги автопроизводства в порядке палитры рецептов (§12.65). Число хранит
// ядро; здесь оно нужно строке окна «Склад» — и подписи, и полю правки, которое
// открывается **с него** (§12.100, §12.105, §12.108).
let stocking = [];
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
const HIDDEN_TILES = new Set([]);

const tileButtons = []; // кнопки палитры, закрытые технологией (§12.27)
const tileHints = []; // все кнопки палитры: причина отказа словом (§12.157)
// Кнопки объектов-штампов, закрытых технологией (§12.162): прячет их тот же
// код, что прячет закрытые тайлы, — палитра это инструмент, а не витрина
// (§12.126).
const structButtons = [];

// --- worker ---------------------------------------------------------------

const worker = new Worker(new URL("./worker.js", import.meta.url), {
  type: "module",
});

// Сохранение партии (§12.45). Слот один: снимок описывает мир целиком, а
// выбирать между слотами пока нечем — ни смерти, ни отката в игре нет.
const SAVE_KEY = "sp.save.v1";
// Главное меню встаёт ровно один раз за загрузку страницы (§12.465): `ready`
// приходит и после загрузки снимка, и после новой партии. Автосейв больше не
// поднимается молча — его продолжает пункт «Продолжить».
let menuShown = false;

worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === "ready") {
    // Окна прошлого мира закрываются (§12.375): новая партия и загрузка
    // начинаются с базы. Иначе штаб, открытый в прошлой партии, оставался на
    // экране — до прокопа, когда двери «Вылазки» ещё нет. Закрываем **до**
    // смены `meta`: закрытие гасит новости по открытому окну, и делать это
    // обязано против того мира, чьё окно открыто. Без звука — это не жест.
    wikiBack = null;
    for (const [, isOpen, close] of WINDOWS) if (isOpen()) close();
    // Звук событий мира молчит до первого снимка нового мира: иначе загрузка
    // партии прозвучит залпом новостей и возвращений (§12.253).
    soundQuiet = true;
    awaySeen = null;
    knownSeen = -1;
    rubbleSeen = null;
    teachSeen = null;
    meta = m.meta;
    paletteColors = meta.palette.map((p) => hex(p.color));
    itemColors = (meta.items ?? []).map((i) => hex(i.color));
    // Новая партия и поднятый снимок выделения не наследуют: панель клетки
    // говорила бы о старом мире, а взведённый приказ — о котах, которых нет.
    selectedCell = null;
    selectedUnits = [];
    // ...и клетки котов: `id` у нового мира те же («cat1»), а стоят коты в
    // других местах, и узел поехал бы к ним через полкарты (§12.140).
    unitTiles.clear();
    tickMs = m.tickMs ?? 0;
    buildId = m.build ?? "";
    if (buildIdEl) buildIdEl.textContent = buildLabel();
    lastTick = -1;
    // ...и цели тоже: у нового мира своя история взятого, и старая сделала бы
    // всё уже закрытое «только что закрытым» (см. `goalsDoneSeen`).
    goalsDoneSeen = null;
    exitSeen = null;
    homeMetSeen = null;
    homeRevealDue = false;
    // Портал (§12.372): играет первый снимок свежего мира, не загрузки — и не
    // обжитой базы (§12.501): кот там давно не у портала.
    portalArmed = !settleStart;
    portal = null;
    portalGfx.clear();
    portalRubbleGfx.clear();
    // Узлы котов прежнего мира — под снос: ключ у них `id`, а тот у стартового
    // кота в каждой партии один. Переживший смену мира узел уносил с собой
    // позу портала, оборванного новой партией (`portal = null` выше), — кот
    // так и ходил наклонённым и приподнятым; туда же — лёжка, брод и стук.
    // Новый мир собирает их заново первым снимком.
    for (const c of units.values()) c.destroy({ children: true });
    units.clear();
    unitTiles.clear();
    skillLevelsSeen = null;
    autoOutSeen = null;
    autoOutWho.clear();
    storyResume = null;
    homeReport = null;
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
    // Свёрнутость панели миру не принадлежит — это выбор игрока о своём экране,
    // и новая партия его не отменяет; берём то же, что и при загрузке страницы.
    goalsOpen = localStorage.getItem(GOALS_OPEN_KEY) === "1";
    goalsUi = null; // ...и каркас: палитра целей у нового мира своя (§12.118)
    // ...и выбранный на карте участок: палитра участков у нового мира своя, и
    // индекс от прошлого указал бы на чужое место (§12.198). Сами узлы графа
    // пересоберутся вместе с каркасом штаба.
    mapPick = -1;
    mapSpot = -1;
    buildToolbar();
    cam = null; // карта нового мира своя — вписываем заново (§12.321)
    layout();
    drawMap(m.map);
    syncRubbleTool();
    // Итог испытания прошлого мира новому ни к чему (§12.465).
    finaleEl.hidden = true;
    delete finaleEl.dataset.hold;
    challengeSeen = null;
    challengeDue = null;
    if (worldAsked) {
      worldAsked = false;
      gameLive = true;
    }
    hideSettling();
    if (settleStart) settleQuiet = true;
    settleStart = false;
    if (!menuShown) {
      menuShown = true;
      showMainMenu();
    }
  } else if (m.type === "map") {
    puffChanged(mapCells, m.map.cells);
    drawMap(m.map);
    syncRubbleTool();
  } else if (m.type === "snapshot") {
    lastHand = m.hand ?? null;
    syncHandAim();
    lastHover = m.hover ?? null;
    syncHoverAim();
    if (hoverAt && mode === "cursor" && hoverSig() !== hoverDrawn)
      updateHover(hoverAt);
    syncHandTip();
    // Перерисовываем рамку только на **изменение** маски: `snapshot` приходит
    // каждые 16 мс, а безусловный `clear()` живого `Graphics` — это разбор
    // фигуры шестьдесят раз в секунду на ровном месте (§12.84, §12.109).
    const mask = m.mask ?? null;
    if (!sameMask(mask, buildMask)) {
      buildMask = mask;
      drawPlaceable();
      if (hoverAt) updateHover(hoverAt);
    }
    if (portalArmed) startPortal(m.snap);
    if (settleQuiet) {
      // Обжитая база (§12.501): всё, что открылось за пролог, игрок не видел,
      // но и новостью оно ему не будет — новость предлагает действовать, а
      // пролог за него прошёл автопилот. Отмечаем прочитанным разом и
      // показываем одну сводку вместо стопки тикеров.
      settleQuiet = false;
      markNewsSeen((m.snap.news ?? []).map(newsKey));
      showSettledRecap(m.snap);
    }
    notePrologue(m.snap);
    renderSnapshot(m.snap);
    soundQuiet = false;
  } else if (m.type === "settling") {
    showSettling(m.share);
  } else if (m.type === "saved") {
    if (m.auto) localStorage.setItem(SAVE_KEY, m.json);
    else download(`sp-save-${stamp()}.json`, m.json);
  } else if (m.type === "renamed") {
    onSquadRenamed(m);
  } else if (m.type === "traced") {
    download(`sp-trace-${stamp()}.txt`, m.text);
  } else if (m.type === "loadFailed") {
    // Снимок не подошёл к текущим правилам. Держать его дальше незачем: он
    // не подойдёт и завтра, а базовая партия уже идёт.
    localStorage.removeItem(SAVE_KEY);
    // Не загрузилось из меню — меню возвращается: за ним мира у игрока нет.
    worldAsked = false;
    showError(`Сохранение не загрузилось: ${m.message}.`);
    if (!gameLive) showMainMenu();
  } else if (m.type === "error") {
    showError(m.message);
  }
};

// Уход со вкладки — момент, когда партию стоит дописать не дожидаясь таймера.
// Рефреш этим не покрыть: состояние держит воркер, а ответ асинхронный и до
// умирающей страницы уже не дойдёт — там работает короткий интервал автосейва.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden")
    worker.postMessage({ type: "save", toSlot: true });
});

function stamp() {
  return new Date().toISOString().slice(0, 19).replaceAll(":", "-");
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function hex(s) {
  return parseInt(s.replace("#", ""), 16);
}

// --- layout / render ------------------------------------------------------

// Карта вписывается в отведённое ей место **масштабом контейнера**, а не
// пересчётом `TILE`. Довод не в лени: `TILE` ходит по полусотне мест — по
// позициям тайлов, по радиусам котов, по отступам меток, — и половина из них
// нарисована один раз при создании узла (`createUnit`, `orderMarker`). Сделай
// `TILE` переменной — и всё это пришлось бы пересобирать на каждом ресайзе.
// `world.scale` растит их разом и бесплатно.
//
// Ввод от этого не страдает: `tileAt` считает клетку через `world.toLocal()`,
// который масштаб уже учитывает. Второго места, знающего про масштаб, нет.
//
// До этого карта 24×16 занимала треть отведённой площади и стояла крошечным
// пятном посреди пустоты: `TILE` подобран под самый маленький экран, а растёт
// окно, а не тайл.
function layout(keep = false) {
  if (!meta) return;
  // В виде 3/4 стена над верхним рядом пола встаёт **над** картой: лицо и верх
  // северной стены занимают клетку выше (`oblique.js`, высота плюс толщина —
  // ровно клетка). Пол в нулевом ряду — и стена уходила за край сцены, а
  // комната читалась открытой сверху. Клетку над картой держим всегда — и не
  // по застройке (карта прыгала бы на первом чертеже в верхнем ряду), и не по
  // виду: на V клетки обязаны остаться там же, где были.
  const rise = TILE;
  const w = meta.width * TILE;
  const h = meta.height * TILE + rise;
  // Свободная полоса, а не вся сцена: `#stage` растянут во всё окно, а тулбар и
  // правая колонка стоят `position: fixed` **поверх** него (на этом держится
  // подсветка режима по периметру карты). Впиши карту в `app.screen` — и её
  // края уедут под панели.
  //
  // Ширины меряем у самих узлов, а не переписываем сюда числами из CSS: колонки
  // там правятся, а разъехавшийся дубль дал бы карту, наполовину скрытую под
  // панелью, — то есть ровно то, что чинится этим кодом.
  //
  // По вертикали полосу не режем намеренно: тулбар растёт и сжимается, когда
  // игрок раскрывает разделы, и карта прыгала бы под курсором на каждом клике.
  const stageBox = stageEl.getBoundingClientRect();
  const barBox = document.getElementById("toolbar")?.getBoundingClientRect();
  const sideBox = document.getElementById("side")?.getBoundingClientRect();
  const padLeft = barBox ? Math.max(8, barBox.right - stageBox.left + 12) : 8;
  const padRight = sideBox
    ? Math.max(8, stageBox.right - sideBox.left + 12)
    : 8;
  const availW = Math.max(TILE, app.screen.width - padLeft - padRight);
  // Рейку дверей (§12.311) вычитать незачем: тулбар стоит правее неё, и слева
  // сцену режет уже его край.
  const padTop = 8;
  const availH = Math.max(TILE, app.screen.height - padTop - 8);
  // Не мельчим ниже единицы: `TILE` подобран под самый маленький экран. Не
  // влезшую карту игрок двигает и мельчит сам — камерой (§12.321).
  const fit = Math.min(availW / w, availH / h);
  band = {
    left: padLeft,
    top: padTop,
    w: availW,
    h: availH,
    mapW: w,
    mapH: h,
    rise,
  };
  zoomMin = Math.max(ZOOM_FLOOR, Math.min(1, fit));
  if (!cam) {
    worldScale = Math.max(1, fit);
    // Влезла — центрируем в полосе между панелями; не влезла — прижимаем к
    // левому краю полосы: дальше игрок двигает её сам, и стартовый вид обязан
    // показывать клетки, а не прятать их под тулбар (§12.321).
    const put = (drawn, pad, avail) =>
      drawn <= avail ? pad + Math.floor((avail - drawn) / 2) : pad;
    cam = {
      s: worldScale,
      x: put(w * worldScale, padLeft, availW),
      y: put(h * worldScale, padTop, availH) + rise * worldScale,
      fit: true,
    };
  } else if (cam.fit && !keep) {
    // Игрок камеру не трогал — вид следует за окном, как до §12.321.
    cam = null;
    return layout();
  }
  applyCam();
}

// --- камера (§12.321) ------------------------------------------------------
//
// Карта вписывается в свободную полосу между панелями, но не мельчит ниже
// единицы, — и на узком окне её край уходил под палитру, где на клетку не
// нажать. Камера отдаёт масштаб и сдвиг игроку: колесо (и щипок трекпада) —
// зум вокруг курсора, правая или средняя кнопка и WASD/стрелки — сдвиг, Home —
// снова вписать. Ядро и ввод о ней не знают: `tileAt` считает клетку через
// `world.toLocal()`, который трансформ уже учитывает.
//
// Сдвиг зажат так, что карта не уходит из полосы: шире полосы — края не
// отходят внутрь, уже — не выходят наружу. Любая клетка поэтому достижима, а
// потерять карту за панелью нельзя.
const ZOOM_FLOOR = 0.4;
const ZOOM_CEIL = 3;
const PAN_SPEED = 900; // пикселей экрана в секунду на клавишах
let cam = null; // { s, x, y, fit } — null: ещё не вписана
let band = null; // свободная полоса и размер карты, считает `layout`
let zoomMin = ZOOM_FLOOR;

function clampCam() {
  if (!band || !cam) return;
  cam.s = Math.min(ZOOM_CEIL, Math.max(zoomMin, cam.s));
  const span = (drawn, pad, avail, v) =>
    drawn <= avail
      ? Math.min(pad + avail - drawn, Math.max(pad, v))
      : Math.min(pad, Math.max(pad + avail - drawn, v));
  const r = band.rise * cam.s;
  cam.x = span(band.mapW * cam.s, band.left, band.w, cam.x);
  cam.y = span(band.mapH * cam.s, band.top, band.h, cam.y - r) + r;
}

function applyCam() {
  clampCam();
  // `worldScale` — разрешение текста в мире (цифры сделок): он печётся в
  // текстуру, и пересоздавать его на каждом событии жеста — рывки. Догоняет
  // масштаб, когда жест утих (`settleText`).
  settleText();
  world.scale.set(cam.s);
  world.x = Math.round(cam.x);
  world.y = Math.round(cam.y);
  if (hoverAt) updateHover(hoverAt);
}

let textTimer = 0;
function settleText() {
  clearTimeout(textTimer);
  textTimer = setTimeout(() => {
    if (cam) worldScale = cam.s;
  }, 250);
}

// Зум вокруг точки экрана: клетка под курсором остаётся под курсором.
function zoomAt(sx, sy, k) {
  if (!cam) return;
  const s = Math.min(ZOOM_CEIL, Math.max(zoomMin, cam.s * k));
  if (s === cam.s) return;
  cam.x = sx - ((sx - cam.x) * s) / cam.s;
  cam.y = sy - ((sy - cam.y) * s) / cam.s;
  cam.s = s;
  cam.fit = false;
  applyCam();
}

// Колесо мыши зумит **плавно**: щелчок колеса копит целевой масштаб, а кадр
// доводит к нему (`easeZoom` в тикере). Сразу на событии — и зум идёт
// ступеньками, а частая прокрутка дёргает карту. Щипок трекпада идёт мимо:
// он и так непрерывный, и любая задержка под пальцами читается вязкостью.
let zoomGoal = null; // { s, sx, sy }
function zoomToward(sx, sy, k) {
  if (!cam) return;
  const from = zoomGoal?.s ?? cam.s;
  const s = Math.min(ZOOM_CEIL, Math.max(zoomMin, from * k));
  zoomGoal = { s, sx, sy };
}
function easeZoom(dtMs) {
  if (!zoomGoal || !cam) return;
  const a = 1 - Math.exp(-dtMs / 70);
  const s = cam.s + (zoomGoal.s - cam.s) * a;
  const done = Math.abs(zoomGoal.s - s) < 0.002;
  zoomAt(zoomGoal.sx, zoomGoal.sy, (done ? zoomGoal.s : s) / cam.s);
  if (done) zoomGoal = null;
}

function panBy(dx, dy) {
  if (!cam || (!dx && !dy)) return;
  zoomGoal = null; // тянут — значит, доводить зум уже некуда
  cam.x += dx;
  cam.y += dy;
  cam.fit = false;
  applyCam();
}

function resetCam() {
  cam = null;
  zoomGoal = null;
  layout();
}

app.renderer.on("resize", layout);

// Контур глифа тайла — **один `GraphicsContext` на тип**, а не на клетку.
// Складов на базе десятки, и пересобирать один и тот же контур под каждый — это
// разбор SVG в цикле по всей карте. Pixi умеет делить контекст между узлами
// (`new Graphics(ctx)`), чем мы и пользуемся.
//
// Цвет запечён в сам контекст, потому что он свойство типа, а не клетки.
const tileGlyphCache = new Map();
function tileGlyphContext(i) {
  if (tileGlyphCache.has(i)) return tileGlyphCache.get(i);
  const def = (meta?.palette ?? [])[i];
  // Находка (§12.423) говорит о себе тем же глифом, что вещь из палитры.
  const d = def && TILE_GLYPHS[LOOKS_LIKE[def.id] ?? def.id];
  let ctx = null;
  if (d) {
    // Рулсет — контент, и кривой контур в нём не должен ронять карту: тайл
    // просто останется без значка, как «Пол», у которого его нет и так.
    try {
      ctx = new Graphics().svg(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
          `<path fill="#ffffff" d="${d}"/></svg>`,
      ).context;
    } catch (err) {
      console.warn(`глиф тайла ${def.id} не разобрался:`, err);
    }
  }
  tileGlyphCache.set(i, ctx);
  return ctx;
}

// То же для предметов: глиф груза в лапах у кота. Контекст на тип, а не на
// кота, — носильщиков бывает десяток, а типов шесть.
const itemGlyphCache = new Map();
function itemGlyphContext(i) {
  if (itemGlyphCache.has(i)) return itemGlyphCache.get(i);
  const def = (meta?.items ?? [])[i];
  const d = def && ITEM_GLYPHS[def.id];
  let ctx = null;
  if (d) {
    try {
      ctx = new Graphics().svg(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
          `<path fill="${def.color}" d="${d}"/></svg>`,
      ).context;
    } catch (err) {
      console.warn(`глиф предмета ${def.id} не разобрался:`, err);
    }
  }
  itemGlyphCache.set(i, ctx);
  return ctx;
}

/// Связные области одного типа тайла (4-связность) — то, что игрок называет
/// комнатой.
///
/// Нужны они ровно для одного: глиф роли ставится **один раз на область**, а не
/// на каждую клетку (§12.109). По клетке он повторял информацию столько раз,
/// сколько клеток в комнате: склад в сорок пять ячеек сообщал «склад» сорок пять
/// раз, и карта превращалась в штриховку, из-под которой не читались ни кучи, ни
/// коты, ни сделки. Сорок пятый ящик не говорит ничего, чего не сказал первый.
///
/// Счётность слотов (§12.55) при этом цела: каждую клетку по-прежнему размечают
/// заливка и сетка, а считают их по ним, а не по значкам — сорок одинаковых
/// значков считать как раз труднее, чем сорок пустых квадратов.
function tileRegions() {
  const w = meta.width;
  const h = meta.height;
  const seen = new Uint8Array(w * h);
  const out = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start]) continue;
    seen[start] = 1;
    const tile = mapCells[start];
    if (tile < 0) continue;
    // Обход в ширину от первой невиданной клетки. Помечаем при постановке в
    // очередь, а не при снятии: иначе клетка с двумя увиденными соседями
    // попадёт в область дважды и сместит центр.
    const cells = [];
    const queue = [start];
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    while (queue.length) {
      const at = queue.pop();
      const x = at % w;
      const y = (at - x) / w;
      cells.push(at);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (seen[ni] || mapCells[ni] !== tile) continue;
        seen[ni] = 1;
        queue.push(ni);
      }
    }
    out.push({ tile, cells, minX, maxX, minY, maxY });
  }
  return out;
}

// --- пейнт-овер карты (ветка `paintover`) ----------------------------------
//
// Правило одно: каждая нарисованная деталь — либо **материал**, либо
// **состояние**. Фактура пола, крап скалы, блик на стене — материал; ничего из
// этого игрок не должен пытаться «прочесть». Мебель на клетке — существительное
// (лежанка выглядит лежанкой), и рисуется она из тех же примитивов, что и
// глифы: масштаб любой, ассетов нет, новый тайл рулсета остаётся квадратиком,
// пока ему не нарисуют мебель.

/// Детерминированный шум по клетке: фактура не должна мерцать между
/// перерисовками карты.
function cellNoise(x, y, k = 0) {
  let h = (x * 374761393 + y * 668265263 + k * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/// Смесь двух цветов: `t` = доля второго.
function mixColor(a, b, t) {
  const ch = (sh) => {
    const x = (a >> sh) & 0xff;
    const y = (b >> sh) & 0xff;
    return Math.round(x + (y - x) * t) & 0xff;
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

function shade(c, t) {
  return mixColor(c, t < 0 ? 0x000000 : 0xffffff, Math.abs(t));
}

/// Мебель одной клетки. `id` — тайл рулсета; неизвестному ничего не рисуем,
/// комната остаётся тонированным полом.
function drawFurniture(g, id, x, y, tint, n) {
  id = LOOKS_LIKE[id] ?? id;
  const T = TILE;
  const px = x * T;
  const py = y * T;
  const dark = 0x0b0d12;
  const shadowUnder = (rx, ry, rw, rh) =>
    g.roundRect(px + rx + 1.5, py + ry + 2, rw, rh, 3).fill({
      color: COLORS.shadow,
      alpha: 0.35,
    });
  switch (id) {
    case "rubble": {
      // Завал (§12.367): груда камней на всю клетку — непроходимо, но видно,
      // что это не стена, а то, что можно разобрать. Раскладка камней своя у
      // каждой клетки (`n`), иначе коридор читался бы обоями.
      g.rect(px, py, T, T).fill(0x2b2620);
      let seed = Math.floor(n * 9973) + 1;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 6; i++) {
        const r = T * (0.12 + rnd() * 0.12);
        const cx = px + T * (0.18 + rnd() * 0.64);
        const cy = py + T * (0.2 + rnd() * 0.62);
        const c = [0x6b6052, 0x7d7262, 0x5a5145, 0x8a7f6c][i % 4];
        g.circle(cx + 1.2, cy + 1.6, r).fill({
          color: COLORS.shadow,
          alpha: 0.45,
        });
        g.circle(cx, cy, r).fill(c);
        g.circle(cx - r * 0.3, cy - r * 0.3, r * 0.35).fill({
          color: 0xffffff,
          alpha: 0.12,
        });
      }
      break;
    }
    case "broken_bed": {
      // Сломанная лежанка (§12.423): голая рама без матраса — доски поперёк и
      // клок тряпья в углу.
      const m = T * 0.14;
      shadowUnder(m, m, T - 2 * m, T - 2 * m);
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).fill(0x5a4030);
      for (let i = 1; i < 4; i++) {
        g.rect(
          px + m + 1,
          py + m + ((T - 2 * m) * i) / 4,
          T - 2 * m - 2,
          1,
        ).fill(0x2e2218);
      }
      g.moveTo(px + T * 0.5, py + T * 0.58)
        .lineTo(px + T - m - 1, py + T * 0.52)
        .lineTo(px + T - m - 2, py + T - m - 1)
        .lineTo(px + T * 0.6, py + T - m - 2)
        .closePath()
        .fill(shade(tint, 0.1));
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).stroke({
        color: dark,
        width: 1,
      });
      break;
    }
    case "bed": {
      // Матрас, подушка у изголовья, одеяло с подворотом.
      const m = T * 0.14;
      shadowUnder(m, m, T - 2 * m, T - 2 * m);
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).fill(0x8f8a7c);
      g.roundRect(px + m + 2, py + m + 2, T - 2 * m - 4, T * 0.22, 2).fill(
        0xe9e4d4,
      );
      g.roundRect(px + m, py + T * 0.46, T - 2 * m, T * 0.4, 3).fill(
        shade(tint, 0.25),
      );
      g.rect(px + m, py + T * 0.46, T - 2 * m, 2).fill(shade(tint, 0.5));
      break;
    }
    case "nest": {
      // Круглая корзина с подушкой.
      const r = T * 0.36;
      g.circle(px + T / 2 + 1, py + T / 2 + 2, r).fill({
        color: COLORS.shadow,
        alpha: 0.35,
      });
      g.circle(px + T / 2, py + T / 2, r).fill(0x7a5a3a);
      g.circle(px + T / 2, py + T / 2, r * 0.72).fill(shade(tint, 0.3));
      g.circle(px + T / 2, py + T / 2, r).stroke({
        color: 0x4a3620,
        width: 1.5,
      });
      break;
    }
    case "storage": {
      // Пустая паллета: доски и жёлтая разметка места. ⚠️ Ящиков на ней нет
      // намеренно — содержимое рисует `drawScrap`, и нарисованная тара
      // читалась бы как «здесь что-то лежит» на пустом складе.
      shadowUnder(T * 0.12, T * 0.12, T * 0.76, T * 0.76);
      g.rect(px + T * 0.12, py + T * 0.12, T * 0.76, T * 0.76).fill(0x5a4a33);
      for (let i = 0; i < 3; i++) {
        g.rect(px + T * 0.12, py + T * 0.12 + i * T * 0.27, T * 0.76, 1.5).fill(
          0x3a2e1e,
        );
      }
      g.rect(px + T * 0.08, py + T * 0.08, T * 0.84, T * 0.84).stroke({
        color: 0xd9b64a,
        width: 1,
        alpha: 0.35,
      });
      break;
    }
    case "small_bin": {
      // Малый ящик (§12.402): открытый деревянный ящик сверху — кромка из
      // досок и тёмное нутро. Содержимое рисует `drawScrap`, поэтому крышки нет.
      const m = T * 0.16;
      const s = T - 2 * m;
      shadowUnder(m, m, s, s);
      g.rect(px + m, py + m, s, s).fill(0x8a6a42);
      g.rect(px + m + 3, py + m + 3, s - 6, s - 6).fill(0x2a1f14);
      g.rect(px + m + 3, py + m + 3, s - 6, 2).fill({ color: 0, alpha: 0.35 });
      // Стыки досок на кромке.
      for (const k of [0.33, 0.66]) {
        g.rect(px + m + s * k, py + m, 1, 3).fill(0x3e2c18);
        g.rect(px + m + s * k, py + m + s - 3, 1, 3).fill(0x3e2c18);
      }
      g.rect(px + m, py + m, s, s).stroke({ color: 0x3e2c18, width: 1 });
      break;
    }
    case "bin": {
      shadowUnder(T * 0.18, T * 0.18, T * 0.64, T * 0.64);
      g.roundRect(px + T * 0.18, py + T * 0.18, T * 0.64, T * 0.64, 2).fill(
        shade(tint, 0.1),
      );
      g.roundRect(px + T * 0.18, py + T * 0.18, T * 0.64, T * 0.2, 2).fill(
        shade(tint, 0.4),
      );
      g.roundRect(px + T * 0.18, py + T * 0.18, T * 0.64, T * 0.64, 2).stroke({
        color: dark,
        width: 1,
      });
      break;
    }
    case "rack": {
      // Стеллаж: непроходимый (§12.142), поэтому заполняет клетку целиком —
      // три **пустые** полки с тенью под каждой и стойки по бокам. Коробок
      // на полках нет: что лежит, рисует `drawScrap` (см. склад).
      g.rect(px, py, T, T).fill(0x3a3f4a);
      for (let i = 0; i < 3; i++) {
        const sy = py + T * 0.12 + i * T * 0.3;
        g.rect(px + 2, sy + T * 0.16, T - 4, T * 0.08).fill({
          color: COLORS.shadow,
          alpha: 0.5,
        });
        g.rect(px + 2, sy + T * 0.14, T - 4, 2.5).fill(0x8a8f9c);
      }
      g.rect(px + 1, py + 1, 2, T - 2).fill(0x6a707e);
      g.rect(px + T - 3, py + 1, 2, T - 2).fill(0x6a707e);
      g.rect(px, py, T, T).stroke({ color: dark, width: 1 });
      break;
    }
    case "broken_gate":
    case "gate_ruin": {
      // Обследованный (§12.379) выглядит так же — разница в глифе «?» / ключ.
      // Сломанный шлюз (§12.376): та же плита, но сорванная — перекошенные
      // полосы, провал посередине и обломки кромки. Читается «был выход».
      g.rect(px, py, T, T).fill(0x2c2a25);
      g.rect(px, py, T, T * 0.14).fill(0x1e1c18);
      g.rect(px + 2, py + T * 0.22, T * 0.42, 1.5).fill(0x4a463f);
      g.rect(px + T * 0.56, py + T * 0.3, T * 0.4, 1.5).fill(0x4a463f);
      g.rect(px + 2, py + T * 0.48, T * 0.3, 1.5).fill(0x4a463f);
      // Провал: тёмная рваная дыра.
      g.moveTo(px + T * 0.36, py + T * 0.34)
        .lineTo(px + T * 0.6, py + T * 0.4)
        .lineTo(px + T * 0.66, py + T * 0.62)
        .lineTo(px + T * 0.44, py + T * 0.7)
        .lineTo(px + T * 0.3, py + T * 0.54)
        .closePath()
        .fill(0x0e0d0b);
      // Две уцелевшие полосы кромки и обломок — кромки больше нет целиком.
      for (const i of [0, 2]) {
        g.moveTo(px + i * T * 0.25, py + T)
          .lineTo(px + i * T * 0.25 + T * 0.12, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.22, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.1, py + T)
          .closePath()
          .fill(0x8a7434);
      }
      g.rect(px + T * 0.78, py + T * 0.8, T * 0.12, T * 0.08).fill(0x5a5040);
      g.rect(px, py, T, T).stroke({ color: dark, width: 1 });
      break;
    }
    case "garage": {
      // Ворота: стальная плита с полосами и предупреждающей кромкой.
      g.rect(px, py, T, T).fill(0x3d3a33);
      g.rect(px, py, T, T * 0.14).fill(0x2a2822);
      for (let i = 0; i < 4; i++) {
        g.rect(px + 2, py + T * 0.2 + i * T * 0.19, T - 4, 1.5).fill(0x55514a);
      }
      // Диагональная полосатая кромка внизу — «здесь выезжают».
      // Четыре полосы с шагом в четверть клетки: пятая вылезала за край, и
      // пока стена лежала внутри клетки, её прятала стена.
      for (let i = 0; i < 4; i++) {
        g.moveTo(px + i * T * 0.25, py + T)
          .lineTo(px + i * T * 0.25 + T * 0.12, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.22, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.1, py + T)
          .closePath()
          .fill(0xd9b64a);
      }
      g.rect(px, py + T - T * 0.14, T, T * 0.14).stroke({
        color: dark,
        width: 1,
      });
      break;
    }
    // Парта — штамп на три клетки (§12.258): табурет ученика, стол посередине и
    // стул учителя. Стол у штампа свой, поэтому на месте ученика его больше не
    // рисуем — иначе стол стоял бы первым, а посередине оставался пустой пол.
    case "desk": {
      // Табурет ученика: сиденье без спинки.
      shadowUnder(T * 0.3, T * 0.3, T * 0.4, T * 0.4);
      g.roundRect(px + T * 0.3, py + T * 0.3, T * 0.4, T * 0.4, 4).fill(
        shade(tint, 0.2),
      );
      break;
    }
    case "desk_table": {
      // Стол: столешница на всю клетку, на ней лист.
      shadowUnder(T * 0.08, T * 0.14, T * 0.84, T * 0.72);
      g.roundRect(px + T * 0.08, py + T * 0.14, T * 0.84, T * 0.72, 2).fill(
        0x8a6a44,
      );
      g.rect(px + T * 0.32, py + T * 0.3, T * 0.36, T * 0.4).fill(0xe6e1d2);
      break;
    }
    // Место брифинга (§12.279): строится и рисуется **один стол**, а сидят
    // вокруг на свободных слотах (§12.283) — это обычный пол. Где слоты,
    // показывает превью постройки пунктиром; кто сел — сами коты.
    // Пыльный стол (§12.418): тот же круглый стол, но пустой — карты на нём
    // нет, столешница в серой пыли и паре следов лап.
    case "dusty_table": {
      shadowUnder(T * 0.06, T * 0.06, T * 0.88, T * 0.88);
      g.circle(px + T / 2, py + T / 2, T * 0.44).fill(0x6e5a40);
      g.circle(px + T / 2, py + T / 2, T * 0.44).stroke({
        color: dark,
        width: 1,
      });
      g.circle(px + T / 2, py + T / 2, T * 0.34).fill({
        color: 0xb8b0a0,
        alpha: 0.28,
      });
      for (const [ax, ay, r] of [
        [0.36, 0.38, 0.05],
        [0.6, 0.62, 0.04],
        [0.64, 0.36, 0.035],
      ]) {
        g.circle(px + T * ax, py + T * ay, T * r).fill({
          color: 0x4a3a26,
          alpha: 0.45,
        });
      }
      break;
    }
    // Починенный картой стол (§12.418) рисуется ровно как построенный.
    case "briefing_table":
    case "muster_table": {
      // Круглый стол с картой похода посередине.
      shadowUnder(T * 0.06, T * 0.06, T * 0.88, T * 0.88);
      g.circle(px + T / 2, py + T / 2, T * 0.44).fill(0x8a6a44);
      g.circle(px + T / 2, py + T / 2, T * 0.44).stroke({
        color: dark,
        width: 1,
      });
      // Карта развёрнута поверх столешницы: лист со сгибом посередине, река,
      // роща, пунктир маршрута от базы и крестик цели. Клетка всего 28 px,
      // поэтому каждая деталь — один-два штриха, а не рисунок.
      const mx = px + T * 0.2;
      const my = py + T * 0.24;
      const mw = T * 0.6;
      const mh = T * 0.52;
      g.rect(mx + 1, my + 1, mw, mh).fill({ color: 0x000000, alpha: 0.25 });
      g.rect(mx, my, mw, mh).fill(0xe2d6b0);
      g.rect(mx + mw / 2, my, mw / 2, mh).fill({
        color: 0x000000,
        alpha: 0.06,
      });
      g.moveTo(mx + mw / 2, my)
        .lineTo(mx + mw / 2, my + mh)
        .stroke({ color: 0xb8a97e, width: 0.6 });
      // Река наискосок.
      g.moveTo(mx + mw * 0.62, my)
        .quadraticCurveTo(mx + mw * 0.5, my + mh * 0.5, mx + mw * 0.9, my + mh)
        .stroke({ color: 0x5a86b0, width: 1.2 });
      // Роща — пара пятен.
      g.circle(mx + mw * 0.22, my + mh * 0.28, mw * 0.08).fill(0x6f8f4a);
      g.circle(mx + mw * 0.34, my + mh * 0.22, mw * 0.06).fill(0x6f8f4a);
      // База — квадратик, маршрут — пунктир до цели.
      g.rect(mx + mw * 0.1, my + mh * 0.7, mw * 0.12, mh * 0.14).fill(0x4a4438);
      const route = [
        [0.22, 0.74],
        [0.38, 0.62],
        [0.5, 0.66],
        [0.62, 0.48],
        [0.76, 0.36],
      ];
      for (let i = 0; i < route.length - 1; i++) {
        const [ax, ay] = route[i];
        const [bx, by] = route[i + 1];
        g.moveTo(mx + mw * ax, my + mh * ay)
          .lineTo(
            mx + mw * (ax + (bx - ax) * 0.6),
            my + mh * (ay + (by - ay) * 0.6),
          )
          .stroke({ color: 0xb04a3a, width: 1 });
      }
      const [cx, cy] = [mx + mw * 0.82, my + mh * 0.3];
      const k = mw * 0.07;
      g.moveTo(cx - k, cy - k)
        .lineTo(cx + k, cy + k)
        .moveTo(cx + k, cy - k)
        .lineTo(cx - k, cy + k)
        .stroke({ color: 0xb04a3a, width: 1.3 });
      break;
    }
    case "lectern": {
      // Стул учителя: сиденье со спинкой — отличается от табурета ученика.
      // Спинка стоит **со стороны, противоположной столу**: штамп вращается
      // (§12.160), и спинка, нарисованная всегда сверху, в вертикальной парте
      // смотрела бы на стол. Стол ищем среди четырёх соседей; нет его — сверху.
      const [dx, dy] = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ].find(([ox, oy]) => tileDefAt(x + ox, y + oy)?.id === "desk_table") ?? [
        0, 1,
      ];
      shadowUnder(T * 0.26, T * 0.26, T * 0.48, T * 0.48);
      g.roundRect(px + T * 0.3, py + T * 0.3, T * 0.4, T * 0.4, 4).fill(
        shade(tint, 0.2),
      );
      // Спинка — полоска у края сиденья, дальнего от стола.
      const back = shade(tint, 0.35);
      if (dx !== 0) {
        const bx = dx > 0 ? px + T * 0.2 : px + T * 0.7;
        g.roundRect(bx, py + T * 0.3, T * 0.1, T * 0.4, 2).fill(back);
      } else {
        const by = dy > 0 ? py + T * 0.2 : py + T * 0.7;
        g.roundRect(px + T * 0.3, by, T * 0.4, T * 0.1, 2).fill(back);
      }
      break;
    }
    case "lab": {
      // Верстак с колбами — стекло с цветной жидкостью.
      shadowUnder(T * 0.1, T * 0.42, T * 0.8, T * 0.4);
      g.roundRect(px + T * 0.1, py + T * 0.42, T * 0.8, T * 0.4, 2).fill(
        0x6a6f7c,
      );
      g.rect(px + T * 0.1, py + T * 0.42, T * 0.8, 2).fill(0x9aa0ae);
      const fl = [0x7fd6a0, 0xb08fde, 0x6ee0e8];
      for (let i = 0; i < 3; i++) {
        const fx = px + T * 0.22 + i * T * 0.24;
        g.rect(fx + 2, py + T * 0.18, T * 0.08, T * 0.12).fill(0xc8d0dc);
        g.circle(fx + 2 + T * 0.04, py + T * 0.36, T * 0.09).fill(fl[i]);
        g.circle(fx + 2 + T * 0.04, py + T * 0.36, T * 0.09).stroke({
          color: 0xdde4ee,
          width: 1,
          alpha: 0.7,
        });
      }
      break;
    }
    case "bench": {
      g.rect(px, py, T, T).fill(0x4a4458);
      g.rect(px + 2, py + T * 0.3, T - 4, T * 0.4).fill(0x6c6580);
      g.rect(px + 2, py + T * 0.3, T - 4, 2).fill(0x9a92b0);
      g.circle(px + T * 0.3, py + T * 0.5, 2.5).fill(0x6ee0e8);
      g.circle(px + T * 0.7, py + T * 0.5, 2.5).fill(0xb08fde);
      g.rect(px, py, T, T).stroke({ color: dark, width: 1 });
      break;
    }
    case "shop": {
      // Верстак с тисками и шестернёй на стене.
      shadowUnder(T * 0.08, T * 0.4, T * 0.84, T * 0.42);
      g.rect(px + T * 0.08, py + T * 0.4, T * 0.84, T * 0.42).fill(0x6b5230);
      g.rect(px + T * 0.08, py + T * 0.4, T * 0.84, 2.5).fill(0x9c7a48);
      g.rect(px + T * 0.62, py + T * 0.3, T * 0.22, T * 0.14).fill(0x8a8f9c);
      g.circle(px + T * 0.3, py + T * 0.22, T * 0.14).fill(0x8a8f9c);
      g.circle(px + T * 0.3, py + T * 0.22, T * 0.06).fill(0x3a3d46);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.rect(
          px + T * 0.3 + Math.cos(a) * T * 0.15 - 1.5,
          py + T * 0.22 + Math.sin(a) * T * 0.15 - 1.5,
          3,
          3,
        ).fill(0x8a8f9c);
      }
      break;
    }
    case "ward": {
      // Койка с белым бельём и красным крестом на изголовье.
      const m = T * 0.14;
      shadowUnder(m, m, T - 2 * m, T - 2 * m);
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).fill(0xdcdad2);
      g.roundRect(px + m + 2, py + m + 2, T - 2 * m - 4, T * 0.2, 2).fill(
        0xf4f2ea,
      );
      g.roundRect(px + m, py + T * 0.5, T - 2 * m, T * 0.36, 3).fill(0xb8c4cc);
      g.rect(px + T / 2 - 1.5, py + m - 3, 3, 8).fill(0xd64a5a);
      g.rect(px + T / 2 - 4, py + m - 0.5, 8, 3).fill(0xd64a5a);
      break;
    }
    case "post": {
      // Прилавок с навесом и весами.
      shadowUnder(T * 0.08, T * 0.5, T * 0.84, T * 0.34);
      g.rect(px + T * 0.08, py + T * 0.5, T * 0.84, T * 0.34).fill(0x7a5a34);
      g.rect(px + T * 0.08, py + T * 0.5, T * 0.84, 2.5).fill(0xa8824c);
      for (let i = 0; i < 4; i++) {
        g.rect(
          px + T * 0.1 + i * T * 0.21,
          py + T * 0.12,
          T * 0.1,
          T * 0.1,
        ).fill(i % 2 ? 0xd9b64a : 0xe6e1d2);
        g.rect(
          px + T * 0.2 + i * T * 0.21,
          py + T * 0.12,
          T * 0.1,
          T * 0.1,
        ).fill(i % 2 ? 0xe6e1d2 : 0xd9b64a);
      }
      g.rect(px + T * 0.08, py + T * 0.22, T * 0.84, 1.5).fill(0x3a2e1e);
      break;
    }
    case "relay": {
      // Пульт и мачта с антенной.
      shadowUnder(T * 0.15, T * 0.55, T * 0.7, T * 0.3);
      g.rect(px + T * 0.15, py + T * 0.55, T * 0.7, T * 0.3).fill(0x3a4048);
      g.circle(px + T * 0.3, py + T * 0.7, 2).fill(0x6cf0a0);
      g.circle(px + T * 0.45, py + T * 0.7, 2).fill(0xff9a3c);
      g.rect(px + T / 2 - 1, py + T * 0.12, 2, T * 0.45).fill(0x9aa0ae);
      g.moveTo(px + T * 0.3, py + T * 0.12)
        .lineTo(px + T / 2, py + T * 0.26)
        .lineTo(px + T * 0.7, py + T * 0.12)
        .stroke({ color: 0x9aa0ae, width: 1.5 });
      break;
    }
    default:
      break;
  }
}

function drawMap(map) {
  mapCells = map.cells;
  // ⚠️ `removeChildren` узлы **не разрушает**, а `Graphics` держит геометрию в
  // кэше рендерера до `destroy()` (см. `scrapGfx`). Здесь узлы приходится
  // пересобирать — их число и форма зависят от самой карты, — поэтому снятые
  // разрушаем явно. Зовётся `drawMap` только на росте `map_version`
  // (инвариант 3), но за партию это сотни вызовов: каждый достроенный тайл.
  for (const n of tileLayer.removeChildren()) n.destroy();
  const W = meta.width;
  const H = meta.height;
  const at = (x, y) =>
    x < 0 || y < 0 || x >= W || y >= H ? -1 : mapCells[y * W + x];
  // Вид 3/4 (прототип, `oblique.js`): свой пол, стены в разрезе и мебель
  // коробками; глифы ролей и свет — общие с плоским видом.
  if (view34) {
    const [ground, faces, props, caps] = [0, 0, 0, 0].map(() => new Graphics());
    drawOblique({
      lowered: wallsDown,
      ground,
      faces,
      props,
      caps,
      at,
      W,
      H,
      T: TILE,
      palette: meta.palette ?? [],
      tints: paletteColors,
      tileDefAt,
      noise: cellNoise,
      shade,
      mix: mixColor,
      rock: COLORS.rock,
      rockSpeck: COLORS.rockSpeck,
    });
    tileLayer.addChild(ground, faces, props, caps);
    lighting.setSconces(sconceCells(at, W, H, cellNoise));
    gridGfx.clear();
    if (wallsDown) drawGrid(gridGfx, W, H, TILE);
    glassGfx.clear();
    drawGlass(glassGfx, {
      at,
      W,
      H,
      T: TILE,
      palette: meta.palette ?? [],
    });
    drawRoleGlyphs();
    return;
  }
  glassGfx.clear();
  gridGfx.clear();
  lighting.setSconces([]);
  const g = new Graphics();
  const T = TILE;
  // 1. Скала: сплошной тёмный камень с крапом. Сетки на пустоте нет — там
  // строить пока нечего, и клетки читались как «незаполненная таблица».
  g.rect(0, 0, W * T, H * T).fill(COLORS.rock);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) >= 0) continue;
      const n = cellNoise(x, y);
      // Камень: крупные размытые пятна чуть светлее и чуть темнее фона —
      // низкий контраст, иначе крап читается звёздным небом.
      const cnt = 1 + Math.floor(n * 2);
      for (let i = 0; i < cnt; i++) {
        const nx = cellNoise(x, y, 10 + i);
        const ny = cellNoise(x, y, 20 + i);
        const rr = 4 + cellNoise(x, y, 30 + i) * 9;
        const light = cellNoise(x, y, 35 + i) > 0.5;
        g.circle(x * T + nx * T, y * T + ny * T, rr).fill({
          color: light ? COLORS.rockSpeck : 0x121317,
          alpha: 0.32,
        });
      }
      // Трещина — тонкая ломаная у каждой третьей клетки.
      if (n > 0.66) {
        const sx = x * T + cellNoise(x, y, 40) * T;
        const sy = y * T + cellNoise(x, y, 41) * T;
        g.moveTo(sx, sy)
          .lineTo(
            sx + (cellNoise(x, y, 42) - 0.5) * T,
            sy + cellNoise(x, y, 43) * T * 0.8,
          )
          .lineTo(sx + (cellNoise(x, y, 44) - 0.5) * T * 1.4, sy + T * 0.9)
          .stroke({ color: 0x0f1014, width: 1, alpha: 0.7 });
      }
    }
  }

  // 2. Пол: бетон, тонированный цветом комнаты, плитами со швом. Цвет из
  // рулсета не выброшен — он подмешан, так что «какая это комната» по-прежнему
  // читается оттенком, а материал у всех один.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = at(x, y);
      if (v < 0) continue;
      const tint = paletteColors[v] ?? COLORS.floor;
      const n = cellNoise(x, y, 1);
      const base = shade(mixColor(COLORS.floor, tint, 0.38), (n - 0.5) * 0.12);
      g.rect(x * T, y * T, T, T).fill(base);
      // Шов: тонкая тёмная линия справа и снизу, блик слева и сверху.
      g.rect(x * T, y * T, T, 1).fill({ color: 0xffffff, alpha: 0.05 });
      g.rect(x * T, y * T, 1, T).fill({ color: 0xffffff, alpha: 0.04 });
      g.rect(x * T, y * T + T - 1, T, 1).fill({
        color: COLORS.seam,
        alpha: 0.9,
      });
      g.rect(x * T + T - 1, y * T, 1, T).fill({
        color: COLORS.seam,
        alpha: 0.9,
      });
      // Потёртость — пятно у каждой четвёртой плиты.
      if (n > 0.75) {
        g.ellipse(
          x * T + T * (0.3 + cellNoise(x, y, 2) * 0.4),
          y * T + T * (0.3 + cellNoise(x, y, 3) * 0.4),
          T * 0.22,
          T * 0.14,
        ).fill({ color: 0x000000, alpha: 0.12 });
      }
    }
  }

  // 3. Стены: полоса по **наружному** краю клетки пола — в соседней скале.
  // Изнутри стена съедала по четверти клетки с каждой стороны, и коридор в одну
  // клетку показывал пола вполовину; мебель, кучи и коты у стены на неё
  // заезжали. Скала непроходима, на ней не стоит ничего — стене там и место.
  // Две стены в перемычке скалы в одну клетку берут 0.48 клетки и не сходятся;
  // толще 0.5 их делать нельзя. За краем карты полоса ложится на фон рендерера,
  // он того же цвета, что скала.
  const wt = T * 0.24;
  // Полосы стен — в свой узел, который ляжет **поверх** мебели: стена теперь
  // снаружи клетки, и всё, что из клетки вылезло (кромка гаража, спинка
  // стула), она обрезает сама, а не ждёт, пока кто-то проверит каждый рисунок.
  // Тени и перегородки остаются на полу, под мебелью.
  const w = new Graphics();
  const wallAt = (x, y) => at(x, y) < 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) < 0) continue;
      const px = x * T;
      const py = y * T;
      const up = wallAt(x, y - 1);
      const down = wallAt(x, y + 1);
      const left = wallAt(x - 1, y);
      const right = wallAt(x + 1, y);
      // Тень от стены — на пол, от самого его края.
      if (up) {
        g.rect(px, py, T, wt * 0.8).fill({ color: COLORS.shadow, alpha: 0.28 });
      }
      if (left) {
        g.rect(px, py, wt * 0.6, T).fill({ color: COLORS.shadow, alpha: 0.2 });
      }
      if (up) {
        w.rect(px, py - wt, T, wt).fill(COLORS.wall);
        w.rect(px, py - wt, T, 2).fill(COLORS.wallLight);
      }
      if (down) {
        w.rect(px, py + T, T, wt).fill(shade(COLORS.wall, -0.15));
        w.rect(px, py + T, T, 2).fill(COLORS.wallLight);
      }
      if (left) {
        w.rect(px - wt, py, wt, T).fill(shade(COLORS.wall, -0.05));
        w.rect(px - wt, py, 2, T).fill(COLORS.wallLight);
      }
      if (right) {
        w.rect(px + T, py, wt, T).fill(shade(COLORS.wall, -0.1));
        w.rect(px + T + wt - 2, py, 2, T).fill(shade(COLORS.wallLight, -0.2));
      }
      // Внешние углы: полосы снаружи не перекрываются, как перекрывались
      // внутри, и в диагональной клетке скалы остался бы вырез. Внутренние
      // углы закрывают полосы двух соседних клеток пола сами.
      // Светлые кромки полос продолжаются через угол — без них квадрат
      // читался провалом между двумя гранями.
      if (up && left) {
        w.rect(px - wt, py - wt, wt, wt).fill(COLORS.wall);
        w.rect(px - wt, py - wt, wt, 2).fill(COLORS.wallLight);
        w.rect(px - wt, py - wt, 2, wt).fill(COLORS.wallLight);
      }
      if (up && right) {
        w.rect(px + T, py - wt, wt, wt).fill(COLORS.wall);
        w.rect(px + T, py - wt, wt, 2).fill(COLORS.wallLight);
        w.rect(px + T + wt - 2, py - wt, 2, wt).fill(
          shade(COLORS.wallLight, -0.2),
        );
      }
      if (down && left) {
        w.rect(px - wt, py + T, wt, wt).fill(shade(COLORS.wall, -0.05));
        w.rect(px - wt, py + T, 2, wt).fill(COLORS.wallLight);
      }
      if (down && right) {
        w.rect(px + T, py + T, wt, wt).fill(shade(COLORS.wall, -0.1));
        w.rect(px + T + wt - 2, py + T, 2, wt).fill(
          shade(COLORS.wallLight, -0.2),
        );
      }
      // Внутренние перегородки между комнатами разного типа — тонкая линия:
      // это не стена, а граница зоны, через неё ходят.
      const v = at(x, y);
      if (at(x + 1, y) >= 0 && at(x + 1, y) !== v) {
        g.rect(px + T - 1.5, py, 1.5, T).fill({ color: 0x000000, alpha: 0.45 });
      }
      if (at(x, y + 1) >= 0 && at(x, y + 1) !== v) {
        g.rect(px, py + T - 1.5, T, 1.5).fill({ color: 0x000000, alpha: 0.45 });
      }
    }
  }
  // Внутренние углы: там сходятся полосы двух соседних клеток пола, и их
  // светлые кромки шли сквозь квадрат перекрытия крестом. Закрываем его
  // ровной заливкой вторым проходом — первый ещё мог бы нарисовать поверх.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) >= 0) continue;
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        if (at(x + dx, y) < 0 || at(x, y + dy) < 0) continue;
        const cx = dx < 0 ? x * T : x * T + T - wt;
        const cy = dy < 0 ? y * T : y * T + T - wt;
        w.rect(cx, cy, wt, wt).fill(shade(COLORS.wall, -0.08));
      }
    }
  }
  tileLayer.addChild(g);

  // 4. Мебель — отдельным узлом поверх пола и стен, по клетке.
  const f = new Graphics();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = at(x, y);
      if (v < 0) continue;
      const def = (meta.palette ?? [])[v];
      if (!def) continue;
      drawFurniture(
        f,
        def.id,
        x,
        y,
        paletteColors[v] ?? COLORS.floor,
        cellNoise(x, y, 7),
      );
    }
  }
  tileLayer.addChild(f);
  tileLayer.addChild(w);
  drawRoleGlyphs();
}

// Стены вида 3/4 опускаются, пока в руке инструмент стройки: высокое лицо
// северной стены стоит в клетке скалы, и пол рядом со стеной размечали бы
// через клетку. Карта перерисовывается только на смене состояния.
let wallsDown = false;
function syncWallsDown() {
  const down = mode === "build";
  if (down === wallsDown) return;
  wallsDown = down;
  if (view34 && mapCells) redrawView();
}

function redrawView() {
  lighting.setWallRise(view34 ? wallRise(wallsDown) : 0);
  if (mapCells) drawMap({ cells: mapCells });
}

function toggleView() {
  view34 = !view34;
  try {
    localStorage.setItem(VIEW_KEY, view34 ? "34" : "flat");
  } catch {
    // Хранилища нет — выбор живёт до перезагрузки.
  }
  redrawView();
}

function drawRoleGlyphs() {
  // Вторым проходом — что клетка делает (§12.109). Заливка отвечает «какая это
  // комната», глиф — «зачем она». До него роль тайла жила только в цвете, то
  // есть в том, что игрок обязан выучить: склад от лаборатории отличался
  // оттенком синего.
  //
  // Проход второй, а не в том же цикле, намеренно: заливка и сетка — одна
  // `Graphics` на всю карту, а глифы делят контексты по типам, и мешать их в
  // одном узле нельзя. Дорого это не выходит — `drawMap` зовётся только когда
  // выросла `map_version`, а не каждый кадр (инвариант 3).
  for (const r of tileRegions()) {
    const ctx = tileGlyphContext(r.tile);
    if (!ctx) continue;
    if (view34 && COVERS_CELL.has(meta.palette?.[r.tile]?.id)) continue;

    // Размер — по **узкой** стороне области, а не по площади: глиф не должен
    // вылезать за комнату, а из коридора в одну клетку шириной вылезет любой,
    // кто мерит себя длиной. Потолок нужен затем же, зачем и пол: зал в
    // пол-экрана получил бы значок с полэкрана.
    const span = Math.min(r.maxX - r.minX + 1, r.maxY - r.minY + 1);

    // Ставим в клетку, ближайшую к центру тяжести области, а не в центр
    // описанного прямоугольника: у комнаты буквой «Г» тот лежит снаружи, и
    // глиф уехал бы на соседнюю комнату. Ничью разбирает номер клетки, а не
    // порядок обхода: у симметричной комнаты равноудалённых центров бывает
    // два-четыре, и обход — это история заливки, а не свойство карты.
    let sx = 0;
    let sy = 0;
    for (const at of r.cells) {
      const x = at % meta.width;
      sx += x;
      sy += (at - x) / meta.width;
    }
    const cx = sx / r.cells.length;
    const cy = sy / r.cells.length;
    let best = r.cells[0];
    let bestD = Infinity;
    for (const at of r.cells) {
      const x = at % meta.width;
      const y = (at - x) / meta.width;
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d < bestD || (d === bestD && at < best)) {
        bestD = d;
        best = at;
      }
    }

    const bx = best % meta.width;
    const by = (best - bx) / meta.width;

    // Узкая сторона **описанного прямоугольника** мерит комнату только пока та
    // прямоугольная. У области буквой «Г» (два ряда стеллажей, сходящихся
    // углом) обе стороны рамки по два и больше, а под самим знаком — коридор в
    // одну клетку, и глиф вылезал на соседнюю комнату. Поэтому размер режется
    // ещё и **местом вокруг якоря**: наибольший квадрат из клеток области с
    // центром в выбранной клетке.
    const own = new Set(r.cells);
    let k = 0;
    while (k < 3) {
      const n = k + 1;
      let fits = true;
      for (let y = by - n; y <= by + n && fits; y++) {
        for (let x = bx - n; x <= bx + n; x++) {
          // Границу карты проверяем явно: `y * width + x` при `x = -1` — это
          // последняя клетка прошлой строки, и она может оказаться своей.
          if (x < 0 || x >= meta.width || !own.has(y * meta.width + x)) {
            fits = false;
            break;
          }
        }
      }
      if (!fits) break;
      k = n;
    }
    const size =
      TILE * Math.min(2.4, Math.max(0.8, Math.min(span, k * 2 + 1) * 0.8));

    // Стоит глиф в **центре тяжести**, а не в середине выбранной клетки: у
    // области чётной ширины (стеллаж в два ряда) центр лежит на границе клеток,
    // и привязка к клетке уводит значок на полтайла вбок — он читается как
    // съехавший. Клетка нужна только затем, чтобы не улететь наружу у комнаты
    // буквой «Г», поэтому центр тяжести берётся, лишь когда он **внутри**
    // области; иначе остаётся прежняя привязка.
    const inside = r.cells.includes(
      Math.round(cy) * meta.width + Math.round(cx),
    );
    const px = inside ? cx : bx;
    const py = inside ? cy : by;
    const node = new Graphics(ctx);
    node.scale.set(size / 24);
    node.x = px * TILE + (TILE - size) / 2;
    node.y = py * TILE + (TILE - size) / 2;
    // Приглушённо: глиф — подпись комнате, а не её содержимое. Кучи лома,
    // чертежи, сделки и коты рисуются поверх и обязаны читаться первыми.
    node.alpha = 0.14;
    tileLayer.addChild(node);
  }
  lighting.rebuild(meta, mapCells, tileRegions());
}

// Кучи лома на полу. Точное количество — в шапке; здесь только «сколько
// примерно», чтобы куча читалась одним взглядом и не спорила с тайлом под ней.
// Цвет предмета по индексу палитры; палитры может не быть (схема без items).
function itemColor(item) {
  return itemColors[item] ?? COLORS.scrap;
}

// Кучи предметов на полу и на полках. Куча — **стопка глифов того, что лежит**
// (§12.109: один словарь на шапку, лапы кота и карту): одна ткань, две, три —
// по объёму, чуть вразнобой, с тенью под ними. Абстрактный холмик говорил
// «что-то лежит», а глиф говорит «ткань», и это тот же значок, что в шапке.
// Точное число — в шапке и в панели клетки.
//
// ⚠️ Узлы глифов живут по (клетка, предмет) и переживают кадр (`stackNodes`,
// дословно `dealLabels`): `new Graphics(ctx)` каждым кадром — седьмое лицо
// граблей §12.84. Меняется в стопке только число видимых глифов и метка.
// Тень и метка «на склад» по-прежнему рисуются в `scrapGfx` — они дёшевы.
const stackNodes = new Map();
const STACK_MAX = 3;
// Раскладка стопки: смещения и поворот каждого глифа, от нижнего к верхнему.
// Повороты почти нулевые: у вытянутого глифа (колба) наклон в 12° читается как
// другой размер, а не как «навалено». Стопка — сдвиг, а не разброс.
const STACK_LAYOUT = [
  [-0.09, 0.08, -0.05],
  [0.09, 0.0, 0.04],
  [0.0, -0.09, -0.02],
];

function drawScrap(list) {
  const g = scrapGfx;
  g.clear();
  const live = new Set();
  // Несколько типов на одной клетке (инвариант 12) — стопки расходятся по
  // горизонтали, а не ложатся друг на друга.
  const perCell = new Map();
  for (const s of list ?? []) {
    const k = `${s.x},${s.y}`;
    perCell.set(k, (perCell.get(k) ?? 0) + 1);
  }
  const slotOf = new Map();
  for (const s of list ?? []) {
    const x = s.x * TILE;
    // В виде 3/4 куча лежит на поверхности мебели (столешница стеллажа,
    // паллета) и поднята вместе с ней — иначе на сдвинутой вверх столешнице
    // нельзя сказать, чья это куча: стеллажа или паллеты позади.
    const rise = view34 ? surfaceRise(tileDefAt(s.x, s.y)?.id) * TILE : 0;
    const y = s.y * TILE - rise;
    const n = s.count >= 15 ? 3 : s.count >= 5 ? 2 : 1;
    const ck = `${s.x},${s.y}`;
    const m = perCell.get(ck);
    const slot = slotOf.get(ck) ?? 0;
    slotOf.set(ck, slot + 1);
    // Несколько типов на клетке: глиф **того же размера**, что и в одиночку, —
    // ужатие делало колбу на смешанной полке вдвое меньше колбы на чистой, и
    // это читалось как разный объём. Типы ложатся со сдвигом внахлёст, сеткой
    // 2×2, не вылезая из клетки; больше четырёх — по кругу в те же места.
    const GRID = [
      [-0.14, -0.12],
      [0.14, -0.12],
      [-0.14, 0.12],
      [0.14, 0.12],
    ];
    const cell =
      m === 1 ? [0, 0] : m === 2 ? [slot ? 0.14 : -0.14, 0] : GRID[slot % 4];
    const shift = cell[0] * TILE;
    const lift = cell[1] * TILE;
    const shrink = 1;
    const key = `${s.x},${s.y},${s.item}`;
    live.add(key);
    const ctx = itemGlyphContext(s.item);
    if (ctx) {
      let node = stackNodes.get(key);
      if (!node) {
        node = new Container();
        const size = TILE * 0.4;
        for (let i = 0; i < STACK_MAX; i++) {
          const [dx, dy, rot] = STACK_LAYOUT[i];
          // Тёмная подложка чуть шире глифа — иначе золотой лом на золотой
          // паллете сливается, как груз со шкурой кота (`loadDisc`).
          const back = new Graphics(ctx);
          back.tint = 0x0b0d12;
          back.scale.set((size / 24) * 1.22);
          back.pivot.set(12, 12);
          back.rotation = rot;
          back.x = TILE * (0.5 + dx);
          back.y = TILE * (0.58 + dy);
          back.alpha = 0.85;
          const gl = new Graphics(ctx);
          gl.scale.set(size / 24);
          gl.pivot.set(12, 12);
          gl.rotation = rot;
          gl.x = back.x;
          gl.y = back.y;
          const pair = new Container();
          pair.addChild(back);
          pair.addChild(gl);
          node.addChild(pair);
        }
        stackNodes.set(key, node);
        scrapLayer.addChild(node);
      }
      // Масштаб — вокруг центра клетки, поэтому опора узла в её середине.
      node.pivot.set(TILE / 2, TILE / 2);
      node.x = x + TILE / 2 + shift;
      node.y = y + TILE / 2 + lift;
      node.scale.set(shrink);
      for (let i = 0; i < STACK_MAX; i++) node.children[i].visible = i < n;
    } else {
      // Предмету рулсет глифа не дал — остаётся холмик своего цвета.
      const col = itemColor(s.item);
      const rw = TILE * 0.3;
      const rh = TILE * 0.18;
      g.ellipse(x + TILE / 2, y + TILE * 0.6, rw, rh).fill(shade(col, -0.2));
      g.ellipse(x + TILE / 2 - 2, y + TILE * 0.55, rw * 0.6, rh * 0.5).fill(
        shade(col, 0.15),
      );
    }
    g.ellipse(
      x + TILE / 2 + shift,
      y + TILE * 0.5 + lift + TILE * 0.32 * shrink,
      TILE * 0.3 * (0.6 + n * 0.15) * shrink,
      TILE * 0.07 * shrink,
    ).fill({ color: COLORS.shadow, alpha: 0.35 });
    // Помечена «на склад» — за ней придёт свободный кот. При автоуборке помечено
    // всё, что лежит вне склада, так что метка заодно показывает, что режим включён.
    // Метки «на склад» точкой над кучей больше нет (§12.387): при автоуборке
    // помечено всё, что лежит вне склада, и на старте партии, где склада нет
    // вовсе, точка горела над каждой кучей разобранного завала — шум, который
    // ничего не просит. Помечена ли куча, говорит панель клетки.
  }
  for (const [key, node] of stackNodes) {
    if (live.has(key)) continue;
    // `destroy()` без аргументов: общий контекст глифа остаётся в кэше.
    node.destroy();
    stackNodes.delete(key);
  }
}

// Сделка в ячейке торгового поста (§12.68). Словарь **один на обе стороны**:
// контур — «ячейка занята сделкой», заливка — «сколько уже здесь», цифра —
// «сколько тиков». Иначе покупка и продажа требовали бы двух значков, а игрок
// читал бы карту, только открыв панель.
//
// Покупка контейнер не наполняет: её заливка пустая до самого прибытия, а потом
// товар ложится обычной кучей и рисует его уже `drawScrap`. Продажа, наоборот,
// наполняется на глазах и уезжает целиком.
function drawDeals(list) {
  // Цифры сроков (`dealLabels`) — дети того же слоя, и снимать их нечем: они
  // живут по клетке и убираются своим `destroy()` ниже. Чистится только контур.
  const g = dealGfx;
  g.clear();
  if (list && list.length) {
    for (const d of list) {
      const x = d.x * TILE;
      const y = d.y * TILE;
      const pad = TILE * 0.18;
      const side = TILE - pad * 2;
      const filled = d.buying ? 0 : d.count > 0 ? d.delivered / d.count : 0;
      if (filled > 0) {
        const h = side * Math.min(1, filled);
        g.rect(x + pad, y + pad + (side - h), side, h).fill({
          color: itemColor(d.item),
          alpha: 0.55,
        });
      }
      g.rect(x + pad, y + pad, side, side).stroke({
        width: 1.5,
        color: COLORS.select,
        alpha: 0.9,
      });
    }
  }
  // Цифра — только когда срок реально идёт. У неполной продажи его нет вовсе
  // (§12.68), и ноль на карте читался бы как «вот-вот уедет».
  //
  // ⚠️ Узел цифры живёт по клетке и переживает кадр (`dealLabels`), как узел
  // работы (`workNodes`). Пересоздавать `Text` каждым кадром нельзя: он
  // печётся в текстуру, то есть кадр стоит одной растеризации на сделку, а
  // снятый `removeChildren` текстуру не освобождает — при десятке отгрузок
  // это видно тормозами. Шестое лицо граблей §12.84. Меняется в цифре только
  // само число (и разрешение — на смене `world.scale`), их и пишем.
  const live = new Set();
  for (const d of list ?? []) {
    if (d.left <= 0) continue;
    const key = `${d.x},${d.y}`;
    live.add(key);
    const text = String(d.left);
    let n = dealLabels.get(key);
    const res = app.renderer.resolution * worldScale;
    if (n && n.res !== res) {
      n.destroy();
      dealLabels.delete(key);
      n = null;
    }
    if (!n) {
      n = new Text({
        text,
        style: { fontFamily: "monospace", fontSize: 10, fill: COLORS.select },
        // Текст — единственное, что внутри `world` не векторное: он печётся в
        // текстуру один раз, и растянутый `world.scale` мылит его. Печём сразу
        // в том разрешении, в каком он окажется на экране.
        resolution: res,
      });
      n.res = res;
      n.anchor.set(0.5);
      dealLabels.set(key, n);
    } else if (n.text !== text) {
      n.text = text;
    }
    n.x = d.x * TILE + TILE / 2;
    n.y = d.y * TILE + TILE / 2;
    dealLayer.addChild(n);
  }
  for (const [key, n] of dealLabels) {
    if (live.has(key)) continue;
    n.destroy();
    dealLabels.delete(key);
  }
}

// Цифры сроков сделок, по клетке. См. `drawDeals`.
const dealLabels = new Map();

// Что делается в ячейке станка и лаборатории — и докуда дошло (§12.30,
// §12.132).
//
// До этого карта о работе молчала: над мастером висел молоток, а что именно он
// делает, отвечала панель клетки — то есть по клику. Отвечать обязана сама
// клетка, и вот почему адресат — она, а не кот: заказ живёт в ячейке
// (`Craft::cell`, §12.96), мастера у него сменяются, а оплаченная штука
// остаётся на станке. Полоска под котом уехала бы вместе с ним туда, где не
// делают ничего, и пропала бы со станка, где работа стоит.
//
// Словарь тот же, что у сделки (`drawDeals`): глиф — «что», полоска — «сколько
// сделано». Вращается глиф потому, что заказ — это **идущая** работа: ждущий
// материала стоит (`supplied`), и разница видна без цифр и без клика.
//
// Разбор назван **входом**, а не выходом (§12.114): решение игрока звучит
// «разобрать комбинезон». Тема-вскрытие названа образцом — тем же предметом,
// который к ней везли ногами (§12.133); у темы без образца показывать нечего,
// и остаётся одна полоска.
const workNodes = new Map();
function workCells(snap) {
  // Крутится глиф, только когда над заказом **стоят и работают** (§12.30):
  // ячейка занята с первой штуки и до последней, а мастера у неё сменяются —
  // спит, ест, ушёл в поле, ждёт материала. Вращение без кота обещало бы, что
  // работа идёт, ровно там, где она стоит, то есть отвечало бы неправдой на
  // единственный вопрос, ради которого движение и заведено.
  //
  // «На месте» спрашивается у **ядра** (`x`/`y` плюс `moving`), а не у
  // нарисованной клетки: кот числится в той, из которой вышел, пока не дойдёт
  // (§12.140), а работа начинается по приходу.
  const busy = new Set();
  for (const e of snap.entities ?? []) {
    if (e.moving) continue;
    if (e.job === "craft" || e.job === "research") busy.add(`${e.x},${e.y}`);
  }
  const out = [];
  for (const c of snap.crafting ?? []) {
    out.push({
      x: c.x,
      y: c.y,
      item: craftItem(c.def),
      tile: -1,
      live: busy.has(`${c.x},${c.y}`),
      p: c.progress,
      t: c.total,
      salvage: !!(meta.recipes ?? [])[c.def]?.salvage,
    });
  }
  for (const r of snap.research ?? []) {
    const spec = itemsIn((meta?.research ?? [])[r.def]?.specimen);
    const item = (meta?.items ?? []).findIndex((it) => spec.includes(it.id));
    // Тема без образца показывать нечего — крутится сама колба, глиф клетки, в
    // которой идёт работа. Вещи у такой темы и правда нет: изучают знание, а не
    // предмет, — и колба говорит ровно это. Берётся она с тайла под ногами, а не
    // по имени «лаборатория»: искать тайл по `id` значило бы завести в виде
    // второй экземпляр знания о том, где живёт наука.
    out.push({
      x: r.x,
      y: r.y,
      item,
      tile: item < 0 ? (mapCells?.[r.y * meta.width + r.x] ?? -1) : -1,
      live: busy.has(`${r.x},${r.y}`),
      p: r.progress,
      t: r.total,
    });
  }
  return out;
}

// Предмет, которым называется заказ. То же правило, что у `craftLabel`: разбор
// адресуется входом, остальное — выходом; второго правила заводить нельзя,
// иначе подпись в окне и значок на карте однажды покажут разное.
function craftItem(def) {
  const r = (meta?.recipes ?? [])[def];
  if (!r) return -1;
  const side = r.salvage ? itemsIn(r.cost) : itemsIn(r.gives);
  return (meta?.items ?? []).findIndex((it) => side.includes(it.id));
}

function drawWork(snap) {
  if (!meta) return;
  const live = new Set();
  for (const w of workCells(snap)) {
    const key = `${w.x},${w.y}`;
    live.add(key);
    let n = workNodes.get(key);
    if (!n) {
      n = new Container();
      // Полоска по низу клетки: тёмная дорожка и заливка поверх. Дорожка —
      // чтобы «почти ничего не сделано» отличалось от «работы тут нет вовсе».
      const track = new Graphics()
        .rect(0, 0, TILE * 0.7, 3)
        .fill({ color: 0x000000, alpha: 0.45 });
      track.x = TILE * 0.15;
      track.y = TILE * 0.84;
      const bar = new Graphics()
        .rect(0, 0, TILE * 0.7, 3)
        .fill({ color: COLORS.craft });
      bar.x = TILE * 0.15;
      bar.y = TILE * 0.84;
      bar.scale.x = 0;
      n.addChild(track);
      n.addChild(bar);
      n.bar = bar;
      n.glyph = null;
      n.src = "";
      n.frac = -1;
      workLayer.addChild(n);
      workNodes.set(key, n);
    }
    n.x = w.x * TILE;
    n.y = w.y * TILE;
    // Глиф пересобирается только на смене предмета, а не каждым кадром: узел
    // строится командами рисования, и безусловная пересборка — те же грабли,
    // что у покадровых `sync*` (§12.84).
    const src = w.item >= 0 ? `item:${w.item}` : `tile:${w.tile}`;
    if (n.src !== src) {
      if (n.glyph) n.glyph.destroy();
      n.glyph = null;
      const ctx =
        w.item >= 0
          ? itemGlyphContext(w.item)
          : w.tile >= 0
            ? tileGlyphContext(w.tile)
            : null;
      if (ctx) {
        // Общий контекст принимается **только конструктором**: присваивание
        // `.context` живому узлу молча не рисует ничего.
        const g = new Graphics(ctx);
        g.pivot.set(12, 12); // вращаемся вокруг середины глифа, а не угла
        g.scale.set((TILE * 0.52) / 24);
        // Верхний левый угол клетки: кот стоит в середине, и значок в углу он
        // собой не закрывает.
        g.x = TILE * 0.3;
        g.y = TILE * 0.3;
        n.addChild(g);
        n.glyph = g;
      }
      n.src = src;
    }
    n.live = w.live;
    n.salvage = !!w.salvage;
    const frac = w.t > 0 ? Math.max(0, Math.min(1, w.p / w.t)) : 0;
    if (n.frac !== frac) {
      // Разбор идёт от целого к нулю — полоска пятится, а не растёт.
      n.bar.scale.x = n.salvage ? 1 - frac : frac;
      n.frac = frac;
    }
  }
  for (const [key, n] of workNodes) {
    if (live.has(key)) continue;
    n.destroy({ children: true });
    workNodes.delete(key);
  }
}

function drawBlueprints(list) {
  const g = bpGfx;
  g.clear();
  if (!list || !list.length) return;
  for (const b of list) {
    const x = b.x * TILE;
    const y = b.y * TILE;
    const isDemolish = b.tile < 0;
    const color = isDemolish
      ? COLORS.erase
      : (paletteColors[b.tile] ?? 0x888888);
    const supplied = b.delivered >= b.need;

    if (isDemolish) {
      // Снос: перечёркиваем существующий тайл, не пряча его под заливкой —
      // игрок должен видеть, что именно уйдёт.
      g.moveTo(x + 6, y + 6)
        .lineTo(x + TILE - 6, y + TILE - 6)
        .moveTo(x + TILE - 6, y + 6)
        .lineTo(x + 6, y + TILE - 6)
        .stroke({ color, width: 2, alpha: 0.9 });
      g.rect(x + 1, y + 1, TILE - 2, TILE - 2).stroke({
        color,
        width: 1,
        alpha: 0.6,
      });
    } else {
      // Постройка: призрачная заливка будущего тайла + рамка. Пока лом не
      // завезли, площадка бледная — работа туда ещё не назначена.
      g.rect(x + 1, y + 1, TILE - 2, TILE - 2)
        .fill({ color, alpha: supplied ? 0.28 : 0.1 })
        .stroke({ color, width: 1, alpha: supplied ? 0.85 : 0.35 });
    }

    if (!supplied) {
      // Полоса подвоза материала — на месте полосы работы: пока она не полна,
      // работа и не начнётся.
      const m = b.need > 0 ? b.delivered / b.need : 1;
      g.rect(x + 3, y + TILE - 6, TILE - 6, 3).fill({
        color: COLORS.scrap,
        alpha: 0.2,
      });
      if (m > 0) {
        g.rect(x + 3, y + TILE - 6, (TILE - 6) * m, 3).fill({
          color: COLORS.scrap,
          alpha: 0.95,
        });
      }
      continue;
    }
    // прогресс-бар работы
    const p = b.total > 0 ? Math.min(1, b.progress / b.total) : 0;
    if (p > 0 && !isDemolish) {
      // Клетка проявляется снизу вверх: будущий тайл набирает плотность по
      // мере работы, а не возникает целиком на последнем тике.
      const h = (TILE - 2) * p;
      g.rect(x + 1, y + TILE - 1 - h, TILE - 2, h).fill({
        color,
        alpha: 0.45,
      });
    } else if (p > 0) {
      // Снос: клетка темнеет и трескается. Трещины — из шума клетки, то есть
      // одни и те же от кадра к кадру: дрожащая трещина читалась бы молнией.
      g.rect(x + 1, y + 1, TILE - 2, TILE - 2).fill({
        color: 0x000000,
        alpha: 0.35 * p,
      });
      const cracks = Math.ceil(p * 3);
      for (let i = 0; i < cracks; i++) {
        let cx = x + TILE * (0.25 + 0.5 * cellNoise(b.x, b.y, i * 3 + 1));
        let cy = y + TILE * (0.25 + 0.5 * cellNoise(b.x, b.y, i * 3 + 2));
        g.moveTo(cx, cy);
        for (let j = 0; j < 3; j++) {
          cx += (cellNoise(b.x, b.y, i * 7 + j + 10) - 0.5) * TILE * 0.45;
          cy += (cellNoise(b.x, b.y, i * 7 + j + 20) - 0.5) * TILE * 0.45;
          g.lineTo(
            Math.max(x + 2, Math.min(x + TILE - 2, cx)),
            Math.max(y + 2, Math.min(y + TILE - 2, cy)),
          );
        }
        g.stroke({ color: 0x0a0a0c, width: 1.2, alpha: 0.85 });
      }
    }
    if (p > 0) {
      g.rect(x + 3, y + TILE - 6, (TILE - 6) * p, 3).fill({
        color: COLORS.select,
        alpha: 0.95,
      });
    }
  }
}

// --- календарь (§12.46) ----------------------------------------------------
//
// Сутки — подача, а не механика: ядро о них не знает, тик остаётся
// единственными часами мира (§12.28). Число тиков в сутках приезжает в `meta`
// один раз, как палитры, и разворачивается здесь.

/// Номер суток, считая с первых. Ноль в `meta.day` = календаря нет.
function dayOf(tick) {
  const len = meta?.day ?? 0;
  return len > 0 ? Math.floor(tick / len) + 1 : 0;
}

/// Время внутри суток. Сутки растягиваются на 24 часа независимо от того,
/// сколько в них тиков, — иначе подпись пришлось бы менять вместе с балансом.
function clockOf(tick) {
  const len = meta?.day ?? 0;
  if (len <= 0) return "";
  const part = (tick % len) / len;
  const mins = Math.floor(part * 24 * 60);
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

/// Число со склонённым словом: «2 дня», «5 дней», «21 день». Без этого любая
/// строка с числом читается машинным логом, а арифметика склонения у русского
/// одна на все слова — и второй её экземпляр однажды разойдётся с первым.
/// Спрашивают о ней трое: записка (`days`), состав отряда (`pawsWord`) и размер
/// пачки заказов (§12.164).
function plural(n, one, few, many) {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return `${n} ${many}`;
  if (ones === 1) return `${n} ${one}`;
  if (ones >= 2 && ones <= 4) return `${n} ${few}`;
  return `${n} ${many}`;
}

/// «2 дня», «5 дней», «21 день» — без этого записка читается как машинный лог.
function days(n) {
  return plural(n, "день", "дня", "дней");
}

function renderSnapshot(snap) {
  lastSnap = snap;
  // Первый разбор завала на глазах игрока (§12.449): кнопка «Расчистить»
  // встаёт с кольцом «новое». Помним по снимкам, а не по `lastSnap` на
  // `ready`: тот ещё держит прошлый мир.
  const rubbleFirst = snap.rubble_met && rubbleSeen === false;
  if (rubbleFirst) rubbleBtn?.classList.add("fresh");
  rubbleSeen = !!snap.rubble_met;
  syncRubbleTool();
  // Тем же первым разбором раскрываются «Приказы», и «Расчистить» в них
  // вспыхивает (§12.452): игрок видит, где живёт инструмент на всю базу, ровно
  // когда узнал действие на одной клетке. Только если ничего не открыто —
  // чужую панель или окно не отбираем; инструмент в руку не кладём (§12.449).
  if (rubbleFirst && rubbleBtn && !rubbleBtn.hidden) {
    if (openSection === null && !topWindow()) openOnly("Приказы");
    rubbleBtn.classList.remove("flash");
    void rubbleBtn.offsetWidth;
    rubbleBtn.classList.add("flash");
    rubbleBtn.addEventListener(
      "animationend",
      () => rubbleBtn.classList.remove("flash"),
      { once: true },
    );
  }
  noteWikiOpened();
  // Тик сменился — доля тика начинается заново. Отметка общая на всех: тикают
  // коты вместе, и второй такой счётчик на каждого разошёлся бы с этим.
  if (snap.tick !== lastTick) {
    // Тиков между двумя снимками бывает и несколько (×10 быстрее кадра).
    // Новая партия и загрузка отматывают тик назад — такой шаг не считаем.
    perfTicks += Math.max(0, lastTick < 0 ? 1 : snap.tick - lastTick);
    lastTick = snap.tick;
    tickFrac = 0;
  }
  // Сырой тик остаётся под наведением: он нужен для отладки и для сверки с
  // тестами, которые меряют время тиками и ничем другим мерить не могут.
  const day = dayOf(snap.tick);
  tickEl.textContent = day ? `${day}, ${clockOf(snap.tick)}` : snap.tick;
  syncCountdown(snap);
  liveTitle(tickEl.parentElement, `тик ${snap.tick}`);
  // День и ночь на базе — те же часы, что в шапке; без календаря всегда день.
  if (meta?.day > 0) lighting.setTime((snap.tick % meta.day) / meta.day);
  drawScrap(snap.stacks);
  drawBlueprints(snap.blueprints);
  drawDeals(snap.deals);
  drawWork(snap);
  const seen = new Set();
  // Кто сидит у парты (ученик или дошедший учитель): штамп «ученик · стол ·
  // учитель» (§12.258) ставит их в один ряд через стол, и смотрят они друг на
  // друга, а не туда, откуда пришли. Только картинка: пару ядро не называет.
  const seated = (e) => !e.moving && (atStudy(e) || e.job === "teach");
  const deskSeats = new Map();
  for (const e of snap.entities) {
    if (seated(e)) deskSeats.set(`${e.x},${e.y}`, e.id);
  }
  const deskPartner = (e) => {
    if (!seated(e)) return 0;
    for (const d of [2, -2, 1, -1]) {
      const id = deskSeats.get(`${e.x + d},${e.y}`);
      if (id !== undefined && id !== e.id) return d;
    }
    return 0;
  };
  // Кто сидит на брифинге (§12.280): состав вылазки, которая говорит
  // `briefing`. Признак у вылазки, а не у кота — брифинг про отряд целиком.
  const briefing = new Set(
    (snap.missions ?? []).filter((m) => m.briefing).flatMap((m) => m.squad),
  );
  const briefNodes = new Set(
    (snap.missions ?? []).filter((m) => m.briefing).map((m) => `${m.x},${m.y}`),
  );
  for (const e of snap.entities) {
    seen.add(e.id);
    const c = units.get(e.id) ?? createUnit(e);
    // Ушедшего на вылазку на карте нет: его позиция — это шлюз, с которого он
    // ушёл, и она ничего не говорит о том, где кот на самом деле (§12.22).
    // Из `unitTiles` он тоже выпадает — иначе клик по шлюзу выбирал бы призрака.
    c.visible = !e.away;
    if (e.away) {
      unitTiles.delete(e.id);
      continue;
    }
    // Позицию узла здесь **не пишем**: снапшот шаг только запоминает, а едет
    // им `stepUnits` в тикере Pixi (§12.140). Ядро отдаёт шаг честно — из
    // какой клетки, в какую и сколько тиков осталось, — а вид добавляет к
    // прогрессу долю текущего тика: тик длится 167 мс на ×1, кадр 16 мс.
    const from = { x: e.x * TILE + TILE / 2, y: e.y * TILE + TILE / 2 };
    const to = { x: e.to_x * TILE + TILE / 2, y: e.to_y * TILE + TILE / 2 };
    // Шага не было — садимся на клетку. Сюда же попадают появление кота
    // (найм), возвращение с вылазки и загрузка чужого мира: клетка меняется
    // прыжком, которого ядро шагом сделать не может (только 4-сосед).
    const was = unitTiles.get(e.id);
    const jump = !was || Math.abs(e.x - was.x) + Math.abs(e.y - was.y) > 1;
    c.fromX = from.x;
    c.fromY = from.y;
    c.toX = to.x;
    c.toY = to.y;
    c.stepLeft = e.step_span > 0 ? e.step_left : 0;
    c.stepSpan = e.step_span;
    c.stepDrag = e.step_drag;
    // Клетка, над которой кот стучит (из ядра: он стоит на соседней, §12.250).
    c.workX = e.work_x ?? -1;
    c.workY = e.work_y ?? -1;
    c.workDemolish = e.job === "demolish";
    // Обследование руины (§12.379) — тот же чертёж, что стройка, но кот не
    // стучит, а **разглядывает**: молоток читался ремонтом раньше ремонта.
    // Ядро зовёт обе работы `build`, поэтому вид узнаёт её по самой клетке:
    // на ней руина с `examine`, и чертёж на ней — то, во что она обследуется.
    c.workExamine = c.workX >= 0 && examinesAt(snap, c.workX, c.workY);
    // Учит только дошедший (§12.258): идущий к парте ещё не объясняет.
    // Брифинг за столом брифинга (§12.280) качается тем же `teachUnit`: со
    // стороны это тот же разговор, только слушают все разом.
    // Радист отряда слушает тот же брифинг (§12.286) — за своим столом.
    c.teaching =
      (e.job === "teach" ||
        briefing.has(e.id) ||
        (e.job === "brief" && briefNodes.has(`${e.post_x},${e.post_y}`))) &&
      !e.moving;
    // Радист в эфире покачивается тоже, но едва заметно (`teachUnit`).
    c.onAir = e.job === "relay" && !e.moving;
    if (jump || e.step_span <= 0) {
      c.x = from.x;
      c.y = from.y;
    }
    c.stuckRing.visible = !!e.stuck;
    // Разворот: куда шагнул, туда и смотрит, — и **остаётся** смотреть, встав.
    // Считается по клеткам ядра (`was` выше), а не по нарисованной дельте:
    // момент смены клетки и есть тот момент, когда кот повернулся, а дельта
    // пикселей давала бы субпиксельный шум и мигание на месте. Зеркалим силуэт,
    // а не весь узел: метки состояний — соседние дети контейнера, и они бы
    // уехали вместе с ним.
    // Работающий смотрит на свою площадку, а не туда, откуда пришёл.
    // Севший за стол брифинга (§12.280) — на стол: центр берём по местам отряда
    // из ядра (`seats`), а не по клетке стола, чтобы повёрнутый штамп и стол
    // любой формы не требовали второго правила. Сидящие сверху и снизу
    // остаются как были: силуэт умеет смотреть только влево и вправо.
    const partner = deskPartner(e);
    // Сидящий ниже середины стола смотрит от зрителя — рисуется со спины.
    const table = (() => {
      if (e.job !== "squad" || e.moving) return null;
      const seats = nodeAt(e.x, e.y)?.seats ?? [];
      if (!seats.length) return null;
      const xs = seats.map(([sx]) => sx);
      const ys = seats.map(([, sy]) => sy);
      return {
        dx: Math.min(...xs) + Math.max(...xs) - 2 * e.x,
        dy: Math.min(...ys) + Math.max(...ys) - 2 * e.y,
      };
    })();
    const tableTurn = table?.dx ?? 0;
    // Со спины кот виден ещё в двух случаях: **идёт вверх** по экрану — то
    // есть от зрителя, и мордой к нам он читался пятящимся, — и **работает
    // над клеткой выше себя**: лицом к площадке, как боковой разворот выше.
    // Остановился без дела — снова лицом: иначе кот, дошедший вверх до
    // лежанки, так и стоял бы к зрителю спиной.
    const goingUp = e.step_span > 0 && e.to_y < e.y;
    const workingUp = !e.moving && c.workX >= 0 && c.workY < e.y;
    const facingAway = (!!table && table.dy < 0) || goingUp || workingUp;
    const turn = partner
      ? partner
      : tableTurn
        ? tableTurn
        : c.workX >= 0 && c.workX !== e.x
          ? c.workX - e.x
          : was && was.x !== e.x
            ? e.x - was.x
            : 0;
    if (turn) {
      const face = turn > 0 ? 1 : -1;
      // Только на смене: `scale` и `x` — это грязный трансформ у Pixi, и писать
      // их каждым кадром на каждого кота незачем.
      if (face !== c.face) {
        c.face = face;
        c.body.scale.x = face;
        c.load.x = face * TILE * 0.3;
      }
    }
    // Силуэт пересобираем только на смене экипировки: `Graphics` строится
    // командами рисования, и безусловный `clear()` каждые 16 мс — это разбор
    // фигуры шестьдесят раз в секунду на каждого кота.
    // Спящий — без одежды и с закрытыми глазами (только картинка: снаряжение
    // на нём, ядро его не снимало). Ключ перерисовки — пара «что видно».
    // Рисуем то, что на коте надето (§12.268): одежда (`force` у предмета) —
    // комбинезоном, прибор без силы (анализатор, пробоотборник) — на поясе.
    const napping = e.job === "rest" && !e.moving;
    const worn = napping ? null : wornLook(e.gear);
    // Дремлет (§12.52: задачи нет, а место для сна под лапами) — глаза
    // полуприкрыты: не спит, но и не работает. Ключ `nap` даёт ядро (`Busy`).
    const drowsy = e.job === "nap" && !e.moving;
    const look = `${!!worn?.suit}|${worn?.belt.join(",") ?? ""}|${napping}|${drowsy}|${facingAway}`;
    if (look !== c.look) {
      c.look = look;
      c.body.clear();
      drawCat(c.body, c.fur, worn, c.arm, napping, drowsy, facingAway);
    }
    c.load.visible = e.carrying > 0;
    // Глиф груза — **новый узел** на смене типа, а не подмена контекста у
    // старого: `Graphics` принимает общий контекст только конструктором
    // (`new Graphics(ctx)`), а присваивание `.context` живому узлу молча
    // ничего не рисует — кот носил пустой тёмный кружок. Смена типа редка
    // (ходка целиком идёт одним предметом, инвариант 12), так что пересоздание
    // здесь ничего не стоит.
    if (e.carrying > 0 && e.carrying_item !== c.loadItem) {
      c.loadItem = e.carrying_item;
      c.loadGlyph?.destroy();
      c.loadGlyph = null;
      const ctx = itemGlyphContext(e.carrying_item);
      if (ctx) {
        const size = TILE * 0.3;
        const gl = new Graphics(ctx);
        gl.scale.set(size / 24);
        gl.x = -size / 2;
        gl.y = -size / 2;
        c.load.addChild(gl);
        c.loadGlyph = gl;
      }
    }
    // «Дошёл и делает» против «ещё идёт»: маркер вешается только на первое —
    // кот в пути к лежанке не спит, а идёт (§12.41).
    const asleep = e.job === "rest" && !e.moving;
    const lying = e.job === "heal" && !e.moving;
    // Спящий кот пригашен: игрок должен видеть, почему тот не работает.
    // Лежачий раненый — тоже: причины разные, а следствие для базы одно (§12.37).
    c.alpha = (asleep || lying ? 0.55 : 1) * portalVeil(e.id);
    // Лежит — значит лежит (SS13): фигурка поворачивается на бок. Только на
    // смене — `rotation` грязный трансформ, а `wadeUnit` его у стоящего не
    // трогает (бредут только идущие).
    const down = asleep || lying;
    if (down !== c.down) {
      c.down = down;
      // Бок — случайный на каждое укладывание: ряд спящих, повёрнутых
      // одинаково, читался строем, а не сном. Случайность законна — это вид.
      c.body.rotation = down
        ? (Math.random() < 0.5 ? -1 : 1) * (Math.PI / 2)
        : 0;
      c.body.y = down ? TILE * 0.1 : 0;
    }
    c.sleepMark.visible = asleep;
    // Крест — над раненым; он важнее «зззз», потому что лежачий кот выбыл не на
    // сотню тиков, а до конца лечения, и это единственная необратимая на вид
    // потеря, какая в игре есть.
    c.woundMark.visible = lying;
    // Учёба — потраченное котовремя, и это вся её цена (§12.18): не видно её —
    // игрок просто недосчитается рабочих лап.
    const studying = e.job === "study" && !e.moving;
    c.studyMark.visible = studying;
    // Полоска редка не потому, что жалко перерисовки (навык растёт каждый
    // тик и полосе положено меняться), а по тому же счёту, что у стройки и
    // заказа станка: своё выражение прогресса, а не поворот самого глифа.
    c.studyProgress.visible = studying;
    if (studying) {
      // Навык — задача за партой (`lesson`), а не приписка: у севшего по
      // правилу «в простое» приписки нет, и полоска рисовалась полной
      // (§12.338). Доля — та же, что в карточке парты.
      const p = lessonFrac(e, e.lesson ?? e.study);
      // Низ, как у заказа станка (§12.96): та же дорожка-и-заливка, то же
      // место относительно фигуры — под лапами, а не над головой рядом с
      // книжкой, где стоят состояния, а не счётный прогресс.
      c.studyProgress.clear();
      c.studyProgress
        .rect(-TILE * 0.35, TILE * 0.34, TILE * 0.7, 3)
        .fill({ color: 0x000000, alpha: 0.45 });
      if (p > 0) {
        c.studyProgress
          .rect(-TILE * 0.35, TILE * 0.34, TILE * 0.7 * p, 3)
          .fill({ color: COLORS.study });
      }
    }
    // Медик — только дошедший: лечит он с соседней клетки, и до неё ещё надо
    // добраться. Иначе пустой крест ехал бы через полбазы, обещая лечение.
    c.medicMark.visible = e.job === "treat" && !e.moving;
    unitTiles.set(e.id, { x: e.x, y: e.y });
  }
  // В шапке — только фишка и число: подписи распирают её, а цвет тот же, что
  // у куч на полу и у цены в палитре. Известность рядом: она не предмет, но
  // считается так же и решает, что базе вообще доступно.
  fame = snap.fame ?? 0;
  standing = snap.standing ?? [];
  money = snap.money ?? 0;
  prices = snap.prices ?? [];
  sales = snap.sales ?? [];
  favorites = snap.favorites ?? [];
  hiddenItems = snap.hidden ?? [];
  tickers = snap.tickers ?? [];
  stock = snap.stock ?? [];
  posts = snap.posts ?? 0;
  autoOpen = {
    sales: !!snap.auto_sales,
    crafting: !!snap.auto_crafting,
    raids: !!snap.auto_raids,
    study: !!snap.auto_study,
    tidy: !!snap.auto_tidy_open,
  };
  // Правило живёт в ядре и сохраняется в снимке, поэтому вид его **читает**,
  // а не помнит (§12.96): от него зависит, есть ли у кучи кнопка «на склад».
  autoTidy = snap.auto_tidy ?? true;
  if (tidyBtn) {
    tidyBtn.classList.toggle("on", autoTidy);
    // До «Автоуборки» тумблера нет вовсе (§12.401, §12.126): кнопка, которая
    // ничего не включает, — отказ без причины, а кучи до темы метят руками.
    tidyBtn.hidden = !autoOpen.tidy;
  }
  postFree = !!snap.post_free;
  postLot = snap.post_lot ?? 0;
  shops = snap.shops ?? 0;
  stores = snap.stores ?? 0;
  relays = snap.relays ?? 0;
  gates = snap.musters ?? 0;
  exits = snap.exits ?? 0;
  nodes = snap.nodes ?? [];
  // Шапка показывает **избранное** — то, что игрок сам отметил `★` в окне
  // «Склад» (§12.100). Предметов в рулсете десяток, а в глаза одновременно
  // нужны два-три; закладка уже отвечает на «что мне сейчас важно», и второго
  // списка ради шапки заводить нельзя. Ничего не отмечено — на месте чисел
  // стоит **причина словом** (§12.112): пустое место читалось бы как «склад
  // пуст», а показанная взамен палитра целиком — как «отбор не работает». Тот
  // же довод, по которому отказ кнопки называют, а не гасят (§12.53).
  const soon = incomingByItem(snap);
  const owed = owedByItem(snap);
  const pinned = (meta.items ?? [])
    .map((it, i) => {
      if (!favorites.includes(i)) return "";
      // Предмет, которого база ни разу не видела, в шапке не стоит даже нулём
      // (§12.131): знакомство с ним должно случиться в игре, а не в таблице.
      // Считает это ядро — в снимке нет истории, а `stored > 0` прятало бы
      // строку обратно, стоило запасу кончиться.
      if (!(snap.stock ?? [])[i]?.seen) return "";
      // Сюжетная вещь (§12.418) — только пока она есть: «Карта 0» звала бы
      // ждать то, что уже ушло в стол.
      if (keepsakeGone(i)) return "";
      // Главное число — **учтённое**: склад минус бронь (§12.53). С §12.69 у
      // него один смысл на всё, что база делает наружу, — им и платят, и
      // торгуют. Валяющееся приписано отдельно и приглушённо: оно у базы есть,
      // но годится только на стройку внутри, и одно общее число ровно этим и
      // обманывало.
      const st = (snap.stock ?? [])[i] ?? { stored: 0, loose: 0, booked: 0 };
      const free = Math.max(0, st.stored - st.booked);
      const made = soon.get(i) ?? 0;
      const spent = owed.get(i) ?? 0;
      // Имя — то же, каким предмет зовут окно «Склад» и тема (§12.131):
      // непонятое зовётся «Ткань(?)». Голое «Ткань» в подсказке отвечало бы,
      // что база вещь понимает, ровно в тот момент, когда она её не понимает.
      const name = esc(itemKnownName(i));
      const hint = [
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
        .join(" · ");
      return (
        // Непонятое база хранит, но пустить в дело не может (§12.131) —
        // главное число у него того же размера (это тот же запас), но тусклее:
        // «(?)» в подсказке отвечает только тому, кто до неё дотянулся, а
        // шапка обязана отличать понятое от непонятого сама.
        `<span class="stock${st.understood === false ? " dim" : ""}" data-tip="${hint}">` +
        `${itemGlyph(i)}<b>${free}</b>` +
        (st.loose ? `<u>+${st.loose}</u>` : "") +
        (made ? `<i>+${made}</i>` : "") +
        (spent ? `<s>−${spent}</s>` : "") +
        "</span>"
      );
    })
    .filter(Boolean)
    .join(" ");
  // «Ресурсы не выбраны» зовёт в окно «Ресурсы», а его двери нет, пока база
  // не видела ни одного предмета (§12.380) — те же ворота `seen`: причина,
  // отсылающая к несуществующей двери, это подпись к ничему (§12.73).
  const anySeen = (snap.stock ?? []).some((st) => st?.seen);
  scrapEl.innerHTML =
    (pinned ||
      (anySeen
        ? `<span class="stock off" data-tip="Ресурсы в шапку не выбраны: ` +
          `отметьте нужные звёздочкой в окне «Ресурсы»">` +
          `ресурсы не выбраны</span>`
        : "")) +
    // Известность в шапке — с первого очка (§12.463): «★ 0» — цифра без
    // вопроса, как незнакомая фракция (§12.214). Шкала только растёт (§12.24),
    // значит появившись, звезда не пропадёт.
    (fame > 0
      ? `<span class="fame" data-tip="Известность">★<b>${fame}</b></span>`
      : "") +
    // Репутация рядом с известностью, но врозь: та отвечает «насколько высоко»
    // и только копится, эта — «от кого» и ходит в обе стороны (§12.43). Знак
    // пишем всегда: «0» и «−0» читаются одинаково, а «+20» и «−20» — нет.
    //
    // ⚠️ **Незнакомой стороны в шапке нет вовсе** (§12.214): «0» у фракции, о
    // которой игра ещё не сказала ни слова, — это цифра без вопроса, к которому
    // она ответ, и стоит она в самом дорогом месте экрана. Знакомство считает
    // ядро (`factions_met`) и считает **монотонно**: репутация умеет вернуться
    // в ноль, а знакомство закрываться не умеет (§12.131).
    (meta.factions ?? [])
      .map((f, i) => {
        if (!(snap.factions_met ?? [])[i]) return "";
        const v = standing[i] ?? 0;
        const sign = v > 0 ? `+${v}` : `${v}`;
        return (
          `<span class="standing${v < 0 ? " bad" : ""}" data-tip="${esc(f.label || f.id)}">` +
          `<i class="chip" style="background:${f.color}"></i><b>${sign}</b></span>`
        );
      })
      .join("") +
    // Деньги — единственная величина, которая и копится, и тратится: это счёт,
    // а не ворота (§12.44). Потому и стоят отдельно от известности.
    //
    // ⚠️ **Пока счёт не заводили, его в шапке нет** (§12.214), и меряется это
    // журналом `Earned` (`money_seen`), а не самим счётом: вход у денег
    // единственный — продажа, — а расход обнуляет счёт легко, и «¤0» у
    // потратившего всё читалось бы как «денег в этой игре не бывает».
    (snap.money_seen
      ? `<span class="money" data-tip="Котоденьги">¤<b>${money}</b></span>`
      : "");
  for (const [id, c] of units) {
    if (!seen.has(id)) {
      c.destroy({ children: true });
      units.delete(id);
      unitTiles.delete(id);
    }
  }

  // Снять метку цели, если кот дошёл.
  for (const [id, o] of orders) {
    const ut = unitTiles.get(id);
    if (ut && ut.x === o.x && ut.y === o.y) orders.delete(id);
  }

  wounded = new Set(
    snap.entities
      .filter((e) => e.health_max > 0 && e.health <= e.health_hurt)
      .map((e) => e.id),
  );
  captives = snap.entities.filter((e) => e.captive).map((e) => e.id);
  raids = snap.raids ?? [];
  sites = snap.sites ?? [];
  blightArea = snap.blight_area ?? [];
  blightCells = snap.blight_cells ?? [];
  missionsOut = snap.missions ?? [];

  updateSelectionOverlay();
  renderCatPanel(snap.entities);
  // После цикла по сущностям: панель спрашивает `unitsAt`, а тот считает по
  // нарисованным клеткам (§12.140) — то есть по узлам, обновлённым выше.
  renderCellPanel(snap);
  renderCaptivePanel();
  renderMissionPanel(snap.missions);
  // После `renderMissionPanel`: он считает `running` — заказы, по которым отряд
  // уже вышел, — а строка отряда обязана гасить именно свою кнопку (§12.59).
  // Штаб — после `renderMissionPanel` по той же причине: он читает `running`.
  // Синхронизируется он каждым кадром намеренно (§12.71): цена решения меняется
  // от щелчка по коту, и увидеть это игрок должен сразу, а не после закрытия.
  // Но **синхронизируется, а не пересобирается** (§12.118) — см. `buildRaidWindow`.
  renderRaidWindow();
  // Дело — тем же кадром и по тому же доводу: опыт растёт на глазах, а ворота
  // обучения меняются от постройки парты, и увидеть это игрок должен сразу.
  syncDossier();
  renderResearchPanel(snap.research);
  renderCraftPanel(snap.crafting);
  renderTickers();
  renderWatch(snap);
  renderTradePanel(snap.deals);
  syncRecruitButtons(snap.recruits);
  syncTopicButtons(snap.topics);
  // Группы «Только что открылись» — после синхронизации самих строк: она
  // прячет изученные темы и нанятых, а группировать надо живые (§12.120).
  syncSciWindow();
  syncHireWindow();
  syncBuyWindow();
  syncBinWindow();
  renderNews(snap);
  soundSquads(snap);
  soundResearch(snap);
  soundLessons(snap);
  syncDoors(snap);
  syncNewsMarks();
  syncStockWindow();
  syncTileButtons(snap.techs, snap.tiles_open, snap.structures_open);
  syncToolbarBare();
  syncRuins();
  renderNotePanel(snap.notes, snap.tick);
  renderGoalsPanel(snap.goals, snap.goals_required, snap);
  noteChallenge(snap);
  noteSkillUps(snap);
  noteAutoOutings(snap);
  // Последней — подсказка: она читает то, что нарисовали выше, и переприцелится,
  // если её узел уехал вместе с перерисованной лентой.
  refreshLiveTip();
}

// Силуэт кота (§12.109): уши, корпус, хвост — и жилет, когда кот экипирован.
//
// До этого кот был кругом, и три кота на базе различались **только заливкой**.
// Круг честно отвечал на «здесь кто-то есть» и молчал обо всём остальном: куда
// он идёт, надето ли на нём хоть что-нибудь. Ради этого приходилось кликать, то
// есть карта не отвечала на вопросы, ради которых на неё и смотрят.
//
// Рисуется примитивами, а не спрайтом, по трём причинам: масштабируется вместе
// с `world.scale` без второго набора картинок под каждый dpr, перекрашивается
// той же палитрой `COLORS.unit`, что и раньше (цветовой словарь не тронут), и
// не заводит загрузку ассетов ради фигурки в 24 px. Фотореализм из `mockup/`
// сюда не влезает вовсе — он ушёл в портреты панелей, где для него есть место.
//
// Порядок слоёв значим: хвост уходит **за** корпус, поэтому рисуется первым.
// Обводка — не `stroke` по общему контуру (он обвёл бы и границы ушей о
// корпус, превратив силуэт в чертёж), а тёмная копия шире фигуры под ней.
// Ветка `cat-figure`: эспер — **прямоходящая фигурка**, как персонаж в SS13,
// а не кружок с ушами. Мокап (`mockup/esper-idle-v1.png`) обещает солдата в
// разгрузке, и круг на карте рассказывал другую игру. Пропорции — чиби: голова
// в треть роста, короткие ноги, толстая обводка, — иначе на большой базе при
// `world.scale < 1` фигура становится палочкой. Смотрит вправо; зеркало —
// `scale.x`. Начало координат остаётся в середине клетки: метки состояний и
// кольца стоят относительно него и лишь подняты на `MARK_LIFT`.
const MARK_LIFT = TILE * 0.22;
// Инструмент в лапе (§12.252): молоток у стройки, лом у сноса. Держится у кисти
// и продолжает руку — рисуется один раз при создании кота.
function drawTool(g, crowbar) {
  const r = TILE * 0.3;
  const dark = 0x0b0d12;
  if (crowbar) {
    // Лом держат **поперёк** руки, под прямым углом: продолжая руку, он
    // читался её гнущимся продолжением — щупальцем. Сталь, а не красный:
    // красным у сноса уже говорит крест на клетке. Рабочий конец — на `−x`
    // руки: на ударе (рука вперёд) он смотрит вниз, в клетку.
    const path = (q) =>
      q
        .moveTo(r * 0.3, r * 0.62)
        .lineTo(-r * 0.95, r * 0.62)
        .lineTo(-r * 1.1, r * 0.8);
    path(g).stroke({ color: dark, width: 3.2, cap: "round", join: "round" });
    path(g).stroke({
      color: 0x8a909c,
      width: 1.6,
      cap: "round",
      join: "round",
    });
  } else {
    g.roundRect(-r * 0.08, r * 0.6, r * 0.16, r * 0.6, 1).fill(0x8a6a3a);
    g.roundRect(-r * 0.3, r * 1.12, r * 0.6, r * 0.26, 1.5)
      .fill(0xaab0bc)
      .stroke({ color: dark, width: 1 });
  }
  return g;
}

// Лупа обследования (§12.379): ручка продолжает руку, стекло — у кисти.
// Голубое стекло с бликом — не металл инструмента: это взгляд, а не удар.
function drawLens(g) {
  const r = TILE * 0.3;
  const dark = 0x0b0d12;
  g.roundRect(-r * 0.07, r * 0.6, r * 0.14, r * 0.42, 1).fill(0x6a4a2a);
  g.circle(0, r * 1.3, r * 0.34)
    .fill({ color: 0xa8d8f0, alpha: 0.55 })
    .stroke({ color: dark, width: 2.4 });
  g.circle(0, r * 1.3, r * 0.34).stroke({ color: 0xc9a24a, width: 1.2 });
  g.circle(-r * 0.1, r * 1.2, r * 0.08).fill({ color: 0xffffff, alpha: 0.85 });
  return g;
}

// Что видно на силуэте: одежда и приборы на поясе (цветами предметов).
function wornLook(gear) {
  const items = (gear ?? []).map((i) => meta?.items?.[i]).filter(Boolean);
  const dress = (it) => (it.force ?? 0) > 0;
  return {
    suit: items.some(dress),
    belt: items.filter((it) => !dress(it)).map((it) => it.color ?? "#8fd6d0"),
  };
}

// `back` — кот со спины (§12.280): тот, кто сидит за столом брифинга ниже его
// середины, смотрит от зрителя. Нет морды и розового в ушах, хвост лежит
// поверх корпуса, а не за ним, нагрудных подсумков не видно — лямки и ремень
// остаются: они и сзади те же.
/// Объём кота для света (`hdr.js`): те же части, что рисует `drawCat`, но
/// телами — голова шаром, корпус, руки и лапы капсулами (вертикальная ось,
/// `rx` — полуширина, `ry` — радиус скругления торцов). Порядок — **от
/// ближнего к дальнему**: где части перекрылись, свет берёт первую. Обводка
/// входит в тело, иначе тёмный кант остался бы плоским ободком. Числа обязаны
/// ходить вместе с `drawCat`: разойдутся — шар уедет с нарисованной головы.
/// `arm` — часть в координатах узла передней руки (она машет, §12.252).
function catShapes() {
  const r = TILE * 0.3;
  const hr = r * 0.82 * 1.16;
  const hy = -r * 1.3;
  const legs = [-r * 0.42, r * 0.02].map((lx) => ({
    cx: lx + r * 0.21,
    y0: r * 0.35 - 1,
    y1: r * 1.18,
    rx: r * 0.21 + 1,
    ry: r * 0.21 + 1,
  }));
  return {
    reach: r * 2.6,
    parts: [
      { cx: 0, y0: hy - hr, y1: hy + hr, rx: hr, ry: hr },
      {
        arm: true,
        cx: 0,
        y0: -r * 0.05 - 1,
        y1: r * 0.7 + 1,
        rx: r * 0.17 + 1,
        ry: r * 0.17 + 1,
      },
      {
        cx: 0,
        y0: -r * 0.55 - 1.5,
        y1: r * 0.5 + 1.5,
        rx: r * 0.75 + 1.5,
        ry: r * 0.4,
      },
      {
        cx: -r * 0.81,
        y0: -r * 0.4 - 1,
        y1: r * 0.35 + 1,
        rx: r * 0.17 + 1,
        ry: r * 0.17 + 1,
      },
      ...legs,
    ],
  };
}

function drawCat(
  g,
  fur,
  worn,
  arm,
  asleep = false,
  drowsy = false,
  back = false,
) {
  const r = TILE * 0.3;
  const geared = !!worn?.suit;
  const belt = worn?.belt ?? [];
  const dark = 0x0b0d12;
  const furDark = shade(fur, -0.3);
  const suit = 0x2c2e27;
  const suitLight = 0x474a3d;
  const boot = 0x1f1b16;

  // Хвост — за спиной, влево и вниз; единственное, по чему виден разворот у
  // стоящего. Со спины он рисуется последним, поверх корпуса (см. ниже).
  const tail = (from, ctrl, to) => {
    for (const [w, col] of [
      [r * 0.5, dark],
      [r * 0.3, fur],
    ]) {
      g.moveTo(...from)
        .quadraticCurveTo(...ctrl, ...to)
        .stroke({ color: col, width: w, cap: "round" });
    }
  };
  if (!back)
    tail([-r * 0.4, r * 0.55], [-r * 1.4, r * 0.9], [-r * 1.35, -r * 0.1]);

  // Ноги и ботинки. Обводка — тёмная копия шире фигуры (см. корпус).
  for (const [k, col] of [
    [1, dark],
    [0, geared ? suit : furDark],
  ]) {
    for (const lx of [-r * 0.42, r * 0.02]) {
      g.roundRect(
        lx - k,
        r * 0.35 - k,
        r * 0.42 + 2 * k,
        r * 0.8 + 2 * k,
        r * 0.15,
      ).fill(col);
    }
  }
  for (const lx of [-r * 0.42, r * 0.02]) {
    g.roundRect(lx, r * 0.88, r * 0.46, r * 0.3, r * 0.1).fill(boot);
  }

  // Корпус: у голого кота — мех, у экипированного — тёмный комбинезон с
  // разгрузкой. Форма одна, чтобы силуэт не менялся от одежды.
  for (const [k, col] of [
    [1.5, dark],
    [0, geared ? suit : furDark],
  ]) {
    g.roundRect(
      -r * 0.75 - k,
      -r * 0.55 - k,
      r * 1.5 + 2 * k,
      r * 1.05 + 2 * k,
      r * 0.3,
    ).fill(col);
  }
  // Руки по бокам. Передняя (по ходу взгляда, `+x`) — отдельный узел `arm`
  // с началом в плече: ею кот машет на стройке и сносе (§12.252, `hammerUnit`).
  // Рисуется она тем же выражением, что задняя, только в координатах плеча.
  arm.clear();
  for (const [k, col] of [
    [1, dark],
    [0, geared ? suit : furDark],
  ]) {
    g.roundRect(
      -r * 0.98 - k,
      -r * 0.4 - k,
      r * 0.34 + 2 * k,
      r * 0.75 + 2 * k,
      r * 0.15,
    ).fill(col);
    arm
      .roundRect(
        -r * 0.17 - k,
        -r * 0.05 - k,
        r * 0.34 + 2 * k,
        r * 0.75 + 2 * k,
        r * 0.15,
      )
      .fill(col);
  }
  if (geared) {
    // Разгрузка: две лямки, два подсумка, ремень. Это и есть «комплект надет»
    // (§12.34) — сила отряда, видимая с карты.
    g.rect(-r * 0.5, -r * 0.55, r * 0.22, r * 1.05).fill(suitLight);
    g.rect(r * 0.28, -r * 0.55, r * 0.22, r * 1.05).fill(suitLight);
    if (!back) {
      g.roundRect(-r * 0.45, -r * 0.05, r * 0.36, r * 0.34, 1.5).fill(0x6b6a4e);
      g.roundRect(r * 0.09, -r * 0.05, r * 0.36, r * 0.34, 1.5).fill(0x6b6a4e);
    }
    g.rect(-r * 0.75, r * 0.3, r * 1.5, r * 0.12).fill(0x8a7a3a);
  } else if (back) {
    // Спина — ровный мех без грудки, по хребту чуть темнее.
    g.roundRect(-r * 0.1, -r * 0.5, r * 0.2, r * 0.8, r * 0.1).fill({
      color: shade(fur, -0.15),
      alpha: 0.8,
    });
    if (belt.length)
      g.rect(-r * 0.75, r * 0.3, r * 1.5, r * 0.12).fill(0x5a4a2a);
  } else {
    // Светлая грудка — как у большинства окрасов.
    g.ellipse(0, -r * 0.05, r * 0.32, r * 0.42).fill({
      color: shade(fur, 0.35),
      alpha: 0.9,
    });
    // Прибор без комбинезона держится на простом ремне.
    if (belt.length)
      g.rect(-r * 0.75, r * 0.3, r * 1.5, r * 0.12).fill(0x5a4a2a);
  }
  // Приборы на поясе — коробочки цвета предмета с огоньком, по ходу взгляда.
  belt.forEach((col, k) => {
    const bx = r * 0.2 - k * r * 0.5;
    g.roundRect(bx - 1, r * 0.18 - 1, r * 0.42 + 2, r * 0.36 + 2, 2).fill(dark);
    g.roundRect(bx, r * 0.18, r * 0.42, r * 0.36, 1.5).fill(col);
    g.circle(bx + r * 0.3, r * 0.3, r * 0.06).fill(0xf4f0d0);
  });

  // Голова с ушами — поверх корпуса, чуть к правому плечу (смотрит вправо).
  const hy = -r * 1.3;
  const hr = r * 0.82;
  for (const [k, col] of [
    [1.16, dark],
    [1.0, fur],
  ]) {
    for (const sx of [-1, 1]) {
      g.moveTo(sx * hr * 0.75 * k, hy - hr * 0.35 * k)
        .lineTo(sx * hr * 0.5 * k, hy - hr * 1.35 * k)
        .lineTo(sx * hr * 0.05 * k, hy - hr * 0.7 * k)
        .closePath()
        .fill(col);
    }
    g.circle(0, hy, hr * k).fill(col);
  }
  if (back) {
    // Затылок: розового в ушах не видно, пятно окраса — на макушке, а
    // хвост — поверх корпуса, вниз и в сторону.
    g.ellipse(0, hy - hr * 0.35, hr * 0.42, hr * 0.28).fill({
      color: furDark,
      alpha: 0.7,
    });
    tail([0, r * 0.25], [r * 0.15, r * 1.25], [r * 1.0, r * 1.05]);
    return;
  }
  for (const sx of [-1, 1]) {
    g.moveTo(sx * hr * 0.6, hy - hr * 0.5)
      .lineTo(sx * hr * 0.48, hy - hr * 1.1)
      .lineTo(sx * hr * 0.2, hy - hr * 0.72)
      .closePath()
      .fill({ color: 0xe8a0a0, alpha: 0.8 });
  }
  // Морда: глаза со зрачками, нос. Глаза сдвинуты по ходу взгляда.
  if (asleep) {
    // Закрытые глаза — дуги вниз.
    for (const ex of [hr * 0.12, hr * 0.54]) {
      g.moveTo(ex - hr * 0.17, hy - hr * 0.1)
        .quadraticCurveTo(ex, hy + hr * 0.08, ex + hr * 0.17, hy - hr * 0.1)
        .stroke({ color: dark, width: 1.4, cap: "round" });
    }
  } else if (drowsy) {
    // Полуприкрытые: нижняя половина глаза со зрачком, сверху — веко дугой
    // **в ширину самого глаза**. Шире — и два века сходятся в одну черту над
    // переносицей, то есть в монобровь (глаза стоят в 0.42·hr друг от друга).
    for (const ex of [hr * 0.1, hr * 0.52]) {
      const ey = hy - hr * 0.08;
      const r = hr * 0.17;
      g.moveTo(ex - r, ey)
        .arc(ex, ey, r, Math.PI, 0, true)
        .closePath()
        .fill(0xf2f6e8);
      g.moveTo(ex - hr * 0.04, ey)
        .arc(ex + hr * 0.04, ey, hr * 0.08, Math.PI, 0, true)
        .closePath()
        .fill(dark);
      g.moveTo(ex - r, ey + hr * 0.02)
        .quadraticCurveTo(ex, ey - hr * 0.1, ex + r, ey + hr * 0.02)
        .stroke({ color: dark, width: 1.2, cap: "round" });
    }
  } else {
    g.ellipse(hr * 0.1, hy - hr * 0.1, hr * 0.2, hr * 0.24).fill(0xf2f6e8);
    g.ellipse(hr * 0.52, hy - hr * 0.1, hr * 0.2, hr * 0.24).fill(0xf2f6e8);
    g.ellipse(hr * 0.14, hy - hr * 0.08, hr * 0.09, hr * 0.18).fill(dark);
    g.ellipse(hr * 0.56, hy - hr * 0.08, hr * 0.09, hr * 0.18).fill(dark);
  }
  g.circle(hr * 0.72, hy + hr * 0.22, hr * 0.11).fill(0xe8a0a0);
  // Тёмное пятно на лбу — окрас, а не состояние.
  g.ellipse(-hr * 0.35, hy - hr * 0.45, hr * 0.32, hr * 0.22).fill({
    color: furDark,
    alpha: 0.7,
  });
}

function createUnit(e) {
  const c = new Container();
  // Свой ритм у каждого кота (§12.280): сдвиг фазы и темп покачивания из
  // `id`. С общей фазой трое за столом качались строем, как метроном, — а
  // слушающие кивают каждый в своё время. Хеш, а не `Math.random`: случайность
  // в виде законна, но кот, перезагруженный с партией, менял бы походку.
  let h = 0;
  for (const ch of e.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  // Перемешать биты: у соседних `id` («sp2», «sp3») сырой хеш отличается на
  // единицу, и оба кота качались бы почти в такт.
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x45d9f3b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  c.teachPhase = ((h % 1000) / 1000) * Math.PI * 2;
  c.teachRate = 0.8 + ((h >>> 10) % 400) / 1000;
  const body = new Graphics();
  // Передняя рука — ребёнок тела: зеркалится вместе с ним (`c.face`), а
  // поворачивается сама, вокруг плеча. Инструмент — ребёнок руки, виден только
  // за работой.
  const arm = new Graphics();
  arm.position.set(TILE * 0.3 * 0.81, -TILE * 0.3 * 0.35);
  const hammer = drawTool(new Graphics(), false);
  const crowbar = drawTool(new Graphics(), true);
  const lens = drawLens(new Graphics());
  hammer.visible = crowbar.visible = lens.visible = false;
  arm.addChild(hammer, crowbar, lens);
  drawCat(body, COLORS.unit[e.sprite] ?? COLORS.unitDefault, null, arm);
  body.addChild(arm);
  // Кольцо выбора живёт **на самом узле**, как и кольцо «застрял» ниже
  // (§12.140): кот теперь едет между клетками, и кольцо, поставленное по
  // клетке ядра, прыгало бы вокруг него. Заодно ушло пересоздание `Graphics`
  // каждым кадром — четвёртое лицо тех же граблей, что `onPanelClick` и
  // покадровые `sync*` (§12.84).
  const selectRing = new Graphics();
  selectRing
    .circle(0, 0, TILE * 0.44)
    .stroke({ color: COLORS.select, width: 2 });
  selectRing.visible = false;
  // Кольцо «кот застрял» — шире кольца выбора, чтобы читались вместе.
  const stuckRing = new Graphics();
  stuckRing
    .circle(0, 0, TILE * 0.52)
    .stroke({ color: COLORS.stuck, width: 2, alpha: 0.9 });
  stuckRing.visible = false;
  // Груз — глиф того, что кот несёт (§12.109). Был белый брусок, крашенный в
  // цвет предмета: он говорил «что-то несёт», но не «что». Теперь это тот же
  // значок, что стоит в шапке и в ценах, — ради чего единый словарь и заводился.
  //
  // Едет он **в лапах**: ниже и в сторону хода, а не над головой. Над головой
  // ноша читалась как ярлык-состояние («у кота значок»), а не как предмет,
  // который он тащит, — и стояла в одном ряду с «зззз», книжкой и крестом,
  // которые как раз состояния и есть. Заодно освободилось место: диск груза
  // подпирал сон и учёбу.
  //
  // Дети контейнера центрированы по нулю, а смещает их сам контейнер — так
  // разворот меняет одну координату (`load.x`), не трогая глиф. Зеркалить его
  // вместе с телом нельзя: контуры несимметричны, и паёк поехал бы задом наперёд.
  //
  // Тёмный кружок под ним нужен: кот несёт груз поверх собственной шкуры, а она
  // бывает золотой ровно как лом.
  const load = new Container();
  const loadDisc = new Graphics();
  loadDisc.circle(0, 0, TILE * 0.19).fill({
    color: 0x0b0d12,
    alpha: 0.85,
  });
  load.addChild(loadDisc);
  load.x = TILE * 0.3; // по умолчанию силуэт смотрит вправо — груз в руках спереди
  load.y = TILE * 0.02;
  load.visible = false;
  // «Зззз» — три пузырька над спящим, выше бруска груза: спать можно и с ломом.
  const sleepMark = new Graphics();
  sleepMark
    .circle(-4, -TILE * 0.62, 1.5)
    .fill(COLORS.rest)
    .circle(1, -TILE * 0.7, 2)
    .fill(COLORS.rest)
    .circle(7, -TILE * 0.78, 2.5)
    .fill(COLORS.rest);
  sleepMark.visible = false;
  // Книжка — на месте «зззз»: спать и учиться одновременно нельзя, а состояния
  // читаются одинаково («кот занят собой, а не базой»).
  const studyMark = new Graphics();
  studyMark
    .rect(-TILE * 0.18, -TILE * 0.74, TILE * 0.36, TILE * 0.2)
    .fill(COLORS.study)
    .stroke({ color: 0x000000, width: 1 })
    .moveTo(0, -TILE * 0.74)
    .lineTo(0, -TILE * 0.54)
    .stroke({ color: 0x000000, width: 1 });
  studyMark.visible = false;
  // Полоска прогресса под книжкой — докуда доведёт текущий урок (§12.84):
  // очков опыта в домене к порогу следующего уровня. Книжку саму не крутим —
  // прогресс читается по этой полоске, как у стройки и заказа станка.
  const studyProgress = new Graphics();
  studyProgress.visible = false;
  // Красный крест — на месте «зззз» и книжки: три состояния «кот занят не
  // базой» читаются одинаково и не совмещаются (§12.37).
  const woundMark = new Graphics();
  woundMark
    .rect(-2, -TILE * 0.78, 4, TILE * 0.22)
    .fill(COLORS.wound)
    .rect(-TILE * 0.11, -TILE * 0.71, TILE * 0.22, 4)
    .fill(COLORS.wound);
  woundMark.visible = false;
  // Тот же крест, но пустой — над медиком: лечение шло всегда, а видно его не
  // было, и база выглядела так, будто раны затягиваются сами (§12.41).
  // Контур против заливки — это «лечит» против «лечится»: одна картинка на
  // двоих читается как пара, а не как два разных состояния.
  const medicMark = new Graphics();
  medicMark
    .rect(-2, -TILE * 0.78, 4, TILE * 0.22)
    .rect(-TILE * 0.11, -TILE * 0.71, TILE * 0.22, 4)
    .stroke({ color: COLORS.wound, width: 1.5 });
  medicMark.visible = false;
  // Пятно под лапами бредущего (§12.248): на ×10 шаг через завал длится
  // четыре кадра, и покачивание за это время не читается, а пятно — статичная
  // метка, её видно с первого кадра. Гаснет вместе с завалом.
  const wadeMark = new Graphics();
  wadeMark
    .ellipse(0, TILE * 0.3, TILE * 0.42, TILE * 0.16)
    .fill({ color: 0x1a1208, alpha: 0.55 });
  wadeMark.visible = false;
  // Тень под котом — всегда: это глубина, а не состояние.
  const shadowMark = new Graphics();
  shadowMark
    .ellipse(0, TILE * 0.36, TILE * 0.3, TILE * 0.1)
    .fill({ color: COLORS.shadow, alpha: 0.38 });
  // Фигурка выше кружка: метки над головой поднимаются на `MARK_LIFT`.
  for (const m of [sleepMark, studyMark, studyProgress, woundMark, medicMark]) {
    m.y = -MARK_LIFT;
  }
  c.addChild(selectRing);
  c.addChild(shadowMark);
  c.addChild(wadeMark);
  c.addChild(body);
  c.addChild(stuckRing);
  c.addChild(load);
  c.addChild(sleepMark);
  c.addChild(studyMark);
  c.addChild(studyProgress);
  c.addChild(woundMark);
  c.addChild(medicMark);
  c.selectRing = selectRing;
  c.stuckRing = stuckRing;
  c.wadeMark = wadeMark;
  c.load = load;
  c.loadGlyph = null;
  c.body = body;
  c.arm = arm;
  c.hammer = hammer;
  c.crowbar = crowbar;
  c.lens = lens;
  c.fur = COLORS.unit[e.sprite] ?? COLORS.unitDefault;
  // Что уже нарисовано, помним на самом узле: силуэт пересобирается только
  // когда кот оделся или разделся, а не каждым кадром (тот же довод, что у покадровых
  // `sync*`, §12.84 — безусловная перерисовка каждые 16 мс).
  c.look = "";
  c.loadItem = -1;
  // Куда смотрит: 1 — вправо, −1 — влево. Двигает две вещи разом (зеркало тела
  // и сторону, с которой висит груз), поэтому живёт на узле, а не выводится
  // заново в каждом месте.
  c.face = 1;
  c.down = false;
  // Шаг, который кот проходит прямо сейчас (§12.140): откуда, куда и сколько
  // тиков осталось. Приезжает из ядра снапшотом, а между снапшотами по нему
  // едет `stepUnits`. Позицию ставим сразу: до первого кадра тикера узел иначе
  // мигнёт в левом верхнем углу.
  c.fromX = e.x * TILE + TILE / 2;
  c.fromY = e.y * TILE + TILE / 2;
  c.toX = c.fromX;
  c.toY = c.fromY;
  c.stepLeft = 0;
  c.stepSpan = 0;
  // Вязкость (§12.248): сколько тиков шага — завал, и фаза покачивания.
  // Ноль — идёт чисто, силуэт стоит ровно.
  c.stepDrag = 0;
  c.wadePhase = 0;
  c.wading = false;
  c.x = c.fromX;
  c.y = c.fromY;
  c.sleepMark = sleepMark;
  c.studyMark = studyMark;
  c.studyProgress = studyProgress;
  c.woundMark = woundMark;
  c.medicMark = medicMark;
  unitLayer.addChild(c);
  units.set(e.id, c);
  return c;
}

/// Двигает котов между клетками — единственное место, которое пишет позицию
/// узла (§12.140).
///
/// Крутится в тикере Pixi, а не в `renderSnapshot`, и это не вкусовщина:
/// снапшот приходит по `setTimeout(16)` из воркера, кадр — по rAF, каденции у
/// них разные и дрейфуют друг относительно друга. Тикер даёт честный
/// `deltaMS` и отрабатывает **до** рендера — сам рендер Pixi висит в том же
/// тикере с `UPDATE_PRIORITY.LOW`, а мы идём с обычным.
///
/// Прогресс шага главный из ядра, доля тика — своя: ядро считает шаг тиками
/// (на ×1 тик это 167 мс), а кадров между тиками десяток, и промежуточные
/// кадры больше считать не по чему. Обнуляется доля на смене `snap.tick`,
/// значит дрейфа не набегает: каждый тик пересинхронизирует картинку.
///
/// Линейно намеренно: easing на клетку читается как остановка в каждой, а шаги
/// идут цепочкой.
// Счётчик кадров и тиков (шапка). FPS считается по кадрам самого тикера Pixi,
// TPS — по смене `snap.tick`: второго источника «сколько сейчас идёт время» в
// проекте нет (§12.140), а на паузе тиков просто не приходит, и TPS честно
// падает в ноль. Обе величины усредняются за секунду настенных часов — по
// кадру они прыгали бы вдвое чаще, чем их успевают прочитать.
let perfFrames = 0;
let perfTicks = 0;
let perfAt = performance.now();

function notePerf(now) {
  const span = now - perfAt;
  if (span < 1000) return;
  const fps = Math.round((perfFrames * 1000) / span);
  const tps = Math.round((perfTicks * 1000) / span);
  perfEl.textContent = `${fps} FPS · ${tps} TPS`;
  syncLightStats();
  perfFrames = 0;
  perfTicks = 0;
  perfAt = now;
}

function stepUnits(ticker) {
  perfFrames += 1;
  notePerf(performance.now());
  if (!tickMs) return; // мир ещё не приехал
  // Скорость **умножает**, поэтому пауза (0) просто останавливает долю тика:
  // кот замирает между клетками ровно там, где он в симуляции, и делить на
  // ноль не на что. На ×10 тик короче кадра — доля упирается в единицу за
  // кадр, и картинка сама вырождается в прежний телепорт.
  tickFrac = Math.min(1, tickFrac + (ticker.deltaMS * speed) / tickMs);
  for (const c of units.values()) {
    if (!c.visible) continue;
    if (c.stepSpan <= 0) {
      c.x = c.fromX;
      c.y = c.fromY;
      wadeUnit(c, 0); // вставший кот выпрямляется
      hammerUnit(c, ticker.deltaMS);
      teachUnit(c, ticker.deltaMS);
      continue;
    }
    hammerUnit(c, 0); // пошёл — перестал стучать
    teachUnit(c, 0); // и перестал объяснять
    const k = Math.min(1, (c.stepSpan - c.stepLeft + tickFrac) / c.stepSpan);
    c.x = c.fromX + (c.toX - c.fromX) * k;
    c.y = c.fromY + (c.toY - c.fromY) * k;
    wadeUnit(c, ticker.deltaMS);
  }
  for (const c of units.values()) c.zIndex = c.y;
  // Глиф работы крутится здесь же, а не в своём тикере: `speed` — то самое, чем
  // умножается доля тика, поэтому на паузе мир и картинка встают вместе. Второй
  // копии «сколько сейчас идёт время» в проекте быть не должно (§12.140).
  stepPortal(ticker.deltaMS);
  stepSparks(ticker.deltaMS);
  for (const n of workNodes.values()) {
    if (n.glyph && n.live) {
      const dir = n.salvage ? -1 : 1;
      n.glyph.rotation += (dir * ticker.deltaMS * speed) / 1400;
    }
  }
}

// Кот, чей шаг удлинён завалом, **бредёт** (§12.248): силуэт переваливается с
// боку на бок и приседает — тем сильнее, чем больше в шаге от завала. Без этого
// тормоз склада читался как «коты стали работать медленнее», а не как «здесь
// вязко»: скорость глаз списывает на случайность, походку — нет. Сколько в
// шаге завала, говорит ядро (`step_drag`) — вычитать чистый темп из `step_span`
// в JS значило бы завести здесь второй экземпляр правила (инвариант 14).
//
// Фаза идёт по `speed`, как доля тика: на паузе кот замирает в наклоне, а не
// качается на месте. Но **выше ×5 частота не растёт**: на ×10 шаг через завал
// длится четыре кадра, и качание, ускоренное вдесятеро, за них превращается в
// дрожь; ниже ×5 темп честный, пауза по-прежнему замораживает. Вдобавок под
// лапами лежит пятно (`wadeMark`) — статичная метка, читается с первого кадра.
// Пишем трансформ только бредущим и один раз при выходе из завала — грязный
// трансформ на каждого кота каждым кадром незачем (§12.84). `scale.x` не
// трогаем: это зеркало разворота (`c.face`).
const WADE_SPEED_CAP = 5;
function wadeUnit(c, deltaMS) {
  if (c.stepDrag > 0) {
    c.wadePhase += (deltaMS * Math.min(speed, WADE_SPEED_CAP)) / 220;
    const depth = Math.min(1, c.stepDrag / 3);
    c.body.rotation = Math.sin(c.wadePhase) * 0.3 * depth;
    c.body.scale.y = 1 - 0.16 * depth;
    if (!c.wading) c.wadeMark.visible = true;
    c.wading = true;
  } else if (c.wading) {
    c.body.rotation = 0;
    c.body.scale.y = 1;
    c.wadeMark.visible = false;
    c.wading = false;
  }
}

// Учитель у парты **объясняет** (§12.258): тело неторопливо покачивается из
// стороны в сторону, не подпрыгивая — прыжок читался суетой, а не рассказом. Темп тот же,
// что у стука и брода: по `speed` и не выше ×5, иначе на ×10 рассказ
// превращается в дрожь. Трансформ пишется только учащим и один раз на выходе.
// Радист у рации (§12.277) идёт тем же узлом, но тише — см. ниже.
const TEACH_SPEED_CAP = 5;
function teachUnit(c, deltaMS) {
  if (!(deltaMS > 0 && (c.teaching || c.onAir) && !c.wading && !c.down)) {
    if (c.swaying) {
      c.swaying = false;
      c.body.rotation = 0;
      // Заснувший прямо у парты лежит ниже — ту же поправку ставит `hammerUnit`.
      c.body.y = c.down ? TILE * 0.1 : 0;
    }
    return;
  }
  c.swaying = true;
  // Радист слушает эфир: качание вдвое медленнее и в два с половиной раза
  // мельче учительского — сидит, а не рассказывает.
  const [period, amp] = c.teaching ? [700, 0.1] : [1400, 0.04];
  c.teachPhase =
    (c.teachPhase ?? 0) +
    (deltaMS * Math.min(speed, TEACH_SPEED_CAP) * (c.teachRate ?? 1)) / period;
  c.body.rotation = Math.sin(c.teachPhase) * amp;
}

// Кот, дошедший до площадки, **стучит** по ней: тело кивает в сторону клетки
// работы, и на пике удара с неё сыплются искры (стройка) или крошки (снос).
// Клетку называет ядро (`work_x/work_y`), темп — тот же, что у бредущего:
// по `speed` и не выше ×5, иначе на ×10 кивок превращается в дрожь. Стройка —
// мягкая синусоида, снос — резкий удар и медленный замах. Трансформ пишется
// только стучащим и один раз на выходе; бредущий не стучит (он в пути).
const HAMMER_SPEED_CAP = 5;
function examinesAt(snap, x, y) {
  const def = tileDefAt(x, y);
  if (!def?.examine) return false;
  const bp = (snap.blueprints ?? []).find((b) => b.x === x && b.y === y);
  return !!bp && meta.palette[bp.tile]?.id === def.examine;
}
function hammerUnit(c, deltaMS) {
  const working = deltaMS > 0 && c.workX >= 0 && !c.wading && !c.down;
  if (!working) {
    if (c.hammering) {
      c.hammering = false;
      c.body.x = 0;
      c.body.y = c.down ? TILE * 0.1 : 0;
      if (!c.wading) c.body.scale.y = 1;
      c.arm.rotation = 0;
      c.hammer.visible = c.crowbar.visible = c.lens.visible = false;
    }
    return;
  }
  if (c.workExamine) return examineUnit(c, deltaMS);
  c.lens.visible = false;
  // `visible` — не грязный трансформ, писать его каждым кадром дёшево, а кот
  // может перейти со стройки на снос, не переставая стучать.
  c.hammer.visible = !c.workDemolish;
  c.crowbar.visible = c.workDemolish;
  c.hammering = true;
  const period = c.workDemolish ? 200 : 300;
  const before = c.hamPhase ?? 0;
  c.hamPhase = before + (deltaMS * Math.min(speed, HAMMER_SPEED_CAP)) / period;
  const t = c.hamPhase % 1;
  // `k` — вынос к клетке, 1 на ударе. Удар стоит на обороте фазы: там же
  // рождаются частицы.
  const k = c.workDemolish
    ? t < 0.8
      ? t / 0.8
      : 1 - (t - 0.8) / 0.2
    : (1 - Math.cos(2 * Math.PI * t)) / 2;
  const cx = (c.workX + 0.5) * TILE;
  const cy = (c.workY + 0.5) * TILE;
  const dx = Math.sign(cx - c.x);
  const dy = Math.sign(cy - c.y);
  // Машет передней рукой: отрицательный поворот выносит кисть вперёд (`+x`),
  // зеркало тела делает «вперёд» стороной клетки. Стройка — короткие удары
  // сверху, снос — замах из-за головы. Тело лишь чуть подаётся за рукой.
  const [raised, struck] = c.workDemolish ? [-2.9, -1.3] : [-2.0, -0.9];
  c.arm.rotation = raised + (struck - raised) * k;
  c.body.x = dx * 1.2 * k;
  c.body.y = dy * 1.2 * k;
  c.body.scale.y = 1 - (c.workDemolish ? 0.08 : 0.03) * k;
  if (Math.floor(c.hamPhase) !== Math.floor(before)) {
    // Частицы — у края клетки, обращённого к коту: туда и бьёт.
    spawnHit(cx - dx * TILE * 0.3, cy - dy * TILE * 0.3, c.workDemolish);
    // Слышно только тех, кого видно; панорама — по месту на экране.
    const at = c.getGlobalPosition();
    if (
      at.x >= 0 &&
      at.y >= 0 &&
      at.x <= app.screen.width &&
      at.y <= app.screen.height
    ) {
      play(c.workDemolish ? "crowbar" : "hammer", {
        pan: (at.x / app.screen.width) * 2 - 1,
      });
    }
  }
}

// Обследование (§12.379): кот держит лупу перед собой и медленно водит ею над
// клеткой, подаваясь к ней телом; время от времени в стекле вспыхивает блик,
// а с руины поднимается искорка «заметил». Ни удара, ни звука — это не работа
// руками, а взгляд. Темп и потолок скорости — те же, что у стука.
function examineUnit(c, deltaMS) {
  c.hammer.visible = c.crowbar.visible = false;
  c.lens.visible = true;
  c.hammering = true;
  const before = c.hamPhase ?? 0;
  c.hamPhase = before + (deltaMS * Math.min(speed, HAMMER_SPEED_CAP)) / 1400;
  const t = c.hamPhase % 1;
  const sweep = Math.sin(2 * Math.PI * t);
  const lean = 0.6 + 0.4 * Math.sin(4 * Math.PI * t + 1);
  const cx = (c.workX + 0.5) * TILE;
  const cy = (c.workY + 0.5) * TILE;
  const dx = Math.sign(cx - c.x);
  const dy = Math.sign(cy - c.y);
  // Рука вытянута вперёд и плавно ходит вверх-вниз: лупа скользит по клетке.
  c.arm.rotation = -1.55 + 0.35 * sweep;
  c.body.x = dx * 1.6 * lean;
  c.body.y = dy * 1.6 * lean + Math.abs(sweep) * 0.4;
  c.body.scale.y = 1 - 0.04 * lean;
  // Дважды за проход — на краях, где взгляд задерживается.
  const half = Math.floor(c.hamPhase * 2);
  if (half !== Math.floor(before * 2)) {
    addSpark({
      kind: "glint",
      x: cx + (Math.random() - 0.5) * TILE * 0.6,
      y: cy + (Math.random() - 0.5) * TILE * 0.6,
      vx: 0,
      vy: -0.008,
      g: 0,
      life: 700,
      max: 700,
      size: 2 + Math.random() * 1.2,
      color: 0xbfe6ff,
    });
  }
}

// Частицы: простые записи в массиве, рисуются одним `sparkGfx`. Случайность
// здесь законна — это вид, а не мир (инвариант 2 про ядро). Время — `speed`,
// как у доли тика: на паузе искры висят в воздухе вместе с котами.
const sparks = [];
const SPARKS_MAX = 240;
function addSpark(p) {
  if (sparks.length >= SPARKS_MAX) sparks.shift();
  sparks.push(p);
}
function spawnHit(x, y, demolish) {
  const n = demolish ? 4 : 3;
  for (let i = 0; i < n; i++) {
    addSpark(
      demolish
        ? {
            kind: "chip",
            x,
            y,
            vx: (Math.random() - 0.5) * 0.16,
            vy: -0.05 - Math.random() * 0.06,
            g: 0.0005,
            life: 450,
            max: 450,
            size: 1.5 + Math.random() * 1.5,
            color: 0x8a8f9a,
          }
        : {
            kind: "spark",
            x,
            y,
            vx: (Math.random() - 0.5) * 0.08,
            vy: -0.05 - Math.random() * 0.06,
            g: 0.0001,
            life: 380,
            max: 380,
            size: 1.2 + Math.random(),
            color: COLORS.scrap,
          },
    );
  }
}
// Клетка достроена или снесена: облачко пыли. Сравниваем карту с прошлой;
// много изменившихся разом — это загрузка или новая партия, а не работа.
function puffChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length || !meta) return;
  const W = meta.width;
  const changed = [];
  for (let i = 0; i < next.length; i++) {
    if (prev[i] !== next[i]) changed.push(i);
    if (changed.length > 12) return;
  }
  if (changed.length) play("puff");
  for (const i of changed) {
    const x = ((i % W) + 0.5) * TILE;
    const y = (Math.floor(i / W) + 0.5) * TILE;
    for (let j = 0; j < 7; j++) {
      const a = (j / 7) * Math.PI * 2 + Math.random() * 0.5;
      addSpark({
        kind: "dust",
        x,
        y,
        vx: Math.cos(a) * 0.035,
        vy: Math.sin(a) * 0.035 - 0.01,
        g: 0,
        life: 550,
        max: 550,
        size: 3 + Math.random() * 2,
        color: 0xa8a49a,
      });
    }
  }
}
// Портал (§12.372). Время — настенное, а не тики: это заставка партии, и
// на паузе она доигрывает, а на ×10 не проскакивает за кадр. Взводится на
// `ready`, запускается первым снимком, если мир свежий (тик у нуля), — у
// поднятой из сохранения партии портала нет.
// Кот **вываливается** из портала: падает, кувыркаясь на бок, лежит, пока
// кольцо схлопывается за ним, и только потом встаёт и отряхивается.
// Пауза перед порталом (§12.403): партия начинается тишиной над заваленной
// комнатой, и только потом в груде загорается кольцо. Отсчёт идёт с минуса,
// поэтому остальные отметки ниже не сдвигаются.
const PORTAL_DELAY = 1500;
const PORTAL_OPEN = 900; // кольцо раскрылось — кот вываливается, завал рассыпается
const PORTAL_CLEAR = 1150; // от завала под порталом не осталось ничего
const PORTAL_LAND = 1250; // упал на бок
const PORTAL_SHUT = 1500; // кольцо начинает схлопываться
const PORTAL_GONE = 2200; // кольца нет
const PORTAL_RISE = 2400; // кот начинает вставать
const PORTAL_UP = 2900; // встал — отряхивается
const PORTAL_END = 3150;
let portalArmed = false;
let portal = null; // { id, x, y, t, out }
function startPortal(snap) {
  portalArmed = false;
  const e = snap.entities?.[0];
  if (!e || snap.tick > 2) return;
  portal = {
    id: e.id,
    x: (e.x + 0.5) * TILE,
    y: (e.y + 0.5) * TILE,
    t: -PORTAL_DELAY,
    out: false,
    landed: false,
    gone: false,
    // Бок, на который упадёт, — случайный, как у спящего (это вид).
    side: Math.random() < 0.5 ? -1 : 1,
  };
  // Завал на клетке портала (§12.403): тот же рисунок, что у настоящего
  // завала вокруг, — плоский или коробками 3/4.
  const g = portalRubbleGfx;
  g.clear();
  g.alpha = 1;
  const n = cellNoise(e.x, e.y);
  if (view34) {
    obliqueProp(g, "rubble", e.x, e.y, 0, n, { T: TILE, shade, tileDefAt });
  } else {
    drawFurniture(g, "rubble", e.x, e.y, 0, n);
  }
}
// Завал разлетается крошкой и оседает пылью (§12.403).
function portalCrumble(x, y) {
  const stones = [0x6b6052, 0x7d7262, 0x5a5145, 0x8a7f6c];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const v = 0.04 + Math.random() * 0.05;
    addSpark({
      kind: "chip",
      x: x + (Math.random() - 0.5) * TILE * 0.5,
      y: y + (Math.random() - 0.5) * TILE * 0.5,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 0.04,
      g: 0.0004,
      life: 650,
      max: 650,
      size: 2 + Math.random() * 2.5,
      color: stones[i % 4],
    });
  }
  portalDust(x, y);
}
// Сколько кота уже видно: до раскрытия кольца — нисколько, потом проявляется.
function portalVeil(id) {
  if (!portal || portal.id !== id) return 1;
  return Math.max(0, Math.min(1, (portal.t - PORTAL_OPEN) / 150));
}
// Поза тела во время портала: падение с кувырком, лёжка, подъём, встряска.
// Пишет только `body` (поворот, сдвиг, сжатие), `scale.x` — разворот кота —
// не трогает. Прочие анимации пишут те же поля только на переходах, так что
// после портала всё возвращается в ноль одной записью.
function portalPose(c, t, side) {
  const lie = TILE * 0.1;
  const ease = (k) => 1 - (1 - k) ** 3;
  let rot = 0;
  let dy = 0;
  let sy = 1;
  if (t < PORTAL_LAND) {
    const k = Math.max(0, (t - PORTAL_OPEN) / (PORTAL_LAND - PORTAL_OPEN));
    dy = lie - TILE * 0.6 * (1 - k * k); // падает с ускорением
    rot = side * (Math.PI / 2) * (0.2 + 0.8 * k); // и заваливается на бок
  } else if (t < PORTAL_RISE) {
    const k = (t - PORTAL_LAND) / 180;
    dy = lie - (k < 1 ? Math.sin(Math.PI * k) * TILE * 0.08 : 0); // отскок
    rot = side * (Math.PI / 2);
  } else if (t < PORTAL_UP) {
    const k = ease((t - PORTAL_RISE) / (PORTAL_UP - PORTAL_RISE));
    rot = side * (Math.PI / 2) * (1 - k);
    dy = lie * (1 - k);
    sy = 1 - 0.14 * Math.sin(Math.PI * k);
  } else {
    const k = (t - PORTAL_UP) / (PORTAL_END - PORTAL_UP);
    rot = Math.sin((t - PORTAL_UP) * 0.06) * 0.14 * (1 - k); // отряхивается
  }
  c.body.rotation = rot;
  c.body.y = dy;
  c.body.scale.y = sy;
}
function portalDust(x, y) {
  for (let j = 0; j < 8; j++) {
    const a = (j / 8) * Math.PI * 2 + Math.random() * 0.5;
    addSpark({
      kind: "dust",
      x,
      y: y + TILE * 0.2,
      vx: Math.cos(a) * 0.03,
      vy: Math.sin(a) * 0.015 - 0.008,
      g: 0,
      life: 600,
      max: 600,
      size: 2.5 + Math.random() * 2,
      color: 0xa8a49a,
    });
  }
}
function portalBurst(x, y, n, speed0) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const v = speed0 * (0.6 + Math.random() * 0.6);
    addSpark({
      kind: "spark",
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      g: 0,
      life: 700,
      max: 700,
      size: 1.2 + Math.random() * 1.4,
      color: [0xb59cff, 0xd9ccff, 0x8a6cff][i % 3],
    });
  }
}
function stepPortal(deltaMS) {
  if (!portal) return;
  const p = portal;
  p.t += deltaMS;
  const c = units.get(p.id);
  if (!p.out && p.t >= PORTAL_OPEN) {
    p.out = true;
    portalBurst(p.x, p.y, 18, 0.06);
    portalCrumble(p.x, p.y);
    play("portal");
  }
  // Завал гаснет за четверть секунды после раскрытия (§12.403).
  portalRubbleGfx.alpha =
    p.t < PORTAL_OPEN
      ? 1
      : Math.max(0, 1 - (p.t - PORTAL_OPEN) / (PORTAL_CLEAR - PORTAL_OPEN));
  if (!p.landed && p.t >= PORTAL_LAND) {
    p.landed = true;
    portalDust(p.x, p.y);
    play("puff");
  }
  if (!p.gone && p.t >= PORTAL_GONE) {
    p.gone = true;
    portalBurst(p.x, p.y, 10, 0.03);
  }
  const g = portalGfx;
  g.clear();
  if (p.t >= PORTAL_END) {
    portal = null;
    portalRubbleGfx.clear();
    if (c) {
      c.alpha = c.down ? 0.55 : 1;
      c.body.rotation = 0;
      c.body.y = c.down ? TILE * 0.1 : 0;
      c.body.scale.y = 1;
      // Если ядро уже уложило кота, пусть снимок положит его своим боком.
      c.down = false;
    }
    return;
  }
  if (c) {
    c.alpha = portalVeil(p.id);
    if (p.t >= PORTAL_OPEN) portalPose(c, p.t, p.side);
  }
  const ease = (k) => 1 - (1 - k) ** 3;
  const R = TILE * 0.62;
  const open = ease(Math.min(1, p.t / PORTAL_OPEN));
  const shut =
    p.t > PORTAL_SHUT
      ? ease(Math.min(1, (p.t - PORTAL_SHUT) / (PORTAL_GONE - PORTAL_SHUT)))
      : 0;
  const r = R * open * (1 - shut);
  if (r < 0.5) return;
  const { x, y } = p;
  const spin = p.t * 0.005;
  const pulse = 0.85 + 0.15 * Math.sin(p.t * 0.012);
  g.circle(x, y, r * 1.35).fill({ color: 0x8a6cff, alpha: 0.12 * pulse });
  g.circle(x, y, r).fill({ color: 0x241a46, alpha: 0.85 });
  g.circle(x, y, r).stroke({ color: 0xb59cff, width: 2.2, alpha: 0.9 });
  // Вихрь: три дуги, закрученные к центру.
  for (let i = 0; i < 3; i++) {
    for (const [k, w, a] of [
      [0.78, 1.6, 0.75],
      [0.5, 1.3, 0.6],
    ]) {
      const a0 = spin * (k > 0.6 ? 1 : -1.4) + (i * Math.PI * 2) / 3;
      const rr = r * k;
      g.moveTo(x + Math.cos(a0) * rr, y + Math.sin(a0) * rr)
        .arc(x, y, rr, a0, a0 + 1.6)
        .stroke({ color: 0xd9ccff, width: w, alpha: a });
    }
  }
  g.circle(x, y, r * 0.22 * pulse).fill({ color: 0xf0eaff, alpha: 0.8 });
}

let sparksDrawn = false;
function stepSparks(deltaMS) {
  if (!sparks.length) {
    if (sparksDrawn) sparkGfx.clear();
    sparksDrawn = false;
    return;
  }
  const dt = deltaMS * Math.min(speed, HAMMER_SPEED_CAP);
  const g = sparkGfx;
  g.clear();
  let w = 0;
  for (const p of sparks) {
    p.life -= dt;
    if (p.life <= 0) continue;
    p.vy += p.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const f = p.life / p.max;
    if (p.kind === "glint") {
      // Блик — четырёхлучевая звёздочка, разгорается и гаснет.
      const a = Math.sin(Math.PI * f);
      const s = p.size * (0.6 + 0.6 * a);
      g.moveTo(p.x - s, p.y)
        .lineTo(p.x + s, p.y)
        .moveTo(p.x, p.y - s)
        .lineTo(p.x, p.y + s)
        .stroke({ color: p.color, width: 1, alpha: a });
      g.circle(p.x, p.y, s * 0.3).fill({ color: 0xffffff, alpha: a });
    } else if (p.kind === "dust") {
      g.circle(p.x, p.y, p.size * (1.8 - f)).fill({
        color: p.color,
        alpha: 0.35 * f,
      });
    } else if (p.kind === "chip") {
      g.rect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size).fill({
        color: p.color,
        alpha: f,
      });
    } else {
      g.circle(p.x, p.y, p.size).fill({ color: p.color, alpha: f });
    }
    sparks[w++] = p;
  }
  sparks.length = w;
  sparksDrawn = true;
}

function updateSelectionOverlay() {
  // Кольцо — ребёнок узла кота (§12.140), поэтому оно едет с ним само, а здесь
  // остаётся только зажечь нужные. Ушедший на вылазку гаснет вместе со всем
  // узлом (`c.visible`), но из выбора не выпадает: вернётся — зажжётся снова.
  const chosen = new Set(selectedUnits);
  for (const [id, c] of units) c.selectRing.visible = chosen.has(id);

  const last = selectedUnits[selectedUnits.length - 1];
  const so = last ? orders.get(last) : null;
  if (so) {
    orderMarker.visible = true;
    orderMarker.x = so.x * TILE + TILE / 2;
    orderMarker.y = so.y * TILE + TILE / 2;
  } else {
    orderMarker.visible = false;
  }

  drawCellMarker();
}

// Уголки вокруг осмотренной клетки (§12.58). Взведённая — тем же зелёным, что
// кольца выбора и метка цели: «сюда пойдут» на карте и в панели обязано быть
// одной краской, иначе второй шаг приказа приходится угадывать.
function drawCellMarker() {
  cellMarker.clear();
  if (!selectedCell) return;
  const x = selectedCell.x * TILE;
  const y = selectedCell.y * TILE;
  const armed = cellIsArmed();
  const arm = TILE * 0.3; // длина уголка
  const p = 1.5; // отступ внутрь, чтобы уголки не сливались с сеткой
  for (const [cx, cy, dx, dy] of [
    [x + p, y + p, 1, 1],
    [x + TILE - p, y + p, -1, 1],
    [x + p, y + TILE - p, 1, -1],
    [x + TILE - p, y + TILE - p, -1, -1],
  ]) {
    cellMarker
      .moveTo(cx + dx * arm, cy)
      .lineTo(cx, cy)
      .lineTo(cx, cy + dy * arm);
  }
  cellMarker.stroke({
    color: armed ? COLORS.select : COLORS.cell,
    width: 2,
    alpha: armed ? 0.95 : 0.75,
  });
}

// Чем кот занят — словами. Ключ считает ядро (`Busy::job`), текст живёт здесь,
// как подписи тайлов и навыков: симуляция знает задачи, а не язык (§12.41).
//
// У каждой задачи две формулировки — «идёт» и «делает», и различает их маршрут.
// Без этого панель врала бы ровно в тот момент, когда игрок в неё смотрит:
// «лечит раненого» о коте, который только вышел с другого конца базы.
// Пояснения к занятию, которые сама строка не несёт (§12.328): ключ — `e.job`.
const JOB_TIPS = {
  nap: "Выспался и добирает бодрость, пока нечем заняться: поднимется на первую же работу или приказ",
};

// Занятия, которые говорят о самом отряде, — их строка штаба не прячет (§12.332).
const SQUAD_JOBS = new Set(["squad", "brief", "equip", "relay"]);

// Вылазка, которую кот сейчас собирает: боец — по составу, радист — по столу
// своей приписки (§12.285).
function squadMissionOf(e) {
  return (lastSnap?.missions ?? []).find(
    (m) =>
      (m.squad ?? []).includes(e.id) ||
      (e.job === "brief" && m.x === e.post_x && m.y === e.post_y),
  );
}

function jobLabel(e) {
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
    case "relay":
      return going ? "идёт к рации" : "держит связь с группой";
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

// Панель выбранного кота. Навык растёт молча, и это единственное место, где
// рост виден игроку (§12.17): уровень, полоска до следующего, лапы и перки.
function renderCatPanel(entities) {
  const last = selectedUnits[selectedUnits.length - 1];
  const e = last ? entities.find((u) => u.id === last) : null;
  if (!e || !meta) {
    catEl.hidden = true;
    return;
  }
  const defs = meta.skills ?? [];
  // В каком отряде кот — той же строкой, что и имя: приписка к гаражу
  // переживает вылазку (§12.61), то есть это свойство кота, а не его занятие.
  // Ведёт она в штаб этого гаража — дословно строка «Отряд N» в панели отрядов
  // (§12.169): там же и состав, и прогноз, и причина отказа словом.
  const crew = nodeNameAt(e.crew_x, e.crew_y);
  const parts = [
    '<div class="cat-head">' +
      portraitHtml(e.sprite) +
      `<div class="cat-name">${esc(e.id)}` +
      (crew
        ? ` · <span class="raid-open raid-link" data-x="${e.crew_x}" data-y="${e.crew_y}">${esc(crew)}</span>`
        : "") +
      "</div></div>",
  ];
  if (selectedUnits.length > 1) {
    parts.push(
      `<div class="cat-sub">выбрано ${selectedUnits.length}: ${selectedUnits.map(esc).join(" · ")}</div>`,
    );
  }
  // Занятие — первой строкой и до всех шкал: «чем он вообще занят» игрок
  // спрашивает раньше, чем «сколько у него бодрости». Застрявший объясняется
  // здесь же: `stuck` — состояние легальное, но кот из него сам не выйдет.
  const job = e.stuck ? "не может дойти" : jobLabel(e);
  const jobTip = !e.stuck && JOB_TIPS[e.job];
  if (job)
    parts.push(
      `<div class="cat-job${e.stuck ? " stuck" : ""}"${jobTip ? ` data-tip="${esc(jobTip)}"` : ""}>${job}</div>`,
    );
  // Врождённое — до навыков: оно объясняет их пределы, а не наоборот (§12.42).
  // Опыт кот доберёт работой, а эти числа даны ему навсегда, и ровно поэтому
  // коты остаются разными после того, как бригада выработалась.
  // Врождённое и перки — **одной строкой**: и то и другое дано коту навсегда,
  // и стоят они до навыков, потому что объясняют их пределы, а не наоборот
  // (§12.42). Опыт кот доберёт работой, а эти числа даны ему при рождении —
  // ровно поэтому коты остаются разными после того, как бригада выработалась.
  const born = (meta.stats ?? [])
    .map((st, i) => `${esc(st.label || st.id)} ${e.stats?.[i] ?? 0}`)
    .concat((e.perks ?? []).map((id) => esc(perkLabel(id))));
  if (born.length) parts.push(`<div class="cat-sub">${born.join(" · ")}</div>`);
  // **Один** навык, тот, что растёт сейчас, — а не список из шести полосок, в
  // котором единственная движущаяся тонет. Какой именно, решает ядро
  // (`training`): вывести домен из занятия в JS нельзя — у учёбы он приходит из
  // приписки, а лечение растит «Медицину», а не домен пациента (инвариант 14).
  //
  // Строка **не исчезает**, когда рост встал: она приглушается и говорит об
  // этом словом. Исчезай она — соседи по колонке прыгали бы дважды за каждую
  // ходку кота к месту работы, ровно как §12.172 ругает пропадающую полоску.
  // Полный список навыков и потолки живут в «Личном деле».
  const inner =
    e.training >= 0 && defs[e.training]
      ? skillBlock(
          e,
          defs[e.training],
          e.training,
          e.training_now ? undefined : "сейчас не растёт",
          true,
        )
      : "";
  if (inner) {
    parts.push(
      `<div class="cat-skill${e.training_now ? "" : " quiet"}">${inner}</div>`,
    );
  } else {
    // Кот ещё ни за что не брался — говорим это словом (§12.53). Пустое место
    // там, где у соседа полоска, читается как «навыков у него нет», хотя правда
    // ровно обратная: они есть, просто нулевые, и все они в «Личном деле».
    parts.push(
      '<div class="cat-sub">ещё ни за что не брался — навыки в деле</div>',
    );
  }

  // Шкалы — только просевшие (§12.53); в «Личном деле» те же, но все (§12.341).
  parts.push(...needBars(e, false));
  // Пленный — тоже «нет на базе», но по таймеру он не вернётся: за ним надо
  // сходить. Разные слова здесь — это разные решения игрока (§12.40).
  if (e.captive)
    parts.push('<div class="cat-sub">в плену: нужна вылазка за своим</div>');
  else if (e.away) parts.push('<div class="cat-sub">на вылазке</div>');
  // Надетое и лапы — состояние, а не история, поэтому остаются здесь и
  // дублируются в «Личном деле» намеренно. Оба выражения общие с ним.
  parts.push(`<div class="cat-sub">${gearLine(e)}</div>`);
  parts.push(`<div class="cat-sub">${pawsLine(e)}</div>`);
  // Дверь в «Личное дело» — осмотр, а не команда (§12.57), и потому мимо
  // `sendAction`. Панель переписывается `innerHTML` каждым кадром, значит
  // слушатель у кнопки только делегированный (`onPanelClick`, §12.84).
  parts.push(
    `<button class="tool cat-file" data-key="file@${esc(e.id)}" data-id="${esc(e.id)}"><span>Личное дело</span></button>`,
  );
  catEl.innerHTML = parts.join("");
  catEl.hidden = false;
}

// Роль клетки словами: чем она полезна сверх цвета. Свойства тайла — та самая
// схема «комната значит что-то сверх цвета» (§12.35), и все девять приезжают в
// `meta.palette` целиком, так что второго списка в ядре заводить не пришлось.
// Завал (§12.381, §12.418): простой и с находкой под ним (`veiled`). Одно
// выражение на панель и подсказку у курсора.
function isRubble(def) {
  return def?.id === "rubble" || !!def?.veiled;
}

function tileRoles(def) {
  if (!def) return [];
  const roles = [];
  // Склада в списке нет намеренно: о нём говорит полоска «Занято N / C», и
  // тайл, который и назван «Склад», не должен трижды повторять это слово.
  if (def.rest > 0) roles.push("лежанка");
  if (def.heal > 0) roles.push("койка лазарета");
  if (def.gate) roles.push("шлюз: отсюда уходят на вылазку");
  // У стола брифинга роль не пишется: её называет само имя тайла в заголовке.
  // Парты в списке нет (§12.80): «учит «Наука»» повторяла бы заголовок
  // карточки ниже («Наука · sp2 — 25 %»), а у свободной парты домен называет
  // сама строка «свободна». Роль пишется там, где о клетке больше сказать
  // нечего, — у парты есть своя карточка.
  // Лаборатории нет по тому же доводу, что парты (§12.233): у неё своя
  // карточка, и тема в её заголовке уже говорит, что это за клетка.
  if (def.shop) roles.push("мастерская");
  // Поста в списке нет (§12.81): «торговый пост» — это заголовок панели слово в
  // слово, то есть строка, которая не добавляет к имени ничего. Правило «за
  // ячейкой не работают, к ней возят» ушло туда же: оно одинаково у всех постов
  // навсегда, а панель говорит о том, что в **этой** ячейке сейчас.
  // Узла в списке нет по той же причине, что и склада (§12.80): тайл назван
  // «Узел связи», а «держит одну вылазку» — правило, которое ниже повторяла
  // строка про слоты. Что делает **эта** рация, говорит её собственная строка.
  // Строка общая на **все** непроходимые тайлы — стеллаж, столы парты,
  // лаборатории и места брифинга, — поэтому имени тайла в ней нет: оно стоит
  // заголовком. «Пройти можно» с §12.142 неправда: клетку обходят.
  // У завала строки нет (§12.431): «её обходят» отвечала на вопрос, которого
  // игрок не задавал, и стояла над единственным делом клетки — «Разобрать».
  if (def.solid && !isRubble(def))
    roles.push("на клетку не встать — её обходят");
  return roles;
}

// Раздел тулбара, к которому относится клетка (§12.55): игрок попадает откуда
// надо куда надо, а **управление остаётся в одном месте**. Сейчас таких клеток
// не осталось ни одной — и парта, и рация, и гараж отвечают своей панелью, —
// но правило живёт: раздел раскрывается рядом с панелью, а окно её накрыло бы.
//
// Пост, склад и — с §12.105 — мастерская сюда не входят вовсе, и это **не**
// «ведут в окно» (§12.101). Раздел тулбара раскрывается **рядом** с панелью
// клетки, а модальное окно накрывает и карту, и саму панель — то есть стирает
// ровно тот ответ, за которым игрок кликал. Клик по клетке отвечает «что
// здесь», и точка; склад открывают кнопкой в тулбаре и фишками в шапке.
//
// Мастерская потеряла свой раздел не потому, что он уехал в окно, а потому, что
// его больше нет: заказ живёт в строке предмета (§12.105). Клетка от этого не
// онемела — `craftCell` в панели говорит, что за заказ тут стоит, докуда дошёл,
// кто за ним и как его отменить. Это ровно тот же исход, что у склада и поста
// после §12.101: на «что здесь» отвечает панель, а не раздел.
//
// До §12.100 пост открывал рынок **первой** фракции — наугад, потому что пост
// это лицензия, а не прилавок, и «чья эта клетка» ответа не имеет. Разделов
// рынка больше нет, так что открывать по посту нечего, и это правильно: что в
// **этой** ячейке лежит и докуда дошло, говорит `dealCell` в панели.
//
// Кнопки «заказать здесь» на самой клетке при этом не появилось и с §12.105, и
// это не осторожность. Ядро не адресует работу месту: ячейку заказу выбирает
// `spare_shop_cell`, а игрок размечает работу и не выбирает исполнителя
// (§12.16). Такая кнопка обещала бы адресность, которой нет, — и с двумя
// мастерскими врала бы через раз. Адресация понадобится тогда, когда станки
// перестанут быть взаимозаменяемыми (тиры по скорости или свои рецепты) — вот
// тогда и вернуться.
function cellSection(def) {
  if (!def) return null;
  // Лаборатории здесь больше нет с §12.118: раздела «Наука» не существует, а
  // модал по клику на карте не открывается никогда (§12.101) — он накрыл бы и
  // карту, и саму панель клетки, то есть стёр бы ответ на вопрос, которым его
  // и вызвали. Клетка от этого не онемела: `cellWork` говорит, какая тема тут
  // идёт и кто за ней, — тот же исход, что у станка после §12.105.
  // Парты здесь нет с §12.147: раздела «Обучение» не существует. Отправляют за
  // неё кликом по самой клетке (§12.85), а отменяет решение кнопка в её же
  // панели (`deskCell`) — дословно то, что §12.105 сделала со станком.
  // Рации здесь больше нет с §12.152: отряда на ней не осталось, а раздел
  // «Вылазки» — это список отрядов. Клетка от этого не онемела — `cellWork`
  // говорит, кто дежурит и что даёт связь, — то есть исход ровно тот же, что у
  // станка после §12.105 и у лаборатории после §12.118.
  // Гаража здесь нет с тех пор, как «Вылазки» стали дверью, а не разделом:
  // раскрывать нечего, а модал по клику на карте не открывается никогда
  // (§12.101) — он накрыл бы и карту, и саму панель клетки. Клетка от этого не
  // онемела: панель говорит номер отряда, состав и чем гараж занят, а дорога в
  // штаб — кнопка «Вылазки» в тулбаре; тот же исход, что у станка (§12.105) и
  // у лаборатории (§12.118).
  return null;
}

// Панель клетки (§12.58). Клетка была единственным, о чём игрок не мог спросить:
// кот объясняется карточкой, вылазка и заказ — своими панелями, а «что тут
// лежит», «сколько ещё влезет» и «почему тут ничего не строится» читалось только
// по трём чипсам на карте.
//
// Ядру она ничего не стоила: и кучи, и площадки, и свойства тайлов уже ехали в
// снапшоте — панель их только складывает. Считать что-нибудь сверх этого ей
// нельзя (§12.26): «чем можно платить» и «сколько влезет» — правила, и живут они
// в одном месте с `plan_spend` и `less_incoming`.
function renderCellPanel(snap) {
  if (!selectedCell || !meta || !mapCells) {
    cellEl.hidden = true;
    return;
  }
  const { x, y } = selectedCell;
  const tile = mapCells[y * meta.width + x];
  const def = tile >= 0 ? meta.palette[tile] : null;
  const name = def ? def.label || def.id : "Пустота";
  const parts = [
    // Значок «i» в справочник (§12.204). Панель клетки отвечает на «что тут
    // сейчас», а «что это вообще за комната» — вопрос к статье, и это
    // **дверь, а не решение**, поэтому §12.80 к ней не применим: открыть окно
    // ничего не стоит и отменяется закрытием (прецедент — «Назначить» у ящика,
    // §12.195). §12.101 цел: модал открывает не клик по карте, а кнопка в уже
    // открытой панели — жест второй и осознанный.
    //
    // ⚠️ **Стоит он перед именем, а не после** (§12.218): значок один и тот же
    // на все шесть мест, и в конце строки его место плавало — за именем, за
    // ценой, за координатами, — то есть глазами его каждый раз искали заново.
    `<div class="cat-name">${def ? wikiMark(`tile:${def.id}`) : ""}` +
      `${esc(name)} <span class="cell-at">${x}, ${y}</span></div>`,
  ];

  // Что случится по второму клику — до всего остального: приказ двухшаговый, и
  // невидимый второй шаг читается как «клик не сработал» (§4.4). На клетке с
  // ролью он значит не «пойдут», а саму роль (§12.85): обещать «пойдут» там, где
  // кот сядет учиться, — это то же молчание, только вслух.
  // ...но не тогда, когда второй клик уже ничего не изменит: кот приписан к
  // этой самой парте или к этой самой рации. Зелёная рамка это обещание
  // перемены, и стоять она обязана только там, где перемена будет (§12.85).
  // Про уже приписанного панель говорит строкой ниже — тускло, как факт.
  //
  // На непроходимую клетку приказ ядро не примет вовсе (`set_target` сверяет
  // `walkable`), и зелёная рамка «пойдут» обещала бы то, чего не будет. Своей
  // строки отказа тут нет: причину словом уже говорит роль клетки ниже («на
  // клетку не встать»), и вторая такая же читалась бы эхом.
  const hand = handOnCell();
  if (hand && HAND_DOORS[hand]) {
    // Дверь в штаб (§12.349): что откроется, названо до клика.
    parts.push(
      `<div class="cell-armed">ещё клик сюда — откроется: ${HAND_DOORS[hand]}</div>`,
    );
  } else if (hand && HAND_WORDS[hand]) {
    parts.push(
      `<div class="cell-armed">ещё клик сюда — ${selectedUnits
        .map(esc)
        .join(" · ")}: ${HAND_WORDS[hand]}</div>`,
    );
  } else if (hand && HAND_REFUSALS[hand]) {
    parts.push(`<div class="cell-refuse">${HAND_REFUSALS[hand]}</div>`);
  } else if (cellIsArmed() && def?.solid) {
    // обещать нечего
  } else if (cellIsArmed() && !alreadyHere(def, x, y)) {
    const who = selectedUnits.map(esc).join(" · ");
    // Кто сядет за парты, а кто просто пойдёт (§12.287): у большой парты мест
    // три, и лишним выбранным клик остаётся приказом.
    const pupils = deskWelcomes(def, x, y);
    const walkers = selectedUnits.filter((id) => !pupils.includes(id));
    parts.push(
      `<div class="cell-armed">ещё клик сюда — ${
        pupils.length
          ? `сядут учиться ${deskLabels(def)}: ${pupils.map(esc).join(" · ")}${
              walkers.length ? `; пойдут: ${walkers.map(esc).join(" · ")}` : ""
            }`
          : def?.relay && selectedUnits.length === 1
            ? `${who} сядет на связь, когда отсюда уйдёт отряд`
            : `пойдут: ${who}`
      }</div>`,
    );
  }
  // Строки «ещё клик — снять выделение» нет (§12.431): повторный клик снимает
  // выбор и без неё, а зелёная рамка под главной кнопкой клетки спорила с ней
  // за взгляд. Жесту игрок учится сам.

  // Про уже посланного панель говорит фактом — тускло, как про приписанного.
  // Отдельной строки «придёт сюда сам» у парты здесь больше нет (§12.147): о
  // приписке говорит карточка `deskCell` ниже, и там же стоит её отмена, —
  // две строки об одном коте подряд читались как две разные новости.
  // Молчать вместо обещания нельзя: пропавшая рамка читается как «клик не
  // сработал» ровно так же, как её отсутствие на первом шаге (§4.4). Поэтому
  // про уже посланного панель говорит фактом — тускло, как про приписанного.
  if (selectedUnits.length === 1) {
    const cat = (lastSnap?.entities ?? []).find(
      (e) => e.id === selectedUnits[0],
    );
    if (
      cat &&
      cat.order_x === x &&
      cat.order_y === y &&
      !(cat.x === x && cat.y === y)
    ) {
      parts.push(`<div class="cat-sub">${esc(cat.id)} уже идёт сюда</div>`);
    }
  }

  if (!def) {
    parts.push('<div class="cat-sub">непроходима: коты её не пересекут</div>');
  } else {
    const roles = tileRoles(def);
    if (roles.length)
      parts.push(`<div class="cat-sub">${roles.join(" · ")}</div>`);
  }

  // Кучи на клетке — то, ради чего панель и заводилась. Разных типов на одной
  // клетке лежит сколько угодно, и сливаться они не должны (§12.21).
  const piles = (snap.stacks ?? []).filter((s) => s.x === x && s.y === y);
  const held = piles.reduce((sum, s) => sum + s.count, 0);
  // Ёмкость считает **штуки** независимо от типа (§12.21), поэтому сумма
  // законна. Но это «лежит столько», а не «свободно столько»: свободное место
  // ядро считает с поправкой на груз в пути (`less_incoming`), и обещать его
  // панель не вправе.
  if (def?.capacity > 0) {
    const pct = Math.min(100, Math.round((held / def.capacity) * 100));
    parts.push(
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>Занято</span><b>${held} / ${def.capacity}</b></div>` +
        `<div class="bar"><i style="width:${pct}%"></i></div>` +
        "</div>",
    );
  }
  if (piles.length) {
    const chips = piles
      .map(
        (s) => `${itemGlyph(s.item)}` + `${esc(itemLabel(s.item))} ${s.count}`,
      )
      .join(" · ");
    parts.push(`<div class="cat-sub">${chips}</div>`);
    // Пометка «на склад» объясняет, почему за кучей кто-то придёт, и с §12.95
    // она же единственное решение об этой клетке — поэтому стоит здесь
    // кнопкой, а не строкой: разметка рамкой была режимом ввода, который
    // держал на прицеле каждый клик по карте ради жеста в одну клетку.
    //
    // Но кнопка появляется, только когда решение и правда за игроком (§12.96).
    // Решает за него ядро в двух случаях, и оба сводятся к `mark_loose_scrap`:
    // на складской клетке пометка снимается **всегда** (лежащее в складе уже
    // дома), а вне склада при «Убирать сам» — ставится всегда. Кнопка там
    // отработала бы ровно один тик и вернулась обратно: не отказ, а качели,
    // которые игрок прочтёт как поломку. Остаётся факт строкой.
    const marked = piles.some((s) => s.marked);
    // Уборка идёт сама, только когда тема изучена (§12.401): до неё кнопка
    // пометки стоит у каждой кучи вне склада — это и есть ручная уборка.
    const auto = def?.capacity > 0 || (autoTidy && autoOpen.tidy);
    // Почему куча не едет — словом (§12.53, §12.303): считает ядро (`pile_why`).
    const pileWhy =
      lastHand?.key === handAimKey() ? PILE_WHY[lastHand.why] : null;
    if (pileWhy) parts.push(`<div class="cat-sub">${pileWhy}</div>`);
    if (auto) {
      if (marked) parts.push('<div class="cat-sub">помечено на склад</div>');
    } else {
      parts.push(
        `<button class="tool store-mark${marked ? " on" : ""}" data-key="store@${x}, ${y}"` +
          ` data-x="${x}" data-y="${y}">` +
          (marked ? "✓ помечено на склад" : "Пометить на склад") +
          "</button>",
      );
    }
  } else if (def?.capacity > 0) {
    // «Пусто» пишется только там, где что-то могло бы лежать (§12.80): на полу,
    // за партой и у рации куч не бывает вовсе, и отсутствие того, чего тут не
    // держат, — это строка ни о чём. У склада и стеллажа она осмысленна: рядом
    // стоит полоска «Занято N / C», и ноль в ней это состояние, а не пустота.
    parts.push('<div class="cat-sub">пусто</div>');
  }

  // Площадка — прямой ответ на «почему тут ничего не строится»: пока материал
  // не завезли, работа и не начнётся (§12.15).
  const bp = (snap.blueprints ?? []).find((b) => b.x === x && b.y === y);
  if (bp) {
    const bpDef = meta.palette[bp.tile];
    const what =
      bp.tile < 0
        ? "Разбор"
        : def?.examine && def.examine === bpDef?.id
          ? "Исследование"
          : def?.repair && def.repair === bpDef?.id
            ? `Ремонт: ${esc(bpDef?.label || bpDef?.id)}`
            : `Стройка: ${esc(bpDef?.label || bpDef?.id || "?")}`;
    const supplied = bp.delivered >= bp.need;
    const pct = supplied
      ? bp.total > 0
        ? Math.min(100, Math.round((bp.progress / bp.total) * 100))
        : 0
      : bp.need > 0
        ? Math.round((bp.delivered / bp.need) * 100)
        : 100;
    parts.push(
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>${what}</span><b>${pct}%</b></div>` +
        `<div class="bar"><i style="width:${pct}%"></i></div>` +
        // У работы без цены (обследование руины, §12.379) про материал
        // говорить нечего — строка «материал на месте» читалась бы загадкой.
        (bp.need > 0
          ? `<div class="cat-sub">${supplied ? "материал на месте" : `завезено ${bp.delivered} из ${bp.need}`}</div>`
          : "") +
        // Постройку ставят на чистый пол (§12.237): пока уборка не унесла
        // кучи, строитель не придёт, и без этой строки площадка с материалом
        // на месте молчала бы о том, чего ждёт (§12.53). Число — из ядра.
        (bp.clutter > 0
          ? `<div class="cat-sub">ждёт уборки: здесь лежит ${bp.clutter}</div>`
          : "") +
        // Чего именно ждёт площадка — глифом на предмет и остатком числом
        // (§12.109: глиф заменяет существительное, но не причину). Одно общее
        // «3 из 5» не отличает «лома довезти» от «детали нет ни одной», а
        // отвечает на это как раз панель клетки. Считает разность ядро
        // (`missing`), здесь только порядок палитры — тот же, что в шапке.
        (supplied
          ? ""
          : `<div class="cat-sub">не хватает: ${(bp.missing ?? [])
              .slice()
              .sort((a, b) => a.item - b.item)
              .map((m) => `${itemGlyph(m.item)}${m.left}`)
              .join(" ")}</div>`) +
        "</div>",
    );
  }

  // Руина (§12.379): что с ней делать, говорит она сама — `examine`, потом
  // `repair`. Работу размечает кнопка, а возьмёт её любой свободный кот, как
  // чертёж; приказ выбранному коту по клетке посылает именно его. Цена ремонта
  // написана на кнопке (§12.80). Размеченная работа отвечает полоской выше.
  const fix = def && (def.examine || def.repair);
  if (fix && !bp) {
    const target = meta.palette.find((p) => p.id === fix);
    // Цена ремонта (§12.425): своя у руины (`repair_cost`), иначе цена тайла,
    // который встаёт, — тем же правилом, что `TileRules::site_cost` в ядре.
    const price = def.repair_cost?.size ? def.repair_cost : target?.cost;
    // Нечем чинить (§12.419): решает ядро (`fix_why`), вид гасит кнопку
    // классом и называет причину словом (§12.53) — `disabled` нельзя.
    // `built` (§12.424): материала нет, но он стоит в постройке, и снос его
    // вернёт — причина с дорогой назад. Знакомство (§12.426): `unseen` — база
    // не видела ничего из цены, кнопки нет вовсе; `unknown` — видела не всё,
    // кнопка погашена, а незнакомое в цене — «??». Пока ответ ядра не пришёл
    // для этой клетки, ремонта не рисуем: кадр с полной ценой был бы спойлером.
    const handReady = lastHand?.key === handAimKey();
    const fixWhy = !def.examine && handReady ? lastHand.fix : "";
    const veiled = fixWhy === "unseen" || fixWhy === "unknown";
    const label = def.examine
      ? "Исследовать"
      : // Без имени цели (§12.426): что встанет после починки, понятно и так.
        `Починить ${costChips(price, veiled)}`;
    const lacks = fixWhy === "lacks" || fixWhy === "built" || veiled;
    const why =
      "нет материала: " +
      costChips(price, veiled) +
      (fixWhy === "built" ? " — он в постройке, снос вернёт" : "");
    const hidden = !def.examine && (!handReady || fixWhy === "unseen");
    parts.push(
      `<div class="cat-sub">${def.examine ? "что с этим делать, пока неясно" : fixWhy === "unseen" ? "чем чинить, пока неясно" : lacks ? why : "понятно, как чинить"}</div>`,
    );
    // Кнопка — сразу под именем, как «Разобрать» у завала (§12.431).
    if (!hidden)
      parts.splice(
        1,
        0,
        `<button class="tool ruin-fix${lacks ? " off" : " primary"}" data-key="fix@${x}, ${y}"` +
          ` data-x="${x}" data-y="${y}"${lacks ? ` data-tip="${HAND_REFUSALS[fixWhy]}"` : ""}>${label}</button>`,
      );
  }

  // Завал (§12.381): разбор — обычный снос (`plan_demolish_rect` на 1×1),
  // и до кнопки его можно было завести только ластиком из «Постройки», о
  // котором на старте партии ничего не говорит. Цена решения — что вернёт
  // разбор — стоит на кнопке фишками (§12.80). Размеченный снос отвечает
  // полоской площадки выше, поэтому кнопка пропадает вместе с ним.
  // Завал над ящиком (§12.404) разбирается той же кнопкой.
  // С §12.418 так же — завал над пыльным столом: всё, что под «?», закрыто
  // сверху завалом (`veiled`), и содержимое видно только после разбора.
  // ⚠️ **Кнопка стоит сразу под именем** (§12.431): это единственное дело
  // клетки, и ниже строк о роли и кучах её не замечали — игрок не знал, что
  // делать с завалом. Заливка акцентом (`.primary`) — по той же причине.
  if (isRubble(def) && !bp) {
    parts.splice(
      1,
      0,
      `<button class="tool primary rubble-clear" data-key="dismantle@${x}, ${y}"` +
        ` data-x="${x}" data-y="${y}">Расчистить ${def.cost ? `→ ${costChips(def.cost)}` : ""}</button>`,
    );
  }

  // Сделка в ячейке поста — карточкой, а не строкой: у неё полоска (§12.82).
  // Стоит рядом с площадкой и по той же причине — обе отвечают на «докуда
  // дошло», и обе меряют это работой котов, а не тиками.
  if (def?.trade) parts.push(...dealCell(snap, x, y));

  // Заказ в ячейке станка — тем же порядком (§12.96). До него станок отвечал
  // одной строкой в `cellWork`, потому что заказ ячейке не принадлежал и
  // отменялся не здесь.
  if (def?.shop) parts.push(...craftCell(snap, x, y));

  // Ученик за партой — тем же порядком (§12.147). До него о приписке говорила
  // кнопка раздела «Обучение», то есть колонка, которая про клетку не знает.
  if (isDesk(def)) parts.push(...deskCell(snap, x, y, def));

  // Место учителя — кто учит и во что ему встаёт класс (§12.287).
  if (def?.lectern) parts.push(...lecternCell(snap, x, y));

  // Тема в ячейке лаборатории — карточкой дословно парты (§12.233): кто
  // изучает, докуда дошёл и «Отменить» — цена написана над кнопкой (§12.80).
  if (def?.lab) parts.push(...labCell(snap, x, y));

  // Набор ящика — тем же порядком (§12.195). Стоит **после** полоски «Занято»
  // и списка куч: сперва что здесь лежит, потом что здесь держать, — иначе
  // настройка отвечает на вопрос, которого игрок ещё не задал.
  if (def?.priority > 0) parts.push(...binCell(snap, x, y));

  // Что здесь идёт **сейчас**. Без этого функциональная клетка называла себя
  // («мастерская») и замолкала, а работа в ней шла молча — та же беда, из-за
  // которой заводили панели темы и заказа (§12.30, §12.41).
  for (const line of cellWork(snap, x, y, def)) {
    parts.push(`<div class="cat-sub">${line}</div>`);
  }

  // Кто стоит. Клетку коты делят на проходе (§12.32), а на паузе видно только
  // верхнего — из-за чего и разошлись показания в первом баге про лапы.
  // Того, кого карточка выше уже назвала, сюда не пишем (§12.80, §12.232):
  // ученика за партой, учёного лаборатории («работает …») и мастера станка —
  // иначе одно имя стоит дважды через строку. Остальных — да, клетку коты
  // делят на проходе.
  const said = new Set();
  if (isDesk(def))
    for (const e of snap.entities ?? [])
      if (atStudy(e) && e.x === x && e.y === y) said.add(e.id);
  if (def?.lab) {
    const u = (snap.research ?? []).find((v) => v.x === x && v.y === y)?.unit;
    if (u) said.add(u);
  }
  if (def?.shop) {
    const u = (snap.crafting ?? []).find((v) => v.x === x && v.y === y)?.unit;
    if (u) said.add(u);
  }
  if (def?.lectern) {
    const u = classAt(snap, x, y)?.teacher;
    if (u) said.add(u);
  }
  const here = unitsAt(x, y).filter((id) => !said.has(id));
  if (here.length)
    parts.push(
      `<div class="cat-sub">здесь: ${here.map(esc).join(" · ")}</div>`,
    );

  cellEl.innerHTML = parts.join("");
  cellEl.hidden = false;
}

// Список котов узла связи: кто в его отряде, кто свободен, кто числится на
// другом узле (§12.61). Строка — переключатель, как чертёж в тулбаре: клик по
// своему вычёркивает, клик по чужому или свободному зачисляет сюда.
//
// Живёт список **только в штабе** (§12.80): рядом с ним стоит прогноз, который
// от него и зависит, — а в панели рации он был вторым таким же списком в
// колонке, где ни исход, ни причина отказа не помещаются.
//
// Перенос с чужого узла — это тот же `enlist`, а не пара «вычеркни там →
// зачисли здесь»: ядро снимает прежнюю приписку молча, и «переназначить
// туда-сюда» стоит один клик. Отказывать было бы хуже — игрок не видит, где кот
// числился раньше, и кнопка молчала бы без объяснения.
//
// Порядок — три группы, внутри каждой по `id`: свои, свободные, чужие. По `id`,
// а не по обходу снапшота, ровно по той же причине, по какой сортирует
// `roster_of`, — список игрок читает глазами, и он не должен переставляться сам
// собой от кадра к кадру.
// Долгая работа, которую вылазка оборвёт на уходе (§12.231): наука, мастерская,
// парта. Не отказ, а цена решения — жёлтым. Одно выражение на состав отряда и
// на свободных со специалистами (§12.481): учёный, который исследует, — ровно
// тот, кого игрок не хочет увести, не заметив.
function isToil(e) {
  return (
    !e.away &&
    (e.job === "research" ||
      e.job === "craft" ||
      atStudy(e) ||
      e.job === "teach" ||
      e.job === "wait_pupil")
  );
}

function crewList(snap, x, y) {
  const node = nodeAt(x, y);
  const here = (e) => e.crew_x === x && e.crew_y === y;
  // Ушедших нет на базе (§12.40): в отряд их не зачислить, а пленных объясняет
  // своя панель. Показывать их строкой значило бы предлагать невозможное —
  // но **своих** ушедший отряд показывает: состав заморожен (§12.22), а не
  // исчез, и список, пустеющий ровно на время вылазки, читается как «отряда
  // нет» там, где отряд как раз работает. Строки таких котов не нажимаются по
  // общему правилу занятого узла, а причина у них написана словом.
  //
  // То же верно и для **чужого** ушедшего отряда (§12.247): группа «В других
  // отрядах» пустела ровно на время его вылазки и возвращалась с ней, то есть
  // мигала, — и читалось это как «соседний отряд распустили». Ушедший чужой
  // кот стоит строкой с «на вылазке», не нажимается (`off` по `away`) и
  // отвечает на «где второй отряд» там же, где свои отвечают на «где мой».
  // Свободных ушедших не бывает: без отряда с базы не уходят, а пленный без
  // приписки — вопрос своей панели.
  //
  // Номер чужого отряда — тот же, что на вкладке штаба и в строке тулбара:
  // порядок `nodes` (§12.66); свой и ничей дают ноль. Координаты рации («узел
  // 3,11») называли ту же клетку, но не тот отряд, который игрок только что
  // листал вкладками, — и сопоставлять их приходилось глазами по карте.
  //
  // Отряд без своей рации (её снесли, пока приписка цела) — это ноль, то есть
  // «свободен»: отряда, из которого кота забирают, больше нет, и обещать его
  // строкой значило бы отправлять игрока искать несуществующую вкладку.
  const squadNo = (e) =>
    here(e)
      ? 0
      : nodes.findIndex((o) => o.x === e.crew_x && o.y === e.crew_y) + 1;
  // Радист **чужой** рации (§12.278) тоже не свободен: он держит связь своему
  // отряду и уйдёт к этому, только сняв приписку там. Номер — тот же, что у
  // состава, по порядку `nodes`.
  const opNo = (e) =>
    e.post_x === x && e.post_y === y
      ? 0
      : nodes.findIndex((o) => o.x === e.post_x && o.y === e.post_y) + 1;
  const cats = (snap.entities ?? []).filter(
    (e) => !e.away || here(e) || squadNo(e) > 0,
  );
  const rank = (e) => (here(e) ? 0 : squadNo(e) || opNo(e) ? 2 : 1);
  // Кто ведёт **ушедший** отряд, знает сама вылазка: `node.guide` считается по
  // готовым идти сейчас, а ушедшие все `away`, то есть у отряда в поле он пуст.
  // Проводник при этом никуда не делся — он замёрз вместе с составом (§12.22).
  const raid = missionsOut.find((m) => missionHolds(m, x, y));
  const guide = (node?.busy ? raid?.guide : node?.guide) ?? null;
  // Внутри группы — по полезности в поле, а не по алфавиту (§12.71): вопрос,
  // который игрок задаёт этому списку, ровно один — «кого взять», — и отвечать
  // на него порядком дешевле, чем заставлять сравнивать глазами. Ничья
  // разрешается ступенью проводника, потом именем: перестановки от кадра к
  // кадру недопустимы, а сила меняется редко (надел комбинезон, вырос уровень).
  cats.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      // Проводник — первым в своей группе (§12.180): он единственный кот,
      // отвечающий за весь отряд сразу, и искать его глазами по строкам
      // незачем. Силу это не обгоняет по всему списку — только внутри группы,
      // потому что проводник бывает лишь у своих.
      (b.id === guide ? 1 : 0) - (a.id === guide ? 1 : 0) ||
      (b.raid_force ?? 0) - (a.raid_force ?? 0) ||
      (b.guide_step ?? 0) - (a.guide_step ?? 0) ||
      (a.id < b.id ? -1 : 1),
  );
  // Чья реакция сейчас ведёт отряд: проводник — это **максимум** по готовым
  // (§12.70), поэтому «станет проводником» — сравнение с ним. Само правило
  // «проводник считается по реакции» живёт в ядре (`guide_step`), здесь только
  // максимум по уже приехавшим числам.
  const led = Math.max(
    0,
    ...cats
      .filter((e) => (node?.ready ?? []).includes(e.id))
      .map((e) => e.guide_step ?? 0),
  );

  // Кто держит сбор: список считает ядро (`unfit`, §12.184) — тем же
  // выражением, каким гасит кнопку (§12.148). Второй экземпляр этого правила в
  // JS («спит, значит не идёт») однажды разойдётся с ядром на первом же новом
  // состоянии, а вычесть неготовых из состава больше нельзя: `ready` — это
  // теперь весь состав, потому что узел уходит целиком или никак.
  const unfit = new Set(node?.unfit ?? []);
  const rows = cats.map((e) => {
    const mine = here(e);
    // Группа кота — та же четвёрка, что и `rank`, но с учётом готовности: идут,
    // зачислены и не идут, свободные, чужие. Считается здесь, чтобы порядок и
    // заголовки брались из одного места: разойдись они — кот оказался бы под
    // чужой подписью, а это хуже, чем список без подписей вовсе.
    const no = squadNo(e);
    // Радист отряда (§12.278) — отдельное место: он числится за этой рацией,
    // но остаётся на базе, и в состав не входит (роли взаимоисключающие).
    const op = e.post_x === x && e.post_y === y;
    const opOf = opNo(e);
    const band = mine ? 0 : op ? 1 : no || opOf ? 3 : 2;
    // Раненого ядро в отряд не пустит (§12.37), и молчащая строка читалась бы
    // как поломка: причину называем словом, как её называет кнопка вылазки.
    const hurt = wounded.has(e.id);
    // Пока узел ведёт вылазку, состав уже в поле и не переигрывается: для этого
    // есть отзыв (`cancel_mission`), а не правка списка.
    const off = hurt || !!node?.busy || !!e.away;
    // Имя отряда — из ядра (`NodeSnap::name`, §12.300): номер вид не собирает.
    const where = no
      ? ` · ${esc(nodes[no - 1].name)}`
      : opOf
        ? ` · ${esc(nodes[opOf - 1].name)}, радист`
        : "";
    // Ушедшего `jobLabel` намеренно оставляет без слова (§12.40) — его
    // объясняют отдельные строки панелей. Здесь строка и есть то место, где
    // игрок спрашивает «а где он»: называем словом прямо тут, различая две
    // разные вещи — вылазку и плен.
    const note = hurt
      ? "ранен"
      : e.away
        ? e.captive
          ? "в плену"
          : "на вылазке"
        : jobLabel(e) || "";
    // Зачислен, но сейчас не пойдёт: спит, ранен, ещё не вернулся. Отряд из
    // троих с силой 0 читается как поломка, хотя это ровно правило §12.70 —
    // берут **готовых**, а не всех. Поэтому такой кот помечен рамкой, а его
    // занятие перестаёт быть серой припиской: оно и есть причина, и стоит там
    // же, где игрок её ищет — на самом коте, а не в подписи под шапкой.
    //
    // Считается это только для своих: у чужого кота «спит» — не отказ, а просто
    // чем он занят, и красить его значило бы обещать, что после пробуждения он
    // куда-то пойдёт.
    const idle = mine && !e.away && unfit.has(e.id);
    // Наука, мастерская и парта — долгая работа, которую вылазка оборвёт на
    // уходе: тема и заказ останутся без рук, учёба встанет. Это не отказ (кот
    // пойдёт), а цена решения (§12.231), поэтому цвет свой, не красный. Во всех
    // группах (§12.234): свободного и чужого кота берут в отряд одним кликом,
    // и оборвёт это ту же работу — выбор «брать ли» стоит как раз перед ними.
    const toil = !hurt && isToil(e);
    // Подсказка отвечает на вопрос своей группы. Своим — почему кот не пойдёт;
    // чужим — что клик их **заберёт**: перенос стоит один клик и молча снимает
    // прежнюю приписку (см. шапку функции), и это ровно то, что игрок делает не
    // глядя, набирая отряд из общего списка.
    // ⚠️ Причина, по которой строка не нажимается, — тоже словом (§12.53,
    // §12.121). До неё у раненого и у ушедшего отряда подсказки не было вовсе:
    // считалось, что «ранен» в самой строке и «в поле» в шапке отвечают за них.
    // Отвечали они на «что с котом», а не на «почему клик ничего не делает», —
    // и это разные вопросы, второй из которых оставался без ответа.
    const tip = hurt
      ? "Ранен — в отряд не берут, пока не заживёт"
      : node?.busy
        ? "Отряд уже сформирован: состав не меняют, есть только отзыв"
        : idle
          ? `Сейчас не пойдёт: ${note || "занят"}`
          : toil
            ? (mine ? "Уйдёт с отрядом — " : "Возьмёте в отряд — ") +
              (e.job === "research"
                ? "тема останется без него"
                : atStudy(e)
                  ? "учёба встанет до его возвращения"
                  : e.job === "teach" || e.job === "wait_pupil"
                    ? "ученик останется без учителя"
                    : "заказ мастерской останется без него") +
              (mine
                ? ""
                : no
                  ? `. Сейчас числится: ${nodes[no - 1].name} — зачислить сюда значит забрать оттуда`
                  : "")
            : no
              ? `Сейчас числится: ${nodes[no - 1].name} — зачислить сюда значит забрать оттуда`
              : "";
    // Занятие под именем пишется, только когда оно что-то решает (§12.328):
    // держит сбор (рамка), стоит работы (цена), кот ранен или вне базы — или
    // спит, если кот не наш: взятый, он задержит сбор. «Дремлет», «несёт Лом»
    // на вопрос «кого взять» не отвечают, а три серых строки подряд прячут ту
    // одну красную, ради которой список и читают. Занятие целиком — в панели
    // кота и в «Личном деле».
    //
    // Занятия **про отряд** пишутся всегда (§12.332): «идёт к столу», «ждёт
    // отряд», брифинг, сбор за снаряжением, дежурство у рации — это ответ на
    // «что сейчас с моим отрядом», ради которого штаб и открыт. И у отряда,
    // который уже собирается или ушёл (`node.busy`), своим котам слово
    // оставляем любое: состав не переигрывается, и строка — единственное
    // место, где видно, кто ещё в пути к столу.
    //
    // ⚠️ С §12.336 «тихое» занятие не прячется, а **бледнеет**: строка стоит у
    // каждого кота всегда. Пропадая, она меняла высоту карточки на каждой
    // смене состояния — отряд на сборе толстел на строку, дома ужимался, и
    // список ходил гармошкой под курсором (довод §12.172). Иерархия осталась:
    // причины — цветом, занятия про отряд — серым, прочее — бледным.
    const quiet =
      !hurt &&
      !e.away &&
      !idle &&
      !toil &&
      !(mine && node?.busy) &&
      !SQUAD_JOBS.has(e.job) &&
      (mine || e.job !== "rest");
    // Гасим классом, а не `disabled` (§12.121): по выключенному элементу
    // браузер не шлёт событий мыши, и подсказка выше не показалась бы никогда.
    // Радист — тоже член отряда (§12.354): клик по его строке, как по
    // строке бойца, выводит из отряда (`dismiss` снимает и роль радиста).
    // «−» и «+» — только в правке состава (§12.359). Строка сама состав не
    // меняет: клик по ней выбирает отряд кота.
    const pick =
      `<button class="tool crew-pick${mine ? " on" : ""}${idle ? " idle" : ""}${off ? " off" : ""}" data-id="${esc(e.id)}"` +
      ` data-x="${x}" data-y="${y}"` +
      `${tip ? ` data-tip="${esc(tip)}"` : ""}` +
      ">" +
      portraitHtml(e.sprite, "crew-face", catFacts(e)) +
      // Текст строки — отдельной колонкой рядом с портретом: сама кнопка
      // выкладывает детей в столбик (имя, поле, причина), и портрет без обёртки
      // встал бы над ними четвёртой строкой.
      '<span class="crew-text">' +
      // Ведущий отмечен компасом у имени (§12.328): это роль кота в отряде,
      // а не его характеристика, и в строке параметров её не ставим.
      `<span class="crew-id">${esc(e.id)}` +
      (op ? "" : guideMark(e, led, node, guide)) +
      `${where ? `<i class="crew-at">${where}</i>` : ""}</span>` +
      // Радист остаётся на базе (§12.278): у него яркая «Связь», а сила и
      // реакция приглушены — строка та же, что у бойца (§12.330).
      (op
        ? fieldLine(e, led, node, guide, true)
        : fieldLine(e, led, node, guide)) +
      // Пустое занятие (кот дошёл по приказу) держит место неразрывным
      // пробелом: высота карточки не зависит от того, есть ли что сказать.
      `<i class="crew-note${idle ? " bad" : toil ? " toil" : quiet ? " quiet" : ""}">${
        note ? esc(note) : "&nbsp;"
      }</i>` +
      "</span></button>";
    // Слоты стоят внутри карточки кота (§12.335), но кнопкой-соседом
    // `.crew-pick`, а не её ребёнком: кнопка в кнопке недопустима. Карточкой
    // рисуется сама строка `.crew-row` (стиль).
    // Рации у каждого кота больше нет (§12.357): радист у отряда один, и
    // спрашивает о нём слот под составом (`radioSlotHtml`), а не столбик
    // одинаковых кнопок. У самого радиста слот стоит в его строке.
    const kit = (op ? "" : roleSlot(e)) + gearSlots(e);
    const edit = crewEditButton(e, x, y, mine || op, off);
    if (op && radioOnBase())
      return {
        band,
        id: e.id,
        html: pick + radioSlotButton(x, y, e) + kit + edit,
      };
    return { band, id: e.id, html: pick + kit + edit };
  });

  // Четыре группы с подписями. Вопрос «почему сила 0, когда в отряде трое»
  // рамка на коте закрывает наполовину: она объясняет одного кота, а список
  // по-прежнему выглядит одним отрядом. Подписи отвечают на него сразу:
  // идут — вот эти, зачислены и не идут — вот эти, остальные тут ни при чём.
  //
  // «Прочие коты базы» одной группой были ловушкой: свободный кот и кот из
  // соседнего отряда стояли вперемешку под общей подписью, отличаясь только
  // серой припиской, — и набор третьего отряда молча разбирал два первых.
  // Поэтому чужие отделены своей группой и стоят **последними**: своё лежит
  // ближе, чужое дальше, а забрать оттуда по-прежнему можно одним кликом.
  //
  // Свои идут **одной** группой всегда. Деление на «идут / в отряде, но не
  // пойдут» отвечало на вопрос, которого никто не задавал: состав у отряда
  // один, а кто из него сейчас не в форме — свойство самого кота, и оно уже
  // написано на его строке (рамка плюс занятие словом, «спит»). Заголовок
  // повторял ту же причину вторым голосом и вдобавок разрывал список надвое —
  // то есть про один отряд игрок читал два, и число в подписи спорило с числом
  // в шапке («идут 0 из 4»). Ушедший отряд от этого ничем не отличается: там
  // группы уже сливались вручную (§12.22), теперь это общее правило.
  // Своя группа заголовка не носит (§12.334): над ней стоит сводка отряда, и
  // «Состав отряда · 3» повторял её и сами строки. Пустая строка в `heads`
  // значит «группа без подписи».
  const heads = [
    "",
    "Радист · остаётся на базе",
    "Свободные коты",
    "В других отрядах",
  ];
  const groups = [];
  for (let band = 0; band < heads.length; band++) {
    const group = rows.filter((r) => r.band === band);
    // Пустая группа не пишется вовсе: «В отряде, но не пойдут · 0» — это
    // заголовок над пустотой, то есть шум ровно там, где всё в порядке.
    // Исключение — «В других отрядах» при двух и более гаражах (§12.247):
    // группа стоит всегда, даже пустой, — иначе она появляется и исчезает
    // вслед за чужим набором, и список под составом прыгает.
    // Место радиста стоит всегда, пока рации есть что дать (§12.278): пустое
    // оно и говорит, что отряд уходит без связи.
    const opSlot = band === 1 && radioOnBase();
    if (!group.length && !(band === 3 && nodes.length > 1) && !opSlot) continue;
    // Слитые группы (узел в поле) идут одним списком, а не двумя под одинаковой
    // подписью: разрыв между ними читался бы как деление, которого нет.
    const last = groups.at(-1);
    if (last?.head === heads[band]) last.rows.push(...group);
    else groups.push({ head: heads[band], rows: [...group], op: band === 1 });
  }
  return groups;
}

// Каков кот в поле — одной строкой под именем (§12.71). Строка широкая и живёт
// в окне: в тулбарной колонке она сжала бы имя до многоточия — одна из причин,
// по которым набор состава из панели рации ушёл целиком (§12.80).
//
// Три числа, и каждое отвечает на свой вопрос (§12.70). Вклад в силу — «сколько
// он добавит»: сила складывается, поэтому «+2» это точное обещание, а не намёк.
// Проводник — «с ним не пропадём»: он **максимум** по отряду, значит важно не
// само число, а побьёт ли оно нынешнее, — так и пишем. Выносливость — «как
// часто он в форме»: на исход вылазки она не влияет вовсе, и потому идёт
// последней и приглушённо.
//
// Все три приезжают из ядра (`raid_force`, `guide_step`, `stat_steps`): сила
// отряда считается одним выражением на прогноз и на уход (инвариант 14), а
// какой параметр делает проводника — знание ядра, а не JS.
// С §12.330 строка одна на бойца и радиста (`op`): в ней все способности кота,
// которые нужны в штабе, — сила, реакция, «Связь». Яркое — то, что работает
// на нынешней роли, приглушённое — остальное: штаб отвечает на «кого на какую
// роль», и по строке видно, кого стоит переставить. Значок есть, только если
// способность есть (реакция со ступени, «Связь» с первого уровня).
function fieldLine(e, led, node, guide, op = false) {
  // Приписано, но ещё не надето (§12.293): что кот наденет, и какой станет его
  // сила, когда доберёт. «Станет» считает ядро (`raid_force_next`) тем же
  // выражением, что нынешнюю силу, — здесь только подпись. Взять негде —
  // об этом говорит своя красная строка ниже, здесь такие вещи не повторяем.
  const short = e.outfit_short ?? [];
  const pending = (e.outfit ?? []).filter(
    (i) => !(e.gear ?? []).includes(i) && !short.includes(i),
  );
  const now = e.raid_force ?? 0;
  const next = e.raid_force_next ?? now;
  // Сила и реакция — значком с числом, а не словом (§12.328): строка
  // повторяется у каждого кота, и имя параметра довольно прочесть один раз —
  // в подсказке. Значок стоит внутри узла с `data-tip`, так что подсказка
  // ловится и по нему, и по числу.
  const forceTip = forceWhy(e);
  const force = op
    ? `<span class="stat stat-ic" data-tip="${esc(forceTip)}">${statGlyph("force")}${now}</span>`
    : next !== now && !e.away
      ? `<span class="stat-pair"><b class="stat-ic" data-tip="${esc(forceTip)}">${statGlyph("force")}${now}</b> → ` +
        `<b class="${next > now ? "cut" : "bad"}" data-tip="${esc(
          `Станет, когда наденет приписанное${pending.length ? `: ${pending.map(itemLabel).join(", ")}` : ""}`,
        )}">${next}</b></span>`
      : `<b class="stat-ic" data-tip="${esc(forceTip)}">${statGlyph("force")}${now}</b>`;
  const parts = [force];
  // Рюкзак (§12.499): что кот несёт в поле — значком с числом, как сила.
  const packed = e.pack ?? [];
  if (packed.length) {
    parts.push(
      `<span class="stat" data-tip="${esc(`Рюкзак: ${packText(packed)}`)}">` +
        packed.map(([i, n]) => `${itemGlyph(i)}${n}`).join("") +
        "</span>",
    );
  }
  // Проводник помечается в двух видах, и оба нужны: кто ведёт **сейчас** (это
  // говорит ядро — `node.guide`, там же разрешается ничья) и кто поведёт, если
  // его взять (§12.70). С §12.328 оба — компасом у имени (`guideMark`), а в
  // строке остаётся само значение реакции: выделенное у ведущего, обычное у
  // прочих. Что оно даёт и почему 7 работает как 5 (ступени), говорит подсказка
  // (`reflexTip`); ступень и вычет приезжают из ядра (`guide_step`, `guide_cut`).
  const gi = meta.guide_stat ?? -1;
  const leads = guide === e.id;
  // Вычета сложности в строке нет (§12.328): «−34 %» без слова не говорило,
  // минус чего, а у ведущего повторяло карточку заказа («было 2 — ведёт …»).
  // Роль — компасом у имени (`guideMark`), а что даёт реакция — в подсказке.
  // Ниже первой ступени значка нет вовсе (§12.330): реакция врождённа и не
  // растёт, значит такой кот не поведёт отряд никогда, и число мёртвое.
  if (gi >= 0 && (e.guide_step ?? 0) > 0) {
    const st = (meta.stats ?? [])[gi];
    const name = st?.label || st?.id || "";
    // Глифа у параметра может не быть (рулсет — контент): тогда словом, как было.
    const head = STAT_GLYPHS[st?.id] ? statGlyph(st.id) : `${esc(name)} `;
    const val = e.stats?.[gi] ?? 0;
    parts.push(
      `<span class="stat stat-ic${leads && !op ? " on" : ""}" data-tip="${esc(
        reflexTip(e, st, leads),
      )}">${head}${val}</span>`,
    );
  }
  // «Связь» — только у того, кто ей владеет (§12.330): это ответ на «кого
  // посадить радистом», и стоит он рядом с кнопкой рации, которая есть ровно
  // у тех же котов (`may_relay`). У остальных значок с нулём был бы шумом.
  // У радиста она яркая, а вклад («дорога короче на 50 %») — в подсказке: в
  // строке он повторял карточку заказа («−50 % радист»), как «−34 %» у
  // проводника (§12.328). Процент — из ядра (`operator_boost`).
  const relay = relayLevel(e);
  if (relay.lvl > 0) {
    const tip = op
      ? `${relay.name}: дорога отряда ${roadCutWord(node?.operator_boost ?? 0)}`
      : `${relay.name}: может сидеть радистом — чем выше, тем короче дорога отряда`;
    parts.push(
      `<span class="stat stat-ic${op ? " on" : ""}" data-tip="${esc(tip)}">` +
        `${statGlyph("relay")}${relay.lvl}</span>`,
    );
  }
  // Что кот даёт отряду сверх силы и проводника (§12.256): перк «Знание троп»
  // и прибор сбора образцов. Оба — свойство отряда, а не кота.
  // С §12.331 — значком без числа: способность либо есть, либо нет, а процент
  // («дорога −N %», «работа +N %») уже пишут сводка отряда и карточка
  // заказа; здесь он в подсказке. У радиста оба приглушены (§12.330): на базе
  // они не работают. Проценты — из рулсета (`road` у перка, `collects` у
  // предмета), те же, что считает ядро; любой перк с `road` встаёт сам.
  const on = op ? "" : " on";
  for (const id of e.perks ?? []) {
    const road = (meta?.perks ?? []).find((p) => p.id === id)?.road ?? 0;
    if (road > 0) {
      parts.push(
        `<span class="stat stat-ic${on}" data-tip="${esc(
          `${perkLabel(id)}: дорога отряда −${road} %`,
        )}">${statGlyph("trails")}</span>`,
      );
    }
  }
  const toll = Math.max(
    0,
    ...(e.gear ?? []).map((i) => meta?.items?.[i]?.collects ?? 0),
  );
  // Прибор без методики — железка (§12.261): пока база не освоила сбор,
  // строка о нём молчит вовсе — ни цены, ни причины. Освоено ли, говорит
  // ядро (`abilities_on`).
  const idle = (e.abilities ?? []).some(
    (a) => !(lastSnap?.abilities_on ?? []).includes(a),
  );
  if (toll > 0 && !idle) {
    parts.push(
      `<span class="stat stat-ic${on}" data-tip="${esc(
        `Сбор образцов: отряд привезёт образцы, работа на месте +${toll} %`,
      )}">${statGlyph("sampling")}</span>`,
    );
  }
  // Радисту остальное ни при чём: снаряжение в пути — про поле.
  if (op) return crewField(parts, []);
  // Третьего случая в строке нет намеренно, и это не то же самое, что молчание
  // до §12.71 (§12.71). Тогда строка не говорила вообще ничего, и «нет пометки»
  // читалось как «нет данных». Теперь реакция показана всегда, и невыделенное
  // число само и есть ответ: параметр у кота есть, в дело не идёт. Приписка
  // «сложность не изменит» повторяла бы это словом — то есть писала бы «нет»
  // там, где ничего и не обещано.
  // Больше в строке ничего нет, и это решение, а не экономия места (§12.71).
  // Выносливость на исход вылазки не влияет вовсе, а «часто ли этот кот в
  // форме» видно занятием в той же строке. Сырые значения параметров живут в
  // карточке кота (§12.42) — там они отвечают на другой вопрос, про потолки
  // навыков, и там число уместно.
  const notes = [];
  if (pending.length && !node?.busy && !e.away) {
    notes.push(
      `<span class="toil">наденет: ${pending.map((i) => esc(itemLabel(i))).join(", ")}</span>`,
    );
  }
  // Приписанное, которое коту не достанется (§12.268, §12.293): причина
  // словом, а не голый кот в отряде (§12.53). Раздачу считает ядро
  // (`outfit_short`): запас делится по приписанным в порядке `id`, так что
  // это и «нет на базе вовсе», и «на всех не хватит». Чинится вылазкой,
  // покупкой или мастерской — или снятием приписки у соседа.
  // Рюкзак не добрать (§12.499): предупреждение, а не запрет — уйдёт без.
  const kitShort = e.kit_short ?? [];
  if (kitShort.length && !node?.busy && !e.away) {
    notes.push(
      `<b class="bad" data-tip="Свободного запаса на базе нет: отряд уйдёт без этого">` +
        `в рюкзак нет: ${esc(packText(kitShort))}</b>`,
    );
  }
  if (short.length && !node?.busy) {
    notes.push(
      `<b class="bad" data-tip="Свободных штук на базе меньше, чем приписано: достанутся тем, кто раньше по списку">` +
        `не хватит: ${short.map((i) => esc(itemLabel(i))).join(", ")}</b>`,
    );
  }
  return crewField(parts, notes);
}

// Строка кота: значки — рядом, через отступ, а слова — через «·» (§12.334).
// Точка между двумя значками читалась лишним символом («⸸1 . ⚡7»): у значка
// своя форма, и граница между ними видна и так. Между словами она осталась —
// «наденет: …» и «не хватит: …» без неё слиплись бы со значками.
function crewField(icons, notes) {
  const row = icons.length
    ? `<span class="stat-row">${icons.join("")}</span>`
    : "";
  return `<i class="crew-field">${[row, ...notes].filter(Boolean).join(" · ")}</i>`;
}

// Значок характеристики в строке отряда (§12.328). Краска — `currentColor`:
// цвет даёт обёртка, а не сам глиф.
function statGlyph(id) {
  return glyphHtml(`g-stat-${id}`, "currentColor", "stat-g");
}

// Подсказка к реакции (§12.328): реакция работает **ступенями**, и 7 даёт ровно
// то же, что 5, — без этой строки «⚡7» против «⚡5» обещало бы разницу, которой
// нет. Ступень кота — из ядра (`guide_step`), пороги — подписи из рулсета
// (`steps` у параметра), вычет — из ядра (`guide_cut`): своего правила здесь нет.
//
// Самого значения в подсказке нет: оно стоит рядом со значком, и подсказка
// отвечает не «сколько», а «что это даёт».
function reflexTip(e, st, leads) {
  const name = st?.label || st?.id || "";
  const steps = st?.steps ?? [];
  const k = e.guide_step ?? 0;
  if (!steps.length) return name;
  const hi = steps[k];
  const band =
    hi != null ? `${steps[k - 1]}–${hi - 1}` : `${steps[k - 1]} и выше`;
  return (
    `${name}: ступень ${k} из ${steps.length} (${band}) — ` +
    `сложность заказа −${e.guide_cut ?? 0} %, ` +
    (leads ? "ведёт отряд" : "если поведёт он")
  );
}

// Компас у имени (§12.328): ведущий — акцентом, кандидат, который поведёт
// лучше нынешнего, — бледным. Это роль в отряде, а не характеристика, поэтому
// в строку параметров не идёт. У кандидата это и есть ответ на «кого взять»:
// взятый вычет не складывает, а **заменяет** собой. Ушедшему отряду
// кандидатов нет (§12.179): состав заморожен.
function guideMark(e, led, node, guide) {
  if (guide === e.id) {
    return `<span class="crew-guide" data-tip="Ведёт отряд: лучшая реакция">${statGlyph("guide")}</span>`;
  }
  if (node?.busy || (e.guide_step ?? 0) <= led) return "";
  const now = ledCut(node);
  return `<span class="crew-guide soon" data-tip="${esc(
    `Возьмёте — поведёт он: сложность заказа −${e.guide_cut ?? 0} %` +
      (now > 0 ? ` вместо нынешних −${now} %` : ""),
  )}">${statGlyph("guide")}</span>`;
}

// Уровень «Связи» кота и подпись навыка (§12.330).
function relayLevel(e) {
  const si = (meta.skills ?? []).findIndex((d) => d.id === "relay");
  return {
    lvl: si >= 0 ? (e.skills?.[si]?.level ?? 0) : 0,
    name: (meta.skills ?? [])[si]?.label || "Связь",
  };
}

// Правило силы целиком — одной фразой у «сила отряда» в шапке штаба (§12.329).
const SQUAD_FORCE_RULE =
  "Каждый кот даёт 1, опыт вылазок и снаряжение — сверху. " +
  "Сила отряда против сложности заказа решает исход: хватило — вся добыча, " +
  "не хватило — доля, вдвое меньше нужного — провал";

// Подсказка к силе кота (§12.329): только прибавки — то, чем он отличается от
// соседа и что можно поднять. Единица за самого кота у всех одна и названа
// правилом в шапке (`SQUAD_FORCE_RULE`), поэтому сумма здесь на глаз не
// сходится на единицу — и не должна: игрок спрашивает «за счёт чего», а не
// складывает. Слагаемые — из ядра (`raid_skill`, `gear_force`): сама сила
// складывается там же, и своё «1» в JS было бы вторым экземпляром правила
// силы (инвариант 14) — поэтому его здесь и нет.
function forceWhy(e) {
  const skill = e.raid_skill ?? 0;
  const gear = e.gear_force ?? 0;
  const adds = [
    ...(skill > 0 ? [`опыт вылазок +${skill}`] : []),
    ...(gear > 0 ? [`снаряжение +${gear}`] : []),
  ];
  return (
    `Сила ${e.raid_force ?? 0}: ` +
    (adds.length ? adds.join(" · ") : "ни опыта, ни снаряжения")
  );
}

// Какой вычет сложности у отряда сейчас — берём у того, кто ведёт. Считать его
// из ступени нельзя: `2 + ступень` в JS это второй экземпляр `raid_danger`.
function ledCut(node) {
  const who = (lastSnap?.entities ?? []).find((e) => e.id === node?.guide);
  return who?.guide_cut ?? 0;
}

// Что происходит в этой клетке прямо сейчас — строками, в порядке её свойств.
//
// Станок сюда больше не входит: с §12.96 заказ принадлежит ячейке, и отвечает
// за неё карточка `craftCell` — там же, где стоит его отмена. Остальное
// опознаётся **по координатам**, а не по «идёт ли вообще работа»: комнат одного
// вида несколько, и «здесь делают деталь» на пустом соседнем верстаке было бы
// враньём ровно того сорта, каким врала шапка до §12.53.
function cellWork(snap, x, y, def) {
  if (!def) return [];
  const out = [];
  // Лаборатория говорит карточкой (`labCell`, §12.233), а не строкой.
  // Шлюз отрядом больше не считается (§12.279): о вылазке говорит стол, за
  // которым живёт отряд, — его панель ниже.
  // Ячейка поста говорит не строкой, а карточкой, и живёт та в `renderCellPanel`
  // рядом с площадкой (§12.82): у неё полоска наполнения, а `cellWork` умеет
  // отдавать только строки.
  //
  // Стул без своего `node` — это стол, снесённый между кадрами: говорить о
  // несуществующем отряде нечего, и панель молчит.
  const node = def.muster ? nodeAt(x, y) : null;
  if (node) {
    // §12.152 свела на гараж и слот, и состав, и саму дверь. Панель гаража —
    // сводка и ни одной кнопки (§12.80): отряд здесь называется, а набирается в
    // штабе.
    //
    // Строк ровно две, и каждая про **этот** гараж: кто в отряде и чем он
    // занят. Общего счётчика слотов («вылазок идёт 2 из 2») тут нет: он не про
    // клетку, а своя строка отряда отвечает на тот же вопрос точнее. Про связь
    // панель гаража молчит — с §12.152 связь общая и к этой двери отношения не
    // имеет, о ней говорит панель самой рации.
    const raid = (snap.missions ?? []).find(
      (v) => v.x === node.x && v.y === node.y,
    );
    // Имя отряда — то же, что на строке панели «Отряды» и на вкладке штаба
    // (§12.300; без имени — номер, §12.66). Здесь оно главное слово панели:
    // решение принимается не тут, и сказать надо, какую строку открывать.
    // Состав живёт на клетке и переживает вылазку (§12.61). Кто из него не
    // уйдёт прямо сейчас — тусклым, ровно как в строке тулбара (§12.70):
    // «в отряде трое, а сила ноль» без этой пометки читается поломкой.
    //
    // Указатель в тулбар приписан сюда же и только к пустому отряду (§12.80):
    // это единственное состояние, когда идти отсюда куда-то надо, — и дорога
    // одна, дверь «Вылазки», потому что модал по клику на карте не открывается
    // никогда (§12.101).
    // «Отряд N» — дверь в штаб **этого** отряда, как «Назначить» у ящика:
    // модал открывает не клик по карте, а второй жест в уже открытой карточке
    // (§12.101 цел).
    const squadLink = `<button class="squad-open" data-key="raidwin@${node.x},${node.y}" data-x="${node.x}" data-y="${node.y}">${esc(node.name)}</button>`;
    out.push(
      node.crew.length
        ? `${squadLink}: ${node.crew
            .map((id) =>
              (node.unfit ?? []).includes(id)
                ? `<span class="dim">${esc(id)}</span>`
                : esc(id),
            )
            .join(" · ")}`
        : `${squadLink}: пусто — собрать в штабе`,
    );
    if (!raid) {
      out.push("свободен");
    } else {
      const label = missionLabel(raid.def);
      out.push(
        raid.away
          ? `«${esc(label)}» · вернутся через ${raid.left}`
          : `«${esc(label)}» — ${gatherWord(raid)}`,
      );
    }
  }

  // Панель рации — про связь и только про неё. Отрядом рация не владеет
  // (§12.285): радист приписан к столу своего отряда и садится за любую
  // свободную рацию, — поэтому чей отряд он ведёт, говорит его приписка
  // (`post_x/post_y`), а не клетка, где он сидит. Ускорение — у отряда
  // (`NodeSnap::boost`, считает ядро).
  //
  // На рации без `comms` дежурить незачем, и панель об этом говорит словом, а
  // не молчит (§12.53): пустая клетка с ролью читается как поломка.
  if (def.relay) {
    const on = (snap.entities ?? []).find(
      (e) => e.job === "relay" && !e.moving && e.x === x && e.y === y,
    );
    if (!def.comms) {
      out.push("дежурить незачем: рация без связи");
    } else if (on) {
      const node = nodeAt(on.post_x, on.post_y);
      out.push(
        `на связи ${esc(on.id)} · ${esc(node?.name ?? "")}: дорога ${roadCutWord(node?.boost ?? 0)}`,
      );
    } else {
      out.push("свободна: радист отряда сядет сюда сам, когда отряд выйдет");
    }
  }
  return out;
}

// Панель плена. Кота на карте нет, кликнуть по нему нельзя, и без этой панели
// он просто пропал бы — а пропажа обязана быть объяснимой (§12.40). Ушедший
// отряд объясняет себя панелью миссии и вернётся по таймеру; пленный не
// вернётся никогда, пока за ним не сходят, и сказать об этом больше некому.
function renderCaptivePanel() {
  if (!captives.length) {
    captiveEl.hidden = true;
    return;
  }
  captiveEl.innerHTML =
    '<div class="cat-name">В плену</div>' +
    `<div class="cat-sub">${captives.map(esc).join(" · ")}</div>` +
    '<div class="cat-sub">Сам не вернётся — нужна вылазка за своим</div>';
  captiveEl.hidden = false;
}

// Панель «Отряды» (§12.169) — **строка на отряд, а не на вылазку**, и живёт она,
// пока на базе есть хоть один гараж.
//
// До §12.169 панель показывала идущие вылазки, то есть **появлялась и исчезала
// сама**: отряд ушёл — панель выросла и сдвинула вниз соседей, вернулся —
// пропала, и всё поехало обратно. С двумя гаражами это происходило по
// нескольку раз в минуту, а строки прыгали под курсором — тот же довод, по
// которому лента тикеров стоит первой в колонке (§12.100) и по которому
// `craftGroups` сортирует пачки по рецепту, а не по клетке (§12.164): порядок и
// само существование строки не должны зависеть от того, что происходит в мире
// **прямо сейчас**.
//
// Отрядов же ровно столько, сколько гаражей (§12.59, §12.152), порядок у них
// row-major по карте (`gate_cells`, §12.66) — обе величины меняются только
// стройкой. Панель поэтому стоит на месте, а меняются в ней слова.
//
// Строка отвечает на **«чем этот отряд занят»**, и подробности живут там, где
// по ним решают (§12.80, §12.82): щелчок по строке открывает штаб этого гаража
// (§12.166), а «что в этой клетке» отвечает панель самого гаража.
//
// Складывать отряды в пачку, как сделки (§12.83) и заказы (§12.164), **нельзя**:
// складывать нечего — у каждого своё имя заказа, свой срок и своя репутация.
// Ключ занятости заказа (§12.315): у зачистки — заказ и гекс-цель (§12.495,
// ключ `spot` из ядра), у прочих — один заказ. Тот же ключ, каким ядро
// (`mission_on`) отклонит заявку.
function raidKey(def, site) {
  return meta?.missions?.[def]?.cleanses ? `${def}@${site}` : `${def}`;
}

/// Сюжетный выход (`auto` у заказа, §12.435) — **сцена, а не вылазка**
/// (§12.490): решения в нём нет (уходит сам, один кот, без риска), и полоса
/// «осталось 7 · работают» обещала механику, к которой игроку нечего
/// приложить. Ядро ведёт его обычной миссией, а вид прячет из панели
/// «Вылазки» и из штаба: игрок смотрит, как кот выходит, на карте, а
/// вернувшись, кот докладывает (§12.436).
function sceneRaid(m) {
  return !!meta?.missions?.[m?.def]?.auto;
}

function renderMissionPanel(list) {
  const raidsOut = (list ?? []).filter((m) => !sceneRaid(m));
  // Идущие вылазки — по заказу, а не по счёту: кнопка гасится именно у своей
  // (§12.59). У зачистки ключ — заказ и очаг (§12.315): в разные очаги идут
  // разные отряды, и занят только тот, куда уже пошли.
  running = new Set(raidsOut.map((m) => raidKey(m.def, m.spot)));
  // Ноль гаражей — ноль отрядов, и панели нет вовсе: это «выйти некуда»,
  // и говорит об этом дверь «Вылазки» (§12.166), а не пустая панель.
  // «Пошарить рядом» (§12.349) стоит в панели той же строкой, что вылазка
  // отряда: отличается он только тем, что отряд собирать не нужно.
  // С §12.469 панель — «Вылазки»: строка на вылазку, а не на отряд. Отряд
  // дома — не новость, он в штабе; вылазка — это и есть то, что идёт.
  if (!raidsOut.length || !meta) {
    missionEl.hidden = true;
    return;
  }
  // ⚠️ **Про связь панель не говорит вовсе** (§12.167). С §12.152 связь общая,
  // то есть про базу, а не про этот отряд; кто дежурит и что это даёт, говорит
  // панель самой рации (§12.80). Механику связи ещё предстоит переделать — до
  // тех пор дублировать её здесь тем более незачем.
  const parts = ['<div class="cat-name">Вылазки</div>'];
  for (const m of raidsOut) parts.push(squadRow(raidHead(m), m));
  missionEl.innerHTML = parts.join("");
  missionEl.hidden = false;
}

// Одна строка отряда (§12.167, §12.169). Их столько, сколько гаражей (§12.59,
// §12.152), поэтому у кнопки отмены обязателен ключ: `onPanelClick` различает
// одинаковые кнопки только по нему, а без него все отмены поделят один взвод.
//
// Правило строки одно на все три состояния — в поле, собирается, дома:
// **кто, докуда дошёл и чем занят**. Разводить их формой значило бы завести в
// панели три языка про одно и то же; отличаются они словами, а не устройством.
//
// Заголовок строки — **номер отряда, а не имя заказа** (§12.169). Заказ меняется
// от вылазки к вылазке, а отряд — это гараж, он на месте: заголовок, который
// переписывается сам собой, читается как новая строка, и глаз ищет её заново.
// Имя заказа стоит подписью, рядом со стадией.
//
// Что из карточки ушло и куда — в подсказку и в штаб (§12.166), где эти же
// числа стоят у решения, которое ими принимают:
//
// * **состав поимённо** — в подсказке и в шапке штаба; строка говорит счётом,
//   потому что отвечает на «сколько лап база потеряла из работы», а «кого
//   именно» спрашивают, уже открыв штаб;
// * **сила / сложность** — там же: у ушедшей вылазки состав заморожен (§12.22),
//   менять по этим числам нечего, а вывод из них и есть вердикт добычи;
// * **репутация** — в подсказке: цена уплачена в момент ухода, и
//   отменить её нечем.
//
// Вердикт при этом остаётся **словом в самой строке**, а не в подсказке: пока
// отряд не ушёл, «провал» — это предупреждение, которое чинится «Отозвать», и
// кнопка стоит тут же (§12.53).
/// Слово по тегу стадии из ядра (§12.168). Тегов три, и больше их не станет
/// без правки `missions::phase`: словарь закрыт с обеих сторон, поэтому запись
/// без пары здесь заметна сразу.
const RAID_PHASE = {
  travel: "в пути",
  work: "работают",
  back: "возвращаются",
};
// Те же три стадии словом **про участок** — подпись под картой штаба
// (§12.245): «сюда идёт» у отряда на дороге домой врало.
const SITE_PHASE = {
  travel: "сюда идёт",
  work: "здесь работает",
};

// Кто ведёт вылазку (§12.469): отряды поимённо, свободные — числом; правило
// и клик в штаб — у ведущего отряда, а у вылазки без отрядов — по её ключу.
function raidHead(m) {
  const lead = nodeAt(m.x, m.y);
  const teams = [
    lead,
    ...(m.joined ?? []).map(([x, y]) => nodeAt(x, y)),
  ].filter(Boolean);
  const inTeams = new Set(teams.flatMap((n) => n.crew ?? []));
  const free = (m.squad ?? []).filter((id) => !inTeams.has(id));
  const name =
    [
      ...teams.map((n) => n.name),
      free.length
        ? teams.length
          ? `+ ${plural(free.length, "свободный", "свободных", "свободных")}`
          : free.join(", ")
        : "",
    ]
      .filter(Boolean)
      .join(" ") || "Вылазка";
  return {
    name,
    x: lead ? lead.x : NEARBY_X,
    y: lead ? lead.y : NEARBY_Y,
    auto: lead ? lead.auto : -1,
    crew: m.squad ?? [],
  };
}

function squadRow(node, m) {
  const def = m ? (meta.missions ?? [])[m.def] : null;
  const pct =
    m?.away && m.total > 0
      ? Math.round(((m.total - m.left) / m.total) * 100)
      : 0;
  // ⚠️ **Полный успех в строке не пишется вовсе** (§12.167): «добыча 100 %» —
  // это обычный случай, а строка сводки говорит то, чем игрок может
  // распорядиться. Молчание здесь и значит «всё в порядке»; сама доля никуда не
  // делась — её, вместе с силой и сложностью, показывают подсказка и штаб.
  //
  // Остаётся ровно то, что плохо: провал и **неполная** доля. Оба — новость, и
  // у собирающегося отряда оба чинятся отзывом — кнопкой в штабе, куда ведёт
  // сама строка (§12.170). В подсказку они поэтому не уезжают: предупреждение,
  // которое видно только при наведении, — это предупреждение, которого нет.
  //
  // У вылазки за своим доля тоже считается, но говорить о ней процентами
  // значило бы обещать половину кота: её исход — «вынесут или нет» (§12.40).
  //
  // ⚠️ **Раны числом в строке не пишутся** (§12.167): шкала здоровья укрупнена
  // вдесятеро ради ступени «Выносливости» (§12.70), и сырые «раны 24000» не
  // значат для игрока ничего — тем же доводом `missionCostFacts` переводит их в
  // долю от полной шкалы. Так они и стоят в подсказке и в штабе, одним и тем же
  // выражением; второй арифметики цены провала здесь не заводится.
  const verdict =
    m && m.danger > 0 && (m.failed || m.share < 100)
      ? m.failed
        ? '<span class="bad">провал</span>'
        : m.rescue
          ? "выносят своих"
          : `<span class="warn">добыча ${m.share}%</span>`
      : null;
  // Стадию считает **ядро** и везёт тегом (§12.168): доля пути в JS — это
  // второй экземпляр разложения срока, и он однажды скажет «работают» про
  // отряд, который ещё в дороге (инвариант 14). Вид только называет тег словом
  // — то же деление, что у календаря (§12.46).
  //
  // ⚠️ **Срока в тиках рядом со стадией нет** (§12.167): доля пути стоит той же
  // строкой справа и отвечает на «скоро ли», а «вернутся через 233» — это она
  // же, только в единицах, которых на экране больше нигде нет. Точное число
  // осталось в штабе: «осталось N» над группой вылазки (`backIn`).
  //
  // ⚠️ **Чем отряд занят прямо сейчас — в одной строке с его именем** (§12.173),
  // мелким и приглушённым, как подпись. Строка сводки читается сверху вниз
  // «кто — докуда дошёл — по какому делу», и состояние в самом низу заставляло
  // возвращаться глазом наверх, к имени, чтобы понять, о ком речь.
  //
  // Слово здесь **всегда одно и короткое**: у ушедших это стадия из ядра
  // (§12.168), у собирающихся «сбор», у отряда дома «дома». Длинные причины
  // («ждут, пока выспится») остаются подписью под полоской: справа они
  // переносились бы на вторую строку и растили ту самую высоту, ради которой
  // §12.172 выравнивала полоску.
  const mark = squadMark(m);
  // Подпись под полоской — **по какому делу**: заказ у занятого отряда, а у
  // того, что дома, — его состояние словом (правило повтора, пустой состав,
  // «ждут приказа»). У отряда дома заказа нет, и «—» на этом месте было бы
  // подписью к пустоте (§12.73).
  //
  // Спящего бойца заявка не поднимает, пока включено «Беречь себя» (§12.51),
  // а сбор ничем не ограничен по времени: «собираются у шлюза» под отрядом,
  // который никуда не идёт, читается как поломка, — поэтому у сбора причина
  // ожидания дописывается сюда же.
  // ⚠️ **Знак `↻` стоит, пока стоит правило** (§12.175) — и у отряда в поле
  // тоже, а не только у того, что дома. Правило живёт на гараже и переживает
  // вылазку (§12.67): пропадая на время рейда, знак говорил «правила больше
  // нет» ровно тогда, когда оно и работает, — а вернувшийся отряд уходил бы
  // «сам собой» без единой пометки на экране.
  //
  // Имя заказа при этом не пишется дважды: у отряда, идущего **по своему
  // правилу**, знак прирастает к тому же имени («↻ Свалка»). Правило на другой
  // заказ — отдельная приписка: это разные дела, и слить их в одно имя значило
  // бы соврать про то, куда отряд уйдёт следующим кругом.
  const auto = node.auto >= 0 ? node.auto : -1;
  const sameRule = auto >= 0 && m && m.def === auto;
  const job = m
    ? (sameRule ? "↻ " : "") + esc(def?.label || def?.id || "Вылазка")
    : auto >= 0
      ? `↻ ${esc(missionLabel(auto))}`
      : homeState(node);
  const otherRule =
    auto >= 0 && m && !sameRule ? `↻ ${esc(missionLabel(auto))}` : null;
  const waiting =
    m && !m.away && m.resting
      ? "ждут, пока выспится"
      : m && !m.away && !m.march && exits === 0
        ? "шлюза нет"
        : null;
  // ⚠️ **Счёта котов в строке нет** (§12.171): «сколько лап ушло» — это вопрос
  // про состав, а состав живёт в штабе и в подсказке, поимённо и с пометкой
  // тех, кто не пойдёт (§12.70). Числом он отвечал хуже: у отряда в поле
  // менялся только вместе с составом, то есть почти никогда, а на базе
  // повторял то, что и так написано словом («состав не набран» — это ноль).
  const sub = [job, otherRule, waiting, verdict].filter(Boolean).join(" · ");
  return (
    // ⚠️ **Кнопок в панели нет ни одной** (§12.170, сужает §12.75). «Отозвать»
    // жила здесь и мелькала: она есть, только пока отряд собирается у шлюза, —
    // то есть строка меняла высоту дважды за вылазку, ровно тем дёрганьем,
    // ради снятия которого §12.169 и переписала панель. Решение при этом не
    // пропало: оно в штабе, куда ведёт сама строка, и там рядом с ним стоят
    // состав и прогноз — то же, что §12.80 говорит про панель клетки.
    //
    // ⚠️ Кликом строка ведёт в штаб **этого** гаража (§12.169): панель отвечает
    // «чем заняты», а решения об отряде живут там, где рядом стоят состав,
    // прогноз и причина отказа словом (§12.80).
    `<div class="cat-skill raid-open" data-key="squad@${node.x},${node.y}"` +
    ` data-x="${node.x}" data-y="${node.y}"` +
    ` data-tip="${esc(m ? missionTip(m, def) : squadTip(node))}">` +
    `<div class="cat-row"><span>${esc(node.name)}</span>` +
    `<i class="raid-mark">${mark}</i></div>` +
    // ⚠️ **Полоска рисуется всегда, а доли числом нет** (§12.172) — дословно
    // карточка сделки (`dealGroups`), с которой панель стоит в одной колонке.
    //
    // Число и полоска говорили одно и то же, и пока полоска была только у
    // ушедшего отряда, строка меняла высоту дважды за вылазку: панель ползала
    // под курсором ровно тем дёрганьем, ради снятия которого §12.169 её и
    // переписала. Из двух дублей убран **тот, что дороже читается**: доля пути
    // — не величина, которую с чем-то сравнивают (§12.53 требует слов там, где
    // от игрока ждут решения, а тут решения нет вовсе), и «скоро ли» полоска
    // отвечает одним взглядом.
    //
    // У отряда дома и у собирающегося она пустая, и это не «шкала без шкалы»:
    // путь у них и правда нулевой, а стадию называет подпись под ней.
    `<div class="bar"><i style="width:${pct}%"></i></div>` +
    `<div class="cat-sub">${sub}</div>` +
    "</div>"
  );
}

/// Чем занят отряд, который дома **и без правила**: ждёт приказа игрока или
/// вовсе не собран. Гараж без котов не отряд, и сказать это надо словом, иначе
/// строка читается как «все ушли» (§12.53).
///
/// ⚠️ **Правило автовылазки названо знаком `↻`, а не словом «повтор»**
/// (§12.174): строка под полоской отвечает «по какому делу», и приписка перед
/// именем заказа растила её до двух строк там, где хватало одного знака. Знак
/// не новый — им помечен тумблер правила в штабе (`↻ автовылазка`), и второго
/// имени у механики быть не должно.
///
/// Считается он не здесь, а в самой строке (§12.175): правило живёт на гараже и
/// переживает вылазку, значит знак стоит у отряда в любом состоянии, а не
/// только у того, что дома.
function homeState(node) {
  return node.crew.length ? "ждут приказа" : "состав не набран";
}

/// Подсказка отряда, который дома: кто в нём и кто из них прямо сейчас не
/// уйдёт (§12.70). Пометка словом, а не тусклым: подсказка — это текст, и
/// цвета в ней нет.
function squadTip(node) {
  if (!node.crew.length) return "В отряде никого — щёлкните строку и наберите";
  return node.crew
    .map((id) => ((node.unfit ?? []).includes(id) ? `${id} (не готов)` : id))
    .join(" · ");
}

/// Награда вылазки словами — та же, что рисует `missionLootRow` в штабе, но
/// текстом: подсказка это `textContent`, и глифам в ней места нет (§12.125).
///
/// Доля прогноза применена здесь же, а не названа отдельным «× 60 %»: в строке
/// отряда она уже стоит вердиктом, и второй раз просить игрока умножать в уме
/// незачем. Незнакомую вещь зовём «??» — тем же `itemName`, что и карточка
/// заказа (§12.131).
function missionGainsText(def, share) {
  if (!def || share <= 0) return "";
  if (def.rescue) return "выносят пленного";
  const loot =
    def.loot instanceof Map
      ? [...def.loot.entries()]
      : Object.entries(def.loot ?? {});
  const parts = loot
    .map(([id, n]) => {
      const i = (meta.items ?? []).findIndex((it) => it.id === id);
      const got = Math.floor((n * share) / 100);
      return i >= 0 && got > 0 ? `${itemName(i)} \u00d7${got}` : "";
    })
    .filter(Boolean);
  const fame = Math.floor(((def.fame ?? 0) * share) / 100);
  if (fame > 0) parts.push(`известность +${fame}`);
  return parts.join(" · ");
}

/// Всё, что не поместилось в строку, — одной подсказкой (§12.167, §12.125).
/// Слова здесь те же, какими об этом говорит штаб: расходиться им нельзя, а
/// числа у обоих из одного снимка (инвариант 14).
function missionTip(m, def) {
  const out = [];
  // Проводник помечается прямо в составе, а не отдельной строкой: «ведёт sp2»
  // рядом со списком, где sp2 уже стоит, — это то же имя дважды.
  if (m.squad.length) {
    out.push(
      m.squad.map((n) => (n === m.guide ? `${n} (ведёт)` : n)).join(" · "),
    );
  }
  // Опасность едет сюда уже урезанной проводником (§12.70), и объяснять её
  // панель не пытается: исходную сложность игрок сравнивал в штабе — до ухода,
  // когда состав ещё выбирался.
  if (m.danger > 0) out.push(`сила ${m.strength} против сложности ${m.danger}`);
  // Что вылазка принесёт **этому** отряду: добыча и известность уже урезаны
  // прогнозом, тем же выражением, каким их посчитает ядро на возвращении
  // (`loot * share / 100`, инвариант 14). Сырые числа рулсета обещали бы полный
  // успех отряду, у которого прогноз 60 %.
  const gains = missionGainsText(def, m.share);
  if (gains) out.push(`награда: ${gains}`);
  // Цена провала — долей от полной шкалы и **тем же выражением**, каким её
  // называет штаб (`missionCostFacts`): сырое число из рулсета игрок не с чем
  // сравнить (§12.70).
  //
  // ⚠️ **Раны считаются той же долей, что и добыча** (§12.37), значит у отряда
  // с полным прогнозом их не будет вовсе, — и «раны при провале» под ним это
  // цена, которую он не заплатит. Пишем ровно то, что снимут: ноль не пишем.
  const harm = def?.harm ? Math.floor((def.harm * (100 - m.share)) / 100) : 0;
  if (harm > 0) out.push(`раны ${scaleText(harm, "health_max")}`);
  // Цена решения — тем же числом, которым ядро посчитает её на возвращении
  // (§12.43). У провала здесь ноль, и это тоже новость.
  if (m.patron >= 0 || m.against >= 0) {
    const name = (f) => (meta.factions ?? [])[f]?.label || "—";
    const moves = [];
    if (m.patron >= 0) moves.push(`${name(m.patron)} +${m.standing}`);
    if (m.against >= 0) moves.push(`${name(m.against)} −${m.standing}`);
    out.push(`репутация: ${moves.join(" · ")}`);
  }
  return out.join(" · ");
}

// Панель тем. Исследование идёт молча в дальней комнате, и без панели видно
// только кота, который зачем-то стоит в лаборатории (§12.26).
//
// С §12.132 тем идёт столько, сколько лабораторий, — и панель рисует их все.
// Пультом она при этом остаётся, в отличие от сводки заказов (§12.96): каждая
// строка названа своим именем, и «Отменить» у неё законна — игрок целится в
// «Быт колонии», а не в третью строку сверху.
// Доля и состояние идущей темы — **одни на панель и на окно «Наука»**: две
// копии одной строки однажды назовут одну тему по-разному.
function topicPct(r) {
  return r.total > 0 ? Math.round((r.progress / r.total) * 100) : 0;
}

// Ждёт образец — это не «ждёт исполнителя» (§12.133): первое чинится
// вылазкой, второе временем, и путать их нельзя. Что именно везут, ядро
// называет предметом (`owed`), а не «нужен образец» вообще (§12.53).
function topicState(r) {
  const owed = r.owed ?? [];
  return owed.length
    ? `ждёт образец: ${owed.map((n) => itemLabel(n.item)).join(", ")}`
    : r.unit || "ждёт исполнителя";
}

function renderResearchPanel(list) {
  const rows = list ?? [];
  if (!rows.length || !meta) {
    researchEl.hidden = true;
    return;
  }
  const parts = [];
  for (const r of rows) {
    const def = (meta.research ?? [])[r.def];
    const pct = topicPct(r);
    const state = esc(topicState(r));
    parts.push(
      `<div class="cat-name">${esc(def?.label || def?.id || "Тема")}</div>`,
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>Изучено</span><b>${pct}%</b></div>` +
        `<div class="bar"><i style="width:${pct}%"></i></div>` +
        "</div>",
      `<div class="cat-sub">${state}</div>`,
      `<button class="tool research-cancel" data-key="topic@${r.def}" ` +
        `data-def="${r.def}"><span>Отменить</span></button>`,
    );
  }
  researchEl.innerHTML = parts.join("");
  researchEl.hidden = false;
}

// Панель заказов — **сводка, а не пульт** (§12.96). Кнопок в ней нет: заказов на
// один рецепт бывает несколько, и три строки «Деталь» подряд ничем не
// различаются — целиться было бы не во что. Решение про конкретный заказ живёт
// у его ячейки (`craftCell`), где написано, что за станок и докуда он дошёл;
// порог снимается там, где задавался, — строкой «делать до N» в окне «Склад»,
// и ноль там и есть снятие (§12.65, §12.100).
//
// Полоска у каждого — про **текущую штуку**, а не про весь заказ: работа и
// оплата идут поштучно, и «40% от пяти» игрок прочтёт неверно (§12.30).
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

function liveTitle(el, text) {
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

function refreshLiveTip() {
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

function hideLiveTip() {
  liveTipFor = null;
  liveTipEl.hidden = true;
}

// Чем занят заказ — **одной формулировкой на оба места**: панель «Заказы» и
// сводка в окне «Склад» (§12.107) говорят про одно состояние, и два описания
// одного состояния разойдутся на первой же правке. Возвращает чистый текст:
// панель его экранирует сама, подсказке экранирование не нужно.
//
// Три разных «ничего не происходит», и путать их нельзя: некому взяться,
// материал ещё едет или работа идёт. С §12.102 второе стало счётным —
// материал везут ногами, и «сколько уже привезли» видно, как у площадки.
function craftStateText(c) {
  if (c.unit) return c.unit;
  return c.supplied ? "ждёт исполнителя" : `везут ${c.delivered} из ${c.need}`;
}

// Заказы, схлопнутые в пачки (§12.164) — дословно `dealGroups` (§12.81).
// Заказов идёт столько, сколько мастерских (§12.55), а мастерских к середине
// партии десятки: правило-порог заказывает **порциями на свободные станки**
// (§12.97), то есть одна просевшая полка сама разворачивается в десять карточек
// по четыре строки. Это уже не сводка, а список, который не читают, — та же
// стена, которую §12.81 разобрала у сделок, только выросшая не от игрока, а от
// правила.
//
// Ключ — **рецепт и чей это заказ**, и вторая половина ключа не для симметрии:
// у заказа правила вместо «Отменить» стоит строка «снимается в окне „Склад“»
// (§12.65), то есть footer — это и есть предмет решения, ровно как курс в ключе
// сделки. Сложи их в одну карточку — и кнопка молча отменяла бы половину пачки.
// Координаты ячейки в ключ не идут по доводу §12.81: решать по ним нечего, а
// списком они и есть та самая стена, только в одну колонку.
function craftGroups(orders) {
  const groups = new Map();
  for (const c of orders) {
    const key = `${c.def}|${c.auto ? 1 : 0}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        def: c.def,
        auto: c.auto,
        orders: 0,
        left: 0,
        progress: 0,
        total: 0,
        working: 0,
        idle: 0,
        hauling: 0,
        cells: [],
      };
      groups.set(key, g);
    }
    g.orders += 1;
    g.left += c.left;
    // Полоска складывается **очками работы**, и взвешивать их тут нечем: рецепт
    // стоит в ключе, значит штуки в пачке однородны. Ровно та беда, от которой
    // `dealGroups` считает деньгами, здесь снята самой группировкой.
    g.progress += c.progress;
    g.total += c.total;
    // Три разных «ничего не происходит» (§12.102) — числом на фазу, как
    // контейнеры у сделки: «отгружено 3 · набирают 5» тем же приёмом.
    if (c.unit) g.working += 1;
    else if (c.supplied) g.idle += 1;
    else g.hauling += 1;
    g.cells.push(c);
  }
  // По индексу рецепта, а не по порядку в снимке: тот отсортирован по клетке
  // (§12.96), и порядок пачек тогда задавал бы **первый встреченный** заказ
  // каждой — то есть закрывшаяся ячейка переставляла бы карточки под курсором.
  // У сделок этого не видно (ключ там фракция, а сделки редки), у заказов
  // правило заводит и срезает их каждый тик. Тот же довод и то же выражение,
  // что в сводке окна «Склад» (`syncStockBusy`).
  return [...groups.values()].sort(
    (a, b) => a.def - b.def || Number(a.auto) - Number(b.auto),
  );
}

// Панель «Заказы» — то, что делается: карточка на пачку, и в ней только
// складываемое. Порядок пачек — порядок `crafting`, а тот отсортирован ядром по
// клетке (§12.96): обход ECS зависит от истории вставок, и закрывшийся заказ
// переставлял бы карточки под курсором.
//
// **Отмена стоит и здесь, а не только у клетки станка** (§12.96, §12.122), но
// целится теперь в пачку. Довод §12.122 от этого только выигрывает: заказ
// вдесятеро больше задуманного — это и есть десять ячеек, и снимался он десятью
// кликами по десяти станкам на карте. Отменить **одну** ячейку по-прежнему
// можно, и место у этого решения ровно одно — сама ячейка (§12.82): панель
// отвечает «сколько всего и докуда дошло», клетка — «что именно тут стоит».
//
// У заказа правила кнопки нет ни там, ни там (§12.65): правило завело бы его
// обратно тем же тиком. Вместо неё — причина словом.
function renderCraftPanel(list) {
  const orders = list ?? [];

  if (!orders.length || !meta) {
    craftEl.hidden = true;
    return;
  }
  // Числа в заголовке больше нет: счёт занятых ячеек переехал на карточки
  // (`×N`), и сумма в шапке повторяла бы соседа по экрану (§12.80). «Есть ли
  // свободный станок» она и не отвечала — на это отвечает причина словом на
  // кнопке «Произвести» (`shopsBusyHint`).
  // Карточка **одна на всю панель**, а рецепты — строками в ней: ровно как у
  // сделок, где `.cat-skill` держит сторону, а фракции стоят строками (§12.81).
  const parts = ['<div class="cat-name">Заказы</div>'];
  for (const g of craftGroups(orders)) {
    const def = (meta.recipes ?? [])[g.def];
    const pct = g.total > 0 ? Math.round((g.progress / g.total) * 100) : 0;
    // «×6» у имени — ответ на «куда делись шесть мастерских» (§12.81), и стоит
    // он ровно в том слоте, где до схлопывания стояли координаты. Единица
    // словом («ячеек») отсюда ушла вместе с подписью снизу: рядом стоит
    // «20 шт», и второго счётного слова строке уже не нужно — что это ячейки,
    // сказано в подсказке.
    const many =
      g.orders > 1 ? ` <span class="pack-n">×${g.orders}</span>` : "";
    // Справа — **остаток штук**, а не доля: доля стоит полоской той же
    // карточки (§12.172), а остаток и есть то, ради чего заказ заведён. Тот же
    // слот, что у дохода в карточке продаж, и та же идиома `.cat-row` с `b`.
    parts.push(
      `<div class="cat-row cat-sub" data-tip="${esc(craftTip(g, pct))}">` +
        `<span>${esc(def?.label || def?.id || "Заказ")}${many}</span>` +
        `<b>${g.left} шт</b></div>` +
        `<div class="bar"><i style="width:${pct}%"></i></div>`,
    );
  }
  craftEl.innerHTML = `<div class="cat-skill">${parts.join("")}</div>`;
  craftEl.hidden = false;
}

/// Подсказка пачки заказов — дословно `dealTip` (§12.82): цифры разъясняют
/// знак, а не повторяют его. Фазы («работают 2 · везут материал 4») стояли
/// строкой под полоской и растили карточку на два яруса под каждым рецептом —
/// ровно та стена, которую §12.164 разобрала схлопыванием, только выросшая
/// вниз, а не вширь.
///
/// **Дорога к отмене названа здесь же и словом** (§12.165): кнопки у пачки нет
/// ни у ручного заказа, ни у заказа правила, и молчащая карточка была бы
/// отказом без причины (§12.53). В строке ей места нет — она про решение, а
/// не про «что сейчас», — но и потеряться она не может: это единственное
/// место, где сказано, куда идти.
function craftTip(g, pct) {
  const lines = [`сделано ${pct} %`];
  if (g.orders > 1) {
    lines.push(plural(g.orders, "ячейка", "ячейки", "ячеек"));
    const phases = [
      g.working && `работают ${g.working}`,
      g.idle && `ждут исполнителя ${g.idle}`,
      g.hauling && `везут материал ${g.hauling}`,
    ].filter(Boolean);
    lines.push(phases.join(" · "));
  } else {
    lines.push(craftStateText(g.cells[0]));
  }
  lines.push(
    g.auto
      ? "по порогу — снимается в окне «Ресурсы»"
      : "снимается в ячейке станка",
  );
  return lines.join("\n");
}

// Сделки, схлопнутые в группы (§12.81). Сделок идёт столько, сколько ячеек
// (§12.55), а ячеек к середине партии десятки — и панель, где карточка на
// каждую, перестаёт быть панелью: двадцать восемь карточек по четыре строки это
// не сводка, а список, который не читают. При этом отличались они **только
// координатами ячейки**, то есть тем, по чему решать нечего: отмены у сделки
// нет намеренно (§12.44), и «какая именно ячейка» — вопрос к ячейке, а не к
// панели.
//
// Сделка в ячейке поста — вторая половина границы, заведённой §12.81 (§12.82).
// Панель сделок говорит про **пачку**: сколько всего, на сколько денег и сколько
// контейнеров в какой фазе, — и про отдельную сделку нарочно молчит, потому что
// в пачке их двадцать восемь. Значит подробность обязана быть где-то одна, и
// это ячейка: сделка у неё ровно одна, места хватает, а спрашивают о ней, ткнув
// в контейнер на карте.
//
// Отсюда и полоска: она мерит **наполнение контейнера** (§12.68), то есть
// ходки котов, — ровно то же, что полоска площадки, и потому карточка стоит с
// ней рядом и выглядит так же. У покупки такой работы нет (товар везёт
// продавец), поэтому там полоски нет вовсе, а не пустая на ноль процентов.
//
// Курс пишется **зафиксированный**, а не сегодняшний, и той же формой, что в
// карточке пачки: рассчитаются именно по нему (§12.44), и две записи одного
// числа не должны выглядеть по-разному.
// Заказ в ячейке станка — карточкой, как сделка в ячейке поста (§12.96): у него
// есть полоска, а в отличие от сделки — ещё и отмена.
//
// **Кнопка живёт здесь, а не в панели заказов.** Заказов на один рецепт теперь
// бывает несколько, и три строки «Деталь» подряд не различить — целиться было
// бы не во что; ячейка же различает их полностью. Это то же правило, по
// которому §12.95 перенесла «на склад» в панель той клетки, которую метит.
//
// §12.80 при этом не нарушен: он запрещает панели клетки решения, **чью цену
// она не может показать**, — а тут вся цена написана прямо над кнопкой: что
// делают, сколько осталось и докуда дошла оплаченная штука.
// Тема в ячейке лаборатории (§12.233) — той же формы, что парта: заголовок
// «Тема · кто», полоска, строка состояния только когда учёного нет, и
// «Отменить». **По координатам, а не `research[0]`** (§12.132): тем столько,
// сколько лабораторий, и чужая тема на пустой соседней комнате была бы враньём.
function labCell(snap, x, y) {
  const r = (snap.research ?? []).find((v) => v.x === x && v.y === y);
  if (!r) {
    return [
      '<div class="cat-sub">лаборатория свободна — темы берут в окне «Наука»</div>',
    ];
  }
  const pct = r.total > 0 ? Math.round((r.progress / r.total) * 100) : 0;
  const owed = r.owed ?? [];
  // Имя учёного стоит в заголовке, как ученик у парты; строка остаётся только
  // там, где ей есть что сказать. Ждёт образец — не то же, что ждёт
  // исполнителя (§12.133): первое чинится вылазкой, второе временем.
  const state = owed.length
    ? `ждёт образец: ${owed.map((n) => esc(itemLabel(n.item))).join(", ")}`
    : r.unit
      ? ""
      : r.home === false
        ? "некому взяться: все, кто умеет, в поле"
        : "ждёт исполнителя";
  const who = r.unit && !owed.length ? ` · ${esc(r.unit)}` : "";
  return [
    '<div class="cat-skill">' +
      `<div class="cat-row"><span>${esc(topicLabel(r.def))}${who}</span><b>${pct}%</b></div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div>` +
      (state ? `<div class="cat-sub">${state}</div>` : "") +
      // Плата образцами не возвращается (§12.132), а завезённый образец
      // ложится кучей на клетку — это и есть цена, и она необратима.
      `<button class="tool research-cancel" data-key="topic@${r.def}" ` +
      `data-def="${r.def}" data-tip="Плата не вернётся; завезённый образец ляжет кучей здесь">` +
      "<span>Отменить</span></button>" +
      "</div>",
  ];
}

function craftCell(snap, x, y) {
  const c = (snap.crafting ?? []).find((v) => v.x === x && v.y === y);
  if (!c) {
    return [
      '<div class="cat-sub">станок свободен — заказы в окне «Ресурсы»</div>',
    ];
  }
  const pct = c.total > 0 ? Math.round((c.progress / c.total) * 100) : 0;
  // Три разных «ничего не происходит», и путать их нельзя: некому взяться,
  // материал ещё едет или работа идёт (§12.102).
  const state = c.unit
    ? `работает ${esc(c.unit)}`
    : c.supplied
      ? "ждёт исполнителя"
      : `материал везут: ${c.delivered} из ${c.need}`;
  // Заказ правила отсюда не отменяют (§12.65): правило завело бы его обратно
  // тем же тиком, и кнопка читалась бы как поломка. Отменяют его снятием
  // порога — там же, где порог и задавали.
  const foot = c.auto
    ? '<div class="cat-sub">по порогу — снимается в окне «Ресурсы»</div>'
    : `<button class="tool craft-cancel" data-key="craft@${x}, ${y}" ` +
      `data-x="${x}" data-y="${y}"><span>Отменить</span></button>`;
  return [
    '<div class="cat-skill">' +
      `<div class="cat-row"><span>Заказ: ${esc(recipeLabel(c.def))}</span><b>${pct}%</b></div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div>` +
      `<div class="cat-sub">осталось ${c.left} шт · ${state}</div>` +
      foot +
      "</div>",
  ];
}

// Парта — карточкой, как заказ в ячейке станка (§12.147): у неё есть полоска
// (докуда парта довела кота) и отмена решения игрока.
//
// §12.80 не нарушен по тому же доводу, что у «Отменить» у заказа: цена написана
// прямо над кнопкой — кого учат, чему и докуда дошли. Само зачисление здесь
// кнопкой не стоит: за парту отправляют кликом по клетке (§12.85), и вторая
// дорога к тому же решению была бы вторым экземпляром выбора.
//
// Ученика ищем **двумя способами**, и это не перестраховка. Приписка идёт к
// домену, а не к клетке (§12.84): кота, которого увели сон, голод или рана, за
// партой нет, но он вернётся сам — и ровно на эти сотни тиков кнопка пропадала
// бы. Поэтому пустая парта говорит о приписанном к её домену, но только о том,
// кто **не сидит за другой партой**: иначе соседняя пустая парта хвасталась бы
// чужим учеником.
// Что за тайл стоит на клетке (по палитре), или `null` на пустоте.
function tileDefAt(x, y) {
  if (!meta || !mapCells) return null;
  const t = mapCells[y * meta.width + x];
  return t >= 0 ? meta.palette[t] : null;
}

// Кого ждёт приписанный ученик (§12.344): учителю не прийти — причина словом,
// одна на все места, где о ней говорят (карточка парты, «Личное дело», список
// слота). Тег и имя считает ядро (`skills::tutor_for`); пусто — ждать не надо.
const TUTOR_GONE = {
  field: (n) => `${n} в поле`,
  squad: (n) => `${n} в отряде`,
  radio: (n) => `${n} у рации`,
  class: (n) => `${n} учит другой класс`,
  // С §12.345 ученик не ждёт за партой и короткого перерыва учителя.
  heal: (n) => `${n} ранен`,
  sleep: (n) => `${n} спит`,
  // Учитель сам сидит учеником на идущем уроке (§12.347).
  lesson: (n) => `${n} сам учится`,
  busy: (n) => `${n} занят, скоро освободится`,
};
function tutorWaitWord(e) {
  if (!e?.tutor_wait) return "";
  if (e.tutor_wait === "none") return "ждёт учителя: учить некому";
  const say = TUTOR_GONE[e.tutor_wait];
  return say ? `ждёт учителя: ${say(esc(e.tutor_name ?? ""))}` : "ждёт учителя";
}

// Докуда ученик дошёл за партой, 0…1 — **одно выражение** на полоску под
// котом на карте и на карточку парты (§12.338): до него карта считала от нуля
// опыта, а карточка — от порога уровня, и одна и та же учёба показывалась
// двумя долями.
// Доля считается от порога текущего уровня, как в `skillBlock`: «Учить» —
// один уровень (§12.269), и полоска от нуля опыта показывала бы у ученика
// с набранными уровнями долю всего пути, а не того, что парта ему даёт.
// Цель — порог следующего уровня (`next`), но не выше потолка парты: `desk`
// сам по себе — весь путь, докуда парта доводит, а не один уровень.
function lessonFrac(e, i) {
  const skill = e.skills?.[i];
  if (!skill) return 0;
  const levels = (meta.skills ?? [])[i]?.levels ?? [];
  const from = skill.level > 0 ? (levels[skill.level - 1] ?? 0) : 0;
  const to = skill.next > 0 ? Math.min(skill.next, skill.desk) : skill.desk;
  if (to <= from) return 0;
  return Math.max(0, Math.min(1, (skill.xp - from) / (to - from)));
}

function deskCell(snap, x, y, def) {
  const domains = deskDomains(def);
  if (!domains.length) return [];
  const ents = snap.entities ?? [];
  const here = ents.find((e) => atStudy(e) && e.x === x && e.y === y);
  // Сидящего за **другой** партой того же домена сюда пускать нельзя: это уже
  // не про эту клетку. Всех остальных приписанных — можно, и строка о них
  // говорит про домен, а не про место: за какую из свободных парт кот сядет,
  // решает ядро, и назвать здесь одну значило бы обещать не то (§12.16).
  const atDesk = (e) => atStudy(e) && isDesk(tileDefAt(e.x, e.y));
  const cat = here ?? ents.find((e) => domains.includes(e.study) && !atDesk(e));
  if (!cat) {
    const out = [
      `<div class="cat-sub">парта свободна: учит ${deskLabels(def)}</div>`,
    ];
    // Почему второй клик не посадит выбранного кота (§12.53): молчащая клетка
    // читается как поломка ровно так же, как молчащая кнопка. Потолок парты
    // считает ядро (`desk` у навыка) — врождённого предела в виде нет.
    if (selectedUnits.length === 1) {
      const one = ents.find((e) => e.id === selectedUnits[0]);
      const capped = domains.every((k) => {
        const skill = one?.skills?.[k];
        return skill && skill.xp >= skill.desk;
      });
      if (one && capped)
        out.push(
          `<div class="cat-sub">${esc(one.id)} на её потолке: дальше только практика</div>`,
        );
    }
    return out;
  }
  // Домен — то, чему кот учится за партой сейчас (`lesson`, §12.338), иначе
  // приписка (§12.290): парта учит нескольким.
  const i = domains.includes(cat.lesson)
    ? cat.lesson
    : domains.includes(cat.study)
      ? cat.study
      : domains[0];
  const pct = Math.round(lessonFrac(cat, i) * 100);
  // Имя ученика стоит в заголовке, а не отдельной строкой под полоской: «sp2
  // занимается» при сидящем коте не добавляет к «Наука · sp2 — 25 %» ничего,
  // и вместе с «здесь: sp2» ниже одно и то же имя стояло трижды. Строка
  // остаётся только там, где ей есть что сказать, — когда кота за партой нет.
  const state = here
    ? ""
    : cat.away
      ? "не на базе — вернётся за парту сам"
      : tutorWaitWord(cat) || "приписан: сядет за свободную парту сам";
  return [
    '<div class="cat-skill">' +
      `<div class="cat-row"><span>${esc(meta.skills?.[i]?.label ?? "")} · ${esc(cat.id)}</span><b>${pct}%</b></div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div>` +
      (state ? `<div class="cat-sub">${state}</div>` : "") +
      `<button class="tool study-off" data-key="unteach@${esc(cat.id)}" ` +
      `data-id="${esc(cat.id)}"><span>Снять с учёбы</span></button>` +
      "</div>",
  ];
}

/// Класс у места учителя (§12.287) — из снимка, по клетке места учителя.
function classAt(snap, x, y) {
  return (snap?.classes ?? []).find((c) => c.x === x && c.y === y) ?? null;
}

/// Место учителя: кто учит, сколько учеников и во что это встаёт учителю
/// (§12.287). Множитель приходит из ядра (`load`, тем же `class_load`, каким
/// считает `tire`): своей арифметики усталости у вида нет. Пустое место
/// говорит, что учитель сядет сам, — молчащая клетка читалась бы поломкой
/// (§12.53).
function lecternCell(snap, x, y) {
  const c = classAt(snap, x, y);
  if (!c) return [];
  if (!c.teacher)
    return [
      '<div class="cat-sub">учителя нет: сядет сам, когда за партой ученик</div>',
    ];
  const tired =
    c.load > 100
      ? ` · устаёт ×${(c.load / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}`
      : "";
  return [
    `<div class="cat-sub">учит ${esc(c.teacher)} · учеников ${c.pupils}${tired}</div>`,
  ];
}

/// Набор ящика (§12.195): что игрок велел здесь держать.
///
/// В карточке — **только имена выбранного словами** и дверь в окно. Выбранного
/// всегда единицы, поэтому длина карточки не зависит от размера рулсета: сам
/// список предметов — контент, его заводят в рулсете без спроса у вида, и
/// перечислять его здесь значило бы растить панель клетки строкой на каждый
/// новый ресурс. Глифами имена не заменены намеренно: три-четыре значка ещё
/// читаются, но узнавать их приходится по памяти, а строка «Образец, Паёк»
/// сканируется сразу.
///
/// Кнопка — **дверь, а не решение**, поэтому §12.80 к ней не применим: открыть
/// окно ничего не стоит и отменяется закрытием. Правило же остаётся адресным
/// клетке (§12.119), и дверь к нему стоит у самого адресата — как «Снять с
/// учёбы» у парты (§12.147).
function binCell(snap, x, y) {
  const accepts =
    (snap.bins ?? []).find((b) => b.x === x && b.y === y)?.accepts ?? [];
  // Пустой набор с §12.402 — «не принимает ничего», и говорится это словом:
  // пустой ящик рядом с кучей деталей иначе читался бы поломкой (§12.53).
  const what = accepts.length
    ? `держим: ${accepts.map((i) => esc(itemLabel(i))).join(", ")}`
    : "ничего не назначено — ящик пустует";
  return [
    '<div class="cat-skill">' +
      `<div class="cat-sub">${what}</div>` +
      `<button class="tool bin-edit" data-key="binwin@${x},${y}" ` +
      `data-x="${x}" data-y="${y}"><span>Назначить</span></button>` +
      "</div>",
  ];
}

function dealCell(snap, x, y) {
  const d = (snap.deals ?? []).find((v) => v.x === x && v.y === y);
  if (!d) {
    // Привезённое занимает ячейку, пока его не увезут (§12.68). Без этой строки
    // затор выглядит поломкой, а не работой, которую надо доделать.
    const jam = (snap.stacks ?? []).some((s) => s.x === x && s.y === y);
    return [
      `<div class="cat-sub">${
        jam ? "занята привезённым — пока не вывезут, пост занят" : "свободна"
      }</div>`,
    ];
  }
  const item = (meta.items ?? [])[d.item];
  const who = (meta.factions ?? [])[d.faction];
  const name = esc(item?.label || item?.id || "товар");
  const head = `${d.buying ? "Покупка" : "Продажа"}: ${name}`;
  const price =
    `${esc(who?.label || "—")} · ${d.count} шт по ${d.unit} = ` +
    `${d.unit * d.count}¤`;
  if (d.buying) {
    return [
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>${head}</span></div>` +
        `<div class="cat-sub">${price}</div>` +
        `<div class="cat-sub">в пути · приедет через ${d.left}</div>` +
        "</div>",
    ];
  }
  // У отгруженного контейнер полон по определению (иначе таймер бы не пошёл,
  // §12.68), так что сотня здесь — не округление, а состояние.
  const pct = d.count > 0 ? Math.round((d.delivered / d.count) * 100) : 0;
  const state =
    d.left > 0
      ? `отгружено · расчёт через ${d.left}`
      : `в контейнере ${d.delivered} из ${d.count} · набирают`;
  return [
    '<div class="cat-skill">' +
      `<div class="cat-row"><span>${head}</span><b>${pct}%</b></div>` +
      `<div class="cat-sub">${price}</div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div>` +
      `<div class="cat-sub">${state}</div>` +
      "</div>",
  ];
}

// Ключ группы — **сторона и фракция**, и больше ничего (§12.83). Плашка сделок
// это сводка «с кем и на сколько», а не список заказов: заказов там до двадцати
// восьми, и любое деление мельче фракции возвращает стену. Сторона из ключа не
// уходит никогда — деньги входящие и исходящие в одну строку не складываются.
//
// Отсюда следует, что́ карточка вправе писать: **только складываемое**. Курс,
// размер заказа и таймер из неё ушли (§12.81), а «штуки» ушли вместе с ними: у
// разных товаров они не суммируются. Складываются ровно две вещи — контейнеры и
// котоденьги, и обе в карточке есть. Ярусом выше, у тикера, ключ уже предмет —
// там штуки законны, потому что складывать нечего (§12.100).
//
// Всё, что перестало помещаться, спрашивают у ячейки (§12.82): там сделка одна,
// и у неё есть и курс, и точный срок, и своя полоска.
//
// Порядок групп — порядок `deals`, а тот с §12.81 отсортирован ядром по клетке:
// обход ECS зависит от истории вставок, и закрывшаяся сделка переставляла бы
// карточки под курсором.
/// Отгружена ли сделка — **одно выражение на всех**, кто про это спрашивает.
///
/// У продажи таймер идёт с той минуты, когда контейнер набит целиком (§12.68),
/// поэтому `left > 0` и значит «уже уехало, ждём расчёта», а не «осталось
/// столько-то». Спрашивают об этом двое — плашка сделки и сводка в шапке окна
/// «Склад» (§12.107), — и второй экземпляр этого сравнения однажды разойдётся с
/// первым: игрок увидит «набирают» в окне и «отгружено» в панели про одну и ту
/// же сделку. Тот же довод, по которому состояние заказа называет одна
/// `craftStateText`.
function dealIsShipped(d) {
  return d.left > 0;
}

/// Состояние сделки словом. Словарь общий с плашкой (`renderTradePanel`):
/// покупке показывать нечего, кроме того, что она едет, — контейнер набивает
/// продавец, а не коты.
function dealStateText(d) {
  if (d.buying) return "в пути";
  return dealIsShipped(d) ? "отгружено" : "набирают";
}

/// Подсказка строки фракции: всё, что схлопнула карточка (§12.125).
///
/// Строка отвечает на «сколько всего и докуда дошло», подсказка — «из чего это
/// сложилось»: по предмету — сколько едет, сколько коты уже принесли на посты
/// и на какие деньги. **«Отгружено» тут значит другое** — контейнер набит
/// целиком и по нему пошёл срок расчёта (§12.68), — поэтому принесённое названо
/// своим словом: в одной подсказке эти два числа стоят рядом. У покупки долей нет (контейнер набивает продавец, §12.68), и
/// подсказка называет только состав и цену.
///
/// Пишется она в `data-tip`, а не в `title`: панель перерисовывается каждым
/// снапшотом целиком, и нативную подсказку браузер в ней не показывает **ни
/// разу** (§12.125).
function dealTip(d, buying) {
  if (!d) return "Продаём по правилу — ждём излишка";
  const lines = [];
  for (const [item, it] of [...d.items].sort((a, b) => a[0] - b[0])) {
    const part = buying
      ? `${itemLabel(item)} ×${it.count}`
      : `${itemLabel(item)} ×${it.count} · принесли ${it.delivered}`;
    lines.push(`${part} · ${it.money}¤`);
  }
  // Контейнеры — теми же словами, какими о них говорила строка до того, как
  // счёт схлопнулся в «×22+1»: цифры в подсказке разъясняют знак, а не
  // повторяют его.
  const boxes = [];
  if (d.shipped) boxes.push(`отгружено ${d.shipped}`);
  if (d.filling) boxes.push(`набирают ${d.filling}`);
  if (boxes.length) lines.push(boxes.join(" · "));
  if (!buying) {
    lines.push(`принесли на ${d.earned}¤ из ${d.money}¤`);
  }
  return lines.join("\n");
}

/// Фракции, которым продаём по правилу автопродажи (§12.87).
///
/// ⚠️ **Такая фракция стоит в карточке всегда** — и в тот тик, когда излишка
/// нет и сделки с ней не идёт. Правило поставил игрок, оно работает само и
/// снимается только им же: пропадающая строка читалась бы как «правило
/// отменилось» ровно тогда, когда оно просто ждёт товара. Разовая сделка с
/// фракцией без правила, наоборот, уходит вместе с собой — держать её нечему.
///
/// Правил у покупки не бывает вовсе, и список там — ровно то, что едет.
function saleRuleFactions(buying) {
  const who = new Set();
  if (buying) return who;
  // `faction: null` — это разбор, а не продажа (§12.115): в панели сделок ему
  // делать нечего.
  for (const s of sales) if (s.faction != null) who.add(s.faction);
  return who;
}

/// Строки карточки: те, с кем сделка идёт сейчас, плюс те, кому продаём по
/// правилу. Порядок — по индексу палитры, а не по порядку встречи: иначе
/// строки переставлялись бы от того, какую сделку закрыли раньше.
function factionRows(g) {
  const all = new Set([...g.byFaction.keys(), ...saleRuleFactions(g.buying)]);
  return [...all]
    .sort((a, b) => a - b)
    .map((faction) => ({ faction, deal: g.byFaction.get(faction) ?? null }));
}

function dealGroups(deals) {
  const groups = new Map();
  for (const d of deals) {
    // Ключ — **одна сторона**, а не пара «сторона + фракция»: складывается тут
    // только деньгами (см. ниже), а деньги у всех фракций одни. Фракция от
    // этого не пропала — она стоит в подписи наравне с товарами, то есть там
    // же, где стояла: карточка отвечает «сколько мне за это дадут», а «кому
    // именно» — свойство сделки, а не её название (§12.83 требует складываемого,
    // и доход складывается; репутация, которую сложить нельзя, тут не при чём).
    const key = `${d.buying}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        buying: d.buying,
        // Всё, что складывается, копится **по фракции**: деньги, доля и счёт
        // контейнеров. Общей на карточку осталась только сторона —
        // ею карточка и названа. Сумма по сторонам не пишется вовсе: она
        // повторяла бы соседа по экрану, а решают по своей фракции (§12.80).
        byFaction: new Map(),
      };
      groups.set(key, g);
    }
    let f = g.byFaction.get(d.faction);
    if (!f) {
      f = {
        // Подробность **по предмету** — то, что схлопнула строка: сколько чего
        // едет, сколько уже свезли и почём (§12.125 — подсказка отвечает на
        // «из чего это сложилось», а строка на «сколько всего»).
        items: new Map(),
        money: 0,
        earned: 0,
        shipped: 0,
        filling: 0,
      };
      g.byFaction.set(d.faction, f);
    }
    let it = f.items.get(d.item);
    if (!it) f.items.set(d.item, (it = { count: 0, delivered: 0, money: 0 }));
    it.count += d.count;
    it.delivered += d.delivered;
    it.money += d.unit * d.count;
    f.money += d.unit * d.count;
    // Докуда дошла пачка — считаем **деньгами**, а не штуками: штука образца и
    // штука лома в одной полоске весят поровну только по недосмотру. В группе
    // из одного товара это ровно та же дробь, что и по штукам, так что обычный
    // случай ничего не замечает.
    f.earned += d.unit * d.delivered;
    // Заодно у отгруженной сделки `delivered == count`, и полоска складывается
    // сама собой. Само сравнение — в `dealIsShipped`: о нём спрашивает ещё и
    // сводка в шапке окна «Склад».
    if (dealIsShipped(d)) f.shipped += 1;
    else f.filling += 1;
  }
  return [...groups.values()];
}

// Панель «Торговля» (§12.100) — два яруса, и вопросы у них разные.
//
// **Сверху — тикеры**: строка на предмет, который игрок сам вынес на главный
// экран. Ключ здесь предмет, а не фракция, и это снимает ограничение §12.83, а
// не нарушает его: штуки убрали из карточки потому, что она группировала по
// фракции и складывала лом с образцами. Строка отвечает «почём это сейчас», и по
// ней же торгуют в один клик. Склад и действующее правило в неё не идут: лента
// стоит на главном экране ради курса, а «сколько у меня» и «сбывать сверх N» —
// это вопросы к окну «Склад», где они и правятся.
//
// **Снизу — плашки сделок**, ровно те, что были до §12.100: группа на сторону и
// фракцию, и в ней только складываемое (§12.83). Они **не про тикеры**, а про
// всё, что едет: сделка по незакреплённому товару обязана быть видна, иначе
// игрок узнаёт о ней, только открыв окно.
//
// Подробностей про **одну** сделку здесь нет намеренно (§12.82): ни курса, ни
// срока, ни «расчёт через N» — это вопрос к ячейке поста, где сделка одна.
//
// Кнопки сделки в тикере законны по доводу §12.75 («Снять» и «Отозвать» у
// вылазок): это повторение уже принятого решения, а цена написана в той же
// строке. Там же и «×» — снять тикер: закрепил игрок здесь, снимать его,
// открывая окно, было бы дорогой в один конец.
// Лента тикеров — **своя панель и самая верхняя** в правой колонке. С панелью
// «Торговля» она разошлась не по смыслу, а по поведению: панели ниже (заказы,
// сделки, миссия) появляются и пропадают сами, и лента, стоявшая под ними,
// уезжала из-под курсора между двумя кликами — «Продать ×25» второй раз подряд
// нажать было нельзя. Наверху над ней не всплывает ничто, поэтому кнопка стоит
// на месте. Порядок панелей здесь — не украшение, а условие того, что по кнопке
// можно попасть.
// --- сторож (§12.462) ---------------------------------------------------------
//
// Панель тревог: склад полон, негде спать, нет лаборатории. Что тревожно, решает **ядро**
// (`Snapshot::watch`, тем же выражением, каким работа видит отказ, —
// инвариант 14), а вид только называет тег словом и держит строку на месте.
//
// ⚠️ **Строка не мигает** (§12.169): тревога встаёт, только продержавшись
// `WATCH_RISE` тиков, и гаснет, только пропав на `WATCH_FALL` — иначе склад,
// который коты то наполняют, то разгружают, дёргал бы колонку под курсором.
// Счёт в тиках, а не в секундах: на паузе мир стоит, и тревога тоже.
const WATCH_RISE = 30;
const WATCH_FALL = 18;
// «Нет лаборатории» встаёт вместе с новостью «в палитре появилась
// Лаборатория», и тем же кадром это дубль (§12.462). Поэтому строка ждёт, пока
// тикер новости догорит (`meta.news` тиков): сторож подхватывает то, что
// пролетело, а не повторяет то, что ещё на экране.
function watchRise(kind) {
  return kind === "no_lab" ? Math.max(WATCH_RISE, meta?.news ?? 0) : WATCH_RISE;
}
// Тег → { since, last, row }: с какого тика тревога держится, когда видели
// последний раз и её последняя строка (её и показываем, пока гаснет).
const watchSeen = new Map();
const WATCH_WORDS = {
  store_full: (w) => ({
    head: "Склад полон",
    sub: `ждёт места: ${plural(w.count, "штука", "штуки", "штук")}`,
    tip: "Уборке есть что везти, а места на складе нет. Постройте ещё склад или стеллаж.",
  }),
  no_bed: (w) => ({
    head: "Негде спать",
    sub: `лежанок нет · ${w.units.map(esc).join(", ")}`,
    tip: "Уставшие коты спят на полу — там сон вшестеро медленнее. Нужна лежанка.",
  }),
  // Темы готовы ко всему, кроме места (§12.462): ядро молчит, пока
  // лаборатории нет в палитре, поэтому строка не зовёт строить невиданное.
  no_lab: (w) => {
    const names = (w.defs ?? []).map((d) => esc(topicLabel(d)));
    const sub =
      names.length > 2
        ? `ждут: ${names.slice(0, 2).join(", ")} и ещё ${names.length - 2}`
        : `ждут: ${names.join(", ")}`;
    return {
      head: "Нет лаборатории",
      sub,
      tip: "Темы можно начать, но изучать их негде. Лаборатория — в «Постройках».",
    };
  },
  beds_taken: (w) => ({
    head: "Негде спать",
    sub: `все лежанки заняты · ${w.units.map(esc).join(", ")}`,
    tip: "Лежанки есть, но на всех не хватает: уставшие спят на полу. Нужна ещё лежанка.",
  }),
};

function renderWatch(snap) {
  const tick = snap.tick ?? 0;
  const now = new Map((snap.watch ?? []).map((w) => [w.kind, w]));
  for (const [kind, w] of now) {
    const seen = watchSeen.get(kind);
    if (seen && tick - seen.last <= WATCH_FALL) {
      seen.last = tick;
      seen.row = w;
    } else watchSeen.set(kind, { since: tick, last: tick, row: w });
  }
  const shown = [];
  for (const [kind, seen] of watchSeen) {
    if (tick < seen.last || tick - seen.last > WATCH_FALL) {
      // Ушло насовсем (или мир сменился — тик пошёл назад).
      watchSeen.delete(kind);
      continue;
    }
    if (seen.last - seen.since >= watchRise(kind)) shown.push([kind, seen.row]);
  }
  if (!shown.length || !meta) {
    watchEl.hidden = true;
    return;
  }
  // Порядок — по списку, а не по приходу: строки не меняются местами.
  // Сперва вред коту, потом застрявшее решение (§12.462).
  const order = ["no_bed", "beds_taken", "store_full", "no_lab"];
  shown.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const rows = shown.map(([kind, w]) => {
    const words = WATCH_WORDS[kind]?.(w);
    if (!words) return "";
    return `<div class="watch-row" data-key="${kind}" data-tip="${esc(words.tip)}">
      <div class="watch-head">${words.head}</div>
      <div class="watch-sub">${words.sub}</div>
    </div>`;
  });
  watchEl.innerHTML = rows.join("");
  watchEl.hidden = false;
}

// Клик ведёт туда, где тревога чинится (§12.75): склад и лаборатория — в «Постройки»,
// коты — выбор этих котов (панель кота скажет, что с ними).
onPanelClick(watchEl, ".watch-row", (row) => {
  const kind = row.dataset.key;
  const w = watchSeen.get(kind)?.row;
  if (!w) return;
  if (kind === "store_full" || kind === "no_lab") {
    if (openSection !== "Постройка" || topWindow()) toggleToolDoor("Постройка");
    return;
  }
  if (w.units?.length) {
    selectedUnits = [...w.units];
    updateSelectionOverlay();
  }
});

function renderTickers() {
  syncTradeButtons();
  if (!tickers.length || !meta) {
    tapeEl.hidden = true;
    return;
  }
  const parts = ['<div class="cat-name">Торговля</div>'];
  const qty = dealSize(shiftHeld);
  // То же правило, что в окне (§12.100): нет поста — кнопок сделки нет вовсе, а
  // причина написана красным **один раз**, а не в каждой строке. Тикеры при этом
  // остаются: курс читать по-прежнему можно, а пост игрок отстроит.
  if (!posts) parts.push('<div class="win-warn">Нет «Торгового поста»</div>');

  for (const t of tickers) {
    const it = (meta.items ?? [])[t.item];
    if (!it) continue;
    const fac = (meta.factions ?? [])[t.faction];
    const q = quoteOf(t.faction, t.item);

    // Состояние кнопок считает `tradeState` — то же место, что и в окне
    // (§12.100): второй экземпляр этой арифметики однажды покажет живую кнопку,
    // которую фасад отклонит.
    const acts = (sellOnly(t.item) ? [false] : [true, false])
      .map((buying) => {
        const s = tradeState(t.faction, t.item, buying, qty);
        return (
          `<button class="tool tick-deal${s?.ready ? " on" : " off"}" ` +
          `data-key="${buying ? "buy" : "sell"}@${t.item}" ` +
          `data-item="${t.item}" data-faction="${t.faction}" ` +
          `data-buying="${buying ? "1" : ""}" data-tip="${esc(s?.title ?? "")}">` +
          `<span>${buying ? "Купить" : "Продать"}</span>` +
          `<b class="qty">×${qty}</b></button>`
        );
      })
      .join("");

    parts.push(
      '<div class="cat-skill tick-row">' +
        // Три яруса, а не один ряд: колонка узкая и фиксированной ширины, а
        // «Комбинезон · Синдикат» плюс два курса плюс «×» в неё не влезают
        // никогда. В одну строку они переносились по словам, и строка ленты
        // расползалась на четыре высоты, обрезая кнопки сделки по краю окна.
        '<div class="cat-row"><span class="tick-name">' +
        `${itemGlyph(t.item)}` +
        `${esc(it.label || it.id)} · ${esc(fac?.label || fac?.id || "—")}</span>` +
        // Снять тикер — там же, где он работает. Ключ свой, иначе `onPanelClick`
        // спутал бы его с кнопками сделки той же строки.
        `<button class="tool tick-off" data-key="off@${t.item}" ` +
        `data-item="${t.item}" data-tip="Убрать из ленты">×</button>` +
        "</div>" +
        `<div class="tick-rate">${
          sellOnly(t.item)
            ? rateText(q, false)
            : `${rateText(q, true)}<span class="ware-sep">·</span>${rateText(q, false)}`
        }</div>` +
        (posts ? `<div class="cat-act">${acts}</div>` : "") +
        "</div>",
    );
  }

  tapeEl.innerHTML = parts.join("");
  tapeEl.hidden = false;
}

// Панель «Сделки» — то, что едет: группа на сторону, и в ней только
// складываемое (§12.83) — деньги, а они у всех фракций одни. Она **не про тикеры**: сделка по незакреплённому
// товару обязана быть видна, иначе игрок узнаёт о ней, только открыв окно.
function renderTradePanel(list) {
  const deals = list ?? [];
  const parts = [];

  // Карточек на экране **две, а не по одной на фракцию**: сторона и есть
  // название («Продажи»), а фракции стоят строками подписи — тем же мелким
  // серым, каким они стояли до этого. Продажа идёт первой, как в сводке окна
  // «Склад» (§12.110): за покупку уже заплачено, и о деньгах она новостей не
  // приносит.
  const groups = dealGroups(deals).sort(
    (a, b) => Number(a.buying) - Number(b.buying),
  );
  // Карточка продаж стоит и **без единой сделки**, если задано хоть одно
  // правило: фракция, которой продаём по порогу, обязана быть видна всё время
  // (§12.87), а панель, пропадающая на время, пока излишка нет, — это то же
  // мелькание, из-за которого §12.169 переписала строку отряда.
  if (!groups.some((g) => !g.buying) && saleRuleFactions(false).size) {
    groups.unshift({ buying: false, byFaction: new Map() });
  }
  if (!groups.length || !meta) {
    dealEl.hidden = true;
    return;
  }

  for (const g of groups) {
    // Заголовок — **одна сторона и больше ничего**: счёт сделок уехал в строку
    // своей фракции, и сумма в шапке повторяла бы соседа по экрану (§12.80,
    // тот же довод, по которому §12.164 убрала число заказов из заголовка).
    const rows = [
      `<div class="cat-name">${g.buying ? "Покупки" : "Продажи"}</div>`,
    ];
    // Подпись — **строка на фракцию**, а не общий список: «Полиция · Синдикат»
    // одной строкой не отвечает, у кого из двоих что едет, а полоска у такой
    // строки может быть только одна на всех — то есть среднее по базе, которого
    // нет ни у кого.
    //
    // ⚠️ **Что именно продают, здесь не пишется** (§12.82): список товаров
    // разворачивал строку на три и отвечал на вопрос, по которому решения не
    // принимают — сделка уже заключена и не отменяется (§12.44). Что едет по
    // штукам, говорит ячейка поста; сколько чего на базе — окно «Склад».
    for (const r of factionRows(g)) {
      const who = esc((meta.factions ?? [])[r.faction]?.label || "—");
      const d = r.deal;
      // Счёт сделок стоит **у своей фракции**: он и есть ответ на «куда делись
      // ячейки поста», а ячейки заняты не стороной, а конкретной сделкой
      // (§12.81).
      //
      // ⚠️ **Фазы названы прямо в счёте — «×22+1», а не строкой снизу**
      // (§12.80): «отгружено 22 · набирают 1» повторяло то же число словами и
      // растило карточку на строку под каждой фракцией. Слагаемые по порядку
      // работы (свезённое, потом набираемое), и второе пишется, только когда
      // оно есть, — «×22+0» это ноль, названный ради симметрии.
      const many = d
        ? ` · ×${d.shipped}${d.filling ? `+${d.filling}` : ""}`
        : "";
      // Доход стоит **в той же строке, справа**, а не подписью под полоской:
      // своей строкой он растил карточку на три яруса под каждой фракцией, а
      // числу, которое читают взглядом, нужен край, а не соседство со счётом.
      // Идиома готовая — `.cat-row` с `b` (`margin-left: auto` и табличные
      // цифры), та же, что у шкал в панели кота: столбик чисел выравнивается
      // сам собой.
      //
      // Пишется он всегда, в том числе у целиком отгруженной пачки: деньги
      // приходят разом по истечении срока (§12.68), и до тех пор не заплачено
      // ничего.
      const money = d && !g.buying ? `<b>${d.money}¤</b>` : "";
      rows.push(
        `<div class="cat-row cat-sub" data-tip="${esc(dealTip(d, g.buying))}">` +
          `<span>${who}${many}</span>${money}</div>`,
      );
      if (!d) {
        // ⚠️ **Полоска рисуется и у фракции, с которой сделки сейчас нет** —
        // пустой. Строки соседних фракций иначе разной высоты, и появившаяся
        // сделка сдвигает всё, что под ней, ровно тем дёрганьем, из-за которого
        // §12.172 оставила полоску и у отряда дома. Пустая шкала тут не врёт:
        // свезено и правда ничего, а «ждёт излишка» словом не пишется — правило
        // и есть весь ответ, и читают его в окне «Склад», где его и задавали.
        rows.push('<div class="bar"><i style="width:0%"></i></div>');
        continue;
      }
      if (g.buying) {
        // Покупке нечего показывать, кроме того, что она едет: контейнер
        // набивает продавец, а не коты, и делать с этим нечего. Полоска у неё
        // стояла бы пустой до самого прибытия, поэтому вместо неё слово. Денег
        // тут тоже нет: за покупку списали сразу, в момент заказа (§12.44), и
        // «на 340¤» рядом со строкой продажи прочиталось бы как второй доход.
        rows.push('<div class="cat-sub">в пути</div>');
        continue;
      }
      // Полоска мерит, докуда дошёл **доход**: у отгруженного контейнера
      // `delivered == count` (иначе таймер бы не пошёл), так что сумма и есть
      // «сколько из ожидаемого уже свезли на посты». Своя на фракцию, а не
      // общая: сроки и наполнение у сделок разных сторон свои, и одна полоска
      // на всех отвечала бы средним по базе, которого нет ни у кого.
      const pct = d.money > 0 ? Math.round((d.earned / d.money) * 100) : 0;
      // Под полоской не осталось ничего: счёт контейнеров уехал в «×22+1»,
      // доход — вправо в ту же строку, а сама полоска и есть «докуда дошло».
      rows.push(`<div class="bar"><i style="width:${pct}%"></i></div>`);
    }
    parts.push(`<div class="cat-skill">${rows.join("")}</div>`);
  }

  dealEl.innerHTML = parts.join("");
  dealEl.hidden = false;
}

// Записка (§4.6, §12.28). Что известно о будущем — решает ядро: пока детали не
// проступили, их в снапшоте просто нет, и показывать тут нечего. Прошедшее не
// стирается — записка заодно и журнал: видно, чем кончился каждый срок.
//
// ⚠️ **Временно спрятана** (`HIDE_NOTE`), как рация в `HIDDEN_TILES`: события по
// расписанию идут в ядре как шли, прячется только их подача — как изложить
// записку в лоре, ещё не решено. Вернуть — `HIDE_NOTE = false`.
const HIDE_NOTE = true;
// Радиста к отряду игрок пока не назначает (§12.483): связь ведут только
// дежурные (§12.468). Ядро не тронуто — `post_relay` цел, прячется подача:
// слот радиста под составом, его список и зона броска. Привязанный радист из
// старой партии виден строкой, но сменить его отсюда нельзя.
// Вернуть — `HIDE_SQUAD_RADIO = false`.
const HIDE_SQUAD_RADIO = true;
function renderNotePanel(list, tick = 0) {
  const notes = list ?? [];
  if (HIDE_NOTE || !notes.length || !meta) {
    noteEl.hidden = true;
    return;
  }
  const today = dayOf(tick);
  const rows = notes.map((n) => {
    // Срок в днях, а не в тиках: «через 5780» не переводится в решение, а
    // «послезавтра» переводится. Считаем по номеру суток, а не делением
    // остатка, — иначе событие в конце дня показывалось бы «сегодня» до
    // самого утра.
    const until = dayOf(n.at) - today;
    // ⚠️ **Безусловное событие «успели» не говорит** (§12.198). `succeeded` — это
    // «база была готова», и у события без `requires` оно истинно всегда: до
    // §12.198 таких событий не было вовсе, а «Разлив у старых шахт» именно
    // такой — он ничего не требует и ничего не даёт, он **сеет очаг**. Зелёное
    // «успели» над строкой «в шахтах осядет биозаражение» читается как успех
    // ровно там, где случилась беда. Прошедшее безусловное событие просто
    // случилось, и это всё, что о нём можно сказать честно.
    //
    // Различать их можно только у прошедшего: до раскрытия `requires` пуст у
    // всех (§4.6, туман предзнания), а к своему тику событие раскрыто всегда.
    const unconditional = !(n.requires ?? []).length;
    const when = n.done
      ? unconditional
        ? '<span class="cat-sub">случилось</span>'
        : n.succeeded
          ? '<span class="good">успели</span>'
          : '<span class="warn">не успели</span>'
      : !today
        ? `через ${n.left}`
        : until <= 0
          ? "сегодня"
          : until === 1
            ? "завтра"
            : `через ${days(until)}`;
    const stamp = today ? `день ${dayOf(n.at)} — ` : "";
    const parts = [
      `<div class="cat-row"><span>${esc(n.label)}</span><b>${when}</b></div>`,
      `<div class="cat-sub">${stamp}${esc(n.detail || n.hint)}</div>`,
    ];
    // Требование показываем, только пока событие впереди: после срока важно уже
    // не «чего не хватало», а чем всё кончилось.
    if (!n.done && n.revealed && n.requires.length) {
      const needs = n.requires.map(techLabel).join(" · ");
      parts.push(
        n.ready
          ? `<div class="cat-sub good">готовы: ${esc(needs)}</div>`
          : `<div class="cat-sub warn">нужно: ${esc(needs)}</div>`,
      );
    }
    return `<div class="row${n.done ? " past" : ""}">${parts.join("")}</div>`;
  });

  // Записка кончилась — но кончился не мир, а предзнание (§4.6, §12.46).
  // Итог договаривает сама записка, потому что она же и журнал; модального
  // экрана нет намеренно: песочница не прерывается (§10), играть можно дальше.
  if (notes.every((n) => n.done)) {
    const kept = notes.filter((n) => n.succeeded).length;
    const last = Math.max(...notes.map((n) => n.at));
    rows.push(
      `<div class="row past">` +
        `<div class="cat-row"><span>Записка кончилась</span>` +
        `<b>${kept} из ${notes.length}</b></div>` +
        `<div class="cat-sub">` +
        (today ? `день ${dayOf(last)} — ` : "") +
        `дальше дат нет: база живёт вслепую</div>` +
        `</div>`,
    );
  }

  noteEl.innerHTML = `<div class="cat-name">Записка</div>${rows.join("")}`;
  noteEl.hidden = false;
}

// --- цели партии (§12.58) ---------------------------------------------------
//
// Панель по умолчанию свёрнута, а её состояние помнится **между партиями**, в
// `localStorage` рядом с прочитанными новостями: развёрнутость — это выбор
// игрока о своём экране, а не свойство мира, и новая партия его не отменяет
// (перезагрузка страницы — единственный способ продолжить, §12.45). Цель партии
// при этом не теряется: счёт на кнопке в шапке виден всегда, а взятая цель
// приходит уведомлением (§12.58) — то есть панель отвечает на «какие они», а не
// на «что сейчас случилось».
//
// Ни ярлыков, ни подписей в снапшоте нет — только индексы: тексты приезжают
// один раз в `meta.goals`, как рецепты и темы. Скрытой невзятой цели в снапшоте
// нет вовсе, и это решает **ядро**: прятать её здесь значило бы объявить её в
// devtools (§12.28).
const GOALS_OPEN_KEY = "sp-goals-open";
let goalsOpen = localStorage.getItem(GOALS_OPEN_KEY) === "1";
// Что было закрыто в прошлом кадре — множеством, а не счётчиком: по нему
// ловятся **оба** перехода, и полнота набора (финал), и каждая отдельная цель
// (уведомление). Два разных «что было в прошлом кадре» однажды разъехались бы.
//
// `null` — кадра **этого мира** ещё не было. Отсюда же и то, что своего флага
// «уже показано» ни у финала, ни у уведомлений нет: первый снапшот мира только
// засевает множество, перехода на нём не случается, и не всплывает ничего.
// Игрока не поздравляют повторно с тем, что он сделал вчера.
//
// Считать «первым кадром» первый кадр **страницы** оказалось мало: воркер
// поднимает новую партию сразу, а снимок приезжает следом (см. `ready`), и её
// пустыми целями засевался счёт — на фоне которого всё взятое в снимке
// выглядело только что сделанным. Поэтому сброс висит на `ready`: мир сменился —
// прошлого кадра нет.
let goalsDoneSeen = null;
// Выход наружу (§12.367): `null` — мир ещё не показал ни одного снимка,
// `false` — шлюз отрезан завалом, `true` — до него хоть раз дошли. Дверь
// «Вылазки» прячется, пока шлюза не видно, а на переходе `false → true`
// штаб открывается сам: прокоп и был дорогой к нему. Монотонно — ушедший
// всем составом отряд дверь не прячет.
let exitSeen = null;
// База на карте штаба (§12.422): `home_met` из ядра, как видел его вид.
// Переход `false → true` — осмотр входа выполнен, и значок базы проявляется
// из «?» вспышкой (`homeRevealDue`) — сразу, если штаб открыт, иначе при
// следующем входе в него. Загруженная партия базовой линией не вспыхивает.
let homeMetSeen = null;
let homeRevealDue = false;

goalsToggleEl.addEventListener("click", () => {
  goalsOpen = !goalsOpen;
  goalsEl.hidden = !goalsOpen;
  // Пишем только здесь: сворачивание финалом и первым кадром пройденного мира —
  // не решение игрока, и запоминать за него мы его не вправе.
  localStorage.setItem(GOALS_OPEN_KEY, goalsOpen ? "1" : "0");
});

function goalDef(def) {
  return (meta.goals ?? [])[def] ?? {};
}

// Каркас панели: узел на **каждую** цель палитры, включая скрытые (их строка
// стоит спрятанной, пока ядро о цели молчит). Строится один раз на мир, дальше
// только синхронизируется — идиома §12.118, та же, что у склада и штаба.
//
// Панель прокручиваемая (`max-height` в стилях), а `innerHTML` каждым кадром
// отматывает `scrollTop` в ноль и срывает захват полосы мышью. До §12.158 целей
// было семь и список почти помещался, поэтому расхождение с идиомой не резало;
// восьмая цель увела строку под сгиб, и добраться до неё стало нельзя.
let goalsUi = null;

function buildGoalsPanel() {
  const defs = meta?.goals ?? [];
  goalsEl.innerHTML = "";
  const title = document.createElement("div");
  title.className = "cat-name";
  title.textContent = "Цели";
  goalsEl.appendChild(title);
  const extraHead = document.createElement("div");
  extraHead.className = "cat-sub goals-extra";
  extraHead.textContent = "сверх того";
  extraHead.hidden = true;
  goalsEl.appendChild(extraHead);

  const rows = defs.map((def, defIndex) => {
    const row = document.createElement("div");
    row.className = "row";
    row.hidden = true;
    row.innerHTML =
      '<div class="cat-row"><span class="goal-label"></span>' +
      '<b class="goal-meter"></b></div>' +
      '<div class="cat-sub goal-hint"></div>' +
      '<div class="cat-sub goal-when"></div>';
    row.querySelector(".goal-label").textContent = def.label || def.id || "?";
    row.querySelector(".goal-hint").textContent = def.hint || "";
    // Взятую ачивку можно открыть заново: даты по частям (§12.159) живут только
    // в поздравлении, а всплыть оно успевает один раз — и, случись в тот же
    // кадр финал, не всплывает вовсе. Слушатель вешается один раз вместе с
    // узлом: панель с §12.118 больше не пересобирается, так что делегирование
    // тут не нужно. У обычной цели рассказывать нечего — строка не кликается.
    if (def.optional) {
      row.classList.add("goal-openable");
      row.addEventListener("click", () => {
        const g = (lastSnap?.goals ?? []).find((x) => x.def === defIndex);
        if (g?.done) showAchievement(g, lastSnap);
      });
    }
    goalsEl.appendChild(row);
    return {
      row,
      meter: row.querySelector(".goal-meter"),
      hint: row.querySelector(".goal-hint"),
      when: row.querySelector(".goal-when"),
    };
  });
  goalsUi = { rows, title, extraHead };
}

// Срок словами и в днях, как у записки: «через 21600» не переводится в решение,
// а «через 6 дней» переводится. Считаем по номеру суток, а не делением остатка,
// — иначе срок в конце дня показывался бы «сегодня» до самого утра.
function goalDeadline(before, tick) {
  if (!dayOf(tick)) return `через ${before}`;
  const until = dayOf(before) - dayOf(tick);
  if (until <= 0) return "сегодня";
  if (until === 1) return "завтра";
  return `через ${days(until)}`;
}

function renderGoalsPanel(goals, required, snap) {
  if (!goals?.length || !meta) {
    goalsToggleEl.hidden = true;
    goalsEl.hidden = true;
    return;
  }
  if (!goalsUi) buildGoalsPanel();
  goalsToggleEl.hidden = false;

  // В счёт идут только обязательные: взятая скрытая или необязательная раздула
  // бы знаменатель, и «8 / 7» игрок прочтёт как поломку. Статус приезжает
  // словом (§12.158) — трёх состояний двумя флагами в JS не различить.
  const done = goals.filter((g) => g.done && g.kind === "required").length;
  const count = `цели ${done}/${required}`;
  if (goalsToggleEl.textContent !== count) goalsToggleEl.textContent = count;
  goalsToggleEl.classList.toggle("done", done >= required);

  const sync = (g) => {
    const ui = goalsUi.rows[g.def];
    if (!ui) return null;
    ui.row.hidden = false;
    // «Прошедшая» строка — и взятая, и просроченная: обе уже ничем не двинутся.
    ui.row.classList.toggle("past", g.done || g.expired);
    if (g.done) {
      ui.meter.textContent = dayOf(g.at) ? `день ${dayOf(g.at)}` : "✓";
      ui.meter.classList.remove("warn");
      // Подсказка гаснет при взятии: она говорит, что надо сделать, а делать
      // уже нечего (§12.58).
      ui.hint.hidden = true;
      ui.when.hidden = true;
      return ui.row;
    }
    // Промах по сроку виден строкой, а не исчезновением цели (§12.158): ачивка
    // тем и вызов, что о промахе сказано вслух. Молча оставленный счётчик
    // читался бы поломкой — он больше не двинется, а почему, не сказано (§12.53).
    ui.hint.hidden = false;
    ui.meter.classList.toggle("warn", g.expired);
    if (g.expired) {
      ui.meter.textContent = "не успели";
      ui.when.hidden = true;
      return ui.row;
    }
    // Счётчик показываем только там, где есть что мерить: у двоичной цели
    // «0 / 1» — это шум, а не сведения.
    ui.meter.textContent = g.need > 1 ? `${g.have} / ${g.need}` : "";
    ui.when.hidden = !g.before;
    if (g.before) {
      ui.when.textContent = `срок: ${goalDeadline(g.before, snap.tick)}`;
    }
    return ui.row;
  };

  // Скрытая сюда попадает только взятой — невзятую ядро наружу не отдаёт вовсе.
  // Необязательная стоит с ней в одной группе и по той же причине: обе не про
  // финал, а «сверх того» — это ровно про то, что партию не держит.
  const shown = new Set();
  const open = [];
  const extra = [];
  for (const g of goals) {
    const row = sync(g);
    if (!row) continue;
    shown.add(g.def);
    (g.kind === "required" ? open : extra).push(row);
  }
  // Цель, пропавшая из снапшота, прячется, а не удаляется: её узел ещё
  // понадобится — так уходит скрытая, пока ядро о ней молчит.
  const rest = [];
  goalsUi.rows.forEach((ui, def) => {
    if (shown.has(def)) return;
    ui.row.hidden = true;
    rest.push(ui.row);
  });
  // Заголовка нет, пока нечего отделять: подпись над пустотой — это подпись к
  // ничему (§12.73). Порядок — перестановкой **узлов** (`orderChildren`), и в
  // список идут **все** дети, спрятанные в конце: сравнение длин в
  // `orderChildren` иначе не сойдётся никогда, и он пересобирал бы порядок
  // каждым кадром — ровно та работа, ради ухода от которой панель и переехала.
  goalsUi.extraHead.hidden = !extra.length;
  orderChildren(goalsEl, [
    goalsUi.title,
    ...open,
    goalsUi.extraHead,
    ...extra,
    ...rest,
  ]);

  // Оба перехода считаются по одному множеству — тому, что было в прошлом кадре.
  const doneNow = new Set(goals.filter((g) => g.done).map((g) => g.def));
  const first = goalsDoneSeen === null;
  // Мир, поднятый уже пройденным (обновление страницы, загрузка снимка), панель
  // тоже не разворачивает: перехода к полноте на первом кадре не случается —
  // значит, свернуть её финалу будет уже нечем.
  if (first && done >= required) goalsOpen = false;
  const fresh = first
    ? []
    : goals.filter((g) => g.done && !goalsDoneSeen.has(g.def));
  // Финал — по **переходу** к полноте, а не по факту полноты: иначе он всплывал
  // бы каждым кадром после закрытия.
  const finale = !first && goalsDoneSeen.size < required && done >= required;

  if (finale) {
    // Список целей своё отслужил: всё в нём закрыто, и финал уже перечислил это
    // разом. Сворачиваем панель — но кнопку оставляем, и открыть её обратно
    // никто не мешает.
    goalsOpen = false;
    showFinale(goals, snap);
  }
  // Уведомления **и о скрытых тоже**: взятая скрытая цель — это ровно тот момент,
  // ради которого её прятали, и промолчать о нём значит спрятать её насовсем.
  // А вот вместе с финалом их не показываем: модал уже перечисляет всё разом, и
  // семь всплывающих поверх него — это шум, а не сведения.
  //
  // У ачивки вместо тикера — **свой модал** (§12.159): у неё есть то, чего нет
  // ни у одной другой цели, — даты по каждой части, и в семисекундную плашку
  // они не помещаются. Тикер при этом не дублируется: одно событие — одно
  // сообщение. Финал старше и забирает узел себе, но взятая ачивка остаётся
  // кликабельной строкой, так что рассказ не теряется.
  // Цель со сроком — это испытание (§12.465): о ней говорит его итог
  // (`noteChallenge`), а не тикер и не поздравление ачивки.
  const plain = fresh.filter((g) => !g.before);
  const award = finale ? null : plain.find((g) => g.kind === "optional");
  if (!finale) plain.forEach((g) => g !== award && showGoalToast(g));
  if (award) {
    // Фанфара — только на взятии: повторное открытие строкой панели — это
    // перечитывание, а не победа (§12.255).
    play("victory");
    showAchievement(award, snap);
  }

  goalsDoneSeen = doneNow;
  // В самом конце: до сюда `goalsOpen` мог свернуться и финалом, и первым кадром
  // уже пройденного мира.
  goalsEl.hidden = !goalsOpen;
}

// --- уведомление о взятой цели ----------------------------------------------
//
// Живёт **в реальных секундах, а не в тиках**, и это главное в нём: на ×10 тик
// длится 16 мс, и отмеренное тиками уведомление мигнуло бы и пропало. Ядру
// wall-clock запрещён (§11: любой недетерминизм ломает и тесты, и модель
// времени), но здесь вид — ему часы мира не указ, и на паузе уведомление точно
// так же честно досчитает своё и уйдёт.
const TOAST_MS = 7000;

function showGoalToast(goal) {
  play("goal");
  const def = goalDef(goal.def);
  showToast(
    goal.kind === "hidden" ? "скрытая цель" : "цель закрыта",
    def.label || def.id || "?",
  );
}

/// Рост навыка на ступень: уровень — единственное, что меняет скорость работы
/// (инвариант 9), а видно его было только в панели выбранного кота. Сравниваем
/// кадр с прошлым в виде — ядро уровень уже везёт, второго счёта ему не нужно.
/// Первый кадр мира — базовая линия (как `goalsDoneSeen`), иначе загрузка
/// партии выстрелила бы тостом за каждый навык каждого кота.
let skillLevelsSeen = null;

function noteSkillUps(snap) {
  const first = skillLevelsSeen === null;
  // Память дописывается, а не заменяется: кот, пропавший из кадра (за шлюзом),
  // вернётся к своей прошлой записи, и рост за вылазку не спишется в «найм».
  const now = skillLevelsSeen ?? new Map();
  for (const e of snap.entities) {
    if (!e.skills?.length) continue;
    const levels = e.skills.map((s) => s?.level ?? 0);
    const was = first ? null : now.get(e.id);
    now.set(e.id, levels);
    // Новичок без прошлой записи — не рост, а найм.
    if (!was) continue;
    levels.forEach((lv, i) => {
      if (lv <= (was[i] ?? 0)) return;
      const def = (meta.skills ?? [])[i];
      showToast(
        "навык вырос",
        `${e.id}: ${def?.label || def?.id || "?"} ${lv}`,
      );
    });
  }
  skillLevelsSeen = now;
}

/// Сюжетный выход кота (§12.435): заказ с `auto` ядро отправляет само, и вид
/// называет это **поступком кота, а не запуском миссии** — словами самого кота.
/// Иначе первый же заход в штаб научил бы, что штаб отправляет котов сам.
/// Первый кадр мира — базовая линия, как у `skillLevelsSeen`: загрузка партии
/// посреди осмотра не повторяет реплику.
let autoOutSeen = null;
// Кто ушёл на сюжетный выход, по заказу: на возвращении заказа в снимке уже
// нет, а доклад называет кота по имени.
const autoOutWho = new Map();
// Темп, с которого сюжетный выход сбросил на ×1 (§12.436): вернётся вместе с
// докладом. `null` — не сбрасывали (игрок и так шёл на ×1 или на паузе).
let storyResume = null;
// Доклад вернувшегося кота (§12.436): `{who, def, resume}` или `null`. Пока он
// стоит, время на паузе, а в штабе вместо карты и миссий — карточка доклада.
let homeReport = null;
// Реплика доклада по заказу — подача, ядро о ней не знает (§12.46).
const AUTO_REPORT = {
  inspect: "Снаружи тихо. Вокруг шлюза есть что пошарить",
};

function noteAutoOutings(snap) {
  const now = new Set();
  for (const m of snap.missions ?? []) {
    if (!meta?.missions?.[m.def]?.auto) continue;
    now.add(m.def);
    const who = m.squad?.[0];
    if (who) autoOutWho.set(m.def, who);
    if (autoOutSeen === null || autoOutSeen.has(m.def)) continue;
    if (who) showToast("снаружи", `${who}: «Пойду гляну, что там за шлюзом»`);
    // Сцена идёт в реальном времени (§12.436): на ×10 выход длиной в
    // несколько секунд мигал бы и пропадал. Темп вернёт доклад.
    if (speed > 1) {
      storyResume = speed;
      setSpeed(1);
    }
  }
  // Вернулся — пауза и доклад (§12.436): раскрытие мира — действие игрока,
  // а не кадр, который на ×10 пролетает незамеченным.
  if (autoOutSeen !== null) {
    for (const def of autoOutSeen) {
      if (now.has(def)) continue;
      const resume = storyResume ?? (speed > 0 ? speed : null);
      storyResume = null;
      homeReport = { who: autoOutWho.get(def) ?? "", def, resume };
      if (speed > 0) setSpeed(0);
      whenWikiFree(() => raidWinOpen || openRaidWindow());
    }
  }
  autoOutSeen = now;
}

/// Карты в штабе ещё нет (§12.435, §12.436): снаружи никто не был — или
/// сюжетный выход ещё идёт. Второе не лишнее: осмотр засчитывается на конце
/// работы (§12.244), и в кадр между ним и возвращением карта вспыхивала бы
/// раньше доклада.
function mapUnmet() {
  return lastSnap?.home_met === false || (autoOutSeen?.size ?? 0) > 0;
}

/// Доклад выслушан (§12.436): кнопка «Показать карту» или закрытие штаба.
/// Возвращает темп, с которого сцену начали, — если игрок за это время сам
/// его не выбрал. Вспышка базы (`homeRevealDue`) ждала доклада и сыграет
/// следующим кадром карты.
function endHomeReport() {
  const r = homeReport;
  if (!r) return;
  homeReport = null;
  if (r.resume !== null && speed === 0) setSpeed(r.resume);
}

function homeReportHtml(r) {
  const def = meta?.missions?.[r.def];
  const line = AUTO_REPORT[def?.id];
  const loot = def?.loot ? costChips(def.loot) : "";
  return (
    `<div class="home-report-h">${esc(r.who)} снова дома</div>` +
    (line ? `<div class="home-report-say">«${esc(line)}»</div>` : "") +
    (loot ? `<div class="home-report-loot">принёс: ${loot}</div>` : "") +
    '<button class="tool primary home-report-go">Показать карту</button>'
  );
}

function showToast(kind, label) {
  const node = document.createElement("div");
  node.className = "toast";
  node.innerHTML =
    `<div class="toast-kind">${esc(kind)}</div>` +
    `<div class="toast-label">${esc(label)}</div>`;

  // Уходит либо само, либо по клику — но убирается **одним** путём: иначе клик
  // по уже угасающему уведомлению снимал бы его дважды.
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    node.classList.add("leaving");
    // Ждём конца перехода, а не таймером на ту же длительность: второй таймер
    // разъехался бы с CSS при первой же правке анимации.
    node.addEventListener("transitionend", () => node.remove(), { once: true });
  };
  const timer = setTimeout(close, TOAST_MS);
  node.addEventListener("click", close);

  toastsEl.appendChild(node);
  // Класс появления вешаем следующим кадром: навешанный сразу, он совпал бы с
  // вставкой узла, и браузер не увидел бы перехода — уведомление возникало бы
  // рывком.
  requestAnimationFrame(() => node.classList.add("shown"));
}

/// Единственный модальный экран в игре — и он **не кончает партию**.
///
/// Закрыл и играешь дальше: §10 отказывает MVP в финальном акте Воланда, а тут
/// кончилось обучение, как у записки кончилось предзнание, а не мир (§12.46).
function showFinale(goals, snap) {
  play("goal");
  const cats = snap.entities.length;
  const scrap = snap.stock?.[0];
  const stored = scrap ? scrap.stored + scrap.loose : 0;
  const day = dayOf(snap.tick);
  // Только обязательные: финал подводит итог тому, что партию держало.
  // Необязательная ачивка стоит рядом со скрытой и сюда не идёт — невзятая, она
  // напечаталась бы галочкой, которой не было (§12.158).
  const lines = goals
    .filter((g) => g.kind === "required")
    .map((g) => {
      const def = goalDef(g.def);
      const when = dayOf(g.at) ? `день ${dayOf(g.at)}` : "✓";
      return `<div class="cat-row"><span>${esc(def.label || def.id)}</span><b>${when}</b></div>`;
    })
    .join("");
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">База состоялась</div>` +
    `<div class="cat-sub">всё, что было задумано, база умеет</div>` +
    `<div class="finale-list">${lines}</div>` +
    `<div class="cat-sub">` +
    (day ? `день ${day} · ` : "") +
    `${cats} кот(ов) · ${stored} лома</div>` +
    `<div class="cat-sub">дальше целей нет — база живёт как хочет</div>` +
    `<button class="finale-close">Играть дальше</button></div>`;
  finaleEl.hidden = false;
  // Паузу ставит общий `syncModalPause`, как у любого модала.
}

// Условие связки словом (§12.159). Описание приезжает **разобранным ядром** —
// `meta.goals[def].parts` это сам словарь `GoalTest` с тегом и содержимым, — а
// вид только называет его на языке своих палитр. Собери он список сам из полей
// цели, и на первой же новой форме условия даты встали бы не напротив строк.
function goalPartLabel(part) {
  const need = part?.need;
  switch (part?.kind) {
    case "Tile":
      return `${meta.palette?.[need[0]]?.label || "?"} ×${need[1]}`;
    // Наборы ядро раскладывает по одному элементу на условие: у лома и образцов
    // свои даты. Список тут всё равно перебираем — форма словаря общая.
    case "Stored":
      return need.map(([i, n]) => `${itemLabel(i)} ×${n}`).join(" · ");
    case "Standing":
      return need
        .map(([f, n]) => `${(meta.factions ?? [])[f]?.label || "—"}: ${n}`)
        .join(" · ");
    case "Tech":
      return techLabel(need);
    case "Cats":
      return `котов: ${need}`;
    case "Raid":
      return missionLabel(need);
    case "Craft":
      return recipeLabel(need);
    case "Earned":
      return `заработано ${need}¤`;
    case "Money":
      return `в казне ${need}¤`;
    default:
      return "?";
  }
}

// Поздравление с ачивкой (§12.159): что было сделано и **когда каждая часть**.
//
// Отдельный экран нужен ровно из-за дат: в панели у цели одна строка и одно
// число, а «лом — день 6, образцы — день 24, репутация — день 28» это рассказ о
// партии, которого больше нигде нет. Разметка та же, что у финала, и узел тот
// же: второго вида модального окна в игре нет (§12.101), а два разом — это
// окно поверх окна.
function showAchievement(g, snap) {
  const def = goalDef(g.def);
  const parts = def.parts ?? [];
  const lines = parts
    .map((part, i) => {
      const at = g.parts?.[i];
      const when = at !== undefined && dayOf(at) ? `день ${dayOf(at)}` : "✓";
      return `<div class="cat-row"><span>${esc(goalPartLabel(part))}</span><b>${when}</b></div>`;
    })
    .join("");
  const day = dayOf(g.at);
  // Запас до срока, а не «день N из M»: `before` это тик, и его день —
  // граница, а не длина, так что «из 31» при сроке «за 30 дней» читается
  // опечаткой. Запас же отвечает на то, чем игрок и мерил себя.
  // Срок — абсолютный тик из снимка (`g.before`): в рулсете он длительность
  // от конца пролога (§12.501), и день по `def.before` был бы не тем.
  const left = g.before ? dayOf(g.before) - day : 0;
  const spare = !g.before
    ? ""
    : left > 1
      ? ` · до срока оставалось ${days(left)}`
      : left === 1
        ? " · за день до срока"
        : " · в последний день";
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">${esc(def.label || def.id)}</div>` +
    `<div class="cat-sub">сделано всё разом, и вот когда сошлось</div>` +
    `<div class="finale-list">${lines}</div>` +
    `<div class="cat-sub">` +
    (day ? `день ${day}` : "") +
    spare +
    `</div>` +
    `<button class="finale-close">Играть дальше</button></div>`;
  finaleEl.hidden = false;
}

// Модал живёт вне потока панелей и не перерисовывается каждым кадром, поэтому
// обычный `click` тут уместен — узел под курсором не сменится (ср. §12.55).
finaleEl.addEventListener("click", (e) => {
  const act = e.target.closest("[data-end]")?.dataset.end;
  if (act) {
    endChoice(act);
    return;
  }
  // Итог испытания держит экран до выбора (§12.465): клик мимо коробки — не
  // ответ на «что дальше».
  if (finaleEl.dataset.hold) return;
  if (!e.target.closest(".finale-close") && e.target !== finaleEl) return;
  closeFinale();
});

/// Закрыть модал финала. Итог испытания, отложенный финалом (`challengeDue`),
/// встаёт следом: два итога в один кадр не помещаются (§12.465).
function closeFinale() {
  finaleEl.hidden = true;
  delete finaleEl.dataset.hold;
  if (challengeDue && lastSnap) {
    const due = challengeDue;
    challengeDue = null;
    showChallengeEnd(due, lastSnap);
  }
}

// --- режим партии: главное меню, отсчёт и итог испытания (§12.465) ----------
//
// Режим выбирается один раз, в главном меню, и дальше живёт в ядре
// (`GameMode`, в снимке). Разница режимов одна: цель со сроком существует только
// в испытании, — поэтому «испытание» вид находит по самой цели со сроком, а не
// по своему списку: второй экземпляр правила однажды показал бы отсчёт в
// свободной игре.

/// Идёт ли за меню настоящая партия. При загрузке страницы воркер поднимает
/// мир-заглушку, и «Продолжить» тогда значит «поднять автосейв»; после выбора
/// режима или загрузки — «вернуться к идущей партии».
let gameLive = false;
/// Запрошен мир (новая партия или снимок), а `ready` ещё не пришёл. Партия
/// становится настоящей по ответу воркера, а не по клику: отказ загрузки
/// оставляет игрока там, откуда он грузил.
let worldAsked = false;
/// Состояние испытания в прошлом кадре: `null` — у мира ещё не было кадра
/// (базовая линия, как у `goalsDoneSeen`), иначе `live` · `won` · `lost` ·
/// `none` (испытания нет). Итог встаёт только на **переходе** из `live`:
/// загрузка уже завершённого месяца его не повторяет.
let challengeSeen = null;
/// Итог, отложенный финалом партии: оба в один кадр не помещаются, и финал
/// старше. Встаёт, когда финал закроют (`closeFinale`).
let challengeDue = null;

/// Цель испытания в этом кадре: первая цель со сроком. В свободной игре ядро
/// таких не отдаёт вовсе.
function challengeGoal(snap) {
  if (snap?.mode !== "challenge") return null;
  return (snap.goals ?? []).find((g) => g.before > 0) ?? null;
}

/// Цель испытания по палитре — для подписи пункта меню, когда мира ещё нет.
function challengeDef() {
  return (meta?.goals ?? []).find((g) => g.before > 0) ?? null;
}

function challengeState(g) {
  if (!g) return "none";
  if (g.done) return "won";
  if (g.expired) return "lost";
  return "live";
}

/// Отсчёт в шапке: «осталось N дней», за неделю — жёлтый, в последние сутки —
/// красный. Виден, только пока месяц идёт: после итога шапка говорит обычным
/// «день N», он и так стоит рядом.
function syncCountdown(snap) {
  const g = challengeGoal(snap);
  const len = meta?.day ?? 0;
  const live = challengeState(g) === "live";
  if (countdownEl.hidden === live) countdownEl.hidden = !live;
  if (!live) return;
  // `before` — последний тик, на котором цель ещё берётся. Дни округляем
  // вверх: «осталось 0 дней» при живом сроке читалось бы концом, а на нулевом
  // тике месяц обязан читаться тридцатью днями, а не тридцатью одним.
  const left = g.before - snap.tick;
  const n = len > 0 ? Math.max(1, Math.ceil(left / len)) : left;
  const text = len > 0 ? `осталось ${days(n)}` : `осталось ${left}`;
  if (countdownEl.textContent !== text) countdownEl.textContent = text;
  const alarm = len > 0 && left < len;
  const warn = !alarm && len > 0 && left < 7 * len;
  countdownEl.classList.toggle("alarm", alarm);
  countdownEl.classList.toggle("warn", warn);
  const def = goalDef(g.def);
  liveTitle(
    countdownEl,
    `Испытание «${def.label || def.id}»: ${def.hint || ""}`,
  );
}

/// Итог испытания — на переходе из «месяц идёт» в «собрано» или «истёк».
function noteChallenge(snap) {
  const g = challengeGoal(snap);
  const now = challengeState(g);
  const was = challengeSeen;
  challengeSeen = now;
  if (was !== "live" || now === "live" || now === "none") return;
  // Финал партии старше и забирает узел (§12.159): итог встанет следом.
  if (!finaleEl.hidden) {
    challengeDue = g;
    return;
  }
  showChallengeEnd(g, snap);
}

/// Экран итога: один на оба исхода, и путей дальше у него четыре —
/// «Продолжить», «Начать сначала», «Загрузить сохранение», «В главное меню».
/// Промах по сроку не кончает партию (§12.158): «Продолжить» оставляет мир
/// целым, и отсчёт уступает обычному дню.
function showChallengeEnd(g, snap) {
  const def = goalDef(g.def);
  const parts = def.parts ?? [];
  const won = g.done;
  play(won ? "victory" : "goal");
  const lines = parts
    .map((part, i) => {
      let right;
      if (won) {
        const at = g.parts?.[i];
        right = at !== undefined && dayOf(at) ? `день ${dayOf(at)}` : "✓";
      } else {
        // Чего и сколько не хватило — поусловно, тем же счётом, что и
        // узкое место в панели (`GoalSnap::steps`).
        const [have, need] = g.steps?.[i] ?? [0, 0];
        right =
          have >= need
            ? "✓"
            : `<b class="short">${Math.max(0, have)} / ${need}</b>`;
        return `<div class="cat-row"><span>${esc(goalPartLabel(part))}</span>${right}</div>`;
      }
      return `<div class="cat-row"><span>${esc(goalPartLabel(part))}</span><b>${right}</b></div>`;
    })
    .join("");
  const title = won ? esc(def.label || def.id) : "Месяц истёк";
  const sub = won
    ? `уложились за ${days(dayOf(g.at) || 1)}`
    : `«${esc(def.label || def.id)}» не собран — вот чего не хватило`;
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">${title}</div>` +
    `<div class="cat-sub">${sub}</div>` +
    `<div class="finale-list">${lines}</div>` +
    (won
      ? ""
      : `<div class="cat-sub">партия цела: можно играть дальше без срока</div>`) +
    `<div class="finale-actions">` +
    `<button class="finale-close" data-end="go">Продолжить</button>` +
    `<button class="finale-close minor" data-end="again">Начать сначала</button>` +
    `<button class="finale-close minor" data-end="load">Загрузить сохранение</button>` +
    `<button class="finale-close minor" data-end="menu">В главное меню</button>` +
    `</div></div>`;
  finaleEl.dataset.hold = "1";
  finaleEl.hidden = false;
  // Паузу ставит общий `syncModalPause`, как у любого модала.
}

function endChoice(act) {
  if (act === "go") {
    closeFinale();
  } else if (act === "again") {
    // Выбор на итоге и есть согласие: спрашивать второй раз незачем.
    closeFinale();
    startGame("challenge");
  } else if (act === "load") {
    // Итог стоит, пока снимок не загрузится: отменённый выбор файла
    // возвращает к тем же четырём путям. Закроет его `ready` нового мира.
    pickSaveFile();
  } else if (act === "menu") {
    closeFinale();
    showMainMenu();
  }
}

/// Выбор файла снимка — один на настройки, итог испытания и главное меню:
/// второй `<input type=file>` разошёлся бы с первым поведением.
const savePicker = document.createElement("input");
savePicker.type = "file";
savePicker.accept = ".json,application/json";
savePicker.hidden = true;
document.body.appendChild(savePicker);
savePicker.addEventListener("change", async () => {
  const file = savePicker.files?.[0];
  if (!file) return;
  const json = await file.text();
  savePicker.value = ""; // иначе тот же файл второй раз не выберется
  hideMainMenu();
  worldAsked = true;
  worker.postMessage({ type: "load", json });
});

function pickSaveFile() {
  savePicker.click();
}

/// Новая партия в режиме `free` или `challenge`. Чистит автосейв и прочитанные
/// новости: у новой партии своя лента, а старые ключи гасили бы в ней новости,
/// которых игрок не видел (§12.120).
function startGame(mode) {
  localStorage.removeItem(SAVE_KEY);
  localStorage.removeItem(NEWS_SEEN_KEY);
  newsSeen = new Set();
  // Обжитая база (§12.501) — только если пролог уже пройден и игрок выбрал
  // его пропустить: новичку раскоп и есть обучение.
  settleStart = prologueSkipped();
  worker.postMessage({ type: "newGame", mode, settled: settleStart });
  hideMainMenu();
  if (settleStart) showSettling(0);
  worldAsked = true;
  // Темп сбрасывается вместе с базой: на ×10 первые сутки пролетают, пока
  // игрок читает записку, а на паузе новая партия выглядит сломанной.
  setSpeed(1);
}

function hideMainMenu() {
  menuEl.hidden = true;
}

/// Главное меню. Строится при каждом открытии и кадром не перерисовывается,
/// поэтому обычный `click` тут законен (ср. §12.84).
function showMainMenu() {
  hideLiveTip();
  const saved = localStorage.getItem(SAVE_KEY) !== null;
  const cdef = challengeDef();
  const month =
    cdef && meta?.day > 0 ? days(Math.round(cdef.before / meta.day)) : "";
  const item = (act, label, sub, primary) =>
    `<button class="menu-item${primary ? " primary" : ""}" data-menu="${act}">` +
    `<b>${esc(label)}</b><span>${esc(sub)}</span></button>`;
  let head = "";
  if (gameLive) {
    head = item(
      "resume",
      "Вернуться к партии",
      "продолжить с того же места",
      true,
    );
  } else if (saved) {
    head = item("continue", "Продолжить", "последнее автосохранение", true);
  }
  // Галочка пролога (§12.501) стоит в строке подписи «Новая игра», над обоими
  // режимами: под последним она читалась бы его настройкой. Видна только тому,
  // кто пролог прошёл: новичку раскоп у портала и есть обучение. Что она
  // делает — подсказкой у «i», чтобы меню не росло на абзац.
  const skip = prologueSkipped();
  const prologue = prologuePassed()
    ? `<span class="menu-opt">` +
      `<label class="menu-check${skip ? " on" : ""}" data-menu="prologue">` +
      `<i class="menu-box-tick">${skip ? "✓" : ""}</i>пропустить пролог` +
      `${DEBUG ? " · отладка" : ""}</label>` +
      `<span class="menu-info" data-tip="${esc(PROLOGUE_TIP)}">i</span></span>`
    : "";
  const modes = [
    item(
      "free",
      "Свободная игра",
      "без сроков: база растёт, как захотите",
      !gameLive && !saved,
    ),
  ];
  if (cdef) {
    modes.push(
      item(
        "challenge",
        `Испытание: ${(cdef.label || cdef.id).toLowerCase()}`,
        `${month ? `за ${month}` : "к сроку"}: ${cdef.hint || ""}`,
        false,
      ),
    );
  }
  menuEl.innerHTML =
    `<div class="menu-box"><div class="menu-title">SP / Эсперы</div>` +
    head +
    `<div class="menu-cap"><span>Новая игра</span>${prologue}</div>` +
    modes.join("") +
    `<div class="menu-sep"></div>` +
    item("load", "Загрузить файл", "снимок партии с диска", false) +
    `</div>`;
  menuEl.hidden = false;
}

menuEl.addEventListener("click", (e) => {
  const act = e.target.closest("[data-menu]")?.dataset.menu;
  if (!act) return;
  if (act === "resume") {
    hideMainMenu();
  } else if (act === "continue") {
    const saved = localStorage.getItem(SAVE_KEY);
    hideMainMenu();
    worldAsked = true;
    if (saved) worker.postMessage({ type: "load", json: saved });
  } else if (act === "free" || act === "challenge") {
    // Партия, которую затрёт новая, — идущая или в автосейве, — спрашивается:
    // автосохранение перепишет её через десяток секунд.
    const loses = gameLive || localStorage.getItem(SAVE_KEY) !== null;
    if (loses && !confirm("Начать новую партию? Текущая будет потеряна.")) {
      return;
    }
    startGame(act);
  } else if (act === "load") {
    pickSaveFile();
  } else if (act === "prologue") {
    setPrologueSkipped(!prologueSkipped());
    showMainMenu();
  }
});

// --- пролог и обжитая база (§12.501) ----------------------------------------
//
// Пролог — от портала до возвращения кота с осмотра входа; конец ставит ядро
// (`Snapshot::prologue_end`). Пройденный однажды, он отмечается **в профиле**,
// а не в партии: это знание игрока, и новая партия его не стирает. После этого
// меню предлагает новую партию «с обжитой базы» — её проходит автопилот ядра
// (`Sim::settle_step`), второй карты нет.

const PROLOGUE_KEY = "sp-prologue";

/// Режим отладки (§12.502): `?debug=1` в адресе. Пока он один — пропуск
/// пролога без пройденного пролога, чтобы после подъёма `FORMAT` (старые
/// снимки не грузятся) не раскапывать базу заново на каждом запуске. Профиль
/// он не трогает: отметки «пролог пройден» не ставит.
const DEBUG = (() => {
  try {
    return new URLSearchParams(location.search).get("debug") === "1";
  } catch {
    return false;
  }
})();
const PROLOGUE_SKIP_KEY = "sp-prologue-skip";

/// Подсказка у «i» галочки пролога в главном меню.
const PROLOGUE_TIP =
  "Партия начнётся с обжитой базы: завалы разобраны, находки починены, " +
  "местность вокруг шлюза исследована.\nРаботает в обоих режимах; " +
  "в испытании срок отсчитывается с этого момента.";

/// Партия, которую сейчас поднимает автопилот: портал не играем, а первым
/// снимком гасим новости и показываем сводку.
let settleStart = false;
let settleQuiet = false;

function prologuePassed() {
  if (DEBUG) return true;
  try {
    return localStorage.getItem(PROLOGUE_KEY) === "1";
  } catch {
    return false;
  }
}

/// Пропускать ли пролог в новой партии. Пока игрок не выбрал — пропускать:
/// тот, кто прошёл пролог, второй раз идёт за вылазками.
function prologueSkipped() {
  if (!prologuePassed()) return false;
  try {
    return localStorage.getItem(PROLOGUE_SKIP_KEY) !== "0";
  } catch {
    return true;
  }
}

function setPrologueSkipped(on) {
  try {
    localStorage.setItem(PROLOGUE_SKIP_KEY, on ? "1" : "0");
  } catch {
    // Хранилище закрыто — выбор живёт до перезагрузки меню.
  }
}

/// Отметка «пролог пройден» — по концу пролога в живой партии.
function notePrologue(snap) {
  if (snap.prologue_end == null || prologuePassed()) return;
  try {
    localStorage.setItem(PROLOGUE_KEY, "1");
  } catch {
    // Без хранилища меню просто не предложит пропуск.
  }
}

/// «Обживаемся…» — пока автопилот проходит пролог. Узел — главное меню: оно
/// и так стоит поверх мира, а мира за ним до `ready` нет.
function showSettling(share) {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
  menuEl.innerHTML =
    `<div class="menu-box"><div class="menu-title">Обживаемся…</div>` +
    `<div class="settle-bar"><i style="width:${pct}%"></i></div>` +
    `<div class="cat-sub">разбираем завалы и чиним находки</div></div>`;
  menuEl.dataset.settling = "1";
  menuEl.hidden = false;
}

function hideSettling() {
  if (!menuEl.dataset.settling) return;
  delete menuEl.dataset.settling;
  menuEl.hidden = true;
}

/// Сводка обжитой базы: что сделано за игрока. Слова общие, а не про
/// конкретные находки — автопилот работает намерениями, и сводка тоже.
function showSettledRecap(snap) {
  const g = challengeGoal(snap);
  const clock =
    g && meta?.day > 0
      ? `<div class="cat-sub">часы испытания пошли: ${days(Math.max(1, Math.ceil((g.before - snap.tick) / meta.day)))}</div>`
      : "";
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">База обжита</div>` +
    `<div class="cat-sub">пролог пропущен — всё как после него</div>` +
    `<div class="finale-list">` +
    `<div class="cat-row"><span>завалы разобраны</span><b>✓</b></div>` +
    `<div class="cat-row"><span>находки обследованы, починено всё, на что хватило материала</span><b>✓</b></div>` +
    `<div class="cat-row"><span>местность вокруг шлюза исследована — отряд в сборе</span><b>✓</b></div>` +
    `</div>` +
    clock +
    `<div class="finale-actions"><button class="finale-close">Играть</button></div></div>`;
  finaleEl.hidden = false;
}

// Пока стоит меню или итог испытания, клавиши игры молчат: пробел снял бы
// паузу за модалом, а цифры увели бы темп. Escape у меню идущей партии —
// «вернуться к ней».
window.addEventListener(
  "keydown",
  (e) => {
    const held = !menuEl.hidden || !!finaleEl.dataset.hold;
    if (!held) return;
    if (e.key === "Escape" && !menuEl.hidden && gameLive) hideMainMenu();
    e.stopPropagation();
    // Enter и пробел по кнопке меню или итога — её законный жест.
    const onButton =
      e.target instanceof HTMLButtonElement &&
      (menuEl.contains(e.target) || finaleEl.contains(e.target));
    if (e.key !== "Tab" && !onButton) e.preventDefault();
  },
  true,
);

// Рецепт и тема — по индексу палитры, как предмет: их `def` в снапшоте это
// номер записи, а не имя (в отличие от технологии).
function recipeLabel(def) {
  const d = (meta.recipes ?? [])[def];
  return d?.label || d?.id || "?";
}

// Название вылазки по индексу палитры — панели узла и миссии говорят о ней
// одним и тем же словом.
// Полоска домена: уровень, прогресс до следующего порога и причина, если он
// упёрся. **Одно выражение на панель кота и на «Личное дело»** — иначе они
// разойдутся в том, что считают потолком (§12.42).
// `flat` — не рисовать полоску, упёршуюся в потолок: она стоит полной всегда и
// не отвечает ни на один вопрос, ровно как полная шкала бодрости (§12.53).
// Причина остановки при этом остаётся словом строкой ниже («потолок», «предел:
// Ум 5»), то есть исчезает картинка, а не ответ. В «Личном деле» полоска
// остаётся: там навыки стоят столбиком и читаются друг относительно друга.
// Бодрость, сытость и здоровье — **одно выражение** на панель кота и на
// «Личное дело» (§12.341): пороги и слова под шкалой разойтись не могут.
function needBars(e, always) {
  const parts = [];
  // У бодрости два порога, и они забирают кота по-разному (§12.33): выше
  // `tired` он работает, ниже — уходит спать освободившись, ниже `critical` —
  // бросает начатое. Оба надо назвать словами: без них полоска на 30 % и
  // полоска на 10 % выглядят одинаково, а кот с них ведёт себя по-разному.
  // В панели — **только когда просели** (§12.53): полная шкала не отвечает ни
  // на один вопрос игрока, а три полных полоски подряд прячут ту одну, которая
  // и объясняет, почему кот ведёт себя странно. В «Личном деле» — всегда
  // (`always`, §12.341): там спрашивают «каков этот кот целиком», и полная
  // шкала там тоже ответ. «Просела» меряется **показанным** числом, а не сырым:
  // сытость тает каждый тик, и 998 из 1000 рисовалось бы полоской «100%» —
  // полной шкалой, которую правило и прячет.
  const energyPct =
    e.energy_max > 0 ? Math.round((e.energy / e.energy_max) * 100) : 100;
  if (e.energy_max > 0 && (always || energyPct < 100)) {
    const pct = energyPct;
    const spent = e.energy_critical > 0 && e.energy <= e.energy_critical;
    const note = spent
      ? "на исходе сил: бросит работу"
      : e.energy <= e.energy_tired
        ? "устал: доработает и пойдёт спать"
        : "";
    parts.push(
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>Бодрость</span><b>${pct}%</b></div>` +
        `<div class="bar"><i class="${spent ? "spent" : "rest"}" style="width:${pct}%"></i></div>` +
        (note ? `<div class="cat-sub">${note}</div>` : "") +
        "</div>",
    );
  }
  // Сытость — вторая потребность (§12.36). Цена голода списывается с бодрости,
  // а не со шкалы рядом, поэтому «голоден» надо назвать словом: иначе игрок
  // видит, что коты всё время спят, и не связывает это с пустым складом.
  const fedPct = e.fed_max > 0 ? Math.round((e.fed / e.fed_max) * 100) : 100;
  if (e.fed_max > 0 && (always || fedPct < 100)) {
    const pct = fedPct;
    const starving = e.fed <= 0;
    const note = starving
      ? "голодает: бодрость горит вдвое"
      : e.fed <= e.fed_hungry
        ? "проголодался"
        : "";
    parts.push(
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>Сытость</span><b>${pct}%</b></div>` +
        `<div class="bar"><i class="${starving ? "starving" : "fed"}" style="width:${pct}%"></i></div>` +
        (note ? `<div class="cat-sub">${note}</div>` : "") +
        "</div>",
    );
  }
  // Здоровье — третья шкала (§12.37). Её роняет только провал вылазки, поэтому
  // просевшая полоска всегда означает «этот кот только что вернулся с плохой
  // вылазки», а порог надо назвать словом: ниже него кота не берут в отряд, и
  // без подписи игрок прочитает молчащую кнопку как поломку.
  const healthPct =
    e.health_max > 0 ? Math.round((e.health / e.health_max) * 100) : 100;
  if (e.health_max > 0 && (always || healthPct < 100)) {
    const pct = healthPct;
    const hurt = e.health <= e.health_hurt;
    const note = hurt
      ? "ранен: не работает и в отряд не идёт"
      : e.health < e.health_max
        ? "царапины"
        : "";
    parts.push(
      '<div class="cat-skill">' +
        `<div class="cat-row"><span>Здоровье</span><b>${pct}%</b></div>` +
        `<div class="bar"><i class="${hurt ? "hurt" : "health"}" style="width:${pct}%"></i></div>` +
        (note ? `<div class="cat-sub">${note}</div>` : "") +
        "</div>",
    );
  }
  return parts;
}

function skillBlock(e, def, i, note, flat) {
  const s = e.skills?.[i];
  if (!s) return "";
  const levels = def.levels ?? [];
  const from = s.level > 0 ? levels[s.level - 1] : 0;
  // Врождённый предел — это не потолок навыка: полоска, вставшая на месте,
  // обязана назвать причину, иначе игрок прочтёт её как поломку (§12.42).
  const capped = s.cap > 0 && s.level >= s.cap;
  const born = capped && s.cap < levels.length;
  // next = 0 — навык на потолке: полоска полная, порога дальше нет.
  const pct =
    capped || s.next <= from
      ? 100
      : Math.round(((s.xp - from) / (s.next - from)) * 100);
  const why = born
    ? `предел: ${esc(statLabel(def.stat))} ${e.stats?.[statIndex(def.stat)] ?? 0}`
    : capped || s.next <= 0
      ? "потолок"
      : `${s.xp} / ${s.next}`;
  return (
    `<div class="cat-row"><span>${esc(def.label || def.id)}</span><b>${s.level}</b></div>` +
    (flat && capped
      ? ""
      : `<div class="bar"><i class="${born ? "capped" : ""}" style="width:${pct}%"></i></div>`) +
    // Заметка вида «сейчас не растёт» отвечает на «почему полоска стоит», а у
    // упёршегося в предел на тот же вопрос отвечает сама причина предела —
    // и она вернее: рост там не встал, он кончился (§12.42).
    `<div class="cat-sub">${capped ? why : (note ?? why)}</div>`
  );
}

// Имя отряда по клетке его стола (§12.300; номер по порядку `nodes`, §12.66,
// если имени игрок не дал — решает ядро). Пустая строка: кот ни в чьём отряде
// не числится либо стол снесли.
function nodeNameAt(x, y) {
  if (x < 0 || y < 0) return "";
  return (
    (lastSnap?.nodes ?? []).find((o) => o.x === x && o.y === y)?.name ?? ""
  );
}

// Надетое: снаряжение молча прибавляет отряду силы, и без этой строки игрок не
// свяжет пропавший со склада комбинезон с выросшим прогнозом вылазки (§12.29).
// Пустой комплект показываем тоже — иначе непонятно, что он бывает.
function gearLine(e) {
  const gear = e.gear ?? [];
  const force = gear.reduce(
    (sum, i) => sum + ((meta.items ?? [])[i]?.force ?? 0),
    0,
  );
  return gear.length
    ? `надето: ${gear.map((i) => esc(itemLabel(i))).join(" · ")} (+${force} к силе)`
    : "не экипирован";
}

// Что в лапах. Строка остаётся в панели, и `jobLabel` её не заменяет: «несёт
// Лом» он говорит только пока `job === "haul"`, а груз задачу переживает —
// усталость и рана отпускают кота вместе с ношей (§12.106), роняет её только
// заявка на вылазку (§12.38). У спящего с ломом в лапах панель иначе не
// сказала бы ничего, а лом при этом числится «валяющимся» в шапке.
function pawsLine(e) {
  const held = e.carrying > 0 ? ` ${esc(itemLabel(e.carrying_item))}` : "";
  return (
    (e.carry_max > 0
      ? `лапы ${e.carrying}/${e.carry_max}`
      : `в лапах ${e.carrying}`) + held
  );
}

function missionLabel(def) {
  // Полевой отряд без заказа (§12.498): `def` −1.
  if (def < 0) return "снаружи";
  const d = (meta.missions ?? [])[def];
  return d?.label || d?.id || "вылазка";
}

function topicLabel(def) {
  const d = (meta.research ?? [])[def];
  return d?.label || d?.id || "?";
}

function techLabel(id) {
  const def = (meta.research ?? []).find((r) => r.id === id);
  return def?.label || id;
}

function itemLabel(item) {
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
function itemName(item) {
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
function itemKnownName(item) {
  const st = stock[item] ?? {};
  if (!st.seen) return "??";
  return st.understood === false ? `${itemLabel(item)}(?)` : itemLabel(item);
}

function perkLabel(id) {
  const def = (meta.perks ?? []).find((p) => p.id === id);
  return def?.label || id;
}

// Парта хранит `id` навыка, а не его номер (§12.18) — отсюда поиск по имени, а
// не индексация, как у перков и технологий.
// Сядет ли выбранный кот за эту парту по второму клику (§12.85). Условия те же,
// что у `teach_at` в ядре, — но здесь они только выбирают слово: ошибись эта
// проверка, и хуже обещания «пойдут» не станет, а команду всё равно решает ядро.
// Приписан ли выбранный кот **к этой самой клетке** (§12.85): за эту парту или
// на эту рацию. Второй клик тогда ничего не меняет, и обещать перемену нечем.
function alreadyHere(def, x, y) {
  if (selectedUnits.length !== 1) return false;
  const cat = (lastSnap?.entities ?? []).find((e) => e.id === selectedUnits[0]);
  if (!cat) return false;
  // Кот уже послан сюда приказом (§12.86): второй клик повторит тот же приказ,
  // то есть не изменит ничего. Проверка стоит **до** ролей, потому что верна
  // для любой клетки — у пола других причин «уже здесь» нет вовсе.
  if (cat.order_x === x && cat.order_y === y) return true;
  if (def?.relay) return cat.post_x === x && cat.post_y === y;
  if (!isDesk(def)) return false;
  // У парты приписка к **домену**, а не к клетке (§12.84), поэтому «уже здесь»
  // значит «уже учится этому»: кот, идущий к соседней парте того же домена,
  // тоже никуда не денется. Позицию сюда добавлять нельзя — на дороге к парте
  // рамка снова загорелась бы, а это ровно тот случай, на котором её и
  // поймали: она обещает перемену коту, который и так идёт.
  return deskDomains(def).includes(cat.study);
}

/// Кто из выбранных котов сядет за парту по клику в эту клетку — в порядке
/// выбора, ровно так, как ядро разберёт приказы (§12.85, §12.287).
///
/// Мест — парты того же объекта (`ClassSnap.seats` из ядра), кликнутая
/// первой: занята она — `teach_at` сажает за соседнюю. Кому парта ничего не
/// даст, за неё не сядет, и места не займёт.
function deskWelcomes(def, x, y) {
  if (!isDesk(def) || !selectedUnits.length) return [];
  const domains = deskDomains(def);
  const ents = lastSnap?.entities ?? [];
  const seats = (lastSnap?.classes ?? []).find((c) =>
    c.seats.some(([sx, sy]) => sx === x && sy === y),
  )?.seats ?? [[x, y]];
  // Занятую парту ядро отклонит, и клик останется приказом: обещать за неё
  // учёбу — это соврать ровно там, где игрок и так удивится (§12.20).
  let free = seats.filter(
    ([sx, sy]) =>
      !ents.some(
        (e) =>
          !selectedUnits.includes(e.id) &&
          atStudy(e) &&
          e.x === sx &&
          e.y === sy,
      ),
  ).length;
  const out = [];
  for (const id of selectedUnits) {
    if (free <= 0) break;
    // Домен выбирает ядро (`teach_at`, §12.290): приписка, иначе первый по
    // списку парты, где есть куда расти. Здесь — только «сядет ли вообще».
    const cat = ents.find((e) => e.id === id);
    const gives = (k) => {
      const skill = cat?.skills?.[k];
      return skill && skill.xp < skill.desk;
    };
    const k = domains.includes(cat?.study) ? cat.study : domains.find(gives);
    if (k === undefined || !gives(k)) continue;
    out.push(id);
    free -= 1;
  }
  return out;
}

// Домены парты индексами палитры навыков (§12.290: `teaches` — список).
function deskDomains(def) {
  return (def?.teaches ?? [])
    .map((id) => (meta.skills ?? []).findIndex((s) => s.id === id))
    .filter((i) => i >= 0);
}

function isDesk(def) {
  return deskDomains(def).length > 0;
}

// «Наука» · «Связь» — чему учит парта.
function deskLabels(def) {
  return deskDomains(def)
    .map((i) => `«${esc(meta.skills[i].label)}»`)
    .join(", ");
}

function skillLabel(id) {
  const def = (meta.skills ?? []).find((s) => s.id === id);
  return def?.label || id;
}

// Врождённые параметры кандидата словами: «Ум 4 · Реакция 9 · Выносливость 6».
// serde-wasm-bindgen отдаёт отображение из YAML настоящим `Map`, как и цену.
function statsHint(stats) {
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

function statIndex(id) {
  return (meta.stats ?? []).findIndex((s) => s.id === id);
}

function statLabel(id) {
  const def = (meta.stats ?? []).find((s) => s.id === id);
  return def?.label || id;
}

function esc(s) {
  return String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}

// --- ввод -----------------------------------------------------------------

function tileAt(global) {
  if (!meta) return null;
  const p = world.toLocal(global);
  const tx = Math.floor(p.x / TILE);
  const ty = Math.floor(p.y / TILE);
  if (tx < 0 || ty < 0 || tx >= meta.width || ty >= meta.height) return null;
  return { tx, ty };
}

function isWalkable(tx, ty) {
  return mapCells && mapCells[ty * meta.width + tx] >= 0;
}

// Клетка, в которой кот **нарисован** (§12.140). Не то же, что клетка ядра:
// кот числится в той, из которой вышел, пока не дойдёт, — а попадание мышью
// обязано считаться по тому, что игрок видит. На ×1 кот идёт три клетки в
// секунду и в пути находится почти всегда: считай по ядру — и клик по бегущему
// коту промахивался бы почти каждый раз.
//
// Второго реестра ради этого не заводим: узел и есть источник.
function drawnCell(c) {
  return { x: Math.floor(c.x / TILE), y: Math.floor(c.y / TILE) };
}

function unitAt(tx, ty) {
  for (const [id, c] of units) {
    if (!c.visible) continue;
    const at = drawnCell(c);
    if (at.x === tx && at.y === ty) return id;
  }
  return null;
}

// Все коты на клетке — для панели. `unitAt` берёт первого и остаётся как есть:
// он в горячем пути `updateHover`, на каждом движении мыши. Порядок `units`
// идёт из порядка сущностей ECS и для показа недетерминирован, поэтому сортируем
// по имени: список, который сам себя перетасовывает, читается как мельтешение.
function unitsAt(tx, ty) {
  const found = [];
  for (const [id, c] of units) {
    if (!c.visible) continue;
    const at = drawnCell(c);
    if (at.x === tx && at.y === ty) found.push(id);
  }
  return found.sort();
}

// Узел связи в этой клетке — или `null`. Список приходит из ядра (§12.61):
// второй экземпляр правила «где узлы» в JS однажды разойдётся с картой.
//
// Отряд живёт за столом из восьми мест (§12.279), а адресуется первым из них:
// клик по любому стулу находит его по `seats`, которые тоже считает ядро.
function nodeAt(tx, ty) {
  return (
    (nodes ?? []).find(
      (n) =>
        (n.x === tx && n.y === ty) ||
        (n.seats ?? []).some(([sx, sy]) => sx === tx && sy === ty),
    ) ?? null
  );
}

// Отряд на работающем правиле автовылазки (§12.400, §12.438) — расписан, а не
// свободен: в штабе он не выбирается вовсе. Выбрать отряд значит собраться
// его куда-то отправить, а на чужой заказ ядро его не отпустит
// (`AutoRaids::claims`); свой заказ правило водит само. Либо правило, либо
// ручная отправка: вернуть отряд в руки — × в его строке правила (паузы у
// правила с §12.440 нет).
function squadRuled(n) {
  return !!n && n.auto >= 0;
}
const RULED_TIP =
  "Отряд на автомиссии: его водит правило, вручную его не отправить. " +
  "Чтобы выбрать отряд, поставьте правило на паузу (⏸) или снимите его (×)";

// Короткое слово «чем отряд занят» (§12.173): одно на строку панели «Отряды»
// и вкладку штаба (§12.337). У ушедших — стадия из ядра (§12.168), у
// собирающихся — где они в сборе, у отряда дома — «дома». Вкладка до §12.337
// писала «в поле» по `node.busy`, то есть с самого «Отправить», — и отряд,
// слушающий брифинг за столом, числился ушедшим.
function squadMark(m) {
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
function gatherWord(m) {
  if (m.march) return "идут к шлюзу";
  if (m.briefing) return "брифинг за столом";
  if (exits === 0) return "сели за стол, а шлюза нет";
  return "рассаживаются за столом";
}

// режим постройки: игрок тянет рамку, отпускание применяет её целиком
function rectOf(a, b) {
  return {
    x: Math.min(a.tx, b.tx),
    y: Math.min(a.ty, b.ty),
    w: Math.abs(a.tx - b.tx) + 1,
    h: Math.abs(a.ty - b.ty) + 1,
  };
}

// Один жест — одно сообщение: решение по рамке принимает ядро, а не рендер.
// Здесь оно принято быть и не может — списки чертежей и куч у нас из последнего
// снапшота, а на ×10 он отстаёт от симуляции на несколько тиков.
function applyDrag() {
  if (!dragFrom || !dragTo) return;
  const rect = rectOf(dragFrom, dragTo);
  play("blueprint");
  worker.postMessage({ type: "build", ...rect, tile: buildTile });
}

// `global` — где отпустили кнопку: подсветка сразу возвращается к одной клетке
// под курсором. Без этого рамка висела бы на экране до следующего движения мыши
// и читалась как «что-то ещё выделено».
function endDrag(apply, global) {
  // В режиме стройки карта только строит и стирает: клик по коту застраивает
  // клетку под ним, а не выбирает его. Режим виден целиком — стены опущены,
  // поверх сетка, — и выбор кота посреди разметки читался бы как промах.
  // Выбрать кота — выйти из «Постройки».
  if (dragFrom && apply) applyDrag();
  dragFrom = null;
  dragTo = null;
  hoverRect.clear();
  if (global) updateHover(global);
}

// Выбрать кота; `add` (Shift) — добавить в отряд или убрать из него.
function selectUnit(id, add) {
  if (!add) selectedUnits = [id];
  else if (selectedUnits.includes(id))
    selectedUnits = selectedUnits.filter((u) => u !== id);
  else selectedUnits.push(id);
  updateSelectionOverlay();
}

// Режим курсора. Приказ здесь **двухшаговый** (§12.58): первый клик по клетке
// только показывает, что на ней (и выбирает кота, если тот там стоит), а
// отправляет туда котов повторный клик по **той же** клетке.
//
// Так дороже ровно то, чем пользуются редко. Приказ в этой игре — намеренная
// оговорка к единственному правилу ввода (§12.16: «игрок размечает работу,
// исполнителя выбирает симуляция»), и в петле игры его нет вовсе: уборка,
// снаряжение, сон и дремота на котах, остальное — рамки и кнопки. А осмотр
// клетки нужен постоянно, и он теперь ничего не стоит и ничем не грозит.
//
// Таймера двойного клика нет намеренно: «повторный» здесь значит «клетка уже
// выбрана», и передумать можно сколько угодно долго — как и не спешить.
function command(global, add) {
  const t = tileAt(global);
  if (!t) return;
  const same =
    selectedCell && selectedCell.x === t.tx && selectedCell.y === t.ty;
  // Панель следует за кликом всегда, даже когда тот же клик отдаёт приказ:
  // иначе клетку под котом не осмотреть вовсе — клик по ней выбирает кота, и
  // получается замкнутый круг.
  selectedCell = { x: t.tx, y: t.ty };
  revealSection(t.tx, t.ty);
  const hit = unitAt(t.tx, t.ty);
  // Shift — чистый набор отряда, обеими руками: приказа он не даёт никогда, и
  // клетку под собой не взводит. Иначе шаг «набрал троих» пришлось бы считать
  // первым кликом, и четвёртый Shift-клик угонял бы отряд.
  if (add) {
    if (hit) selectUnit(hit, true);
    else updateSelectionOverlay();
    return;
  }
  // Повторный клик по клетке с котом, когда никто не выбран, снова выбирает
  // его: снятие выделения (второй клик) оставляет клетку выбранной, и без этой
  // оговорки третий клик уходил бы в приказ пустому списку — то есть молча не
  // делал бы ничего.
  if (!same || (hit && !selectedUnits.length)) {
    if (hit) selectUnit(hit);
    else updateSelectionOverlay();
    return;
  }
  // Повторный клик по осмотренной клетке, когда котов не выбрано, снимает
  // выделение, как Escape (§12.430): приказывать некому, и второй клик иначе
  // не делал бы ничего.
  if (cellDeselects()) {
    clearSelection();
    return;
  }
  const hand = handOnCell();
  if (hand && HAND_DOORS[hand]) {
    // Окно открывается **на клике**, а не когда кот дошёл (§12.349, §12.101):
    // второй клик — осознанный жест, и что откроется, подсказка назвала
    // заранее. Кот идёт к шлюзу, только когда в штабе выбрано дело.
    if (hand === "nearby") openRaidWindow(null, null, selectedUnits);
    else {
      const e = lastSnap?.entities?.find((u) => u.id === selectedUnits[0]);
      if (e && e.crew_x !== -1) openRaidWindow(e.crew_x, e.crew_y);
      else openRaidWindow();
    }
    return;
  }
  if (hand && HAND_WORDS[hand]) {
    // Метки приказа нет: работают с соседней клетки, и встать на эту кот не обязан.
    for (const id of selectedUnits) {
      worker.postMessage({ type: "move", id, x: t.tx, y: t.ty });
      orders.delete(id);
    }
  } else if (hand) {
    // Отказ назван в панели, клик ничего не отдаёт.
  } else if (cellReleases()) {
    selectedUnits = [];
  } else if (isWalkable(t.tx, t.ty)) {
    // Приказ уходит каждому выбранному: коты друг друга не блокируют, и толпа
    // на одной клетке — законное состояние (см. `set_target` в ядре).
    for (const id of selectedUnits) {
      worker.postMessage({ type: "move", id, x: t.tx, y: t.ty });
      orders.set(id, { x: t.tx, y: t.ty });
    }
  }
  updateSelectionOverlay();
}

// Приказ с вещью (§12.303): что он значит, решает ядро (`hand_tag`), а вид только
// называет. Ответ едет снимком и подписан клеткой — чужой клетке он не годится.
const HAND_WORDS = {
  take: "взять из кучи",
  put: "положить сюда",
  // Руина отвечает работой над собой (§12.379): пойдёт именно этот кот.
  examine: "исследовать",
  repair: "починить",
  // Завал отвечает разбором (§12.395): тот же снос, что у кнопки «Расчистить»
  // (§12.448 — глагол один на кнопку в панели и на инструмент в тулбаре).
  dismantle: "расчистить завал",
  site: "отнести на стройку",
  shop: "отнести к станку",
};
// Шлюз — дверь в штаб (§12.349): второй клик команды в мир не шлёт, а
// открывает окно. Свободного кота ждёт «Пошарить рядом», кота из отряда —
// штаб его отряда. Тег считает ядро (`gate_door`).
const HAND_DOORS = {
  nearby: "пошарить рядом",
  squad: "штаб отряда",
};
const HAND_REFUSALS = {
  full: "Сюда не положить: ячейка полна",
  refuses: "Сюда не положить: ячейка этого не принимает",
  unneeded: "Здесь этот груз не нужен",
  booked: "Не взять: всё обещано покупателю",
  unreachable: "Не дойти",
  asleep: "Кот спит и приказ не примет",
  // Ремонт без материала на базе (§12.419): тот же `fix_why`, что гасит кнопку.
  lacks: "Не починить: нет материала",
  // Материал стоит в постройке (§12.424): снос возвращает цену.
  built: "Не починить: материал в постройке — разберите её, и он вернётся",
  // Знакомство с ценой (§12.426): называть незнакомое раньше находки нельзя.
  unseen: "Не починить: чем — пока неясно",
  unknown: "Не починить: нужно то, чего база ещё не видела",
};
const PILE_WHY = {
  untidy: "Лежит: не помечено на склад",
  nostore: "Лежит: нет склада",
  noroom: "Лежит: на складах нет места для этого",
  waiting: "Ждёт свободного кота",
};
let handKey = "";
function handAimKey() {
  return selectedCell
    ? `${selectedUnits[0] ?? ""}@${selectedCell.x},${selectedCell.y}`
    : "";
}
function syncHandAim() {
  const key = handAimKey();
  if (key === handKey) return;
  handKey = key;
  worker.postMessage({
    type: "setHandAim",
    aim: selectedCell && {
      key,
      id: selectedUnits[0] ?? "",
      x: selectedCell.x,
      y: selectedCell.y,
    },
  });
}
// Рамка наведения спрашивает ядро о клетке под курсором — тем же
// `hand_tag`, что и выбранная клетка, но отдельным прицелом: выбранная клетка
// держит панель, а курсор бегает.
let hoverAimKey = "";
function hoverKey() {
  return hoverTile && selectedUnits.length
    ? `${selectedUnits[0]}@${hoverTile.x},${hoverTile.y}`
    : "";
}
function syncHoverAim() {
  const key = hoverKey();
  if (key === hoverAimKey) return;
  hoverAimKey = key;
  worker.postMessage({
    type: "setHoverAim",
    aim: key && {
      key,
      id: selectedUnits[0],
      x: hoverTile.x,
      y: hoverTile.y,
    },
  });
}
// Что сейчас решает вид рамки: прицел и ответ на него. Сменилось — перерисовать.
function hoverSig() {
  const k = hoverKey();
  const h = lastHover && lastHover.key === k ? lastHover.verb : "?";
  return `${k}|${h}`;
}
function handOnCell() {
  const h = lastHand;
  return h && h.key === handAimKey() && selectedUnits.length ? h.verb : "";
}

// Клик по функциональной клетке раскрывает её раздел тулбара (§12.55). Это
// **только вид**: ни одной команды отсюда не уходит, и решение по-прежнему
// принимается в одном месте — просто игрок туда попадает, ткнув в комнату.
//
// Открываем на первом клике, а не на втором: осмотр и есть «покажи, что тут», а
// второй клик занят приказом.
function revealSection(tx, ty) {
  if (!mapCells || !meta) return;
  const tile = mapCells[ty * meta.width + tx];
  const def = tile >= 0 ? meta.palette[tile] : null;
  const section = def ? cellSection(def) : null;
  // Раздела нет — раскрывать нечего, и уже открытый не трогаем: захлопывать
  // палитру на каждый клик по полу значит отбирать у игрока инструмент.
  if (section && sections.some((s) => s.title === section)) openOnly(section);
}

// Что сделает повторный клик по выбранной клетке. Обе половины считаются одним
// местом на троих читателей — сам клик, уголки на карте и строка в панели: то,
// что игрок видит обещанным, и то, что он получает, обязано быть одним
// выражением, иначе обещание однажды разойдётся с делом (§4.4).
//
// Отпустит — если единственный выбранный кот стоит на этой самой клетке: слать
// его туда, где он уже есть, нечего.
function cellReleases() {
  if (!selectedCell || selectedUnits.length !== 1) return false;
  return unitAt(selectedCell.x, selectedCell.y) === selectedUnits[0];
}

// Снимет выделение — если котов не выбрано и на клетке кота нет (§12.430);
// с котом на клетке второй клик снова выбирает его (см. `command`).
function cellDeselects() {
  if (!selectedCell || selectedUnits.length) return false;
  return !unitAt(selectedCell.x, selectedCell.y);
}

// Взведена — если по клетке есть кого отправить и есть куда идти.
function cellIsArmed() {
  if (!selectedCell || !selectedUnits.length) return false;
  return isWalkable(selectedCell.x, selectedCell.y) && !cellReleases();
}

function cssColor(n) {
  return `#${n.toString(16).padStart(6, "0")}`;
}

// Как выглядит текущий режим ввода: подпись, цвет хрома (плашка и рамка вокруг
// карты) и `tint` — цвет самого размечаемого тайла. Единственное место, где это
// решается: хром, курсор и подсветка клетки обязаны говорить одно и то же,
// иначе игрок сверяет два разных сигнала.
//
// Хром и `tint` разведены намеренно: на карте рамка обязана быть цветом того,
// что игрок ставит (это ответ на «что именно»), а плашка — заметной (ответ на
// «я в режиме»), и тёмный пол в этой роли не работает.
function modeChrome() {
  if (mode === "build") {
    if (buildStruct >= 0) {
      const d = meta?.structures?.[buildStruct];
      const name = d ? d.label || d.id : buildStruct;
      // Четверть оборота названа словом прямо в плашке: у объекта поворот —
      // половина решения, и «R — повернуть» игрок обязан прочесть до клика.
      return {
        key: "build",
        label: `СТРОЙКА: ${name} · R — повернуть (${buildRot * 90}°)`,
        color: COLORS.build,
        tint: COLORS.build,
      };
    }
    if (!toolInHand()) {
      return {
        key: "build",
        label: "СТРОЙКА: выберите, что строить",
        color: COLORS.build,
        tint: null,
      };
    }
    if (buildTile === RUBBLE_TOOL) {
      return {
        key: "erase",
        label: "РАСЧИСТКА: клик или рамка · Esc или ПКМ — выход",
        color: COLORS.erase,
        tint: null,
      };
    }
    if (buildTile < 0) {
      return {
        key: "erase",
        label: "СНОС: клик или рамка · Esc или ПКМ — выход",
        color: COLORS.erase,
        tint: null,
      };
    }
    const p = meta?.palette?.[buildTile];
    return {
      key: "build",
      label: `СТРОЙКА: ${p ? p.label || p.id : buildTile}`,
      color: COLORS.build,
      tint: paletteColors[buildTile] ?? COLORS.build,
    };
  }
  return { key: "cursor", label: "", color: COLORS.select, tint: null };
}

// Красит окно под режим: плашка над картой, обводка самого поля и курсор. Режим
// липкий (после мазка не сбрасывается), поэтому «я всё ещё в стройке» обязано
// читаться до клика — периферийным зрением и там, куда игрок смотрит.
function applyModeChrome() {
  syncWallsDown();
  // Смена инструмента: тайл → объект или выход из режима гасит зелёные клетки
  // сразу, не дожидаясь следующей маски (§12.302).
  drawPlaceable();
  const m = modeChrome();
  stageEl.classList.remove("mode-cursor", "mode-build", "mode-erase");
  stageEl.classList.add(`mode-${m.key}`);
  stageEl.style.setProperty("--mode-color", cssColor(m.color));
  // Разметка модальна: пока она идёт, «управлять» нечем. Признак висит на
  // `body`, а не на тулбаре, потому что правые панели ему не родня, а гасить их
  // надо тем же переключателем. Панели перерисовываются каждым снапшотом
  // целиком, поэтому запрет обязан жить в CSS: любой список «что отключить»
  // пришлось бы восстанавливать каждый кадр.
  document.body.classList.toggle("marking", m.key !== "cursor");
  const banner = document.getElementById("mode-banner");
  if (!banner) return;
  // Свотч тайла — тем же приёмом, что и в кнопках тулбара: подпись говорит, что
  // ставим, а квадратик — каким это будет на карте.
  banner.innerHTML = m.tint
    ? `<span class="sw" style="background:${cssColor(m.tint)}"></span>${m.label}`
    : m.label;
}

// Заказать у ядра маску правила доступа под то, что игрок держит в руке и
// куда целится. Рамку шлём вместе с тайлом: внутри неё правило считается с
// накоплением, как при самой разметке, — иначе превью обещало бы девять полок
// из мазка три на три, а разметилось бы восемь.
//
// Силуэт объекта в руке, уже повёрнутый: `[[dx, dy, тайл], ...]` от левого
// верхнего угла. Считает его **ядро** и присылает все четыре четверти разом
// (§12.162) — поворот это правило, и посчитанный второй раз здесь он однажды
// нарисует рамку, которую фасад отклонит (инвариант 14).
function structShape() {
  // ⚠️ Режим спрашивается **здесь**, а не только у вызывающего: силуэт рисуется
  // из `updateHover`, который зовётся и в курсоре тоже, — и объект, оставшийся
  // в руке после ухода из «Постройки», рисовал бы себя вечно. Хуже того,
  // зелёным: маску в курсоре не заказывают вовсе, а без маски отказ не
  // показывается, и на карте висел бы силуэт, обещающий постройку, которой
  // никто не просил.
  if (mode !== "build" || buildStruct < 0) return null;
  return meta?.structures?.[buildStruct]?.shapes[buildRot % 4] ?? null;
}

// Свободные слоты объекта в руке (§12.283), уже повёрнутые: `[[dx, dy], ...]`
// от того же угла, что и силуэт. Считает ядро — по той же причине.
function structSlots() {
  if (mode !== "build" || buildStruct < 0) return [];
  return meta?.structures?.[buildStruct]?.slots?.[buildRot % 4] ?? [];
}

// Прямоугольник, который объект займёт, поставленный якорем в клетку.
//
// Слоты (§12.283) входят в прямоугольник: стол стоит посередине своих мест, и
// рамка без них была бы рамкой одного стола.
function structRect(shape, tx, ty) {
  let w = 0;
  let h = 0;
  for (const [dx, dy] of [...shape, ...structSlots()]) {
    if (dx + 1 > w) w = dx + 1;
    if (dy + 1 > h) h = dy + 1;
  }
  return { x: tx, y: ty, w, h };
}

// Шлём только на изменение: `pointermove` частит, а лишнее сообщение заставляет
// воркер считать маску, которую он уже посчитал.
function askBuildMask(r) {
  const build = mode === "build";
  const structure = build ? buildStruct : -1;
  // Объект и тайл взаимно исключают друг друга, и ядро спрашивают по-разному:
  // у тайла «можно ли сюда его», у объекта «встанет ли отсюда весь штамп».
  const tile = build && structure < 0 ? (buildTile ?? -1) : -1;
  const rect = r ? [r.x, r.y, r.w, r.h] : [0, 0, 0, 0];
  const key = `${tile}:${structure}:${buildRot}:${rect.join(",")}`;
  if (key === maskAsked) return;
  maskAsked = key;
  // Курсор и ластик правилу не подчиняются. «Расчистить» — подчиняется
  // (§12.432): его маска — неразмеченный завал.
  if (tile < 0 && tile !== RUBBLE_TOOL && structure < 0 && buildMask) {
    buildMask = null;
    drawPlaceable();
  }
  worker.postMessage({
    type: "setBuildTile",
    tile,
    rect,
    structure,
    rot: buildRot,
  });
}

// Зелёные клетки «сюда можно» (§12.302) — та же маска, что даёт кресты в
// рамке, только по всей карте. Своей арифметики здесь нет: считает ядро, и
// второй экземпляр правила показал бы зелёной клетку, которую фасад отклонит
// (инвариант 14). Без маски (`null` — правило к тайлу не применимо, ластик,
// курсор) слой пуст: «можно везде» мы не знаем.
//
// У объекта-штампа маска отвечает про **якорь** — «встанет ли отсюда весь
// штамп», — и якорь это левый верхний угол. Покрась его одного, и область
// читалась бы сдвинутой влево-вверх от комнаты, куда объект на деле встаёт.
// Поэтому красится **след**: все клетки, которые займёт хоть одна разрешённая
// постановка (силуэт и свободные слоты, тот же, что рисует рамка). Это не
// правило, а геометрия уже посчитанного ответа: силуэт и слоты присылает ядро.
function placeableArea() {
  if (!buildMask || mode !== "build") return null;
  const shape = structShape();
  if (!shape) return buildMask;
  const W = meta.width;
  const H = buildMask.length / W;
  const foot = [...shape.map(([dx, dy]) => [dx, dy]), ...structSlots()];
  const area = new Uint8Array(buildMask.length);
  for (let i = 0; i < buildMask.length; i++) {
    if (!buildMask[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    for (const [dx, dy] of foot) {
      const fx = x + dx;
      const fy = y + dy;
      if (fx < W && fy < H) area[fy * W + fx] = 1;
    }
  }
  return area;
}

// Клетки руин (§12.376, §12.379): рамка и знак глагола — приглашение, а не
// правило: что сделает клик, решает ядро (`fix_at`, `hand_tag`). С §12.417
// тем же «?» помечен завал с находкой (`holds`): ремонт шлюза ждёт его
// детали, и без метки игрок не знает, какой из завалов разбирать.
function syncRuins() {
  // Руина говорит сама, что с ней делать (§12.379): `examine`, потом `repair`.
  // Ворот у этого нет — кнопка в панели клетки и приказ коту работают сразу.
  const pal = meta?.palette ?? [];
  const cells = [];
  // Ремонт, чью цену база ещё не видела целиком (§12.427, §12.428), знака
  // не получает: с
  // клеткой пока ничего не сделать, а мигающий ключ звал бы к кнопке, которой
  // в панели нет. Список считает ядро (`ruins_mute`, тот же `fix_why`).
  const mute = new Set(lastSnap?.ruins_mute ?? []);
  // Куда не дотянется ни один кот (§12.431, `cells_far` из ядра), рамки нет, а
  // знак приглушён: пульс звал бы к клетке, где клик ответит «не дойти».
  const far = new Set(lastSnap?.cells_far ?? []);
  if (mapCells) {
    for (let i = 0; i < mapCells.length; i++) {
      const def = pal[mapCells[i]];
      if (def?.examine) cells.push([i, "examine"]);
      else if (def?.repair && !mute.has(i)) cells.push([i, "repair"]);
      // Завал с находкой (§12.417): `holds` у тайла — под ним что-то лежит.
      // Знак — «?», как у необследованной руины: «здесь неизвестное, клик
      // покажет». Что именно, не говорим — иначе находка не находка. Клик
      // при этом разбирает (`dismantle`), а не обследует: знак тут про
      // неизвестность, а не про глагол. С §12.418 признак — `veiled` у тайла:
      // под завалом бывает и не ящик (пыльный стол).
      else if (def?.veiled) cells.push([i, "examine"]);
    }
  }
  const key = cells
    .map(([i, v]) => `${i}${v[0]}${far.has(i) ? "f" : ""}`)
    .join(",");
  if (key === ruinKey) return;
  ruinKey = key;
  for (const n of ruinFrames.removeChildren()) n.destroy();
  for (const n of ruinMarks.removeChildren()) n.destroy();
  const W = meta.width;
  const size = TILE * 0.62;
  for (const [k, [i, verb]] of cells.entries()) {
    const x = i % W;
    const y = (i - x) / W;
    const frame = new Graphics()
      .rect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2)
      .stroke({ color: COLORS.placeable, width: 2.5 });
    // Фаза — по порядку рамки, а не случайная: детерминирована и между
    // перерисовками не скачет, пока набор руин тот же. Шаг — золотой угол
    // (137°), так что любые две соседние рамки расходятся почти в противофазу.
    // От индекса клетки фазу не брать: у шлюза и ящика стартовой карты она
    // совпала бы до 9°.
    frame.phase = (k * 2.399963) % (2 * Math.PI);
    if (far.has(i)) frame.destroy();
    else ruinFrames.addChild(frame);
    const mark = new Graphics(ruinGlyphContext(verb));
    mark.scale.set(size / 24);
    mark.x = x * TILE + (TILE - size) / 2;
    mark.y = y * TILE + (TILE - size) / 2;
    mark.tint = COLORS.placeable;
    if (far.has(i)) mark.alpha = 0.4;
    ruinMarks.addChild(mark);
  }
}

function drawPlaceable() {
  placeGfx.clear();
  const area = placeableArea();
  if (!area) return;
  const W = meta.width;
  const H = area.length / W;
  const ok = (x, y) => x >= 0 && y >= 0 && x < W && y < H && area[y * W + x];
  let any = false;
  for (let i = 0; i < area.length; i++) {
    if (!area[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    placeGfx.rect(x * TILE + 3, y * TILE + 3, TILE - 6, TILE - 6);
    any = true;
  }
  if (!any) return;
  // Одна заливка на все квадраты: путь общий, и это один разбор фигуры, а не
  // по разбору на клетку.
  placeGfx.fill({ color: COLORS.placeable, alpha: 0.16 });
  // Граница области — ярко (§12.302): бледные квадраты говорят «тут можно»,
  // а край отвечает на вопрос, который задают глазами, — «докуда». Ребро
  // рисуется с разрешённой стороны, полосой внутри клетки: у двух областей,
  // разделённых одной запрещённой клеткой, края не сливаются в один.
  const B = 2;
  for (let i = 0; i < area.length; i++) {
    if (!area[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    const px = x * TILE;
    const py = y * TILE;
    if (!ok(x, y - 1)) placeGfx.rect(px, py, TILE, B);
    if (!ok(x, y + 1)) placeGfx.rect(px, py + TILE - B, TILE, B);
    if (!ok(x - 1, y)) placeGfx.rect(px, py, B, TILE);
    if (!ok(x + 1, y)) placeGfx.rect(px + TILE - B, py, B, TILE);
  }
  placeGfx.fill({ color: COLORS.placeable, alpha: 0.9 });
}

// Та же маска или другая. Байт на клетку — сравнить её дешевле, чем перерисовать
// рамку, а меняется она редко: только когда игрок ведёт мышь или строят коты.
function sameMask(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Подсказка у курсора (§12.431): что сделает клик по клетке под ним — словом,
// там, куда игрок смотрит. Панель клетки стоит в дальнем углу, и на первом
// завале партии её не читали: игрок не знал, что завал разбирают. Глагол
// приходит из ядра (`hand_tag` по прицелу наведения) — вид только называет его
// теми же словами, что панель (`HAND_WORDS`, `HAND_REFUSALS`). Без выбранного
// кота клик лишь осматривает, поэтому у завала и руины подсказка ведёт к
// кнопке панели, а не обещает разбор. На ходьбе и пустом полу молчит: «клик —
// идти» над каждой клеткой — шум.
const handTipEl = document.getElementById("handtip");
let handTipOut = true; // курсор ушёл со сцены
let handTipText = "";
function handTipFor() {
  if (handTipOut || mode !== "cursor" || !hoverTile || !meta || !mapCells)
    return ["", ""];
  if (topWindow()) return ["", ""];
  const { x, y } = hoverTile;
  if (unitAt(x, y)) return ["", ""];
  if (selectedUnits.length) {
    if (!lastHover || lastHover.key !== hoverKey()) return ["", ""];
    const v = lastHover.verb;
    if (HAND_WORDS[v]) return [`клик — ${HAND_WORDS[v]}`, "act"];
    if (HAND_DOORS[v]) return [`клик — откроется: ${HAND_DOORS[v]}`, "act"];
    if (HAND_REFUSALS[v]) return [HAND_REFUSALS[v], "no"];
    return ["", ""];
  }
  const i = y * meta.width + x;
  const def = meta.palette[mapCells[i]];
  const mute = (lastSnap?.ruins_mute ?? []).includes(i);
  const verb = isRubble(def)
    ? "Расчистить"
    : def?.examine
      ? "Исследовать"
      : def?.repair && !mute
        ? "Починить"
        : "";
  if (!verb) return ["", ""];
  const name = def.label || def.id;
  if ((lastSnap?.cells_far ?? []).includes(i))
    return [`${name}: пока не дотянуться`, "no"];
  if (selectedCell && selectedCell.x === x && selectedCell.y === y)
    return [`${name}: кнопка «${verb}» — в панели справа`, "act"];
  return [`${name}: клик — что с ним делать`, "act"];
}
function syncHandTip() {
  if (!handTipEl) return;
  const [text, tone] = handTipFor();
  const sig = `${tone}|${text}`;
  if (sig !== handTipText) {
    handTipText = sig;
    handTipEl.textContent = text;
    handTipEl.className = tone;
    handTipEl.hidden = !text;
  }
  if (text && hoverAt) {
    // У правого и нижнего края окна подсказка встаёт по другую сторону
    // курсора — обрезанная фраза не подсказывает ничего.
    const r = app.canvas.getBoundingClientRect();
    const cx = r.left + hoverAt.x;
    const cy = r.top + hoverAt.y;
    const w = handTipEl.offsetWidth;
    const h = handTipEl.offsetHeight;
    const left = cx + 16 + w > innerWidth - 8 ? cx - 12 - w : cx + 16;
    const top = cy + 18 + h > innerHeight - 8 ? cy - 10 - h : cy + 18;
    handTipEl.style.left = `${Math.max(8, left)}px`;
    handTipEl.style.top = `${Math.max(8, top)}px`;
  }
}

function updateHover(global) {
  hoverAt = { x: global.x, y: global.y };
  const t = tileAt(global);
  hoverRect.clear();

  // Объект рисуется **силуэтом**, а не рамкой: у него своя форма, и Г-образный
  // штамп, показанный прямоугольником, обещал бы клетки, которых он не займёт.
  // Рамкой при этом остаётся ответ ворот: у объекта запрещена только постановка
  // целиком, и красить половину силуэта было бы враньём (§12.160).
  const shape = structShape();
  if (shape) {
    const r = t && structRect(shape, t.tx, t.ty);
    askBuildMask(r);
    if (!r) return;
    const ok = buildMask ? buildMask[r.y * meta.width + r.x] : 1;
    const m = modeChrome();
    const col = m.tint ?? m.color;
    for (const [dx, dy, tile] of shape) {
      const px = (r.x + dx) * TILE;
      const py = (r.y + dy) * TILE;
      hoverRect
        .rect(px, py, TILE, TILE)
        .fill({ color: paletteColors[tile] ?? col, alpha: 0.32 })
        .stroke({ color: col, width: 2, alpha: 0.85 });
    }
    // Свободные слоты (§12.283) — пунктиром и без заливки: штамп их не
    // строит, а держит. Видно до клика, какое место объект займёт собой.
    for (const [dx, dy] of structSlots()) {
      const px = (r.x + dx) * TILE;
      const py = (r.y + dy) * TILE;
      const seg = TILE / 4;
      for (let i = 0; i < 4; i += 2) {
        const a = i * seg + 3;
        const b = a + seg;
        hoverRect
          .moveTo(px + a, py + 3)
          .lineTo(px + b, py + 3)
          .moveTo(px + a, py + TILE - 3)
          .lineTo(px + b, py + TILE - 3)
          .moveTo(px + 3, py + a)
          .lineTo(px + 3, py + b)
          .moveTo(px + TILE - 3, py + a)
          .lineTo(px + TILE - 3, py + b);
      }
      hoverRect.stroke({ color: col, width: 1.5, alpha: 0.7 });
    }
    if (!ok) {
      // Крест один на весь объект, а не по клетке: отказ у него один.
      for (const [dx, dy] of shape) {
        const px = (r.x + dx) * TILE;
        const py = (r.y + dy) * TILE;
        hoverRect
          .rect(px + 1, py + 1, TILE - 2, TILE - 2)
          .fill({ color: COLORS.erase, alpha: 0.3 });
      }
      hoverRect
        .moveTo(r.x * TILE + 6, r.y * TILE + 6)
        .lineTo((r.x + r.w) * TILE - 6, (r.y + r.h) * TILE - 6)
        .moveTo((r.x + r.w) * TILE - 6, r.y * TILE + 6)
        .lineTo(r.x * TILE + 6, (r.y + r.h) * TILE - 6)
        .stroke({ color: COLORS.erase, width: 3, alpha: 0.95 });
    }
    return;
  }

  // Режим курсора: без выбранного кота рамки нет вовсе (клик по любой клетке
  // значит одно — осмотр, и рамка ничего не различала бы), а с котом она
  // называет цветом, что сделает приказ сюда (`hand_tag` из ядра): ход, дело
  // с вещью или дверь, отказ. Над котом — выбор: клик возьмёт его.
  if (mode === "cursor") {
    hoverTile = t ? { x: t.tx, y: t.ty } : null;
    syncHoverAim();
    hoverDrawn = hoverSig();
    syncHandTip();
    askBuildMask(null);
    if (!t || !selectedUnits.length) return;
    let col = null;
    if (unitAt(t.tx, t.ty)) col = COLORS.select;
    else {
      const k = hoverKey();
      // Ответ ещё не приехал — кадр без рамки лучше вспышки не того цвета.
      if (!lastHover || lastHover.key !== k) return;
      const v = lastHover.verb;
      if (HAND_WORDS[v] || HAND_DOORS[v]) col = COLORS.act;
      else if (v) col = COLORS.erase;
      else if (isWalkable(t.tx, t.ty)) col = COLORS.select;
    }
    if (col == null) return;
    hoverRect
      .rect(t.tx * TILE, t.ty * TILE, TILE, TILE)
      .fill({ color: col, alpha: 0.2 })
      .stroke({ color: col, width: 2, alpha: 0.85 });
    return;
  }
  hoverTile = null;
  syncHoverAim();
  syncHandTip();

  // Во время протяжки показываем всю рамку — даже если курсор ушёл за карту.
  const r = dragFrom
    ? rectOf(dragFrom, dragTo)
    : t && { x: t.tx, y: t.ty, w: 1, h: 1 };
  askBuildMask(r);
  if (!r) return;
  const m = modeChrome();
  const col = m.tint ?? m.color;
  hoverRect
    .rect(r.x * TILE, r.y * TILE, r.w * TILE, r.h * TILE)
    .fill({ color: col, alpha: 0.28 })
    .stroke({ color: col, width: 3, alpha: 0.9 });

  // Клетки, которых правило доступа не пускает (§12.111), перечёркнуты **до**
  // жеста. Рамка применяется целиком, и молча не разметившаяся её часть
  // читается как поломка: отказ обязан быть назван до клика (§12.53).
  if (!buildMask) return;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if (x < 0 || y < 0 || x >= meta.width || y >= meta.height) continue;
      if (buildMask[y * meta.width + x]) continue;
      const px = x * TILE;
      const py = y * TILE;
      hoverRect
        .rect(px + 1, py + 1, TILE - 2, TILE - 2)
        .fill({ color: COLORS.erase, alpha: 0.3 });
      hoverRect
        .moveTo(px + 6, py + 6)
        .lineTo(px + TILE - 6, py + TILE - 6)
        .moveTo(px + TILE - 6, py + 6)
        .lineTo(px + 6, py + TILE - 6)
        .stroke({ color: COLORS.erase, width: 2, alpha: 0.95 });
    }
  }
}

app.stage.on("pointerdown", (e) => {
  // Правая и средняя кнопки двигают камеру (§12.321) и в мир ничего не шлют.
  if (e.button !== 0) return;
  if (mode === "cursor") {
    command(e.global, e.shiftKey);
    return;
  }
  const t = tileAt(e.global);
  if (!t) return;
  // Клик по клетке в режиме стройки без инструмента — выход из режима, как
  // Escape (§12.457): раздел сворачивается, режим уходит. Клетку он при этом
  // не выбирает — один жест, одно действие.
  if (!toolInHand()) {
    openOnly(null);
    if (mode !== "cursor") selectCursor();
    return;
  }
  // Объект ставится одним кликом: размер у него свой, и тянуть его рамкой
  // значило бы дать игроку выбрать то, что уже выбрано в рулсете (§12.162).
  if (buildStruct >= 0) {
    worker.postMessage({
      type: "place",
      structure: buildStruct,
      x: t.tx,
      y: t.ty,
      rot: buildRot,
    });
    return;
  }
  dragFrom = t;
  dragTo = t;
  updateHover(e.global);
});
app.stage.on("pointermove", (e) => {
  const t = tileAt(e.global);
  if (dragFrom && t) dragTo = t;
  updateHover(e.global);
});
app.stage.on("pointerup", (e) => endDrag(true, e.global));
// Курсор ушёл со сцены — применяем последнюю рамку в пределах карты: бросать
// уже нарисованное выделение обиднее, чем применить его на клетку меньше.
app.stage.on("pointerupoutside", (e) => endDrag(true, e.global));

// Камера с мыши и клавиш (§12.321). Слушатели — на самом холсте: колесо над
// панелью обязано прокручивать панель, а не карту под ней.
//
// Колесо у браузера одно на три жеста, и путать их нельзя:
// - **щипок трекпада** — колесо с `ctrlKey` (так шлют все браузеры): зум;
// - **два пальца** — колесо мелкими пиксельными шагами: сдвиг, в любую сторону;
// - **колесо мыши** — крупные щелчки: зум, плавный.
// Мышь от трекпада отличаем по самому событию (`wheelKind`), и решение
// **держится весь жест** — пока события идут без паузы: инерция трекпада под
// конец даёт шаги, похожие на мышь, и карта переключалась бы с хода на зум.
const WHEEL_GAP = 200; // мс тишины — и следующий жест опознаётся заново
let wheelGesture = null; // { kind, at }

function wheelKind(e) {
  if (e.ctrlKey) return "pinch";
  // Firefox отдаёт колесо мыши строками, трекпад — пикселями.
  if (e.deltaMode !== 0) return "mouse";
  // Chrome и Safari: у трекпада устаревший `wheelDeltaY` ровно −3·deltaY, у
  // мыши — кратен 120. Firefox поле тоже знает, но отвечает и на мышь, и на
  // трекпад иначе, — поэтому проверка только в одну сторону.
  const legacy = e.wheelDeltaY;
  if (legacy && legacy === -3 * e.deltaY) return "pad";
  if (legacy && legacy % 120 === 0 && e.deltaX === 0) return "mouse";
  // Остальное (Windows и прочее): мышь шлёт целые крупные шаги без
  // горизонтали, трекпад — мелкие и дробные.
  if (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50)
    return "mouse";
  return "pad";
}

app.canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const r = app.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    const now = performance.now();
    // Щипок перебивает жест всегда: пальцы могли разъехаться посреди сдвига.
    if (e.ctrlKey || !wheelGesture || now - wheelGesture.at > WHEEL_GAP)
      wheelGesture = { kind: wheelKind(e), at: now };
    wheelGesture.at = now;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const dx = e.deltaX * unit;
    const dy = e.deltaY * unit;
    if (wheelGesture.kind === "pad") {
      // Shift с вертикальной прокруткой — горизонталь, как у страницы.
      if (e.shiftKey && !dx) panBy(-dy, 0);
      else panBy(-dx, -dy);
      return;
    }
    if (wheelGesture.kind === "pinch") {
      zoomGoal = null;
      // Один шаг щипка не больше ×1.5: Firefox изредка шлёт выброс.
      const d = Math.max(-40, Math.min(40, dy));
      zoomAt(sx, sy, Math.exp(-d * 0.01));
      return;
    }
    // Мышь: щелчок — ×1.16 вне зависимости от того, сколько пикселей на
    // щелчок насчитал браузер (100 в Chrome, три строки в Firefox).
    if (!dy) return;
    const notches = Math.max(1, Math.min(4, Math.abs(dy) / 100));
    zoomToward(sx, sy, Math.pow(1.16, -Math.sign(dy) * notches));
  },
  { passive: false },
);
// Сафари шлёт щипок своими событиями жеста (`scale` от начала жеста), а не
// колесом с `ctrlKey`; без запрета он масштабирует всю страницу целиком. Если
// тот же щипок пришёл и колесом, жест молчит: иначе зум удвоился бы.
let gestureScale = 1;
app.canvas.addEventListener("pointerleave", () => {
  handTipOut = true;
  syncHandTip();
});
app.canvas.addEventListener("pointermove", () => {
  handTipOut = false;
});
app.canvas.addEventListener("gesturestart", (e) => {
  e.preventDefault();
  gestureScale = 1;
});
app.canvas.addEventListener("gesturechange", (e) => {
  e.preventDefault();
  const k = e.scale / gestureScale;
  gestureScale = e.scale;
  if (
    wheelGesture?.kind === "pinch" &&
    performance.now() - wheelGesture.at < 300
  )
    return;
  const r = app.canvas.getBoundingClientRect();
  zoomGoal = null;
  zoomAt(e.clientX - r.left, e.clientY - r.top, k);
});
app.canvas.addEventListener("gestureend", (e) => e.preventDefault());
app.ticker.add((t) => easeZoom(t.deltaMS));
app.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
// Тянут правой или средней кнопкой: { id, x, y, button, sx, sy, moved }.
// Короткий правый клик без протяжки — шаг назад из режима стройки, как Escape
// (§12.492): жанровый жест «положить инструмент». Протяжка дальше порога —
// сдвиг камеры, и клика уже нет.
let camDrag = null;
const CAM_CLICK_SLOP = 6;
app.canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 1 && e.button !== 2) return;
  e.preventDefault();
  camDrag = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    button: e.button,
    sx: e.clientX,
    sy: e.clientY,
    moved: false,
  };
  app.canvas.setPointerCapture(e.pointerId);
});
app.canvas.addEventListener("pointermove", (e) => {
  if (!camDrag || e.pointerId !== camDrag.id) return;
  panBy(e.clientX - camDrag.x, e.clientY - camDrag.y);
  camDrag.x = e.clientX;
  camDrag.y = e.clientY;
  if (
    Math.hypot(e.clientX - camDrag.sx, e.clientY - camDrag.sy) > CAM_CLICK_SLOP
  )
    camDrag.moved = true;
});
const endCamDrag = (e) => {
  if (!camDrag || e.pointerId !== camDrag.id) return;
  const click =
    e.type === "pointerup" && camDrag.button === 2 && !camDrag.moved;
  camDrag = null;
  if (click && mode !== "cursor") stepOutOfBuild();
};
app.canvas.addEventListener("pointerup", endCamDrag);
app.canvas.addEventListener("pointercancel", endCamDrag);

// Клавиши сдвига держат, а не жмут: направление собирается из зажатых, а едет
// карта тикером — с повтором клавиатуры она дёргалась бы рывками.
const PAN_KEYS = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [1, 0],
  ArrowLeft: [1, 0],
  KeyD: [-1, 0],
  ArrowRight: [-1, 0],
};
const panHeld = new Set();
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Окно накрывает карту, и стрелки в нём — его прокрутка, а не камера.
  if (topWindow()) return;
  if (PAN_KEYS[e.code]) {
    panHeld.add(e.code);
    e.preventDefault();
  } else if (e.code === "Home" && !e.repeat) {
    resetCam();
  }
});
window.addEventListener("keyup", (e) => panHeld.delete(e.code));
window.addEventListener("blur", () => panHeld.clear());
app.ticker.add((t) => {
  if (!panHeld.size) return;
  let dx = 0;
  let dy = 0;
  for (const code of panHeld) {
    dx += PAN_KEYS[code][0];
    dy += PAN_KEYS[code][1];
  }
  const step = (PAN_SPEED * t.deltaMS) / 1000;
  panBy(Math.sign(dx) * step, Math.sign(dy) * step);
});
// Тулбар растёт с раскрытой «Постройкой», колонка справа — с панелями: полоса
// меняется без ресайза окна. Карту при этом **не вписываем заново** (она
// прыгала бы под курсором на каждом раскрытии раздела), а лишь зажимаем в
// новую полосу — так край не уходит под выросшую палитру.
{
  const watch = new ResizeObserver(() => layout(true));
  for (const id of ["toolbar", "side"]) {
    const el = document.getElementById(id);
    if (el) watch.observe(el);
  }
}

// Клавиши. Escape — отмена начатой протяжки: единственный способ передумать, не
// отпуская кнопку (уже применённую рамку отменяет ластик).
//
// Время — на пробеле и цифрах: рука игрока и так на мыши, а темп меняют чаще
// всего остального. Пробел **переключает** паузу и возвращает тот темп, на
// котором остановились, — «пауза» и «×1» это разные вещи, и терять ×10 из-за
// секундной остановки обидно.
// Клавишу узнаём по `code`, а не по `key`: `code` — это физическая кнопка, и он
// одинаков в любой раскладке. Цифровой ряд и цифровой блок — одно и то же.
const SPEED_KEYS = {
  Digit1: 1,
  Numpad1: 1,
  Digit2: 5,
  Numpad2: 5,
  Digit3: 10,
  Numpad3: 10,
};

// Снять выделение целиком: и клетку, и котов.
function clearSelection() {
  selectedCell = null;
  selectedUnits = [];
  updateSelectionOverlay();
}

// Команда, отданная мимо карты, — это «я закончил с этой клеткой»: отряд ушёл,
// сделка заказана, кот нанят — подсветка клетки и её панель уже про прошлое.
//
// Снимается **только клетка и только на действии**, меняющем мир. Две границы,
// и обе намеренные. Переключить раздел тулбара или заглянуть в «Правила» — это
// осмотр, такой же, как сам выбор клетки, и терять от него выделение обидно;
// поэтому правило живёт в отправке команды, а не в общем слушателе документа.
// А выбор котов переживает действие: он дороже клика по карте (Shift-набор
// отряда) и нужен подряд — поучить, отправить, снарядить. Снимает его целиком
// только Escape.
//
// Приказ котам (`move`) сюда не входит: он уходит с карты, и клетка, в которую
// пошли, — ровно то, что игрок сейчас и разглядывает.
// Набор состава и приписка связиста (§12.60, §12.61) — тоже исключение, но с
// §12.80 по другой причине: обе уходят **из штаба**, а он модальное окно поверх
// карты. Клетку под ним игрок не разглядывает и не выбирал заново — снимать её
// на каждый щелчок по коту значит молча стирать выделение, к которому он
// вернётся, закрыв окно.
const KEEPS_CELL = new Set([
  // «Пошарить рядом» уходит из штаба, а он стоит поверх карты (§12.349).
  "scavenge",
  // Полевой отряд (§12.498) — приказы из штаба, по тому же доводу.
  "sortie",
  "fieldGo",
  "fieldOrder",
  "fieldHome",
  "move",
  "postRelay",
  "unpostRelay",
  "setRole",
  "newSquad",
  "deleteSquad",
  "enlist",
  "dismiss",
  // Пометка «на склад» (§12.95) и отмена заказа (§12.96) — команды, кнопки
  // которых стоят в самой панели клетки: снять выделение значило бы закрыть
  // панель тем же кликом, которым её нажали. У пометки это сделало бы «снять
  // пометку» недостижимой, у заказа — спрятало бы ответ («станок свободен»).
  "store",
  "cancelCraft",
  // «Обследовать» и «Починить» у руины (§12.379) — там же и по тому же
  // доводу: ответ («обследование 40 %») стоит в этой же панели.
  "fix",
  // «Разобрать» у завала (§12.381) — там же и по тому же доводу.
  "dismantle",
  // Набор ящика (§12.195) — там же и по тому же доводу: значки стоят в панели
  // самой клетки, и снятое выделение закрыло бы её тем же кликом, которым
  // игрок только что выбрал предмет. А выбирают тут по нескольку подряд.
  "setBin",
  // Снятие с учёбы (§12.147) — там же и по тому же доводу: кнопка стоит в
  // панели парты, и снятое выделение спрятало бы ответ («парта свободна»).
  "unteach",
  // «Учить» (§12.196, §12.325) — из «Личного дела» и из списка слота в штабе,
  // модалов поверх карты: довод `setOutfit`.
  "teach",
  // Приписка снаряжения (§12.268) — из окна «Личное дело», модала поверх
  // карты: гасить под ним выделение значит стирать то, к чему вернутся.
  "setOutfit",
  // Рюкзак (§12.499) — там же и по тому же доводу.
  "setKit",
  // Галочка «учиться в простое» (§12.314) — там же и по тому же доводу.
  "setSelfStudy",
  // «Отменить» у темы (§12.233) — там же: снятое выделение спрятало бы ответ
  // («лаборатория свободна»).
  "cancelResearch",
  // Имя отряда (§12.300) — из штаба, модала поверх карты: довод `setOutfit`.
  "renameSquad",
]);

// --- свет (прототип, `light.js`) ---------------------------------------------
let lightUi = null;
const STRESS_LABEL = { 0: "обычная", 1: "лампа на клетку", 10: "10 на клетку" };

/// Подписи раздела «Свет» — только на изменении (§12.84): зовут их клик,
/// ползунок и клавиша L, а не кадр.
function syncLightUi() {
  if (!lightUi) return;
  const p = lighting.prefs();
  const text = (el, html) => {
    if (el.innerHTML !== html) el.innerHTML = html;
  };
  text(
    lightUi.on,
    `<span class="sw sw-cursor"></span><span>Свет: ${p.on ? "вкл" : "выкл"}</span>`,
  );
  text(
    lightUi.mode,
    `<span class="sw sw-cursor"></span><span>Режим: ${p.hdr ? "HDR" : "простой"}</span>`,
  );
  lightUi.mode.classList.toggle("snd-off", !lighting.canHdr);
  text(
    lightUi.cycle,
    `<span class="sw sw-cursor"></span><span>День и ночь: ${p.cycle ? "вкл" : "выкл"}</span>`,
  );
  text(
    lightUi.stress,
    `<span class="sw sw-cursor"></span><span>Нагрузка: ${STRESS_LABEL[p.stress]}</span>`,
  );
  for (const key of [
    "shade",
    "glow",
    "soft",
    "sat",
    "exposure",
    "norm",
    "bloom",
    "bump",
    "round",
  ]) {
    const u = lightUi[key];
    if (u.range.value !== String(p[key])) u.range.value = String(p[key]);
    u.val.textContent = String(p[key]);
  }
  lightUi.stats.classList.toggle("off", !p.on);
}

/// Цифры раздела — раз в секунду, вместе со счётчиком кадров в шапке.
function syncLightStats() {
  if (!lightUi) return;
  const n = lighting.count();
  const cost = lighting.takeCost().toFixed(2);
  const bake = lighting.bakeCost().toFixed(1);
  lightUi.stats.textContent =
    n === "выкл"
      ? "свет выключен"
      : `источников ${n} · ${cost} мс на кадр · запекание ${bake} мс` +
        (lighting.prefs().hdr
          ? ` · автоэкспозиция ×${lighting.autoExposure().toFixed(2)}`
          : "");
}

// --- звук (§12.253) -----------------------------------------------------------
let soundQuiet = true;
let awaySeen = null;
let knownSeen = -1;
let teachSeen = null;
let soundBtn = null;
let soundBusBtns = [];

function toggleSound() {
  setMuted(!soundPrefs().mute);
  syncSoundBtn();
}
function syncSoundBtn() {
  if (!soundBtn) return;
  const on = !soundPrefs().mute;
  soundBtn.innerHTML = `<span class="sw sw-cursor"></span><span>Звук: ${on ? "вкл" : "выкл"}</span>`;
  const p = soundPrefs();
  for (const b of soundBusBtns) {
    const bon = p.on[b.dataset.bus];
    b.innerHTML = `<span class="sw sw-cursor"></span><span>${b.dataset.label}: ${bon ? "вкл" : "выкл"}</span>`;
    b.classList.toggle("snd-off", !on || !bon);
  }
}

// Клик интерфейса — одним слушателем на документе, как подсказки (§12.125):
// кнопки пересоздаются кадром, и свой слушатель на каждой умер бы вместе с ней.
// Погашенная (`.off`) отвечает глухим «отказом».
document.addEventListener(
  "mousedown",
  (e) => {
    const b = e.target.closest?.("button, .tool, .sec-head, .speed");
    if (!b) return;
    play(b.closest(".off") ? "deny" : "click");
  },
  true,
);

// Отряд вернулся: кот был `away` и стал дома. Сравнение между снимками, базовую
// линию снимает первый снимок мира (`awaySeen = null` на `ready`).
function soundSquads(snap) {
  const now = new Set(
    snap.entities.filter((e) => e.away && !e.captive).map((e) => e.id),
  );
  if (awaySeen && !soundQuiet) {
    for (const id of awaySeen) {
      const e = snap.entities.find((x) => x.id === id);
      if (e && !e.away) {
        play("squad");
        break;
      }
    }
  }
  awaySeen = now;
}

// Звонок на урок (§12.326): учитель дошёл до кафедры и начал учить — занятие
// `teach` у стоящего кота появилось между снимками. Стоящего, а не идущего:
// звонок — это начало урока, а не решение его начать. Базовую линию снимает
// первый снимок мира (`teachSeen = null` на `ready`), иначе загрузка партии с
// идущим уроком прозвенела бы сразу.
function soundLessons(snap) {
  const now = new Set(
    snap.entities
      .filter((e) => e.job === "teach" && !e.moving)
      .map((e) => e.id),
  );
  if (teachSeen && !soundQuiet && [...now].some((id) => !teachSeen.has(id)))
    play("bell");
  teachSeen = now;
}

// Тема изучена: число `known` у тем выросло между снимками. Базовая линия —
// первый снимок мира (`knownSeen = -1` на `ready`), иначе загрузка партии
// сыграла бы фанфару за каждую давно изученную тему.
function soundResearch(snap) {
  const n = (snap.topics ?? []).filter((t) => t.known).length;
  if (knownSeen >= 0 && n > knownSeen && !soundQuiet) play("research");
  knownSeen = n;
}

function sendAction(msg) {
  worker.postMessage(msg);
  if (KEEPS_CELL.has(msg.type)) return;
  selectedCell = null;
  updateSelectionOverlay();
}

// Shift держат, а не нажимают: кнопки сделок и рецептов обязаны перерисоваться
// на зажатие и на отпускание. `blur` здесь не перестраховка — отпустят клавишу
// в другом окне, и кнопка навсегда останется «×25».
function setShift(on) {
  if (shiftHeld === on) return;
  shiftHeld = on;
  syncTradeButtons();
  syncCraftSize();
}

window.addEventListener("keydown", (e) => {
  // ⚠️ Пока печатают в поле, клавиши игры молчат (§12.92). Пробел ставит паузу,
  // а цифры переключают скорость — без этой строки набор «100» в пороге уводил
  // бы игру в ×1. Проверка общая, а не про конкретное поле: следующее заведут
  // через полгода и об этом не вспомнят.
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === "Shift") setShift(true);
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  // Поворот объекта в руке (§12.162). До «Escape», потому что своей ветки не
  // делит ни с чем: буквенная часть клавиатуры в игре свободна целиком.
  // Маску и силуэт пересчитываем сразу, по последней позиции курсора: без
  // этого повёрнутый объект появился бы, только когда игрок дёрнет мышь.
  if (e.code === "KeyM") {
    toggleSound();
    return;
  }
  // Прототип света: L — вкл/выкл, Shift+L — стресс (лампа на каждой клетке).
  if (e.code === "KeyL") {
    if (e.shiftKey) lighting.toggleStress();
    else lighting.toggle();
    syncLightUi();
    return;
  }
  if (e.code === "KeyV") {
    toggleView();
    return;
  }
  if (e.code === "KeyR" && buildStruct >= 0) {
    buildRot = (buildRot + 1) % 4;
    applyModeChrome();
    askBuildMask(null);
    if (hoverAt) updateHover(hoverAt);
    return;
  }
  if (e.code === "Escape" || e.key === "Escape") {
    // Модальные окна закрываются первыми: они поверх всего, и пока открыто
    // такое окно, «отменить» может значить только «закрыть его» (§12.71).
    // Список у них общий с `closeOtherWindows` — второй экземпляр уже однажды
    // разошёлся с первым и оставил «Покупку» без Escape.
    // Список слота в штабе — поверх окна, значит закрывается раньше него.
    if (closeSlotPop()) return;
    // Правка состава (§12.359) — внутри штаба, значит снимается раньше окна.
    if (crewEdit && topWindow()?.[0] === "raid") {
      crewEdit = null;
      renderRaidWindow();
      return;
    }
    if (closeAnyWindow()) return;
    if (dragFrom) {
      endDrag(false);
      return;
    }
    // Дальше Escape отменяет ровно одно — и начинает с самого навязчивого.
    // Режим разметки липкий (§12.62) и держит на прицеле каждый клик по карте,
    // поэтому выходит первым; выделение подождёт второго нажатия.
    // Инструмент в руке кладётся первым нажатием, раздел «Постройка»
    // сворачивается вторым — вместе с ним уходит и режим.
    if (mode !== "cursor") {
      stepOutOfBuild();
      return;
    }
    // Режима нет — снимаем выделение целиком: и клетку, и котов. Клика,
    // который снимал бы выбор с пустого места, в двухшаговой модели нет
    // (§12.58): любой клик по карте что-нибудь да выбирает.
    if (selectedCell || selectedUnits.length) {
      clearSelection();
      return;
    }
    // Снимать нечего — сворачиваем раздел тулбара. Последняя ступень
    // намеренно: раздел ничего не держит на прицеле и никого не выделяет,
    // он лишь занимает место, — а Escape отменяет по одному за нажатие,
    // начиная с самого навязчивого.
    if (openSection !== null) openOnly(null);
    return;
  }
  if (e.code === "Space" || e.key === " ") {
    // Иначе пробел «нажимает» кнопку в фокусе — а это может оказаться вылазка
    // или найм: клавиша одна, а цена ошибки разная.
    e.preventDefault();
    setSpeed(speed > 0 ? 0 : lastSpeed);
    return;
  }
  const speedKey = SPEED_KEYS[e.code] ?? SPEED_KEYS["Digit" + e.key];
  if (speedKey) setSpeed(speedKey);
});

window.addEventListener("keyup", (e) => {
  if (e.key === "Shift") setShift(false);
});
window.addEventListener("blur", () => setShift(false));

// Набранное в поле порога, но ещё не отданное ядру, досылаем: игрок ушёл из
// окна, ждать продолжения нечего, а потерять его настройку — хуже, чем
// применить её на мгновение раньше (§12.89). Слушатель один на всё приложение:
// у самих полей жизнь короче окна (окно «Склад» пересобирается на каждом
// открытии), и слушатель на каждом из них копился бы с ними.
window.addEventListener("blur", () => endNumEdit(true));
// Уход со вкладки — тот же случай: воркер в этот момент пишет автосейв (§12.45),
// и набранное обязано попасть в него, а не пропасть вместе со вкладкой. На
// `blur` окна тут полагаться нельзя: браузер не обязан гасить фокус поля,
// уводя вкладку в фон.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) endNumEdit(true);
});

// --- тулбар ---------------------------------------------------------------

// Цена тайла: по цветной фишке на каждый нужный предмет. Порядок — как в
// палитре предметов, чтобы он совпадал со счётчиками в шапке (в самой цене
// он алфавитный: в рулсете это отображение).
// `veiled` — показывать ли незнакомое игроку «??» вместо глифа (§12.131).
//
// Включают его **две** строки (§12.426): цена ремонта руины — она сама находка,
// и деталь в ней называется, только когда её принесли, — и добыча заказа
// вылазки: обещание
// принести то, чего база ещё не видела, интереснее названного, а первое
// знакомство должно случаться в момент, когда кот тащит это к шлюзу, а не в
// таблице заказов. Везде остальное (цена тайла, цена темы, вход рецепта, «не
// хватает» у площадки) флаг не ставится и ставиться не должен: там предмет
// назван **требованием**, и скрытая цена — это отказ без причины (§12.53).
//
// Число при этом видно всегда: «сколько» — не спойлер, а вес решения.
function costChips(cost, veiled = false) {
  // serde-wasm-bindgen отдаёт YAML-отображение настоящим `Map`, а не объектом:
  // цена приходит как `Map { "scrap" => 1 }`.
  const entries =
    cost instanceof Map ? [...cost.entries()] : Object.entries(cost ?? {});
  if (!entries.length) return "";
  const chips = (meta.items ?? [])
    .map((it, i) => {
      const found = entries.find(([id]) => id === it.id);
      if (!found) return "";
      const known = !veiled || (stock[i] ?? {}).seen;
      const mark = known
        ? itemGlyph(i)
        : `<i class="chip veiled" data-tip="Что это — узнаете, когда принесут">??</i>`;
      return `${mark}${found[1]}`;
    })
    .filter(Boolean)
    .join(" ");
  return `<span class="cost">${chips}</span>`;
}

// Разделы тулбара: раскрыт ровно один. Инструментов стало на четыре механики
// больше, чем помещается в экран, и список уезжал под записку — а листать
// скроллом то, чем пользуешься каждые пять секунд, хуже, чем один клик.
const sections = [];
// Какой раздел открыт, помним между перестройками: иначе после каждого
// возвращения к палитре её пришлось бы раскрывать заново.
//
// Начинаем со свёрнутого (`null` — законное состояние, а не «раздел
// потерялся»): первый экран партии — это карта и записка, а раскрытый раздел
// стоит одного клика, и этот клик и есть решение «хочу строить».
let openSection = null;

// Разделы-инструменты: они переключают режим разметки, поэтому в самом режиме
// остаются живыми (§12.62). Всё остальное в тулбаре и в правых панелях — это
// «управлять», а не «размечать», и на время разметки глушится: рука уже на
// карте, и клик мимо инструмента почти всегда промах, а не намерение.
// «Лом» здесь вместе с «Постройкой» намеренно: рамка на склад — та же разметка,
// и гонять игрока через курсор между двумя рамками было бы налогом на ровном
// месте.
// С §12.451 разделов два и оба — инструменты: «Приказы» держат «Расчистить» и
// «Снести», то есть ту же разметку, и глушить их на время разметки нельзя.
const TOOL_SECTIONS = new Set(["Постройка", "Приказы"]);

// `sw` — класс образца слева от заголовка, как у кнопок-дверей выше: раздел
// стоит в одном столбце с ними, и заголовок без значка выпадает из ряда. Ряд
// этот не декоративный — по цвету образца игрок и находит нужную строку.
// Значка нет там, где красить нечем: «Правила» и «Партия» не про место на
// карте и не про предмет, а глиф, обозначающий отвлечённое, — это уже не
// существительное, а ярлык (§12.109).
function mkSection(el, title, sw) {
  const sec = document.createElement("div");
  if (!TOOL_SECTIONS.has(title)) sec.classList.add("gated");
  const head = document.createElement("button");
  // `lit` — «этим можно пользоваться прямо сейчас», яркость кнопок-дверей.
  // У раздела-инструмента она постоянна: нажать «Постройку» можно всегда.
  head.className = TOOL_SECTIONS.has(title) ? "sec-head lit" : "sec-head";
  const mark = sw ? `<span class="sw ${sw}"></span>` : "";
  head.innerHTML =
    `<span class="sec-title">${mark}<span>${esc(title)}</span></span>` +
    `<span class="chev">›</span>`;
  // Повторный клик по открытому разделу его закрывает: заголовок — это
  // переключатель, а не только «открыть». «Свёрнуто всё» и так законное
  // состояние (см. `openOnly`), просто попасть в него мышью было нельзя.
  head.addEventListener("click", () =>
    openOnly(openSection === title ? null : title),
  );
  const body = document.createElement("div");
  body.className = "sec-body";
  sec.appendChild(head);
  sec.appendChild(body);
  el.appendChild(sec);
  sections.push({ title, head, body });
  return body;
}

// Группа окна «Настройки» (§12.312). Узлы строит `buildToolbar`, и живут они всю
// партию: их держат покадровые `sync*`, поэтому окно их только показывает.
let settingsBody = null;
let setWinOpen = false;
function mkSetGroup(title, first = false) {
  const head = document.createElement("div");
  head.className = "set-head";
  head.textContent = title;
  const body = document.createElement("div");
  body.className = "sec-body";
  if (first) settingsBody.prepend(head, body);
  else settingsBody.append(head, body);
  return body;
}

function openSetWindow() {
  if (setWinOpen) return;
  closeOtherWindows("settings");
  setWinOpen = true;
  mkWindow(
    setWinEl,
    "Настройки",
    () => closeSetWindow(),
    true,
  ).list.appendChild(settingsBody);
  setWinEl.hidden = false;
}

function closeSetWindow() {
  if (!setWinOpen) return;
  setWinOpen = false;
  settingsBody.remove();
  setWinEl.hidden = true;
  setWinEl.innerHTML = "";
  hideLiveTip();
}

// `title === null` значит «свёрнуто всё» — состояние стартового экрана и
// законный выбор игрока, а не «раздел потерялся».
//
// Времени раздел не касается: разметка идёт при любом темпе (§12.86).
function openOnly(title) {
  // Уходя из «Постройки», игрок список уже видел (§12.120, §12.126): гасим
  // метку на **выходе**, а не на входе, — иначе она стирается тем же
  // движением, которым он пошёл смотреть. Дверь наружу здесь одна на все
  // способы уйти: клик по заголовку, другой раздел, клик по клетке.
  if (openSection === "Постройка" && title !== "Постройка") {
    readNews("tile");
    // ⚠️ **Уход из «Постройки» кладёт инструмент из рук.** Режим липкий
    // намеренно (после мазка не сбрасывается), но липкость эта — про палитру,
    // открытую под рукой: свернув раздел или открыв соседний, игрок сказал «я
    // тут закончил», а мышь по карте продолжала бы строить. Плашка «СТРОЙКА:
    // Пол» уходит вместе с режимом — тем же `applyModeChrome`, что её и
    // ставит; гасить её отдельно, оставив режим, значило бы размечать вслепую,
    // тем более что свечение по периметру сейчас выключено.
    if (mode !== "cursor") selectCursor();
  }
  // Раскрытая «Постройка» и есть режим стройки: стены опускаются и карта
  // перестаёт выбирать котов ещё до того, как взят инструмент, — режим виден
  // с первого клика, а не со второго.
  if (title === "Постройка" && openSection !== title) selectBuildIdle();
  openSection = title;
  for (const s of sections) {
    const on = s.title === title;
    s.head.classList.toggle("active", on);
    s.body.hidden = !on;
  }
  syncToolbarBare();
}

// Двери-инструменты в рейке (§12.451): «Постройки» и «Приказы» раскрывают
// свою панель рядом с рейкой, а не окно — в режиме стройки карта обязана быть
// видна (§12.101). Открытое окно дверь снимает: игрок пошёл к карте. Повторный
// клик по открытой — свернуть, то есть вернуться на «Базу».
function toggleToolDoor(title) {
  const shown = openSection === title && !topWindow();
  closeAllWindows();
  openOnly(shown ? null : title);
}

// Кнопка верхнего уровня складывает раскрытый раздел (§12.194). Тулбар — один
// столбец, и раскрытая «Постройка» стоит теми же двадцатью строками, что и до
// клика: у двери она остаётся под накрывшим её окном (§12.101). Со §12.212
// обёртка эта висит только на дверях — кнопки «Курсор» больше нет, — и она же
// **единственный** мышиный выход из режима разметки, кроме заголовка самой
// «Постройки». Заголовки разделов
// друг друга закрывают с самого начала (`openOnly` держит раскрытым ровно
// один), и кнопки, стоящие с ними в одном столбце, обязаны вести себя так же:
// столбец один, значит и правило у него одно.
//
// Дверь наружу при этом по-прежнему одна на все способы уйти — сам `openOnly`:
// метка новостей гаснет и инструмент кладётся из рук ровно там же, где при
// клике по заголовку.
//
// ⚠️ **Со §12.227 та же обёртка стоит и на четырёх кнопках раздела «Партия»**
// (новая партия, сохранить, загрузить, трейс). Довод у них свой: это разовые
// команды, после которых в разделе делать нечего, и каждая уводит взгляд с
// тулбара — в диалог, в загрузку файла, в системный выбор файла. Раскрытый
// раздел оставался за спиной четырьмя строками, отжимая карту, и свернуть его
// приходилось вторым кликом по заголовку. Кнопки **внутри других разделов**
// так по-прежнему не делают, и это не непоследовательность: тайл в «Постройке»
// — начало разметки (§12.194), а тумблеры «Правил» переключают парами.
function folds(go) {
  return () => {
    openOnly(null);
    go();
  };
}

// Нажатие мыши где угодно вне карты и вне раздела «Постройка» кладёт
// инструмент из рук (§12.236). Липкость режима (§12.62) — про карту и палитру
// под рукой; щелчок по панели, шапке или окну значит «я тут закончил», а мышь,
// вернувшаяся на карту, продолжала бы строить. Раздел при этом не сворачивается:
// палитра остаётся открытой, выбрать следующий тайл — один клик.
// Слушаем на документе в фазе захвата, до обработчиков самих узлов: панели
// перерисовываются кадром, и цель может исчезнуть раньше, чем событие всплывёт.
document.addEventListener(
  "mousedown",
  (e) => {
    if (mode === "cursor") return;
    const t = e.target;
    if (!(t instanceof Node) || app.canvas.contains(t)) return;
    const build = sections.find((s) => s.title === "Постройка");
    if (build && (build.head.contains(t) || build.body.contains(t))) return;
    // Тулбар режим кладёт сам — кликом: двери свёрнуты `folds`, заголовки
    // разделов зовут `openOnly`. Свернуть «Постройку» здесь, на нажатии,
    // значило бы уронить столбец под мышью: «Вылазки» уезжали вверх до
    // отпускания кнопки, и клик не доходил ни до какой двери.
    if (document.getElementById("toolbar")?.contains(t)) return;
    // Рейка тоже (§12.451): двери-инструменты переключают панель сами, кликом.
    if (screenBarEl?.contains(t)) return;
    // Раскрытая «Постройка» — это режим, поэтому уходит он вместе с ней.
    if (openSection === "Постройка") openOnly(null);
    else selectCursor();
  },
  true,
);

function buildToolbar() {
  closeSetWindow();
  const el = document.getElementById("toolbar");
  el.innerHTML = "";
  sections.length = 0;

  // ⚠️ **Кнопки «Курсор» здесь больше нет** (§12.212). Она называла состояние
  // «ничего не размечаю», то есть предлагала **перестать** — а из липкого
  // режима (§12.62) и без неё ведут три выхода, и все три уже написаны:
  // Escape первым же нажатием, свёрнутый щелчком заголовок «Постройки» и любая
  // другая кнопка верхнего уровня (§12.194, `folds` → `openOnly` → инструмент
  // из рук). Четвёртая дорога к тому же — не инструмент, а строка в столбце,
  // где место дорогое, и стояла она первой. `selectCursor` жив и зовётся всеми
  // тремя.
  //
  // Дверь — вне разделов: это не режим, а окно (§12.100). Раздел из одной
  // кнопки был бы лишним кликом — окно на базе одно, выбирать в списке нечего.
  //
  // ⚠️ **Зовётся она «Ресурсы», а не «Складом»** (§12.217): «Склад» — это тайл,
  // одна клетка с ёмкостью, и одно слово на клетку и на всё имущество базы
  // читалось как «открыть ту постройку». Окно же отвечает на «что у базы есть»
  // целиком, считая пол, лапы и бронь (§12.53), — то есть ровно не про склад.
  const ware = mkTool(
    doorHtml("stock", "Ресурсы"),
    folds(() => openStockWindow()),
  );
  liveTitle(
    ware,
    "Что есть на базе, почём его берут и какие правила это двигают",
  );
  stockDoor = ware;

  // «Постройка» стоит сразу под «Складом», а двери-реестры — ниже неё: это
  // единственный раздел-инструмент, то есть то, чем размечают карту, и держать
  // его в конце списка значило бы уводить самый частый клик за три двери.
  const build = mkSection(el, "Постройка", "sw-build");
  // С §12.451 заголовков разделов на экране нет: раздел открывает дверь в
  // рейке, а колонка тулбара — его выезжающая панель.
  buildDoor = mkTool(doorHtml("build", "Постройки"), () =>
    toggleToolDoor("Постройка"),
  );
  liveTitle(buildDoor, "Что поставить на базе и почём");
  buildDoor.hidden = true;
  // «Приказы» (§12.451): разовые работы на карте — «Расчистить», «Снести» — и
  // постоянные приказы котам, «Правила».
  const orders = mkSection(el, "Приказы");
  ordersDoor = mkTool(doorHtml("orders", "Приказы"), () =>
    toggleToolDoor("Приказы"),
  );
  liveTitle(ordersDoor, "Расчистить, снести и правила для котов");
  ordersDoor.hidden = true;

  // Ещё две двери, по тому же доводу (§12.118): реестр живёт окном, инструмент
  // — разделом. Раздел из одной кнопки был бы лишним кликом, а выбирать в нём
  // нечего: и наука, и найм на базе одни.
  sciDoor = null;
  hireDoor = null;
  if ((meta.research ?? []).length) {
    // ⚠️ **Гаснет, но пускает** (§12.151). Отсечка по `.off` здесь была и
    // убрана: §12.137 уже отменял её ради витрины тем, а §12.151 делает это
    // общим правилом — тусклая дверь отвечает на «почему нельзя», открывшееся
    // окно на «чего ждать», и запертая теряет второй ответ. Гасим классом, а не
    // `disabled`: по выключенному элементу браузер не шлёт событий мыши, и
    // причина не показалась бы ни разу (§12.53, §12.124).
    sciDoor = mkTool(
      doorHtml("sci", "Наука"),
      folds(() => openSciWindow()),
    );
    liveTitle(sciDoor, "За какую тему взяться и чего для этого не хватает");
  }
  if ((meta.recruits ?? []).length) {
    hireDoor = mkTool(
      doorHtml("hire", "Найм"),
      folds(() => openHireWindow()),
    );
    liveTitle(hireDoor, "Кто откликнется на известность базы и чего он стоит");
    // До первого снимка спрятана: показать её решает `syncDoors` (§12.275),
    // и видимая с рождения дверь мелькнула бы кадр на старте партии.
    hireDoor.hidden = true;
  }
  // Четвёртая дверь (§12.150). Дверь, а не строка «Склада»: витрина приходит от
  // прайса, и в ней стоит то, чего база не видела ни разу, — то есть ровно то,
  // что окно «Склад» прячет (§12.131).
  //
  // Отсутствие торгового поста дверь **не гасит**: это «нет ячейки», а не «нет
  // технологии», и §12.100 такое называет словом внутри окна — там же, где
  // видно, ради чего пост строить.
  buyDoor = null;
  if (
    (meta.factions ?? []).some((f) =>
      f.prices instanceof Map
        ? f.prices.size
        : Object.keys(f.prices ?? {}).length,
    )
  ) {
    // ⚠️ **Гаснет, но пускает** (§12.150), и это не полумера, а тот же случай,
    // что у «Науки» в §12.137: витрина **отменяет** отсечку по `.off`. Дверь
    // тусклая отвечает на «почему нельзя торговать», а открытая — на «зачем мне
    // торговый пост»: закрой её, и второй вопрос останется без ответа ровно там,
    // где игрок его задаёт. Гасим классом, а не `disabled`: по выключенному
    // элементу браузер не шлёт событий мыши, и причина не показалась бы ни разу
    // (§12.53, §12.124).
    buyDoor = mkTool(
      doorHtml("buy", "Покупка"),
      folds(() => openBuyWindow()),
    );
    liveTitle(
      buyDoor,
      "Что продают снаружи, почём и до чего база ещё не доросла",
    );
  }

  tileButtons.length = 0;
  tileHints.length = 0;
  meta.palette.forEach((p, i) => {
    // Внутренность объекта в палитру не идёт вовсе (§12.163): сама по себе она
    // не постройка, а деталь другой постройки, и ставится только штампом. Это
    // не то же, что закрытый технологией тайл: тот однажды появится, а этот —
    // никогда, поэтому и прячет его вид, а не ворота.
    if (p.internal) return;
    // Недоделанная механика — тем же способом и тут же рядом: разница только в
    // том, что `internal` про «никогда», а это про «пока» (см. `HIDDEN_TILES`).
    if (HIDDEN_TILES.has(p.id)) return;
    // Цена набором — рядом с образцом: что и сколько завезти на клетку.
    const cost = costChips(p.cost);
    // Образец тайла — глиф в цвете тайла, а не голая заливка (§12.109). Обе
    // вещи в одном месте: краска говорит, каким игрок увидит тайл на карте,
    // глиф — что клетка делает. Тот же глиф стоит и на самой клетке, поэтому
    // палитра и карта читаются одним словарём.
    //
    // Пол глифа не имеет, и подменять его на этот случай нечем — остаётся
    // заливка, как было у всех до §12.109.
    const glyph = TILE_GLYPHS[p.id]
      ? glyphHtml(`g-tile-${p.id}`, p.color, "sw-glyph")
      : `<span class="sw" style="background:${p.color}"></span>`;
    // Значок «i» — **первым в строке** (§12.218) и внутри самой кнопки, как у
    // темы и кандидата: палитра это столбик кнопок, и вынести сноску наружу
    // значило бы перестроить вёрстку ради неё. Место у него тут единственное
    // возможное: справа стоит цена набором с `margin-left: auto` (§12.225), и
    // всё, что встанет за именем, отожмёт последнюю фишку за край.
    const b = mkTool(
      `${wikiMark(`tile:${p.id}`)}${glyph}<span>${p.label || p.id}</span>${cost}`,
      (e) => {
        // Клик по «i» всплывает до самой кнопки, поэтому отсекается первым
        // (§12.204): без этого справочник брал бы постройку в руки и гасил её
        // новость (§12.224) — то есть отвечал бы на «что это» действием.
        if (e.target.closest?.(".wiki-mark")) return;
        // Закрытый технологией тайл гасится классом, а не `disabled` (§12.53),
        // поэтому клик по нему сюда доходит — и отсекается здесь. Причина
        // («Откроет тема „Материаловедение“») написана в подсказке.
        if (b.classList.contains("off")) return;
        // ⚠️ **Кнопка гасит свою новость поштучно** (§12.224). До этого метку
        // палитры снимал только выход из раздела (`openOnly`) — то есть все
        // постройки разом и ни одной в отдельности, — и взятая в руки
        // «Лаборатория» оставалась обведённой, а её тикер висел внизу, пока
        // игрок её строил. Клик по кнопке — свидетельство сильнее, чем уход из
        // раздела: список игрок не просто увидел, он **взял отсюда инструмент**.
        // Гашение на открытии (§12.120) сюда не относится — раздел уже раскрыт,
        // и это действие, а не дорога посмотреть.
        readNews("tile", [i]);
        selectBuild(i, b);
      },
    );
    // Ворота разметки названы словом на самой кнопке (§12.53, §12.111,
    // §12.157): на карте отказ показан крестом, но крест говорит «эту клетку
    // нельзя», а не «почему». Условие — те же свойства, на которых висят и
    // сами правила.
    tileHints.push({ btn: b, def: i });
    // Закрытый тайл в палитре не показывается вовсе (§12.126), а его
    // появление объявляет лента новостей — иначе список молча становится
    // длиннее. Номер записи нужен ровно для этого: новость адресуется им, и по
    // нему же читается ответ ядра (`tiles_open`).
    //
    // ⚠️ **В список идут все кнопки, а не только закрытые технологией**
    // (§12.210): ворот у тайла трое — наука, находка и постройка, — и считает
    // их ядро одним выражением. Отбирать здесь по `p.tech` значило бы завести
    // второй экземпляр правила, знающий только про одни ворота из трёх.
    tileButtons.push({ btn: b, def: i });
    build.appendChild(b);
  });

  // Объекты-штампы идут **после тайлов и перед ластиком** (§12.162): это та же
  // палитра построек, только крупными вещами, и заводить им свой раздел значило
  // бы делить один вопрос («что я сейчас строю») на два места.
  structButtons.length = 0;
  (meta.structures ?? []).forEach((d, i) => {
    const glyph = TILE_GLYPHS[d.id]
      ? glyphHtml(`g-struct-${d.id}`, COLORS.build, "sw-glyph")
      : `<span class="sw" style="background:${COLORS.build}"></span>`;
    // Цену всего объекта считает ядро (§12.162): складывать цены его клеток
    // здесь значило бы завести второе место, знающее, из чего он состоит.
    const b = mkTool(
      `${wikiMark(`structure:${d.id}`)}${glyph}<span>${d.label || d.id}</span>${costChips(new Map(d.cost.map(([it, n]) => [meta.items[it]?.id ?? it, n])))}`,
      () => {
        if (b.classList.contains("off")) return;
        // Новость про клетки штампа гаснет кликом по штампу, как у тайла
        // (§12.224, §12.358).
        readNews("tile", structTiles(i));
        selectStructure(i, b);
      },
    );
    liveTitle(b, "Ставится одним кликом · R — повернуть");
    // Закрытый технологией объект прячется ровно как закрытый тайл (§12.126).
    structButtons.push({ btn: b, def: i });
    build.appendChild(b);
  });

  // **Разбор вынесен из «Постройки» двумя плоскими кнопками** (§12.448):
  // «поставить» и «убрать» — разные намерения, а первое дело партии — расчистка,
  // когда палитра ещё пуста (§12.372). Стоят сразу под разделом, без своего
  // заголовка: раздел ради двух кнопок — лишний клик. Режим держится на
  // инструменте в руке, а не на раскрытом разделе: кнопка сворачивает
  // «Постройку» и берёт инструмент, повторный клик кладёт его — режима без
  // инструмента у них нет (`putDownTool`).
  //
  // «Расчистить» (§12.432): ластик только по завалу — постройку им не снести.
  // Виден, пока на карте есть завал, — и только после первого разбора с
  // клетки (§12.449, `syncRubbleTool`): кнопка в панели завала размечает одну
  // клетку, а эта встаёт рядом с кольцом «новое» — инструмент предлагают, а не
  // суют в руку.
  const rb = mkTool(
    '<span class="sw sw-rubble"></span><span>Расчистить</span>',
    () => takeFlatTool(RUBBLE_TOOL, rb),
  );
  liveTitle(rb, "Только завал: клик или рамка. Постройки не трогает");
  rubbleBtn = rb;
  orders.appendChild(rb);
  syncRubbleTool();

  // «Снести» — полный ластик: снимает один слой с чего угодно (§12.237).
  const er = mkTool(
    '<span class="sw sw-erase"></span><span>Снести</span>',
    () => takeFlatTool(-1, er),
  );
  liveTitle(er, "Снимает верхний слой: постройку до пола, пол до пустоты");
  // Прячется вместе с «Постройкой» (§12.449, `syncTileButtons`): что нельзя
  // построить, того нельзя и разобрать (§12.372), и при пустой палитре
  // сносить нечего — кнопка отвечала бы на клик ничем.
  er.hidden = true;
  eraseBtn = er;
  orders.appendChild(er);

  // Вылазки — **дверь, а не раздел** (сужает §12.66): щелчок ведёт прямо в штаб
  // (§12.71), где рядом стоят состав, прогноз и причина отказа словом. Раздел
  // был лишним экраном на пути к единственному месту, где об отряде вообще
  // что-то решают: всё, что он показывал, стоит в штабе — состав, занятость и
  // таймер в шапке, пауза и снятие правила и «Отозвать» в карточке идущей
  // вылазки, — а отряды переключаются его вкладками (§12.71). §12.101 при этом
  // цел: модал открывается кликом в тулбаре, а не по карте.
  raidDoor = null;
  if ((meta.missions ?? []).length) {
    raidDoor = mkTool(
      doorHtml("raid", "Вылазки"),
      // Дверь стоит и над открытым штабом (§12.301): повторный клик по ней
      // не должен сбрасывать выбранный отряд к первому.
      // А коробку поверх него (§12.308) снимает: дверь подсвечена, и щелчок по
      // ней значит «вернуться в штаб».
      folds(() => (raidWinOpen ? closeOtherWindows("raid") : openRaidWindow())),
    );
    liveTitle(raidDoor, "Кто в каком отряде, чем занят и куда его отправить");
  }

  // «Личные дела» (§12.N). Дверь не гаснет никогда: без котов партии не бывает,
  // значит ни ветки в `syncDoors`, ни `.off` ей не нужно. Кота окно выбирает
  // само — выделенного, иначе первого по `id`, — а дальше их листают вкладками.
  // ⚠️ **Своей двери у карты нет** (§12.199): она живёт средней колонкой в
  // штабе, потому что заказ и есть место (§12.198), и выбор заказа с выбором
  // места — один жест. Дверь «Карта» тут была ровно один заход и вела в окно,
  // которое отвечало «где горит» и отсылало тушить в другое окно.
  const files = mkTool(
    doorHtml("dossier", "Личные дела"),
    folds(() => dossierOpen || openDossier(null)),
  );
  liveTitle(files, "Кто каков, что с ним было и чему его выучить");
  filesDoor = files;

  // «Справочник» (§12.204). Дверь не гаснет и не прячется: лор партии не
  // принадлежит и от изученного не зависит — это единственная дверь в тулбаре,
  // у которой ворот нет вовсе. Ведёт она в оглавление, потому что адресата у
  // неё нет: к вещам ведут значки «i» рядом с самими вещами.
  const wiki = mkTool(
    doorHtml("wiki", "Справочник"),
    folds(() => openWikiDoor()),
  );
  liveTitle(wiki, "Что это за мир, кто в нём есть и как всё устроено");
  wikiDoor = wiki;
  // «Настройки» (§12.312): стоит внизу рейки, это не про партию, а про вид и файл.
  setDoor = mkTool(
    doorHtml("settings", "Настройки"),
    folds(() => (setWinOpen ? closeSetWindow() : openSetWindow())),
  );
  setDoor.classList.add("door-end");
  liveTitle(
    setDoor,
    "Звук, свет и партия: сохранить, загрузить, начать заново",
  );
  buildScreenBar();

  // Правила симуляции — не режимы ввода, а тумблеры поведения котов, поэтому
  // они живут отдельно от инструментов и своей подсветкой их не сбивают.
  // С §12.451 — блок внутри «Приказов»: правило и есть приказ, только
  // постоянный. Прячется целиком, пока переключать нечего (§12.387).
  const rules = document.createElement("div");
  rules.className = "sec-body";
  rules.innerHTML = '<div class="tt">Правила</div>';
  orders.appendChild(rules);
  rulesBox = rules;

  // Подсветку кнопки ведёт снимок, а не сам клик (§12.96): правда о правиле
  // живёт в ядре и переживает загрузку партии, а зеркало в виде — нет.
  const auto = mkTool(
    '<span class="sw sw-scrap"></span><span>Убирать сам</span>',
    () => worker.postMessage({ type: "setAutoTidy", on: !autoTidy }),
  );
  auto.classList.add("toggle", "on");
  liveTitle(auto, "Коты свозят лом на склад без разметки");
  rules.appendChild(auto);
  tidyBtn = auto;

  // Второй порог усталости (§12.33). Выключено — коты доработают до нуля и
  // свалятся где стоят: это осознанный выбор игрока гнать базу до упора.
  const care = mkTool(
    '<span class="sw sw-rest"></span><span>Беречь себя</span>',
    () => {
      autoRest = !autoRest;
      care.classList.toggle("on", autoRest);
      worker.postMessage({ type: "setAutoRest", on: autoRest });
    },
  );
  care.classList.add("toggle", "on");
  liveTitle(care, "На исходе сил кот бросает работу и уходит спать");
  rules.appendChild(care);

  // Разделов «Наука» и «Найм» здесь нет с §12.118: оба переехали в окна, как
  // раздел «Производство» до них (§12.105). Реестр — список, из которого
  // выбирают одно из многих, и колонка тулбара для него слишком узка: строка
  // сжимается до многоточия, а метка «вот это новое» уезжает за пределы вида.

  // Раздела «Производство» здесь нет с §12.105: заказ переехал в строку предмета
  // окна «Склад», к своему порогу «делать до N». Правило и разовый заказ — одно
  // решение с двух сторон, и цена у них общая; разложенные по разным экранам,
  // они заставляли игрока держать в голове то, что можно показать рядом.

  // Звук (§12.253) — свой раздел: общий вкл/выкл, громкость и три шины
  // отдельно. Кнопки раздел не складывают: их жмут, чтобы услышать разницу.
  settingsBody = document.createElement("div");
  settingsBody.className = "set-body";
  const snd = mkSetGroup("Звук");
  soundBtn = mkTool("", () => toggleSound());
  liveTitle(soundBtn, "Включить или выключить весь звук (клавиша M)");
  snd.appendChild(soundBtn);
  const vol = document.createElement("input");
  vol.type = "range";
  vol.min = "0";
  vol.max = "100";
  vol.value = String(Math.round(soundPrefs().master * 100));
  vol.className = "sound-vol";
  vol.addEventListener("input", () =>
    setVolume("master", Number(vol.value) / 100),
  );
  liveTitle(vol, "Громкость");
  snd.appendChild(vol);
  soundBusBtns = [];
  for (const [bus, label] of [
    ["sfx", "Эффекты"],
    ["ui", "Интерфейс"],
    ["ambient", "Фон"],
  ]) {
    const b = mkTool("", () => {
      setBusOn(bus, !soundPrefs().on[bus]);
      syncSoundBtn();
    });
    b.dataset.bus = bus;
    b.dataset.label = label;
    snd.appendChild(b);
    soundBusBtns.push(b);
  }
  syncSoundBtn();

  // Свет (прототип, `light.js`) — свой раздел, как звук: вкл/выкл, три
  // ползунка, нагрузка для замера и цифры, сколько свет стоит. Кнопки раздел
  // не складывают: их жмут, чтобы увидеть разницу на карте.
  const lit = mkSetGroup("Свет");
  lightUi = {};
  lightUi.on = mkTool("", () => {
    lighting.toggle();
    syncLightUi();
  });
  liveTitle(lightUi.on, "Включить или выключить освещение (клавиша L)");
  lit.appendChild(lightUi.on);
  lightUi.mode = mkTool("", () => {
    if (!lighting.canHdr) return;
    lighting.setHdr(!lighting.prefs().hdr);
    syncLightUi();
  });
  liveTitle(
    lightUi.mode,
    lighting.canHdr
      ? "HDR: свет считается без потолка в единицу и сводится тонмаппингом; простой — затемнение и высветление двумя слоями"
      : "HDR недоступен: браузер не умеет рисовать во float-текстуру",
  );
  lit.appendChild(lightUi.mode);
  lightUi.cycle = mkTool("", () => {
    lighting.setCycle(!lighting.prefs().cycle);
    syncLightUi();
  });
  liveTitle(
    lightUi.cycle,
    "Смена суток по часам партии: ночью там, куда не достают лампы, темнеет, в сумерках фон теплеет",
  );
  lit.appendChild(lightUi.cycle);
  for (const [key, label, max, tip, set] of [
    [
      "shade",
      "Тень",
      100,
      "Насколько светло там, куда не достают лампы",
      (v) => lighting.setShade(v),
    ],
    [
      "glow",
      "Лампы",
      60,
      "Насколько лампы высветляют пол под собой",
      (v) => lighting.setGlow(v),
    ],
    [
      "soft",
      "Мягкость",
      12,
      "Размытие края тени от стен",
      (v) => lighting.setSoft(v),
    ],
    [
      "sat",
      "Насыщенность",
      100,
      "Цвет света: слева спокойный белый, справа каждая клетка светится цветом своего типа",
      (v) => lighting.setSat(v),
    ],
    [
      "exposure",
      "Экспозиция (HDR)",
      200,
      "Общая яркость кадра после сведения света; в простом режиме не действует",
      (v) => lighting.setExposure(v),
    ],
    [
      "norm",
      "Нормализация (HDR)",
      100,
      "Экспозиция сама подстраивается под свет базы: тёмное вытягивается, засветы сжимаются. 0 — постоянная экспозиция, 100 — полная подстройка (ночь тогда почти как день); в простом режиме не действует",
      (v) => lighting.setNorm(v),
    ],
    [
      "bloom",
      "Свечение (HDR)",
      100,
      "Ореол вокруг ярких ламп; в простом режиме не действует",
      (v) => lighting.setBloom(v),
    ],
    [
      "bump",
      "Рельеф (HDR)",
      100,
      "Объём плоских текстур: швы плит, крап скалы и зерно бетона ловят свет ламп; в простом режиме не действует",
      (v) => lighting.setBump(v),
    ],
    [
      "round",
      "Объём котов (HDR)",
      100,
      "Коты круглые, а не вырезаны из картона: край тела уходит в тень от лампы; в простом режиме не действует",
      (v) => lighting.setRound(v),
    ],
  ]) {
    const row = document.createElement("div");
    row.className = "light-label";
    row.innerHTML = `<span>${label}</span><span class="light-val"></span>`;
    const range = document.createElement("input");
    range.type = "range";
    range.min = "0";
    range.max = String(max);
    range.className = "sound-vol";
    range.addEventListener("input", () => {
      set(Number(range.value));
      syncLightUi();
    });
    liveTitle(range, tip);
    lit.appendChild(row);
    lit.appendChild(range);
    lightUi[key] = { range, val: row.querySelector(".light-val") };
  }
  lightUi.stress = mkTool("", () => {
    lighting.toggleStress();
    syncLightUi();
  });
  liveTitle(
    lightUi.stress,
    "Лишние лампы для замера скорости: обычный свет → лампа на каждой клетке пола → десять на клетку (Shift+L)",
  );
  lit.appendChild(lightUi.stress);
  const resetLight = mkTool(
    '<span class="sw sw-cursor"></span><span>Сбросить настройки</span>',
    () => {
      lighting.reset();
      syncLightUi();
    },
  );
  lit.appendChild(resetLight);
  lightUi.stats = document.createElement("div");
  lightUi.stats.className = "light-stats";
  lit.appendChild(lightUi.stats);
  syncLightUi();

  // Партия (§12.45). Автосохранение идёт само и молча, поэтому здесь только
  // то, что игрок решает сам: начать заново, унести партию файлом, принести
  // обратно и снять трейс.
  // Партия стоит первой: это решения, а звук и свет только подстройка.
  const game = mkSetGroup("Партия", true);

  // Новая партия начинается с выбора режима (§12.465): кнопка ведёт в главное
  // меню, а спрашивает уже оно — на выборе режима.
  const fresh = mkTool(
    '<span class="sw sw-cursor"></span><span>Главное меню</span>',
    folds(() => {
      closeOtherWindows();
      showMainMenu();
    }),
  );
  liveTitle(fresh, "Новая партия, режим, загрузка");
  game.appendChild(fresh);

  const dump = mkTool(
    '<span class="sw sw-scrap"></span><span>Сохранить в файл</span>',
    folds(() => worker.postMessage({ type: "save" })),
  );
  liveTitle(dump, "Скачать снимок партии");
  game.appendChild(dump);

  const restore = mkTool(
    '<span class="sw sw-scrap"></span><span>Загрузить файл</span>',
    folds(() => pickSaveFile()),
  );
  liveTitle(restore, "Открыть снимок партии");
  game.appendChild(restore);

  const trace = mkTool(
    '<span class="sw sw-hire"></span><span>Скачать трейс</span>',
    folds(() => worker.postMessage({ type: "trace" })),
  );
  liveTitle(trace, "Журнал команд: как партия пришла в это состояние");
  game.appendChild(trace);

  // Модалы «Новая запись» (§12.251): тот же чекбокс, что внизу всплывшей
  // статьи, и обратная дорога к нему. Тулбар строится раз на мир, кадром не
  // перерисовывается — родной `change` доходит.
  const mute = document.createElement("label");
  mute.className = "tool wiki-mute-opt";
  wikiMuteBox = document.createElement("input");
  wikiMuteBox.type = "checkbox";
  wikiMuteBox.checked = !wikiPopups;
  wikiMuteBox.addEventListener("change", () =>
    setWikiPopups(!wikiMuteBox.checked),
  );
  mute.append(wikiMuteBox, "Не показывать новые статьи");
  liveTitle(
    mute,
    "Не открывать статью справочника окном, когда она появляется",
  );
  game.appendChild(mute);

  // Метка сборки (§12.467): мелко и последней — это справка для разбора
  // присланного сейва, а не настройка.
  buildIdEl = document.createElement("div");
  buildIdEl.className = "build-id";
  buildIdEl.textContent = buildLabel();
  game.appendChild(buildIdEl);

  // Раскрыт тот раздел, что был открыт до перестройки; на первом кадре не
  // раскрыт никакой.
  // `null` — это выбор игрока «всё свёрнуто», а не «раздел потерялся», поэтому
  // подстановка палитры его не касается.
  openOnly(
    openSection === null || sections.some((s) => s.title === openSection)
      ? openSection
      : "Постройка",
  );
  selectCursor(); // режим по умолчанию
}

/// Курс фракции по предмету — из снапшота, где его посчитало ядро тем же
/// выражением, каким его посчитает заказ (§12.44). Второй арифметики цены в JS
/// быть не должно.
function quoteOf(faction, item) {
  return prices.find((p) => p.faction === faction && p.item === item);
}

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
function syncCraftSize() {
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

function dealSize(shift) {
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
function tradeState(fi, ii, buying, qty) {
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
  return { q, unit, ready: !gate && postFree && !broke && !empty, title };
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
function syncTradeButtons() {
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
function rateText(q, buying) {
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
// Чего ждёт тема из `mastered` (§12.259): «Наука 3-го уровня» — навык и
// ступень словом. Набор приезжает `Map`, как цена (см. `costChips`).
function masteryHint(need) {
  const parts = [];
  for (const [id, lvl] of need ?? new Map())
    parts.push(`«${skillLabel(id)}» ${lvl}-го уровня — хоть раз на базе`);
  return parts.join(", ");
}

// То же требование в творительном падеже для строки витрины:
// «Нужен кот, у которого „Наука“ 3-го уровня».
function masteryNeed(need) {
  const parts = [];
  for (const [id, lvl] of need ?? new Map())
    parts.push(`«${skillLabel(id)}» ${lvl}-го уровня`);
  return parts.join(" и ");
}

function payHint(cost) {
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

// Доступность кандидата считает ядро (известность + содержимое склада), здесь
// только показываем: дублировать правило в JS значит однажды показать кнопку,
// которую ядро отклонит.
function syncRecruitButtons(list) {
  recruitButtons.forEach((b, i) => {
    const r = (list ?? [])[i];
    if (!r) return;
    // Нанятый кандидат уникален и второй раз не придёт (§4.2, §12.94), поэтому строка
    // его — не выбор, а память. Убираем совсем: список найма про тех, кого
    // ещё можно позвать.
    // Кандидат, до которого известность не доросла, не показывается вовсе
    // (§12.474): кандидаты открываются по одному с ростом известности, и
    // витрина всего списка с первого отклика отнимала бы у каждого его
    // появление. Известность монотонна (§12.24), так что открывшийся не
    // пропадёт. О тех, кто ещё впереди, говорит одна строка без имён —
    // `syncHireWindow`.
    b.hidden = !!r.hired || !r.unlocked;
    const waits = r.hired || r.unlocked ? "" : "1";
    if ((b.dataset.waits ?? "") !== waits) b.dataset.waits = waits;
    const ready = !r.hired && r.unlocked && r.welcome && r.affordable;
    // ⚠️ Гасим **классом**, а не `disabled` (§12.53, §12.71): по выключенному
    // элементу браузер не шлёт событий мыши, и причина отказа — та самая, что
    // считает ядро и что пишется ниже в `title`, — не показалась бы **никогда**.
    // Кнопка выглядела закрытой и молчала ровно тогда, когда объяснить и надо.
    // Тот же образец, что у кнопок сделки (`syncTradeButtons`, §12.100).
    b.classList.toggle("off", !ready);
    b.classList.toggle("on", ready);
    // Ступень в списке — по тому, **чем чинится отказ** (§12.473): можно
    // сейчас · хватит после уборки на склад · не хватает платы (добыть или
    // купить — минуты) · ждёт известности (вылазки) · не доверяют (репутация
    // фракции — долго, а на чужой ветке развилки и никогда). Несколько причин
    // сразу — решает самая долгая: про детали молчим, пока не решён главный
    // блокер, тот же порядок, что «сбор до прогноза» у автовылазки.
    const open = !r.hired && r.unlocked && r.welcome;
    const block = r.welcome
      ? null
      : trustBlocker((meta.recruits ?? [])[i]?.needs);
    const rank = ready
      ? "0"
      : open && r.tidy
        ? "1"
        : open
          ? "lack"
          : !r.welcome
            ? `trust:${block?.faction ?? -1}`
            : "fame";
    if (b.dataset.rank !== rank) b.dataset.rank = rank;
    // Недостачу пишем словом у строки, а не только в подсказке: в группе «Не
    // хватает» это её главный ответ — сколько добыть. Считает ядро
    // (`RecruitSnap::short`, тот же `on_base`, что у `tidy`).
    const shortEl = b.querySelector(":scope > .hire-short");
    const shortHtml =
      rank === "lack" && r.short?.length
        ? "не хватает " +
          r.short.map((n) => `${itemGlyph(n.item)}${n.left}`).join(" ")
        : "";
    if (shortEl && b.dataset.short !== shortHtml) {
      b.dataset.short = shortHtml;
      shortEl.innerHTML = shortHtml;
      shortEl.hidden = !shortHtml;
    }
    // Своего присылают тем, кому доверяют (§12.43), и репутацией за него не
    // платят — платит склад. Поэтому причин отказа три и они разные.
    // Кандидат, которого база уже держала открытым (§12.272, `RecruitSnap::met`),
    // — «потерял», а не «не дорос»: ленты о его уходе нет, и сказать это
    // словом остаётся здесь.
    const gap = r.welcome ? null : trustGap((meta.recruits ?? [])[i]?.needs);
    const distrust = gap && r.met ? `Отношения испортились: ${gap}` : gap;
    // Порядок причин — тот же, что у групп: самая долгая первой.
    const why = r.hired
      ? "Уже на базе"
      : distrust
        ? distrust
        : !r.unlocked
          ? `Откликнется при известности ${b.dataset.requires}`
          : !r.affordable
            ? `${r.tidy ? "Хватит, когда уберут на склад" : "На складе нечем заплатить"}: ${payHint((meta.recruits ?? [])[i]?.cost)}`
            : "Нанять";
    // Параметры называем и у закрытого кандидата: к нему идут заранее, и
    // «зачем мне этот кот» игрок спрашивает до того, как накопит.
    liveTitle(b, [b.dataset.hint, why].filter(Boolean).join(" · "));
  });
}

// Кнопка живая, только когда выделено ровно столько котов, сколько уходит:
// ядро неполную заявку отклоняет молча (§12.23), а молчащая кнопка читается
// как сломанная. Заодно подсказка объясняет, чего не хватает.
// Доступность темы считает ядро (технологии, склад, допуск, лаборатория), здесь
// только показываем — и объясняем, чего не хватает: молчащая кнопка читается как
// сломанная, а закрытая цель, наоборот, тянет (§4.4).
function syncTopicButtons(list) {
  const known = lastSnap?.techs ?? [];
  topicButtons.forEach((b, i) => {
    const t = (list ?? [])[i];
    if (!t) return;
    // Технологии не забываются (§12.18), значит изученная тема — это уже не решение (§12.94).
    // Прячем её, как и тему, запертую другими технологиями: список
    // показывает то, за что можно взяться сейчас. Остальные причины отказа
    // (склад, допуск, лаборатория) кнопку не прячут — они про «пока нечем»,
    // а не про «пока нельзя выбрать».
    // **Закрытая тема про артефакт со склада показывается** (§12.137). Реестр,
    // в отличие от палитры (§12.126), законно показывает то, что существует, но
    // пока недоступно: палитра — инструмент, а окно «Наука» — витрина, и
    // закрытая цель тянет, тогда как закрытый инструмент только мешает.
    //
    // Ворота узкие: только тема **с образцом**, который база видела. Проверка
    // непустого `specimen` обязательна: `sighted` у темы без образца — `true`
    // (пустой список проходит `all`), и без неё в витрину уезжают все закрытые
    // темы разом, включая автоправила, которые не про вещь в руках вовсе.
    // Вторая витрина (§12.259) — тема, ждущая **учёного**: до неё игрок
    // дорастает сам (растит «Науку»), значит строка отвечает на «зачем растить
    // дальше», а не требует невиданной вещи, как у §12.143.
    const unmastered = !t.known && t.unlocked && !t.mastered;
    const teasing =
      (!t.known &&
        !t.unlocked &&
        (t.specimen ?? []).length > 0 &&
        !!t.sighted) ||
      unmastered;
    // **Тема, ждущая находки, не показывается вовсе** (§12.143). Витрина
    // §12.137 сюда не распространяется, и граница между ними ровно в том, что
    // игрок уже держал в руках: там артефакт лежит на складе и вопрос «что с
    // ним делать» у игрока уже возник — строка на него отвечает. Здесь вещи не
    // было никогда, и строка про «Образец» была бы первым и единственным
    // местом, где игра это слово произносит, — то есть тем же требованием
    // несуществующего, ради снятия которого §12.143 и затевалась, только
    // вежливо сформулированным.
    const awaiting =
      !t.known && t.unlocked && (t.specimen ?? []).length > 0 && !t.sighted;
    b.hidden = !!t.known || awaiting || (!t.unlocked && !teasing);
    b.classList.toggle("locked", teasing);
    for (const el of b._details ?? []) el.hidden = teasing;
    if (b._locked) {
      b._locked.hidden = !teasing;
      // Две витрины — две причины (§12.137, §12.259): у вскрытия это
      // непонятый артефакт, у темы, ждущей учёного, — сам учёный, и его
      // называем прямо: до него игрок дорастает сам. Пишем на изменении (§12.84).
      const why = unmastered
        ? `Нужен кот, у которого ${masteryNeed((meta.research ?? [])[i]?.mastered)} — ` +
          "такого на базе ещё не было"
        : "Артефакт со склада. Что с ним делать, база пока не понимает — " +
          "нужна наука, до которой ещё не доросли";
      if (b._locked._text !== why) {
        b._locked._text = why;
        b._locked.textContent = why;
      }
    }
    // «Открывает:» — живая строка (см. `opensAfter`): она называет только то,
    // что станет доступно **сразу** после этой темы, а список известных
    // технологий растёт по ходу партии. Пишем **только на изменении**: узел
    // живёт внутри кнопки, и безусловная перезапись каждые 16 мс убила бы клик
    // между `mousedown` и `mouseup` (§12.84).
    if (b._opens) {
      const opens = teasing
        ? ""
        : opensOf((meta.research ?? [])[i] ?? {}, known);
      const text = opens ? `Открывает: ${opens}` : "";
      if (b._opens._text !== text) {
        b._opens._text = text;
        b._opens.textContent = text;
      }
      b._opens.hidden = !text;
    }
    // Идущая тема (§12.132): доля, исполнитель и «Отменить» — теми же словами,
    // что панель тем. Пишем только на изменении (§12.84).
    const run = t.busy
      ? (lastSnap?.research ?? []).find((r) => r.def === i)
      : null;
    b.classList.toggle("running", !!run);
    if (b._run) {
      b._run.box.hidden = !run;
      if (run) {
        const pct = `${topicPct(run)}%`;
        const state = topicState(run);
        if (b._run.pct.textContent !== pct) {
          b._run.pct.textContent = pct;
          b._run.bar.style.width = pct;
        }
        if (b._run.state.textContent !== state)
          b._run.state.textContent = state;
      }
    }
    const ready =
      !t.known &&
      t.unlocked &&
      !t.busy &&
      t.sighted &&
      t.mastered &&
      t.stocked &&
      t.affordable &&
      t.staffed &&
      t.lab_free;
    // Классом, а не `disabled`, — см. `syncRecruitButtons` выше: иначе причина
    // из `title` («Нужен кот с „Наукой“ 1 уровня») не видна ни разу.
    b.classList.toggle("off", !ready);
    b.classList.toggle("on", ready);
    liveTitle(
      b,
      t.known
        ? "Уже изучено"
        : unmastered
          ? `Нужен учёный: ${masteryHint((meta.research ?? [])[i]?.mastered)}`
          : teasing
            ? // Причина названа классом блокера, а не конкретной темой-предком:
              // «когда-нибудь ты это поймёшь» — обещание, а перечень требований
              // превратил бы витрину в чек-лист (§12.137).
              "Наука до этого ещё не доросла"
            : !t.unlocked
              ? "Нужны предыдущие технологии"
              : t.busy
                ? "Эта тема уже изучается"
                : !t.sighted
                  ? // Первые из двух ворот вскрытия (§12.133) — «видели»: пока
                    // предмет не попадался, вскрывать нечего вовсе.
                    `Нужен образец: «${(t.specimen ?? []).map(itemLabel).join(", ")}» ` +
                    `ещё не попадал на базу`
                  : !t.stocked
                    ? // Вторые (§12.139) — склад: образец везут со складской кучи,
                      // и надетое по котам ею не станет. Слово **дословно то же**,
                      // что у платы ниже, и считает его тот же `payHint`: игрок
                      // видит «Комбинезон ×4» в шапке, и ответить ему надо не
                      // «нет», а «на складе 0 из 1, ещё столько-то валяется» —
                      // то есть числом и следующим шагом. Два отказа про склад,
                      // звучащие по-разному, читались бы как две разные механики.
                      `На складе нет образцов: ${payHint((meta.research ?? [])[i]?.specimen)}`
                    : !t.lab
                      ? "Нет лаборатории"
                      : !t.lab_free
                        ? // «Нет лаборатории» чинится стройкой, «все заняты» —
                          // окончанием чужой темы. Два разных решения (§12.124).
                          "Все лаборатории заняты"
                        : !t.staffed
                          ? `Нужен кот с «Наукой» ${b.dataset.level} уровня`
                          : !t.affordable
                            ? `На складе нет образцов: ${payHint((meta.research ?? [])[i]?.cost)}`
                            : "Взяться за тему",
    );
  });
}

// Число порога, которое **правится на месте** (§12.92): клик по нему — и это
// уже поле ввода, Enter применяет, Escape отменяет. С §12.108 это единственный
// способ его задать: кнопок шага рядом больше нет.
//
// Порог — число, которое у игрока уже в голове («держать пятьсот»), а не
// величина, которую нащупывают: кнопками пятьсот набиралось тремя секундами
// удержания, и промах на семь штук стоил семи кликов. Правка на месте оставляет
// правило там же, где стоит команда (§12.64), и не утолщает строку.
//
// Ею же закрыт и §12.89: **промежуточных значений больше нет вовсе**. Пока
// набирают «1000», ядро не видит ни «1», ни «10» — а видело бы, и на «сверх 1»
// автопродажа успевала выставить весь склад сделкой, которую не отменить
// (§12.44). «Набор устоялся» перестало быть догадкой по таймеру и стало
// нажатием Enter.
let numEdit = null;

function mkKeepLabel(key, read, write) {
  const label = document.createElement("span");
  label.className = "keep-val";
  liveTitle(label, "Клик — ввести число");
  label.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    // Ворота автоматики (§12.93) гасят подпись классом, а не `hidden` и не
    // `disabled`: по погашенному элементу браузер шлёт события, значит причина
    // словом («Нужно исследование „Автопроизводство“») доедет до игрока
    // (§12.53, §12.121). Поле ввода при закрытых воротах не открываем вовсе:
    // набранное число ядро отклонит, и правка окажется отказом без причины.
    if (label.classList.contains("off")) return;
    e.preventDefault(); // иначе начинается выделение текста, а не правка
    startNumEdit(key, label, read, write);
  });
  return label;
}

// Правится ли сейчас эта строка. Спрашивают подписи: пока игрок печатает, его
// текст затирать снапшотом нельзя — а подписи зовутся каждым кадром (§12.84).
function numEditing(key) {
  return !!numEdit && numEdit.key === key;
}

// Число, которое игрок печатает в этой строке **прямо сейчас**; `null` — поля
// нет или в нём мусор. Спрашивает это смена стороны у порога сбыта: правило
// переезжает к другому покупателю вместе с набранным, а снапшот про набранное
// ещё не знает (§12.88).
function numPending(key) {
  if (!numEditing(key)) return null;
  const v = Number.parseInt(numEdit.input.value.trim(), 10);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

function startNumEdit(key, label, read, write) {
  if (numEdit) endNumEdit(true);
  const start = read();

  const input = document.createElement("input");
  input.className = "keep-input";
  input.type = "text";
  input.inputMode = "numeric";
  input.value = String(start);
  label.textContent = "";
  // Свой пунктир подпись на время правки прячет: у поля есть собственная рамка,
  // и две черты под одним числом читаются как артефакт вёрстки.
  label.classList.add("editing");
  label.appendChild(input);
  numEdit = { key, label, input, write };

  // ⚠️ Клавиши игры висят на окне: пробел ставит паузу, цифры переключают
  // скорость. Без этого набор «100» уводил бы игру в ×1 — молча и в чужом
  // месте. Гасим их здесь, у самого поля; на окне стоит вторая, общая защита.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") endNumEdit(true);
    else if (e.key === "Escape") endNumEdit(false);
  });
  input.addEventListener("blur", () => endNumEdit(true));

  input.focus();
  input.select();
}

// Закончить правку: `commit` — применить набранное, иначе бросить.
//
// Мусор и пустая строка равны отмене: «сколько-то» — это не число, а ноль игрок
// вводит явно (ноль снимает правило, §12.87).
function endNumEdit(commit) {
  if (!numEdit) return;
  const { input, label, write } = numEdit;
  const raw = input.value.trim();
  // Снимаем правку до записи: подпись вернёт ближайший снапшот, а `blur` от
  // `remove()` не должен зайти сюда второй раз.
  numEdit = null;
  input.remove();
  label.classList.remove("editing");
  label.textContent = "";
  if (!commit) return;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0) return;
  write(value);
}

// Действующее правило по предмету — из снапшота (§12.88). Правило одно, и
// адресат приезжает вместе с числом: второго источника ни того, ни другого
// в JS быть не должно. `faction: null` значит «в разбор» (§12.115).
function saleOf(item) {
  return sales.find((s) => s.item === item);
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

// Палитра, закрытая технологией: кнопка видна и объясняет, чем открывается.
// Название темы берём из палитры тем — второго списка технологий не заводим.
// Закрытый технологией тайл в палитре **не показывается вовсе** (§12.126).
//
// До этого он стоял погашенным с подсказкой «Откроет тема „…“» — по §12.27 и
// §4.4: невидимая цель не тянет. Но палитра — это инструмент, а не витрина: в
// ней ищут, чем строить сейчас, и половина списка, отвечающая «не этим»,
// удлиняет каждый такой поиск. Куда ведёт изучение темы, называет само окно
// «Наука»: там у темы написано, что она открывает, — и это ответ на «ради чего
// учить», заданный там, где решение и принимается.
//
// Технологии не забываются (§12.18), значит кнопка умеет только появиться:
// спрятать выбранный игроком инструмент этот код не может никогда.
function syncTileButtons(techs, open, structOpen) {
  const known = techs ?? [];
  const isOpen = open ?? [];
  // Причина отказа словом — сперва: у открытой кнопки подсказка своя (у полки
  // это правило доступа §12.111, у лежанки — зонирование §12.157), и она не
  // перестаёт действовать оттого, что технологию наконец изучили.
  for (const { btn, def } of tileHints) {
    liveTitle(btn, placementHint(meta.palette[def], known));
  }
  // Открыт ли тайл, решает ядро (§12.210): три вида ворот, одно выражение на
  // разметку, маску превью, ленту и палитру. Здесь остаётся только `hidden`.
  for (const { btn, def } of tileButtons) {
    btn.hidden = isOpen[def] === false;
    syncWikiMark(btn, `tile:${meta.palette[def].id}`);
  }
  // Объекты — та же палитра и то же правило (§12.126, §12.162), и ответ тоже
  // ядра (§12.258): у штампа ворота не только свои, но и всех его клеток.
  for (const { btn, def } of structButtons) {
    btn.hidden = (structOpen ?? [])[def] === false;
    syncWikiMark(btn, `structure:${(meta.structures ?? [])[def]?.id}`);
  }
  // Пустая палитра — нет и раздела (§12.448): до осмотра входа строить нечего
  // (§12.372), а заголовок «Постройка» над пустотой звал бы туда, где ничего
  // нет. Ворота палитры монотонны (технологии и журналы не забываются),
  // поэтому раздел появляется один раз — вместе с новостью о первой постройке.
  const buildSec = sections.find((sec) => sec.title === "Постройка");
  if (buildSec) {
    const empty = ![...tileButtons, ...structButtons].some(
      (b) => !b.btn.hidden,
    );
    const wrap = buildSec.head.parentElement;
    if (wrap.hidden !== empty) wrap.hidden = empty;
    if (buildDoor && buildDoor.hidden !== empty) buildDoor.hidden = empty;
    if (eraseBtn && eraseBtn.hidden !== empty) eraseBtn.hidden = empty;
    if (empty && openSection === "Постройка") openOnly(null);
  }
}

// Значок «i» у кнопки, собранной один раз (палитра): статья открывается по
// ходу партии (§12.251), а кнопка при этом не пересобирается — без досинхрона
// закрытый на старте тайл так и оставался без значка. Пишем **только на
// изменении**: покадровая пересборка детей кнопки съела бы клик (§12.84).
function syncWikiMark(btn, key) {
  const has = hasArticle(articleTarget(key));
  const mark = btn.querySelector(":scope > .wiki-mark");
  if (has && !mark) btn.insertAdjacentHTML("afterbegin", wikiMark(key));
  else if (!has && mark) mark.remove();
}

/// Кто из фракций не доверяет базе настолько, чтобы дать этот заказ, — и
/// насколько не хватает. Само «дают или нет» решает ядро (`welcome`); здесь
/// только слова для игрока: молчащая кнопка читается как поломка (§12.24).
function trustGap(needs) {
  const b = trustBlocker(needs);
  if (!b) return null;
  const f = (meta.factions ?? [])[b.faction];
  return `${f?.label || f?.id} вам не доверяет: нужно ${b.want}, у вас ${b.have}`;
}

// Первая фракция, чьего доверия не хватает, числами: `trustGap` пишет из неё
// фразу, а окно «Найм» группирует по ней кандидатов (§12.473). Само «дают или
// нет» по-прежнему решает ядро (`welcome`) — здесь только **кто** и **сколько**.
function trustBlocker(needs) {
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

// Вилка состава заказа: `squad` в рулсете — либо число (минимум = предел), либо
// пара `[минимум, предел]` (§12.70). Одно место чтения на весь вид: разобрать
// эту форму в двух местах — значит однажды показать «нужно 2», когда нужно 5.
function squadBounds(def) {
  const s = def?.squad;
  if (Array.isArray(s)) return [s[0] ?? 0, s[1] ?? s[0] ?? 0];
  return [s ?? 0, s ?? 0];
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
// Есть ли откуда выйти — и если нет, то чем это чинится, словом (§12.53).
// Имя постройки берём из палитры (`gate` у тайла), а не пишем «гараж» строкой:
// шлюз — это контент, и второе его имя в виде разошлось бы с рулсетом.
//
// Причин с §12.279 две, и чинятся они разными стройками: нет стола — нет
// отряда вовсе, нет шлюза — отряд есть, но выйти ему некуда.
function gateHint() {
  const named = (key, fallback) => {
    const i = (meta?.palette ?? []).findIndex((d) => d?.[key]);
    // Стол — внутренность штампа: называем то, что стоит в палитре (§12.358).
    const st = structOfTile(i);
    const t = st >= 0 ? meta.structures[st] : meta?.palette?.[i];
    return t?.label || t?.id || fallback;
  };
  if (gates === 0) {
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
function tablesBusyWhy() {
  const wait = "все столы брифинга заняты — дождитесь, пока закончится вылазка";
  const table = (meta?.palette ?? []).findIndex((d) => d?.muster);
  if (table < 0 || (lastSnap?.tiles_open ?? [])[table] === false) return wait;
  const st = structOfTile(table);
  const t = st >= 0 ? meta.structures[st] : meta.palette[table];
  return `${wait}, или поставьте ещё «${t?.label || t?.id || "стол брифинга"}»`;
}

// Заказ, которого сейчас нет вовсе (§12.40, §12.199): известность не дошла
// или у заказа нет цели — за своим без пленных, зачистка без очагов. Признак
// `rescue` тут не нужен: вопрос один, считает его ядро (`RaidSnap::possible`).
//
// Это «заказа не существует», а не «пока нельзя»: по нему заказ пропадает и
// из колонки штаба, и из подписи участка на карте.
function goneRaid(i) {
  const gates = raids[i];
  if (!gates?.unlocked) return true;
  return !(gates.possible ?? true);
}

// Что прячется из **колонки штаба** (§12.242): пропавший заказ и заказ, чьё
// место заражено. Заражённый до §12.242 стоял карточкой с причиной словом
// (§12.79), но карточка ничего не предлагала: ни кнопки, ни состава, — а
// колонка от неё росла. Ответ на «куда делся заказ» — сама карта: участок
// горит, а в колонке по нему (§12.243) стоит одна карточка зачистки
// (`cardForSite`) — она же дорога к возвращению.
function hiddenRaid(i) {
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
function untrustedRaid(i) {
  const g = raids[i];
  return !!g?.unlocked && !g?.welcome && !g?.met;
}
// Что встанет карточкой в колонку по клику на участок — одно выражение на
// счёт в кружке, гашение новостей по клику и саму колонку (§12.245).
function shownRaid(i) {
  return !hiddenRaid(i) && !untrustedRaid(i);
}

// Открыт ли заказ сам по себе — без отряда и без узла (§12.78). Те же трое
// ворот, что стоят в `launch_at`, и берутся они из ядра (`RaidSnap`), а не
// считаются здесь: строка правила автовылазки обязана гаснуть ровно тогда,
// когда фасад перестаёт принимать заявку.
function raidOpen(i) {
  const gates = raids[i];
  return !!gates?.unlocked && !!gates?.welcome && (gates?.possible ?? true);
}

// Пойдёт ли этот отряд по этому заказу — и если нет, то почему словом. Ворота
// считает ядро (§12.24, §12.43, §12.59): те же проверки стоят в `launch`, и
// второй их экземпляр здесь однажды разойдётся с фасадом. Здесь только причина
// отказа: молчащая кнопка читается как поломка.
// --- карта внешнего мира (§12.198) -----------------------------------------
//
// Подпись, координаты и соседей вид берёт из палитры (`meta.sites`), состояние
// очага — из снимка (`snap.sites`). Прогноз («станет ступенью 3 через 240»,
// «расползётся на Старые шахты») считает **ядро** и везёт тегом `step`: второй
// экземпляр этой арифметики в JS однажды покажет стрелку не туда, куда сядет
// очаг, — тот же довод, что у `MissionSnap::phase` (§12.168).

// Индекс участка по имени из рулсета. Имена ходят только в палитре: у заказа в
// `meta.missions[i].site` лежит строка, а всё остальное считается индексом.
function siteIndexOf(id) {
  if (!id) return -1;
  return (meta?.sites ?? []).findIndex((s) => s.id === id);
}

function siteLabel(i) {
  const s = (meta?.sites ?? [])[i];
  return s ? s.label || s.id : "";
}

function blightLabel(i) {
  const b = (meta?.blights ?? [])[i];
  return b ? b.label || b.id : "";
}

// Что на участке — одной строкой: порода и ступень. Ступень называется всегда,
// в том числе первая: «Биозаражение» без числа не отвечает на «насколько
// поздно», а это и есть цена промедления (§12.198).
function blightWords(i) {
  const st = sites[i];
  if (!st || st.blight == null) return "";
  return `${blightLabel(st.blight)} · ступень ${st.stage} из ${st.top}`;
}

// Причина отказа у заказа, стоящего на заражённом участке.
function siteWhy(id) {
  const i = siteIndexOf(id);
  const what = blightWords(i);
  return `${siteLabel(i)}${what ? ` — ${what}` : ""}`;
}

// Прогноз участка словом. Тег считает ядро, здесь только называем: «grow» —
// поднимется ступенью, «spread» — корень заразит участок (какой — `step_to`),
// «creep» — подползёт на соседний гекс, никого не задев (§12.494, §12.496),
// «held» — расти и ползти некуда.
function stepWords(i) {
  const st = sites[i];
  if (!st || !st.step) return "";
  if (st.step === "held") return "дальше некуда — расти и ползти некуда";
  if (st.step === "spread") {
    const names = (st.step_to ?? []).map((j) => `«${siteLabel(j)}»`).join(", ");
    return `через ${st.step_in} расползётся на ${names}`;
  }
  if (st.step === "creep") {
    // Следующий гекс — сама база (§12.497): это не «соседний гекс», а вход.
    const to = st.step_path?.[1];
    const home = meta?.outskirts?.home ?? [0, 0];
    if (to && to[0] === home[0] && to[1] === home[1])
      return `через ${st.step_in} очаг зарастит вход базы`;
    return `через ${st.step_in} очаг расползётся на соседний гекс`;
  }
  return `через ${st.step_in} станет ступенью ${st.stage + 1}`;
}

// Область очагов на карте штаба (§12.494): гексы приходят из ядра
// (`blight_area`), вид только кладёт их одним контуром. Пересобирается на
// смене набора гексов — а он меняется раз в круг роста, не кадром.
function syncArea() {
  const layer = raidUi?.mapCol?.querySelector(".map-area");
  if (!layer || !siteHexPx) return;
  syncCells();
  const key = blightArea.map((c) => c.join(",")).join(";");
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  const r = SITE_STEP / Math.sqrt(3);
  layer.setAttribute(
    "d",
    blightArea
      .map((c) => {
        const [x, y] = siteHexPx(c);
        return siteHex(r)
          .replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, a, b) =>
            `${(x + +a).toFixed(1)} ${(y + +b).toFixed(1)}`,
          );
      })
      .join(""),
  );
}

// Красные гексы — цели (§12.495): по узлу на заражённый гекс без участка
// (гекс участка ловит сам кружок). Клик выбирает гекс целью «Выжечь очаг» —
// осмотр, мимо `sendAction`, как клик по кружку. Набор и выбор меняются
// редко, поэтому слой пересобирается только по ключу.
function syncCells() {
  const layer = raidUi?.mapCol?.querySelector(".map-cells");
  if (!layer || !siteHexPx) return;
  const onSite = new Set(sites.map((st) => st.code));
  // Гекс базы кнопкой не становится (§12.497): клик по нему — это база, и
  // «Расчистить вход» стоит в её колонке. Красным его кроет контур области.
  const home = meta?.outskirts?.home ?? [0, 0];
  const list = blightCells.filter(
    (c) => !onSite.has(c.code) && !(c.at[0] === home[0] && c.at[1] === home[1]),
  );
  const key =
    list.map((c) => `${c.code}:${c.root ? "r" : ""}${c.cut ? "x" : ""}`).join(";") +
    `|${mapSpot}`;
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
  layer.innerHTML = list
    .map((c) => {
      const [x, y] = siteHexPx(c.at);
      const cls = [
        "map-cell",
        c.root ? "root" : "",
        c.cut ? "cut" : "",
        c.code === mapSpot ? "on" : "",
      ].join(" ");
      return (
        `<path class="${cls}" data-code="${c.code}" data-tip="${esc(cellWords(c))}" ` +
        `transform="translate(${x.toFixed(1)},${y.toFixed(1)})" d="${siteHex(r)}"/>`
      );
    })
    .join("");
}

// Куда шагнёт очаг — картинкой на карте штаба (§12.437, §12.496). Шаг
// считает ядро (`SiteSnap::step_path` — `[откуда, куда]` гексами, `step_in`) —
// то же, что `stepWords` говорит словом; вид только рисует: пунктирную стрелку
// с края на гекс, который корень заразит, и призрачный гекс там. Угроза у
// корня одна, поэтому стрелка у очага одна. Узлы пересобираются только на
// смене шага, срок пишется в текст.
function syncSpreads() {
  const layer = raidUi?.mapCol?.querySelector(".map-spreads");
  if (!layer || !siteHexPx) return;
  const list = sites
    .map((st, i) => ({ st, i }))
    .filter(({ st }) => (st?.step === "spread" || st?.step === "creep") && st.step_path?.length === 2);
  const key = list.map(({ st }) => st.step_path.map((c) => c.join(",")).join(">")).join(";");
  if (layer.dataset.key !== key) {
    layer.dataset.key = key;
    const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
    layer.innerHTML = list
      .map(({ st }) => {
        const [ax, ay] = siteHexPx(st.step_path[0]);
        const [bx, by] = siteHexPx(st.step_path[1]);
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const x0 = ax + ux * len * 0.25;
        const y0 = ay + uy * len * 0.25;
        const x1 = bx - ux * len * 0.25;
        const y1 = by - uy * len * 0.25;
        // Лёгкий изгиб — чтобы стрелка не сливалась с ребром гекса.
        const bend = len * 0.12;
        const cx = (x0 + x1) / 2 - uy * bend;
        const cy = (y0 + y1) / 2 + ux * bend;
        const lx = bx - uy * 14;
        const ly = by + ux * 14;
        return (
          `<g class="map-spread">` +
          `<path class="map-spread-ghost" transform="translate(${bx.toFixed(1)},${by.toFixed(1)})" d="${siteHex(r)}"/>` +
          `<path class="map-spread-arrow" d="M${x0.toFixed(1)} ${y0.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}" marker-end="url(#map-spread-head)"/>` +
          `<text class="map-spread-in" x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}"></text>` +
          `</g>`
        );
      })
      .join("");
  }
  [...layer.querySelectorAll(".map-spread-in")].forEach((t, k) => {
    const want = `через ${list[k].st.step_in}`;
    if (t.textContent !== want) t.textContent = want;
  });
}

// Недостающие возможности отряда словом (§12.260): «нужен сбор образцов — у
// Антенны». Кто её несёт, берётся из самого кота (`EntitySnap::abilities`,
// считает ядро по надетому); пленных и ушедших не называем — их не взять.
function abilityWhy(lacks) {
  const names = lacks.map((a) => (meta.abilities ?? [])[a]?.label ?? "?");
  const carriers = (lastSnap?.entities ?? [])
    .filter(
      (e) => !e.away && lacks.some((a) => (e.abilities ?? []).includes(a)),
    )
    .map((e) => e.id);
  return (
    `нужен ${names.join(", ")}` +
    (carriers.length
      ? ` — возьмите в отряд: ${carriers.map(esc).join(", ")}`
      : " — такого снаряжения на базе нет")
  );
}

function raidGate(i, node) {
  const def = (meta.missions ?? [])[i] ?? {};
  const [need, most] = squadBounds(def);
  // Цена решения — до нажатия (§12.70): сколько лап уйдёт, столько и срок, и
  // доля. Оба числа считает ядро (`node.spans`, `node.dangers`) теми же
  // выражениями, какими они посчитаются на уходе, — второй экземпляр обещал бы
  // игроку не то, что он получит.
  const paws = node.ready?.length ?? 0;
  const span = node.spans?.[i];
  const danger = node.dangers?.[i] ?? def.danger ?? 0;
  const cut =
    danger !== (def.danger ?? 0)
      ? ` (было ${def.danger}${node.guide ? `, ведёт ${node.guide}` : ""})`
      : "";
  // Срок пустому отряду не обещаем и здесь (§12.71): на нуле лап работа на месте
  // не делится, и ядро честно возвращает одну дорогу — а для игрока это лучший
  // случай, который не наступит никогда.
  const hint =
    `идут ${paws} из ${node.crew.length}` +
    (span == null || paws === 0 ? "" : ` · ${span} тиков`) +
    ` · сложность ${danger}${cut}` +
    // Недобор больше не отказ, но и не молчание (§12.113, §12.53): доля и срок
    // уже названы выше, здесь называется само решение — заказ рассчитан на
    // большее, и идти меньшим составом игрок решает сам.
    (paws > 0 && paws < need ? ` · недобор: заказ рассчитан на ${need}` : "") +
    (def.harm ? ` · раны при провале ${def.harm}` : "");
  // До первого снапшота ворот ещё нет — считаем закрытыми.
  const gates = raids[i];
  const known = !!gates?.unlocked;
  // Цели у заказа нет вовсе: за своим — все дома, у зачистки — нигде не горит
  // (§12.199). Обе ветки защитные: по этому же признаку `goneRaid` карточку
  // прячет, и до причины дело не доходит. Держим их по тому же доводу, что и
  // «нужна известность»: ворота у обеих функций одни, и молчащая карточка при
  // расхождении хуже лишней строки.
  const nobody = !(gates?.possible ?? true);
  const nothingWhy = def.cleanses
    ? "нигде не горит — тушить нечего"
    : "все дома — спасать некого";
  // Заказчик с базой не разговаривает (§12.43). Отдельно от известности: «не
  // дорос» и «эти вас не жалуют» — разные новости, и вторая обратима.
  const welcome = !!gates?.welcome;
  const distrust = welcome ? null : trustGap(def.needs);
  // Раненого и пленного ядро в отряд не пустит (§12.37, §12.40) — причину
  // называем словом, как и нехватку известности.
  // Раненый и пленный вылазку больше не отменяют — они просто остаются дома
  // (§12.70), и ядро их уже вычло из `ready`. Называем их словом всё равно:
  // «идут трое из пяти» без объяснения читается как поломка.
  const home = node.unfit ?? [];
  // Двух вылазок по одному заказу не бывает (§12.59), и это другая новость, чем
  // «этот узел занят»: там ждать своего отряда, здесь — брать другой заказ.
  //
  // ⚠️ **Заказ занимает и живое правило соседа** (§12.183): для «свободен ли
  // заказ» идущая вылазка соседа и его же круг по тому же заказу — один ответ,
  // и строка «эту вылазку уже ведёт: Отряд N» стоит в карточке одна на обе
  // причины. Живая кнопка под ней предлагала бы второй отряд туда же, а игрок
  // потом видел бы, что на заказ ходят по очереди двое, и читал бы это как
  // случайность.
  //
  // **Усыплённое правило (§12.77) заказ не держит**: оно помнит его, но отряд
  // не уводит, — гасить по нему кнопку значило бы запереть заказ ничем.
  //
  // Это единственные ворота вылазки, которых нет в ядре: `launch_node`
  // отклоняет только уже идущую вылазку (`mission_of`), а правило соседа ему
  // не мешает. Расхождение здесь безопасно и однонаправленно — вид **строже**
  // фасада, то есть обещанного и отклонённого не бывает (ср. §12.111, где
  // запрещено обратное: показать живым то, что фасад отклонит).
  // Правило соседа на зачистку очаг не держит (§12.315): без названной цели
  // ядро уведёт его в очаг, куда ещё никто не идёт.
  // У «Пошарить рядом» правило соседа заказ тоже не держит (§12.363): мест
  // у заказа несколько, и делят их по сумме котов (`room` ниже).
  const ruled =
    !def.cleanses &&
    !def.nearby &&
    nodes.some((o) => o !== node && o.auto === i);
  // «Пошарить рядом» занят не идущей вылазкой, а исчерпанным пределом
  // (§12.363): сколько котов заказ ещё возьмёт, считает ядро
  // (`RaidSnap::room`) тем же выражением, каким заявка отклонит лишних.
  const room = def.nearby ? (gates?.room ?? 0) : null;
  // На одну вылазку идёт один отряд (§12.368): ядро пустило бы на «Пошарить
  // рядом» и второй (§12.363), но вид его не отправляет — пока заказ ведёт
  // другой отряд, кнопка гаснет. Свободные коты этим не заняты: они не отряд.
  const otherSquad =
    def.nearby && !node.nearby
      ? missionsOut.find(
          (m) => m.def === i && !m.solo && !missionHolds(m, node.x, node.y),
        )
      : null;
  // У зачистки занят только выбранный на карте очаг (§12.315).
  const taken =
    room != null
      ? node.crew.length > room || !!otherSquad
      : running.has(raidKey(i, pickedTarget(i))) || ruled;
  // Ворота места (§12.198): участок заказа заражён — или у зачистки не осталось
  // ни одного очага. Считает их ядро (`RaidSnap::reachable`), здесь только
  // называем словом: у обычного заказа это «где горит, туда не ходят», у
  // зачистки — «тушить нечего». Список целей тоже из ядра — тем же выражением,
  // каким заявка выберет цель (инвариант 14).
  // Место заказа заражено (§12.198). Только про заказ **со своим местом**:
  // у зачистки места нет, а «есть ли что тушить» спрашивает `possible` выше.
  const reachable = gates?.reachable ?? true;
  const targets = gates?.targets ?? [];
  const cleans = !!def.cleanses;
  // Заросший вход закрывает все уходы (§12.497): чинится он «Расчистить
  // вход», и причина называет его — раньше, чем заражённый участок.
  const blightWhy = reachable
    ? null
    : entranceOvergrown() || !def.site
      ? `вход зарос — сначала «${esc(entranceLabel())}»`
      : `участок заражён: ${esc(siteWhy(def.site))}`;
  // Дверь наружу — старше всех прочих причин: гаража нет, и слота нет ни у
  // одного отряда, то есть заявку фасад отклонит молча (§12.53).
  // «Пошарить рядом» стола не просит (§12.349): ему нужна только дверь.
  const nogate = node.nearby
    ? exits === 0
      ? "на базе нет шлюза — выйти наружу не через что"
      : null
    : gateHint();
  // Занят ли **этот** гараж (§12.59) — то же выражение, каким штаб находит свою
  // карточку «в работе». Раньше занятость до карточек не доходила: колонка
  // подменялась одной карточкой, и заказов не было видно вовсе — то есть отказ
  // без причины ровно там, где §12.53 требует причину словом. Теперь она такая
  // же причина, как нехватка известности: заказы видны, кнопка погашена.
  const mine = missionsOut.find((m) => missionHolds(m, node.x, node.y));
  const busyHere = !!mine;
  // Своя же вылазка — не «занят», а «она и идёт»: карточка с прогнозом и
  // отзывом стоит первой в колонке, и посылать второй раз некуда.
  const busyWhy = !mine
    ? null
    : mine.def === i
      ? "этот отряд её сейчас и ведёт — прогноз и отзыв в карточке выше"
      : `отряд занят: ${esc(missionLabel(mine.def))}` +
        (mine.away
          ? ` — вернутся через ${mine.left}`
          : ` — ${gatherWord(mine)}`);
  // Отряд на автомиссии расписан (§12.400): на чужой заказ ядро его не
  // отпустит (`AutoRaids::claims` в `launch_node` — тот же `auto`), пока игрок
  // сам не снимет правило. Причина
  // одна на все карточки колонки, поэтому строкой не пишется — только в
  // подсказке кнопки (§12.181), а шапка отряда стоит в «Автомиссиях».
  const ruleWhy =
    !node.nearby && node.auto >= 0 && node.auto !== i
      ? `отряд ходит сам на «${esc(missionLabel(node.auto))}» — снимите правило ×`
      : null;
  // Недокомплект вылазку не закрывает (§12.113): минимум вилки — рекомендация,
  // и цена его видна тут же, в доле и сроке. Безусловный минимум остался у
  // вылазки за своим — им ядро меряет обратимость плена, и разойтись с ним
  // нельзя (инвариант 14).
  const least = def.rescue ? need : 1;
  // **Предел заказа мерит приписку, а не готовых** (§12.113): `launch_at`
  // отказывает по длине состава узла, потому что подрезать список значило бы
  // решать за игрока, кто останется дома. Считай здесь `paws` — и отряд из
  // шести при пределе в четыре показывал бы живую кнопку, пока двое спят: то
  // самое расхождение вида с ядром, ради которого исход считает одно место.
  const enlisted = node.crew.length;
  const over = enlisted > most;
  // **Неготовый отряд кнопку больше не гасит** (§12.191, сужает §12.148):
  // заказ назначается отряду целиком, а уход откладывается до того тика, когда
  // последний из состава встанет на шлюз. Ядро (`NodeSnap::fit`) осталось
  // воротами **правила** автовылазки, а не кнопки, — здесь оно только называет
  // словом, чего ждать после нажатия.
  const fit = enlisted === 0 || node.fit !== false;
  // Кого ждём — поимённо и из ядра (`unfit`, §12.184): тот же список, каким
  // ядро гасит кнопку, значит названы ровно те, из-за кого нельзя выйти. До
  // §12.184 вид считал его вычитанием `ready` из состава и промахивался мимо
  // вымотанных — их ядро в `ready` держало, а `fit` не пускал, и строка
  // говорила «кто-то вымотан», не называя кто.
  const waiting = home.length ? ` (${home.join(", ")})` : "";
  // Чего отряду не хватает в поле (§12.260): возможности («сбор образцов»)
  // вешает снаряжение, и заказ спрашивает её, а не кота по имени. Чего нет,
  // считает ядро (`NodeSnap::lacks`) тем же `crew_traits`, каким отклонит
  // заявку; здесь только называем словом — и кто на базе её несёт.
  const lacks = node.lacks?.[i] ?? [];
  const lackWhy = lacks.length ? abilityWhy(lacks) : null;
  // Предел «Пошарить рядом» общий на всех, кто туда ходит (§12.363): отряды
  // и свободные коты делят его по сумме. Причина словом — сколько мест
  // осталось и чем это чинится (вычеркнуть лишних или дождаться своих).
  const roomWhy =
    room == null || !taken
      ? null
      : otherSquad
        ? `эту вылазку уже ведёт ${esc(nodes.find((o) => missionHolds(otherSquad, o.x, o.y))?.name ?? "другой отряд")}`
        : room === 0
          ? `мест нет: на заказе уже ${most} — дождитесь, пока вернутся`
          : `мест осталось ${room} из ${most}, а ${node.nearby ? "отмечено" : "в отряде"}` +
            ` ${enlisted} — ${node.nearby ? "снимите лишних" : "вычеркните лишних"}` +
            " или дождитесь, пока вернутся";
  // Кто может пойти без стола (§12.367) — признак заказа, тот же, что у ядра
  // (`MissionRule::free_may_go`): рядом с базой — свободные коты, сюжетный
  // «один» — названный кот, дальние — только отрядом. Вид его не считает, а
  // называет: поля едут из рулсета.
  const crewWhy = def.alone
    ? node.nearby
      ? node.crew.length === 1 && node.crew[0] === def.alone
        ? null
        : `приходи один: пойти может только ${esc(def.alone)}, и один`
      : `только ${esc(def.alone)}, один и без отряда — снимите выбор отряда`
    : node.nearby && !def.nearby
      ? // Свободные коты на дальний заказ идут со столом (§12.469).
        !(lastSnap?.tables ?? 0)
        ? "дальним вылазкам нужен хотя бы один стол брифинга на базе"
        : (lastSnap?.tables_busy ?? 0) >= (lastSnap?.tables ?? 0)
          ? tablesBusyWhy()
          : null
      : null;
  const ready =
    !crewWhy &&
    !nogate &&
    !busyHere &&
    !ruleWhy &&
    !taken &&
    known &&
    welcome &&
    !nobody &&
    reachable &&
    paws >= least &&
    !over &&
    !lackWhy;
  // Закрытая вылазка видна и объясняется словом: лестница ответственности —
  // это то, к чему игрок идёт (§4.4). Исключения перечислены у `hiddenRaid`
  // (с §12.242 среди них и заражённый участок), и до карточки они не доходят
  // вовсе — ветки «нужна известность» и «участок заражён» здесь держим
  // защитными: ворота у обеих функций одни (`RaidSnap`), и молчащая карточка
  // при расхождении хуже лишней строки.
  //
  // ⚠️ **Репутация называется раньше занятости.** Отказ заказчика — свойство
  // самого заказа и не пройдёт сам собой, а «отряд занят» пройдёт: игрок ждёт
  // возвращения отряда, чтобы взять эту карточку, и узнаёт про ссору с
  // заказчиком только тогда. То же и у «эту вылазку уже ведёт другой отряд».
  // Сперва то, что чинится решением игрока, потом то, что чинится временем, —
  // тот же порядок, что у строки правила автовылазки (§12.116).
  const title = crewWhy
    ? crewWhy
    : nogate
      ? `${hint} · ${nogate}`
      : distrust
        ? `${hint} · ${distrust}`
        : // ⚠️ **Заражение называется раньше занятости** — по тому же доводу, что и
          // репутация: «отряд занят» пройдёт само, а очаг сам не уйдёт, он только
          // растёт. Игрок, дождавшийся отряда ради этой карточки, узнал бы про
          // закрытый участок последним (§12.116).
          blightWhy
          ? `${hint} · ${blightWhy}`
          : busyWhy
            ? // ⚠️ **Прогноза здесь нет вовсе** (§12.182): пока узел занят, `hint`
              // считается по оставшимся дома, то есть по нулю лап, — «идут 0 из 1 ·
              // сложность 6» под карточкой, где стоит «сила 5 против сложности 4»,
              // это не уточнение, а второй, неверный ответ: состав ушёл, опасность
              // урезана проводником, и оба числа заморожены на уходе (§12.22).
              busyWhy
            : ruleWhy
              ? `${hint} · ${ruleWhy}`
              : roomWhy
                ? roomWhy
                : taken
                  ? // Одним словом на обе причины (§12.183): «ведёт» — это ответ на
                    // «свободен ли заказ», а кто именно ведёт, названо строкой выше
                    // номером отряда.
                    "эту вылазку уже ведёт другой отряд — он назван строкой выше"
                  : !known
                    ? `${hint} · нужна известность ${def.requires ?? 0}`
                    : nobody
                      ? `${hint} · ${nothingWhy}`
                      : // ⚠️ **Перебор называется раньше сбора**: он чинится решением
                        // игрока (вычеркнуть), а сбор — временем (§12.116), и пока
                        // отряд спит, «вычеркните лишних» иначе не прозвучало бы.
                        over
                        ? `${hint} · в отряде ${enlisted}, а больше ${most} этот заказ` +
                          ` не уводит — вычеркните лишних`
                        : // ⚠️ **Нехватка возможности называется раньше сбора**
                          // (§12.455): она чинится составом, а сбор — временем
                          // (§12.116), и пока отряд спит, «возьмите в отряд» иначе
                          // не прозвучало бы — кнопка молча говорила «Нельзя».
                          lackWhy
                          ? `${hint} · ${lackWhy}`
                          : !fit
                            ? `${hint} · уйдут, когда соберутся все${waiting}`
                            : paws < least
                              ? `${hint} · готовых ${paws}, нужно ${need}`
                              : hint;
  // Причина отказа отдельной строкой от подсказки: тулбар склеивает их в один
  // `title`, а штаб (§12.71) печатает причину словом под заказом — там она и
  // должна читаться, не наводя мышь.
  // ⚠️ **Занятость узла строкой под заказом не пишется** (§12.181). Она одна и
  // та же у всех карточек колонки — «отряд занят: Свалка — вернутся через 75»
  // повторялось столбиком, — а отвечает на неё карточка идущей вылазки, которая
  // стоит над колонкой первой и говорит то же самое подробнее. Причина при этом
  // не пропала: она осталась в подсказке кнопки (`title`), где отвечает на «что
  // будет, если нажать», — §12.53 требует названной причины, а не названной
  // причины в каждой карточке.
  const reason = crewWhy
    ? crewWhy
    : nogate
      ? nogate
      : distrust
        ? distrust
        : blightWhy
          ? blightWhy
          : busyWhy
            ? null
            : roomWhy && !otherSquad
              ? roomWhy
              : taken
                ? // Кто именно её ведёт, названо серой строкой выше — номером отряда
                  // (§12.183). Второй раз красным это тот же ответ без своего вопроса;
                  // в подсказке кнопки он остаётся.
                  null
                : !known
                  ? `нужна известность ${def.requires ?? 0}, у базы ${fame}`
                  : nobody
                    ? nothingWhy
                    : over
                      ? `в отряде ${enlisted}, а больше ${most} этот заказ не уводит` +
                        ` — вычеркните лишних`
                      : // Раньше сбора (§12.455): чинится составом, а не временем.
                        lackWhy
                        ? lackWhy
                        : !fit
                          ? // Не в сборе — состояние **отряда**, а не заказа (§12.184):
                            // причина одна на все карточки, и красной строкой в каждой
                            // она была той же стеной, что «отряд занят» до §12.181.
                            // Названа она один раз в шапке слева, где стоит и состав, —
                            // а здесь остаётся в подсказке кнопки.
                            null
                          : paws < least
                            ? // Пустой отряд — одна строка в шапке (§12.349, по §12.181):
                              // «готовы идти 0» красным под каждой карточкой — та же
                              // стена, причина у всех одна.
                              enlisted === 0
                              ? null
                              : `готовы идти ${paws}, а нужно ${need}`
                            : null;
  return {
    ready,
    // Заказчик закрыл виданный заказ (§12.246): карточка без кнопки.
    distrust: known && !!distrust,
    // Куда этот заказ может пойти (§12.198). У обычного пусто: место у него
    // одно и названо в палитре, выбирать нечего.
    targets,
    cleans,
    // Занят ли узел прямо сейчас: пока отряд в поле, карточка чужого заказа о
    // составе не говорит вовсе (§12.182) — всё, что про него, стоит в карточке
    // идущей вылазки.
    busy: busyHere,
    title,
    reason,
    paws,
    need,
    most,
    span,
    danger,
    base: def.danger ?? 0,
    guide: node.guide ?? "",
    home,
    share: node.shares?.[i] ?? 0,
    failed: !!node.fails?.[i],
  };
}

// Состав заказа кругами (§12.464): влезает ли отряд в этот заказ. Отвечает
// не на «кто в отряде» — это левая колонка, — а на «сколько ещё можно и не
// лишний ли кто», поэтому имён на виду нет: портрет в 18 px кота не называет,
// и ряд работает счётчиком. Имя и вклад — в подсказке круга.
//
// Кругов четыре вида: кот отряда (приглушён, если сбор его ждёт), лишний
// сверх предела (перечёркнут — заказ его не уведёт), пустое место до минимума
// (сплошной контур: без него доля и срок хуже) и место от минимума до предела
// (пунктир, тише: можно, но не нужно). Минимум вилки — рекомендация (§12.113),
// и пунктир не зовёт заполнять. У разведки (`stealth`) каждая лишняя лапа
// поднимает опасность, поэтому пунктира там нет вовсе — приглашение вредило бы.
//
// Круги не нажимаются: состав меняется только слева и только в правке
// (§12.359). Пока отряд в поле, его в ряду нет (§12.182) — остаётся вилка.
function crewPips(def, node, g) {
  const { need, most } = g;
  const names = g.busy ? [] : (node.crew ?? []);
  // Отряд снаружи (§12.508) сбора не ждёт: он уже вышел.
  const waits = new Set(g.out ? [] : (node.unfit ?? []));
  const ents = lastSnap?.entities ?? [];
  const pips = [];
  names.forEach((id, k) => {
    const e = ents.find((u) => u.id === id);
    const over = k >= most;
    const off = waits.has(id);
    const tip = [
      id,
      e?.raid_force != null ? `сила ${e.raid_force}` : "",
      over ? `лишний: больше ${most} этот заказ не уводит` : "",
      off ? "сбор его ждёт" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    pips.push(
      `<span class="pip cat${over ? " over" : ""}${off ? " off" : ""}" data-tip="${esc(tip)}">` +
        portraitHtml(e?.sprite, "pip-face") +
        "</span>",
    );
  });
  const lever = (def.work ?? 0) > 0;
  for (let k = names.length; k < most; k++) {
    if (k < need) {
      pips.push(
        `<span class="pip need" data-tip="${esc(`заказ рассчитан на ${need} — меньшим составом доля и срок хуже`)}"></span>`,
      );
    } else if (!def.stealth) {
      pips.push(
        `<span class="pip may" data-tip="${esc(
          lever
            ? "можно взять ещё: работа поделится на больше лап, но бодрость платит каждый"
            : "можно взять ещё, но срок от состава не зависит, а бодрость платит каждый",
        )}"></span>`,
      );
    }
  }
  const range = need === most ? `${need}` : `${need}—${most}`;
  return `<span class="pips">${pips.join("")}<em>${range}</em></span>`;
}

// Добыча «станет» (§12.293): что изменится, когда отряд наденет приписанное, —
// обычно образцы от пробоотборников. Числа считает ядро (`loots_next`, тот же
// `loot_count`); здесь только пары, которые разошлись с нынешними.
function lootNextRow(node, i, g) {
  if (g.busy) return "";
  const now = new Map((node?.loots?.[i] ?? []).map(([k, n]) => [k, n]));
  const diff = (node?.loots_next?.[i] ?? []).filter(
    ([k, n]) => (now.get(k) ?? 0) !== n,
  );
  if (!diff.length) return "";
  return (
    '<div class="cat-sub raid-next" data-tip="Когда отряд наденет приписанное">станет: ' +
    diff
      .map(([k, n]) => `${itemGlyph(k)} ${esc(itemLabel(k))} ${n}`)
      .join(" · ") +
    "</div>"
  );
}

// --- карта в штабе (§12.198, §12.199) --------------------------------------
//
// **Карта живёт в штабе, а не своим окном.** После §12.198 заказ и есть место:
// выбор заказа и выбор места — один жест, и разносить его по двум модалам
// нечем оправдать (тот же довод, которым §12.166 удалила раздел «Вылазки» из
// тулбара). Своё окно «Карта» отвечало на «где горит» и тут же говорило «а
// тушить иди в штаб» — то есть было экраном, с которого решение принять нельзя.
//
// Но карта **не съедает колонку заказов**, и держат её две вещи, обе не про
// вёрстку:
//   * цена решения обязана быть словами и до клика (§12.80, §12.53), а в кружок
//     не влезает ни «сила 2 против сложности 9», ни «дорога 90 + работа 300 /
//     2 кота», ни причина отказа;
//   * **заказ без места** — «За своим» не привязан к участку намеренно, иначе
//     плен стал бы необратим (§12.40), и пина у него нет и быть не может.
//
// Поэтому кружок **подсвечивает и выбирает**, а не фильтрует: все заказы
// остаются в колонке, клик прокручивает к нужному. Фильтр прятал бы закрытые
// заказы, а §12.79 держит их видимыми ровно потому, что это цель, к которой
// игрок идёт.
// Выбранный участок; **`-1` значит «выбирает игра»**, а не «не выбрано».
//
// Разница принципиальная (§12.199). Цель зачистки нужна игроку под рукой в тот
// самый миг, когда где-то загорелось, — а загорается оно, пока он смотрит в
// другую сторону. Пока игрок карту не трогал, выбор **следует за самым
// запущенным очагом** (тем же порядком, каким ядро выбирает цель правилу
// автовылазки). Первый же клик по кружку записывает число, и дальше карта
// слушается игрока, даже если он отметил чистый участок: решение принял он.
//
// Латать это флагом «выбирал ли руками» не пришлось ровно потому, что «авто» —
// это отдельное состояние выбора, а не его отсутствие.
let mapPick = -1;
// Выбранный на карте красный гекс без участка (§12.495) — ключом `code` из
// ядра (`CellSnap::code`). `-1` — не выбран: тогда целью служит выбранный
// участок. Ставится кликом по гексу и снимается любым другим выбором.
let mapSpot = -1;
// Радиус кружка и шаг сетки в единицах SVG. `at` у участка — подача, а не
// механика (§12.198), но с §12.292 карта держит масштаб: единица полотна —
// `outskirts.pace` тиков пути, и шаг у обеих осей один.
const SITE_R = 20;
const SITE_STEP = 100;
// Сторона текстуры местности (§12.305). Поле карты тянется за колонкой (§12.301),
// и печь текстуру под каждый его размер значило бы платить шумом за ресайз: одна
// квадратная кроется по полю, как `background-size: cover`.
const SITE_LAND = 1200;
// Печём заранее, под загрузку: иначе первое открытие штаба замирает на полсекунды.
setTimeout(() => terrainTexture(SITE_LAND, SITE_LAND), 0);
// Путь от базы к каждому участку в координатах полотна (§12.292): база, `at`
// и изгибы дороги. Собирается вместе с графом (`buildSiteGraph`), читается
// значками отрядов (`syncRaidTrips`).
let siteTrails = [];
// Путь только до кружка участка, без дороги (§12.322): по нему идёт заказ,
// пришедший на участок извне, — зачистка очага работает на месте, а не ведёт
// караван.
let siteApproaches = [];
// Центры участков в координатах полотна карты штаба: по ним рисуется стрелка
// расползания очага (§12.437). Пересобираются вместе с графом.
let siteSpots = [];
// Центр базы на полотне карты штаба: вокруг него кружат коты, работающие рядом
// с базой (§12.396). Ставит `buildSiteGraph`.
let siteHome = null;
// Гекс карты штаба → точка полотна (§12.491). Ставит `buildSiteGraph`.
let siteHexPx = null;

// Какой участок выбран прямо сейчас: названный игроком или, пока он не называл,
// самый запущенный очаг. Одно выражение на карту, на кнопку заказа и на
// прокрутку — иначе кружок подсветится один, а отряд уйдёт на другой.
function pickedSite() {
  if (mapPick >= 0) return mapPick;
  const worst = (sites ?? [])
    .map((st, i) => [st.blight == null ? -1 : st.stage, i])
    .sort((a, b) => b[0] - a[0])[0];
  return worst && worst[0] > 0 ? worst[1] : 0;
}

// Какая карточка отвечает за этот участок. У горящего это **зачистка**: там
// стоит кнопка, ради которой в карту и смотрят; у чистого — его собственный
// заказ. `null` — карточки нет вовсе (участок без заказов и без очага).
function cardForSite(i) {
  const st = sites[i] ?? {};
  const list = meta?.missions ?? [];
  if (st.blight != null) {
    const cure = list.findIndex(
      (m) =>
        m.cleanses && (raids[list.indexOf(m)]?.targets ?? []).includes(st.code),
    );
    if (cure >= 0) return cure;
  }
  const own = list.findIndex(
    (m, k) => m.site && siteIndexOf(m.site) === i && !goneRaid(k),
  );
  return own >= 0 ? own : null;
}

// Прокрутить колонку заказов к карточке выбранного участка. Прокрутка законна
// ровно потому, что колонка строится один раз и живёт узлами (§12.118): её
// `scrollTop` никто не отматывает.
function scrollToSiteCard(i) {
  const def = cardForSite(i);
  if (def == null || !raidUi) return;
  const el = raidUi.cardEls.get(String(def));
  if (el && !el.hidden) el.scrollIntoView({ block: "nearest" });
}

// Зарос ли вход (§12.497): гекс базы в области очагов, которую считает ядро.
function entranceOvergrown() {
  const home = meta?.outskirts?.home ?? [0, 0];
  return blightArea.some((c) => c[0] === home[0] && c[1] === home[1]);
}

// Имя заказа на заросший вход (§12.497) — из палитры, а не строкой в коде.
function entranceLabel() {
  return (meta?.missions ?? []).find((m) => m.home)?.label ?? "Расчистить вход";
}

// Цель зачистки, выбранная игроком на карте (§12.199): выбранный участок, если
// на нём и правда горит нужная порода. Иначе `null` — и кнопка гаснет с
// причиной словом, а не отправляет отряд туда, куда игрок не показывал.
//
// Список целей считает **ядро** (`RaidSnap::targets`) — тем же выражением,
// каким заявка выберет цель, — здесь только сверяемся с выбором (инвариант 14).
//
// С §12.495 цель — **гекс**, ключом из ядра: выбранный красный гекс без
// участка (`mapSpot`) или гекс выбранного участка (`SiteSnap::code`).
function pickedTarget(def) {
  const targets = raids[def]?.targets ?? [];
  // Зачистка входа (§12.497): цель у неё одна — гекс базы, и выбирать её на
  // карте незачем: заказ стоит у самой базы.
  if (meta?.missions?.[def]?.home) return targets[0] ?? null;
  const at = mapSpot >= 0 ? mapSpot : (sites[pickedSite()]?.code ?? -1);
  return targets.includes(at) ? at : null;
}

// Заказ на зачистку стоит на выбранном красном гексе (§12.495).
function raidAtSpot(i, code) {
  const m = (meta?.missions ?? [])[i];
  return !!m?.cleanses && (raids[i]?.targets ?? []).includes(code);
}

// Заражённый гекс по ключу цели; `null` — гекс не горит.
function cellOf(code) {
  return blightCells.find((c) => c.code === code) ?? null;
}

// Гекс очага словом (§12.495): корень или край, ступень, отрезан ли.
function cellWords(c) {
  if (!c) return "";
  const kind = c.root ? "корень очага" : c.cut ? "край без корня — угасает" : "край очага";
  return `${blightLabel(c.blight)} · ${kind} · ступень ${c.stage}`;
}

// Про этот ли участок заказ (§12.243). У заказа с местом — его `site`; у
// зачистки — любой участок из списка целей, который считает **ядро**
// (`RaidSnap::targets`, инвариант 14): «Выжечь очаг» стоит там, где горит, и
// нигде больше. Заказ без места (за своим) не про участок вовсе — `placeless`.
function raidAtSite(i, site) {
  const m = (meta?.missions ?? [])[i];
  if (!m) return false;
  if (m.site) return siteIndexOf(m.site) === site;
  if (m.cleanses) return (raids[i]?.targets ?? []).includes(sites[site]?.code);
  return false;
}
function raidPlaceless(i) {
  const m = (meta?.missions ?? [])[i];
  return !!m && !m.site && !m.cleanses;
}

// Куда на карте ведёт заказ: своё место, у зачистки — первая цель. `-1` — никуда.
function siteOfRaid(i) {
  const m = (meta?.missions ?? [])[i];
  if (!m) return -1;
  if (m.site) return siteIndexOf(m.site);
  if (m.cleanses) {
    const first = (raids[i]?.targets ?? [])[0];
    return sites.findIndex((st) => st.code === first);
  }
  return -1;
}

// Участок, где у отряда дело (§12.318): цель идущей вылазки — она заморожена в
// заявке (§12.22) и едет из ядра (`MissionSnap::site`), — иначе участок заказа
// его правила автовылазки (§12.294) — тем же выражением, каким правило метится
// на карте: у зачистки цель выбирают при отправке (§12.199), и заранее места
// у неё нет. `-1` — дела нет, и выбор на карте не трогают.
function nodeSite(x, y) {
  const m = missionsOut.find((o) => o.x === x && o.y === y);
  if (m) return m.site ?? -1;
  const auto = nodeAt(x, y)?.auto ?? -1;
  if (auto < 0) return -1;
  return siteIndexOf(meta?.missions?.[auto]?.site) ?? -1;
}

// Точка на ломаной на доле `f` её длины (0…1): там стоит значок отряда.
function pointAlong(trail, f) {
  const seg = trail
    .slice(1)
    .map((p, k) => Math.hypot(p[0] - trail[k][0], p[1] - trail[k][1]));
  let left = Math.max(0, Math.min(1, f)) * seg.reduce((a, b) => a + b, 0);
  for (let k = 0; k < seg.length; k++) {
    if (left <= seg[k] || k === seg.length - 1) {
      const t = seg[k] > 0 ? Math.min(1, left / seg[k]) : 0;
      const [a, b] = [trail[k], trail[k + 1]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= seg[k];
  }
  return trail[0];
}

// Значки ушедших отрядов на карте штаба (§12.292, §12.397): пунктир пути и
// на нём **стопка портретов** отряда там, где он сейчас. Где стоять, считает
// ядро (`MissionSnap::way`, тем же разложением срока, что и стадия, —
// инвариант 14); здесь только длина ломаной. Узлы живут по отряду и правятся
// на месте, как всё в штабе (§12.118): пересборка съедала бы клик по соседу и
// сбивала бы анимацию.
function syncRaidTrips() {
  const layer = raidUi?.mapCol?.querySelector(".map-trips");
  if (!layer) return;
  // Пауза мира останавливает всё живое на карте разом: кот на карте не идёт и
  // не работает, пока стоит время.
  layer.ownerSVGElement?.classList.toggle("paused", speed === 0);
  const seen = new Set();
  missionsOut.forEach((m) => {
    // Вдоль дороги участка идёт только **его собственный** заказ — тот, чью
    // дорогу пишет участок (`lay_roads`). Зачистка очага (§12.198)
    // приходит на участок со своей дорогой и работает в кружке (§12.322).
    const walks =
      (meta?.missions ?? [])[m.def]?.site === meta?.sites?.[m.site]?.id;
    // Зачистка на гекс без участка (§12.495) идёт путём из ядра
    // (`MissionSnap::spot_route`) — теми же клетками, что видит карта.
    // Полевой отряд (§12.498) идёт по гексам из ядра: от своего гекса через
    // оставшийся путь; где он внутри шага — доля `step` от `pace`.
    const fieldTrail =
      m.field?.live && siteHexPx
        ? [m.field.at, ...(m.field.route ?? [])].map(siteHexPx)
        : null;
    const trail =
      fieldTrail ??
      (m.site >= 0
        ? (walks ? siteTrails : siteApproaches)[m.site]
        : spotTrail(m));
    // Пунктир пути виден уже на сборе: цель занята с заявки, а не с ухода.
    if (!trail) return;
    const key = `${m.x},${m.y}`;
    seen.add(key);
    let g = layer.querySelector(`[data-key="${key}"]`);
    if (!g) {
      g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("class", "map-trip");
      g.dataset.key = key;
      g.innerHTML =
        `<polyline class="map-trip-path"/>` +
        `<polyline class="map-trip-radio"/>` +
        `<g class="map-trip-mark"></g>`;
      layer.appendChild(g);
    }
    const path = trail
      .map((p) => p.map((v) => v.toFixed(1)).join(","))
      .join(" ");
    for (const line of g.querySelectorAll("polyline"))
      if (line.getAttribute("points") !== path)
        line.setAttribute("points", path);
    // Связь (§12.277): пока радист за рацией, по пути от базы бегут импульсы.
    // Режет она только дорогу, поэтому на работе импульсов нет.
    const radio = g.querySelector(".map-trip-radio");
    const live = m.manned && (m.phase === "travel" || m.phase === "back");
    if (radio.style.display !== (live ? "" : "none"))
      radio.style.display = live ? "" : "none";
    const tags = tripTags(m);
    g.style.setProperty("--squad", tags[0]?.tint ?? FREE_TINT);
    const mark = g.querySelector(".map-trip-mark");
    const html = tripStackSvg(m, tags);
    if (mark._html !== html) {
      mark._html = html;
      mark.innerHTML = html;
    }
    // Место пишется CSS-свойством, а не атрибутом: снимок двигает стопку
    // скачком раз в тик, а переход в стиле сглаживает его в ровный ход.
    const [x, y] = fieldTrail
      ? fieldPoint(m.field, fieldTrail)
      : pointAlong(trail, (m.way ?? 0) / 1000);
    const at = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    if (mark.style.transform !== at) mark.style.transform = at;
    // На работе отряд стоит кругом у участка (`syncOrbits`), а не стопкой на
    // пути; у участка-дороги конец пути — не кружок, там стопка остаётся.
    // Отряд ещё на базе (собирается) не рисуется: где он, и так ясно, а цель
    // названа плашкой у кружка и пунктиром пути.
    const there = m.phase === "work" && !walksRoad(m);
    const show = fieldTrail ? "" : there || !(m.way > 0) ? "none" : "";
    if (mark.style.display !== show) mark.style.display = show;
    const what = (meta?.missions ?? [])[m.def]?.label ?? "";
    const who = tags.map((t) => t.who).join(" · ");
    liveTitle(
      mark,
      fieldTrail
        ? `${who} — ${FIELD_GOAL[fieldGoal(m.field)] ?? ""}${what ? `: ${what}` : ""}`
        : `${who} — ${RAID_PHASE[m.phase] ?? "сбор"}: ${what}`,
    );
  });
  syncReach();
  for (const g of [...layer.children]) if (!seen.has(g.dataset.key)) g.remove();
  syncOrbits();
  syncHeld();
  syncFlashes();
}

// Где полевой отряд внутри шага (§12.498): от своего гекса к следующему на
// долю шага, прошедшую из `pace` (числа из ядра).
function fieldPoint(f, trail) {
  if (trail.length < 2 || !(f.pace > 0)) return trail[0];
  const t = Math.min(1, Math.max(0, 1 - f.step / f.pace));
  const [a, b] = trail;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Досягаемые гексы выбранного отряда снаружи (§12.498) — набор из ядра
// (`FieldSnap::reach`, тем же `field_go_gate`, что примет приказ). Слой
// пересобирается по ключу: набор меняется с шагом отряда, а не кадром.
function syncReach() {
  const layer = raidUi?.mapCol?.querySelector(".map-reach");
  if (!layer || !siteHexPx) return;
  const node =
    !raidHome && raidWinAt ? nodeAt(raidWinAt.x, raidWinAt.y) : null;
  const fm = fieldOfNode(node);
  const list = fm?.field?.reach ?? [];
  const key = fm
    ? `${fm.x},${fm.y}|${fm.field.code}|${list.map(([, c]) => c).join(",")}`
    : "";
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  layer.dataset.x = fm ? String(fm.x) : "";
  layer.dataset.y = fm ? String(fm.y) : "";
  const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
  layer.innerHTML = list
    .map(([at, code]) => {
      const [x, y] = siteHexPx(at);
      const here = code === fm.field.code;
      return (
        `<path class="map-reach-cell${here ? " here" : ""}" data-code="${code}"` +
        ` data-tip="${here ? "Отряд здесь" : "Идти сюда и встать"}"` +
        ` transform="translate(${x.toFixed(1)},${y.toFixed(1)})" d="${siteHex(r)}"/>`
      );
    })
    .join("");
}

// Путь до гекса-цели зачистки без участка (§12.495): клетки из ядра,
// сглаженные как подход к участку. `null` — у вылазки нет такой цели.
function spotTrail(m) {
  if (!(m.spot >= 0) || !m.spot_route?.length || !siteHexPx) return null;
  return smoothTrail(m.spot_route.map(siteHexPx));
}

// Заказ идёт вдоль дороги участка и работает на ней, а не в кружке (§12.292).
function walksRoad(m) {
  const site = meta?.sites?.[m.site];
  return (
    (meta?.missions ?? [])[m.def]?.site === site?.id &&
    (site?.road ?? []).length > 0
  );
}

// Портрет кота на карте (§12.396, §12.397): круг в рамке. Картинка обрезается
// одним `clipPath` в долях рамки, поэтому годится любого размера.
function faceSvg(id, r, cls = "") {
  const e = (lastSnap?.entities ?? []).find((o) => o.id === id);
  const src = e?.sprite
    ? `${import.meta.env.BASE_URL}portraits/${encodeURIComponent(e.sprite)}.png`
    : "";
  const hurt = wounded.has(id) ? " hurt" : "";
  return (
    `<g class="face${hurt} ${cls}"><circle class="face-ring" r="${r + 2}"/>` +
    (src
      ? `<image href="${src}" x="${-r}" y="${-r}" width="${r * 2}" height="${r * 2}" clip-path="url(#map-face-clip)" preserveAspectRatio="xMidYMid slice"/>`
      : `<text class="face-initial" y="4">${esc(id.slice(0, 1).toUpperCase())}</text>`) +
    `</g>`
  );
}

// Стопка портретов отряда в дороге (§12.397): проводник первым, за ним ещё
// двое внахлёст, остальные — «+N». Без покачивания шагом: стопка едет по
// пути ровно, а место считает ядро. Номер отряда — плашкой в углу: он нужен,
// когда в поле несколько отрядов. На обратной дороге сбоку едет глиф добычи —
// «в лапах», а не над головой (§12.109), и только если её несут.
const STACK_R = 11;
function tripStackSvg(m, tags) {
  const ids = [...(m.squad ?? [])].sort(
    (a, b) => (b === m.guide) - (a === m.guide),
  );
  const shown = ids.slice(0, 3);
  const more = ids.length - shown.length;
  const step = STACK_R * 1.25;
  const n = shown.length + (more > 0 ? 1 : 0);
  const x0 = (-(n - 1) * step) / 2;
  const faces = shown
    .map(
      (id, k) =>
        `<g transform="translate(${(x0 + k * step).toFixed(1)},0)">${faceSvg(id, STACK_R)}</g>`,
    )
    .join("");
  const plus =
    more > 0
      ? `<g transform="translate(${(x0 + shown.length * step).toFixed(1)},0)"><circle class="face-ring" r="${STACK_R + 2}"/><text class="face-more" y="4">+${more}</text></g>`
      : "";
  const right = x0 + (n - 1) * step + STACK_R;
  const badge = `<g transform="translate(${(right + 2).toFixed(1)},${-STACK_R - 3}) scale(0.75)">${tagsSvg(tags)}</g>`;
  // Первое, что отряд **правда несёт**: образец без прибора сбора ядро везёт
  // строкой с нулём (`loot_count`), и первая строка набора (по имени, `sample`
  // раньше `scrap`) рисовала бы колбу у отряда без пробоотборника. Доля — та же
  // округлённая вниз арифметика, что на возвращении.
  const carried = (m.loot ?? []).find(
    ([, n]) => Math.floor((n * Math.min(100, m.share)) / 100) > 0,
  );
  const item =
    m.phase === "back" && !m.failed && m.share > 0 ? carried?.[0] : null;
  const it = item != null ? (meta?.items ?? [])[item] : null;
  const loot =
    it && ITEM_GLYPHS[it.id]
      ? `<use class="trip-loot" href="#g-item-${it.id}" x="${(right + 3).toFixed(1)}" y="-3" width="15" height="15" style="color:${it.color};fill:currentColor"/>`
      : "";
  return `<g class="trip-stack">${faces}${plus}${loot}</g>${badge}`;
}

// Радиус портрета в круге и радиусы круга и дуги работы (§12.396, §12.397).
// У базы шестигранник крупнее, поэтому и круг шире.
const NEAR_FACE = 13;
const ORBIT_AT = { home: SITE_R * 2.9, site: SITE_R * 2.4 };
const ARC_AT = { home: SITE_R * 2.05, site: SITE_R * 1.55 };
// Период круга — секунды настенных часов: это подача, а не время мира.
const NEAR_PERIOD = 14;

// Коты, работающие на месте (§12.396, §12.397), — кругом вокруг того, где
// работают: у базы (заказ без участка, `nearby`) или у участка. Под ними дуга
// цвета отряда заполняется по доле работы (`MissionSnap::work` — из ядра,
// инвариант 14). Все коты одного места встают в **один** круг равными долями —
// пять кругов у одного кружка были бы кашей. Узлы живут по месту и по коту и
// правятся на месте (§12.118): пересборка сбивала бы анимацию.
function syncOrbits() {
  const layer = raidUi?.mapCol?.querySelector(".map-orbits");
  if (!layer || !siteHome) return;
  const spots = new Map();
  missionsOut.forEach((m) => {
    if (!m.away || m.phase !== "work") return;
    let key, at, kind;
    const toSpot = m.site < 0 ? spotTrail(m) : null;
    if (toSpot) {
      // Работают у красного гекса (§12.495), кругом, как у участка.
      [key, at, kind] = [`c${m.spot}`, toSpot[toSpot.length - 1], "site"];
    } else if (m.site < 0) {
      [key, at, kind] = ["home", siteHome, "home"];
    } else {
      if (walksRoad(m)) return; // на дороге работают стопкой (`syncRaidTrips`)
      const trail = siteApproaches[m.site];
      if (!trail) return;
      [key, at, kind] = [`s${m.site}`, trail[trail.length - 1], "site"];
    }
    if (!spots.has(key)) spots.set(key, { at, kind, trips: [] });
    spots.get(key).trips.push(m);
  });
  const seen = new Set();
  for (const [key, spot] of spots) {
    seen.add(key);
    let c = [...layer.children].find((n) => n.dataset.c === key);
    if (!c) {
      c = document.createElementNS("http://www.w3.org/2000/svg", "g");
      c.setAttribute("class", "orbit-spot");
      c.dataset.c = key;
      c.innerHTML = `<g class="orbit-arcs"></g><g class="orbit-cats"></g>`;
      layer.appendChild(c);
    }
    const at = `translate(${spot.at[0].toFixed(1)},${spot.at[1].toFixed(1)})`;
    if (c.getAttribute("transform") !== at) c.setAttribute("transform", at);
    const orbit = ORBIT_AT[spot.kind];
    // Дуги — по вылазке, вложенными кольцами: две вылазки у одного участка
    // идут каждая своим сроком.
    const arcs = c.querySelector(".orbit-arcs");
    const ahtml = spot.trips
      .map((m, k) => {
        const r = ARC_AT[spot.kind] - k * 4;
        const len = 2 * Math.PI * r;
        const tint = tripTags(m)[0]?.tint ?? FREE_TINT;
        const done = (len * Math.max(0, Math.min(1000, m.work ?? 0))) / 1000;
        return (
          `<circle class="orbit-track" r="${r}"/>` +
          `<circle class="orbit-arc" r="${r}" transform="rotate(-90)" style="--squad:${tint}" ` +
          `stroke-dasharray="${done.toFixed(1)} ${len.toFixed(1)}"/>`
        );
      })
      .join("");
    if (arcs._html !== ahtml) {
      arcs._html = ahtml;
      arcs.innerHTML = ahtml;
    }
    const cats = c.querySelector(".orbit-cats");
    const list = spot.trips.flatMap((m) =>
      (m.squad ?? []).map((id) => ({ id, m })),
    );
    const mine = new Set();
    list.forEach(({ id, m }, k) => {
      mine.add(id);
      let g = [...cats.children].find((n) => n.dataset.id === id);
      if (!g) {
        g = document.createElementNS("http://www.w3.org/2000/svg", "g");
        g.setAttribute("class", "near-orbit");
        g.dataset.id = id;
        g.innerHTML =
          `<g transform="translate(${orbit},0)"><g class="near-face">` +
          faceSvg(id, NEAR_FACE) +
          `</g></g>`;
        cats.appendChild(g);
      }
      g.querySelector(".face")?.classList.toggle("hurt", wounded.has(id));
      g.style.setProperty("--squad", tripTags(m)[0]?.tint ?? FREE_TINT);
      // Несколько котов расходятся по кругу равными долями: задержка анимации
      // отрицательная, то есть каждый стартует уже со своего места.
      const delay = `${(-k * NEAR_PERIOD) / list.length}s`;
      if (g.style.animationDelay !== delay) {
        g.style.animationDelay = delay;
        g.querySelector(".near-face").style.animationDelay = delay;
      }
      const what = (meta?.missions ?? [])[m.def]?.label ?? "";
      liveTitle(g, `${id} — ${RAID_PHASE[m.phase] ?? "сбор"}: ${what}`);
    });
    for (const g of [...cats.children]) if (!mine.has(g.dataset.id)) g.remove();
  }
  for (const c of [...layer.children]) if (!seen.has(c.dataset.c)) c.remove();
}

// Пленные (§12.397) — тусклым неподвижным портретом у участка, где их
// оставили (`EntitySnap::held_at`, из ядра). Карта говорит «он там, и за ним
// можно сходить» — и только это: причины плена игра не называет (§12.40).
function syncHeld() {
  const layer = raidUi?.mapCol?.querySelector(".map-held");
  if (!layer) return;
  const bySite = new Map();
  for (const e of lastSnap?.entities ?? []) {
    if (!e.captive || !(e.held_at >= 0)) continue;
    if (!bySite.has(e.held_at)) bySite.set(e.held_at, []);
    bySite.get(e.held_at).push(e.id);
  }
  const html = [...bySite]
    .map(([site, ids]) => {
      const trail = siteApproaches[site];
      if (!trail) return "";
      const [x, y] = trail[trail.length - 1];
      return ids
        .map((id, k) => {
          // Снаружи круга работающих (`ORBIT_AT.site`) и **по ту сторону
          // участка от базы**: со стороны базы к нему подходит путь отряда.
          // Второй и дальше — рядом, поперёк этого направления.
          const [hx, hy] = siteHome ?? [0, 0];
          const len = Math.hypot(x - hx, y - hy) || 1;
          const [dx, dy] = [(x - hx) / len, (y - hy) / len];
          const off = ORBIT_AT.site + NEAR_FACE + 4;
          const side = (k - (ids.length - 1) / 2) * NEAR_FACE * 1.9;
          const fx = x + dx * off - dy * side;
          const fy = y + dy * off + dx * side;
          return (
            `<g class="held-cat" data-tip="${esc(`${id} — в плену. За ним можно сходить: «За своим» в штабе`)}" ` +
            `transform="translate(${fx.toFixed(1)},${fy.toFixed(1)})">${faceSvg(id, NEAR_FACE * 0.85, "held")}</g>`
          );
        })
        .join("");
    })
    .join("");
  if (layer._html !== html) {
    layer._html = html;
    layer.innerHTML = html;
  }
}

// Вспышки на смене стадии (§12.397): отряд вышел за шлюз, дошёл до места,
// кончил работу. Это звонок, а не фон: одно кольцо на событие, и оно гаснет
// само. Прежняя стадия помнится на штабе (`raidUi.phases`), поэтому окно,
// открытое посреди вылазки, ничего не вспыхивает задним числом.
function syncFlashes() {
  const layer = raidUi?.mapCol?.querySelector(".map-flashes");
  if (!layer || !siteHome) return;
  const was = (raidUi.phases ??= new Map());
  const now = new Map();
  for (const m of missionsOut) {
    const key = `${m.def}@${m.x},${m.y}`;
    const phase = m.away ? m.phase : "";
    now.set(key, phase);
    if (!was.has(key) || was.get(key) === phase) continue;
    const prev = was.get(key);
    const end =
      m.site >= 0
        ? (siteApproaches[m.site]?.at(-1) ?? siteHome)
        : (spotTrail(m)?.at(-1) ?? siteHome);
    const at = prev === "" || phase === "" ? siteHome : end;
    const ring = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle",
    );
    ring.setAttribute("class", "map-flash");
    ring.setAttribute("cx", at[0].toFixed(1));
    ring.setAttribute("cy", at[1].toFixed(1));
    ring.setAttribute("r", String(SITE_R));
    ring.style.setProperty("--squad", tripTags(m)[0]?.tint ?? FREE_TINT);
    ring.addEventListener("animationend", () => ring.remove());
    layer.appendChild(ring);
  }
  raidUi.phases = now;
}

// Перекрасить карту под нынешний снимок. Узлы уже стоят (`buildSiteGraph`),
// меняются только заливка, ступень, метка отряда и подпись под графом.
function syncRaidMap() {
  if (!raidUi?.marks?.length) return;
  // Карты нет, пока снаружи никто не был (§12.435): до осмотра входа штаб —
  // это состав и идущая вылазка, а карта появляется вместе с вернувшимся
  // котом, вспышкой базы (`homeRevealDue`).
  const unmet = mapUnmet();
  if (raidUi.mapCol.hidden !== unmet) raidUi.mapCol.hidden = unmet;
  if (unmet) return;
  // Доклад вернувшегося кота стоит на месте карты (§12.436), а миссии ждут
  // за ним: новая карточка появляется вместе с картой, по клику.
  const report = !!homeReport;
  raidUi.jobsCol.hidden = report;
  raidUi.report.hidden = !report;
  for (const n of raidUi.mapParts) n.hidden = report;
  if (report) {
    // Сравниваем свою строку, а не `innerHTML`: глифы фишек браузер
    // нормализует, и `setHtml` пересоздавал бы кнопку каждым кадром — клик по
    // ней умирал бы (§12.84).
    const html = homeReportHtml(homeReport);
    if (raidUi.reportHtml !== html) {
      raidUi.reportHtml = html;
      raidUi.report.innerHTML = html;
    }
    return;
  }
  // Выбор мира из прошлой партии сюда не доедет: `ready` сбрасывает `mapPick`
  // в «авто», а число за пределами палитры значило бы чужое место.
  if (mapPick >= raidUi.marks.length) mapPick = -1;
  const pick = pickedSite();
  // Кто куда идёт: цель вылазки заморожена в заявке (§12.22), и по ней участок
  // метится пунктирным кольцом, а сам отряд стоит значком на пути
  // (`syncRaidTrips`, §12.292).
  // Стадию называет ядро (`MissionSnap::phase`, §12.168): «сюда идёт» про
  // отряд на дороге домой — неправда, которую игрок видит по срокам. А
  // возвращающийся на карте не метится вовсе: участок он уже покинул, и
  // «где отряд» отвечает карточка идущей вылазки, а не кружок.
  // Плашка на каждый отряд и на свободных (§12.366): на участок идут и
  // несколько вылазок разом, и общая вылазка нескольких отрядов.
  const going = new Map();
  missionsOut.forEach((m) => {
    // На работе отряд стоит у участка кругом портретов (§12.397), и плашка
    // «назначен» рядом с ним говорила бы второй раз то же самое.
    if (m.site >= 0 && m.phase !== "back" && m.phase !== "work") {
      if (!going.has(m.site)) going.set(m.site, []);
      going
        .get(m.site)
        .push(...tripTags(m).map((t) => ({ ...t, phase: m.phase })));
    }
  });

  // Куда ходят правила автовылазки (§12.294): участок заказа правила, по
  // отряду. Правило живёт на столе и переживает вылазку (§12.175), поэтому
  // метка стоит и пока отряд в поле. Зачистка места заранее не знает — цель
  // ей выбирают при отправке (§12.199), — и на карте не метится.
  const ruled = new Map();
  nodes.forEach((o, k) => {
    const site =
      (o.auto ?? -1) >= 0 ? siteIndexOf(meta.missions[o.auto]?.site) : -1;
    if (site == null || site < 0) return;
    if (!ruled.has(site)) ruled.set(site, []);
    ruled.get(site).push({ n: k + 1, def: o.auto });
  });

  // Сколько заказов на участке — числом **в центре кружка** (§12.245): колонка
  // показывает заказы только выбранного участка, и без счёта на карте игрок
  // на старте не знал, куда вообще смотреть — все кружки одинаково пусты.
  // Центр делит со ступенью очага, и они не спорят: у горящего участка свои
  // заказы скрыты (§12.242), там число — ступень, у чистого — счёт. Считаются
  // те же заказы, что встанут в колонку по клику (`hiddenRaid` + `raidAtSite`);
  // «9+» — потолок. Непрочитанный заказ красит число акцентом — прежней
  // отдельной точки нет. Заказы без места (за своим) на карте не считаются
  // вовсе: они стоят в колонке при любом участке.
  const fresh = newlyOpen("raid");
  const defs = (meta?.missions ?? []).map((_, k) => k);
  raidUi.marks.forEach((g, i) => {
    const st = sites[i] ?? {};
    const lit = st.blight != null;
    // Туман (§12.320): участок, о котором база ещё ничего не знает, стоит
    // силуэтом — место и рёбра есть, имени, знака и дороги нет. Разведку
    // помнит ядро (`SiteSnap::met`, монотонно), вид её не выводит.
    const fog = st.met === false;
    if (g.classList.contains("fog") !== fog) {
      g.classList.toggle("fog", fog);
      g.ownerSVGElement
        ?.querySelector(`.map-road[data-site="${i}"]`)
        ?.style.setProperty("display", fog ? "none" : "");
    }
    // В «Окрестностях» участок выбирается так же (§12.349): по нему
    // фильтруется колонка заказов свободных котов.
    g.classList.toggle("on", i === pick && !atHome() && mapSpot < 0);
    g.classList.toggle("hot", lit);
    g.classList.toggle("mine", going.has(i));
    // Участок занят отрядом — номером отряда на плашке у кружка (§12.292),
    // с самой заявки, а не с ухода: занят он уже тогда, и второй отряд туда не
    // пойдёт (двух вылазок по одному заказу не бывает). Плашка той же формы,
    // что значок отряда на пути, — круг в центре остаётся счётом заказов.
    const claim = g.querySelector(".map-claim");
    const tags = going.get(i) ?? [];
    claim.style.display = tags.length ? "" : "none";
    // Ряд растёт влево от угла кружка: последняя плашка стоит там, где стояла
    // единственная, и не наезжает на соседний участок справа.
    const chtml = tagsSvg(tags);
    if (claim._html !== chtml) {
      claim._html = chtml;
      claim.innerHTML = chtml;
      claim.setAttribute(
        "transform",
        `translate(${SITE_R * 0.95 - ((tags.length - 1) * 20) / 2},${-SITE_R * 0.95})`,
      );
    }
    liveTitle(
      claim,
      tags.length
        ? `${tags.map((t) => t.who).join(" · ")} — назначены сюда`
        : "",
    );
    // Правило автовылазки — полой плашкой в другом углу (§12.294): «назначен»
    // — разовое решение и залито, правило — повторяющееся и контуром. На паузе
    // (§12.77) плашка тусклая: правило помнится, но отряд по нему не уходит.
    const rule = g.querySelector(".map-rule");
    const rs = ruled.get(i) ?? [];
    const rtext = rs.length ? `↻${rs.map((r) => r.n).join(",")}` : "";
    rule.style.display = rtext ? "" : "none";
    const rt = rule.querySelector("text");
    if (rt.textContent !== rtext) {
      rt.textContent = rtext;
      const w = 10 + 7 * rtext.length;
      const box = rule.querySelector("rect");
      box.setAttribute("width", String(w));
      box.setAttribute("x", String(-w / 2));
    }
    liveTitle(
      rule,
      rs
        .map(
          (r) =>
            `${nodes[r.n - 1].name} ходит сюда сам: «${meta.missions[r.def]?.label || ""}»`,
        )
        .join(" · "),
    );
    const here = defs.filter((k) => shownRaid(k) && raidAtSite(k, i));
    g.classList.toggle(
      "fresh",
      here.some((k) => fresh.has(k)),
    );
    const n = here.length > 9 ? "9+" : here.length ? String(here.length) : "";
    // Участок без дела гаснет (§12.319): ни заказа, ни очага, ни отряда, ни
    // правила — значит и кликать туда сейчас незачем, а одинаково яркие кружки
    // прятали те три, куда смотреть. Гаснет, а не пропадает: место есть, и
    // заказ на нём ещё откроется — тот же довод, что у тусклой двери (§12.151).
    g.classList.toggle(
      "idle",
      !lit && !here.length && !going.has(i) && !rs.length,
    );
    // Ступень числом прямо в кружке: «насколько поздно» — это и есть цена
    // промедления, и читать её игрок должен не наводя мышь (§12.53). У
    // чистого участка на том же месте — счёт заказов.
    const stage = g.querySelector(".map-stage");
    const shown = lit ? String(st.stage) : n;
    if (stage.textContent !== shown) {
      stage.textContent = shown;
      stage.parentNode.style.display = shown ? "" : "none";
    }
    // Чем гуще заливка, тем ближе предел. Доля, а не три цвета: ступеней у
    // породы бывает сколько угодно, и словарь цветов под них не заведёшь.
    g.querySelector(".map-ring").style.opacity = lit
      ? String(0.25 + 0.6 * (st.stage / Math.max(1, st.top)))
      : "";
    // Пятно растёт со ступенью (§12.305), но до половины расстояния между
    // соседями не дотягивает: задевшее соседа, оно говорило бы, что очаг уже
    // там. Контур меняется только на смене ступени, а не каждым кадром.
    const zone = lit ? String(st.stage) : "";
    if (g.blight.dataset.zone !== zone) {
      g.blight.dataset.zone = zone;
      g.blight.style.display = lit ? "" : "none";
      if (lit) {
        const share = st.stage / Math.max(1, st.top);
        g.blight.setAttribute("d", blightBlob(i, SITE_R * (1.3 + 1.1 * share)));
      }
    }
  });

  syncArea();
  syncSpreads();
  syncRaidTrips();
  raidUi.home?.classList.toggle("on", atHome());
  // Окрестности: подпись про базу (§12.349). Сколько заметных выходов
  // осталось, говорит ядро (`NearbySnap::left`); ореол базы бледнеет вместе
  // с ним — картинка того, что окрестности пустеют.
  // Подпись про окрестности — по заказу с убывающей добычей («Пошарить»,
  // §12.349): разовые вылазки рядом с базой (§12.367) не пустеют, и первая из
  // них назвала бы окрестности обшаренными ещё до первого выхода.
  const nearAll = lastSnap?.nearby ?? [];
  const near = nearAll.find(
    (n) => (meta.missions?.[n.def]?.yields ?? []).length > 0,
  );
  // Туман над базой (§12.422): до выполненного `outskirts.raided` значок
  // базы — «?». Кликается по-прежнему: за ним и стоит сам осмотр.
  if (raidUi.home) {
    const fog = lastSnap?.home_met === false;
    raidUi.home.classList.toggle("fog", fog);
    if (!fog && homeRevealDue) {
      homeRevealDue = false;
      raidUi.home.classList.remove("reveal");
      void raidUi.home.getBoundingClientRect();
      raidUi.home.classList.add("reveal");
    }
  }
  if (raidUi.home && near) {
    const full = (meta.missions?.[near.def]?.yields ?? []).length;
    raidUi.home.style.setProperty(
      "--near",
      String(full ? 0.25 + 0.75 * (near.left / full) : 0.25),
    );
  }
  // Подпись про базу — пока в «Окрестностях» не выбран участок: выбранный
  // на карте участок подписывается как у отряда (§12.349).
  if (atHome()) {
    setHtml(
      raidUi.note,
      '<div class="map-h">База</div>' +
        `<div>${
          lastSnap?.home_met === false
            ? "вход снаружи ещё не осмотрен"
            : !near
              ? "окрестности ещё не осмотрены"
              : near.left > 0
                ? `окрестности: ещё ${plural(near.left, "заметный выход", "заметных выхода", "заметных выходов")}`
                : "окрестности обшарены: дальше мелочь, изредка деталь"
        }</div>`,
    );
    return;
  }

  // Выбран красный гекс без участка (§12.495): подпись про него. Выжгли или
  // зачистили корень, пока смотрели, — выбор снимается сам.
  if (mapSpot >= 0) {
    const c = cellOf(mapSpot);
    if (!c) {
      mapSpot = -1;
    } else {
      const lines = [
        `<div class="map-h">${c.root ? "Корень очага" : "Гекс очага"}</div>`,
        `<div class="bad">${esc(cellWords(c))}</div>`,
        `<div class="warn">${
          c.root
            ? "выжечь корень — уйдёт весь очаг"
            : c.cut
              ? "от корня отрезан: не растёт, уйдёт вместе с корнем"
              : "выжечь — дыра в очаге; корень затянет её, если не выжечь его"
        }</div>`,
      ];
      setHtml(raidUi.note, lines.join(""));
      return;
    }
  }

  // Подпись под графом — вся из ядра: что растёт, докуда доросло и что будет
  // дальше (§12.198).
  const i = pick;
  const st = sites[i] ?? {};
  const lines = [`<div class="map-h">${esc(siteLabel(i))}</div>`];
  if (st.blight != null) {
    lines.push(`<div class="bad">${esc(blightWords(i))}</div>`);
    // Корень или край (§12.495): выжженный корень уносит весь очаг.
    lines.push(
      `<div class="warn">${
        st.root
          ? "здесь корень очага: выжечь — уйдёт весь очаг"
          : "край очага: выжечь — дыра, корень её затянет"
      }</div>`,
    );
    const next = stepWords(i);
    if (next) lines.push(`<div class="warn">${esc(next)}</div>`);
    // Закрытые очагом заказы здесь не перечисляются (§12.243): с колонкой
    // по участку их место занимает карточка зачистки, а имя заказа часто
    // совпадает с именем участка и читалось дублем заголовка.
  } else {
    // Заказы чистого участка здесь не перечисляются: с §12.243 они и есть
    // колонка справа, и список рядом отвечал бы на тот же вопрос второй раз.
    lines.push('<div class="good">чисто</div>');
    // Выжженная земля (§12.323): срок считает ядро (`SiteSnap::ward`).
    if (st.ward > 0) {
      lines.push(
        `<div class="good">выжжено: очаг сюда не перекинется ещё ${st.ward}</div>`,
      );
    }
  }
  // Строкой на стадию (§12.366): все, кто идёт сюда, поимённо.
  const trip = going.get(i) ?? [];
  for (const phase of [...new Set(trip.map((t) => t.phase))]) {
    const word = SITE_PHASE[phase] ?? SITE_PHASE.travel;
    const who = trip.filter((t) => t.phase === phase).map((t) => t.who);
    lines.push(`<div class="warn">${word} ${esc(who.join(", "))}</div>`);
  }
  setHtml(raidUi.note, lines.join(""));
}

// --- штаб вылазок (§12.71) -------------------------------------------------
//
// Одно окно на все вылазки: слева состав отряда, справа заказы. Раньше это были
// два разных места экрана — состав правился в панели рации, а исход показывался
// в тулбаре шириной 190px, — и связи между ними игрок не видел вовсе: добыча
// уезжала за правый край, а причина, по которой заказ закрыт, жила в нативной
// подсказке на `disabled`-кнопке, то есть не показывалась никогда (браузер не
// шлёт по ним события мыши).
//
// Прогноз здесь **весь из ядра** (`node.spans`, `dangers`, `force`, `shares`,
// `fails`): щелчок по коту уходит командой `enlist`/`dismiss`, ядро пересчитывает
// узел, и следующий же снапшот приносит новые числа. Второго экземпляра формулы
// в JS нет и быть не может (инвариант 14) — именно поэтому «добавил кота, и вот
// что изменилось» получается само.
// Срок словом. Тик остаётся единственными часами мира (§12.28, §12.46), но
// «60 тиков» игрок ни с чем не соотносит: рядом переводим в те же сутки, что
// показывают часы в шапке. Календарь — подача, а не механика, и живёт он здесь,
// на стороне вида.
// «2 кота» против «5 котов»: делитель в формуле срока стоит рядом с числом, и
// без склонения запись читается как машинный вывод (§12.71).
function pawsWord(n) {
  return plural(n, "кот", "кота", "котов");
}

function spanText(span) {
  const len = meta?.day ?? 0;
  if (len <= 0) return `${span} тиков`;
  const days = span / len;
  const hours = days * 24;
  // Меньше часа — минутами, до пяти (§12.388): прежний пол «не меньше часа»
  // писал «≈1 ч» про четверть часа, и короткий выход читался вчетверо длиннее.
  const when =
    days >= 1
      ? `${days.toFixed(1)} дн`
      : hours >= 1
        ? `${Math.round(hours)} ч`
        : `${Math.max(5, Math.round((hours * 60) / 5) * 5)} мин`;
  return `${span} тиков (≈${when})`;
}

// Доля от полной шкалы кота. Максимум спрашиваем у самого кота, а не пишем
// числом рядом с рулсетом: второй экземпляр баланса в JS однажды разойдётся с
// YAML, и игрок увидит «−40 %» там, где отнимут половину.
function scaleText(value, field) {
  const max = Math.max(
    0,
    ...(lastSnap?.entities ?? []).map((e) => e[field] ?? 0),
  );
  return max > 0 ? `${Math.round((value / max) * 100)} %` : `${value}`;
}

// --- лента новостей (§12.120) -----------------------------------------------
//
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
const NEWS_SEEN_KEY = "sp-news-seen";
let newsSeen = new Set(readNewsSeen());

function readNewsSeen() {
  try {
    return JSON.parse(localStorage.getItem(NEWS_SEEN_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function newsKey(n) {
  return `${n.kind}:${n.def}:${n.at}`;
}

function markNewsSeen(keys) {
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
function liveNews(list) {
  const last = new Map();
  for (const n of list) last.set(`${n.kind}:${n.def}`, n);
  return list.filter((n) => last.get(`${n.kind}:${n.def}`) === n);
}

function newsPending(kind, defs = null) {
  return liveNews(lastSnap?.news ?? []).filter(
    (n) =>
      n.kind === kind &&
      (defs === null || defs.includes(n.def)) &&
      !newsSeen.has(newsKey(n)),
  );
}

// Что именно открылось и не прочитано — по этому списку строка реестра встаёт
// в группу «Только что открылись».
function newlyOpen(kind) {
  return new Set(
    newsPending(kind)
      .filter((n) => n.opened)
      .map((n) => n.def),
  );
}

// Открыл список — значит прочитал: гасим и метку, и тикеры этого вида. По
// наведению мыши не гасим: провёл курсором мимо — это не «посмотрел».
function readNews(kind, defs = null) {
  markNewsSeen(newsPending(kind, defs).map(newsKey));
}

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
  const label = name(meta?.research, n.def);
  return n.opened
    ? ["лаборатория готова к теме", label]
    : ["тема закрылась", label];
}

// Куда ведёт клик. Заказ — в штаб: заказы стоят только там (§12.75), а какой
// узел игрок имел в виду, окно решает само (§12.66) и даёт переключить вкладкой.
// Новость гасится **там, где её видно целиком**, а не в момент клика по тикеру:
// у реестров это закрытие окна (пока оно открыто, группа «Только что открылись»
// и есть весь ответ), у заказов — штаб. Гасить здесь значило бы стереть метку
// тем же движением, которым игрок пошёл смотреть.
function openNewsTarget(kind, def) {
  // Новость об открывшемся заказе ведёт **в штаб** (§12.120): заказы стоят
  // только там (§12.75). Узел вид не называет — его выберет само окно (первый
  // свободный, иначе первый по порядку `nodes`, §12.66), а вкладку игрок
  // переключит внутри. Гаражей нет вовсе — окно скажет это словом, как тусклая
  // дверь тулбара (§12.151).
  if (kind === "raid") {
    // Колонка штаба режется участком (§12.243): новость ведёт на участок
    // заказа, иначе карточка, за которой пришли, спрятана.
    const at = siteOfRaid(def);
    if (at >= 0) {
      mapPick = at;
      mapSpot = -1;
    }
    openRaidWindow();
  } else if (kind === "recruit") openHireWindow();
  // И рецепт, и новый ресурс ведут в «Склад»: там строка предмета, там же его
  // «(?)» и кнопка заказа (§12.131, §12.136).
  else if (kind === "recipe" || kind === "item") openStockWindow();
  // Постройка живёт не в окне, а в палитре (§12.126), поэтому новость ведёт на
  // базу, в раздел тулбара, и сразу кладёт инструмент в руки (§12.313): игрок
  // видит, где её можно поставить. Взятая новость гаснет, как клик по кнопке
  // (§12.224). Уже взятую не трогаем: `selectBuild` положил бы её из рук.
  else if (kind === "tile") {
    if (topWindow()) closeAllWindows();
    openOnly("Постройка");
    const st = structOfTile(def);
    if (st >= 0) {
      const sb = structButtons.find((t) => t.def === st)?.btn;
      if (sb && !sb.hidden && !sb.classList.contains("off")) {
        readNews("tile", structTiles(st));
        if (buildStruct !== st) selectStructure(st, sb);
      }
      return;
    }
    const btn = tileButtons.find((t) => t.def === def)?.btn;
    if (btn && !btn.hidden && !btn.classList.contains("off")) {
      readNews("tile", [def]);
      if (buildTile !== def) selectBuild(def, btn);
    }
  }
  // Правило ведёт туда, где им пользуются (§12.202): порог сбыта и порог
  // запаса — полоски в строке предмета в окне «Склад», автовылазка — тумблер
  // «↻» в карточке заказа. Указателя в шапке склада (§12.136) у него нет и
  // быть не может: полоска порога стоит **в каждой** строке, то есть новость
  // здесь не строка, а колонка, и вести к одной из сорока не к чему.
  else if (kind === "rule") {
    const door = RULE_DOOR[autoKind(def)];
    // Тумблер живёт в тулбаре, а не за дверью (§12.401): раскрываем раздел,
    // и новость гаснет тем же кликом — окна, на закрытии которого она гасла
    // бы, у неё нет.
    if (door === "rules") {
      readNews("rule", [def]);
      closeOtherWindows();
      openOnly("Приказы");
    } else if (door === "raid") openRaidWindow();
    else if (door === "dossier") openDossier();
    else openStockWindow();
  } else openSciWindow();
}

// Ключ статьи справочника для новости (§12.204). Виды ленты и виды статей —
// один и тот же список записей, но адресуются по-разному: лента числом (`def`),
// справочник строкой (`id`), — и переводит между ними палитра, а не второй
// словарь. Нет палитры (или записи в ней) — нет и значка «i».
function newsWikiKey(n) {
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

// ⚠️ Стопка **строится узлами и только на изменение** (§12.118): она живёт под
// курсором, и пересозданный кадром узел съел бы клик по «×» (§12.84).
const newsRows = new Map();

function renderNews(snap) {
  const span = meta?.news ?? 0;
  const want = liveNews(snap.news ?? []).filter((n) => {
    if (newsSeen.has(newsKey(n))) return false;
    // Заказы тикером не объявляются (§12.350): их много и они открываются и
    // закрываются вслед за картой — стопка превращалась в спам. О новом
    // заказе говорят точка на двери «Вылазки», число на участке карты и
    // группа «Только что открылись» в штабе.
    if (n.kind === "raid") return false;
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
    let row = newsRows.get(key);
    if (!row) {
      if (!soundQuiet) play("news");
      row = document.createElement("div");
      row.className = "newsrow";
      row.dataset.kind = "topic";
      row.dataset.def = "-1";
      row.dataset.key = key;
      row.innerHTML =
        '<span class="news-kind">в лаборатории появились</span>' +
        '<span class="news-label">новые темы</span>' +
        '<button class="tool news-x" data-tip="Прочитал">×</button>';
      newsRows.set(key, row);
    }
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
      if (!soundQuiet) play("news");
      row = document.createElement("div");
      row.className = "newsrow";
      row.dataset.kind = n.kind;
      row.dataset.def = n.def;
      row.dataset.key = key;
      const [kind, label] = newsText(n);
      // Значок «i» стоит **до** «×» и ведёт в справочник, а сама строка
      // по-прежнему ведёт к действию (§12.204): новость это предложение
      // сделать, а не почитать, — подменять одно другим значило бы отменить
      // §12.75, где решение живёт там, где видна его цена.
      row.innerHTML =
        wikiMark(newsWikiKey(n)) +
        `<span class="news-kind${n.opened ? "" : " gone"}">${kind}</span>` +
        `<span class="news-label">${label}</span>` +
        '<button class="tool news-x" data-tip="Прочитал">×</button>';
      newsRows.set(key, row);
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

// Строка-причина к теме, открытой котом с навыком (`mastered`, §12.259):
// «Мурка достигает 3 лвл науки и может учить». Живёт по ключу своей темы,
// гаснет вместе с ней. Требования нет — `null`.
function masteryCauseRow(n) {
  const need = meta?.research?.[n.def]?.mastered;
  if (!(need instanceof Map) || need.size === 0) return null;
  const key = `${newsKey(n)}:who`;
  let row = newsRows.get(key);
  if (row) return row;
  const [skillId, lvl] = [...need.entries()][0];
  const skill = (meta?.skills ?? []).findIndex((s) => s.id === skillId);
  const who = (lastSnap?.entities ?? []).find(
    (e) => (e.skills?.[skill]?.level ?? 0) >= lvl,
  );
  const sk = skillLabel(skillId).toLowerCase().replace(/а$/, "и");
  row = document.createElement("div");
  row.className = "newsrow";
  row.dataset.kind = n.kind;
  row.dataset.def = n.def;
  row.dataset.key = key;
  row.dataset.keys = newsKey(n);
  row.innerHTML =
    `<span class="news-label"><b>${esc(who?.id ?? "Учёный")}</b> ` +
    `<span class="news-kind">достигает ${lvl} лвл ${esc(sk)} и может учить</span></span>` +
    '<button class="tool news-x" data-tip="Прочитал">×</button>';
  newsRows.set(key, row);
  return row;
}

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

// Сидит ли кот за партой как ученик — учится или ждёт учителя (§12.258).
// Одно выражение на все места, где спрашивают «кто за этой партой»: занята
// парта одинаково, есть учитель или нет.
function atStudy(e) {
  return e.job === "study" || e.job === "wait_teacher";
}

// --- каркас модального окна (§12.118) ---------------------------------------
//
// Рамка одна на все реестры: коробка, шапка с заголовком и «Закрыть», тело со
// своей прокруткой. Обобщена **только рамка** — содержимое у окон разное, и
// сводить его к общему знаменателю значило бы заводить конструктор окон вместо
// трёх честных списков.
//
// ⚠️ Окно с прокруткой **не перерисовывается** (§12.118): рамка и строки живут
// от открытия до закрытия, а меняются на месте.
function mkWindow(el, title, onClose, narrow) {
  play("open");
  el.innerHTML = "";
  const box = document.createElement("div");
  box.className = "win-box" + (narrow ? " narrow" : "");
  const top = document.createElement("div");
  top.className = "win-top";
  top.innerHTML = `<div class="win-title">${esc(title)}</div>`;
  const close = mkTool("Закрыть", () => {
    play("close");
    onClose();
  });
  close.className = "tool win-close";
  top.appendChild(close);
  box.appendChild(top);
  const list = document.createElement("div");
  list.className = "win-list";
  box.appendChild(list);
  el.appendChild(box);
  // Клик по затемнению — тот же выход, что и Escape: окно модальное, и промах
  // мимо него это почти всегда «хватит». Вешаем на само окно один раз за
  // открытие — узел затемнения и есть `el`.
  el.onmousedown = (e) => {
    if (e.target === el) onClose();
  };
  return { box, top, close, list };
}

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
function orderNewFirst(list, buttons, kind, heads) {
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

function syncSciWindow() {
  if (!sciWinOpen || !sciHeads) return;
  // Лаборатория — свойство базы, а не темы, поэтому `lab` у всех тем один;
  // строка стоит, пока её нет и есть что изучать, — не глядя на ворота тем.
  const allTopics = lastSnap?.topics ?? [];
  const noLab =
    allTopics.some((t) => !t.known) && !allTopics.some((t) => t.lab);
  // Вторая причина той же строкой (§12.263): тема ждёт образца, а привезёт его
  // вылазка. Какая — считает ядро (`TopicSnap::bring`); строка кликабельна и
  // ведёт в штаб на участок заказа — дословно клик по новости о заказе.
  const bring = noLab
    ? undefined
    : allTopics.find((t) => t.bring != null)?.bring;
  sciWarnEl.hidden = !noLab && bring == null;
  sciWarnEl.dataset.raid = bring ?? "";
  if (noLab || bring != null) {
    // Ссылка — только имя вылазки: кликается дело, а не вся причина.
    const why = noLab
      ? esc("Темы изучают в лаборатории — лаборатории на базе нет")
      : "Понимать вещество база начнёт с образцов — их приносит вылазка " +
        `<span class="warn-link">«${esc((meta.missions ?? [])[bring]?.label ?? "?")}»</span>`;
    if (sciWarnEl.innerHTML !== why) sciWarnEl.innerHTML = why;
  }
  orderNewFirst(sciList, topicButtons, "topic", sciHeads);
  // **Пустой список обязан назвать, чего ждать** (§12.151). До сих пор он знал
  // одну причину — «всё изучено», — потому что второй не бывало: дверь с пустым
  // списком просто пряталась. Теперь она пускает, и на старте партии сюда
  // попадают ровно в тот момент, когда изучено **ничего**, — сказать «все темы
  // изучены» там значило бы соврать в самом первом окне, которое игрок открыл.
  const topics = lastSnap?.topics ?? [];
  const done = topics.length > 0 && topics.every((t) => t.known);
  setEmptyLine(
    sciHeads,
    topicButtons,
    done
      ? "Все темы изучены"
      : "Пока не за что взяться: темы открываются находками — сходите на вылазку",
  );
}

// Раскладка витрины **без** деления на «только что открылись» — окно
// «Покупка» (§12.150): группа там одна, витринная, и группировать по новизне
// нечего. «Наука» этой функции не зовёт: у неё обе группы разом, и делает их
// `orderNewFirst` одним проходом (§12.201).
//
// Заголовок прячется вместе с пустой группой, как и два других (§12.73):
// подпись над ничем — шум ровно там, где всё в порядке.
function orderLockedLast(list, buttons, heads) {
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

function syncHireWindow() {
  if (!hireWinOpen || !hireHeads) return;
  // Строка стоит, пока склада нет и есть кого нанимать, — **не глядя на
  // известность и репутацию**. Окно открывается только после первого отклика
  // (§12.275), так что первым её читает тот, кого уже ждёт кандидат: склад тут
  // и есть следующий шаг, а для следующих кандидатов — предупреждение заранее.
  const noStore =
    stores === 0 && (lastSnap?.recruits ?? []).some((r) => !r.hired);
  hireWarnEl.hidden = !noStore;
  if (noStore) {
    const why =
      "Найм оплачивается со склада — склада на базе нет. " +
      "Детали на полу годятся только на стройку";
    if (hireWarnEl.textContent !== why) hireWarnEl.textContent = why;
  }
  // Группы по тому, чем чинится отказ (§12.473), а не группа «Только что
  // открылись» (§12.241): «Можно нанять» — сперва кликом сейчас, под ними те,
  // кому хватит после уборки на склад; «Не хватает платы» — добыть или купить;
  // по заголовку на фракцию, которая не доверяет; и в конце строкой без имён —
  // сколько ещё откликнется с ростом известности (§12.474). Новизну несёт кольцо на самой строке: ещё одна группа поверх
  // этих делила бы кандидатов по другому признаку.
  const fresh = newlyOpen("recruit");
  recruitButtons.forEach((b, i) => b.classList.toggle("fresh", fresh.has(i)));
  const shown = recruitButtons.filter((b) => !b.hidden);
  const rank = (b) => b.dataset.rank ?? "fame";
  const can = [
    ...shown.filter((b) => rank(b) === "0"),
    ...shown.filter((b) => rank(b) === "1"),
  ];
  const lack = shown.filter((b) => rank(b) === "lack");
  // Ещё не откликнувшиеся — одной строкой без имён (§12.474): сколько и при
  // какой известности следующий. Имя и параметры — спойлер того, что ещё не
  // случилось, а число — повод идти на вылазку.
  const waiting = recruitButtons.filter((b) => b.dataset.waits === "1");
  const next = Math.min(...waiting.map((b) => Number(b.dataset.requires ?? 0)));
  const ahead = waiting.length
    ? `Ещё ${plural(waiting.length, "кандидат откликнется", "кандидата откликнутся", "кандидатов откликнутся")} ` +
      `с ростом известности — следующий при ★ ${next}, у вас ★ ${fame}`
    : "";
  if (hireHeads.fame.textContent !== ahead) hireHeads.fame.textContent = ahead;
  hireHeads.fame.hidden = !ahead;
  hireHeads.can.hidden = !can.length;
  hireHeads.lack.hidden = !lack.length;
  // «Не доверяют» — заголовком на фракцию (§12.473, по образцу `trustLines`
  // в штабе, §12.246): причина у всех её кандидатов одна, и пишется она один
  // раз. Строки при этом остаются — кандидат уникален, и его параметры и есть
  // то, ради чего игрок пойдёт качать репутацию.
  const trust = [];
  hireHeads.trust.forEach((h, f) => {
    const rows = shown.filter((b) => b.dataset.rank === `trust:${f}`);
    h.hidden = !rows.length;
    if (rows.length) {
      const fac = (meta.factions ?? [])[f];
      const text = `${fac?.label || fac?.id || "?"} — не доверяют · у вас ${standing[f] ?? 0}`;
      if (h.textContent !== text) h.textContent = text;
    }
    trust.push(h, ...rows);
  });
  // Подстраховка: фракции, которую вид не нашёл, нет — но строка не теряется.
  const stray = shown.filter((b) => b.dataset.rank === "trust:-1");
  // Все дети до единого, скрытые в конце: `orderChildren` сверяет длины (§12.201).
  orderChildren(hireList, [
    hireHeads.can,
    ...can,
    hireHeads.lack,
    ...lack,
    ...trust,
    ...stray,
    hireHeads.fame,
    ...recruitButtons.filter((b) => b.hidden),
  ]);
  // Строки «Все кандидаты уже на базе» нет (§12.474): нанят последний — дверь
  // прячется, а открытое окно закрывается само (`left` в `syncDoors`).
}

function setEmptyLine(heads, buttons, text) {
  const empty = buttons.every((b) => b.hidden);
  if (empty && heads.empty.textContent !== text) heads.empty.textContent = text;
  heads.empty.hidden = !empty;
}

// Метка на двери: «внутри есть непрочитанное». Без числа — см. `sciDoor`.
//
// Заказы вылазок ведут в штаб — дверь «Вылазки» и есть вход в него.
// Дверь реестра, которому нечего сказать, прячется целиком (§12.94, §12.119):
// пустое окно обещает выбор, которого нет. Это то же правило, по которому до
// §12.119 прятался раздел тулбара (`syncSectionRows`), — переехало вместе со
// списками.
//
// Считаем **по снимку, а не по кнопкам**: кнопок не существует, пока окно
// закрыто, а дверь обязана знать ответ всегда. Условия те же, по которым
// прячется сама строка: изученная тема и нанятый кот — уже не решение (§12.94),
// а запертая технологией тема ещё и не выбор. Закрытый известностью кандидат
// строку сохраняет — про него написано, чего ждать, — значит и дверь тоже.
// Закрыта ли ещё сама постройка, в которой работает механика за дверью
// (§12.211, §12.213). Ворота берём **у тайла** (`tiles_open`, §12.210), а не
// переписываем его условие: их считает ядро одним выражением, и второй
// экземпляр разошёлся бы с палитрой на первой же правке контента.
//
// Одно выражение на обе двери намеренно: правило у них общее, а не два похожих
// частных случая, — «Наука» стоит за лабораторией, «Покупка» за торговым
// постом, и обе прячутся ровно до той минуты, пока игра о своей постройке
// молчит.
function doorTileClosed(snap, has) {
  const def = (meta.palette ?? []).findIndex(has);
  return def >= 0 && (snap.tiles_open ?? [])[def] === false;
}

// Стояла ли такая постройка на карте хоть раз — журнал застройки ядра
// (`tiles_built`, §12.220), монотонный: снос двери и статьи не прячет.
function tileEverBuilt(snap, has) {
  const def = (meta?.palette ?? []).findIndex(has);
  return def >= 0 && !!(snap.tiles_built ?? [])[def];
}

// Стоял ли хоть раз какой-нибудь стол брифинга (§12.485): столов в палитре
// несколько (пыльный после ремонта, палитровый, большой), а `tileEverBuilt`
// берёт первый.
function mustersEverBuilt(snap) {
  const built = snap?.tiles_built ?? [];
  return (meta?.palette ?? []).some((d, i) => d?.muster && built[i]);
}

function syncDoors(snap) {
  const topics = snap.topics ?? [];
  const recruits = snap.recruits ?? [];
  // ⚠️ **Дверь не прячется никогда — она гаснет и пускает** (§12.151, отменяет
  // §12.94 и часть §12.143). Прежде «взяться не за что» убирало кнопку совсем, и
  // на старте партии игрок не видел ни «Науки», ни «Покупки»: игра молчала о
  // том, что они у неё вообще есть. Скрытая дверь отвечает «этого нет», хотя
  // правда — «этого пока нет», и разница между ними и есть весь смысл цели.
  //
  // Дверь тусклая отвечает на «почему нельзя», открывшееся окно — на «чего
  // ждать»: пустой список называет словом, что именно должно случиться. Это тот
  // же выбор, который §12.137 уже сделал у витрины тем, а §12.150 — у витрины
  // рынка; здесь он просто становится общим.
  //
  // Гаснут классом, а не `disabled`: по такому элементу браузер не шлёт событий
  // мыши, и подсказка не показывается никогда (§12.53, §12.124).
  //
  // Кнопки **вовсе нет** ровно в одном случае — механики нет в рулсете
  // (`meta.research`/`meta.recruits`/прайсы пусты, см. `buildToolbar`). Это не
  // «пока нельзя», а «в этой игре такого не бывает», и ждать тут нечего.
  if (sciDoor) {
    // Изучено всё — прячем, по тому же доводу, что и «Найм» (§12.156):
    // технологии не забываются (§12.18), новых тем рулсет не порождает, значит
    // слова «пока» за этой дверью больше нет и тусклая кнопка повторяла бы
    // ответ, который никогда не изменится. Условие сознательно самое строгое —
    // **ни одной неизученной темы вообще**: и ждущая находки (§12.143), и
    // витринная (§12.137) оставляют дверь на месте, потому что за ними ещё
    // есть чего ждать.
    // ⚠️ **И прячем, пока закрыта сама лаборатория** (§12.213, расширяет
    // §12.211 на вторую дверь). §12.151 оставляет тусклую дверь ради второго
    // ответа — «открывшееся окно говорит, чего ждать», — но на старте окно
    // «Науки» пусто по-настоящему: единственная тема ждёт находки и скрыта
    // (§12.143), витрины (§12.137) тоже нет. Второго ответа за дверью не
    // существует, а первый («сходите на вылазку») дублирует единственное
    // доступное дело партии. Образец приезжает — открывается и лаборатория в
    // палитре, и эта дверь, и обе объявлены новостью.
    sciDoor.hidden =
      (topics.length > 0 && topics.every((t) => t.known)) ||
      // Открытая, но не построенная лаборатория дверь **не прячет** — гасит:
      // за дверью тема, ради которой лабораторию и строят (§12.222), а
      // тусклая кнопка с «нет лаборатории» — постоянная подсказка, которой
      // гаснущий тикер новости не заменяет.
      doorTileClosed(snap, (p) => p.lab);
    if (sciDoor.hidden && sciWinOpen) closeSciWindow();
    // Индексы, а не сами темы: уровень допуска лежит в палитре (`meta.research`),
    // и связывает их только номер — тот же, что у кнопок в окне.
    // Тема, ждущая находки, за дверью не числится вовсе (§12.143): её не
    // показывает и окно, — значит дверь, оставшаяся ради неё, вела бы в пустой
    // список. Пока образец не привезли, «Науки» на экране нет.
    const open = topics
      .map((t, i) => i)
      .filter(
        (i) =>
          !topics[i].known &&
          topics[i].unlocked &&
          topics[i].mastered &&
          ((topics[i].specimen ?? []).length === 0 || topics[i].sighted),
      );
    // Темы-витрины (§12.137) двери не открывают, но и прятать её не дают: за
    // ней есть что посмотреть — артефакт, до которого база ещё не доросла.
    const teasing = topics.some(
      (t) =>
        (!t.known &&
          !t.unlocked &&
          (t.specimen ?? []).length > 0 &&
          t.sighted) ||
        (!t.known && t.unlocked && !t.mastered),
    );
    const staffed = open.some((i) => topics[i].staffed);
    // Свободных лабораторий нет — тоже гашение с причиной, а не пропажа
    // (§12.124, §12.132): чинится это окончанием идущей темы или второй
    // комнатой, то есть решением, которое игрок может принять сейчас.
    const room = open.some((i) => topics[i].lab_free);
    // ⚠️ Причин у отказа две, и чинятся они разным (§12.124, §12.132), поэтому
    // дверь обязана различать их так же, как строка темы в самом окне: нет
    // лаборатории вовсе — это стройка, все заняты — это ожидание. Одно слово на
    // оба случая звало строить вторую комнату базу, где нет и первой.
    const anyLab = open.some((i) => topics[i].lab);
    // ⚠️ **Витрина отменяет гашение** (§12.137). `.off` не просто красит серым —
    // обработчик двери отсекает по нему клик, — и погашенная дверь спрятала бы
    // от игрока ровно то, ради чего §12.137 и заведена. Поэтому `.off` значит
    // «за дверью нет ни решения, ни зрелища»; когда решения нет, а зрелище
    // есть, дверь открывается, а причина отказа по каждой теме написана внутри,
    // в её строке. §12.124 от этого цела: без витрины всё ровно как было.
    // Идущая тема — то же зрелище, что витрина: взять новую нельзя, а смотреть,
    // докуда дошла начатая, можно и нужно (правая колонка окна). Гашение
    // говорило бы «за дверью нечего делать» про окно, где идёт работа.
    const running = (snap.research ?? []).length > 0;
    const blocked = !open.length || !staffed || !room;
    sciDoor.classList.toggle("off", !teasing && !running && blocked);
    // Уровень называем **наименьший из открытых тем**: это ближайшая цель, а
    // весь список игрок и так прочтёт в окне, когда откроет его.
    const need = Math.min(
      ...open.map((i) => (meta.research ?? [])[i]?.level ?? 1),
    );
    const why = !open.length
      ? teasing
        ? "Взяться пока не за что, но на складе лежит непонятное — загляните"
        : // Ни одной открытой темы и смотреть не на что: на старте партии это
          // норма, и назвать надо **следующий шаг**, а не факт пустоты
          // (§12.151). Тема первой ступени ждёт образец, а образец приносят
          // из-за периметра (§12.143).
          "Науки пока нет: темы открываются находками — сходите на вылазку"
      : // Лаборатория спрашивается **раньше** учёного (§12.230) — тем же порядком, что
        // у кнопки темы в окне: без неё звать за парту значит отправлять
        // кота учиться ради комнаты, которой нет, а следующий шаг после
        // первой вылазки — именно стройка (новость о лаборатории приходит
        // тем же тиком, что образец).
        !anyLab
        ? "Работать негде: постройте «Лабораторию» — темы изучают в ней"
        : !staffed
          ? `Некому взяться: нужен кот с «Наукой» ${need} уровня — ` +
            "учат за партой — кликните по ней выбранным котом"
          : !room
            ? "Все лаборатории заняты — дождитесь темы или постройте вторую"
            : "За какую тему взяться и чего для этого не хватает";
    liveTitle(
      sciDoor,
      running && blocked && open.length
        ? `Идут исследования — загляните, докуда дошли. Новую не начать: ${why}`
        : why,
    );
  }
  if (hireDoor) {
    // ⚠️ **Единственное исключение из §12.151, и держится оно на слове «пока»**
    // (§12.156). Дверь гаснет там, где правда — «этого **пока** нет»: наука
    // ждёт находку, покупка ждёт постройку, и тусклая кнопка отвечает на
    // «чего ждать». У найма ждать нечего: кандидаты уникальны (§4.2, §12.24),
    // приходят по разу, и «все наняты» — состояние необратимое. Тусклая дверь
    // с надписью «новых не появится» занимает место в тулбаре под ответ,
    // который больше никогда не изменится, а метки новостей на ней не бывает
    // (`recruit` не откроется). Поэтому здесь дверь **прячется**.
    //
    // Граница с §12.151 ровная и проверяемая: прячем, когда список закрыт
    // навсегда, гасим — когда он откроется сам собой или решением игрока.
    // Новая дверь по умолчанию гаснет; прятаться ей можно, только если она
    // умеет замолчать насовсем.
    //
    // ⚠️ **И до первого отклика двери нет тоже** (§12.275): пока ни один
    // кандидат не открывался, за ней лестница до известности 110 и ни одного
    // решения, а приманку «известность что-то открывает» на старте уже даёт
    // штаб. Дверь приезжает с новостью «вышел на связь» — тем же тиком, в
    // который ядро отмечает `RecruitsMet`. Ворота — отклик, а не плата: плата
    // колеблется, и дверь мигала бы, а `met` не снимается никогда (§12.272),
    // так что раз появившись, дверь пропадёт только с последним наймом.
    const left = recruits.some((r) => !r.hired);
    const heard = recruits.some((r) => r.met);
    hireDoor.hidden = !left || !heard;
    // Окно могло стоять открытым в тот самый тик, когда наняли последнего:
    // дверь пропала, а список под ней остался — закрываем его сами, иначе он
    // висит без входа и выхода наружу (`closeHireWindow` зовёт `readNews`).
    if (!left && hireWinOpen) closeHireWindow();
    // Мерцающая рамка — кого-то можно нанять **прямо сейчас**: открыт, доверяют
    // и плата целиком лежит на складе (`affordable` — учтённое, §12.69). Лом на
    // полу не в счёт: «хватит после уборки» — ещё не «можно». Условие то же, что
    // у ступени «Можно нанять» в окне (`syncRecruitButtons`).
    const hireNow = recruits.some(
      (r) => !r.hired && r.unlocked && r.welcome && r.affordable,
    );
    hireDoor.classList.toggle("ready", !hireDoor.hidden && hireNow);
    liveTitle(
      hireDoor,
      hireNow
        ? "Кого-то можно нанять прямо сейчас — плата на складе"
        : "Кто откликнется на известность базы и чего он стоит",
    );
  }
  // Дверь «Покупка» гаснет без торгового поста, но **пускает** (§12.150):
  // тусклая она отвечает на «почему нельзя торговать», открытая — на «зачем мне
  // торговый пост». Прячется дверь только тогда, когда снаружи не торгует никто,
  // — та же граница, что у «Науки» (§12.124): нет механики вовсе прячем, нет
  // ячейки называем словом. Занятые ячейки дверь **не** гасят: сделка сама
  // скоро уедет, а посмотреть, почём что, можно и с занятым постом.
  //
  // ⚠️ **Но пока сама постройка закрыта, двери нет вовсе** (§12.211). Это
  // третий случай рядом с «механики нет в рулсете» и «список закрыт навсегда»
  // (§12.151, §12.156), и довод у него свой: причина отказа зовёт построить
  // «Торговый пост», а с §12.210 его до первой находки нет и в палитре. Дверь
  // требовала вещь, о существовании которой игра сама молчит, — ровно то, из-за
  // чего §12.143 прячет тему, ждущую находки. Слово «пока» тут никуда не
  // делось, просто произносить его рано: постройка открывается новостью
  // (`NewsKind::Tile`), и дверь приезжает вместе с ней.
  //
  // Ворота берём **у самого тайла** — общим `doorTileClosed`, тем же, что и у
  // «Науки» (§12.213).
  if (buyDoor) {
    const unbuildable = doorTileClosed(snap, (p) => p.trade);
    buyDoor.hidden = unbuildable;
    // Окно могло стоять открытым — закрываем сами, как «Найм» у §12.156:
    // список без входа и выхода наружу висел бы поверх карты.
    if (unbuildable && buyWinOpen) closeBuyWindow();
    const noPost = !posts;
    buyDoor.classList.toggle("off", noPost);
    // Окно при этом не закрываем: дверь погашена, но открыта (см. `buildToolbar`).
    liveTitle(
      buyDoor,
      noPost
        ? "Торговать пока негде: постройте «Торговый пост» — " +
            "через него и покупают, и продают"
        : "Что продают снаружи, почём и до чего база ещё не доросла",
    );
  }
  // Дверь «Вылазки» живёт по общему правилу дверей (§12.151): есть хотя бы
  // один гараж — горит наравне с прочими, ни одного — гаснет, но **пускает**.
  // Тусклая она отвечает на «почему нельзя», а открытое окно — на «чего ждать»:
  // причина — та же строка `gateHint`, что и внутри окна, второй её экземпляр
  // разошёлся бы с первым.
  // Раздел «Правила» (§12.387): оба тумблера — про склад («Убирать сам») и
  // про лежанку («Беречь себя»), и пока ни того, ни другого на базе не
  // стояло, переключать там нечего. Журнал застройки монотонен: снесённый
  // склад раздел обратно не прячет.
  if (rulesBox) {
    const built = snap.tiles_built ?? [];
    const hide = !(meta?.palette ?? []).some(
      (p, i) => built[i] && (p.capacity > 0 || p.rest > 0),
    );
    if (rulesBox.hidden !== hide) rulesBox.hidden = hide;
  }
  // Шестой случай пропажи двери (§12.380): база не видела ещё ни одного
  // предмета — окно «Ресурсы» пусто целиком (строки прячет тот же `seen`,
  // §12.131), и тусклая дверь звала бы смотреть на ничто. Ворота — `seen`, а не
  // наличие: шкала монотонна (§12.131), и потраченный до нуля запас дверь не
  // прячет — иначе она мигала бы на каждой трате.
  if (stockDoor) {
    stockDoor.hidden = !(snap.stock ?? []).some((s) => s?.seen);
    if (stockDoor.hidden && stockWinOpen) closeStockWindow();
  }
  if (raidDoor) {
    // Пятый случай пропажи двери (§12.367): до шлюза ещё не докопались — за
    // дверью нет ни одной вылазки, на которую можно уйти, а причина словом
    // («нет выхода») звала бы туда, куда игрок и так копает.
    const exitNow =
      !!lastSnap?.exit_open || (lastSnap?.missions ?? []).length > 0;
    const homeNow = lastSnap?.home_met !== false;
    if (homeMetSeen === null) homeMetSeen = homeNow;
    else if (homeNow && !homeMetSeen) {
      homeMetSeen = true;
      homeRevealDue = true;
    }
    if (exitSeen === null) exitSeen = exitNow;
    else if (exitNow && !exitSeen) {
      exitSeen = true;
      // Снаружи ещё никто не был, а сюжетный выход ждёт свободного кота
      // (§12.490): штаб откроет его доклад, а сейчас смотреть на карту —
      // там кот идёт к шлюзу.
      const scene =
        lastSnap?.home_met === false &&
        (meta?.missions ?? []).some((d) => d.auto);
      if (!scene) whenWikiFree(() => openRaidWindow());
    }
    raidDoor.hidden = !exitSeen;
    const nogate = gateHint();
    // «Пошарить рядом» ходит без стола (§12.349): есть шлюз — дверь живая и
    // без отряда, а причина про отряд остаётся в подсказке.
    // Свободные коты ходят без стола на любой заказ (§12.349): есть шлюз —
    // дверь живая и без отряда, а причина про отряд остаётся в подсказке.
    const nearby = (meta?.missions ?? []).length > 0 && exits > 0;
    raidDoor.classList.toggle("off", !!nogate && !nearby);
    liveTitle(
      raidDoor,
      nogate && nearby
        ? `Свободные коты уходят без отряда · ${nogate}`
        : (nogate ?? "Кто в каком отряде, чем занят и куда его отправить"),
    );
  }
}

function syncNewsMarks() {
  // Дверь «Склад» носит метку от рецепта, от нового ресурса и от правила: все
  // три отвечают в одном и том же окне (§12.136, §12.202). Правила режем по
  // двери, а не берём вид целиком: автовылазка живёт в штабе, и её метка на
  // «Складе» гасла бы, не будучи показанной.
  stockDoor?.classList.toggle(
    "fresh",
    newsPending("recipe").length +
      newsPending("item").length +
      newsPending("rule", ruleDefsAt("stock")).length >
      0,
  );
  sciDoor?.classList.toggle("fresh", newsPending("topic").length > 0);
  filesDoor?.classList.toggle(
    "fresh",
    newsPending("rule", ruleDefsAt("dossier")).length > 0,
  );
  hireDoor?.classList.toggle("fresh", newsPending("recruit").length > 0);
  // Точку зажигает только **открытие** заказа: «заказ закрылся» звать в штаб
  // незачем — карточки там уже нет, и метка горела бы над пустотой (так
  // висела точка после одноразового «Сбора образцов»).
  raidDoor?.classList.toggle(
    "fresh",
    newsPending("raid").filter((n) => n.opened).length +
      newsPending("rule", ruleDefsAt("raid")).length >
      0,
  );
  // У палитры окна нет, метку носит заголовок раздела — и гаснет она на
  // **закрытии** раздела, как у окон (§12.120): пока раздел раскрыт,
  // подсвеченная кнопка и есть весь ответ на «что нового».
  // С §12.451 — на двери «Постройки» в рейке; у «Приказов» — от кольца на
  // «Расчистить» (§12.449) и от нового правила, которое живёт в них.
  buildDoor?.classList.toggle("fresh", newsPending("tile").length > 0);
  ordersDoor?.classList.toggle(
    "fresh",
    !!rubbleBtn?.classList.contains("fresh") ||
      newsPending("rule", ruleDefsAt("rules")).length > 0,
  );
  const fresh = newlyOpen("tile");
  for (const { btn, def } of tileButtons) {
    btn.classList.toggle("fresh", fresh.has(def));
  }
  for (const { btn, def } of structButtons) {
    btn.classList.toggle(
      "fresh",
      structTiles(def).some((t) => fresh.has(t)),
    );
  }
}

// Чья внутренность этот тайл (§12.358): штамп без своей технологии, в чьей
// форме он стоит, — то же правило, каким «Открывает:» темы называет объект
// вместо его клеток (§12.287). Не внутренний тайл или ничей — `-1`.
function structOfTile(def) {
  const pal = meta?.palette ?? [];
  if (!pal[def]?.internal) return -1;
  return (meta?.structures ?? []).findIndex(
    (d) => !d.tech && (d.shapes?.[0] ?? []).some(([, , ti]) => ti === def),
  );
}

// Внутренние тайлы штампа, о которых лента может объявить (§12.358).
function structTiles(st) {
  const pal = meta?.palette ?? [];
  const d = (meta?.structures ?? [])[st];
  if (!d || d.tech) return [];
  return [
    ...new Set(
      (d.shapes?.[0] ?? [])
        .map(([, , ti]) => ti)
        .filter((ti) => pal[ti]?.internal),
    ),
  ];
}

function mkRegistryHeads(list, locked) {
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

// --- окно «Наука» (§12.118) -------------------------------------------------
//
// Тема — разметка работы, как чертёж: кота не выбираем (§12.26). Цена теми же
// фишками, что у тайлов и найма: образцы — обычный предмет.
//
// Разделом тулбара это быть перестало: двадцать пять тем в колонке шириной
// 190px нечитаемы физически, а у темы есть что показать — цена образцами,
// допуск по «Науке», нужна ли лаборатория. Прецедент тот же, что у §12.105:
// раздел «Производство» ушёл целиком, и клетка станка не онемела.
let sciWinOpen = false;
let sciList = null;
let sciHeads = null;
let sciWarnEl = null;

function openSciWindow() {
  if (sciWinOpen) return;
  closeOtherWindows("sci");
  sciWinOpen = true;
  buildSciWindow();
  syncTopicButtons(lastSnap?.topics);
  syncSciWindow();
  sciWinEl.hidden = false;
  // Гасим метку **при закрытии**, а не сейчас: пока окно открыто, группа
  // «Только что открылись» и есть весь ответ на «что нового», и стереть её в
  // тот же миг, когда игрок на неё посмотрел, значило бы не показать ничего.
}

function closeSciWindow() {
  if (!sciWinOpen) return;
  readNews("topic");
  sciWinOpen = false;
  sciHeads = null;
  sciWarnEl = null;
  topicButtons.length = 0;
  sciWinEl.hidden = true;
  sciWinEl.innerHTML = "";
}

// Что тема открывает — **строкой в самой теме** (§12.126). Пока закрытые тайлы
// стояли в палитре погашенными, на вопрос «ради чего это учить» отвечала она:
// игрок видел стеллаж и подпись «Откроет тема „…“». Спрятав их, ответ надо
// вернуть — и место у него ровно одно: строка темы, там же, где принимается
// решение взяться. Иначе выбор темы становится покупкой кота в мешке.
//
// Считается **перекличкой палитр**, а не вторым списком в рулсете: ворота уже
// записаны у самих вещей (`tech` у тайла, `requires` у рецепта, предмета и
// темы, `auto_gates` у правил), и отдельное поле «что я открываю» разошлось бы
// с ними на первой же правке контента. Инварианта 14 это не касается: здесь не
// исход, а имена — ядро о них ничего не решает.
// Что тема **даёт на руки** (§12.133) — отдельной строкой, а не группой внутри
// «Открывает:»: у вскрытия это и есть главный ответ на «ради чего», а
// открывать оно может и вовсе ничего. Слепив их, получаем «Открывает: даёт
// Ткань ×2» — фразу, которую никто не писал.
function givesOf(topic) {
  return pairsIn(topic.gives)
    .map(([gid, n]) => {
      const idx = (meta.items ?? []).findIndex((it) => it.id === gid);
      return `${itemKnownName(idx)} ×${n}`;
    })
    .join(", ");
}

// Строка «Открывает:» обещает то, что будет доступно **сразу после** этой темы,
// а не когда-нибудь потом: у рецепта, предмета и темы `requires` бывает
// несколько, и «Открывает: темы Автопроизводство» под «Автоматизацией», которой
// не хватает ещё и «Мастерской», — это обещание, которого изучение не выполнит.
// Поэтому запись показывается, только когда все её **остальные** требования уже
// изучены; изучили «Мастерскую» — «Автопроизводство» в строке появилось.
// Отсюда же и то, что строка пересчитывается кадром (`syncTopicButtons`), а не
// печётся раз при сборке окна: список известных технологий растёт по ходу партии.
function opensAfter(reqs, id, known) {
  return (reqs ?? []).every((r) => r === id || known.includes(r));
}

function opensOf(topic, known = []) {
  const id = topic.id;
  // ⚠️ `auto_gates` везёт **ярлык** темы, а не её `id` (так его читает
  // `autoGateHint`), — сверяем с обоими: у тем без `label` они совпадают.
  const gateNames = [id, topic.label].filter(Boolean);
  const names = (xs, pick) =>
    (xs ?? []).filter(pick).map((x) => x.label || x.id);
  const groups = [
    // Объект со своей технологией (большая лаборатория, большая парта,
    // §12.287) в палитре клеткой не стоит, и без второго списка его тема
    // не обещала бы ничего.
    [
      "постройки",
      [
        ...names(meta.palette, (t) => t.tech === id),
        ...names(meta.structures, (d) => d.tech === id),
      ],
    ],
    // Заказ за технологией (§12.260): «Полевая методика» обещает вылазку
    // «Калибровка анализатора». Ворота у заказа одни — `tech`, — так что обещание
    // исполняется ровно по названной причине.
    ["вылазки", names(meta.missions, (m) => m.tech === id)],
    // Разбор — тот же рецепт (§12.114), и называется он входом, а не выходом.
    [
      "рецепты",
      names(
        meta.recipes,
        (r) =>
          (r.requires ?? []).includes(id) && opensAfter(r.requires, id, known),
      ),
    ],
    // С §12.131 `requires` у предмета значит не «носить», а «понимать»: такой
    // предмет до темы не идёт ни в одну цену и стоит на складе как «Ткань(?)».
    [
      "понимать",
      names(
        meta.items,
        (it) =>
          (it.requires ?? []).includes(id) &&
          opensAfter(it.requires, id, known),
      ),
    ],
    // Тема-вскрытие в этот список не идёт (§12.143): её ворот двое, и второе —
    // `sighted`, то есть появление образца на складе. Пообещать «открывает тему
    // „Свойства ткани“» значит назвать причиной изучение, тогда как строка эта
    // зажжётся сама, когда в мир приедет «Ткань(?)», — и наоборот, не зажжётся,
    // сколько ни учись. Обещание, которое игра не исполняет по названной
    // причине, хуже молчания (§12.53).
    [
      "темы",
      names(
        meta.research,
        (r) =>
          (r.requires ?? []).includes(id) &&
          // ⚠️ `specimen` тут приезжает **`Map`**, а не массивом: это `meta`,
          // а не снимок (в `TopicSnap` он список индексов). `.length` у `Map`
          // — `undefined`, то есть фильтр пропускал **все** темы-вскрытия
          // разом, и «Мастерская» палила «Вскрыть аптечку» ещё до того, как
          // база увидела первую аптечку. Идиома чтения наборов одна на проект
          // — `pairsIn` (§12.192).
          !pairsIn(r.specimen).length &&
          opensAfter(r.requires, id, known),
      ),
    ],
    [
      "правила",
      (meta.auto_gates ?? [])
        .filter((g) => gateNames.includes(g.tech))
        .map((g) => AUTO_LABEL[g.kind] ?? g.kind),
    ],
  ];

  return groups
    .filter(([, xs]) => xs.length)
    .map(([kind, xs]) => `${kind} ${xs.join(", ")}`)
    .join(" · ");
}

function buildSciWindow() {
  const { box, list } = mkWindow(
    sciWinEl,
    "Наука",
    () => closeSciWindow(),
    true,
  );
  sciList = list;
  sciHeads = mkRegistryHeads(list, true);
  // Пара к «Сейчас изучаются» справа — «Остальное» здесь назвало бы группу
  // по отношению к соседней, которой может и не быть.
  sciHeads.rest.textContent = "Доступны к изучению";
  // Две колонки: слева то, за что можно взяться, справа — что уже идёт.
  // Правая стоит всегда, пустая — со словом, иначе окно меняло бы ширину на
  // первой же теме.
  box.classList.add("sci");
  const cols = document.createElement("div");
  cols.className = "sci-cols";
  const col = document.createElement("div");
  col.className = "win-list sci-run";
  const head = document.createElement("div");
  head.className = "cat-sub crew-head";
  head.textContent = "Сейчас изучаются";
  const empty = document.createElement("div");
  empty.className = "cat-sub";
  empty.textContent = "Ничего не изучается — выберите тему слева";
  col.append(head, empty);
  // Красная строка над колонками — дословно «Найм»: без лаборатории тему не
  // изучить, и сказать это одной строкой заранее, а не отказом у каждой темы.
  sciWarnEl = document.createElement("div");
  sciWarnEl.className = "win-warn buy-warn";
  sciWarnEl.hidden = true;
  // Узел живёт всё окно и текст пишет только на изменении — `click` здесь
  // законен (граблей §12.84 нет).
  sciWarnEl.addEventListener("click", (e) => {
    const def = sciWarnEl.dataset.raid;
    if (def === "" || !e.target.closest(".warn-link")) return;
    const at = siteOfRaid(Number(def));
    if (at >= 0) {
      mapPick = at;
      mapSpot = -1;
    }
    openRaidWindow();
  });
  box.appendChild(sciWarnEl);
  box.appendChild(cols);
  cols.append(list, col);
  sciHeads.run = { col, head, empty };
  topicButtons.length = 0;
  (meta.research ?? []).forEach((r, i) => {
    const gives = givesOf(r);
    const b = mkTool(
      '<span class="topic-main">' +
        // Значок «i» живёт **внутри** кнопки темы: список окна — столбик
        // кнопок, и вынести его наружу значило бы перестроить вёрстку ради
        // сноски. Стоит он **первым в строке имени** (§12.218) — там же, где у
        // клетки, новости, кандидата, заказа и предмета. Отсюда и отсечка в
        // обработчике ниже (§12.204): клик по «i» всплывает до самой кнопки, и
        // без неё справочник запускал бы исследование.
        wikiMark(`topic:${r.id}`) +
        `<span class="sw sw-lab"></span><span>${esc(r.label || r.id)}</span>` +
        // Цена и образец идут одними и теми же фишками, и это не небрежность:
        // с точки зрения игрока оба отвечают на «что это стоит». Разницу —
        // «платят со склада» против «везут ногами» — называет отказ словом,
        // где она и решает (§12.133).
        // Обёртка ради §12.137: у закрытой темы цену гасят, а имя оставляют —
        // имя про артефакт, который у игрока уже в руках, и спойлером не
        // является.
        `<span class="topic-cost">${costChips(r.cost)}` +
        `${costChips(r.specimen)}</span></span>` +
        // Тема, за которой ничего не стоит, строки не получает: пустое
        // «Открывает:» читалось бы как «ничего не даёт» (§12.53).
        (gives ? `<span class="topic-opens">Даёт: ${esc(gives)}</span>` : "") +
        // Пустой узел — не «ничего не даёт»: список пересчитывается кадром, и
        // строка зажигается, как только остальные требования изучены.
        '<span class="topic-opens topic-opens-live" hidden></span>' +
        // Строка для темы, до которой база ещё не доросла (§12.137). Стоит
        // всегда, показывается только у закрытых: подробностей у них нет —
        // ни цены, ни «даёт», ни «открывает», — но **причина словом есть**,
        // иначе это молчащая кнопка (§12.53). Класс блокера назван, конкретная
        // тема-предок — нет: в этом и смысл.
        // Текст пишет кадр: у витрины две причины (§12.137, §12.259).
        '<span class="topic-locked" hidden></span>' +
        // Идущая тема — тем же, чем её показывает панель тем справа: доля,
        // кто за ней и «Отменить». Панель накрыта самим модалом (§12.101), и
        // без этого блока окно отвечало на идущую тему одним «уже изучается».
        // Узел стоит всегда и зажигается кадром — пересборка кнопки убила бы
        // клик (§12.84). «Отменить» — `span`, а не `button`: кнопка в кнопке
        // невалидна, и отсекает её обработчик ниже, как «i».
        '<span class="topic-run" hidden>' +
        '<span class="cat-row"><span>Изучено</span><b class="topic-pct"></b></span>' +
        '<span class="bar"><i class="topic-bar"></i></span>' +
        '<span class="topic-state"></span>' +
        '<span class="tool research-cancel topic-cancel">Отменить</span>' +
        "</span>",
      (e) => {
        if (e?.target?.closest(".wiki-mark")) return;
        if (e?.target?.closest(".topic-cancel")) {
          sendAction({ type: "cancelResearch", topic: i });
          return;
        }
        if (b.classList.contains("off")) return;
        sendAction({ type: "research", topic: i });
      },
    );
    b.classList.add("toggle", "topic");
    b.dataset.level = r.level ?? 0;
    // Узлы подробностей держим на кнопке: у закрытой темы они гасятся кадром,
    // а пересобирать её разметку нельзя — клик умрёт между `mousedown` и
    // `mouseup` (§12.84).
    b._details = [
      ...b.querySelectorAll(".topic-cost, .topic-opens:not(.topic-opens-live)"),
    ];
    b._locked = b.querySelector(".topic-locked");
    b._opens = b.querySelector(".topic-opens-live");
    b._run = {
      box: b.querySelector(".topic-run"),
      pct: b.querySelector(".topic-pct"),
      bar: b.querySelector(".topic-bar"),
      state: b.querySelector(".topic-state"),
    };
    liveTitle(
      b.querySelector(".topic-cancel"),
      "Отменить тему: образцы, которыми за неё заплатили, не вернутся",
    );
    topicButtons.push(b);
    list.appendChild(b);
  });
}

// --- окно «Найм» (§12.118) --------------------------------------------------
//
// Кандидаты уникальны (§4.2): каждый приходит один раз, известность открывает,
// а платит склад — цена теми же фишками, что и у тайлов (§12.24).
let hireWinOpen = false;
let hireList = null;
let hireHeads = null;
let hireWarnEl = null;

function openHireWindow() {
  if (hireWinOpen) return;
  closeOtherWindows("hire");
  hireWinOpen = true;
  buildHireWindow();
  syncRecruitButtons(lastSnap?.recruits);
  syncHireWindow();
  hireWinEl.hidden = false;
}

function closeHireWindow() {
  if (!hireWinOpen) return;
  readNews("recruit");
  hireWinOpen = false;
  hireHeads = null;
  hireWarnEl = null;
  recruitButtons.length = 0;
  hireWinEl.hidden = true;
  hireWinEl.innerHTML = "";
}

function buildHireWindow() {
  const { box, list } = mkWindow(
    hireWinEl,
    "Найм",
    () => closeHireWindow(),
    true,
  );
  hireList = list;
  // Красная строка над списком (§12.100, как у «Покупки»): без склада платить
  // за найм нечем, сколько бы деталей ни валялось на полу (§12.69, §12.215).
  // Одна на окно, а не по строке на кандидата (§12.181): причина у всех общая,
  // и у каждого кота она читалась бы как «мало деталей» — то есть звала бы на
  // вылазку, а не строить склад. Кандидаты при этом стоят: окно отвечает ещё и
  // на «ради кого строить» (§12.151).
  hireWarnEl = document.createElement("div");
  hireWarnEl.className = "win-warn buy-warn";
  hireWarnEl.hidden = true;
  box.insertBefore(hireWarnEl, list);
  const head = (text, cls) => {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    el.hidden = true;
    list.appendChild(el);
    return el;
  };
  hireHeads = {
    can: head("Можно нанять", "cat-sub crew-head"),
    lack: head("Не хватает платы", "cat-sub crew-head"),
    fame: head("", "cat-sub hire-ahead"),
    trust: (meta.factions ?? []).map(() => head("", "cat-sub crew-head")),
  };
  recruitButtons.length = 0;
  (meta.recruits ?? []).forEach((r, i) => {
    const b = mkTool(
      wikiMark(`recruit:${r.id}`) +
        `<span class="sw sw-hire"></span><span>${esc(r.label || r.id)}</span>` +
        `<span class="hire-short" hidden></span>` +
        costChips(r.cost),
      // Погашенная классом кнопка события мыши шлёт — тем и ценна (§12.53), —
      // поэтому отказ проверяем сами: причина уже написана в подсказке, а
      // команда, которую ядро всё равно отклонит, только замусорила бы трейс.
      // Значок справочника отсекаем первым (§12.204): он внутри кнопки, и клик
      // по нему всплывает до найма.
      (e) => {
        if (e?.target?.closest(".wiki-mark")) return;
        if (b.classList.contains("off")) return;
        sendAction({ type: "hire", recruit: i });
      },
    );
    b.classList.add("toggle");
    b.dataset.requires = r.requires ?? 0;
    // Врождённое кандидата — это и есть то, ради чего на него смотрят (§12.42):
    // опыт база доберёт работой, а предел даётся раз и навсегда.
    b.dataset.hint = statsHint(r.stats);
    recruitButtons.push(b);
    list.appendChild(b);
  });
}

// --- окно «Покупка» (§12.150) -----------------------------------------------
//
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
let buyWinOpen = false;
// Чья закладка раскрыта. Живёт в виде, а не в ядре: это вопрос «на что я сейчас
// смотрю», а не решение о мире, — второй `Favorites` ради него заводить нечего.
let buyFaction = 0;
let buyList = null;
let buyHeads = null;
let buyWarnEl = null;
// Закладки и строки, пока окно открыто. Строка — это `mkTool`, лежащий заодно в
// общем `tradeButtons`: состояние, цену и причину отказа ей считает тот же
// `syncTradeButtons`, что и ленте тикеров (§12.100).
const buyTabs = [];
const buyRows = [];

function openBuyWindow() {
  if (buyWinOpen) return;
  closeOtherWindows("buy");
  buyWinOpen = true;
  buildBuyWindow();
  syncBuyWindow();
  buyWinEl.hidden = false;
}

function closeBuyWindow() {
  if (!buyWinOpen) return;
  buyWinOpen = false;
  buyHeads = null;
  buyWarnEl = null;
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
  const { box, list } = mkWindow(
    buyWinEl,
    "Покупка",
    () => closeBuyWindow(),
    true,
  );
  buyList = list;
  buyTabs.length = 0;
  buyRows.length = 0;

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

// --- окно «Что держать в ящике» (§12.195) -----------------------------------
//
// Единственное окно, чья дверь стоит **в панели клетки**, а не в тулбаре:
// решение адресно клетке, и §12.119 велит держать такие у самого адресата.
// §12.101 при этом цел — модал открывает не клик по карте, а отдельная кнопка
// в уже открытой карточке, то есть второй осознанный жест; а §12.80 к двери не
// применим вовсе: открыть окно ничего не стоит и отменяется закрытием.
//
// ⚠️ **Окно уносит контекст с собой** — адрес ящика в заголовке и что в нём
// лежит строкой под ним. Без этого модал накрыл бы ровно ту карточку, за
// ответом от которой игрок в него и пошёл: та же беда, из-за которой §12.110
// перенесла сводку сделок внутрь окна «Склад».
//
// Строка на предмет, а не сетка глифов: имена сканируются, а два десятка
// незнакомых контуров — нет. В карточке клетки при этом остаются только имена
// выбранного (их всегда единицы), поэтому её длина от размера рулсета не
// зависит вовсе.
let binWinOpen = false;
// Чей ящик открыт. Клетка, а не индекс строки: ящик могут снести, пока окно
// открыто, — тогда окно закрывается само.
let binWinAt = null;
let binHeadEl = null;
let binHintEl = null;
// Строка на **каждый** предмет палитры, невиданные спрятаны (§12.131). Узел на
// всю палитру, а не на видимые: `Seen` растёт прямо во время партии, и список,
// собранный по видимым, пришлось бы пересобирать — то есть терять прокрутку и
// съедать клик (§12.118).
const binRows = [];

function openBinWindow(x, y) {
  closeOtherWindows("bin");
  binWinOpen = true;
  binWinAt = { x, y };
  buildBinWindow();
  syncBinWindow();
  binWinEl.hidden = false;
}

function closeBinWindow() {
  if (!binWinOpen) return;
  binWinOpen = false;
  binWinAt = null;
  binHeadEl = null;
  binHintEl = null;
  binRows.length = 0;
  binWinEl.hidden = true;
  binWinEl.innerHTML = "";
  // По удалённому узлу `mouseleave` не приходит — подсказка осталась бы висеть
  // над пустотой (§12.125).
  hideLiveTip();
}

function buildBinWindow() {
  const { box, list } = mkWindow(
    binWinEl,
    `Ящик ${binWinAt.x}, ${binWinAt.y}`,
    () => closeBinWindow(),
    true,
  );
  binRows.length = 0;

  // Что в ящике сейчас — под заголовком, до списка: это тот самый ответ,
  // который модал накрыл собой в панели клетки.
  binHeadEl = document.createElement("div");
  binHeadEl.className = "cat-sub bin-head";
  box.insertBefore(binHeadEl, list);

  (meta.items ?? []).forEach((_, item) => {
    const row = mkTool(
      `${itemGlyph(item)}<span class="bin-name"></span>`,
      // Ворота считает ядро (§12.195): клик уходит всегда, а отклонит его фасад,
      // если клетка перестала быть ящиком. Второй экземпляр этой проверки в JS
      // однажды покажет живую строку там, где ядро откажет (инвариант 14).
      () =>
        sendAction({
          type: "setBin",
          x: binWinAt.x,
          y: binWinAt.y,
          item,
          on: !row.classList.contains("on"),
        }),
    );
    row.classList.add("toggle", "bin-row");
    binRows.push({ row, item });
    list.appendChild(row);
  });

  // «Ничего не выбрано» — словом, а не пустотой (§12.53, прецедент §12.112):
  // погашенный список читается как «не принимает ничего», то есть как поломка,
  // хотя правда ровно обратная.
  binHintEl = document.createElement("div");
  binHintEl.className = "cat-sub bin-hint";
  box.appendChild(binHintEl);
}

function syncBinWindow() {
  if (!binWinOpen || !binWinAt) return;
  const { x, y } = binWinAt;
  // Ящик снесли, пока окно открыто, — закрываемся. Ярус спрашиваем у палитры
  // тем же способом, что и панель клетки: второго знания о том, что такое
  // ящик, в виде быть не должно.
  if (!(tileDefAt(x, y)?.priority > 0)) {
    closeBinWindow();
    return;
  }
  const snap = lastSnap;
  const accepts = new Set(
    (snap?.bins ?? []).find((b) => b.x === x && b.y === y)?.accepts ?? [],
  );
  const piles = (snap?.stacks ?? []).filter((s) => s.x === x && s.y === y);
  const held = piles.reduce((sum, s) => sum + s.count, 0);
  const cap = tileDefAt(x, y)?.capacity ?? 0;
  const what = piles.length
    ? piles.map((s) => `${esc(itemLabel(s.item))} ${s.count}`).join(" · ")
    : "пусто";
  setHtml(binHeadEl, `Занято ${held} / ${cap} · ${what}`);

  for (const { row, item } of binRows) {
    // Невиданный предмет прячется целиком (§12.131): строка ящика стала бы
    // первым местом, где игра называет вещь, о существовании которой склад
    // молчит. Считает «видели» ядро (`stock[i].seen`), как и везде.
    row.hidden = !(snap?.stock ?? [])[item]?.seen;
    if (row.hidden) continue;
    row.classList.toggle("on", accepts.has(item));
    setHtml(row.querySelector(".bin-name"), esc(itemLabel(item)));
  }
  setHtml(
    binHintEl,
    accepts.size
      ? "остальное коты увезут отсюда, а некуда — вынесут рядом"
      : "ничего не назначено — ящик ничего не принимает",
  );
}

function syncBuyWindow() {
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

// --- окно «Склад» (§12.100) -------------------------------------------------
//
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
let stockWinOpen = false;
// Строка красных предупреждений в шапке окна: чего базе не хватает, чтобы
// показанное вообще работало (§12.100).
let warnEl = null;
// Указатель «Новое: …» в шапке окна «Склад» (§12.120).
let freshEl = null;
let busyEl = null;
// Строки предметов, пока окно открыто. Массив живёт от открытия до закрытия:
// узлы в нём переиспользуются, и на этом держится вся работа порогов.
const wareRows = [];

// ⚠️ **Список модальных окон — один на всех, кто их закрывает.** Их закрывают
// двое: соседняя дверь (`closeOtherWindows`) и Escape, — и пока списка было
// два, они разошлись: «Покупка» (§12.150) попала в первый и не попала во
// второй, то есть единственная из шести не закрывалась клавишей. Заметить это
// нечем — окно работает, просто «отменить» в нём не значит ничего.
//
// Ключ нужен только `closeOtherWindows`: «закрой всех, кроме того, кого я сейчас
// открываю». Escape ключа не знает и закрывает первое открытое — открытым
// бывает ровно одно, за этим и следит `closeOtherWindows`.
// --- окно «Личное дело» (§12.N) ---------------------------------------------
//
// Что мир помнит про **этого** кота и чему его можно выучить. Дверей две, и обе
// вне карты (§12.101): кнопка в панели кота — на выделенного, пункт тулбара —
// на кого придётся.
//
// Окно про конкретного кота — исключение из §12.119, где адресное живёт у
// самого адресата (парта, гараж, ящик). Работает оно потому, что **кота
// выбирают не с карты, а вкладкой внутри окна**: дословно то, что §12.166
// сделала с гаражами, убрав раздел «Вылазки» и отдав выбор узла вкладкам штаба.
//
// Идиома складская (§12.118): каркас строится один раз, дальше только
// синхронизируется. ⚠️ Строка домена тикает каждым тиком (растёт `xp`), а в ней
// стоит кнопка: собери строку одним `setHtml` — и `mousedown` придётся в один
// узел, а `mouseup` в другой, уже несуществующий (§12.84). Поэтому живая часть
// и кнопка — **разные узлы**, и у кнопки меняются только подпись, класс и
// подсказка.
let dossierOpen = false;
// Чьё дело открыто — `id` кота. Кот может уйти в поле или попасть в плен, пока
// окно открыто: это не повод его закрывать, дело от этого не исчезает.
let dossierAt = null;
// Ссылки на живые узлы и подпись, по которой видно, что каркас устарел.
let dossierUi = null;

function openDossier(id) {
  closeOtherWindows("dossier");
  dossierOpen = true;
  dossierAt = id ?? dossierAt ?? pickDossierCat();
  dossierUi = null;
  syncDossier();
  dossierEl.hidden = false;
}

function closeDossier() {
  if (!dossierOpen) return;
  if (slotPick?.host === "dos") slotPick = null;
  // Галочка учёбы стоит в каждой строке навыка (§12.314): правило видно
  // целиком, и гаснет его новость здесь, как у «Склада» и штаба.
  readNews("rule", ruleDefsAt("dossier"));
  dossierOpen = false;
  dossierUi = null;
  dossierEl.hidden = true;
  dossierEl.innerHTML = "";
  // По удалённому узлу `mouseleave` не приходит — подсказка осталась бы висеть
  // над пустотой (§12.125).
  hideLiveTip();
}

// На ком открыться, если игрок не назвал кота: на выделенном, иначе на первом
// по `id`. Пустого дела не бывает — котов в партии всегда хоть один.
function pickDossierCat() {
  const last = selectedUnits[selectedUnits.length - 1];
  if (last) return last;
  return dossierRoster()[0]?.id ?? null;
}

// Все коты партии по `id`: порядок обхода в снимке идёт от ECS, а вкладки не
// должны переставляться под курсором.
function dossierRoster() {
  return [...(lastSnap?.entities ?? [])].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
}

function buildDossier(roster) {
  const { box, list } = mkWindow(dossierEl, "Личное дело", () =>
    closeDossier(),
  );
  const ui = {
    at: dossierAt,
    roster: roster.map((e) => e.id).join(","),
    rows: [],
  };

  // Вкладки — колонкой слева от самого дела: котов в поздней партии два
  // десятка, и строкой поверх списка они переносились бы в три ряда, сдвигая
  // всё дело вниз на каждом найме. Своя прокрутка у колонки законна ровно
  // потому, что каркас строится один раз (§12.118).
  ui.body = document.createElement("div");
  ui.body.className = "dos-body";
  ui.tabs = document.createElement("div");
  ui.tabs.className = "dos-tabs";
  ui.tabEls = roster.map((e) => {
    const tab = mkTool("<span></span>", () => {
      // Осмотр, а не команда: выделение не трогаем (§12.57).
      dossierAt = e.id;
      dossierUi = null;
      syncDossier();
    });
    tab.className = "tool dos-tab";
    ui.tabs.appendChild(tab);
    return { tab, id: e.id };
  });
  ui.body.appendChild(ui.tabs);
  box.appendChild(ui.body);
  ui.body.appendChild(list);
  // Две колонки (§12.301): слева кот и навыки, справа снаряжение и история.
  // Вне экрана они идут одна под другой; на экране встают рядом, и полоски
  // навыков не тянутся на всю ширину.
  const left = document.createElement("div");
  left.className = "dos-col";
  const right = document.createElement("div");
  right.className = "dos-col";
  list.append(left, right);

  ui.head = document.createElement("div");
  ui.head.className = "dos-head";
  // Портрет — **отдельный узел со своим слушателем** (§12.84): шапка
  // пересобирается по снимку, и кнопка внутри неё пережила бы не всякий клик.
  // Ведёт он не в новое окно, а обратно на карту: дело отвечает «каков этот
  // кот», а выбранный кот — это уже приказы и панель. Ушедшего это тоже
  // касается: выбор его переживает вылазку, и панель показывает его в поле.
  ui.portrait = document.createElement("div");
  ui.portrait.className = "dos-portrait";
  ui.portrait.onmouseup = () => {
    closeDossier();
    selectUnit(dossierAt, false);
  };
  ui.head.appendChild(ui.portrait);
  ui.headText = document.createElement("div");
  const nameRow = document.createElement("div");
  nameRow.className = "cat-name";
  ui.name = document.createElement("span");
  nameRow.appendChild(ui.name);
  // Отряд — **свой узел со слушателем**, как портрет (§12.84): шапка тикает
  // по снимку. Дверь та же, что у строки «Отряд N» в панели отрядов (§12.169):
  // штаб этого гаража, где стоят состав, прогноз и причина отказа словом.
  ui.squad = document.createElement("span");
  ui.squad.className = "raid-link";
  ui.squad.onmouseup = () => {
    const { x, y } = ui.squad.dataset;
    if (x == null) return;
    closeDossier();
    openRaidWindow(Number(x), Number(y));
  };
  nameRow.appendChild(ui.squad);
  ui.headText.appendChild(nameRow);
  ui.job = document.createElement("div");
  ui.job.className = "cat-sub";
  ui.headText.appendChild(ui.job);
  ui.head.appendChild(ui.headText);
  left.appendChild(ui.head);

  ui.born = document.createElement("div");
  ui.born.className = "cat-sub";
  left.appendChild(ui.born);

  ui.life = document.createElement("div");
  ui.life.className = "cat-sub";
  left.appendChild(ui.life);

  // Навыки — все домены палитры, включая нулевые: в панели их прячут, потому
  // что там место одному, а здесь спрашивают «каков этот кот целиком».
  (meta.skills ?? []).forEach((def, i) => {
    const row = document.createElement("div");
    row.className = "dos-skill";
    const live = document.createElement("div");
    live.className = "dos-live";
    row.appendChild(live);
    const btn = mkTool("<span></span>", () => {
      if (btn.classList.contains("off")) return;
      const me = (lastSnap?.entities ?? []).find((e) => e.id === dossierAt);
      if (me?.study === i) sendAction({ type: "unteach", id: dossierAt });
      else
        sendAction({
          type: "teach",
          id: dossierAt,
          skill: (meta.skills ?? [])[i]?.id,
        });
    });
    btn.className = "tool dos-teach";
    // Галочка «учиться в простое» (§12.314) — тоже стабильный узел: меняются
    // только класс, глиф и подсказка. Правило, а не запись, поэтому ведёт
    // его снимок (`self_study`), а не клик.
    const selfBtn = mkTool(
      '<span class="dos-box"></span><span>в простое</span>',
      () => {
        const me = (lastSnap?.entities ?? []).find((e) => e.id === dossierAt);
        sendAction({
          type: "setSelfStudy",
          id: dossierAt,
          skill: (meta.skills ?? [])[i]?.id,
          on: !me?.skills?.[i]?.self_study,
        });
      },
    );
    selfBtn.className = "tool toggle dos-self";
    row.appendChild(selfBtn);
    row.appendChild(btn);
    left.appendChild(row);
    ui.rows.push({ row, live, btn, selfBtn, def, i });
  });

  // Состояние (§12.341): бодрость, сытость, здоровье — всегда, в отличие от
  // панели. Узел один, содержимое — `setHtml` на изменении.
  ui.needsHead = document.createElement("div");
  ui.needsHead.className = "cat-row";
  ui.needsHead.innerHTML = "<span>Состояние</span>";
  right.appendChild(ui.needsHead);
  ui.needs = document.createElement("div");
  ui.needs.className = "dos-needs";
  right.appendChild(ui.needs);

  ui.kit = document.createElement("div");
  ui.kit.className = "cat-sub";
  right.appendChild(ui.kit);

  // Снаряжение (§12.268): строка на каждую надеваемую вещь палитры, узлы
  // строятся раз — видимость и подписи правит `syncDossier` (§12.118).
  ui.gearHead = document.createElement("div");
  ui.gearHead.className = "cat-row";
  ui.gearHead.innerHTML = "<span>Снаряжение</span>";
  right.appendChild(ui.gearHead);
  // Слоты (§12.297) — карточкой на слот, как в штабе (§12.293): что надето и
  // что можно надеть вместо — одним кликом, а не списком всей палитры.
  // Карточка — постоянный узел, внутри `setHtml` только на изменении.
  ui.slots = document.createElement("div");
  ui.slots.className = "dos-slots";
  right.appendChild(ui.slots);
  // Специализация (§12.475) — первой карточкой: роль меняет поведение кота
  // сильнее вещи. Видна, когда коту есть из чего выбрать (`roleChoosable`).
  ui.roleCard = null;
  if ((meta.roles ?? []).length) {
    ui.roleCard = document.createElement("div");
    ui.roleCard.className = "dos-slot";
    ui.roleCard.dataset.key = "slot@role";
    ui.slots.appendChild(ui.roleCard);
  }
  ui.slotCards = slotsInPlay().map(({ id, label }) => {
    const card = document.createElement("div");
    card.className = "dos-slot";
    card.dataset.key = `slot@${id}`;
    ui.slots.appendChild(card);
    return { card, id, label };
  });
  // Список вещей слота — один постоянный узел на окно, как `raidUi.pop`.
  ui.pop = document.createElement("div");
  ui.pop.className = "slot-pop";
  ui.pop.hidden = true;
  box.appendChild(ui.pop);
  // Вещь без слота в рулсете (`slot` не задан) по-прежнему идёт строкой
  // «Носить»/«Снять»: слотов для неё нет, и карточкой её не показать.
  ui.gear = [];
  (meta.items ?? []).forEach((def, i) => {
    if (!wearable(def) || def.slot) return;
    const row = document.createElement("div");
    row.className = "dos-skill";
    const live = document.createElement("div");
    live.className = "dos-live";
    row.appendChild(live);
    const btn = mkTool("<span></span>", () => {
      if (btn.classList.contains("off")) return;
      const me = (lastSnap?.entities ?? []).find((e) => e.id === dossierAt);
      sendAction({
        type: "setOutfit",
        id: dossierAt,
        item: i,
        on: !(me?.outfit ?? []).includes(i),
      });
    });
    btn.className = "tool dos-teach";
    row.appendChild(btn);
    right.appendChild(row);
    ui.gear.push({ row, live, btn, def, i });
  });

  // Рюкзак (§12.499): ячейка на строку, узлы строятся раз, содержимое —
  // `setHtml` только на изменении (§12.118). Кнопки — делегированием.
  ui.packHead = document.createElement("div");
  ui.packHead.className = "cat-row";
  ui.packHead.innerHTML = "<span>Рюкзак</span>";
  right.appendChild(ui.packHead);
  ui.packRows = [];
  for (let k = 0; k < (meta.outskirts?.pack ?? 0); k++) {
    const row = document.createElement("div");
    row.className = "dos-pack";
    right.appendChild(row);
    ui.packRows.push(row);
  }

  ui.log = document.createElement("div");
  ui.log.className = "dos-log";
  right.appendChild(ui.log);

  dossierUi = ui;
}

// Слово по тегу ворот обучения (§12.53). **Единственное место в JS, где тег
// превращается в текст**: считает их ядро одним выражением с `Sim::teach`
// (инвариант 14), а вид только называет.
const TEACH_WHY = {
  untaught: "Этому за партой не учат: домен растёт только работой",
  // `away` с §12.343 тоже не отказ, а очередь: слово — `TEACH_AWAY`.
  // `topped` слова здесь не имеет намеренно: кнопки у него нет вовсе, а
  // «дальше только практика» стоит строкой под полоской навыка.
  nodesk: "Парт этого домена на базе нет — постройте класс",
  // `taken` отказом не является (§12.325): все парты заняты, и «Учить»
  // ставит кота в очередь. Его слово — `TEACH_QUEUE`.
  far: "До парт этого домена не дойти — нужен проход",
};
// Подсказка «Учить» у кота в поле (§12.343): приписка переживает вылазку, а
// сядет он сам, вернувшись.
const TEACH_AWAY =
  "Его нет на базе — встанет в очередь и сядет за парту сам, когда вернётся";
// Очередь — общее у двух тегов: кнопка горит, а клик ставит запись.
const TEACH_QUEUED = { taken: true, away: true };
// Подсказка «Учить», когда свободной парты нет, а очередь есть (§12.325).
const TEACH_QUEUE =
  "Все парты заняты — встанет в очередь и сядет сам, когда парта освободится";

// Слово по тегу ворот приписки (§12.268). Считает ядро (`gear::outfit_gate`),
// вид только называет — как `TEACH_WHY`.
const OUTFIT_WHY = {
  away: "Его нет на базе — переодеть некого",
  unseen: "Такой вещи база ещё не видела",
  unknown: "База ещё не поняла эту вещь",
  slot: "Слот занят личной вещью — её не снять",
};

// Отказ, который чинится учёбой, несёт кнопку учёбы (§12.325). Под списком
// слота — строка на каждый навык, которого коту не хватает хоть на одну вещь
// этого слота: «Учить: Наука». Навык берётся из `skills` предмета, ворота —
// тег ядра (`SkillSnap::teach`), то есть та же кнопка «Учить», что в «Личном
// деле», только стоит она там, где возник вопрос. Строка одна на навык, а не
// на вещь: две вещи с «Наукой 1» — один урок.
function slotTeachRows(e, slot, open) {
  const want = new Map(); // индекс навыка → нужный уровень
  (meta.items ?? []).forEach((def, i) => {
    if (def.slot !== slot.id || def.personal || !open[i]) return;
    if ((e.outfit_gates ?? [])[i] !== "unskilled") return;
    for (const [id, n] of def.skills ?? new Map()) {
      const k = (meta.skills ?? []).findIndex((d) => d.id === id);
      if (k < 0 || (e.skills?.[k]?.level ?? 0) >= n) continue;
      want.set(k, Math.max(want.get(k) ?? 0, n));
    }
  });
  const rows = [];
  for (const [k, n] of [...want].sort((a, b) => a[0] - b[0])) {
    const def = meta.skills[k];
    const label = esc(def.label || def.id);
    const s = e.skills?.[k];
    if (e.study === k) {
      // Уже записан: строка состояния, а отменяют в «Личном деле».
      rows.push(
        `<div class="slot-row lock"><span class="slot-name">${label} ${n}</span>` +
          `<span class="slot-meta">${atStudy(e) ? "учится за партой" : tutorWaitWord(e) || "в очереди к парте"}</span></div>`,
      );
      continue;
    }
    // До нужного уровня парта не доведёт — учёбы, которую можно заказать,
    // нет; причину уже называет строка вещи («нужна Наука 2»).
    if (!s || s.teach === "topped" || s.teach === "untaught" || !skillOpen(k))
      continue;
    const why = TEACH_WHY[s.teach];
    const tip =
      why ??
      (s.teach === "taken"
        ? TEACH_QUEUE
        : s.teach === "away"
          ? TEACH_AWAY
          : `Посадить за парту: ${label} ${s.level + 1}, потом вернуться и надеть`);
    rows.push(
      `<button class="tool slot-teach${why ? " off" : ""}" data-skill="${esc(def.id)}"` +
        ` data-tip="${esc(tip)}"><span class="slot-name">Учить: ${label}</span>` +
        `<span class="slot-meta">нужна ${label} ${n}${TEACH_QUEUED[s.teach] ? " · в очередь" : ""}</span></button>`,
    );
  }
  return rows;
}

// «Учить» из списка слота (§12.325): та же команда, что в «Личном деле».
// Список не закрываем — строка тем же кадром скажет «в очереди» или «учится».
function teachFromSlot(b) {
  if (b.classList.contains("off") || !slotPick) return;
  sendAction({ type: "teach", id: slotPick.id, skill: b.dataset.skill });
}

// Отказ `unskilled` (§12.269): какое умение нужно вещи — из `meta`, а не
// текстом, чтобы слово не разошлось с рулсетом. Набор приезжает `Map`.
function skillNeedWhy(def) {
  const parts = [...(def.skills ?? new Map())].map(([id, n]) => {
    const s = (meta.skills ?? []).find((k) => k.id === id);
    return `${s?.label || id} ${n}`;
  });
  return `Не умеет им пользоваться: нужна ${parts.join(", ")}`;
}

// Сколько выходов осталось надетой вещи; ноль — не изнашивается.
function wearLeft(e, item) {
  const k = (e.gear ?? []).indexOf(item);
  return k < 0 ? 0 : ((e.gear_left ?? [])[k] ?? 0);
}

// Надевается ли вещь вообще — по свойствам из `meta`: сила, сбор, возможность.
// Одно выражение на «Личное дело» и фишки штаба.
function wearable(def) {
  return (
    (def.force ?? 0) > 0 ||
    (def.collects ?? 0) > 0 ||
    (def.grants ?? []).length > 0
  );
}

// Состояние приписанной вещи словом (§12.268) — **одно выражение** на строку
// «Личного дела» и на фишку в штабе: разойдись они, и одна сказала бы «сходит
// сам» там, где другая говорит «не хватит».
function gearState(e, i) {
  const worn = (e.gear ?? []).includes(i);
  const want = (e.outfit ?? []).includes(i);
  const left = wearLeft(e, i);
  if ((e.outfit_gates ?? [])[i] === "personal") return "личное — не снимается";
  if (worn) {
    return left > 0
      ? `надето · ещё ${plural(left, "выход", "выхода", "выходов")}`
      : "надето";
  }
  if (!want) return "не носит";
  return (e.outfit_short ?? []).includes(i)
    ? "носит · не хватит на базе"
    : "носит · сходит сам";
}

// Слоты на коте (§12.293): одежда и то, что в лапах. Какая вещь в какой слот,
// говорит рулсет (`slot` у предмета); здесь только порядок и слово.
const SLOTS = [
  { id: "body", label: "Одежда" },
  { id: "hand", label: "В лапах" },
];

// Контур пустого слота: силуэт рубашки и лапы. Не глиф вещи — тот назвал бы
// предмет, которого база, может быть, ещё не видела (§12.131).
const SLOT_ICON = {
  body: '<svg class="slot-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3 4 6l2 4 2-1v11h8V9l2 1 2-4-5-3c-.6 1.6-1.8 2.5-3 2.5S9.6 4.6 9 3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"></path></svg>',
  hand: '<svg class="slot-icon" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><ellipse cx="12" cy="16" rx="4.5" ry="3.8"></ellipse><circle cx="6" cy="10" r="1.8"></circle><circle cx="10" cy="6.5" r="1.8"></circle><circle cx="14" cy="6.5" r="1.8"></circle><circle cx="18" cy="10" r="1.8"></circle></g></svg>',
};

// Слоты, которые вообще бывают в этой игре: у какой-нибудь вещи палитры такой
// есть. Пустой слот показываем всегда — игрок видит, что сюда что-то ляжет, —
// но слот, которого рулсет не знает вовсе, был бы обещанием без механики.
function slotsInPlay() {
  const items = meta.items ?? [];
  return SLOTS.filter((s) => items.some((d) => d.slot === s.id));
}

// Что сейчас в слоте у кота: надетое, иначе приписанное. Приписок в одном
// слоте больше одной не бывает (`Sim::set_outfit` заменяет), надетого — тоже.
function slotItem(e, slot) {
  const inSlot = (i) => (meta.items ?? [])[i]?.slot === slot;
  const worn = (e.gear ?? []).find(inSlot);
  if (worn !== undefined) return worn;
  const want = (e.outfit ?? []).find(inSlot);
  return want === undefined ? -1 : want;
}

// Слоты снаряжения в строке кота штаба (§12.293): клик открывает список вещей
// для слота. Здесь, а не только в «Личном деле», потому что в штабе видна цена
// решения — сила кота и прогноз заказа рядом (§12.80).
function gearSlots(e) {
  const slots = slotsInPlay();
  if (!slots.length) return "";
  const html = slots.map(({ id, label }) => slotButton(e, id, label, "raid"));
  return `<span class="crew-kit">${html.join("")}</span>`;
}

// Кнопка слота — **одно выражение** на штаб и «Личное дело» (§12.297): разойдись
// они, и рамка «не хватит» горела бы в одном окне и молчала в другом.
function slotButton(e, id, label, host) {
  const i = slotItem(e, id);
  const def = i >= 0 ? meta.items[i] : null;
  const worn = i >= 0 && (e.gear ?? []).includes(i);
  const want = i >= 0 && (e.outfit ?? []).includes(i);
  const short = want && !worn && (e.outfit_short ?? []).includes(i);
  const lock = !!def?.personal;
  const open =
    slotPick?.host === host && slotPick.id === e.id && slotPick.slot === id;
  const what = def ? `${def.label || def.id} — ${gearState(e, i)}` : "пусто";
  // Личная вещь (§12.256) держит слот насовсем: выбирать нечего, и клик по
  // такому слоту не открывает ничего — подсказка только называет вещь.
  const tip = lock
    ? `${label}: ${def.label || def.id} — личная вещь, слот не меняется`
    : e.away
      ? `${label}: ${what}. ${OUTFIT_WHY.away}`
      : `${label}: ${what}. Клик — выбрать`;
  const cls = [
    "tool crew-slot",
    !def ? "empty" : worn ? "worn" : "want",
    short ? "short" : "",
    lock ? "lock" : "",
    open ? "open" : "",
    e.away ? "off" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    `<button class="${cls}" data-id="${esc(e.id)}" data-slot="${id}" data-tip="${esc(tip)}">` +
    (def ? itemGlyph(i) : SLOT_ICON[id]) +
    "</button>"
  );
}

// Слот в «Личном деле» (§12.297): та же кнопка, что в штабе, и рядом словом —
// что за слот, что в нём и в каком оно состоянии. Карточка целиком нажимается:
// мишень в 30 пикселей посреди широкой строки — это поиск, а не выбор.
function dossierSlotHtml(e, id, label) {
  const i = slotItem(e, id);
  const def = i >= 0 ? meta.items[i] : null;
  const gives = def
    ? [
        (def.force ?? 0) > 0 ? `+${def.force} к силе` : "",
        (def.collects ?? 0) > 0 ? "сбор образцов" : "",
      ].filter(Boolean)
    : [];
  const state = def
    ? gearState(e, i) + (gives.length ? ` · ${gives.join(" · ")}` : "")
    : e.away
      ? "пусто"
      : "пусто · клик — выбрать";
  return (
    slotButton(e, id, label, "dos") +
    '<div class="dos-slot-text">' +
    `<div class="dos-slot-label">${label}</div>` +
    `<div class="dos-slot-item${def ? "" : " empty"}">${def ? esc(def.label || def.id) : "—"}</div>` +
    `<div class="cat-sub">${state}</div>` +
    "</div>"
  );
}

// Открытый список слота: в каком окне, чей и какой. Один на игру — второй клик
// по другому слоту его переставляет, повторный по тому же закрывает. `host` —
// чья кнопка: штаб (`raid`) или «Личное дело» (`dos`), §12.297.
let slotPick = null;

// Узел списка и окно, в котором ищем кнопку-якорь, — по `host`.
function slotHost(host) {
  if (host === "dos")
    return dossierOpen ? { root: dossierEl, pop: dossierUi?.pop } : null;
  return raidWinOpen ? { root: raidWinEl, pop: raidUi?.pop } : null;
}

// Клик по слоту: открыть список, повторный — закрыть. Осмотр, а не команда —
// мимо `sendAction`. Общий у штаба и «Личного дела».
function toggleSlot(b, host) {
  if (b.classList.contains("off") || b.classList.contains("lock")) return false;
  const same =
    slotPick?.host === host &&
    slotPick.id === b.dataset.id &&
    slotPick.slot === b.dataset.slot;
  slotPick = same ? null : { host, id: b.dataset.id, slot: b.dataset.slot };
  return true;
}

// Строка списка — приписка (`Sim::set_outfit` сам заменяет прежнюю вещь слота).
function pickSlotItem(b) {
  // Строки ролей (§12.475) носят тот же класс ради вида — у них свой обработчик.
  if (b.classList.contains("role-pick")) return;
  if (b.classList.contains("off") || !slotPick) return;
  sendAction({
    type: "setOutfit",
    id: slotPick.id,
    item: Number(b.dataset.item),
    on: !b.dataset.off,
  });
  closeSlotPop();
}

// Список вещей для слота (§12.293). Узел **один и постоянный** (`raidUi.pop`):
// строка кота переписывается кадром, и список внутри неё жил бы один кадр —
// клик по нему умирал бы (§12.84). Строки внутри переписываются только на
// изменении (`setHtml`), а ловятся делегированием (`onPanelClick`).
function syncSlotPop(host) {
  const at = slotHost(host);
  const pop = at?.pop;
  if (!pop) return;
  const mine = slotPick?.host === host;
  // Слот радиста (§12.357) — тот же узел и тот же жест, но список не вещей,
  // а котов, и адрес у него — отряд, а не кот.
  if (mine && slotPick.slot === "radio") {
    syncRadioPop(at, pop);
    return;
  }
  // Слот специализации (§12.475) — тот же узел и жест, список ролей.
  if (mine && slotPick.slot === "role") {
    syncRolePop(at, pop, host);
    return;
  }
  const e =
    mine && (lastSnap?.entities ?? []).find((c) => c.id === slotPick.id);
  const anchor =
    e &&
    at.root.querySelector(
      `.crew-slot[data-id="${CSS.escape(e.id)}"][data-slot="${slotPick.slot}"]`,
    );
  if (!e || !anchor) {
    if (mine) slotPick = null;
    pop.hidden = true;
    return;
  }
  const slot = SLOTS.find((s) => s.id === slotPick.slot);
  const cur = slotItem(e, slot.id);
  const curDef = cur >= 0 ? meta.items[cur] : null;
  const open = lastSnap?.gear_open ?? [];
  const rows = [];
  if (curDef?.personal) {
    rows.push(
      `<div class="slot-row lock">${itemGlyph(cur)}<span class="slot-name">${esc(curDef.label || curDef.id)}</span>` +
        '<span class="slot-meta">личное — не снимается</span></div>',
    );
  } else if (curDef) {
    rows.push(
      `<button class="tool slot-pick" data-item="${cur}" data-off="1"` +
        ' data-tip="Снять приписку: надетое кот положит под ноги">' +
        `<span class="slot-name">Снять</span><span class="slot-meta">${esc(curDef.label || curDef.id)}</span></button>`,
    );
  }
  (meta.items ?? []).forEach((def, i) => {
    if (def.slot !== slot.id || def.personal || !open[i] || i === cur) return;
    const gate = (e.outfit_gates ?? [])[i] ?? "";
    const why = gate === "unskilled" ? skillNeedWhy(def) : OUTFIT_WHY[gate];
    const st = (lastSnap?.stock ?? [])[i];
    const have = (st?.stored ?? 0) + (st?.loose ?? 0);
    const gives = [
      (def.force ?? 0) > 0 ? `+${def.force} сила` : "",
      (def.collects ?? 0) > 0 ? "сбор образцов" : "",
    ].filter(Boolean);
    rows.push(
      `<button class="tool slot-pick${why ? " off" : ""}" data-item="${i}"` +
        ` data-tip="${esc(why || (curDef ? `Заменит: ${curDef.label || curDef.id} ляжет под ноги` : "Кот сам сходит за вещью"))}">` +
        `${itemGlyph(i)}<span class="slot-name">${esc(def.label || def.id)}</span>` +
        `<span class="slot-meta">${gives.join(" · ")}${gives.length ? " · " : ""}` +
        `<span class="${have ? "" : "bad"}">${have ? `на базе ${have}` : "нет на базе"}</span></span></button>`,
    );
  });
  rows.push(...slotTeachRows(e, slot, open));
  if (rows.length === (curDef ? 1 : 0)) {
    // Отказ без причины недопустим (§12.53): пустой список называет, почему.
    rows.push(
      `<div class="slot-row empty">${curDef ? "Другого для этого слота база ещё не видела" : "База ещё не видела ничего, что носят в этом слоте"}</div>`,
    );
  }
  setHtml(
    pop,
    `<div class="slot-head">${esc(e.id)} · ${slot.label}</div>` + rows.join(""),
  );
  pop.hidden = false;
  // Позиция — от кнопки слота, каждым кадром: колонка состава прокручивается,
  // а строки переставляются узлами. В «Личном деле» список встаёт **под
  // карточкой** (§12.297): справа от кнопки он закрыл бы её же подпись — то
  // самое «что сейчас в слоте», с которым игрок сравнивает выбор.
  const card = host === "dos" && anchor.closest(".dos-slot");
  const r = (card || anchor).getBoundingClientRect();
  const below = r.bottom + 4 + pop.offsetHeight <= innerHeight - 8;
  const left = `${Math.round(card ? r.left : r.right + 6)}px`;
  const top = `${Math.round(
    card
      ? below
        ? r.bottom + 4
        : r.top - 4 - pop.offsetHeight
      : Math.min(r.top, innerHeight - pop.offsetHeight - 8),
  )}px`;
  if (pop.style.left !== left) pop.style.left = left;
  if (pop.style.top !== top) pop.style.top = top;
}

// Слот радиста (§12.357). Радист у отряда один, и вопрос «кто радист» — про
// отряд, а не про кота: поэтому вместо кнопки рации у каждого кота — одно
// место под составом, по клику список кандидатов (идиома слота снаряжения,
// §12.293). Адрес слота — стол отряда: `data-id="@x,y"`.
// Кнопка правки состава у строки кота (§12.359): вне режима её нет вовсе.
// Кот отряда, который правят, получает «−»; кот другого отряда — «+»,
// перевод (`enlist` снимает прежнюю приписку, §12.61). `x, y` — стол отряда
// самого кота, `off` — его строка погашена (ранен, на вылазке, отряд в деле).
function crewEditButton(e, x, y, inSquad, off) {
  if (!crewEdit) return "";
  if (crewEditing(x, y)) {
    if (!inSquad) return "";
    const n = nodeAt(x, y);
    const op = e.post_x === x && e.post_y === y;
    const tip = op
      ? `Исключить из «${n?.name ?? ""}» — снимет и с рации`
      : `Исключить из «${n?.name ?? ""}»`;
    return (
      `<button class="tool crew-edit crew-out" data-key="out@${esc(e.id)}" data-id="${esc(e.id)}"` +
      ` data-x="${x}" data-y="${y}" data-tip="${esc(tip)}">−</button>`
    );
  }
  const from = nodeAt(x, y)?.name ?? "";
  return crewAddButton(
    e,
    off
      ? wounded.has(e.id)
        ? "ранен"
        : e.away
          ? "на вылазке"
          : `«${from}» в деле`
      : "",
    from,
  );
}

// «+» у кота вне отряда, который правят: свободного или из соседнего.
// `why` — почему нельзя (словом в подсказке, класс `.off`, §12.121).
function crewAddButton(e, why, from = "") {
  if (!crewEdit) return "";
  const [x, y] = crewEdit.split(",").map(Number);
  const into = nodeAt(x, y)?.name ?? "";
  const tip = why
    ? `Не зачислить: ${why}`
    : from
      ? `Перевести в «${into}» из «${from}»`
      : `Зачислить в «${into}»`;
  return (
    `<button class="tool crew-edit crew-add${why ? " off" : ""}" data-key="add@${esc(e.id)}" data-id="${esc(e.id)}"` +
    ` data-x="${x}" data-y="${y}" data-tip="${esc(tip)}">+</button>`
  );
}

// Специализация кота (§12.475): подпись и глиф — у вида, список и ворота — из
// ядра (`meta.roles`, `role`, `role_gates`). Глиф — значок домена в строке
// отряда (`STAT_GLYPHS`): рация у радиста, колба у учёного.
const ROLE_LABEL = { radio: "Радист", science: "Учёный" };
const ROLE_GLYPH = { radio: "relay", science: "science" };
const ROLE_DOES = {
  "": "обычные руки — работает на базе и ходит на вылазки",
  radio: "остаётся на базе и дежурит у рации — связь отряду без своего радиста",
  science: "остаётся на базе — в отряд не идёт и за рацию не садится",
};
// Почему роль сейчас не сменить (`role_lock` из ядра, §12.479).
const ROLE_LOCK = {
  away: "На вылазке — специализацию меняют, когда вернётся",
  lent: "Держит связь вылазке — специализацию меняют, когда она вернётся",
};
function roleLabel(role) {
  return ROLE_LABEL[role] ?? "Без специализации";
}
function roleGlyph(role) {
  return statGlyph(ROLE_GLYPH[role] ?? "force");
}

// Есть ли коту из чего выбрать: хоть одна специализация открыта или уже
// стоит. Нет — слота нет вовсе: кнопка, открывающая пустой список, — отказ
// без причины (§12.53).
function roleChoosable(e) {
  if (e.role) return true;
  return (e.role_gates ?? []).some((g) => g === "");
}

// Слот специализации в строке кота — та же кнопка, что у вещей (§12.293).
// Пунктир — без специализации: выбрать можно, но не выбрано.
function roleSlot(e, host = "raid") {
  if (!(meta.roles ?? []).length || !roleChoosable(e)) return "";
  const open =
    slotPick?.host === host && slotPick.id === e.id && slotPick.slot === "role";
  const idle = e.role === "radio" ? noRadioWhy() : "";
  // Кот в деле вылазки роль не меняет (§12.479): ворота — из ядра.
  const lock = ROLE_LOCK[e.role_lock ?? ""] ?? "";
  const tip =
    `${roleLabel(e.role)}: ${idle || ROLE_DOES[e.role ?? ""]}.` +
    (lock ? ` ${lock}` : " Клик — выбрать специализацию");
  const cls = [
    "tool crew-slot role-slot",
    e.role ? "worn" : "empty",
    idle ? "short" : "",
    open ? "open" : "",
    lock ? "off" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    `<button class="${cls}" data-id="${esc(e.id)}" data-slot="role" data-tip="${esc(tip)}">` +
    roleGlyph(e.role) +
    "</button>"
  );
}

// Карточка специализации в «Личном деле» (§12.475): тот же слот и словом рядом.
function dossierRoleHtml(e) {
  return (
    roleSlot(e, "dos") +
    '<div class="dos-slot-text">' +
    '<div class="dos-slot-label">Специализация</div>' +
    `<div class="dos-slot-item${e.role ? "" : " empty"}">${esc(roleLabel(e.role))}</div>` +
    (e.role === "radio" && noRadioWhy()
      ? `<div class="cat-sub bad">${esc(noRadioWhy())}</div>`
      : `<div class="cat-sub">${esc(ROLE_DOES[e.role ?? ""])}</div>`) +
    "</div>"
  );
}

// Список специализаций (§12.475): каждая открытая рулсетом и «без
// специализации». Недоступная стоит погашенной с причиной словом — заодно
// отвечает, чему кота учить.
function syncRolePop(at, pop, host) {
  const e = (lastSnap?.entities ?? []).find((c) => c.id === slotPick.id);
  const anchor =
    e &&
    at.root.querySelector(
      `.crew-slot[data-id="${CSS.escape(e.id)}"][data-slot="role"]`,
    );
  // Роль заперта вылазкой (§12.479) — список закрывается, как у ушедшего.
  if (!e || !anchor || e.role_lock) {
    slotPick = null;
    pop.hidden = true;
    return;
  }
  const squad = e.crew_x !== -1 ? nodeAt(e.crew_x, e.crew_y) : null;
  const pinned =
    e.post_x !== -1 && !e.post_lent ? nodeAt(e.post_x, e.post_y) : null;
  const row = (role, why) => {
    const cur = (e.role ?? "") === role;
    const cost = [];
    if (role && squad) cost.push(`уйдёт из «${squad.name}»`);
    if (role !== "radio" && pinned)
      cost.push(`снимется с рации «${pinned.name}»`);
    const tip = cur
      ? `Сейчас: ${ROLE_DOES[role]}`
      : why ||
        `${roleLabel(role)}: ${ROLE_DOES[role]}` +
          (cost.length ? `. ${cost.join(", ")}` : "");
    return (
      `<button class="tool slot-pick role-pick${cur ? " on" : ""}${why || cur ? " off" : ""}"` +
      ` data-role="${role}" data-tip="${esc(tip)}">` +
      roleGlyph(role) +
      `<span class="slot-name">${esc(roleLabel(role))}</span>` +
      `<span class="slot-meta">${cur ? "сейчас" : why ? esc(why) : ""}</span></button>`
    );
  };
  const rows = (meta.roles ?? []).map((r, k) => {
    const gate = (e.role_gates ?? [])[k] ?? "";
    const skill = (meta.skills ?? [])[r.skill];
    const why =
      gate === "unskilled"
        ? `нужна «${skill?.label ?? skill?.id ?? r.id}» 1`
        : gate === "away"
          ? "не на базе"
          : gate === "lent"
            ? "держит связь"
            : "";
    return row(r.id, why);
  });
  rows.push(row("", ""));
  setHtml(
    pop,
    `<div class="slot-head">${esc(e.id)} · специализация</div>` + rows.join(""),
  );
  pop.hidden = false;
  const card = host === "dos" && anchor.closest(".dos-slot");
  const r = (card || anchor).getBoundingClientRect();
  const below = r.bottom + 4 + pop.offsetHeight <= innerHeight - 8;
  const left = `${Math.round(
    card ? r.left : Math.min(r.right + 6, innerWidth - pop.offsetWidth - 8),
  )}px`;
  const top = `${Math.round(
    card
      ? below
        ? r.bottom + 4
        : r.top - 4 - pop.offsetHeight
      : Math.max(8, Math.min(r.top, innerHeight - pop.offsetHeight - 8)),
  )}px`;
  if (pop.style.left !== left) pop.style.left = left;
  if (pop.style.top !== top) pop.style.top = top;
}

function radioSlotButton(x, y, op) {
  const open =
    slotPick?.host === "raid" &&
    slotPick.slot === "radio" &&
    slotPick.id === `@${x},${y}`;
  const edit = crewEditing(x, y) && !HIDE_SQUAD_RADIO;
  const tip = op?.post_lent
    ? `Дежурный радист: ${op.id} — ведёт отряд на этой вылазке и вернётся в пул (§12.468). ${edit ? "Клик — назначить своего" : EDIT_HINT}`
    : op
      ? `Радист: ${op.id}. ${edit ? "Клик — сменить или снять" : EDIT_HINT}`
      : `Радист не назначен: отряд уйдёт без связи. ${edit ? "Клик — выбрать" : EDIT_HINT}`;
  return (
    `<button class="tool crew-slot crew-radio ${op ? "worn" : "empty"}${open ? " open" : ""}${edit ? "" : " lock"}"` +
    ` data-id="@${x},${y}" data-slot="radio" data-tip="${esc(tip)}">${statGlyph("relay")}</button>`
  );
}

// Пустое место радиста — строка во всю ширину: слот и подпись. «Отряд уйдёт
// без связи» не пишем — пустой слот говорит это сам.
function radioSlotHtml(n) {
  const open =
    slotPick?.host === "raid" &&
    slotPick.slot === "radio" &&
    slotPick.id === `@${n.x},${n.y}`;
  const edit = crewEditing(n.x, n.y);
  // Своего радиста нет — связь даст дежурный, если будет свободен на сборе
  // (§12.468). Кого позовут, считает ядро (`operator`, `operator_lent`).
  const duty = n.operator_lent && n.operator ? n.operator : "";
  const tip = duty
    ? `Своего радиста нет: на сбор позовут дежурного ${duty}, если он будет свободен. Отряд его не ждёт. ${edit ? "Клик — назначить своего" : EDIT_HINT}`
    : `Радист сидит за рацией на базе и сокращает отряду дорогу. Своего нет — позовут дежурного, если он есть. ${edit ? "Клик — выбрать" : EDIT_HINT}`;
  const text = duty ? `Радист · дежурный ${esc(duty)}` : "Радист · не назначен";
  return (
    `<button class="tool crew-slot crew-radio wide empty${open ? " open" : ""}${edit ? "" : " lock"}"` +
    ` data-id="@${n.x},${n.y}" data-slot="radio"` +
    ` data-tip="${esc(tip)}">` +
    `${statGlyph("relay")}<span class="radio-text">${text}</span></button>`
  );
}

// Список кандидатов в радисты. Кто умеет «Связь» и сколько срежет дороги —
// из ядра (`may_relay`, `relay_boost`); группы — по цене решения: свободного
// берут даром, своего бойца — ценой его силы в поле (роли взаимоисключающие,
// §12.278), чужого — отняв у соседнего отряда.
function syncRadioPop(at, pop) {
  const [x, y] = slotPick.id.slice(1).split(",").map(Number);
  const node = nodeAt(x, y);
  const anchor = at.root.querySelector(
    `.crew-slot[data-id="${CSS.escape(slotPick.id)}"][data-slot="radio"]`,
  );
  if (!node || !anchor) {
    slotPick = null;
    pop.hidden = true;
    return;
  }
  const cats = (lastSnap?.entities ?? []).filter((e) => !e.away);
  // Свой радист — привязанный; одолженный дежурный (§12.468) своим не считается.
  const cur = cats.find(
    (e) => e.post_x === x && e.post_y === y && !e.post_lent,
  );
  const busyAt = (cx, cy) => !!nodeAt(cx, cy)?.busy;
  const nameAt = (cx, cy) => nodeAt(cx, cy)?.name ?? "";
  const band = (e) =>
    !e.may_relay
      ? 3
      : e.crew_x === x && e.crew_y === y
        ? 1
        : e.crew_x !== -1 || e.post_x !== -1
          ? 2
          : 0;
  const heads = [
    "Свободные",
    "Из этого отряда",
    "Из других отрядов",
    "Не умеют «Связь»",
  ];
  const list = cats
    .filter((e) => e !== cur)
    .sort(
      (a, b) =>
        band(a) - band(b) ||
        (b.relay_boost ?? 0) - (a.relay_boost ?? 0) ||
        (a.id < b.id ? -1 : 1),
    );
  const rows = [];
  if (cur) {
    rows.push(
      `<button class="tool slot-pick radio-pick" data-id="${esc(cur.id)}" data-x="${x}" data-y="${y}" data-off="1"` +
        ' data-tip="Снять с рации — останется в отряде бойцом">' +
        `<span class="slot-name">Снять</span><span class="slot-meta">${esc(cur.id)}</span></button>`,
    );
  }
  let last = -1;
  for (const e of list) {
    const b = band(e);
    if (b !== last) {
      rows.push(`<div class="slot-group">${heads[b]}</div>`);
      last = b;
    }
    const lvl = relayLevel(e);
    // Боец этого или чужого отряда, уже ушедшего собираться, — в заявке
    // (`Squad`), и `post_relay` его не примет: состав ушедшего не переигрывают.
    const why = !e.may_relay
      ? `Не умеет «${lvl.name}» — радистом не сядет`
      : wounded.has(e.id)
        ? "Ранен"
        : node.busy && b !== 0
          ? `«${node.name}» в деле — радиста берут только из свободных`
          : e.crew_x !== -1 && busyAt(e.crew_x, e.crew_y)
            ? `«${nameAt(e.crew_x, e.crew_y)}» в деле — состав не переигрывают`
            : "";
    const meta = [];
    // Глифами, как в шапке отряда (§12.357): рация с «−N %» — тот же срез
    // дороги, что `squadStats` пишет у отряда; меч с числом — сила бойца,
    // которую отряд потеряет. Словами — в подсказке строки.
    if (e.may_relay)
      meta.push(
        `<span class="stat stat-ic on">${statGlyph("relay")}−${roadCut(e.relay_boost ?? 0)} %</span>`,
      );
    if (b === 1)
      meta.push(
        `<span class="stat stat-ic">${statGlyph("force")}${e.raid_force ?? 0}</span>`,
      );
    if (b === 2)
      meta.push(
        e.crew_x !== -1
          ? `из «${esc(nameAt(e.crew_x, e.crew_y))}»`
          : e.post_lent
            ? `дежурный у «${esc(nameAt(e.post_x, e.post_y))}»`
            : `радист «${esc(nameAt(e.post_x, e.post_y))}»`,
      );
    const facts = e.may_relay
      ? `${lvl.name} ${lvl.lvl}: дорога отряда ${roadCutWord(e.relay_boost ?? 0)}` +
        (b === 1 ? `. Сейчас боец, сила ${e.raid_force ?? 0}` : "") +
        ". "
      : "";
    const tip =
      why ||
      facts +
        (b === 1
          ? "Станет радистом: в поле не пойдёт, сила отряда пересчитается без него"
          : b === 2
            ? "Станет радистом этого отряда: в прежнем его больше не будет"
            : cur
              ? `Станет радистом вместо ${cur.id} — тот останется в отряде бойцом`
              : "Станет радистом: сядет за рацию, когда отряд выйдет");
    rows.push(
      `<button class="tool slot-pick radio-pick${why ? " off" : ""}" data-id="${esc(e.id)}" data-x="${x}" data-y="${y}"` +
        ` data-tip="${esc(tip)}">` +
        `<span class="slot-name">${esc(e.id)}</span>` +
        `<span class="slot-meta radio-meta">${meta.join("")}</span></button>`,
    );
  }
  if (!list.length && !cur)
    rows.push(
      '<div class="slot-row empty">На базе нет котов, кого посадить за рацию</div>',
    );
  setHtml(
    pop,
    `<div class="slot-head">${esc(node.name)} · радист</div>` + rows.join(""),
  );
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const left = `${Math.round(Math.min(r.right + 6, innerWidth - pop.offsetWidth - 8))}px`;
  const top = `${Math.round(Math.max(8, Math.min(r.top, innerHeight - pop.offsetHeight - 8)))}px`;
  if (pop.style.left !== left) pop.style.left = left;
  if (pop.style.top !== top) pop.style.top = top;
}

function closeSlotPop() {
  if (!slotPick) return false;
  const pop = slotHost(slotPick.host)?.pop;
  slotPick = null;
  if (pop) pop.hidden = true;
  if (dossierOpen) syncDossier();
  return true;
}

function syncDossierGear(ui, e) {
  let any = ui.slotCards.length > 0;
  if (ui.roleCard) {
    const show = roleChoosable(e);
    ui.roleCard.hidden = !show;
    if (show) {
      setHtml(ui.roleCard, dossierRoleHtml(e));
      const b = ui.roleCard.firstElementChild;
      ui.roleCard.classList.toggle("off", !!b?.classList.contains("off"));
      ui.roleCard.classList.toggle("open", !!b?.classList.contains("open"));
      any = true;
    }
  }
  for (const { card, id, label } of ui.slotCards) {
    setHtml(card, dossierSlotHtml(e, id, label));
    const b = card.firstElementChild;
    card.classList.toggle(
      "off",
      !!b && (b.classList.contains("off") || b.classList.contains("lock")),
    );
    card.classList.toggle("open", !!b?.classList.contains("open"));
  }
  for (const { row, live, btn, def, i } of ui.gear) {
    const worn = (e.gear ?? []).includes(i);
    const want = (e.outfit ?? []).includes(i);
    const gate = (e.outfit_gates ?? [])[i] ?? "";
    // Незнакомую вещь не показываем, пока её нет ни на коте, ни в приписке:
    // строка про то, о чём база не знает, — отказ без причины (§12.131).
    // Чужая личная вещь (§12.256) — не выбор для этого кота: она бывает только
    // на своём хозяине, и строка «не снимается» у голого кота врала бы.
    // Невиданное и непонятое (§12.131) прячем целиком: строка про вещь, которой
    // нет даже в планах, обещала бы механику раньше, чем она есть.
    row.hidden =
      !worn &&
      !want &&
      (gate === "personal" || !(lastSnap?.gear_open ?? [])[i]);
    if (row.hidden) continue;
    any = true;
    const personal = gate === "personal";
    const state = gearState(e, i);
    setHtml(
      live,
      `<div class="cat-row"><span>${itemGlyph(i)} ${esc(def.label || def.id)}</span></div>` +
        `<div class="cat-sub">${state}</div>`,
    );
    btn.hidden = personal;
    setHtml(btn.firstChild, want ? "Снять" : "Носить");
    const why = gate === "unskilled" ? skillNeedWhy(def) : OUTFIT_WHY[gate];
    btn.classList.toggle("off", !!why);
    liveTitle(
      btn,
      why ||
        (want
          ? "Снять приписку: надетое кот положит под ноги"
          : "Приписать: кот сам сходит за вещью, потерянную доберёт снова"),
    );
  }
  ui.gearHead.hidden = !any;
  syncDossierPack(ui, e);
}

// Что предмет делает в рюкзаке (§12.499) — словом, по свойствам палитры.
function packUse(def) {
  if ((def.camp ?? 0) > 0) return "привал: сон в поле";
  if ((def.patch ?? 0) > 0) return "поднимает раненого в поле";
  if ((def.nutrition ?? 0) > 0) return "еда в поле";
  return "";
}

// Список `(предмет, сколько)` словами: «Паёк 3, Аптечка 1».
function packText(list) {
  return list.map(([i, n]) => `${itemLabel(i)} ${n}`).join(", ");
}

// Слово по тегу ворот рюкзака (`gear::kit_gate`).
const KIT_WHY = {
  away: "Кота нет на базе — рюкзак собирают дома",
  unknown: "База ещё не поняла, что это",
};

// Кнопка ячейки рюкзака: шлёт `setKit` с готовыми числами.
function kitButton(slot, item, count, html, tip, off = false) {
  return (
    `<button class="tool kit-btn${off ? " off" : ""}" data-slot="${slot}"` +
    ` data-item="${item}" data-count="${count}" data-tip="${esc(tip)}">${html}</button>`
  );
}

// Ячейки рюкзака в «Личном деле» (§12.499). Приписка — по ячейкам, что в
// рюкзаке и чего не добрать — из ядра (`pack`, `kit_short`).
function syncDossierPack(ui, e) {
  const gates = e.kit_gates ?? [];
  const items = meta.items ?? [];
  // Что вообще можно положить: в рюкзак кладётся и база это видела.
  const choices = items
    .map((def, i) => ({ def, i, gate: gates[i] ?? "pack" }))
    .filter(({ gate }) => gate !== "pack" && gate !== "unseen");
  const kit = e.kit ?? [];
  const show =
    ui.packRows.length > 0 &&
    (choices.length > 0 || kit.some(([i]) => i >= 0));
  ui.packHead.hidden = !show;
  const have = new Map((e.pack ?? []).map(([i, n]) => [i, n]));
  const short = new Map((e.kit_short ?? []).map(([i, n]) => [i, n]));
  ui.packRows.forEach((row, k) => {
    row.hidden = !show;
    if (!show) return;
    const [item, n] = kit[k] ?? [-1, 0];
    if (item < 0) {
      const picks = choices
        .map(({ def, i, gate }) => {
          const why = KIT_WHY[gate] ?? "";
          return kitButton(
            k,
            i,
            def.pack ?? 1,
            `${itemGlyph(i)} ${esc(def.label || def.id)}`,
            why ||
              `Положить: ${packUse(def)}. Кот сам сходит за вещью, потраченное доберёт`,
            !!why,
          );
        })
        .join("");
      setHtml(
        row,
        `<div class="cat-sub">Ячейка ${k + 1} — пусто</div>` +
          (picks ? `<div class="dos-pack-picks">${picks}</div>` : ""),
      );
      return;
    }
    const def = items[item] ?? {};
    const want = kit
      .filter(([i, c]) => i === item && c > 0)
      .reduce((a, [, c]) => a + c, 0);
    const inPack = have.get(item) ?? 0;
    const lack = short.get(item) ?? 0;
    const away = !!e.away;
    const awayTip = KIT_WHY.away;
    const sub =
      `в рюкзаке ${Math.min(inPack, want)} из ${want}` +
      (packUse(def) ? ` · ${packUse(def)}` : "") +
      (lack > 0 && !away
        ? ` · <b class="bad" data-tip="Свободного запаса на базе нет: уйдёт без">на базе нет: ${lack}</b>`
        : "");
    const max = def.pack ?? 1;
    const btns =
      kitButton(k, n > 1 ? item : -1, n - 1, "−", away ? awayTip : "На штуку меньше", away) +
      kitButton(
        k,
        item,
        n + 1,
        "+",
        away ? awayTip : n >= max ? `В ячейку влезает ${max}` : "На штуку больше",
        away || n >= max,
      ) +
      kitButton(k, -1, 0, "×", away ? awayTip : "Очистить ячейку: лишнее кот положит под ноги", away);
    setHtml(
      row,
      `<div class="cat-row"><span>${itemGlyph(item)} ${esc(def.label || def.id)} × ${n}</span>` +
        `<span class="dos-pack-btns">${btns}</span></div>` +
        `<div class="cat-sub">${sub}</div>`,
    );
  });
}

// Открыта ли хоть одна парта — тайл с `teaches` (§12.259). Считает ядро
// (`tiles_open`), вид только спрашивает.
// Открыт ли домен для учёбы — готовым ответом ядра (`skills_open`), отдельно
// от тега отказа: «кот в поле» не должен перекрывать «парт ещё нет».
function skillOpen(i) {
  return !!(lastSnap?.skills_open ?? [])[i];
}

function syncDossier() {
  if (!dossierOpen) return;
  const roster = dossierRoster();
  if (!roster.length) return;
  // Кот мог пропасть только вместе с партией: держимся за первого по `id`.
  if (!roster.some((e) => e.id === dossierAt)) dossierAt = roster[0].id;
  const sig = roster.map((e) => e.id).join(",");
  if (!dossierUi || dossierUi.at !== dossierAt || dossierUi.roster !== sig) {
    buildDossier(roster);
  }
  const ui = dossierUi;
  const e = roster.find((c) => c.id === dossierAt);
  if (!e) return;

  for (const { tab, id } of ui.tabEls) {
    const who = roster.find((c) => c.id === id);
    const mark = who?.captive ? " · в плену" : who?.away ? " · в поле" : "";
    setHtml(tab.firstChild, esc(id) + mark);
    tab.classList.toggle("on", id === dossierAt);
  }

  // Шапка: кто это, в каком отряде и чем занят прямо сейчас. Занятие берём тем
  // же `jobLabel`, что и панель, — второго словаря занятий не заводим.
  const squad = nodeNameAt(e.crew_x, e.crew_y);
  // Вылазка — своё, а не отряда (§12.469): кот может уйти и без отряда, и с
  // чужими. Её имя — к занятию, отряд стоит отдельно у имени.
  const raid = (lastSnap?.missions ?? []).find((m) =>
    (m.squad ?? []).includes(e.id),
  );
  const job =
    (e.stuck ? "не может дойти" : jobLabel(e)) +
    (raid ? ` · на вылазке «${esc(missionLabel(raid.def))}»` : "");
  setHtml(ui.portrait, portraitHtml(e.sprite));
  liveTitle(ui.portrait, "Показать на карте");
  // Разделитель — при имени, а не при отряде: подчёркивание двери обязано
  // кончаться там же, где слово, иначе оно тянется через точку и пробел.
  setHtml(ui.name, esc(e.id) + (squad ? " · " : ""));
  setHtml(ui.squad, squad ? esc(squad) : "");
  if (squad) {
    ui.squad.dataset.x = e.crew_x;
    ui.squad.dataset.y = e.crew_y;
  } else {
    delete ui.squad.dataset.x;
    delete ui.squad.dataset.y;
  }
  setHtml(ui.job, job);
  liveTitle(ui.job, (!e.stuck && JOB_TIPS[e.job]) || "");

  // Шкалы — те же, что в панели кота, но все три (§12.341). Нет ни одной
  // (схема без потребностей) — нет и заголовка.
  const needs = needBars(e, true);
  ui.needsHead.hidden = !needs.length;
  setHtml(ui.needs, needs.join(""));

  // Врождённое и перки — одной строкой: и то и другое дано коту навсегда.
  const stats = (meta.stats ?? [])
    .map((st, i) => `${esc(st.label || st.id)} ${e.stats?.[i] ?? 0}`)
    .concat((e.perks ?? []).map((id) => esc(perkLabel(id))));
  setHtml(ui.born, stats.join(" · "));

  // Когда пришёл. Тик разворачивает в день сам вид (§12.46) — тем же
  // календарём, что и всё остальное.
  const day = dayOf(e.joined);
  const now = dayOf(lastSnap?.tick ?? 0);
  setHtml(
    ui.life,
    day > 0
      ? `на базе с ${day}-го дня · ${days(Math.max(0, now - day))} здесь`
      : "на базе с самого начала",
  );

  for (const { row, live, btn, selfBtn, def, i } of ui.rows) {
    const s = e.skills?.[i];
    if (!s) continue;
    const learning = e.study === i;
    // Слово по тегу ворот; пустое — учить можно.
    const why = learning ? null : TEACH_WHY[s.teach];
    // Нетронутый домен прячем целиком — но **только если за партой ему не
    // учат вовсе**: «парт нет» и «все заняты» чинятся стройкой и ожиданием
    // (§12.196), то есть это причина, а не приговор, и её называет подсказка
    // погашенной кнопки. Спрячь такую строку — и решение «выучить с нуля»
    // стало бы недостижимым.
    // Нулевой домен не показываем, **если парта его не даст**: «Стройка 0 ·
    // 0 / 24» — строка про пустоту. А домен, которому учат, стоит и с нулём —
    // иначе вместе со строкой пропадает «Учить», единственный вход в него
    // (пробоотборник требует «Науку» 1, §12.269).
    row.hidden = s.level === 0 && s.xp === 0 && !skillOpen(i);
    if (row.hidden) continue;
    const levels = def.levels ?? [];
    const from = s.level > 0 ? levels[s.level - 1] : 0;
    const capped = s.cap > 0 && s.level >= s.cap;
    const born = capped && s.cap < levels.length;
    const pct =
      capped || s.next <= from
        ? 100
        : Math.round(((s.xp - from) / (s.next - from)) * 100);
    const note = born
      ? `предел: ${esc(statLabel(def.stat))} ${e.stats?.[statIndex(def.stat)] ?? 0}`
      : capped || s.next <= 0
        ? "потолок"
        : `${s.xp} / ${s.next}`;
    const schooled = (e.schooled ?? []).includes(i)
      ? " · доучен за партой"
      : "";
    // Парта этому коту больше ничего не даёт, и дать уже не сможет: её потолок
    // — это `taught` рулсета и врождённый предел, обе величины постоянны
    // (§12.42). То есть случай §12.156 — «закрыто навсегда», а не «пока
    // нельзя», — поэтому кнопки ниже нет вовсе, а слово переезжает сюда:
    // погашенная навсегда кнопка обещает учёбу, которой не будет.
    const topped = !learning && s.teach === "topped";
    const practice = topped && !schooled ? " · дальше только практика" : "";
    // Записан, а учителю не прийти (§12.344) — словом у самого навыка: здесь
    // игрок и нажимал «Учить», и здесь спросит, почему кот не за партой.
    const waits = learning && tutorWaitWord(e) ? ` · ${tutorWaitWord(e)}` : "";
    // Упёршийся домен полоски не рисует: она стоит на 100 % и не отвечает ни
    // на один вопрос, а причину остановки называет строка под ней словом
    // (§12.53) — «потолок» или «предел: Реакция 4».
    setHtml(
      live,
      `<div class="cat-row"><span>${esc(def.label || def.id)}</span><b>${s.level}</b></div>` +
        (capped || s.next <= 0
          ? ""
          : `<div class="bar"><i style="width:${pct}%"></i></div>`) +
        `<div class="cat-sub">${note}${schooled}${practice}${waits}</div>`,
    );

    // Кнопка — стабильный узел: меняются только подпись, класс и подсказка.
    // Пересобери её разметку кадром — и клик перестанет доходить (§12.84).
    // Домена, которому за партой не учат вовсе, и домена, доученного до
    // потолка парты, кнопка не касается: погашенная навсегда, она предлагает
    // решение, которого в игре нет и уже не будет (§12.156).
    // Пока парта не открыта (тема «Наставничество», §12.259), кнопки нет вовсе:
    // она звала бы к постройке, которой нет даже в палитре (§12.126). Ворота —
    // у самого тайла (`tiles_open`), а не переписанное имя темы.
    // Ворота «парта открыта» спрашиваются, только пока парт нет вовсе
    // (`nodesk`): стоящую на карте парту ядро пускает без оглядки на палитру
    // (`desk_gate`), и второй экземпляр ворот в виде прятал кнопку там, где
    // `teach` соглашается (инвариант 14).
    btn.hidden = !skillOpen(i) || topped;

    // Галочка — за темой «Автообучение» (§12.93) и только там, где парта ещё
    // учит (§12.314): на её потолке галочки нет, как и кнопки, а причину уже
    // называет строка под полоской. Учится ли кот сейчас, говорит шапка.
    selfBtn.hidden = !autoOpen.study || !skillOpen(i) || s.teach === "topped";
    selfBtn.classList.toggle("on", !!s.self_study);
    setHtml(selfBtn.firstChild, s.self_study ? "☑" : "☐");
    const selfWhy = s.self_study
      ? "Учится сам, когда нечем заняться"
      : "Учиться самому, когда нечем заняться: до потолка парты " +
        "и только у свободного учителя";
    liveTitle(
      selfBtn,
      selfWhy + (s.teach === "nodesk" ? " · парт пока нет" : ""),
    );
    setHtml(btn.firstChild, learning ? "Снять с учёбы" : "Учить");
    btn.classList.toggle("off", !learning && !!why);
    liveTitle(
      btn,
      why ??
        (learning
          ? atStudy(e)
            ? "Отменить приписку: за партой он больше не нужен"
            : e.away
              ? "В очереди к парте: сядет, когда вернётся. Снять — отменить запись"
              : tutorWaitWord(e)
                ? `В очереди к парте, ${tutorWaitWord(e)}: сядет, когда учитель освободится. Снять — отменить запись`
                : "В очереди к парте: сядет, когда освободится. Снять — отменить запись"
          : s.teach === "taken"
            ? TEACH_QUEUE
            : s.teach === "away"
              ? TEACH_AWAY
              : `Посадить за парту: доведёт до ${s.desk} очков опыта`),
    );
  }

  // Надетое и лапы — те же строки, что и в панели: это состояние, а не
  // история, и дублируются они намеренно.
  // С карточками слотов (§12.297) строка «надето: …» повторяла бы их же
  // соседом снизу — остаются лапы.
  setHtml(
    ui.kit,
    ui.slotCards.length ? pawsLine(e) : `${gearLine(e)} · ${pawsLine(e)}`,
  );

  syncDossierGear(ui, e);
  syncSlotPop("dos");

  // История. Пустой её не пишем вовсе: у кота, который никуда не ходил, это
  // не ответ на вопрос, а строка про отсутствие событий — соседняя дата
  // прихода на базу уже сказала, что он новичок.
  const been = (e.raids_done ?? [])
    .map((t) => `${esc(missionLabel(t.def))} ×${t.count}`)
    .join(" · ");
  const log = [];
  if (been) log.push(`Вылазок: ${been}`);
  if (e.wounds > 0)
    log.push(`Доходил до ранения: ${plural(e.wounds, "раз", "раза", "раз")}`);
  if (e.captures > 0)
    log.push(`Оставался в плену: ${plural(e.captures, "раз", "раза", "раз")}`);
  setHtml(
    ui.log,
    log.map((line) => `<div class="cat-sub">${line}</div>`).join(""),
  );
  ui.log.hidden = !log.length;
}

// --- справочник (§12.204) ---------------------------------------------------
//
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
let wikiOpen = false;
let wikiKey = null;
// Куда вернуться на закрытии. `null` — пришли не из окна (дверь тулбара).
let wikiBack = null;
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
function newsToldByWiki(n) {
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
let wikiHeld = false;
// Что открылось бы само, пока страница держит (штаб на открытом выходе,
// доклад вернувшегося кота): встаёт следом за «Ок», а не поверх выжимок.
let wikiAfter = [];

/// Открыть окно сам, без жеста игрока: сейчас или следом за «Ок» (§12.442).
function whenWikiFree(open) {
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

// Значок «i» рядом с вещью: «i» говорит «справка», а не «спроси».
// ⚠️ Ключ у кнопки обязателен (`data-key`): панели
// перерисовываются кадром, и пара `mousedown`/`mouseup` ловится по нему
// (§12.84). Пишется он с ключом статьи внутри — один и тот же значок стоит у
// десятка строк, и по одному `data-def` они поделили бы обработчик.
function wikiMark(key, extra = "") {
  key = articleTarget(key);
  if (!hasArticle(key)) return "";
  return (
    `<button class="tool wiki-mark${extra ? " " + extra : ""}" ` +
    `data-key="wiki${key}" data-go="${esc(key)}" ` +
    `data-tip="Что это такое">i</button>`
  );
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
  const { kind, id, def, entry } = wikiEntry(key);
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
    if (entry.nutrition > 0) uses.push("идёт в еду");
    if (entry.mends > 0) uses.push("ускоряет лечение");
    add("Годен", uses.join(" · "));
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
    add("Сложность", entry.danger > 0 ? String(entry.danger) : "");
    add("Известность", entry.requires > 0 ? `от ${entry.requires}` : "");
    // Добыча под завесой (§12.131): незнакомое называется «??», как в карточке
    // заказа, — тем же `veiled`, а не вторым правилом показа.
    add("Добыча", costChips(entry.loot, true));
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
    wikiBack = back ?? null;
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

function closeWikiWindow() {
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
  wikiBack = null;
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
function openWikiDoor() {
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

setArticleGate(wikiGateOpen);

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
let wikiPopups = localStorage.getItem(WIKI_POPUPS_KEY) !== "off";
// Чекбокс «Больше не показывать» в разделе «Партия»: второй вход в тот же
// выбор, что и чекбокс внизу всплывшей статьи.
let wikiMuteBox = null;

function setWikiPopups(on) {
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

function wikiAddedTo(key) {
  return wikiFacetsOf(key).some((f) => wikiAdded.has(f));
}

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

function noteWikiOpened() {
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
    for (const [k, stage] of open) {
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

// Реестр окон: ключ · открыто ли · закрыть · **чем вернуть**.
//
// ⚠️ Четвёртое поле — не «открыть», а **фабрика возврата**, и зовётся она,
// пока окно ещё открыто (§12.204): у «Ящика», «Личного дела» и штаба адрес
// живёт в модульной переменной, которую закрытие обнуляет, — замыкание,
// построенное после, вернуло бы игрока не туда или никуда. Нужна она одному
// справочнику: прочие окна друг друга не помнят намеренно, каждое из них цель
// похода (§12.119).
const WINDOWS = [
  [
    "stock",
    () => stockWinOpen,
    () => closeStockWindow(),
    () => openStockWindow,
  ],
  ["sci", () => sciWinOpen, () => closeSciWindow(), () => openSciWindow],
  ["hire", () => hireWinOpen, () => closeHireWindow(), () => openHireWindow],
  [
    "raid",
    () => raidWinOpen,
    () => closeRaidWindow(),
    () => {
      const at = raidWinAt;
      return () => openRaidWindow(at?.x, at?.y);
    },
  ],
  ["buy", () => buyWinOpen, () => closeBuyWindow(), () => openBuyWindow],
  [
    "bin",
    () => binWinOpen,
    () => closeBinWindow(),
    () => {
      const at = binWinAt;
      return () => at && openBinWindow(at.x, at.y);
    },
  ],
  [
    "dossier",
    () => dossierOpen,
    () => closeDossier(),
    () => {
      const at = dossierAt;
      return () => openDossier(at);
    },
  ],
  ["wiki", () => wikiOpen, () => closeWikiWindow(), () => openWikiDoor],
  ["settings", () => setWinOpen, () => closeSetWindow(), () => openSetWindow],
];

// Окно модальное, значит второго рядом не бывает. До §12.120 столкнуться им
// было негде — в каждое вёл свой вход, — а теперь в окно ведёт ещё и тикер, и
// клик по нему из открытого «Склада» положил бы «Найм» поверх него. Закрываем
// соседей, а не запрещаем открытие: игрок нажал именно то, что хотел увидеть.
//
// ⚠️ **Экран коробка не закрывает** (§12.308): штаб — место, а не окно, и «Найм»
// встаёт поверх него. Закрыв коробку, игрок возвращается к тому же отряду и той
// же прокрутке. Заменить экран может только другой экран; лежат они по порядку
// DOM (`#raidwin` раньше коробок), отдельного `z-index` им не нужно.
function closeOtherWindows(keep) {
  // Уход дверью — не возврат: иначе закрытый здесь справочник открыл бы окно,
  // из которого пришёл, рядом с тем, что открывают сейчас.
  if (keep !== "wiki") wikiBack = null;
  closeSlotPop();
  // Дверь в окно — такой же «другой пункт меню», как соседний раздел: открывая
  // «Склад» или штаб, игрок ушёл из разметки, и держать инструмент в руке под
  // модалом незачем — карта под ним всё равно не отвечает. Кладём его тем же
  // `selectCursor`, что и `openOnly`: плашка режима уходит вместе с ним.
  if (openSection === "Постройка") openOnly(null);
  else if (mode !== "cursor") selectCursor();
  for (const [key, , close] of WINDOWS) {
    if (key !== keep && (SCREENS.has(keep) || !SCREENS.has(key))) close();
  }
}

/// Верхнее из открытых окон: коробка, если она есть, иначе экран под ней.
function topWindow() {
  const open = WINDOWS.filter(([, isOpen]) => isOpen());
  return open.find(([key]) => !SCREENS.has(key)) ?? open[0];
}

/// Закрыть открытое окно, если оно есть. Вернёт `true`, если закрыли, — по
/// этому признаку Escape решает, съел он нажатие или пропускает дальше.
function closeAnyWindow() {
  const open = topWindow();
  if (!open) return false;
  play("close");
  open[2]();
  return true;
}

/// «База»: снять всё разом, экран включительно (§12.308).
function closeAllWindows() {
  if (!topWindow()) return;
  play("close");
  wikiBack = null;
  for (const [, , close] of WINDOWS) close();
}

// Экраны (§12.301): окно, которое занимает всё под шапкой, а не стоит коробкой
// поверх карты. Экран один — штаб: полный экран ему нужен ради карты.
// Реестры («Ресурсы», «Наука», «Найм», «Покупка», «Личные дела») побывали
// экранами и вернулись коробками: показать на весь экран им нечего, и
// растянутый короткий список читался пустотой. Коробки встают под шапку и
// правее рейки дверей, как и экран. Пауза у обоих та же (§12.254), а скорость в
// шапке остаётся под рукой. Экран — ключ `WINDOWS` в этом списке, а не второй
// реестр окон.
const SCREENS = new Set(["raid"]);
const screenBarEl = document.getElementById("screenbar");

// Рейка дверей (§12.301, §12.311) — **постоянная**, у левого края, и на базе, и на
// экране. Двери живут в ней **сами**, а не копиями: узел у двери один, его
// строит `buildToolbar`, ворота у него те же (`syncDoors`, §12.151, §12.211,
// §12.275), метка новостей та же (`syncNewsMarks`, §12.120). До этого полоса
// стояла только над экраном и каждым кадром повторяла видимость, `.off`,
// метку и подсказку у дверей тулбара — второй узел на дверь ради одного ряда.
// Своя кнопка одна — «База»: она закрывает открытое окно (как Escape) и
// горит, пока окна с дверью нет. Тулбар остался инструментом карты: постройка, правила, звук,
// свет, партия.
let screenTabs = [];
let baseTab = null;
function buildScreenBar() {
  if (!screenBarEl) return;
  screenBarEl.innerHTML = "";
  // «База» — то, куда возвращает Escape (§12.451): снимает и окна, и
  // раскрытую панель «Построек» или «Приказов».
  baseTab = mkTool(doorHtml("base", "База"), () => {
    closeAllWindows();
    openOnly(null);
  });
  liveTitle(baseTab, "Карта базы: стройка и коты (Escape — назад сюда)");
  screenBarEl.appendChild(baseTab);
  screenTabs = [
    ["build", buildDoor],
    ["orders", ordersDoor],
    ["raid", raidDoor],
    ["stock", stockDoor],
    ["sci", sciDoor],
    ["hire", hireDoor],
    ["buy", buyDoor],
    ["dossier", filesDoor],
    ["wiki", wikiDoor],
    ["settings", setDoor],
  ]
    .filter(([, door]) => door)
    .map(([key, door]) => {
      screenBarEl.appendChild(door);
      return { key, door };
    });
  // Подписи у дверей раскрываются и сворачиваются до глифов; выбор помнит
  // `localStorage` (`sp-rail`), как вид 3/4. Это осмотр, мир не меняет.
  const fold = document.createElement("button");
  fold.className = "tool rail-fold";
  const paint = () => {
    const wide = document.body.classList.contains("rail-wide");
    fold.innerHTML = `<span class="rail-fold-mark">${wide ? "⇤" : "⇥"}</span><span class="door-label">Свернуть</span>`;
    liveTitle(fold, wide ? "Свернуть до значков" : "Показать подписи");
  };
  fold.addEventListener("click", () => {
    const wide = document.body.classList.toggle("rail-wide");
    localStorage.setItem(RAIL_KEY, wide ? "wide" : "narrow");
    paint();
    layout();
  });
  document.body.classList.toggle(
    "rail-wide",
    localStorage.getItem(RAIL_KEY) !== "narrow",
  );
  paint();
  screenBarEl.appendChild(fold);
}
const RAIL_KEY = "sp-rail";

// Рейка видна и рядом с окнами (они встают правее неё), поэтому подсвечена дверь
// открытого окна — экрана или коробки; окна с дверью нет — «База». Пишем
// только на изменении: дверь живёт всю партию, и класс, переставленный
// каждым кадром, сбросил бы ей наведённую подсказку (§12.125).
function syncScreenBar() {
  if (!baseTab) return;
  const open = topWindow()?.[0];
  // У «Ящика» двери нет: под ним горит штаб, если игрок пришёл из него.
  // Окна нет — горит дверь раскрытой панели (§12.451), а «База» только когда
  // нет ни того, ни другого.
  const lit = screenTabs.some(({ key }) => key === open)
    ? open
    : raidWinOpen
      ? "raid"
      : openSection === "Постройка"
        ? "build"
        : openSection === "Приказы"
          ? "orders"
          : null;
  if (baseTab.classList.contains("active") !== !lit) {
    baseTab.classList.toggle("active", !lit);
  }
  for (const { key, door } of screenTabs) {
    if (door.classList.contains("active") !== (key === lit)) {
      door.classList.toggle("active", key === lit);
    }
  }
}

function openStockWindow() {
  if (stockWinOpen) return;
  closeOtherWindows("stock");
  stockWinOpen = true;
  buildStockWindow();
  syncStockWindow();
  stockWinEl.hidden = false;
}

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

function closeStockWindow() {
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

// Стороны, которые вообще торгуют этим предметом. Из палитры, а не из снапшота:
// окно может открыться раньше первого курса, а прайс — контент (см. `costChips`,
// `prices` приезжает `Map`).
// Уникальный продукт (§12.416): его добывают коты базы, а снаружи только
// берут — строки покупки у него нет ни в окне, ни в ленте. Флаг контента из
// палитры, как и сам прайс (`sidesOf`); `quote` в ядре отказывает по нему же.
function sellOnly(item) {
  return !!(meta.items ?? [])[item]?.unique;
}

function sidesOf(item) {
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

// Набор `{ предмет: сколько }` из рулсета — списком имён. Приезжает `Map`
// (см. шапку протокола), и `Object.keys` на нём молча вернёт пусто.
function itemsIn(set) {
  return set instanceof Map ? [...set.keys()] : Object.keys(set ?? {});
}

// Тот же набор парами: сколько чего. Форма одна на обоих потребителей —
// наборы `{имя: сколько}` приезжают из воркера как `Map`, и `Object.entries`
// на них молча вернёт пусто.
function pairsIn(set) {
  return set instanceof Map ? [...set.entries()] : Object.entries(set ?? {});
}

// Сколько каждого предмета **уже делается** — «+3» оранжевым рядом с запасом
// (§12.107). Строка сводки в шапке окна на этот вопрос отвечала, но её не
// читают: игрок смотрит на число склада, а не на заголовок, и заказывал одно и
// то же по второму разу. Число поэтому стоит там же, где запас, той же
// идиомой, что серое «валяется» (§12.53).
//
// Считается по тому же снимку заказов, что и сама сводка (`crafting`), — то
// есть второго источника у него нет. Разбор идёт наравне с производством: на
// склад ляжет его выход, а чем он назван в сводке, к числу отношения не имеет.
function incomingByItem(snap) {
  const out = new Map();
  const items = meta.items ?? [];
  for (const c of snap?.crafting ?? []) {
    if (c.left <= 0) continue;
    const r = (meta.recipes ?? [])[c.def];
    if (!r) continue;
    for (const [id, n] of pairsIn(r.gives)) {
      const i = items.findIndex((it) => it.id === id);
      if (i < 0) continue;
      out.set(i, (out.get(i) ?? 0) + n * c.left);
    }
  }
  return out;
}

// Зеркало предыдущего: сколько каждого предмета **расписано открытым заказам** —
// серебряное «−N» рядом с запасом (§12.128). Разбор попал сюда наравне с
// производством: у обоих это вход заказа, и уезжает он со склада одинаково.
//
// ⚠️ Мгновенного списания у заказа **нет** (§12.102): материал возят ногами, и
// запас падает ходками, а не в момент клика. Поэтому число и названо
// «расписано», а не «списано»: оно отвечает на «сколько из этого уже не моё»,
// и убывает по мере того, как лом доезжает до станка.
//
// Считает его **ядро** (`CraftSnap::owed`) тем же `craft_missing`, каким подвоз
// решает, что нести: цена рецепта и уже завезённое живут там, и второй
// экземпляр вычитания в JS обещал бы не то, что уедет со склада.
function owedByItem(snap) {
  const out = new Map();
  for (const c of snap?.crafting ?? []) {
    for (const n of c.owed ?? []) {
      if (n.left <= 0) continue;
      out.set(n.item, (out.get(n.item) ?? 0) + n.left);
    }
  }
  return out;
}

// Рецепты, которые дают этот предмет. Обычно один; двух хватает, чтобы порог
// нельзя было повесить на предмет, — на этом и стоит §12.65.
//
// **Разборы сюда не попадают** (§12.114): их кнопка стоит в строке того, что
// разбирают, а не того, что выходит. Источников одного сырья бывает много, и
// строка выхода иначе стала бы столбиком одинаковых «Произвести», названных не
// тем словом, каким игрок про них думает.
function recipesGiving(item) {
  const id = (meta.items ?? [])[item]?.id;
  return (meta.recipes ?? [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !r.salvage && itemsIn(r.gives).includes(id));
}

// Разборы, которые **съедают** этот предмет (§12.114). Зеркало `recipesGiving`,
// и адресуется входом: решение игрока звучит «разобрать комбинезон», а не
// «получить ткань».
function salvageOf(item) {
  const id = (meta.items ?? [])[item]?.id;
  return (meta.recipes ?? [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.salvage && itemsIn(r.cost).includes(id));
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

// Как назвать заказ в сводке — **тем же правилом, что и строка предмета**
// (§12.100): имя рецепта пишется, только когда рецептов на предмет больше
// одного, иначе оно повторяет то, подо чем стоит. Предмет у рецепта берём
// первый по палитре: строка окна — это предмет, и сводка обязана указывать на
// ту же строку.
function craftLabel(def) {
  const r = (meta.recipes ?? [])[def];
  // Разбор адресуется **входом** (§12.114), и сводка обязана называть его так
  // же: укажи она на выход, игрок пойдёт искать кнопку в строке, где её нет.
  const side = r?.salvage ? itemsIn(r.cost) : itemsIn(r?.gives);
  const item = (meta.items ?? []).findIndex((it) => side.includes(it.id));
  if (item < 0) return r?.label || r?.id || "Заказ";
  const many = r?.salvage
    ? salvageOf(item).length > 1
    : recipesGiving(item).length > 1;
  return many
    ? r?.label || r?.id || "Заказ"
    : (meta.items ?? [])[item].label || (meta.items ?? [])[item].id;
}

function syncStockWindow() {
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

function openRaidWindow(x, y, pick = null) {
  closeOtherWindows("raid");
  raidWinOpen = true;
  // Кот на базе один и свободен — он и выбран (§12.373): выбирать не из кого,
  // и лишний клик перед первой же вылазкой был бы чистой формальностью.
  const solo = soloFreeCat();
  soloSeen = solo;
  if (pick == null && solo) pick = [solo];
  // Отряд дома один и других не бывает — он и выбран (§12.390), если только
  // окно не открыто на чём-то другом (клик по шлюзу, строка отряда).
  const squad = soloFreeSquad();
  soloSquadSeen = squad;
  awayTeams = null;
  if (pick == null && x == null && squad) {
    [x, y] = squad.split(",").map(Number);
  }
  // Кого клик по шлюзу привёл к «Пошарить рядом» (§12.349): они уже отмечены,
  // и окно открывается сразу на окрестностях.
  nearbyPick = new Set(pick ?? []);
  if (pick != null) {
    mapPick = -1;
    mapSpot = -1;
  }
  mapHome = false;
  syncNearbyPick();
  raidHome = pick != null;
  // Адресата дверь тулбара не называет: узел выбирает вид — первый свободный,
  // иначе первый по порядку `nodes` (§12.66), — а отряды листаются вкладками
  // внутри окна. Клик по строке новости и по вкладке узел называет сам.
  raidWinAt = x == null ? null : { x, y };
  raidUi = null;
  raidSeenDefs.clear();
  renderRaidWindow();
  // Метку гасим **при закрытии**, а не здесь, — ровно как реестры (§12.120):
  // пока окно открыто, группа «Только что открылись» и есть весь ответ на «что
  // нового», и стереть её тем же кликом, которым игрок пошёл смотреть, значит
  // не показать ничего. У штаба это резало сильнее прочих: сюда заходят после
  // каждой вылазки, то есть ровно в тот тик, когда выросшая известность или
  // репутация открыли новый заказ, — тикер гас, а карточка ничем не отличалась
  // от соседних.
}

// «Пошарить рядом» (§12.349): кого игрок отметил идти. Живёт, пока открыт
// штаб; отмечать можно только свободных — список приходит из ядра.
// Клетка-заглушка прогноза «Пошарить» — та же, что в ядре (`NEARBY_AT`).
const NEARBY_X = -1000;
const NEARBY_Y = -1000;
let nearbyPick = new Set();
// Отряды, добавленные к выбранному в одну вылазку (§12.469): ключи «x,y».
// Живут вместе с выбором отряда — смена выбора их снимает.
const squadJoin = new Set();
// Единственный кот базы, если он свободен (§12.373): в списке штаба больше
// никого нет — ни в отрядах, ни на вылазке, ни в плену. Иначе `null`.
function soloFreeCat() {
  const all = lastSnap?.entities ?? [];
  const free = lastSnap?.free ?? [];
  return all.length === 1 && free.length === 1 && free[0] === all[0].id
    ? free[0]
    : null;
}
// Единственный отряд дома, и никого больше выбирать не из кого (§12.390):
// ни другого отряда дома, ни свободного кота на базе. Ключ — клетка стола,
// а не узел: узлы снимка пересоздаются каждым кадром.
function soloFreeSquad() {
  // Отряд правила не в счёт (§12.438): он не выбирается.
  const home = nodes.filter((n) => !n.busy && !squadRuled(n));
  if (home.length !== 1) return null;
  return anyLooseCat() ? null : `${home[0].x},${home[0].y}`;
}
// Каким `soloFreeSquad` был в прошлый раз — по той же причине, что `soloSeen`.
let soloSquadSeen = null;
// Отряды смешанной вылазки, на ведущем которой стоит выбор (§12.505): ключи
// «x,y», ведущий первым. Пока вылазка в деле, её блок рисует ведущего первым,
// а дома отряды стоят порядком `nodes` — и выбор, переживший возвращение,
// оказывался на отряде, который вдруг съехал вниз. На возвращении выбор
// переходит к верхнему из вернувшихся.
let awayTeams = null;
function settleReturnedPick() {
  const at = raidHome ? null : raidWinAt && nodeAt(raidWinAt.x, raidWinAt.y);
  if (!at) {
    awayTeams = null;
    return;
  }
  if (at.busy) {
    const m = missionsOut.find((m) => missionHolds(m, at.x, at.y));
    awayTeams =
      m && (m.joined ?? []).length
        ? [[m.x, m.y], ...m.joined].map(([x, y]) => `${x},${y}`)
        : null;
    return;
  }
  const teams = awayTeams;
  awayTeams = null;
  if (!teams?.includes(`${at.x},${at.y}`)) return;
  const top = nodes.find(
    (n) => !n.busy && !squadRuled(n) && teams.includes(`${n.x},${n.y}`),
  );
  if (top) raidWinAt = { x: top.x, y: top.y };
}
// Кот ушёл в отряд (§12.412): `{id, x, y, tick}` — чего ждём от ядра. Когда
// кот встал в состав или радистом и свободных на базе не осталось, этот
// отряд выбирается: отмечать больше некого, а идти теперь ему. Команда могла
// не пройти — тогда ожидание гаснет само через пару секунд мира.
// `x`/`y` пусты — ждём любой отряд (новый, §12.504: ключ его виду заранее не
// известен); `fresh` — это новый отряд: выбрать его в любом случае и открыть
// правку с полем имени (`renameDue`).
let joinFocus = null;
function focusOnJoin(id, x, y, fresh = false) {
  joinFocus = { id, x, y, fresh, tick: lastSnap?.tick ?? 0 };
}
// Отряд, у которого после отрисовки открыть поле имени (§12.504).
let renameDue = null;
// Есть ли на базе кот без отряда — то же выражение, что в `soloFreeSquad`.
function anyLooseCat() {
  return (lastSnap?.entities ?? []).some(
    (e) =>
      !e.away &&
      !(e.crew_x !== -1) &&
      !(e.post_x !== -1 && nodeAt(e.post_x, e.post_y)),
  );
}
function applyJoinFocus() {
  const f = joinFocus;
  if (!f || !lastSnap) return;
  const e = (lastSnap.entities ?? []).find((u) => u.id === f.id);
  const joined =
    e &&
    (f.x == null
      ? e.crew_x !== -1
      : (e.crew_x === f.x && e.crew_y === f.y) ||
        (e.post_x === f.x && e.post_y === f.y));
  if (!joined) {
    if ((lastSnap.tick ?? 0) > f.tick + 30) joinFocus = null;
    return;
  }
  joinFocus = null;
  if (f.x == null) {
    f.x = e.crew_x;
    f.y = e.crew_y;
  }
  const n = nodeAt(f.x, f.y);
  if (!n || squadRuled(n)) return;
  if (f.fresh) {
    crewEdit = `${f.x},${f.y}`;
    renameDue = { x: f.x, y: f.y };
  } else if (anyLooseCat()) return;
  raidWinAt = { x: f.x, y: f.y };
  raidHome = false;
  nearbyPick.clear();
  squadJoin.clear();
  syncNearbyPick();
}
// Каким `soloFreeCat` был в прошлый раз: автовыбор срабатывает на **смене**
// (окно открылось, кот вернулся с вылазки), а не каждым кадром, — иначе
// снятую игроком отметку тут же ставило бы обратно.
let soloSeen = null;
// Держит ли вылазка этот стол (§12.364): ведущий или присоединённый — то же
// выражение, что `Mission::holds` в ядре.
function missionHolds(m, x, y) {
  return (
    (m.x === x && m.y === y) ||
    (m.joined ?? []).some(([jx, jy]) => jx === x && jy === y)
  );
}
// Отмеченных ядро должно знать: прогноз карточки «Пошарить» оно считает тем
// же `NodeSnap`, что у отряда, — по этим котам. Мир это не меняет.
function syncNearbyPick() {
  worker.postMessage({ type: "setNearbyPick", units: [...nearbyPick] });
}
// Какие отряды выбраны в смесь (§12.469) — для прогноза `combo`; шлём только
// на изменении: окно рисуется каждым снимком.
let squadPickSent = "";
function syncSquadPick(cells) {
  const key = cells.join(",");
  if (key === squadPickSent) return;
  squadPickSent = key;
  worker.postMessage({ type: "setSquadPick", cells });
}
// Штаб смотрит на окрестности (§12.349): вход — значок базы на карте, вкладка
// «Окрестности» и клик свободным котом по шлюзу. Пока столов нет, окно
// другим и не бывает.
let raidHome = false;
// Отряд, чей состав правят (§12.359): ключ стола «x,y» или `null`. Только в
// этом режиме у строк есть «+» и «−» и открывается слот радиста; вне его клик
// по коту — осмотр или отметка, мир он не меняет. Режим живёт, пока этот
// отряд выбран и дома: смена выбора, отметка свободного, уход отряда и
// закрытие штаба снимают его сами (`renderRaidWindow`).
let crewEdit = null;
// Куда идти за правкой — словом в подсказках вне режима.
const EDIT_HINT = "Изменить состав — карандаш в шапке отряда";
function crewEditing(x, y) {
  return crewEdit === `${x},${y}`;
}
// На карте выбрана База (§12.355). Отдельно от `raidHome` («отряд не выбран»):
// раньше одно значило другое, и выбор отряда молча уводил карту с Базы.
let mapHome = false;
// База на карте — одно выражение на подсветку, подпись и колонку заказов.
function atHome() {
  return mapPick < 0 && mapSpot < 0 && (raidHome || mapHome);
}

// Прогноз «Окрестностей» в форме узла отряда (§12.349): ядро считает его тем
// же `NodeSnap` по отмеченным свободным котам, клетка — заглушка.
function outskirtsNode() {
  return {
    ...(lastSnap?.outskirts ?? {}),
    x: NEARBY_X,
    y: NEARBY_Y,
    name: "Окрестности",
    nearby: true,
    auto: -1,
  };
}

// Правка имени отряда (§12.300): поле на месте имени в шапке штаба, дословно
// подпись порога (`startNumEdit`, §12.92). Конец набора называет игрок —
// Enter или уход из поля, — и имя уходит командой один раз. Ворота имени
// считает ядро: ответ `renamed` приезжает тегом, и отказ называется словом
// под полем, а набранное остаётся в нём (§12.53) — правка не закрывается
// молча, пока имя не принято или игрок не отказался сам (Escape).
let squadEdit = null;

const SQUAD_NAME_WHY = {
  long: () => `не длиннее ${meta?.squad_name_max ?? 0} знаков`,
  taken: () => "так уже зовут другой отряд",
  numbered: () => "номер — не имя: «Отряд N» занят за отрядами",
  nonode: () => "отряда здесь больше нет",
};

function startSquadRename(x, y, text = null, why = "") {
  const node = nodeAt(x, y);
  if (!raidUi || !node) return;
  endSquadRename(false);
  const input = document.createElement("input");
  input.className = "squad-input";
  input.type = "text";
  input.maxLength = meta?.squad_name_max ?? 0;
  // Номерное имя не предлагаем править: поле начинается пустым, и пустое
  // имя — это и есть номер.
  input.value = text ?? (node.named ? node.name : "");
  input.placeholder = node.name;
  // Поле встаёт поверх имени в карточке отряда (§12.359), соседом кнопки-шапки
  // в `.squad-head`: внутрь кнопки поле класть нельзя. Место меряем у самого
  // имени, а не переписываем отступы шапки числами.
  const head = raidUi.crewEls.get(`shead:sq${x},${y}`);
  const name = head?.querySelector(".squad-title");
  if (!head || !name) return;
  const hr = head.getBoundingClientRect();
  const nr = name.getBoundingClientRect();
  input.style.left = `${nr.left - hr.left}px`;
  input.style.top = `${nr.top - hr.top - 2}px`;
  input.style.width = `${Math.max(120, hr.right - nr.left - 96)}px`;
  head.classList.add("renaming");
  const extra = [input];
  if (why) {
    const w = document.createElement("span");
    w.className = "squad-why";
    w.textContent = SQUAD_NAME_WHY[why]?.() ?? why;
    w.style.left = input.style.left;
    w.style.top = `${nr.bottom - hr.top + 2}px`;
    extra.push(w);
  }
  for (const n of extra) head.appendChild(n);
  squadEdit = { x, y, input, extra, head };
  // Клавиши игры висят на окне (пробел — пауза, цифры — скорость), и имя
  // «Отряд 5» уводило бы игру в ×5 — гасим их у самого поля.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") endSquadRename(true);
    else if (e.key === "Escape") endSquadRename(false);
  });
  input.addEventListener("blur", () => endSquadRename(true));
  input.focus();
  input.select();
}

// Закончить правку: `commit` — отправить набранное, иначе бросить. Шапку
// вернёт ближайший снимок.
function endSquadRename(commit) {
  if (!squadEdit) return;
  const { x, y, input, extra, head } = squadEdit;
  squadEdit = null;
  const name = input.value;
  for (const n of extra) n.remove();
  head.classList.remove("renaming");
  if (commit) sendAction({ type: "renameSquad", x, y, name });
}

// Ответ ядра на переименование. Отказ возвращает поле с набранным и причиной —
// только если штаб всё ещё открыт на этом отряде.
function onSquadRenamed(m) {
  if (!m.why) return;
  if (!raidWinOpen || raidWinAt?.x !== m.x || raidWinAt?.y !== m.y) return;
  startSquadRename(m.x, m.y, m.name, m.why);
}

function closeRaidWindow() {
  endSquadRename(true);
  // Закрыть штаб посреди доклада — тоже «выслушал» (§12.436): иначе время
  // осталось бы на паузе за закрытым окном. Вспышка базы дождётся входа.
  endHomeReport();
  // Гасим на закрытии: колонка заказов в штабе видна **всегда**, даже когда
  // отряд в поле, — значит визит и есть «посмотрел» (§12.120). Но с §12.243
  // колонка режется участком, и прочитанным идёт лишь то, что показывалось.
  readNews("raid", [...raidSeenDefs]);
  // Закрывшийся заказ карточкой не стоит (одноразовый после успеха, пропавший
  // участок), значит в `raidSeenDefs` не попадёт никогда, — и без этой строки
  // его новость висела бы непрочитанной вечно.
  markNewsSeen(
    newsPending("raid")
      .filter((n) => !n.opened)
      .map(newsKey),
  );
  // Автовылазка тоже видна целиком: тумблер «↻» появился в каждой карточке
  // заказа (§12.202). Правила «Склада» здесь не гасим — их игрок не видел.
  readNews("rule", ruleDefsAt("raid"));
  raidWinOpen = false;
  raidWinAt = null;
  crewEdit = null;
  if (slotPick?.host === "raid") slotPick = null;
  raidUi = null;
  siteMapFit?.disconnect();
  siteMapFit = null;
  raidWinEl.hidden = true;
  raidWinEl.innerHTML = "";
}

// ⚠️ **Окно строится один раз и дальше синхронизируется на месте** (§12.118) —
// идиома склада (§12.100), а не та, что была у штаба до неё.
//
// До §12.118 окно собиралось одной строкой и целиком присваивалось в
// `innerHTML` каждым снапшотом. С двумя-тремя заказами это сходило с рук, но
// колонка заказов **прокручивается**, и на длинном списке вылезло всё сразу:
//
// * `innerHTML` заменяет узлы вместе с их `scrollTop` — прокрутку отматывало в
//   ноль, а захват полосы мышью срывало;
// * пересозданная карточка съедает клик — третьи грабли §12.84: `mousedown`
//   пришёлся на одну кнопку, `mouseup` на другую, уже несуществующую, и `click`
//   браузер не выдаёт **вовсе**.
//
// Лечения «сравнить всю разметку и вернуть `scrollTop`» не хватило, и не могло
// хватить: сравнивалось **окно целиком**, а левая колонка меняется постоянно
// (коты спят, устают, идут, ранятся) — значит правую перестраивало чужое
// шевеление; да и позицию оно спасало, а клик нет.
//
// Поэтому разметка присваивается **мелкими кусками и только на изменении**
// (`setHtml`), а прокручиваемые колонки не заменяются никогда: у карточки
// заказа свой узел на весь срок окна, у строки состава — свой, и переставляются
// они **узлами**, как `orderWareRows` в складе.
//
// Смена вкладки узла — это открытие другого окна: там меняется всё, вплоть до
// `data-x`/`data-y` на кнопках, и пересборка каркаса законна.
function buildRaidWindow(key) {
  raidWinEl.innerHTML =
    '<div class="raidwin-box">' +
    '<div class="raidwin-top raidwin-bare">' +
    '<button class="tool raidwin-close" data-key="close">Закрыть</button>' +
    "</div>" +
    '<div class="raidwin-tabs" hidden></div>' +
    '<div class="raidwin-body">' +
    '<div class="raidwin-col raidwin-crew">' +
    // Столы и отряды (§12.469): стол — слот вылазки, отряд заводится кнопкой.
    '<div class="raidwin-tables">' +
    '<span class="tables-count"></span>' +
    '<button class="tool squad-new" data-key="squad-new"' +
    '>Новый отряд</button>' +
    "</div>" +
    // Заголовка «Кто идёт» у колонки нет (§12.333): сводка отряда под именем
    // отряда сама и есть ответ, а подпись над ней повторяла шапку окна.
    '<div class="raidwin-sum"></div>' +
    '<div class="crew-groups"></div>' +
    '<div class="nearby-crew" hidden></div>' +
    "</div>" +
    // Карта — средней колонкой, между составом и заказами (§12.199): она и есть
    // то, о чём заказ, и стоять ей полагается там, где на неё смотрят, решая.
    '<div class="raidwin-col raidwin-map" hidden>' +
    '<div class="raidwin-h">Карта</div>' +
    '<div class="map-holder"></div>' +
    '<div class="map-note"></div>' +
    '<div class="home-report" hidden></div>' +
    "</div>" +
    '<div class="raidwin-col raidwin-jobs">' +
    '<div class="raidwin-h">Миссии</div>' +
    '<div class="raid-nearby" hidden></div>' +
    '<div class="raid-rules"></div>' +
    '<div class="raid-cards"></div>' +
    "</div>" +
    "</div>" +
    '<div class="slot-pop" hidden></div>' +
    "</div>";
  const q = (sel) => raidWinEl.querySelector(sel);
  raidUi = {
    tables: q(".tables-count"),
    tablesRow: q(".raidwin-tables"),
    squadNew: q(".squad-new"),
    pop: q(".slot-pop"),
    at: key,
    tabs: q(".raidwin-tabs"),
    sum: q(".raidwin-sum"),
    crew: q(".crew-groups"),
    nearbyCrew: q(".nearby-crew"),
    rule: q(".raid-rules"),
    nearby: q(".raid-nearby"),
    cards: q(".raid-cards"),
    mapCol: q(".raidwin-map"),
    jobsCol: q(".raidwin-jobs"),
    report: q(".home-report"),
    mapParts: [
      q(".raidwin-map > .raidwin-h"),
      q(".map-holder"),
      q(".map-note"),
    ],
    note: q(".map-note"),
    // Узлы участков — по индексу. Строятся **вместе с каркасом**, то есть один
    // раз на открытие окна и на смену вкладки: граф от вкладки не зависит, но
    // пересобрать его в этот момент законно ровно потому же, почему законна
    // пересборка всего каркаса (§12.118).
    marks: buildSiteGraph(q(".map-holder")),
    // Ключ карточки — индекс заказа (или `busy` у идущей вылазки), ключ строки
    // состава — id кота: и то и другое переживает кадр, поэтому кнопка под
    // курсором остаётся той же кнопкой.
    cardEls: new Map(),
    crewEls: new Map(),
  };
  raidUi.mapCol.hidden = !raidUi.marks.length;
  raidUi.home = q(".map-home");
}

// Граф участков в SVG (§12.198, §12.199): кружок на участок, линия на соседство.
//
// Рисуется **один раз** и дальше только перекрашивается (`syncRaidMap`):
// пересобирай его каждым кадром, и клик по кружку умирал бы так же, как умирали
// кнопки в перерисовываемых панелях (§12.84).
//
// Координаты `at` — подача, а не механика (§12.198): расстояние между кружками
// ни на что не влияет, дорога до места — свойство заказа (`travel`).
// Цвет места и цвет отряда (§12.310). Только подача: ядро о них не знает, и
// запись в рулсете сменила бы отпечаток партии. Место без записи — нейтральное.
const SITE_TINT = {
  junkyard: "#e0a94f",
  rust_road: "#e58a4e",
  hangar_yard: "#e6cf5a",
  lair: "#e8626a",
  mines: "#b184e8",
  sump: "#5fc9b8",
  greenhouse: "#7fcf6e",
};
const SQUAD_TINT = ["#5fd8e6", "#e6cf5a", "#7fcf6e", "#e58ac0"];
const squadTint = (n) => SQUAD_TINT[(Math.max(1, n) - 1) % SQUAD_TINT.length];
// Свободные коты на карте (§12.366) — свой нейтральный цвет: в цвете первого
// отряда их плашка читалась «Отрядом 1».
const FREE_TINT = "#b8c0cc";

// Плашки вылазки на карте (§12.366): по одной на каждый отряд — ведущий, за
// ним взятые с собой (§12.364), — и одна на свободных котов числом (§12.349,
// §12.365). Свободные — те из состава, кто не приписан ни к одному из её столов.
function tripTags(m) {
  const squad = m.squad ?? [];
  if (m.solo)
    return [
      { tag: String(squad.length), tint: FREE_TINT, who: squad.join(", ") },
    ];
  const tags = [];
  const enlisted = new Set();
  for (const [x, y] of [[m.x, m.y], ...(m.joined ?? [])]) {
    const k = nodes.findIndex((o) => o.x === x && o.y === y);
    if (k < 0) continue;
    for (const id of nodes[k].crew ?? []) enlisted.add(id);
    tags.push({
      tag: String(k + 1),
      tint: squadTint(k + 1),
      who: nodes[k].name,
    });
  }
  const extra = squad.filter((id) => !enlisted.has(id));
  if (extra.length)
    tags.push({
      tag: String(extra.length),
      tint: FREE_TINT,
      who: extra.join(", "),
    });
  return tags;
}

// Ряд плашек (§12.366), по центру точки и вплотную: шаг 20 при ширине 18.
function tagsSvg(tags) {
  return tags
    .map(
      (t, i) =>
        `<g class="squad-tag" transform="translate(${(i - (tags.length - 1) / 2) * 20},0)"` +
        ` style="--squad:${t.tint}"><rect x="-9" y="-9" width="18" height="18" rx="4"/>` +
        `<text y="4">${esc(t.tag)}</text></g>`,
    )
    .join("");
}

// Гекс карты штаба (§12.491) — точка полотна в единицах шага: осевые `[q, r]`,
// «вершиной вверх», сосед `[1, 0]` справа, `[0, 1]` снизу-справа.
const hexXY = (c) => [c[0] + c[1] / 2, (c[1] * Math.sqrt(3)) / 2];
// Шаги между гексами — только для колец дальности: дорогу считает ядро.
const hexDistance = (a, b) => {
  const [dq, dr] = [a[0] - b[0], a[1] - b[1]];
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
};
// Плавная кривая по ломаной (Чайкин) с сохранёнными концами. Результат — та же
// ломаная, только густая: `pointAlong` и пунктир едут по ней без второй арифметики.
function smoothTrail(line) {
  let out = line;
  for (let pass = 0; pass < 4 && out.length > 2; pass++) {
    const next = [out[0]];
    for (let k = 0; k < out.length - 1; k++) {
      const [a, b] = [out[k], out[k + 1]];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}
const siteName = (label, y) => {
  const w = label.length * 7 + 12;
  return (
    `<rect class="map-plate" x="${-w / 2}" y="${y - 13}" width="${w}" height="18" rx="3"/>` +
    `<text class="map-name" y="${y}">${esc(label)}</text>`
  );
};

// Шестигранник острым углом вверх и глиф места в нём (§12.310).
function siteHex(r) {
  const pts = Array.from({ length: 6 }, (_, k) => {
    const a = (Math.PI / 3) * k - Math.PI / 2;
    return `${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}`;
  });
  return `M${pts.join(" L")} Z`;
}
function siteGlyph(id, size) {
  const d = SITE_GLYPHS[id];
  const k = size / 24;
  return d
    ? `<path class="map-glyph" transform="translate(${-size / 2},${-size / 2}) scale(${k})" d="${d}"/>`
    : "";
}

function buildSiteGraph(holder) {
  const all = meta?.sites ?? [];
  if (!holder || !all.length) return [];
  // Карта на гексах (§12.491): `home`, `at` и `road` — осевые координаты
  // `[q, r]`, а дорогу по ним считает ядро (`Ruleset::lay_roads`). Вид только
  // переводит гекс в точку полотна: шаг между центрами соседей — единица, то
  // есть `pace` пути в один конец. Рамка полотна — по всем гексам карты.
  const home = hexXY(meta?.outskirts?.home ?? [0, 0]);
  const at = (s) => hexXY(s.at ?? [0, 0]);
  const pts = [
    home,
    ...all.flatMap((s) => [at(s), ...(s.road ?? []).map(hexXY)]),
  ];
  const minX = Math.min(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  const w = (Math.max(...pts.map((p) => p[0])) - minX) * SITE_STEP + SITE_R * 6;
  const h = (Math.max(...pts.map((p) => p[1])) - minY) * SITE_STEP + SITE_R * 6;
  const P = (p) => [
    (p[0] - minX) * SITE_STEP + SITE_R * 3,
    (p[1] - minY) * SITE_STEP + SITE_R * 3,
  ];
  const px = (i) => P(at(all[i]))[0];
  const py = (i) => P(at(all[i]))[1];
  // Путь отряда — **те самые гексы**, по которым ядро посчитало срок
  // (`route`: от базы до `at` и дальше вдоль дороги), через их центры.
  // Назад отряд идёт им же, поэтому одного списка точек хватает на обе стадии.
  // Сглаживание только скругляет углы: значок стоит на доле пути (`way`), и
  // срок от формы кривой не зависит.
  const routeOf = (s) =>
    (s.route?.length
      ? s.route
      : [meta?.outskirts?.home ?? [0, 0], s.at ?? [0, 0]]
    )
      .map(hexXY)
      .map(P);
  const roadLines = all.map((s) => {
    const r = routeOf(s);
    const n = (s.road ?? []).length;
    return n ? smoothTrail(r.slice(r.length - n - 1)) : [];
  });
  siteApproaches = all.map((s) => {
    const r = routeOf(s);
    return smoothTrail(r.slice(0, r.length - (s.road ?? []).length));
  });
  siteSpots = all.map((_, i) => [px(i), py(i)]);
  siteTrails = all.map((_, i) => [
    ...siteApproaches[i],
    ...roadLines[i].slice(1),
  ]);
  const [hx, hy] = P(home);
  siteHome = [hx, hy];
  siteHexPx = (c) => P(hexXY(c));
  const roads = all
    .map((_, i) =>
      roadLines[i].length
        ? `<polyline class="map-road" data-site="${i}" points="${roadLines[i].map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}"/>`
        : "",
    )
    .join("");

  // Поле карты — гексами масштаба (§12.301, §12.491): шаг между центрами
  // соседних гексов — единица полотна, то есть `pace` тиков пути в один конец
  // (§12.292), и база стоит в центре гекса. Это не подача: дорогу до участка
  // ядро считает шагами по этим самым гексам (`lay_roads`), так что гексы
  // можно считать глазами — «до Логова два гекса, 120 туда и обратно» — и
  // путь отряда идёт через их центры. Ориентация «вершиной вверх» — та же,
  // что у значков участков (`siteHex`).
  const pace = meta?.outskirts?.pace ?? 0;
  // Плитка узора — два ряда гексов: ширина шаг, высота √3 шага. Гексы,
  // задевающие плитку, рисуются целиком — лишнее режет сам узор, а ребро на
  // шве плитки рисуют обе соседние, и обрезанных половин линии не остаётся.
  const hexR = SITE_STEP / Math.sqrt(3);
  const hexTile = hexR * 3;
  const hexCells = [
    [0, 0],
    [SITE_STEP, 0],
    [-SITE_STEP / 2, hexR * 1.5],
    [SITE_STEP / 2, hexR * 1.5],
    [SITE_STEP * 1.5, hexR * 1.5],
    [0, hexTile],
    [SITE_STEP, hexTile],
  ];
  const field =
    `<defs><pattern id="map-grid" width="${SITE_STEP}" height="${hexTile.toFixed(2)}" ` +
    `patternUnits="userSpaceOnUse" x="${hx}" y="${hy}">` +
    hexCells
      .map(
        ([x, y]) =>
          `<path class="map-gridline" transform="translate(${x.toFixed(2)},${y.toFixed(2)})" d="${siteHex(hexR)}"/>`,
      )
      .join("") +
    `</pattern></defs>` +
    `<rect class="map-field" width="${w}" height="${h}" rx="10"/>` +
    // Местность — между полем и сеткой (§12.305): клетки масштаба читаются поверх.
    `<image class="map-terrain" href="${terrainTexture(SITE_LAND, SITE_LAND)}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" pointer-events="none"/>` +
    `<rect class="map-field-grid" width="${w}" height="${h}" rx="10" fill="url(#map-grid)"/>` +
    (pace > 0
      ? `<text class="map-scale" x="10" y="${h - 10}">гекс и кольцо — ${pace} пути в один конец</text>`
      : "");
  // Кольца вокруг базы — та же мера, что и гексы (§12.310, §12.491): кольцо k —
  // все гексы в k шагах от базы, то есть шестиугольник углами по шести осям.
  // Участок на втором кольце — в двух шагах пути от базы, ровно.
  const homeHex = meta?.outskirts?.home ?? [0, 0];
  const far = Math.max(
    ...all.flatMap((s) =>
      [s.at ?? [0, 0], ...(s.road ?? [])].map((c) => hexDistance(homeHex, c)),
    ),
  );
  const ringHex = (r) =>
    "M" +
    Array.from({ length: 6 }, (_, k) => {
      const a = (Math.PI / 3) * k;
      return `${(hx + Math.cos(a) * r).toFixed(1)} ${(hy + Math.sin(a) * r).toFixed(1)}`;
    }).join(" L") +
    " Z";
  const rings = Array.from(
    { length: far + 1 },
    (_, k) => `<path class="map-range" d="${ringHex((k + 1) * SITE_STEP)}"/>`,
  ).join("");
  holder.innerHTML =
    `<svg class="map-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">` +
    field +
    rings +
    `<defs><pattern id="map-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<line class="map-hatch-line" x1="0" y1="0" x2="0" y2="9"/></pattern></defs>` +
    // Область очагов (§12.494) — гексами под пятнами: пятно говорит, где
    // источник и какой он ступени, область — докуда он дотянулся.
    `<path class="map-area" d=""/>` +
    // Куда дойдёт выбранный отряд снаружи (§12.498): клик — «иди сюда».
    `<g class="map-reach"></g>` +
    // Красные гексы — цели зачистки (§12.495): над областью, под кружками.
    `<g class="map-cells"></g>` +
    // Пятна — под дорогами и кружками (§12.305): заражение лежит на местности.
    all
      .map(
        (_, i) =>
          `<path class="map-blight" transform="translate(${px(i)},${py(i)})" style="display:none"/>`,
      )
      .join("") +
    roads +
    // Куда расползётся очаг (§12.437): над дорогами, под кружками.
    `<defs><marker id="map-spread-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
    `<path class="map-spread-head" d="M0 0 L10 5 L0 10 Z"/></marker></defs>` +
    `<g class="map-spreads"></g>` +
    `<g class="map-home" transform="translate(${hx},${hy})">` +
    `<path class="map-home-halo" d="${siteHex(SITE_R * 1.75)}"/>` +
    `<path class="map-hex" d="${siteHex(SITE_R * 1.4)}"/>` +
    siteGlyph("home", SITE_R * 1.3) +
    siteName("База", SITE_R * 1.75 + 16) +
    // До осмотра входа база — силуэт «?» (§12.422), как неразведанный участок.
    `<text class="map-fog-mark" y="6">?</text>` +
    `<path class="map-home-flash" d="${siteHex(SITE_R * 1.4)}"/>` +
    `</g>` +
    all
      .map(
        (s, i) =>
          `<g class="map-site" data-site="${i}" style="--tint:${SITE_TINT[s.id] ?? "#aee1e1"}" transform="translate(${px(i)},${py(i)})">` +
          `<path class="map-halo" d="${siteHex(SITE_R * 1.3)}"/>` +
          `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
          `<path class="map-ring" d="${siteHex(SITE_R)}"/>` +
          siteGlyph(s.id, SITE_R * 1.05) +
          `<g class="map-count" transform="translate(${SITE_R * 0.8},${SITE_R * 0.62})" style="display:none">` +
          `<circle r="9"/><text class="map-stage" y="4"></text></g>` +
          siteName(s.label || s.id, SITE_R + 22) +
          // Неразведанный участок (§12.320) — знак вопроса вместо глифа и имени.
          `<text class="map-fog-mark" y="6">?</text>` +
          `<g class="map-claim" transform="translate(${SITE_R * 0.95},${-SITE_R * 0.95})" style="display:none"></g>` +
          `<g class="map-rule rule-tag" transform="translate(${-SITE_R * 0.95},${-SITE_R * 0.95})" style="display:none">` +
          `<rect y="-9" height="18" rx="4"/><text y="4"></text></g>` +
          "</g>",
      )
      .join("") +
    `<g class="map-held"></g>` +
    `<g class="map-orbits"></g>` +
    `<g class="map-trips"></g>` +
    `<g class="map-flashes"></g>` +
    `<defs><clipPath id="map-face-clip" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5"/></clipPath></defs>` +
    "</svg>";
  fitSiteMap(holder.querySelector(".map-svg"), w, h);
  const marks = [...holder.querySelectorAll(".map-site")];
  const blights = holder.querySelectorAll(".map-blight");
  // База — вход в окрестности (§12.349): «Пошарить рядом» участка не имеет,
  // окрестности — то, что вокруг самой базы. Осмотр, мимо `sendAction`.
  const homeMark = holder.querySelector(".map-home");
  if (homeMark && (meta?.missions ?? []).some((m) => m.nearby)) {
    homeMark.classList.add("pick");
    // Выбор отряда клик не снимает (§12.407): База — место, а не «без
    // отряда» (§12.355), и «Пошарить рядом» с §12.363 ходят и отряды.
    homeMark.onmousedown = () => {
      mapHome = true;
      mapPick = -1;
      mapSpot = -1;
      renderRaidWindow();
    };
  }
  marks.forEach((g, i) => (g.blight = blights[i]));
  // Клик по красному гексу — выбор цели зачистки (§12.495), как клик по
  // кружку: осмотр, а не отправка. Слушатель один на слой: узлы гексов
  // пересобираются по набору (`syncCells`).
  // Клик по досягаемому гексу — приказ отряду снаружи «иди сюда и встань»
  // (§12.498). Это команда, а не осмотр: ворота считает ядро, слой рисует
  // только то, что оно пропустит.
  const reachLayer = holder.querySelector(".map-reach");
  if (reachLayer) {
    reachLayer.onmousedown = (e) => {
      const cell = e.target.closest?.(".map-reach-cell");
      if (!cell || cell.classList.contains("here")) return;
      sendAction({
        type: "fieldGo",
        x: Number(reachLayer.dataset.x),
        y: Number(reachLayer.dataset.y),
        site: Number(cell.dataset.code),
      });
    };
  }
  const cellLayer = holder.querySelector(".map-cells");
  if (cellLayer) {
    cellLayer.onmousedown = (e) => {
      const cell = e.target.closest?.(".map-cell");
      if (!cell) return;
      mapSpot = Number(cell.dataset.code);
      mapPick = -1;
      mapHome = false;
      renderRaidWindow();
      const cure = (meta?.missions ?? []).findIndex((_, k) => raidAtSpot(k, mapSpot));
      const el = cure >= 0 ? raidUi?.cardEls.get(String(cure)) : null;
      if (el && !el.hidden) el.scrollIntoView({ block: "nearest" });
    };
  }
  // Клик по кружку — **выбор цели, а не отправка** (§12.75, §12.199): он
  // подсвечивает участок, прокручивает к его заказу и становится целью для
  // зачистки. Сама отправка остаётся кнопкой в карточке, где рядом написана
  // цена. `mousedown`, а не `click`, — по общему правилу проекта (§12.84).
  // Клик по кружку заодно **гасит новости его заказов** (§12.245, дословно
  // §12.224 у кнопки палитры): игрок явно пошёл смотреть этот участок, и
  // акцентное число на нём после клика говорило бы «не читано» про то, что
  // стоит в колонке справа. Закрытие окна остаётся вторыми воротами — для
  // участка, на который игрок не кликал, но чью карточку видел.
  marks.forEach((g, i) => {
    g.onmousedown = (e) => {
      // Неразведанный участок не выбирается (§12.320): колонке нечего о нём
      // сказать, а подпись под картой назвала бы его по имени.
      if (g.classList.contains("fog")) return;
      // Выбор отряда и отметки свободных котов участок не трогает (§12.488):
      // смотреть карту — осмотр, а не отказ от состава.
      mapPick = i;
      mapSpot = -1;
      mapHome = false;
      readNews(
        "raid",
        (meta?.missions ?? [])
          .map((_, k) => k)
          .filter((k) => shownRaid(k) && raidAtSite(k, i)),
      );
      renderRaidWindow();
      scrollToSiteCard(i);
    };
  });
  return marks;
}

// Поле карты — под пропорции колонки (§12.301). Участки вписываются целиком
// (`meet`), а viewBox расширяется по той оси, где колонке остаётся место, —
// и клетки поля заполняют её до краёв, вместо пустых полос над картой и под
// ней. Масштаб от этого не меняется: шаг сетки тот же, расширяется только
// поле вокруг. Наблюдатель один на окно: новый каркас снимает прежний.
let siteMapFit = null;
function fitSiteMap(svg, w, h) {
  siteMapFit?.disconnect();
  siteMapFit = null;
  if (!svg) return;
  const put = () => {
    const box = svg.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const scale = Math.min(box.width / w, box.height / h);
    const vw = box.width / scale;
    const vh = box.height / scale;
    const x = -(vw - w) / 2;
    const y = -(vh - h) / 2;
    svg.setAttribute("viewBox", `${x} ${y} ${vw} ${vh}`);
    for (const r of svg.querySelectorAll(
      ".map-field, .map-field-grid, .map-terrain",
    )) {
      r.setAttribute("x", x);
      r.setAttribute("y", y);
      r.setAttribute("width", vw);
      r.setAttribute("height", vh);
    }
    const scaleText = svg.querySelector(".map-scale");
    scaleText?.setAttribute("x", x + 10);
    scaleText?.setAttribute("y", y + vh - 10);
  };
  siteMapFit = new ResizeObserver(put);
  siteMapFit.observe(svg);
}

// Присваиваем разметку **только когда она изменилась**. Большую часть кадров
// карточка заказа совпадает дословно, и тогда её узлы никто не трогает — а
// значит клик по ней доходит целиком.
function setHtml(el, html) {
  if (el && el.innerHTML !== html) el.innerHTML = html;
}

// Порядок детей — перестановкой **узлов**, а не пересборкой разметки: узел
// переживает переезд вместе со слушателями и наведённой подсказкой (§12.84).
// Дословно `orderWareRows` у склада.
function orderChildren(box, want) {
  const now = box.children;
  if (want.length === now.length && want.every((w, i) => now[i] === w)) return;
  for (const w of want) box.appendChild(w);
}

// Штаб без единого отряда. Дверь **гаснет, но пускает** (§12.151), значит
// открытое окно обязано ответить на «чего ждать»: причина — та же строка
// `gateHint`, что стоит и в подсказке двери, второй её экземпляр разошёлся бы
// с первым. Каркас окна тут свой и без колонок: показывать нечего, а пустые
// «Кто идёт» и «Заказы» читались бы поломкой.
function renderEmptyRaidWindow() {
  raidUi = null;
  setHtml(
    raidWinEl,
    '<div class="raidwin-box"><div class="raidwin-top">' +
      '<div class="raidwin-title">Вылазки</div>' +
      '<button class="tool raidwin-close" data-key="close">Закрыть</button>' +
      "</div>" +
      `<div class="raidwin-body"><div class="win-warn">${esc(
        gateHint() ?? "",
      )}</div></div></div>`,
  );
  raidWinEl.hidden = false;
}

// Строка на фракцию про невиданные заказы, закрытые её недоверием (§12.246): сколько их и
// какой порог. Порог — первая недостающая фракция из `needs`, та же, что
// называет `trustGap`; у заказа с двумя порогами вторая ждёт своей очереди.
// Режется участком, как карточки (§12.405): `here` — то же выражение колонки.
function trustLines(node, here) {
  const factions = meta?.factions ?? [];
  const byFaction = new Map();
  (meta?.missions ?? []).forEach((def, i) => {
    if (hiddenRaid(i) || !untrustedRaid(i) || node.auto === i || !here(i))
      return;
    const needs = def.needs;
    const entries =
      needs instanceof Map ? [...needs.entries()] : Object.entries(needs ?? {});
    for (const [id, want] of entries) {
      const f = factions.findIndex((x) => x.id === id);
      if (f < 0) continue;
      const have = standing[f] ?? 0;
      if (have < want) {
        const row = byFaction.get(f) ?? { count: 0, want: 0, have };
        row.count += 1;
        row.want = Math.max(row.want, want);
        byFaction.set(f, row);
        break;
      }
    }
  });
  return [...byFaction.entries()]
    .map(
      ([f, r]) =>
        `<div class="cat-sub warn">${esc(factions[f].label || factions[f].id)}: ` +
        `${plural(r.count, "заказ", "заказа", "заказов")} — нужна репутация ${r.want}, у вас ${r.have}</div>`,
    )
    .join("");
}

function renderRaidWindow() {
  if (!raidWinOpen || !meta || !lastSnap) return;
  const solo = soloFreeCat();
  if (solo !== soloSeen) {
    soloSeen = solo;
    if (solo && !nearbyPick.size && !crewEdit) {
      nearbyPick.add(solo);
      raidHome = true;
      syncNearbyPick();
    }
  }
  applyJoinFocus();
  settleReturnedPick();
  const squad = soloFreeSquad();
  if (squad !== soloSquadSeen) {
    soloSquadSeen = squad;
    if (squad && !nearbyPick.size && !crewEdit) {
      const [x, y] = squad.split(",").map(Number);
      raidWinAt = { x, y };
      raidHome = false;
    }
  }
  // Узел мог не называться вовсе (дверь тулбара) или пропасть вместе со
  // снесённым гаражом — тогда берём тот же, что взяла бы новость: первый
  // свободный, иначе первый по порядку. Закрывать окно на снос нельзя: у базы
  // есть другие отряды, а если их нет — причина обязана быть названа словом
  // (§12.53), и говорит её сам штаб.
  // Отряд на автомиссии выбранным не бывает (§12.438): правило, поставленное
  // кнопкой ↻ или ▶ у выбранного отряда, тем же кадром снимает выбор, а
  // запасной узел его не берёт. Выбрать некого — идут отмеченные свободные.
  const named = raidWinAt && nodeAt(raidWinAt.x, raidWinAt.y);
  const node =
    (named && !squadRuled(named) ? named : null) ??
    nodes.find((n) => !n.busy && !squadRuled(n)) ??
    nodes.find((n) => !squadRuled(n)) ??
    null;
  if (named && squadRuled(named)) raidWinAt = null;
  // Окрестности (§12.349): без столов окно другим не бывает, а со столами —
  // по выбору игрока. Пустое окно с одной причиной осталось рулсету, где
  // нет ни столов, ни заказа без отряда.
  if (!nodes.length && !(meta?.missions ?? []).length) {
    renderEmptyRaidWindow();
    return;
  }
  if (!node) raidHome = true;
  // Окно одно (§12.349): слева все коты — отряды группами и свободные, —
  // справа заказы. Выбран отряд — идёт он, иначе идут отмеченные свободные.
  const sel = raidHome ? null : node;
  if (sel) raidWinAt = { x: sel.x, y: sel.y };
  // Режим правки состава — только у выбранного отряда дома (§12.359): всё
  // прочее его снимает, иначе он пережил бы смену выбора скрытым состоянием —
  // ровно тем, из-за которого клик по коту зачислял его «не глядя».
  if (crewEdit && (!sel || sel.busy || !crewEditing(sel.x, sel.y))) {
    // Набранное имя не теряем: правка кончилась, но имя игрок уже назвал.
    endSquadRename(true);
    crewEdit = null;
    if (slotPick?.slot === "radio") slotPick = null;
  }
  // Отряды и свободные идут вместе (§12.489, отменяет §12.391), но отряд в
  // деле смеси не берёт: ушёл ведущий — выбор остальных снимается.
  if ((!sel || sel.busy) && squadJoin.size) squadJoin.clear();
  if (sel?.busy && nearbyPick.size) {
    nearbyPick.clear();
    syncNearbyPick();
  }
  if (!raidUi) buildRaidWindow("one");
  raidUi.tabs.hidden = true;
  raidUi.nearbyCrew.hidden = true;
  raidUi.nearby.hidden = true;
  raidUi.crew.hidden = false;
  raidUi.cards.hidden = false;
  // Сводка живёт в шапке отряда (§12.356); блок над списком больше не нужен.
  raidUi.sum.hidden = true;
  raidUi.rule.hidden = !sel;
  const raid = sel
    ? missionsOut.find((m) => missionHolds(m, sel.x, sel.y))
    : null;

  // Имени отряда над колонками нет (§12.359): оно стоит в карточке отряда,
  // там же и правится, — заголовок окна повторял его второй раз.
  if (sel) {
    setHtml(raidUi.sum, summaryHtml(raid, sel));
    // Правило узла — строкой **над** списком заказов (§12.175).
    setHtml(raidUi.rule, sel.auto >= 0 ? ruleRow(sel) : "");
  }
  syncCrewRows(sel);
  // Столы (§12.469): сколько дальних вылазок база держит разом и сколько идёт.
  const tables = lastSnap?.tables ?? 0;
  // До первого стола строки нет вовсе (§12.485): дальних заказов ещё нет, и
  // причина про стол не относится ни к одной кнопке, а отряд без стола ничего
  // не даёт сверх свободных котов. «Хоть раз стоял» — снос стола строку не
  // прячет: отряды уже есть, и «столов нет» тогда правда.
  raidUi.tablesRow.hidden = !(tables || mustersEverBuilt(lastSnap));
  setHtml(
    raidUi.tables,
    tables
      ? `столы ${lastSnap?.tables_busy ?? 0}/${tables}`
      : "столов нет — дальние вылазки ждут стола брифинга",
  );
  // Выбранные отряды и отмеченные свободные коты — одна вылазка (§12.489):
  // ядро считает её прогноз по ним вместе (`combo`), и карточка обещает ровно
  // эту смесь.
  const joins = sel
    ? [...squadJoin]
        .map((k) => k.split(",").map(Number))
        .filter(([x, y]) => {
          const n = nodeAt(x, y);
          return n && !n.busy && !squadRuled(n) && n !== sel;
        })
    : [];
  // «+ Отряд» по выбору (§12.504).
  const plan = squadNewPlan();
  setHtml(raidUi.squadNew, plan.label);
  raidUi.squadNew.classList.toggle("off", plan.mode === "off");
  raidUi.squadNew.classList.toggle("lit", plan.mode !== "off");
  liveTitle(raidUi.squadNew, plan.tip);
  syncSquadPick(
    sel && (nearbyPick.size || joins.length)
      ? [sel.x, sel.y, ...joins.flat()]
      : [],
  );
  const mixed =
    sel && (nearbyPick.size || joins.length) && lastSnap?.combo
      ? {
          ...lastSnap.combo,
          name: sel.name,
          auto: sel.auto,
          x: sel.x,
          y: sel.y,
          // Сборная (§12.493): правило автовылазки ходит одним отрядом, и
          // ставить его со смеси карточка не даёт — `raidCard` гасит «↻».
          mixed: true,
        }
      : null;

  // Колонка заказов — одна: прогноз по выбранному отряду или по отмеченным
  // свободным (`outskirtsNode`), сверху идущая вылазка выбранного отряда.
  // Без выбора своей вылазки у колонки нет: ушедшие без отряда стоят слева
  // своими группами, а карточка «Свалки» над пустым участком выглядела бы
  // его заказом.
  syncRaidCards(sel && raid ? raid : null, mixed ?? sel ?? outskirtsNode());
  // Список вещей слота (§12.293) — один на всю колонку.
  syncSlotPop("raid");
  // Карта — **после карточек**: прокрутка к выбранному участку ищет их узлы.
  syncRaidMap();
  raidWinEl.hidden = false;
  // Поле имени нового отряда — после отрисовки: оно встаёт поверх шапки,
  // которой до этого кадра не было (§12.504).
  if (renameDue && crewEditing(renameDue.x, renameDue.y)) {
    const r = renameDue;
    renameDue = null;
    startSquadRename(r.x, r.y);
  }
}

// Что сделает «+ Отряд» сейчас (§12.504): `new` — отряд из отмеченных
// свободных, `join` — влить их в выбранный отряд дома, `off` — причина словом.
// Одно выражение на подпись, подсказку и клик.
function squadNewPlan() {
  const free = new Set(lastSnap?.free ?? []);
  const cats = [...nearbyPick].filter((id) => free.has(id));
  const named = raidHome ? null : raidWinAt && nodeAt(raidWinAt.x, raidWinAt.y);
  const sel = named && !named.busy && !squadRuled(named) ? named : null;
  const joins = [...squadJoin].filter((k) => {
    const n = nodeAt(...k.split(",").map(Number));
    return n && !n.busy && !squadRuled(n) && n !== sel;
  });
  const squads = sel ? 1 + joins.length : 0;
  if (squads > 1)
    return {
      mode: "off",
      label: "Новый отряд",
      tip: "Выбрано несколько отрядов — отряды не сливаются. Чтобы перевести котов, перетащите их",
    };
  if (!cats.length)
    return {
      mode: "off",
      label: sel ? `+ в ${sel.name}` : "Новый отряд",
      tip: sel
        ? `Отметьте свободных котов — они вольются в ${sel.name}`
        : "Отметьте свободных котов — из них соберётся отряд",
    };
  if (sel)
    return {
      mode: "join",
      cats,
      sel,
      label: `+ в ${sel.name}`,
      tip: `Зачислить в ${sel.name}: ${plural(cats.length, "кот", "кота", "котов")}`,
    };
  return {
    mode: "new",
    cats,
    label: "Новый отряд",
    tip: `Новый отряд из отмеченных: ${plural(cats.length, "кот", "кота", "котов")}. Стол вылазка возьмёт свободный сама`,
  };
}

// Шапка отряда: сила, состав и проводник — те самые числа, которые крутит
// список слева. Сила без заказа ничего не значит, поэтому рядом с ней сразу
// стоит, из чего она сложилась.
//
// Пока отряд в поле, узел прогноза не считает: `ready` — это «кто готов идти
// **сейчас**», а ушедшие все `away`, и шапка честно показала бы «сила 0, идут
// 0 из 3». Честно — и бесполезно: игрок смотрит сюда, чтобы узнать, чем
// кончится идущая вылазка, а не сколько лап осталось дома. Поэтому у ушедшего
// отряда шапку заполняет сама вылазка (`MissionSnap`) — теми же числами,
// какими её считает панель справа, из того же `outcome` (инвариант 14).
//
// ⚠️ **Стадию и срок шапка не называет** (§12.178): «в поле · вернутся через
// 228» стоит строкой в карточке идущей вылазки справа — там же, где написано,
// что это за вылазка и из скольки тиков сложился срок, — и второй раз слева
// это тот же ответ без своего вопроса. Шапка отвечает на «каков отряд», а не
// «где он»: сила, проводник, поимённый состав.
function summaryHtml(raid, node) {
  // **Форма одна на оба состояния** (§12.185): сила, проводник, имена. У отряда
  // дома здесь стояло «идут 3 из 3» и вклад каждого («excellent +6»), но с
  // §12.148 узел уходит целиком или никак — «3 из 3» повторяло число строк
  // состава ниже и не бывает другим, — а вклад каждого
  // уже написан на его строке слева, в двух сантиметрах отсюда. Осталось то,
  // чего нет больше нигде: сколько это в сумме и кто ведёт.
  const away = !!raid?.away;
  const crew = away ? raid.squad : (node.ready ?? []);
  const guide = (away ? raid.guide : node.guide) || "";
  // Строки «не в сборе: ждём brick, iodine…» здесь нет (§12.186). Список
  // неготовых — это в точности состав ниже: каждый такой кот обведён рамкой, и
  // под именем у него написано словом, что с ним («спит», «ранен»). Повторить
  // их имена в шапке значит напечатать ту же колонку второй раз, только без
  // причин. Отказ при этом не молчит: «идут все или никто» стоит в подсказке
  // кнопки «Нельзя» (§12.53) — там, где спрашивают «почему клик ничего не
  // делает».
  return (
    `<div class="raidwin-force"><b>${away ? raid.strength : (node.force ?? 0)}</b>` +
    // «Станет» (§12.293): коты ещё не сходили за приписанным. Считает ядро
    // (`NodeSnap::force_next`) тем же выражением, что силу по надетому.
    (!away && (node.force_next ?? node.force) !== node.force
      ? `<b class="next" data-tip="Станет, когда отряд наденет приписанное. Уйдёт отряд в том, что на нём сейчас">→ ${node.force_next}</b>`
      : "") +
    // Правило силы называется здесь, один раз (§12.329): у кота в подсказке
    // только то, чем он отличается от соседа, а общую единицу за кота писать в
    // каждой строке незачем.
    `<span data-tip="${esc(SQUAD_FORCE_RULE)}">сила отряда</span></div>` +
    '<div class="raidwin-sumtext">' +
    // Кто ведёт, сводка не пишет (§12.339): у его имени в строках ниже стоит
    // компас, а неготовый проводник обведён там красной рамкой (§12.189) —
    // «ведёт excellent» был тем же ответом второй раз. Словом остаётся только
    // плохое: проводника нет вовсе, и сложность заказа никто не режет
    // (у пустого отряда вместо этого «в отряде никого», §12.188).
    (crew.length && !guide ? "<div>проводника нет</div>" : "") +
    // Что отряд даёт заказу сверх силы (§12.340): проводник, тропы, радист и
    // прибор сбора — значками с числом, как в строке кота. До §12.340 тропы
    // и сбор стояли здесь словами, а вычета сложности и связи у отряда дома
    // не было вовсе — их приходилось собирать по строкам котов.
    squadStats(away, raid, node, guide) +
    // Имён остальных здесь нет (§12.334): состав поимённо стоит прямо под
    // сводкой, а неготовые обведены там красной рамкой. Осталось то, чего в
    // строках нет: связь ушедшего отряда и пустой отряд словом (§12.188 —
    // «проводника нет» про пустой отряд правды не говорит).
    summarySub(away ? commsLost(raid) : [], crew.length) +
    "</div>"
  );
}

// Сводка отряда в его шапке (§12.356): сила и значки-итоги справа от имени,
// у каждого отряда, а не блоком над списком у одного выбранного. Числа те же,
// что считала `summaryHtml`: сила из ядра, значки — `squadStats`.
function squadHeadHtml(title, raid, node) {
  const away = !!raid?.away;
  const crew = away ? raid.squad : (node.ready ?? []);
  const empty = !away && !node.crew.length;
  const guide = (away ? raid.guide : node.guide) || "";
  const force = away ? raid.strength : (node.force ?? 0);
  const next =
    !away && (node.force_next ?? node.force) !== node.force
      ? `<b class="next" data-tip="Станет, когда отряд наденет приписанное. Уйдёт отряд в том, что на нём сейчас">→ ${node.force_next}</b>`
      : "";
  const lost = away ? commsLost(raid) : [];
  // Раскладка постоянна (§12.356): ничего не переносится, и высота шапки
  // одна у свёрнутого и развёрнутого отряда, с любым числом значков.
  // Срок возвращения — первым во второй строке: в строке имени он
  // обрезался многоточием.
  const line = empty
    ? '<i class="quiet">пуст</i>'
    : squadStats(away, raid, node, guide) +
      (crew.length && !guide ? '<i class="quiet">без проводника</i>' : "") +
      (lost.length ? `<i class="quiet">${esc(lost.join(" · "))}</i>` : "");
  // Раскладка прежнего блока сводки (§12.356): слева столбик силы — крупное
  // число и подпись под ним, справа имя отряда и под ним значки.
  return (
    '<span class="squad-force">' +
    `<b data-tip="${esc(SQUAD_FORCE_RULE)}">${empty ? 0 : force}${next}</b>` +
    "<i>сила отряда</i></span>" +
    `<span class="squad-title">${title}</span>` +
    `<span class="squad-line">${line}</span>`
  );
}

function summarySub(comms, crewCount) {
  const sub = [
    ...comms,
    ...(crewCount ? [] : ["отряд пуст — добавьте котов из свободных ниже"]),
  ].join(" · ");
  return sub ? `<div class="cat-sub">${sub}</div>` : "";
}

// Суммарные свойства отряда в сводке (§12.340) — строкой значков с числом:
// вычет сложности проводником, тропы, радист и прибор сбора. Чего нет, того
// и нет в строке: отсутствие перка не новость (§12.256).
//
// ⚠️ **Тропы и связь не складываются в одно «время в пути»**, хотя оба режут
// дорогу. Тропы режут её целиком, а радист ускоряет только часть (`linked_span`
// в ядре), значит их сумма своя у каждого заказа, — и посчитанная здесь она
// была бы вторым экземпляром правила срока (инвариант 14). Точный срок по
// заказу стоит в его карточке, из ядра (`spans`, `linked_spans`).
//
// Числа — из ядра: вычет — `guide_cut` проводника, тропы и сбор — `trails` и
// `samples` (у ушедшего — замороженные на вылазке), связь — `operator_boost`
// у отряда дома (прогноз приписанного радиста) и `boost` у ушедшего, пока
// радист держит эфир.
function squadStats(away, raid, node, guide) {
  const src = away ? raid : node;
  const chip = (glyph, text, tip, cls = "") =>
    `<span class="stat stat-ic on${cls}" data-tip="${esc(tip)}">${statGlyph(glyph)}${text}</span>`;
  const out = [];
  const lead = (lastSnap?.entities ?? []).find((e) => e.id === guide);
  const cut = lead?.guide_cut ?? 0;
  if (cut > 0) {
    out.push(
      chip("guide", `−${cut} %`, `Сложность заказов −${cut} %: ведёт ${guide}`),
    );
  }
  if (src?.trails) {
    out.push(
      chip(
        "trails",
        `−${src.trails} %`,
        `Знание троп: дорога отряда −${src.trails} %`,
      ),
    );
  }
  const boost = away
    ? raid.manned
      ? (node?.boost ?? 0)
      : 0
    : (node?.operator_boost ?? 0);
  if (boost > 0) {
    const who = node?.operator
      ? node.operator_lent
        ? ` · дежурный ${node.operator}, если будет свободен`
        : ` · радист ${node.operator}`
      : "";
    out.push(
      chip(
        "relay",
        `−${roadCut(boost)} %`,
        `Связь: дорога отряда ${roadCutWord(boost)}${who}` +
          (away ? "" : ". Пока радист держит эфир"),
      ),
    );
  }
  if (src?.samples) {
    out.push(
      chip(
        "sampling",
        `<b class="bad">+${src.samples} %</b>`,
        `Сбор образцов: отряд привезёт образцы, работа на месте +${src.samples} %`,
      ),
    );
  }
  return out.length
    ? `<div class="crew-field squad-stats"><span class="stat-row">${out.join("")}</span></div>`
    : "";
}

// Состав: заголовок группы и строка кота — свои узлы, а группы (§12.73) — это
// порядок строк, поэтому кот, сменивший группу, переезжает **своим узлом**, а
// не пересобирается заново.
// Левая колонка штаба — **один список на все вылазки** (§12.349): отряды
// группами, под каждым шапка-переключатель, ниже свободные коты. На заказ
// идёт либо выбранный отряд, либо отмеченные свободные — выбор одного снимает
// другое. Отдельной вкладки у свободных нет: вкладка разводила одно окно на
// две функции отрисовки, и они расходились молча (пропал список слота).
// `sel` — выбранный отряд или `null` (идут отмеченные свободные).
// Когда вернутся: у ушедших — остаток, тем же числом, что в
// карточке идущей вылазки («вернутся через N»); у собирающихся срока ещё нет.
function backIn(m) {
  // У полевого отряда срока нет (§12.498): он ходит шагами, пока не прикажут.
  if (m?.field?.live) return "";
  return m?.away ? `осталось ${m.left} · ` : "";
}

function crewGroups(sel) {
  // Порядок списка: сперва то, что можно отправить, — отряды дома и свободные
  // коты, — ниже занятые вылазкой, по остатку до возвращения: кто вернётся
  // раньше, тот выше. Ещё не ушедшим остаток — весь срок.
  const idle = [];
  const busy = [];
  // Отряды на автомиссии (§12.400) — своей группой между свободными и ушедшими:
  // правило расписало их, на чужой заказ они не идут, — и дома, и в поле.
  const ruled = [];
  const eta = (m) => (m.away ? m.left : m.total);
  // Чьей шапкой говорит вылазка: свободные, ушедшие с отрядом (§12.365),
  // встают строками под составом этого отряда, а не своей группой с той же
  // подписью заказа. Ведущий стол (`m.x, m.y`) важнее присоединённого.
  // Вылазка в деле — один блок: полоса вылазки один раз, под ней все её
  // отряды (ведущий первым) и свободные коты, ушедшие с ними (§12.489).
  const raidBlocks = new Map();
  const blockOf = (m) => {
    let b = raidBlocks.get(m);
    if (!b) {
      b = { m, lead: [], rest: [], free: null };
      raidBlocks.set(m, b);
    }
    return b;
  };
  for (const n of nodes) {
    const groups = [];
    // Взят в вылазку — ведущий или добавленный (§12.489): одна рамка на обоих.
    const on =
      sel === n || (!!sel && !sel.busy && squadJoin.has(`${n.x},${n.y}`));
    const raid = missionsOut.find((m) => missionHolds(m, n.x, n.y));
    if (n.auto >= 0) ruled.push(groups);
    else if (n.busy && raid) {
      const b = blockOf(raid);
      (raid.x === n.x && raid.y === n.y ? b.lead : b.rest).push(groups);
    } else idle.push(groups);
    // Отряд на автомиссии в поле — своей полосой в «Автомиссиях».
    if (n.auto >= 0 && n.busy && raid)
      groups.push({
        key: `sqm${n.x},${n.y}`,
        head: `${backIn(raid)}${missionLabel(raid.def)} · ${squadMark(raid)}`,
        bare: true,
        trip: { m: raid, node: n },
        rows: [],
      });
    // Отряд в деле: заказ, стадия и срок — подписью над блоком вылазки (ниже).
    // Отряд с правилом дома (§12.400) называет свой круг той же подписью над
    // шапкой — «Автомиссии» без заказа не отвечают на «куда они ходят», — а
    // под ней ⏸/▶ и ×: на паузе отряд стоит в «Свободны», и вернуть его на
    // круг надо оттуда же.
    if (n.auto >= 0 && !(n.busy && raid))
      groups.push({
        key: `sqa${n.x},${n.y}`,
        // Подпись — в одной строке с кнопками (`rule` в `syncCrewRows`), а не
        // отдельной шапкой над ними.
        head: "",
        bare: true,
        rule: n,
        rows: [],
      });
    const folded = squadFolds.has(`${n.x},${n.y}`);
    // Свёрнутый отряд называет состав числом — иначе пустой и полный
    // выглядели бы одинаково.
    const count = folded
      ? ` · ${plural(n.crew.length, "кот", "кота", "котов")}`
      : "";
    groups.push({
      key: `sq${n.x},${n.y}`,
      sel: {
        x: n.x,
        y: n.y,
        on,
        busy: n.busy,
        // Полевой отряд (§12.498) ждёт приказов — его выбор подсвечивается
        // акцентом, как у отряда дома: клик по гексу и «Туда» адресованы ему.
        field: !!(n.busy && raid?.field?.live),
        ruled: squadRuled(n),
        folded,
        // В правке у имени карандаш переименования (§12.359).
        html: squadHeadHtml(
          `${esc(n.name)}${count}` +
            (crewEditing(n.x, n.y)
              ? `<span class="squad-rename" data-key="ren@${n.x},${n.y}" data-x="${n.x}" data-y="${n.y}"` +
                ' data-tip="Переименовать отряд">' +
                '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">' +
                '<path d="M2 10l.6-2.4L8.2 2a1 1 0 0 1 1.4 0l.4.4a1 1 0 0 1 0 1.4L4.4 9.4z"' +
                ' fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></span>'
              : ""),
          raid,
          n,
        ),
      },
      rows: [],
    });
    if (folded) continue;
    // Состав и радист — те же строки, что всегда (`crewList`); свободных и
    // чужих оттуда не берём: свободные стоят своей группой ниже, а чужие —
    // под своими шапками.
    for (const g of crewList(lastSnap, n.x, n.y)) {
      if (g.head === "" || g.op) {
        const rows = g.rows.map((r) => ({
          id: `${n.x},${n.y}:${r.id}`,
          html: r.html,
        }));
        // Пустое место радиста — слот (§12.357): клик открывает список
        // кандидатов, как пустой слот снаряжения.
        if (g.op && !rows.length) {
          if (HIDE_SQUAD_RADIO) continue;
          rows.push({ id: `${n.x},${n.y}:radio`, html: radioSlotHtml(n) });
        }
        groups.push({
          key: `sq${n.x},${n.y}:${g.op ? "op" : "crew"}`,
          head: g.op && g.rows.length ? g.head : "",
          // Состав — зона броска (§12.392), радист — нет: у него свой слот.
          // Отряд в деле — тоже зона: на нём бросок отвечает причиной. Место
          // радиста — своя зона: бросок туда сажает за рацию (§12.393).
          drop: g.op
            ? HIDE_SQUAD_RADIO
              ? null
              : `radio@${n.x},${n.y}`
            : `${n.x},${n.y}`,
          rows,
        });
      }
    }
  }
  // Свободные (§12.353, §12.359): клик по коту отмечает его идти без отряда;
  // в отряд зачисляет «+», который стоит только в правке состава.
  const free = lastSnap?.free ?? [];
  const cats = (lastSnap?.entities ?? [])
    .filter(
      (e) =>
        !(e.crew_x !== -1) && !(e.post_x !== -1 && nodeAt(e.post_x, e.post_y)),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const picked = cats.filter((e) => nearbyPick.has(e.id));
  const led = Math.max(0, ...picked.map((e) => e.guide_step ?? 0));
  const guide =
    led > 0
      ? (picked.find((e) => (e.guide_step ?? 0) === led)?.id ?? null)
      : null;
  const why = (e) => {
    if (wounded.has(e.id)) return "ранен";
    if (e.captive) return "в плену";
    if (e.away) return "на вылазке";
    return jobLabel(e) || "";
  };
  // Ушедшие «Пошарить рядом» (§12.349) отряда не имеют, но заняты так же:
  // своя группа на вылазку, внизу вместе с отрядами в деле. Туда же —
  // свободные, взятые с отрядом (§12.365): к столу они не приписаны, и в
  // составе отряда их нет.
  // Дежурный, одолженный вылазке без отрядов (§12.468, §12.469), — тоже её:
  // приписан он к ключу вылазки, а у такой вылазки ключ — стол, не отряд, и
  // шапки отряда, под которой он встал бы радистом, нет.
  const outOf = (e) =>
    missionsOut.find(
      (m) =>
        m.squad.includes(e.id) ||
        (e.post_lent && e.post_x === m.x && e.post_y === m.y),
    );
  const freeGroups = [];
  const outskirtsUnfit = new Set(lastSnap?.outskirts?.unfit ?? []);
  const rowOf = (e) => {
    const note = why(e);
    // Клик по строке всегда отмечает кота идти без отряда (§12.359): зачисляет
    // только «+» в режиме правки. Раньше та же строка при выбранном отряде
    // зачисляла в него, и осмотр кота становился приказом незаметно.
    const can = free.includes(e.id);
    const on = can && nearbyPick.has(e.id);
    // Специалист остаётся на базе, пока его не выбрали (§12.475, §12.480):
    // отметка берёт его бойцом на одну вылазку, роль при этом сохраняется.
    const spec = !e.away && !!e.role;
    const duty = spec && e.on_call;
    const keeps = spec
      ? `. Специализация «${roleLabel(e.role)}» сохранится`
      : "";
    // Отметка идёт вместе с выбранными отрядами (§12.489).
    const tip = can
      ? on
        ? "Не пойдёт: клик"
        : sel && !sel.busy
          ? `Отметить: пойдёт вместе с выбранными отрядами${keeps}`
          : `Отметить: пойдёт без отряда${keeps}`
      : `Не пойдёт: ${note || "занят"}`;
    // Радисту некуда сесть (§12.477) — причина словом, красным, вместо занятия:
    // она и объясняет, почему отряд ушёл без связи.
    const stranded = spec && e.role === "radio" && !radioOnBase();
    // Отмеченный, но сейчас не готовый (спит, ранен; §12.482): та же рамка,
    // что у неготового бойца отряда. Список — из ядра (`outskirts.unfit`, тем
    // же выражением, что ворота). «Пошарить рядом» уходит без него, дальняя
    // вылазка ждёт — слова верны для обоих: «сейчас не пойдёт».
    const unready = on && (outskirtsUnfit?.has(e.id) ?? false);
    // Свободный, ушедший с отрядом, ему **придан** (§12.500): идёт его
    // составом, а вернувшись — снова свободен. Без слова строка под шапкой
    // отряда читалась бы зачислением насовсем.
    const trip = e.away && !e.captive ? outOf(e) : null;
    const attached = !!trip && nodes.some((n) => missionHolds(trip, n.x, n.y));
    const noteText = stranded
      ? "рации нет — связи не будет"
      : attached
        ? "придан отряду — вернётся свободным"
        : unready
        ? `${note || "не готов"} — сейчас не пойдёт`
        : duty && !note
          ? "дежурит у рации"
          : note;
    const pick =
      `<button class="tool crew-pick nearby-pick${on ? " on" : ""}${unready ? " idle" : ""}${can ? "" : " off"}"` +
      ` data-key="npick@${esc(e.id)}" data-id="${esc(e.id)}"` +
      ` data-tip="${esc(tip)}">` +
      portraitHtml(e.sprite, "crew-face", catFacts(e)) +
      '<span class="crew-text">' +
      `<span class="crew-id">${esc(e.id)}${guideMark(e, led, null, guide)}</span>` +
      fieldLine(e, led, null, guide) +
      `<i class="crew-note${stranded || unready ? " bad" : !wounded.has(e.id) && isToil(e) ? " toil" : can || spec ? " quiet" : ""}">${noteText ? esc(noteText) : "&nbsp;"}</i>` +
      "</span></button>";
    // Кот уже в вылазке, но ещё на базе (собирается, идёт к шлюзу): ядро его
    // не зачислит (`Squad`), и «+» обязан сказать это словом (§12.53).
    const add = e.away
      ? ""
      : crewAddButton(
          e,
          wounded.has(e.id)
            ? "ранен"
            : outOf(e)
              ? "уже собирается на вылазку"
              : "",
        );
    return {
      id: `free:${e.id}`,
      html: pick + roleSlot(e) + gearSlots(e) + add,
    };
  };
  const rows = [];
  // Специалисты дома (§12.475, было «Дежурные радисты» §12.472) — своей
  // группой под «Без отряда»: это служба базы, а не свободные руки.
  const duty = [];
  const raidRows = new Map();
  for (const e of cats) {
    const m = outOf(e);
    if (!m) (e.role && !e.away ? duty : rows).push(rowOf(e));
    else {
      if (!raidRows.has(m)) raidRows.set(m, []);
      raidRows.get(m).push(rowOf(e));
    }
  }
  // Тащат кота из отряда — «Без отряда» стоит и пустой: это зона броска
  // (§12.392), и без неё вычеркнуть последнего свободного было бы некуда.
  if (rows.length || crewDrag?.from)
    freeGroups.push({ key: "free", head: "Без отряда", drop: "free", rows });
  if (duty.length)
    freeGroups.push({
      key: "duty",
      head: "Специалисты · остаются на базе",
      rows: duty,
    });
  for (const [m, r] of raidRows) {
    // Сцена (§12.490): ни срока, ни полосы добычи — кот просто снаружи.
    if (sceneRaid(m)) {
      busy.push({
        eta: Infinity,
        groups: [
          { key: `out${m.def}@${m.x},${m.y}`, head: "Снаружи", rows: r },
        ],
      });
      continue;
    }
    if (raidBlocks.has(m)) {
      raidBlocks.get(m).free = r;
      continue;
    }
    busy.push({
      eta: eta(m),
      groups: [
        {
          // На «Пошарить рядом» вылазок по заказу бывает несколько (§12.363).
          key: `out${m.def}@${m.x},${m.y}`,
          head: `${backIn(m)}${missionLabel(m.def)} · ${squadMark(m)}`,
          // Сюда доходят только вылазки без отрядов (§12.469: свободные за
          // столом на дальний заказ, «Пошарить рядом») — полосу носят они
          // сами, иначе о добыче и вердикте не говорит никто.
          trip: { m, node: null },
          rows: r,
        },
      ],
    });
  }
  for (const b of raidBlocks.values()) {
    const m = b.m;
    const lead = b.lead[0]?.[0];
    const node = lead
      ? nodes.find((n) => `sq${n.x},${n.y}` === lead.key)
      : null;
    const groups = [
      {
        key: `sqm${m.def}@${m.x},${m.y}`,
        head: `${backIn(m)}${missionLabel(m.def)} · ${squadMark(m)}`,
        bare: true,
        trip: { m, node: node ?? null },
        rows: [],
      },
      ...b.lead.flat(),
      ...b.rest.flat(),
    ];
    if (b.free?.length)
      groups.push({
        key: `outj${m.def}@${m.x},${m.y}`,
        head: "",
        rows: b.free,
      });
    busy.push({ eta: eta(m), groups });
  }
  busy.sort((a, b) => a.eta - b.eta);
  // Три раздела словом (свободны · автомиссии · на вылазках): без них граница
  // между «можно отправить», «ходят сами» и «вернутся» читалась только по
  // порядку.
  const out = [];
  const home = [...idle.flat(), ...freeGroups];
  if (home.length)
    out.push(
      { key: "sec-home", head: "Свободны", section: true, rows: [] },
      ...home,
    );
  if (ruled.length)
    out.push(
      { key: "sec-auto", head: "Автомиссии", section: true, rows: [] },
      ...ruled.flat(),
    );
  if (busy.length)
    out.push(
      { key: "sec-out", head: "На вылазках", section: true, rows: [] },
      ...busy.flatMap((b) => b.groups),
    );
  return out;
}

function syncCrewRows(sel) {
  const groups = crewGroups(sel);
  const els = raidUi.crewEls;
  const keep = new Set();
  const mk = (key, cls, tag = "div") => {
    let el = els.get(key);
    if (!el) {
      el = document.createElement(tag);
      el.className = cls;
      els.set(key, el);
    }
    keep.add(key);
    return el;
  };

  const order = [];
  for (const g of groups) {
    if (g.sel) {
      // Шапка — две кнопки (§12.353): стрелка сворачивает состав, имя выбирает
      // отряд. Одной кнопкой на оба дела не обойтись: клик по имени уже занят
      // выбором. Стрелка маленькая и стоит поверх шапки в правом верхнем углу
      // (§12.356), а шапка — на всю ширину.
      const head = mk(`shead:${g.key}`, "squad-head");
      head.dataset.drop = `${g.sel.x},${g.sel.y}`;
      const fold = mk(`fold:${g.key}`, "tool squad-fold", "button");
      fold.dataset.key = `fold@${g.sel.x},${g.sel.y}`;
      fold.dataset.x = g.sel.x;
      fold.dataset.y = g.sel.y;
      // Шеврон рисуется один раз, а состояние — классом: поворот вниз у
      // развёрнутого (глифы ▸/▾ в шрифте интерфейса выходили с точку).
      if (!fold.firstChild)
        fold.innerHTML =
          '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
          '<path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor"' +
          ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      fold.classList.toggle("open", !g.sel.folded);
      const ftip = g.sel.folded ? "Развернуть состав" : "Свернуть состав";
      if (fold.dataset.tip !== ftip) fold.dataset.tip = ftip;
      const b = mk(`sel:${g.key}`, "tool squad-sel", "button");
      b.dataset.key = `sel@${g.sel.x},${g.sel.y}`;
      b.dataset.x = g.sel.x;
      b.dataset.y = g.sel.y;
      b.classList.toggle("on", g.sel.on);
      b.classList.toggle("away", !!g.sel.busy);
      b.classList.toggle("field", !!g.sel.field);
      // Отряд на автомиссии не выбирается (§12.438) — гасим классом, а не
      // `disabled` (§12.121), чтобы подсказка с дорогой назад показывалась.
      b.classList.toggle("ruled", !!g.sel.ruled);
      const stip = g.sel.ruled ? RULED_TIP : "";
      if ((b.dataset.tip ?? "") !== stip) {
        if (stip) b.dataset.tip = stip;
        else delete b.dataset.tip;
      }
      // Разметка шапки — только на изменении (§12.84), и сравнивается с
      // записанной строкой, а не с `innerHTML`: браузер сериализует его по-своему,
      // и сравнение с ним переписывало бы шапку каждым кадром.
      if (b._html !== g.sel.html) {
        b._html = g.sel.html;
        b.innerHTML = g.sel.html;
      }
      // Карандаш правки состава (§12.359) — третьим узлом шапки, рядом со
      // стрелкой. У отряда в деле тусклый с причиной (§12.121): состав ушедших
      // заморожен (§12.22). В режиме он становится «Готово».
      const edit = mk(`edit:${g.key}`, "tool squad-edit", "button");
      edit.dataset.key = `edit@${g.sel.x},${g.sel.y}`;
      edit.dataset.x = g.sel.x;
      edit.dataset.y = g.sel.y;
      const editing = crewEditing(g.sel.x, g.sel.y);
      edit.classList.toggle("on", editing);
      edit.classList.toggle("off", !!g.sel.busy || !!g.sel.ruled);
      head.classList.toggle("editing", editing);
      const etip = g.sel.busy
        ? "Отряд в деле — состав заморожен до возвращения"
        : g.sel.ruled
          ? "Отряд на автомиссии — чтобы править его, поставьте правило на паузу (⏸)"
          : editing
            ? "Закончить правку состава (Escape)"
            : "Изменить отряд: состав, радист, имя";
      if (edit.dataset.tip !== etip) edit.dataset.tip = etip;
      const ehtml = editing
        ? "Готово"
        : '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
          '<path d="M2 10l.6-2.4L8.2 2a1 1 0 0 1 1.4 0l.4.4a1 1 0 0 1 0 1.4L4.4 9.4z' +
          '" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
      if (edit._html !== ehtml) {
        edit._html = ehtml;
        edit.innerHTML = ehtml;
      }
      // Поле переименования (§12.359) — соседом в той же шапке; без него в
      // списке `orderChildren` перекладывал бы узлы каждым кадром.
      const extra = squadEdit && squadEdit.head === head ? squadEdit.extra : [];
      // Удалить отряд (§12.469, §12.471) — крестиком рядом с карандашом, у
      // любого отряда дома. Первый клик взводит его («удалить отряд?»),
      // второй удаляет: цена — распущенный состав, — а кнопка стоит в шаге от
      // выбора отряда. Взведённый помнит модульная переменная, а не узел:
      // узел живёт, но `_html` у него пишется по ней.
      const del = mk(`del:${g.key}`, "tool squad-del", "button");
      del.dataset.key = `del@${g.sel.x},${g.sel.y}`;
      del.dataset.x = g.sel.x;
      del.dataset.y = g.sel.y;
      del.hidden = !!g.sel.busy;
      const armed = squadDelArmed === jk0(g.sel);
      del.classList.toggle("armed", armed);
      const dhtml = armed
        ? "удалить отряд?"
        : '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">' +
          '<path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor"' +
          ' stroke-width="1.6" stroke-linecap="round"/></svg>';
      if (del._html !== dhtml) {
        del._html = dhtml;
        del.innerHTML = dhtml;
      }
      const dtip = armed
        ? "Ещё клик — удалить: коты станут свободными, радист — дежурным, правило снимется"
        : "Удалить отряд";
      if (del.dataset.tip !== dtip) del.dataset.tip = dtip;
      // Стрелка, карандаш и крестик — одним рядом в правом верхнем углу:
      // ширина «Готово» и «удалить отряд?» меняется, и ряд раздвигается сам.
      const tools = mk(`tools:${g.key}`, "squad-tools");
      orderChildren(tools, [del, edit, fold]);
      orderChildren(head, [tools, b, ...extra]);
      order.push(head);
      continue;
    }
    if (g.head) {
      const head = mk(`head:${g.key}`, "cat-sub crew-head");
      head.classList.toggle("squad-crew", g.key.startsWith("sq"));
      head.classList.toggle("crew-section", !!g.section);
      head.classList.toggle("squad-crew", g.key.startsWith("sq") && !g.bare);
      head.classList.toggle("crew-mission", !!g.bare);
      if (head.dataset.drop !== (g.drop ?? ""))
        head.dataset.drop = g.drop ?? "";
      if (head.textContent !== g.head) head.textContent = g.head;
      order.push(head);
    }
    if (g.trip) {
      const trip = mk(`trip:${g.key}`, "crew-trip");
      setHtml(trip, tripHtml(g.trip.m, g.trip.node));
      order.push(trip);
    } else if (g.rule) {
      // Круг правила и его кнопка — одной строкой: подпись слева, ×
      // справа, как у полосы вылазки.
      const n = g.rule;
      // Правило стоит не по воле игрока (отряд великоват, ждёт сбора, прогноз
      // слабый…) — причина красным в той же строке, объяснение в подсказке:
      // иначе отряд в «Автомиссиях» выглядит исправным и молча не ходит.
      const rs = ruleState(n);
      // Имя заказа режется многоточием, а причина — нет: она и есть новость.
      const name =
        `<span class="crew-rule-label">↻ ${rs.label}</span>` +
        (rs.stuck
          ? `<span class="bad"${rs.hold ? ` data-tip="${esc(rs.hold)}"` : rs.blocked ? ' data-tip="Заказ сейчас недоступен — почему, написано у его карточки"' : ""}>${rs.state}</span>`
          : "");
      const btns = ruleButtons(n);
      const trip = mk(`trip:${g.key}`, "crew-trip crew-rule");
      setHtml(
        trip,
        `<div class="crew-trip-what cat-sub crew-rule-name">${name}</div>` +
          (btns ? `<div class="crew-trip-act">${btns}</div>` : ""),
      );
      order.push(trip);
    }
    if (g.section || g.bare) continue;
    const list = mk(`list:${g.key}`, "crew-list");
    // Состав и радист отряда — с отступом под его шапкой (§12.353).
    list.classList.toggle("squad-crew", g.key.startsWith("sq"));
    if (list.dataset.drop !== (g.drop ?? "")) list.dataset.drop = g.drop ?? "";
    order.push(list);
    const rows = g.rows.map((r) => {
      const row = mk(`row:${r.id}`, "crew-row");
      setHtml(row, r.html);
      return row;
    });
    orderChildren(list, rows);
  }
  orderChildren(raidUi.crew, order);

  for (const [key, el] of els) {
    if (keep.has(key)) continue;
    el.remove();
    els.delete(key);
  }
}

// Полоса идущей вылазки в «На вылазках» (§12.389): чем кончится и что
// принесёт — и, пока не ушли, «Отменить». Справа своей карточки у вылазки
// нет: заказ, на который ушли, из колонки выброшен, и всё про поход стоит
// здесь, рядом с теми, кто в него ушёл.
//
// * **Вердикт — только плохой** (§12.167): полный успех не новость. Провал
//   называется словом и прячет добычу — домой он не принесёт ничего.
// * **Добыча — уже с долей**, из ядра (`share`, `loot`, инвариант 14), тем же
//   `missionLootRow`, что у карточки заказа.
// * **«Отменить» — тот же `.raid-stop`**, что стоял в карточке справа:
//   отряд отзывается по столу, свободные коты — по заказу (§12.349; группа на
//   заказ в виде одна, значит отзыв адресный). Кнопка стоит справа в той же
//   полосе, и высота полосы от неё не зависит (`min-height`): на уходе она
//   пропадает, а соседи по колонке не прыгают (§12.172).
// * **Правило отряда** (×) — тут же: снять его на всё время похода больше
//   негде.
// × правила автовылазки отряда (§12.67). Стоит у отряда с правилом всегда — и
// в поле, и дома (§12.400). Паузы у правила нет (§12.440): снятое правило
// возвращает отряд в руки, а вернуть круг — «↻» в карточке заказа.
function ruleButtons(node) {
  if (node.auto < 0 || autoGateHint("raids")) return "";
  const at = `${node.x},${node.y}`;
  return (
    `<button class="tool raid-icon raid-auto" data-key="off@${at}" data-def="-1"` +
    ` data-x="${node.x}" data-y="${node.y}"` +
    ` data-tip="Отряд ходит на «${esc(missionLabel(node.auto))}» сам — снять правило и вернуть отряд в руки">×</button>`
  );
}

// Полевой отряд (§12.498): вылазка выбранного отряда, которой можно
// приказать, — полевая или обычная в поле (`MissionSnap::field`). Решает
// ядро: вид только ищет её по адресу отряда.
function fieldOfNode(node) {
  if (!node) return null;
  return (
    missionsOut.find((m) => m.field && missionHolds(m, node.x, node.y)) ?? null
  );
}

// Отказы полевого приказа словом (`field_gate`, `field_go_gate`, §12.498).
const FIELD_WHY = {
  home: "отряд ещё на базе",
  working: "работают на месте — приказ после конца работы",
  auto: "отряд на автоправиле — снимите правило",
  story: "этот заказ отряду снаружи не взять",
  closed: "заказ сейчас закрыт",
  big: "отряд больше, чем берёт заказ",
  taken: "этот заказ уже ведёт другой отряд",
  lacks: "отряду нечем делать этот заказ",
  hurt: "в отряде раненый — сначала домой",
  tired: "не хватит бодрости дойти, сделать и вернуться на базу",
  hungry: "не хватит сытости дойти, сделать и вернуться на базу",
  free: "без отряда приказов снаружи нет — только туда и обратно",
  mixed: "сборная из отрядов ходит только туда и обратно",
};

// Строка «не потянет» в карточке заказа полевого отряда (§12.498): кот и его
// недостача из ядра (`FieldSnap::shorts`, тот же `field_gap`, что у ворот).
const FIELD_SHORT = {
  tired: (p) => `не хватит бодрости на ${p} %`,
  hungry: (p) => `не хватит сытости на ${p} %`,
  hurt: () => "ранен",
};
function fieldShortText(list) {
  if (!list?.length) return "";
  return (
    "Не потянет: " +
    list
      .map((c) => `${c.unit} — ${(FIELD_SHORT[c.why] ?? (() => c.why))(c.pct)}`)
      .join(" · ")
  );
}

// Выход наружу — только отряду (§12.500): причины погашенного «Выйти».
const SORTIE_FREE =
  "наружу выходит отряд — выберите отряд, свободных можно придать ему";
const SORTIE_MANY =
  "наружу выходит один отряд — сборная из отрядов ходит только на заказ";
const SORTIE_TIP =
  "Без заказа: отряд стоит снаружи, пока не прикажут или не кончится запас";

// Короткое слово стадии полевого отряда в заголовке группы (§12.498).
const FIELD_MARK = {
  stand: "стоят",
  walk: "идут",
  work: "на заказе",
  home: "домой",
};

// Стадия полевого отряда словом: «стоять» у идущего к гексу — это «идут».
function fieldGoal(f) {
  return f.goal === "stand" && f.route?.length ? "walk" : f.goal;
}

const FIELD_GOAL = {
  stand: "стоят снаружи, ждут приказа",
  walk: "идут к гексу",
  work: "идут на заказ",
  home: "идут домой",
};

// Что несёт полевой отряд (§12.498): ноша индексами палитры → фишки.
function carriedChips(carried) {
  const m = new Map(
    (carried ?? []).map(([i, n]) => [(meta?.items ?? [])[i]?.id, n]),
  );
  return m.size ? costChips(m) : "";
}

// Строка полевого отряда слева (§12.498): что делают, запас хода, ноша и
// «Домой». Запас и дорогу домой считает ядро (`field_reserve`, `field_road`).
function fieldTripHtml(m) {
  const f = m.field;
  const def = (meta.missions ?? [])[m.def];
  const words = [];
  if (f.camp) words.push("привал: спят в спальниках");
  else if (f.turned && f.goal === "home")
    words.push('<span class="warn">повернули домой: кончается запас</span>');
  else if (f.goal === "work" && def)
    words.push(
      f.work > 0
        ? `работают: ${esc(def.label ?? "")} · ${Math.round(f.work / 10)} %`
        : `идут на «${esc(def.label ?? "")}»`,
    );
  else words.push(FIELD_GOAL[fieldGoal(f)] ?? "");
  const reserve =
    f.reserve >= 1e9 ? "" : ` · запас хода ${spanText(f.reserve)}`;
  const info =
    `<div class="raidwin-verdict"><span>${words.join("")}</span>` +
    `<i>до базы ${spanText(f.home)}${reserve}</i></div>` +
    (f.carried?.length
      ? `<div class="raidwin-loot">несут ${carriedChips(f.carried)}</div>`
      : "");
  const act =
    f.goal !== "home"
      ? `<button class="tool field-home" data-key="home@${m.x},${m.y}"` +
        ` data-x="${m.x}" data-y="${m.y}"` +
        ` data-tip="Бросить начатое и вернуться на базу — добыча с собой">Домой</button>`
      : "";
  return (
    `<div class="crew-trip-what">${info}</div>` +
    (act ? `<div class="crew-trip-act">${act}</div>` : "")
  );
}

function tripHtml(m, node) {
  // Полевой отряд (§12.498) говорит о себе своей строкой.
  if (m.field?.live) return fieldTripHtml(m);
  const def = (meta.missions ?? [])[m.def] ?? {};
  const what = m.failed
    ? '<div class="raidwin-verdict"><span class="bad">провал</span>' +
      "<i>вернутся без добычи</i></div>"
    : (!m.rescue && m.share < 100
        ? `<div class="raidwin-verdict"><span class="warn">доля ${m.share} %</span>` +
          `<i>сила ${m.strength} против сложности ${m.danger}</i></div>`
        : "") +
      missionLootRow(def, m.share, !!m.samples, m.loot, m.gather, true);
  const act = [];
  if (!m.away)
    act.push(
      `<button class="tool raid-stop crew-stop" data-key="stop${m.def}@${m.x},${m.y}"` +
        ` data-def="${m.def}" data-x="${m.x}" data-y="${m.y}"${m.solo ? ' data-solo="1"' : ""}` +
        ` data-tip="${
          m.solo || !node
            ? "Ещё не ушли — вернуть котов и отменить заявку"
            : "Отряд ещё не ушёл — вернуть его и отменить заявку"
        }">Отменить</button>`,
    );
  // Обычная вылазка по дороге к месту (§12.498): развернуть домой.
  if (m.field && m.phase === "travel")
    act.push(
      `<button class="tool field-home" data-key="home@${m.x},${m.y}"` +
        ` data-x="${m.x}" data-y="${m.y}"` +
        ` data-tip="Бросить заказ и вернуться на базу">Домой</button>`,
    );
  if (node) act.push(ruleButtons(node));
  return (
    `<div class="crew-trip-what">${what || "&nbsp;"}</div>` +
    (act.some(Boolean)
      ? `<div class="crew-trip-act">${act.join("")}</div>`
      : "")
  );
}

// Карточки заказов. Их число в партии не меняется (палитра миссий), поэтому
// закрытые известностью **прячем, а не удаляем**: удаление вернуло бы
// перестройку колонки на ровном месте.
function syncRaidCards(raid, node) {
  // Пока стоит доклад (§12.436), колонка спрятана — и прочитанной на
  // закрытии не считается.
  if (homeReport) return;
  // `raid` — вылазка выбранного отряда в деле, иначе `null`.
  // Заказ, на который уже ушли, из колонки **выброшен целиком** (§12.389) —
  // чей бы ни был поход: отряда, свободных котов или правила. Вылазка говорит
  // о себе слева, своей группой в «На вылазках» (`tripHtml`): прогноз, добыча
  // и «Отменить», пока не ушли. «Пошарить рядом» не исключение: ядро держит
  // на нём несколько вылазок (§12.363, ради будущих патрулей), но вид
  // отправляет на заказ одну.
  // Заказ чужого правила, отряд которого ещё ждёт сбора (§12.486), — тоже
  // «ушли»: вылазки ещё нет, но заказ расписан (§12.400), и карточка ответила
  // бы только «Нельзя · эту вылазку уже ведёт». Правило стоит слева, в
  // «Автомиссиях». Зачистка не в счёт — целей у неё несколько (как `leadBy`).
  const ruledElsewhere = (i) =>
    !meta.missions[i]?.cleanses &&
    nodes.some((o) => o !== node && o.auto === i);
  const going = (i) =>
    missionsOut.some((t) => t.def === i) || ruledElsewhere(i);
  const nothing =
    // Пустая колонка читается как поломка окна, а не как «пока нечего»
    // (§12.79): с сокрытием по известности список впервые в принципе умеет
    // опустеть. В боевом рулсете этого не бывает — первая ступень открыта всем
    // (`requires: 0`), и это стережёт `the_shipped_ruleset_*`, — но
    // синтетический контент такое допускает, и молчать здесь нельзя.
    '<div class="cat-sub">заказов пока нет — первый откроет известность</div>';
  // ⚠️ **Карточка идущей вылазки стоит НАД списком, а не вместо него.** До этого
  // занятый узел подменял всю колонку одной карточкой, и заказов не было видно
  // вовсе — а это ровно тот отказ без причины, который запрещает §12.53: игрок
  // видел «отряд в пути» и не знал, ни что ему открылось, ни почему нельзя
  // отправить. Хуже того, заказ открывается **именно** в этот момент —
  // известность и репутация растут на возвращении с вылазки, — и новость о нём
  // гасла визитом в штаб, который её не показывал (§12.120).
  //
  // Теперь занятость узла — такая же причина словом, как нехватка известности
  // (`busyWhy` в `raidGate`): список на месте, кнопки погашены классом, причина
  // написана под заказом.
  // Идущая вылазка из списка **выброшена**: всё про неё уже сказано карточкой
  // наверху, и второй раз она отвечала бы на те же вопросы хуже — прогнозом «до»
  // вместо настоящего и кнопкой «Нельзя» с причиной «этот отряд её сейчас и
  // ведёт», то есть отсылкой на карточку выше. Прячем, а не удаляем: число
  // карточек в партии не меняется.
  // Колонка — про выбранный на карте участок (§12.243): заказ с другого места
  // и зачистка, которой здесь нечего жечь, прячутся. Остаются заказы без
  // места (за своим) и заказ правила — он про решение игрока, а не про место.
  const pick = pickedSite();
  // «Пошарить рядом» — заказ **базы** (§12.349): стоит, пока на карте
  // выбрана база, и пропадает, когда выбран участок; заказы участков — только
  // при выбранном участке.
  const base = atHome();
  // Выбран красный гекс без участка (§12.495) — колонка про него: там стоит
  // только зачистка.
  const spot = !base && mapSpot >= 0;
  const here = (i) =>
    meta.missions[i]?.nearby
      ? base
      : node.auto === i ||
        raidPlaceless(i) ||
        (spot ? raidAtSpot(i, mapSpot) : !base && raidAtSite(i, pick));
  // Закрытый репутацией заказ карточкой не стоит (§12.246) — если только на
  // него не поставлено правило: правило ждёт ворот, и снять его можно лишь из
  // карточки.
  const open = (meta.missions ?? []).map(
    (_, i) =>
      // У Базы карточка «Пошарить рядом» стоит и отряду (§12.363).
      !hiddenRaid(i) && !going(i) && (!untrustedRaid(i) || node.auto === i),
  );
  const want = (meta.missions ?? []).map((_, i) => [
    String(i),
    open[i] && here(i) ? raidCard(i, node) : "",
    i,
  ]);
  // Отряд в деле (§12.361): колонка — только про его вылазку. Прочие заказы
  // он взять не может, а стопка карточек с «Нельзя» под ней прятала ответ на
  // «куда он идёт». Свободных котов без отряда это не касается: у них
  // вылазок бывает несколько, и отметить новых можно и при ушедших.
  // Своей карточки у вылазки справа больше нет (§12.389): она стоит слева,
  // и колонка называет это словом, а не молчит (§12.53).
  // Отряд снаружи (§12.498) — исключение: заказы он берёт прямо с места.
  if (raid && !node.nearby && !raid.field) {
    for (const w of want) w[1] = "";
    want.push([
      "none",
      '<div class="cat-sub">отряд в деле — его вылазка слева, в «На вылазках»</div>',
    ]);
  } else if (want.every(([, html]) => !html)) {
    // Колонка пуста по разным причинам, и называть их надо своими словами
    // (§12.53): заказы есть, но не на этом участке, — слово зовёт к карте, а
    // не к известности.
    // Заказ здесь есть, но в деле (§12.389) — значит не «заказов нет», а
    // «свободных нет»: тот, что был, ушёл влево, в «На вылазках».
    const busyHere = (meta.missions ?? []).some(
      (_, i) => going(i) && here(i) && !hiddenRaid(i),
    );
    // У Базы участка нет: `pickedSite` при ней отдаёт запасной участок, и
    // строка называла бы место, которое на карте не выбрано.
    const place = base ? "База" : spot ? "гекс очага" : siteLabel(pick);
    want.push([
      "none",
      // Карты ещё нет (§12.435): снаружи никто не был, и звать «на карту»
      // некуда — ответ на «что дальше» стоит слева, у ушедшего кота.
      mapUnmet()
        ? '<div class="cat-sub">кот снаружи — что там, станет ясно, когда вернётся</div>'
        : busyHere || open.some(Boolean)
          ? `<div class="cat-sub">на участке «${esc(place)}» ${busyHere ? "свободных " : ""}заказов нет — выбери другой на карте</div>`
          : nothing,
    ]);
  }
  // Что игрок здесь видел, — ради гашения новостей на закрытии (§12.243):
  // спрятанный участком заказ прочитанным не считается.
  for (const [, html, i] of want) if (html && i != null) raidSeenDefs.add(i);
  // Только что открывшийся заказ — **первым, под своей шапкой** (§12.120), той
  // же группировкой, что в «Науке» и «Найме» (`orderNewFirst`). Метка у самой
  // карточки тут не работает по тому же доводу, что у строки реестра: заказов в
  // поздней партии больше, чем влезает в колонку, и точка уезжает за пределы
  // вида. Порядок внутри колонки задаёт палитра миссий, значит группировать
  // здесь можно — в отличие от окна «Склад», где порядок принадлежит игроку
  // (§12.112).
  // Заказ, поставленный правилом, — **всегда первый и вне групп**: это то, чем
  // отряд занят по решению игрока, а не один из вариантов. Прогноз тут ничего
  // не меняет: плохой прогноз как раз и есть та причина, по которой отряд
  // стоит, — и уехавшая вниз карточка прячет и её, и обе кнопки правила
  // («Пауза», «Снять»), то есть отказ без причины ровно там, где §12.53 требует
  // слово. Шапка над списком про правило говорит, а починить его можно только
  // в карточке.
  const ruled = want.find(([, html, i]) => html && node.auto === i);
  const fresh = newlyOpen("raid");
  const live = want.filter(
    ([, html, i]) => html && fresh.has(i) && node.auto !== i,
  );
  if (live.length) {
    const rest = want.filter((w) => !live.includes(w));
    const head = (t) => `<div class="cat-sub crew-head">${t}</div>`;
    want.length = 0;
    want.push(
      ["fresh-head", head("Только что открылись")],
      ...live,
      ["rest-head", head("Остальное")],
      ...rest,
    );
  }
  // Заказы, закрытые репутацией и не виданные открытыми, — **строкой на
  // фракцию** внизу колонки, без карточек (§12.246): пока репутации нет, ни
  // добыча, ни срок ни в каком решении не участвуют, а нужны три вещи — что
  // работа есть, у кого и насколько не хватает. Виданный остаётся карточкой.
  // С §12.405 строка режется участком тем же `here`, что карточки: стоя под
  // «Пошарить рядом» у Базы, она читалась как условие этого заказа. Прятать
  // совсем нельзя: репутация падает (§12.43), и заказы исчезали бы молча.
  if (!(raid && !node.nearby)) want.push(["trust", trustLines(node, here)]);
  // Заказ правила поднимается **над группами**, а не встаёт в «Остальное».
  if (ruled) {
    const at = want.indexOf(ruled);
    if (at > 0) {
      want.splice(at, 1);
      want.unshift(ruled);
    }
  }
  // Выход наружу без заказа (§12.498): отряд дома выходит за шлюз и стоит у
  // порога; дальше — заказы с места и «иди сюда» по гексам карты. Ворота
  // сбора те же, что у вылазки, — в ядре. С §12.500 наружу выходит **ровно
  // один отряд**: отмеченные свободные ему приданы и вернутся свободными, а
  // одни свободные или сборная из отрядов наружу не выходят — карточка стоит
  // погашенной с причиной словом (§12.53), чтобы «Выйти» не пропадало молча.
  const freeGo = node.nearby && nearbyPick.size > 0;
  const squadGo =
    !raid &&
    !node.nearby &&
    !node.busy &&
    (node.crew?.length || nearbyPick.size) &&
    !squadRuled(node);
  if (freeGo || squadGo) {
    const many =
      squadGo &&
      [...squadJoin].some((k) => {
        const [jx, jy] = k.split(",").map(Number);
        const n = nodeAt(jx, jy);
        return n && !n.busy && !squadRuled(n) && !(jx === node.x && jy === node.y);
      });
    // Выход занимает стол брифинга, как вылазка (`Sim::sortie` отказывает при
    // `raids_running >= node_count`): без свободного стола кнопка не молчит, а
    // называет причину (§12.53) — те же числа ядра, что у строки «столы N/M».
    const tables = lastSnap?.tables ?? 0;
    const noTable = !tables
      ? "выйти наружу можно только со стола брифинга — на базе нет ни одного"
      : (lastSnap?.tables_busy ?? 0) >= tables
        ? tablesBusyWhy()
        : "";
    const why = freeGo ? SORTIE_FREE : many ? SORTIE_MANY : noTable;
    const at = squadGo ? ` data-x="${node.x}" data-y="${node.y}"` : "";
    const tip = why || SORTIE_TIP;
    const sub =
      squadGo && !many && nearbyPick.size
        ? `выйдут за шлюз и встанут у порога; ${nearbyPick.size === 1 ? "свободный кот придан отряду и вернётся свободным" : `${plural(nearbyPick.size, "свободный кот", "свободных кота", "свободных котов")} приданы отряду и вернутся свободными`}`
        : "выйдут за шлюз и встанут у порога — дальше заказы прямо с места и «иди сюда» по гексам карты, пока хватает бодрости и сытости";
    want.unshift([
      "sortie",
      '<div class="raidwin-card sortie-card">' +
        '<div class="raidwin-name">Выйти наружу</div>' +
        `<div class="cat-sub">${sub}</div>` +
        (why ? `<div class="raidwin-why">${why}</div>` : "") +
        `<div class="raidwin-act"><button class="tool sortie-go ${why ? "off" : "on"}" data-key="sortie@${node.x},${node.y}"${at}` +
        ` data-tip="${tip}">Выйти</button></div>` +
        "</div>",
    ]);
  }

  const els = raidUi.cardEls;
  const keep = new Set();
  const order = [];
  for (const [key, html] of want) {
    let el = els.get(key);
    if (!el) {
      el = document.createElement("div");
      els.set(key, el);
    }
    keep.add(key);
    el.hidden = !html;
    if (html) setHtml(el, html);
    order.push(el);
  }
  orderChildren(raidUi.cards, order);

  for (const [key, el] of els) {
    if (keep.has(key)) continue;
    el.remove();
    els.delete(key);
  }
}

// Что в заказе не зависит от состава: цена, награда, добыча и стороны. Общее у
// карточки заказа и у карточки идущей вылазки (§12.71): полную информацию о
// вылазке рисуем **наверху один раз**, а её карточку в списке ниже прячем, —
// значит эти строки обязаны быть в обеих, и вторым экземпляром текста они быть
// не должны.
function missionCostFacts(def, share, road = 0) {
  const facts = [];
  // Бодрость и здоровье укрупнены вдесятеро ради ступени «Выносливости»
  // (§12.70), и сырые «−12000» не значат для игрока ничего. Долей от полной
  // шкалы — значат: шкалы он видит полосками в карточке кота. Максимум берётся
  // из самого кота, а не из второго экземпляра рулсета в JS.
  // Обе платы — одной строкой: и бодрость, и раны это то, чем база расплатится
  // за заказ, и разводить их по двум подписям значило бы называть одно дважды.
  //
  // ⚠️ **Раны считаются той же долей, что и добыча** (§12.37), поэтому у отряда
  // с полным прогнозом их не будет вовсе, — и «раны при провале» под словами
  // «вся добыча» это цена, которую никто не заплатит. Прогноз известен —
  // пишем ровно то, что снимут (тем же выражением, что и подсказка строки
  // отряда), и ноль не пишем; неизвестен — остаётся полное число с оговоркой.
  const harm =
    share == null
      ? (def.harm ?? 0)
      : Math.floor(((def.harm ?? 0) * (100 - share)) / 100);
  const cost = [
    // С §12.507 `toll` — плата за работу на месте, а дорогу кот оплачивает
    // ходьбой; её потолок (без троп и «Выносливости») считает ядро —
    // `RaidSnap::road_toll`. Обе — одной строкой: это одна шкала.
    def.toll || road
      ? "бодрости " +
        [
          def.toll ? `−${scaleText(def.toll, "energy_max")} работа` : "",
          road ? `до −${scaleText(road, "energy_max")} дорога` : "",
        ]
          .filter(Boolean)
          .join(" ")
      : "",
    harm
      ? `раны${share == null ? " при провале" : ""} ` +
        scaleText(harm, "health_max")
      : "",
  ].filter(Boolean);
  if (cost.length) facts.push(["цена", cost.join(" · ")]);
  if (def.fame) facts.push(["награда", `известность +${def.fame}`]);
  return facts;
}

// Добыча целиком, а не обрезанная краем колонки, — ровно то, чего не было
// видно в тулбаре. Рядом с ней доля: полную получают не всегда.
//
// Образец отряду без прибора сбора не достанется (§12.256), и молчать об этом
// нельзя (§12.53): фишка в строке добычи обещала бы то, чего не будет. Есть ли
// прибор, говорит ядро (`samples` у узла и у вылазки); какие предметы
// «собирают», а не подбирают, — рулсет (`collected`).
// `onlyGot` — только то, что отряд привезёт (§12.394): у идущей вылазки решение
// принято, и зачёркнутое «не достанется» уже ни к чему не зовёт.
function missionLootRow(def, share, samples, counts, gather, onlyGot = false) {
  if (def.rescue) {
    return '<div class="cat-sub">возвращает пленного, а не добычу</div>';
  }
  // Круг пола словами (§12.406): дошёл заказ до круга — не «▤ 1», а «обычно
  // ▤ 1 иногда ⚙ 1». Какая порция следующая, не говорим намеренно: игроку
  // нужно знать, что детали тут бывают, а не расписание. Делит ядро
  // (`RaidSnap::circle`); образцов в круге нет, прибор тут ни при чём.
  const circle = raids[(meta?.missions ?? []).indexOf(def)]?.circle ?? [];
  if (circle.length) {
    const cut1 = (n) =>
      share > 0 && share < 100 ? Math.floor((n * share) / 100) : n;
    const part = (usual) => {
      const m = new Map(
        circle
          .filter(([, , u]) => u === usual)
          .map(([i, n]) => [(meta?.items ?? [])[i]?.id, cut1(n)]),
      );
      return m.size ? costChips(m, true) : "";
    };
    const usual = part(true);
    const rare = part(false);
    // Слова едут вместе с фишками справа (`.loot-mix`): «обычно», оставшееся
    // слева у «добыча», читалось отдельно от того, к чему относится.
    const said = [
      usual ? `${rare ? "<i>обычно</i> " : ""}${usual}` : "",
      rare ? `<i>иногда</i> ${rare}` : "",
    ].filter(Boolean);
    return `<div class="raidwin-loot">добыча <span class="loot-mix">${said.join(" ")}</span></div>`;
  }
  // Убывающая добыча (§12.349): `loot` у заказа пуст, порцию этого выхода
  // называет ядро (`loot_for`) — числами `counts`.
  const depleting = (def.yields ?? []).length || (def.floor ?? []).length;
  const all = depleting
    ? (counts ?? []).map(([i, n]) => [(meta?.items ?? [])[i]?.id, n])
    : def.loot instanceof Map
      ? [...def.loot.entries()]
      : Object.entries(def.loot ?? {});
  const collected = (id) =>
    (meta?.items ?? []).some((it) => it.id === id && it.collected);
  // Сколько штук принесёт **этот** отряд, считает ядро (§12.264): образцы
  // делятся по приборам на лапы тем же `loot_count`, что на возвращении.
  // Без чисел из ядра (карточка без узла) — полный запас заказа.
  const got = new Map(
    (counts ?? []).map(([i, n]) => [(meta?.items ?? [])[i]?.id, n]),
  );
  // Доля прогноза применена к самим числам, а не названа «× 88 %» у каждой
  // строки: она уже стоит вердиктом в заголовке карточки (дословно
  // `missionGainsText`), и та же округлённая вниз арифметика, что на возвращении.
  const cut = (n) =>
    share > 0 && share < 100 ? Math.floor((n * share) / 100) : n;
  const countOf = (id, n) => cut(counts ? (got.get(id) ?? 0) : n);
  const seenId = (id) => {
    const i = (meta?.items ?? []).findIndex((it) => it.id === id);
    return i >= 0 && !!(stock[i] ?? {}).seen;
  };
  const plain = all.filter(([id]) => !collected(id));
  const gathered = all.filter(([id]) => collected(id));
  const loot = costChips(new Map(plain.map(([id, n]) => [id, cut(n)])), true);
  // Образцы — своей строкой и акцентом (§12.264): ради них заказы и ходят в
  // поле с прибором, и в общей строке фишка терялась среди лома. Называем их
  // и невиданными: строка появляется, только когда отряд их правда соберёт, —
  // то есть прибор уже в руках (§12.131 цел: до Антенны её нет вовсе).
  const rows = [];
  // У идущей вылазки (`onlyGot`) собранное едет в ту же строку «добыча»
  // (§12.399): решение принято, и делить привезённое на «добычу» и «вернутся
  // с» уже не к чему звать. Прогноз заказа держит образцы своей строкой.
  let together = "";
  if (samples && gathered.length) {
    const chips = gathered
      .map(([id, n]) => [id, countOf(id, n), n])
      .filter(([, c]) => c > 0);
    const short = gathered.some(([id, n]) => countOf(id, n) < cut(n));
    // Недобор — долей сбора в скобках при числе (§12.267; считает ядро,
    // `gathers`), а «7 из 10» с причиной — в подсказке (§12.53).
    const note = short
      ? ` <i data-tip="${chips.reduce((a, [, c]) => a + c, 0)} из ${gathered.reduce(
          (a, [, n]) => a + cut(n),
          0,
        )} — прибор сбора не у каждого в отряде">(${gather ?? 0} %)</i>`
      : "";
    const gchips = costChips(new Map(chips.map(([id, c]) => [id, c])));
    if (chips.length && onlyGot) together = gchips + note;
    else if (chips.length)
      rows.push(
        `<div class="raidwin-gather">вернутся с ${gchips}${note}</div>`,
      );
  }
  const lost = samples || onlyGot ? [] : gathered.filter(([id]) => seenId(id));
  // Не достанется — зачёркнутой фишкой в той же строке добычи, а причина — в
  // подсказке (§12.53: названа, но не отдельной строкой под каждым заказом).
  const miss = lost.length
    ? `<span class="sample-lost" data-tip="в отряде нет прибора сбора">${costChips(new Map(lost), true)}</span>`
    : "";
  if (loot || miss || together) {
    rows.unshift(
      `<div class="raidwin-loot">добыча ${loot}${loot && together ? " " : ""}${together}${miss}</div>`,
    );
  }
  return rows.join("");
}

// Как фракция зовётся — **по `id`**, а не по индексу: у заказа стороны названы
// строками (`patron`, `against`), а в снимке репутация едет числами в порядке
// палитры, и путать эти два адреса нельзя. Одно выражение на карточку заказа и
// на справочник (§12.204).
function factionName(id) {
  const f = (meta?.factions ?? []).find((v) => v.id === id);
  return f?.label || id || "";
}

// Заказчик и пострадавший: репутация — единственная знаковая шкала, и цену
// выбора стороны игрок обязан видеть до нажатия (§12.43). У идущей вылазки она
// же отвечает на «с кем мы сейчас ссоримся».
//
// `drops` — кандидаты, чей найм закроет полный успех (§12.272, `RaidSnap::drops`
// из ядра): ленты «кандидат больше не откликается» нет, и потеря видна здесь,
// до решения, а не тикером после. У идущей вылазки её не пишем — решение принято.
function missionSidesRow(def, drops = []) {
  if (!def.patron && !def.against) return "";
  const fname = (id) => esc(factionName(id));
  const moves = [];
  if (def.patron) moves.push(`${fname(def.patron)} +${def.standing ?? 0}`);
  if (def.against) moves.push(`${fname(def.against)} −${def.standing ?? 0}`);
  const lost = drops
    .map((r) =>
      esc(meta?.recruits?.[r]?.label || meta?.recruits?.[r]?.id || "?"),
    )
    .join(", ");
  const warn = lost
    ? `<div class="cat-sub raidwin-why">закроет найм: ${lost}</div>`
    : "";
  return `<div class="cat-sub">репутация: ${moves.join(" · ")}</div>${warn}`;
}

// Одна карточка заказа: что получим, чем рискуем и почему нельзя. Всё, что
// зависит от состава, идёт из `raidGate`, то есть из ядра, — а всё, что зависит
// только от заказа (добыча, раны, репутация), из палитры.
// Строка «уводит последних дежурных» (§12.472): кто из дежурных радистов дома
// уходит этим составом (`node.crew` из ядра) и остаётся ли хоть один. Пусто —
// говорить не о чем: дежурные не уходят или кто-то остаётся у рации.
function radioDrainOf(node) {
  const crew = new Set(node?.crew ?? []);
  const duty = (lastSnap?.entities ?? []).filter(
    (e) => e.on_call && !e.away && !e.captive,
  );
  const going = duty.filter((e) => crew.has(e.id));
  if (!going.length || going.length < duty.length) return "";
  const names = going.map((e) => e.id).join(", ");
  return going.length > 1
    ? `${names} — последние дежурные радисты: у других вылазок связи не будет`
    : `${names} — последний дежурный радист: у других вылазок связи не будет`;
}

// Учёные в составе (§12.480): роль «Учёный» у кого-то из идущих — лаборатория
// на время вылазки без них. Состав — из ядра (`node.crew`), роль — его же.
function labDrainOf(node) {
  const crew = new Set(node?.crew ?? []);
  const going = (lastSnap?.entities ?? []).filter(
    (e) => crew.has(e.id) && !e.away,
  );
  const names = (role, more = () => true) =>
    going
      .filter((e) => e.role === role && more(e))
      .map((e) => e.id)
      .join(", ");
  const lab = names("science");
  // Радист в отряде не дежурит (§12.484): `on_call` у бойца отряда ложен, и
  // «последний дежурный» (§12.472) о нём молчит. Слова без рода.
  const radio = names("radio", (e) => e.crew_x !== -1);
  return [
    lab
      ? `Специализация «Учёный» у ${lab}: на время вылазки лаборатория останется без этих рук`
      : "",
    radio
      ? `Специализация «Радист» у ${radio}: пока в отряде — не дежурит у рации`
      : "",
  ]
    .filter(Boolean)
    .join(". ");
}

function raidCard(i, node) {
  const def = (meta.missions ?? [])[i] ?? {};
  const g0 = raidGate(i, node);
  // Заказ уже ведёт другой отряд (в сборе или в поле): прогноз «по этому
  // составу» про него — неправда, молчим, как у занятого узла (§12.182).
  // Кто ведёт и когда вернутся, называет строка «эту вылазку уже ведёт».
  const g = missionsOut.some(
    (m) =>
      !missionHolds(m, node.x, node.y) &&
      raidKey(m.def, m.spot) === raidKey(i, pickedTarget(i)),
  )
    ? { ...g0, busy: true }
    : g0;
  const at = `${node.x}, ${node.y}`;
  const on = node.auto === i;
  const rows = [];

  // Прогноз — первым и крупно: это ответ на «стоит ли». Провал называем словом,
  // а не нулём: «добыча 0 %» и «отряд не вернётся с добычей, да ещё и ранят» —
  // разные новости (§12.37).
  //
  // Но у пустого отряда прогноза нет вовсе, и «провал» на всех заказах разом —
  // это не предсказание, а арифметика нуля: игрок ещё никого не выбрал, а игра
  // уже сообщает ему исход (§12.71). Красным по всему списку это к тому же
  // читается как поломка, а не как «начните отсюда». Говорим, чего не хватает,
  // — ровно как о причине отказа под кнопкой.
  // Пока отряд в поле, вердикта нет вовсе (§12.182). Считать его не по кому:
  // `ready` пуст, и «отряд не набран» вышло бы прямой неправдой — отряд набран
  // и работает. Сказать это словом здесь тоже нельзя: «отряд в поле» повторяет
  // карточку идущей вылазки, которая стоит над колонкой. Остаётся заказ: чего
  // он стоит по сложности, — а «почему нельзя» отвечает подсказка кнопки.
  // Отряд снаружи (§12.498, §12.508): прогноз у него **от гекса, где он
  // стоит**, и по составу, который снаружи, — считает ядро
  // (`FieldSnap::casts`) теми же выражениями, что конец работы. Узел при
  // этом занят, а `ready` пуст (коты за шлюзом), и без этой ветки карточка
  // молчала бы, как у отряда, который ведёт чужой заказ (§12.182), и звала
  // бы срок «до» по пустому составу от базы.
  const fm = fieldOfNode(node);
  const cast = fm ? (fm.field.casts?.[i] ?? null) : null;
  const empty = !cast && g.paws === 0;
  // ⚠️ **У заказа на зачистку общего вердикта нет** (§12.198): целей несколько,
  // сложность у них разная, и одно число обещало бы исход самого запущенного
  // очага на кнопке свежего. Вердикт стоит у каждой цели — там же, где кнопка,
  // которую по нему и нажимают. Тот же довод, по которому §12.182 убрал прогноз
  // у занятого узла: второй ответ хуже, чем ни одного.
  // ⚠️ **Цель зачистки выбирают на карте** (§12.199): у такого заказа она одна —
  // тот участок, который игрок отметил кружком, — и прогноз считается **по
  // ней**. До §12.199 целей было столько, сколько очагов, и они стояли
  // столбиком кнопок: на горящей карте это шесть строк, съедавших карточку, а
  // общего вердикта у них не было вовсе. Кружок и есть тот же выбор, только
  // сделанный там, где видно, что рядом с чем.
  const aim = g.cleans ? pickedTarget(i) : null;
  // Исход по этой цели считает **ядро** (`NodeSnap::aims`) — тем же `outcome`,
  // каким он посчитается на возвращении (инвариант 14).
  const hit =
    aim == null
      ? null
      : (node.aims ?? []).find((a) => a.def === i && a.spot === aim);
  const share = cast ? cast.share : hit ? hit.share : g.share;
  const failed = cast ? cast.failed : hit ? hit.failed : g.failed;
  const danger = cast ? cast.danger : hit ? hit.danger : g.danger;
  // Занятость узла молчит про прогноз (§12.182), но свой отряд снаружи —
  // не занятость, а исходная точка приказа: его прогноз и есть ответ.
  const quiet = g.busy && !cast;
  // У свободных котов (§12.349) отряда нет вовсе: «отряд не набран» звал бы
  // набирать то, чего у «Пошарить рядом» не бывает. Пусто — «группа не
  // задана», отмечены — кто идёт поимённо, перед вердиктом.
  const goers = node.nearby
    ? [...nearbyPick].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    : [];
  const who = goers.length
    ? `<span class="cat-sub">идут: ${goers.map(esc).join(", ")}</span> `
    : "";
  const verdict = quiet
    ? ""
    : empty
      ? `<span class="cat-sub">${node.nearby ? "группа не задана" : "отряд не набран"}</span>`
      : who +
        (failed
          ? '<span class="bad">провал</span>'
          : share >= 100
            ? '<span class="good">вся добыча</span>'
            : `<span class="warn">добыча ${share} %</span>`);
  // Проводник режет сложность делением (§12.70), и без «было» урезанное число
  // выглядит взятым с потолка. Но стоять это обязано **в той же строке**, что и
  // само сравнение: «сила 1 против сложности 1» и «сложность 2 → 1» двумя
  // строками читаются как два разных факта, хотя это один — откуда, куда и
  // против чего (§12.71).
  //
  // У зачистки «было» не пишем: её сложность сложена из своей и ступени очага,
  // и «было 2» под числом 9 назвало бы виновником проводника вместо очага.
  // Вместо этого называем ступень — она и есть причина, и она же цена
  // промедления (§12.198).
  const cut =
    !g.busy && !hit && !cast && g.danger !== g.base
      ? ` (было ${g.base} — ведёт ${esc(g.guide)})`
      : hit
        ? ` · ${cellOf(aim)?.root ? "корень" : "край"} ступени ${cellOf(aim)?.stage ?? 1}`
        : "";
  // «Станет» (§12.293): исход, когда отряд доберёт приписанное снаряжение. Ядро
  // считает его тем же `outcome` (`shares_next`, `fails_next`); молчим, если
  // он тот же. У цели зачистки своего «станет» нет — там прогноз по цели.
  const nextShare = node.shares_next?.[i] ?? share;
  const nextFailed = !!(node.fails_next?.[i] ?? failed);
  const nextForce = node.force_next ?? node.force ?? 0;
  const changes =
    !g.busy &&
    !empty &&
    !hit &&
    !cast &&
    (nextShare !== share || nextFailed !== failed);
  const nextWord = nextFailed
    ? '<span class="bad">провал</span>'
    : nextShare >= 100
      ? '<span class="good">вся добыча</span>'
      : `<span class="warn">добыча ${nextShare} %</span>`;
  const forceText = cast
    ? `сила ${cast.force}`
    : nextForce !== (node.force ?? 0) && !g.busy && !empty && !hit
      ? `сила ${node.force ?? 0} (станет ${nextForce})`
      : `сила ${node.force ?? 0}`;
  rows.push(
    `<div class="raidwin-verdict">${verdict}` +
      (changes
        ? ` <span class="raid-next" data-tip="Когда отряд наденет приписанное. Уйдёт он в том, что на нём сейчас">→ станет ${nextWord}</span>`
        : "") +
      `<i>${
        empty || quiet
          ? `сложность ${danger}`
          : `${forceText} против сложности ${danger}${cut}`
      }</i></div>`,
  );

  // Факты заказа — парами «о чём» / «что», а не сплошной строкой (§12.109).
  // Их шесть, и склеенные через `·` они читались одним длинным предложением:
  // формула срока, вилка состава, две цены и награда стояли в ряд без всякого
  // признака, где кончается одна мысль и начинается другая. Ни одно слово при
  // этом не убрано и не заменено значком — цена решения обязана быть названа
  // словом (§12.53), — переписана только вёрстка.
  const facts = [];
  // Срок — вилкой, а не одним числом, и это ответ на «сколько это займёт» ещё
  // до набора отряда (§12.71). Считается он как «дорога + работа на лапу»,
  // поэтому у одних заказов состав его двигает, а у других — нет вовсе, и
  // разница между «Свалкой» и «Сопровождением каравана» именно в этом. Одно
  // число этого не показывало: пустому отряду ядро возвращает одну дорогу, то
  // есть лучший случай, который не наступит никогда.
  //
  // Границы берём из ядра (`span_slow`/`span_fast`, тот же `duration`), а не
  // делим работу на лапы в JS.
  // Срок показывается **формулой, а не итогом**, и это отвечает сразу на три
  // вопроса вместо одного (§12.71): сколько ждать, ускорит ли отряд и почему.
  //
  // Слагаемых обязательно два. «Срок 240 = 420 / 2 кота» было бы короче, но
  // неверно: делится только работа, дорога фиксирована (§12.70), и по такой
  // записи игрок ждал бы впятером 84 вместо 132. Разложение снимает и нужду в
  // гипотетическом «отрядом из 5 — 132»: из формулы видно и что рычаг есть, и
  // что отдача от него убывает, — а настоящее число меняется на глазах, как
  // только берёшь кота, ради чего окно и перерисовывается каждым кадром.
  //
  // Заказ без работы на месте — это формула без второго слагаемого, и «от
  // состава не зависит» в нём видно из самой записи.
  // У цели зачистки дорога — до её гекса (§12.508): срок и слагаемые берём
  // у цели (`AimSnap`), а не у заказа.
  const slow = hit ? hit.slow : raids[i]?.span_slow;
  // Слагаемые — из ядра (§12.256): с тропами дорога короче, со сбором образцов
  // работа длиннее, и сырые числа рулсета в формуле не сходились бы с итогом.
  // У пустого отряда считать не на кого — там остаются числа заказа.
  const terms = !empty && node?.roads?.[i] != null;
  const work = hit ? hit.work : terms ? node.works[i] : (def.work ?? 0);
  const roadN = hit ? hit.road : terms ? node.roads[i] : (def.travel ?? 0);
  // Что сократило дорогу — процентами, одними скобками (§12.256, §12.278):
  // «дорога 45 (−25 % тропы, −50 % радист)». Процент троп — тот же, что в
  // шапке отряда (`node.trails`, считает ядро); у радиста — `roadCut`.
  const trailCut =
    terms && roadN < (def.travel ?? 0) && node?.trails > 0
      ? `−${node.trails} % тропы`
      : "";
  const roadWhy = (...parts) => {
    const why = parts.filter(Boolean);
    return why.length ? ` (${why.join(", ")})` : "";
  };
  const road = `дорога ${roadN}${roadWhy(trailCut)}`;
  const workTxt =
    `работа ${work}` + (terms && work > (def.work ?? 0) ? " (сбор)" : "");
  // Радист приписан (§12.278) — срок со связью **первым числом** и с «≈»: это
  // прогноз ядра на случай, если он продержит эфир всю дорогу. В формуле дорога
  // стоит уже сокращённой, а процент — на сколько: срезанное ядро отдало
  // разницей сроков (`spans` против `linked_spans`), здесь только вычитание.
  // Одно выражение на обе формы срока — с работой на месте и без неё.
  const linked =
    !empty &&
    !hit &&
    node?.operator_boost > 0 &&
    node.linked_spans?.[i] != null;
  const linkedSpan = linked ? node.linked_spans[i] : null;
  const linkedRoad = linked
    ? `дорога ${roadN - (node.spans[i] - linkedSpan)}` +
      roadWhy(trailCut, `−${roadCut(node.operator_boost)} % радист`)
    : "";
  if (cast) {
    // Отряд снаружи: дорога **отсюда**, работа этим составом (уже на лапы),
    // и дорога домой — отдельно: «Туда» её не включает, а запас хода и
    // плата бодростью — включают.
    facts.push([
      "срок",
      `${spanText(cast.road + cast.work)} = дорога отсюда ${cast.road}` +
        (cast.work > 0
          ? ` + работа ${cast.work} (${pawsWord(fm.squad?.length ?? 0)})`
          : "") +
        ` · домой ещё ${cast.back}`,
    ]);
  } else if (slow != null) {
    if (work === 0) {
      facts.push([
        "срок",
        linked
          ? `≈${spanText(linkedSpan)} = ${linkedRoad}, и только`
          : `${spanText(slow)} = ${road}, и только`,
      ]);
    } else if (empty) {
      // Отряда нет — считать не на кого, поэтому показываем медленный край и
      // помечаем его «до»: число верное (столько выйдет у минимального
      // состава), но без предлога оно читается как обещание, а это потолок.
      facts.push([
        "срок",
        `до ${spanText(slow)} = ${road} + ${workTxt} / ${pawsWord(g.need)}`,
      ]);
    } else {
      facts.push([
        "срок",
        // Лап в разкладке столько, сколько заказ **уведёт**: сверх предела в
        // поле не выходит никто (§12.113), и ядро срок по ним уже не считает
        // (`capped_paws`). Это не второй экземпляр обрезки, а её подпись:
        // «работа 480 / 5 котов» под пределом в четыре объясняло бы число,
        // которого в сроке нет.
        (linked
          ? `≈${spanText(linkedSpan)} = ${linkedRoad} + `
          : `${spanText(hit ? hit.span : g.span)} = ${road} + `) +
          `${workTxt} / ` +
          pawsWord(Math.min(g.paws, g.most)),
      ]);
    }
  }
  facts.push([
    "состав",
    crewPips(def, node, cast ? { ...g, busy: false, out: true } : g),
  ]);
  // Плата за дорогу — за **эту** дорогу (§12.508): у отряда снаружи — отсюда
  // и домой, у цели зачистки — до её гекса, у отряда дома — с его тропами.
  // Пустому отряду — потолок заказа.
  const roadToll = cast
    ? cast.road_toll
    : hit
      ? hit.road_toll
      : !empty && node?.road_tolls?.[i] != null
        ? node.road_tolls[i]
        : (raids[i]?.road_toll ?? 0);
  facts.push(...missionCostFacts(def, empty ? null : share, roadToll));
  rows.push(
    '<div class="raid-facts">' +
      facts.map(([k, v]) => `<i>${k}</i><span>${v}</span>`).join("") +
      "</div>",
  );

  for (const row of [
    missionLootRow(
      def,
      cast ? cast.share : g.share,
      !!(node?.samples_for?.[i] ?? node?.samples),
      node?.loots?.[i],
      node?.gathers?.[i],
    ),
    missionSidesRow(def, raids[i]?.drops ?? []),
    lootNextRow(node, i, g),
  ]) {
    if (row) rows.push(row);
  }

  // Этот заказ уже может вести другой отряд — прямо сейчас или каждый круг по
  // своему правилу (§12.67). Молчать об этом нельзя: игрок отправляет второй
  // отряд туда же, а потом видит, что на заказ ходят по очереди двое, и читает
  // это как случайность. Зовём отряд номером — тем же, что на вкладке штаба и в
  // списке котов из чужих отрядов (§12.73).
  //
  // Обе причины названы **одной строкой и одним словом** (§12.183): «ведёт» —
  // это ответ на «свободен ли заказ», и для игрока идущая вылазка соседа и его
  // же правило на тот же заказ значат ровно одно. Прежнее «уже ходит сам»
  // называло механику (правило), а не то, что игрок хотел узнать.
  const leadBy = nodes
    .map((o, k) =>
      o !== node &&
      ((o.auto === i && !meta.missions[i]?.cleanses) ||
        missionsOut.some(
          (m) =>
            missionHolds(m, o.x, o.y) &&
            raidKey(m.def, m.spot) === raidKey(i, pickedTarget(i)),
        ))
        ? k + 1
        : 0,
    )
    .filter(Boolean);
  if (leadBy.length) {
    rows.push(
      `<div class="cat-sub">эту вылазку уже ведёт: ${leadBy
        .map((k) => {
          const o = nodes[k - 1];
          const m = missionsOut.find((r) => r.x === o.x && r.y === o.y);
          return esc(o.name) + (m?.away ? ` — вернутся через ${m.left}` : "");
        })
        .join(", ")}</div>`,
    );
  }

  // Причина отказа — строкой, а не в нативной подсказке: на `disabled`-кнопке
  // её не увидеть вовсе, и закрытый заказ читался как поломка.
  // «Дома остаются: …» тут больше нет и быть не может (§12.184): с §12.148 узел
  // уходит целиком или никак, значит дома не остаётся никто — либо идут все,
  // либо не идёт никто, и тогда причина названа строкой выше поимённо.
  if (g.reason) rows.push(`<div class="raidwin-why">${esc(g.reason)}</div>`);
  // Уводит последних дежурных радистов (§12.472): без строки это видно только
  // по тому, что следующая вылазка идёт дольше. Состав — тот, что посчитало
  // ядро (`node.crew`), дежурство — его же флаг (`on_call`).
  const radioLeft = radioDrainOf(node);
  if (radioLeft)
    rows.push(`<div class="cat-sub raidwin-radio">${esc(radioLeft)}</div>`);
  // Учёный, взятый на вылазку явным выбором (§12.480): цена — лаборатория
  // без этих рук. Слова нейтральные: у учёного бывает любой пол.
  const labLeft = labDrainOf(node);
  if (labLeft)
    rows.push(`<div class="cat-sub raidwin-radio">${esc(labLeft)}</div>`);

  // Причина отказа висит и на самой кнопке (§12.181): строку под заказом занятый
  // узел больше не пишет — она повторялась в каждой карточке колонки, — и без
  // подсказки «Нельзя» осталось бы отказом без причины (§12.53). Живёт она в
  // `data-tip`, а не в `title`: покадровый `sync*` сбрасывает браузеру таймер
  // всплытия, и нативная подсказка не показывается никогда (§12.125).
  // ⚠️ **У зачистки цель называет карта** (§12.199), а не столбик кнопок в
  // карточке. Кнопка одна — как у любого другого заказа, — и на ней написано,
  // куда пойдут: выбор сделан кружком, там, где видно, что рядом с чем и куда
  // пойдёт огонь. До §12.199 кнопок было столько, сколько очагов, и на горящей
  // карте шесть строк съедали карточку, а прогноз у каждой был свой.
  //
  // Выбран чистый участок — кнопка гаснет **со своей причиной**: это не ворота
  // ядра (те считает `raidGate`), а состояние выбора, и §12.53 требует назвать
  // его словом ровно так же.
  const blocked = g.cleans && g.targets.length > 0 && aim == null;
  const why = blocked
    ? "на выбранном месте очага нет — отметьте красный гекс на карте"
    : g.title;
  const live = g.ready && !blocked;
  // У заказа, который игрок видел открытым, а заказчик закрыл (§12.246),
  // кнопки нет: «Нельзя» под красной строкой с числами — отказ там, где строка
  // уже назвала цель. Прочие закрытые кнопку держат — их причина живёт в её
  // подсказке (§12.181).
  let go = g.distrust
    ? ""
    : // «Пошарить рядом» (§12.349) уходит своей командой — отмеченными
      // котами, а не отрядом стола; карточка при этом та же.
      `<button class="tool ${node.nearby ? "nearby-go" : "raid-go"}${live ? " on" : " off"}"` +
      (live ? "" : ` data-tip="${esc(why)}"`) +
      ` data-key="go${i}@${at}" data-def="${i}"` +
      (aim == null ? "" : ` data-site="${aim}"`) +
      ` data-x="${node.x}" data-y="${node.y}">` +
      (live ? "Отправить" : "Нельзя") +
      "</button>";
  // Ворота автоматики (§12.93, §12.94): без технологии правило не поставить, и причина
  // называется словом — по `.off` браузер события мыши шлёт, в отличие от
  // `disabled` (§12.71).
  // Правило автовылазки живёт на столе (§12.349): у свободных котов его нет.
  // На «Пошарить рядом» отряд с §12.363 ставит его, как на любой заказ.
  const autoGate = autoGateHint("raids") || node.nearby;
  // Тумблер доступен и у закрытого заказа: правило ждёт ворот, как порог
  // производства ждёт материала, и поставить его заранее — это план (§12.67).
  // А вот до самой технологии тумблера нет вовсе: автоматики в игре ещё не
  // существует, и кнопка обещала бы механику, о которой игрок не знает.
  // Решений по правилу два, и оба — квадратные значки одного размера:
  // поставить круг (`↻`) и снять его (`×`); паузы с §12.440 нет. Стоят они у самой карточки заказа, к которому относятся, —
  // строкой над колонкой их больше нет: та повторяла имя заказа, уже написанное
  // в карточке, и занимала целый ярус ради двух кнопок.
  let auto = autoGate
    ? ""
    : on
      ? `<button class="tool raid-icon raid-auto" data-key="off${i}@${at}" data-def="-1"` +
        ` data-x="${node.x}" data-y="${node.y}"` +
        ' data-tip="Забыть правило совсем">×</button>'
      : node.mixed
        ? // Правило — это один отряд (§12.493): сборную отправляют руками,
          // а повторять умеет только постоянная группа.
          `<button class="tool raid-icon raid-auto off"` +
          ` data-key="automix${i}@${at}" data-def="${i}"` +
          ` data-x="${node.x}" data-y="${node.y}"` +
          ` data-tip="${esc(AUTO_ONE_SQUAD)}">↻</button>`
        : `<button class="tool raid-icon raid-auto"` +
          ` data-key="auto${i}@${at}" data-def="${i}"` +
          ` data-x="${node.x}" data-y="${node.y}"` +
          ' data-tip="Ходить сюда самому, как только отряд готов">↻</button>';

  // Отряд снаружи (§12.498): заказ берут прямо с места, без захода домой.
  // Ворота и срок звена считает ядро (`FieldSnap::orders`, `spans`).
  if (fm) {
    const tag = fm.field.orders?.[i] ?? "closed";
    const ok = tag === "" && !blocked;
    const tip = blocked ? why : (FIELD_WHY[tag] ?? tag);
    go =
      `<button class="tool field-order${ok ? " on" : " off"}"` +
      ` data-tip="${esc(ok ? "Идти отсюда, без захода на базу: дорога и работа" : tip)}"` +
      ` data-key="field${i}@${at}" data-def="${i}"` +
      (aim == null ? "" : ` data-site="${aim}"`) +
      ` data-x="${fm.x}" data-y="${fm.y}">` +
      (ok ? `Туда · ${spanText(fm.field.spans?.[i] ?? 0)}` : "Нельзя") +
      "</button>";
    auto = "";
    // Кто из отряда не тянет и насколько — строкой (§12.498): отказ по запасу
    // свой у каждого заказа и чинится решением игрока (домой отоспаться,
    // спальник, паёк), а в одной подсказке «Нельзя» его не находили.
    const short = blocked ? "" : fieldShortText(fm.field.shorts?.[i]);
    if (short) rows.push(`<div class="raidwin-why">${esc(short)}</div>`);
  }
  return (
    `<div class="raidwin-card${g.ready || fm ? "" : " off"}">` +
    // Значок «i» у имени заказа (§12.204): что это за место и чем оно
    // славится — вопрос к справочнику, а «стоит ли идти» отвечает сама
    // карточка числами ниже. Стоит он **перед** именем (§12.218).
    `<div class="raidwin-name">${wikiMark(`raid:${def.id ?? ""}`)}` +
    `${esc(def.label || def.id || "Вылазка")}</div>` +
    rows.join("") +
    `<div class="raidwin-act">${go}${auto}</div>` +
    "</div>"
  );
}

// На сколько процентов радист сокращает дорогу (§12.277, §12.278). Ядро шлёт
// прибавку **скорости**; игроку же нужна убыль **времени**, одним словом во всех
// местах — у радиста, в шапке ушедшего отряда, у рации и в сроке заказа. Кратность
// («в 1,75 раза») и прибавка («+75 %») читались хуже: первая — делением в уме,
// вторая — как «дороги стало больше».
function roadCut(pct) {
  return Math.round((100 * pct) / (100 + pct));
}

function roadCutWord(pct) {
  return `короче на ${roadCut(pct)} %`;
}

// Связь режет дорогу: срок ползёт вниз быстрее обычного, и без подписи это
// выглядит поломкой, а не радистом, который сел к рации. Связь именная (§12.278):
// говорим про радиста **этого** отряда — значком в сводке (`squadStats`).
// Оборвавшаяся связь у ушедшего отряда — словом (§12.340): число ушло в
// строку значков сводки, а оборванная связь значка не имеет — она «было и
// кончилось», и срезанное не отнимается.
function commsLost(raid) {
  const node = nodeAt(raid.x, raid.y);
  if (raid.manned && (node?.boost ?? 0) > 0) return [];
  return raid.comms > 0 ? ["связь оборвалась"] : [];
}

// Карточка узла, у которого уже есть вылазка. До этого здесь стояла строка
// «Пока он не вернётся, новую отсюда не отправить» и отсылка в панель справа —
// то есть окно, открытое ради решений об отряде, на время вылазки переставало
// показывать сам отряд и не давало ни одного решения о нём. Здесь их два, и оба
// касаются именно этого узла: отозвать ещё не ушедших и снять повтор.
/// Строка правила автовылазки в штабе (§12.77). Раздела тулбара, для которого
/// она была вторым потребителем, больше нет (§12.166).
///
/// Кнопок в ней больше нет: «Пауза» и «Снять» уехали значками в карточку того
/// самого заказа, на который правило и поставлено, — там же, где стоит тумблер
/// `↻`, которым его завели. Строка над колонкой повторяла имя заказа, уже
/// написанное в карточке, и занимала целый ярус ради двух кнопок. Осталась она
/// ответом на «что сейчас с правилом» словом: активно, на паузе, ждёт сбора,
/// прогноз слаб (§12.116).
// Почему правило автовылазки стоит — слово и объяснение (§12.116, §12.117).
// Одно выражение на строку правила справа (`ruleRow`) и на строку круга над
// отрядом слева (§12.400): разойдись они, и слева отряд выглядел бы
// исправным, пока справа написано «отряд великоват».
function ruleState(node) {
  const label = esc(missionLabel(node.auto));
  // Правило живо, а заказ закрылся: репутация упала, известность ещё не дошла,
  // спасать стало некого. Отряд молча стоит, а строка до §12.78 говорила
  // «автовылазка» — это ровно та тишина, которую игрок читает как поломку.
  // Ворота спрашиваем у ядра (`raids[def]`, §12.24, §12.43), причину словом
  // здесь не пишем: она уже написана в штабе, у самой карточки заказа, и
  // второй её экземпляр в тулбаре однажды разойдётся с первым.
  // Закрытость заказа от паузы не зависит: усыплённое правило будят, чтобы
  // отряд пошёл, — и «Возобновить», после которого ничего не происходит,
  // читается как поломка ровно так же. Поэтому и слово одно на оба случая:
  // «недоступно» вытесняет и «автовылазка», и «пауза». Разница между
  // жёлтым «пауза» и красным «пауза» — это разница, которую игрок
  // читает как оттенок, а не как новость.
  const blocked = !raidOpen(node.auto);
  // Шлюза нет — правило стоит у всех узлов разом, и чинится это стройкой
  // (§12.53). Старше прочих причин простоя: без двери наружу не уйдёт никто.
  const nogate = gateHint();
  // Правило живо и заказ открыт, а отряд стоит — и до §12.116 строка про это
  // молчала. Причин две, и они **разные**: «не в сборе» чинится временем (кто-
  // то спит, ранен или ещё в поле), а слабый прогноз — решением игрока (взять
  // ещё кота, одеть отряд, подучить «Вылазки»). Обе считает ядро (`fit`,
  // `auto_share`/`auto_fail`), и числа для слова приезжают оттуда же: считать
  // исход в JS запрещает инвариант 14 — это то же выражение, по которому
  // правило решает, идти ли (§12.117).
  //
  // Пока отряд в поле, спрашивать не о чем: `busy` вытесняет обе причины.
  const holding = !blocked && !node.busy;
  // Третья причина простоя, и она **старше двух остальных**: заказ не уводит
  // больше `squad_max`, и `launch_at` отказывает по длине приписки — молча, до
  // всякого прогноза. Пока строка о ней молчала, лишний кот в отряде выглядел
  // ровно как поломка: правило активно, отряд свободен, прогноз полный, а никто
  // никуда не идёт. Чинится она вычёркиванием кота в штабе — то есть решением
  // игрока, как и слабый прогноз, и потому названа тем же способом (§12.53).
  const most = squadBounds((meta.missions ?? [])[node.auto])[1];
  const over = holding && node.crew.length > most;
  //
  // ⚠️ Порядок этих двух **тот же, что в `run_auto_raids`**: сбор спрашивается
  // до прогноза. Прогноз ядро считает по **готовым** лапам (`ready_roster_of`),
  // поэтому у отряда, который весь спит, он всегда «провал» — и строка,
  // спросившая прогноз первым, называла следствие вместо причины: игрок читал
  // «прогноз: провал» там, где правило просто ждёт, пока коты выспятся, и шёл
  // чинить состав, который чинить не нужно.
  const gathering = holding && !over && node.fit === false;
  // Приписанной вещи нет на базе (§12.270): правило ждёт её, а не прогноза —
  // ядро спрашивает это тоже до `auto_outcome_full`.
  const undressed = node.undressed || [];
  const naked = holding && !over && !gathering && undressed.length > 0;
  // Кто-то из отряда ведёт урок (§12.346): правило ждёт конца урока. В ядре
  // спрашивается тоже после снаряжения и до прогноза (`teaching_of`).
  const teachers = node.teaching || [];
  const lesson =
    holding && !over && !gathering && !naked && teachers.length > 0;
  const weak =
    holding &&
    !over &&
    !gathering &&
    !naked &&
    !lesson &&
    (node.auto_fail || node.auto_share < 100);
  const state = nogate
    ? "выйти некуда"
    : blocked
      ? "недоступно"
      : over
        ? "отряд великоват"
        : gathering
          ? "ждёт сбора"
          : naked
            ? "нечего надеть"
            : lesson
              ? "ждёт конца урока"
              : weak
                ? node.auto_fail
                  ? "прогноз: провал"
                  : `прогноз: ${node.auto_share} %`
                : "автовылазка";
  const hold = nogate
    ? nogate
    : over
      ? `В отряде ${node.crew.length} котов, а больше ${most} этот заказ не ` +
        `уводит — и уходит он всегда полным составом узла, поэтому правило ` +
        `стоит. Вычеркните лишних в штабе вылазок`
      : gathering
        ? "Кто-то из отряда спит, ранен или ещё не вернулся. Правило уводит " +
          "всех разом, поэтому ждёт — само, без вашего участия"
        : naked
          ? `${undressed.join(", ")}: по приписке нужна вещь, которой нет на ` +
            `базе. Правило ждёт, пока она появится, — или снимите приписку ` +
            `в «Личном деле». Отправить как есть можно вручную, из штаба`
          : lesson
            ? `${teachers.join(", ")} ведёт урок. Правило дождётся его конца, ` +
              `а не оборвёт посередине. Отправить сейчас можно вручную, из ` +
              `штаба: учитель встанет с кафедры`
            : weak
              ? `Правило уводит отряд только на полной доле, а сейчас ` +
                `${
                  node.auto_fail
                    ? "прогноз — провал"
                    : `с добычи возьмут ${node.auto_share} %`
                }. Добавьте кота в отряд, оденьте бригаду или подучите «Вылазки» — ` +
                `и правило пойдёт само. Отправить как есть можно вручную, из штаба: ` +
                `там доля написана до нажатия`
              : "";
  // Слово — причина простоя, а не обычное состояние: его стоит показать
  // и у отряда в списке.
  const stuck = !!nogate || blocked || (!!hold && !node.busy);
  return { label, state, hold, blocked, nogate, stuck };
}

function ruleRow(node) {
  const { label, state, hold, blocked, nogate } = ruleState(node);
  return (
    `<div class="raid-rule${
      blocked || nogate ? " blocked" : ""
    }${hold ? " holding" : ""}">` +
    `<span${
      blocked
        ? ' data-tip="Заказ сейчас недоступен — почему, написано в штабе вылазок"'
        : hold
          ? ` data-tip="${hold}"`
          : ""
    }>${state}: «${label}»</span>` +
    "</div>"
  );
}

// Дверь рейки (§12.311, §12.316): глиф и подпись (её прячет узкая рейка). Имя едет в `data-door`, его первой
// строкой показывает подсказка, и причина отказа остаётся под ним словом.
function doorHtml(key, name) {
  return `<svg class="glyph door-glyph" data-door="${name}" aria-label="${name}"><use href="#g-door-${key}"/></svg><span class="door-label">${name}</span>`;
}

function mkTool(html, onClick) {
  const b = document.createElement("button");
  b.className = "tool";
  b.innerHTML = html;
  b.addEventListener("click", onClick);
  return b;
}

function activate(btn) {
  for (const b of document.querySelectorAll("#toolbar .tool:not(.toggle)")) {
    b.classList.remove("active");
  }
  if (btn) btn.classList.add("active");
}

// Своей кнопки у этого состояния нет (§12.212): «ничего не размечаю» — не
// инструмент в ряду прочих, а отсутствие разметки, и рамке вокруг него не на
// чём стоять. Гасим все кнопки разом (`activate(null)`) — погашенный тулбар и
// есть весь ответ. Зовут отсюда: Escape, `openOnly` на выходе из
// «Постройки», `folds` у дверей и нажатие мыши вне карты и палитры (§12.236).
function selectCursor() {
  mode = "cursor";
  // Инструмент кладётся из рук: и тайл, и объект. Иначе состояние переживает
  // выход из режима, а `modeChrome` и превью читают его как «в руке объект».
  buildStruct = -1;
  activate(null);
  applyModeChrome();
  askBuildMask(null);
}

// Режим стройки без инструмента: раздел «Постройка» раскрыт, а тайл ещё не
// взят. Клик по клетке в нём выводит из режима, как Escape (§12.457), — ни
// строит, ни выбирает котов.
function selectBuildIdle() {
  mode = "build";
  buildTile = null;
  buildStruct = -1;
  activate(null);
  applyModeChrome();
  askBuildMask(null);
}

// Плоская кнопка разбора (§12.448): сворачивает «Постройку» (`openOnly` кладёт
// её инструмент) и берёт свой. Повторный клик по взятой — выход из режима
// целиком: раздела под ней нет, и «режим без инструмента» тут ничего не значит.
function takeFlatTool(tile, btn) {
  // Кольцо «новое» (§12.449) гаснет на первом клике по самой кнопке.
  btn.classList.remove("fresh");
  if (btn.classList.contains("active")) {
    selectCursor();
    return;
  }
  selectBuild(tile, btn);
}

// Положить инструмент из рук: в раскрытой «Постройке» остаётся режим без
// инструмента, вне её — режима нет вовсе (§12.448).
function putDownTool() {
  if (openSection === "Постройка") selectBuildIdle();
  else selectCursor();
}

// Пустой тулбар не рисуется вовсе (§12.449): на старте в нём не видно ни
// одного раздела и ни одной кнопки — «Постройка» ждёт палитры, «Расчистить»
// первого разбора, «Правила» склада или лежанки, — и пустая рамка читалась
// как сломанное меню. Прячем `visibility`, а не `hidden`: место под ним
// `layout` по-прежнему вычитает, и карта не прыгнет под курсором, когда
// первая кнопка появится. Пишем только на изменении (§12.84).
function syncToolbarBare() {
  const bar = document.getElementById("toolbar");
  if (!bar) return;
  // Дверь «Приказы» (§12.451): видна, пока в панели есть хоть что-то.
  if (ordersDoor) {
    const none = [rubbleBtn, eraseBtn, rulesBox].every((b) => !b || b.hidden);
    if (ordersDoor.hidden !== none) ordersDoor.hidden = none;
    if (none && openSection === "Приказы") openOnly(null);
  }
  // С §12.451 тулбар — панель открытой двери: без раздела его нет.
  const bare =
    openSection === null || ![...bar.children].some((c) => !c.hidden);
  if (bar.classList.contains("bare") !== bare)
    bar.classList.toggle("bare", bare);
}

// Кнопка «Расчистить» видна, пока на карте есть завал (§12.432): без него
// инструменту нечего брать, и кнопка отвечала бы кликом «ничего».
// Ушёл последний — инструмент кладётся из рук.
//
// И только после первого разбора завала (§12.449, `rubble_met` из ядра):
// расчистку узнают с одной клетки — панель или приказ коту, — а инструмент на
// всю базу приходит следом. Признак монотонный, кнопка не пропадает.
function syncRubbleTool() {
  if (!rubbleBtn || !meta || !mapCells) return;
  const met = rubbleSeen === true;
  const any = mapCells.some((t) => isRubble(meta.palette[t]));
  const hide = !(met && any);
  if (rubbleBtn.hidden !== hide) rubbleBtn.hidden = hide;
  if (!any && mode === "build" && buildTile === RUBBLE_TOOL) putDownTool();
}

function toolInHand() {
  return mode === "build" && (buildStruct >= 0 || buildTile !== null);
}

// Шаг назад из режима стройки — один на Escape и короткий правый клик
// (§12.492): инструмент в руке кладётся первым шагом, раздел сворачивается
// вторым — вместе с ним уходит и режим.
function stepOutOfBuild() {
  if (toolInHand() && openSection === "Постройка") {
    selectBuildIdle();
  } else if (toolInHand() && openSection === "Приказы") {
    // «Расчистить» и «Снести» (§12.451): инструмент кладётся, панель
    // «Приказов» остаётся — её свернёт следующий шаг.
    selectCursor();
  } else {
    openOnly(null);
    if (mode !== "cursor") selectCursor();
  }
}

// Повторный щелчок по взятому инструменту кладёт его из рук (§12.307), а вместе
// с ним гаснут рамка кнопки и зелёный прогноз. Раздел остаётся раскрытым и режим
// стройки цел: игрок передумал насчёт инструмента, а не насчёт стройки.
function putDownIfHeld(btn) {
  if (!btn.classList.contains("active")) return false;
  selectBuildIdle();
  return true;
}

// Времени выбор инструмента не касается: паузу ставит только игрок (§12.86).
function selectBuild(i, btn) {
  if (putDownIfHeld(btn)) return;
  mode = "build";
  buildTile = i;
  buildStruct = -1;
  activate(btn);
  applyModeChrome();
  // Маску заказываем сразу, не дожидаясь движения мыши: игрок выбрал полку и
  // ведёт курсор на карту уже зная, куда её ставить нельзя.
  askBuildMask(null);
}

// Выбрать объект-штамп. Поворот сбрасывается: «повёрнутая» — свойство жеста,
// а не объекта, и подхваченная от прошлого инструмента четверть читалась бы
// как поломка (§12.162).
function selectStructure(i, btn) {
  if (putDownIfHeld(btn)) return;
  mode = "build";
  buildTile = -1;
  buildStruct = i;
  buildRot = 0;
  activate(btn);
  applyModeChrome();
  askBuildMask(null);
}

function showError(message) {
  const el = document.getElementById("error");
  el.hidden = false;
  el.textContent = "Ошибка воркера: " + message;
  console.error(message);
}

// --- скорость времени -----------------------------------------------------

// Текущий темп и тот, к которому возвращает пробел: пауза — это не «скорость 0
// навсегда», а снятая на минуту рука с руля, и вернуть игрок хочет тот темп,
// на котором остановился.
let speed = 1;
let lastSpeed = 1;

function setSpeed(s) {
  // Мусор до воркера не доходит: скорость приходит из разметки и с клавиш, и
  // одна опечатка в `data-speed` иначе тихо замораживает симуляцию.
  if (!Number.isFinite(s) || s < 0) return;
  // Темп ничего в тулбаре не трогает: ни раскрытый раздел, ни выбранный
  // инструмент (§12.86). «СТРОЙКА: Пол» поверх идущего ×10 — законное
  // состояние: разметка это команда на будущее, а не действие по живой карте, и
  // ждать паузы ради неё игрока никто не заставляет.
  if (s > 0) lastSpeed = s;
  speed = s;
  setPaused(s === 0);
  worker.postMessage({ type: "setSpeed", speed: s });
  for (const b of document.querySelectorAll(".speed")) {
    b.classList.toggle("active", Number(b.dataset.speed) === s);
  }
  // Мигают часы, а не кнопка «⏸»: нажатая кнопка отвечает на «что я сделал», а
  // застывший мир игрок читает по единственному месту, где время должно идти,
  // — и, не найдя там движения, решает, что игра повисла. Поэтому знак ставится
  // ровно туда, куда он смотрит с этим вопросом.
  tickEl.parentElement.classList.toggle("paused", s === 0);
}
// Только кнопки с самой скоростью: без фильтра сюда попадала соседняя «?», и
// клик по ней слал в воркер `Number(undefined)` — то есть останавливал время.
for (const b of document.querySelectorAll(".speed[data-speed]")) {
  b.addEventListener("click", () => setSpeed(Number(b.dataset.speed)));
}
// Партия начинается на ×1 (§12.304): на паузе стоящие коты читались зависшей
// игрой, и новый игрок не знал, что время надо пустить самому. Паузу ставит игрок.
setSpeed(1);

// Шаг котов едет здесь и больше нигде (§12.140). Вешается последним: до этой
// строки модуль ещё раскладывает состояние, которое `stepUnits` читает
// (`speed`), а первый кадр тикера придёт уже после.
app.ticker.add(stepUnits);
// Пульс рамки над руиной (§12.376): по настенным часам — это приглашение, а не
// мир, и на паузе ему стоять незачем.
app.ticker.add(() => {
  if (!ruinKey) return;
  const t = performance.now() / 260;
  for (const f of ruinFrames.children)
    f.alpha = 0.45 + 0.45 * Math.sin(t + f.phase);
});
// Свет — после шага котов: пятно у кота едет за уже сдвинутым узлом.
app.ticker.add((t) => lighting.frame(units, t.deltaMS, speed));

// Любой модал ставит время на паузу, а закрытый возвращает тот темп, что был
// до него (§12.254): окно читают и в нём решают, а мир за ним на ×10 уходит
// из-под решения. Правило одно на все окна реестра и на поздравление, поэтому
// живёт не в каждом `open*`/`close*`, а здесь — по состоянию, раз в кадр:
// переход из окна в окно (`closeOtherWindows` + открытие) внутри одного кадра
// паузу не снимает и не ставит заново.
//
// Паузу игрока модал не трогает: открыт на паузе — закрытие её оставит. А темп,
// выбранный игроком при открытом окне (пробел, цифры), закрытие не перебивает:
// вернуть прежний значило бы отменить его решение молча.
//
// ⚠️ **Штаб время не останавливает** (§12.306): в нём ждут сбора отряда после
// «Отправить», и на паузе отряд стоял, а игрок решал, что игра зависла.
// **«Наука» тоже** (§12.309): там смотрят, как идёт начатая тема.
//
// ⚠️ **Режим стройки — тоже участник** (§12.492): игроки забывали из него
// выйти и играли прямо в нём, каждым кликом ставя чертежи. Замерший мир
// забыть нельзя, а выход из режима и есть «коты, стройте». Снял паузу в
// режиме сам — это решение игрока, выход его не перебивает, как у окон.
const RUNNING_WINDOWS = new Set(["raid", "sci"]);
let modalWas = false;
let modalResume = null;
function syncModalPause() {
  const open =
    WINDOWS.some(([key, isOpen]) => !RUNNING_WINDOWS.has(key) && isOpen()) ||
    !finaleEl.hidden ||
    !menuEl.hidden ||
    (gameLive && mode !== "cursor");
  if (open === modalWas) return;
  modalWas = open;
  if (open) {
    modalResume = speed > 0 ? speed : null;
    if (modalResume !== null) setSpeed(0);
  } else {
    if (modalResume !== null && speed === 0) setSpeed(modalResume);
    modalResume = null;
  }
}
app.ticker.add(syncModalPause);
app.ticker.add(syncScreenBar);

// Экран встаёт **под шапку** (§12.301), а высота шапки не константа: в ней
// счёт ресурсов по избранному (§12.112), и он переносится на узком окне.
// Меряем сам узел, как ширины панелей у вписывания карты, — не переписываем
// число из CSS.
{
  const head = document.querySelector("header");
  const put = () =>
    document.documentElement.style.setProperty(
      "--header-h",
      `${head.getBoundingClientRect().height}px`,
    );
  new ResizeObserver(put).observe(head);
  put();
}
