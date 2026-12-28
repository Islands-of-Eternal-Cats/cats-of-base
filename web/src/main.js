// Главный поток: PixiJS-рендер + ввод игрока. Логики нет — рисуем данные из воркера
// и шлём команды (постройка тайлов, приказы движения).

import { Application, Container, Graphics, Text } from "pixi.js";
import { ITEM_GLYPHS, RUIN_GLYPHS, TILE_GLYPHS } from "./glyphs.js";
import { createLighting } from "./light.js";
import {
  COVERS_CELL,
  LOOKS_LIKE,
  drawGlass,
  drawGrid,
  drawOblique,
  prop as obliqueProp,
  sconceCells,
  surfaceRise,
  wallRise,
} from "./oblique.js";
import { articleTarget, hasArticle, loadWiki } from "./wiki.js";
import {
  play,
  setBusOn,
  setMuted,
  setPaused,
  setVolume,
  soundPrefs,
} from "./sound.js";
import {
  autoOpen,
  autoTidy,
  buildRot,
  buildStruct,
  buildTile,
  captives,
  exitSeen,
  exits,
  fame,
  favorites,
  lastSnap,
  mapCells,
  meta,
  mode,
  money,
  noteSpeed,
  openSection,
  orders,
  posts,
  selectedCell,
  selectedUnits,
  setBuildRot,
  setBuildStruct,
  setBuildTile,
  setExitSeen,
  setLastSnap,
  setMapCells,
  setMeta,
  setMode,
  setOpenSection,
  setSelectedCell,
  setSelectedUnits,
  setShiftHeld,
  shiftHeld,
  speed,
  standing,
  stock,
  takeRaids,
  takeWorld,
  tickers,
} from "./state.js";
import { sendAction, startWorker, worker } from "./command.js";
import { bindLate } from "./late.js";
import {
  AUTO_LABEL,
  HIDDEN_TILES,
  JOB_TIPS,
  atStudy,
  autoKind,
  dayOf,
  days,
  doorTileClosed,
  factionName,
  gearLine,
  itemKnownName,
  itemLabel,
  itemName,
  missionLabel,
  nodeAt,
  nodeNameAt,
  pawsLine,
  perkLabel,
  recipeLabel,
  skillLabel,
  structOfTile,
  tileDefAt,
  tutorWaitWord,
} from "./labels.js";
import {
  dealIsShipped,
  dealSize,
  quoteOf,
  rateText,
  sellOnly,
  syncTradeButtons,
  tradeState,
} from "./market.js";
import {
  NEWS_SEEN_KEY,
  RULE_DOOR,
  liveNews,
  markNewsSeen,
  newlyOpen,
  newsKey,
  newsPending,
  newsSeen,
  newsWikiKey,
  readNews,
  ruleDefsAt,
  setNewsSeen,
} from "./news.js";
import {
  craftItem,
  craftStateText,
  incomingByItem,
  itemsIn,
  owedByItem,
} from "./recipes.js";
import {
  WHEEL_GAP,
  setWheelGesture,
  wheelGesture,
  wheelKind,
} from "./wheel.js";
import { needBars, skillBlock } from "./ui/bars.js";
import { mkTool, onPanelClick, orderChildren } from "./ui/dom.js";
import {
  costChips,
  doorHtml,
  glyphHtml,
  installGlyphSprite,
  itemGlyph,
} from "./ui/glyph.js";
import { hideLiveTip, liveTitle, refreshLiveTip } from "./ui/livetip.js";
import { endNumEdit } from "./ui/numedit.js";
import { portraitHtml } from "./ui/portrait.js";
import { esc, plural, scaleText } from "./ui/text.js";
import { wikiMark } from "./ui/wikimark.js";
import { mkWindow } from "./ui/window.js";
import {
  binWinAt,
  binWinOpen,
  closeBinWindow,
  openBinWindow,
  syncBinWindow,
} from "./windows/bin.js";
import {
  buyWinOpen,
  closeBuyWindow,
  openBuyWindow,
  syncBuyWindow,
} from "./windows/buy.js";
import {
  closeDossier,
  dossierAt,
  dossierOpen,
  initDossier,
  openDossier,
  syncDossier,
} from "./windows/dossier.js";
import {
  closeHireWindow,
  hireWinOpen,
  openHireWindow,
  syncHireWindow,
  syncRecruitButtons,
} from "./windows/hire.js";
import {
  WINDOWS,
  closeAllWindows,
  closeAnyWindow,
  closeOtherWindows,
  setWikiBack,
  topWindow,
} from "./windows/manager.js";
import {
  closeSciWindow,
  openSciWindow,
  sciWinOpen,
  syncSciWindow,
  syncTopicButtons,
  topicPct,
  topicState,
} from "./windows/science.js";
import { closeSlotPop } from "./windows/slots.js";
import {
  closeStockWindow,
  initStock,
  keepsakeGone,
  openStockWindow,
  stockWinOpen,
  syncCraftSize,
  syncStockWindow,
} from "./windows/stock.js";
import {
  closeWikiWindow,
  initWiki,
  newsToldByWiki,
  noteWikiOpened,
  openWikiDoor,
  resetWiki,
  setWikiMuteBox,
  setWikiPopups,
  whenWikiFree,
  wikiMuteBox,
  wikiOpen,
  wikiPopups,
} from "./windows/wiki.js";
import { aimLair, aimRaid, dropMapPick } from "./hq/aim.js";
import { initHqCam } from "./hq/cam.js";
import { initHqClicks } from "./hq/clicks.js";
import { setSkillPin, skillPin, skillShow } from "./hq/crewline.js";
import { initHqMap } from "./hq/map.js";
import { huntDef, lairCamp, lairLabel, shownLairs } from "./hq/places.js";
import { syncRadioPop } from "./hq/radio.js";
import {
  gateHint,
  gatherWord,
  jobLabel,
  ledRaidOf,
  lootShare,
  raidHead,
  raidKey,
  raidName,
  roadCutWord,
  sceneRaid,
  squadMark,
} from "./hq/raids.js";
import { onSquadRenamed } from "./hq/rename.js";
import {
  NEARBY_X,
  autoOutSeen,
  camEdges,
  camLeads,
  crewEdit,
  raidDone,
  raidWinAt,
  raidWinOpen,
  setAutoOutSeen,
  setCrewEdit,
  setHomeReport,
  setHomeRevealDue,
  setRunning,
  siteView,
} from "./hq/state.js";
import {
  closeRaidWindow,
  openRaidWindow,
  renderRaidWindow,
  slotHost,
} from "./hq/window.js";
import { initWorkers } from "./hq/workers.js";

bindLate({
  selectUnit,
  openOnly,
  selectCursor,
  updateSelectionOverlay,
  syncRadioPop,
  slotHost,
  syncDossier,
  setSpeed,
});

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

installGlyphSprite();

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
initHqClicks();
const setWinEl = document.getElementById("setwin");

const toastsEl = document.getElementById("toasts");
const newsEl = document.getElementById("news");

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
// «×» панели клетки снимает выбор с клетки; выбранные коты остаются.
onPanelClick(cellEl, ".cat-x", () => {
  setSelectedCell(null);
  updateSelectionOverlay();
  cellEl.hidden = true;
});
// «Снять с учёбы» (§12.147) — третья кнопка панели клетки после «на склад» и
// «Отменить», и по тому же правилу: она стоит у той клетки, о которой говорит.
// Ключ — сам кот: за партами одного домена их бывает несколько.
// Дверь в «Личное дело» из панели кота. Осмотр, а не команда: мимо
// `sendAction`, выделение не трогаем (§12.57). Делегированием — панель живёт
// один кадр (§12.84).
onPanelClick(catEl, ".cat-file", (node) => openDossier(node.dataset.id));
// «×» панели кота отпускает всех выбранных: оставь прочих — и на место закрытой
// панели тут же встала бы панель соседа. Клетку не трогает — у неё панель своя.
onPanelClick(catEl, ".cat-x", () => {
  setSelectedUnits([]);
  updateSelectionOverlay();
  catEl.hidden = true;
});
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
initDossier();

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
let tidyBtn = null; // кнопка «Убирать сам»: подсветку ей ставит снимок (§12.96)
let autoRest = true; // и сами бросают работу на исходе сил (§12.33)
let lastHand = null; // ответ ядра по выбранной клетке (§12.303)
let lastHover = null; // тот же ответ по клетке под курсором — цвет рамки наведения
let hoverTile = null; // клетка под курсором (только в режиме курсора)
let hoverDrawn = ""; // по какому ответу рамка наведения нарисована последней
let dragFrom = null; // якорь рамки (клетка, где нажали), null = не тянем
let dragTo = null; // текущий угол рамки; переживает выход курсора за карту

// Раздел вылазок — единственный, который перерисовывается целиком (§12.66):
// строка на отряд, а состав и занятость узла меняются каждым снапшотом. Массива
// живых кнопок у него поэтому нет — только контейнер.
let raidDoor = null;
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

const tileButtons = []; // кнопки палитры, закрытые технологией (§12.27)
const tileHints = []; // все кнопки палитры: причина отказа словом (§12.157)
// Кнопки объектов-штампов, закрытых технологией (§12.162): прячет их тот же
// код, что прячет закрытые тайлы, — палитра это инструмент, а не витрина
// (§12.126).
const structButtons = [];

// --- worker ---------------------------------------------------------------

// Сохранение партии (§12.45). Слот один: снимок описывает мир целиком, а
// выбирать между слотами пока нечем — ни смерти, ни отката в игре нет.
const SAVE_KEY = "sp.save.v1";
/// Автосейв, который не подошёл к текущей версии игры (§12.535): продолжить его
/// здесь нельзя, но он подойдёт к прежней сборке — меню отдаёт его файлом.
const SAVE_OLD_KEY = "sp.save.old";
// Главное меню встаёт ровно один раз за загрузку страницы (§12.465): `ready`
// приходит и после загрузки снимка, и после новой партии. Автосейв больше не
// поднимается молча — его продолжает пункт «Продолжить».
let menuShown = false;

startWorker();
worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === "ready") {
    // Окна прошлого мира закрываются (§12.375): новая партия и загрузка
    // начинаются с базы. Иначе штаб, открытый в прошлой партии, оставался на
    // экране — до прокопа, когда двери «Вылазки» ещё нет. Закрываем **до**
    // смены `meta`: закрытие гасит новости по открытому окну, и делать это
    // обязано против того мира, чьё окно открыто. Без звука — это не жест.
    setWikiBack(null);
    for (const [, isOpen, close] of WINDOWS) if (isOpen()) close();
    // Звук событий мира молчит до первого снимка нового мира: иначе загрузка
    // партии прозвучит залпом новостей и возвращений (§12.253).
    soundQuiet = true;
    awaySeen = null;
    knownSeen = -1;
    rubbleSeen = null;
    teachSeen = null;
    setMeta(m.meta);
    paletteColors = meta.palette.map((p) => hex(p.color));
    itemColors = (meta.items ?? []).map((i) => hex(i.color));
    // Новая партия и поднятый снимок выделения не наследуют: панель клетки
    // говорила бы о старом мире, а взведённый приказ — о котах, которых нет.
    setSelectedCell(null);
    setSelectedUnits([]);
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
    setExitSeen(null);
    homeMetSeen = null;
    setHomeRevealDue(false);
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
    setAutoOutSeen(null);
    autoOutWho.clear();
    storyResume = null;
    setHomeReport(null);
    resetWiki();
    // Свёрнутость панели миру не принадлежит — это выбор игрока о своём экране,
    // и новая партия его не отменяет; берём то же, что и при загрузке страницы.
    goalsOpen = localStorage.getItem(GOALS_OPEN_KEY) === "1";
    goalsUi = null; // ...и каркас: палитра целей у нового мира своя (§12.118)
    // ...и выбранный на карте участок: палитра участков у нового мира своя, и
    // индекс от прошлого указал бы на чужое место (§12.198). Сами узлы графа
    // пересоберутся вместе с каркасом штаба.
    dropMapPick();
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
    // Снимок не подошёл к текущим правилам. Автосейв откладываем, а не
    // стираем (§12.535); отказ **файла** слот не трогает вовсе.
    if (m.slot) shelveSave();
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

/// Отложить неподошедший автосейв под свой ключ (§12.535). Сперва снимаем
/// старый: двум снимкам разом может не хватить места в хранилище. Не
/// поместился и так — возвращаем на прежнее место, терять его нельзя.
function shelveSave() {
  const json = localStorage.getItem(SAVE_KEY);
  if (json === null) return;
  localStorage.removeItem(SAVE_KEY);
  try {
    localStorage.setItem(SAVE_OLD_KEY, json);
  } catch {
    localStorage.setItem(SAVE_KEY, json);
  }
}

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
  setMapCells(map.cells);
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

/// Время внутри суток. Сутки растягиваются на 24 часа независимо от того,
/// сколько в них тиков, — иначе подпись пришлось бы менять вместе с балансом.
function clockOf(tick) {
  const len = meta?.day ?? 0;
  if (len <= 0) return "";
  const part = (tick % len) / len;
  const mins = Math.floor(part * 24 * 60);
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

function renderSnapshot(snap) {
  setLastSnap(snap);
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
  takeWorld(snap);
  if (tidyBtn) {
    tidyBtn.classList.toggle("on", autoTidy);
    // До «Автоуборки» тумблера нет вовсе (§12.401, §12.126): кнопка, которая
    // ничего не включает, — отказ без причины, а кучи до темы метят руками.
    tidyBtn.hidden = !autoOpen.tidy;
  }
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

  takeRaids(snap);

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
  let rot;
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
      "</div>" +
      '<button class="cat-x" data-key="cat-x" aria-label="Закрыть">×</button></div>',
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
    `<div class="cat-head"><div class="cat-name">${def ? wikiMark(`tile:${def.id}`) : ""}` +
      `${esc(name)} <span class="cell-at">${x}, ${y}</span></div>` +
      '<button class="cat-x" data-key="cell-x" aria-label="Закрыть">×</button></div>',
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
      // Ключ вылазки — из приписки или подхвата (§12.515); у свободных котов
      // отряда нет, и ускорение берём у самой вылазки.
      const led =
        ledRaidOf(on) ??
        (snap.missions ?? []).find(
          (m) => m.x === on.post_x && m.y === on.post_y,
        );
      out.push(
        `на связи ${esc(on.id)}` +
          (led
            ? ` · ${esc(raidName(led))}: дорога ${roadCutWord(led.boost ?? 0)}`
            : ""),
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
function renderMissionPanel(list) {
  const raidsOut = (list ?? []).filter((m) => !sceneRaid(m));
  // Идущие вылазки — по заказу, а не по счёту: кнопка гасится именно у своей
  // (§12.59). У зачистки ключ — заказ и очаг (§12.315): в разные очаги идут
  // разные отряды, и занят только тот, куда уже пошли.
  // Отработавшие заказа не держат (§12.563).
  setRunning(new Set(
    raidsOut.filter((m) => !raidDone(m)).map((m) => raidKey(m.def, m.spot)),
  ));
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
  // значат для игрока ничего — тем же доводом `costFacts` переводит их в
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
  if (!node.crew.length) return "В группе никого — щёлкните строку и наберите";
  return node.crew
    .map((id) => ((node.unfit ?? []).includes(id) ? `${id} (не готов)` : id))
    .join(" · ");
}

/// Награда вылазки словами — та же, что рисует `missionLoot` в штабе, но
/// текстом: подсказка это `textContent`, и глифам в ней места нет (§12.125).
///
/// Доля прогноза применена здесь же, а не названа отдельным «× 60 %»: в строке
/// отряда она уже стоит вердиктом, и второй раз просить игрока умножать в уме
/// незачем. Незнакомую вещь зовём «??» — тем же `itemName`, что и карточка
/// заказа (§12.131).
///
/// Место с запасом (§12.546) отдаёт не полную порцию, а сколько лежит: её
/// называет сама вылазка (`MissionSnap::loot`), и на дороге домой это уже ноша.
function missionGainsText(def, share, m) {
  if (!def || share <= 0) return "";
  if (def.rescue) return "выносят пленного";
  const own = def.reserve || def.hunts;
  const loot = own
    ? (m.loot ?? []).map(([i, n]) => [(meta.items ?? [])[i]?.id, n])
    : def.loot instanceof Map
      ? [...def.loot.entries()]
      : Object.entries(def.loot ?? {});
  const cut = own ? lootShare(m) : share;
  const parts = loot
    .map(([id, n]) => {
      const i = (meta.items ?? []).findIndex((it) => it.id === id);
      const got = Math.floor((n * cut) / 100);
      return i >= 0 && got > 0 ? `${itemName(i)} \u00d7${got}` : "";
    })
    .filter(Boolean);
  // Известность с долей исхода и остатком места — из ядра (§12.547).
  if (m.fame > 0) parts.push(`известность +${m.fame}`);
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
  const gains = missionGainsText(def, m.share, m);
  if (gains) out.push(`награда: ${gains}`);
  // Цена провала — долей от полной шкалы и **тем же выражением**, каким её
  // называет штаб (`costFacts`): сырое число из рулсета игрок не с чем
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

/// Строки карточки: только те, с кем сделка идёт сейчас (§12.544) — правило
/// автопродажи без сделки строки не даёт, оно видно в окне «Ресурсы». Порядок —
/// по индексу палитры, а не по порядку встречи: иначе строки переставлялись бы
/// от того, какую сделку закрыли раньше.
function factionRows(g) {
  return [...g.byFaction]
    .sort((a, b) => a[0] - b[0])
    .map(([faction, deal]) => ({ faction, deal }));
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
    setSelectedUnits([...w.units]);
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
  // Сделок нет — нет и панели, даже если правило автопродажи стоит (§12.544).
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
      const many = ` · ×${d.shipped}${d.filling ? `+${d.filling}` : ""}`;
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
      const money = !g.buying ? `<b>${d.money}¤</b>` : "";
      rows.push(
        `<div class="cat-row cat-sub" data-tip="${esc(dealTip(d, g.buying))}">` +
          `<span>${who}${many}</span>${money}</div>`,
      );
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
// База на карте штаба (§12.422): `home_met` из ядра, как видел его вид.
// Переход `false → true` — осмотр входа выполнен, и значок базы проявляется
// из «?» вспышкой (`homeRevealDue`) — сразу, если штаб открыт, иначе при
// следующем входе в него. Загруженная партия базовой линией не вспыхивает.
let homeMetSeen = null;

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
        if (g?.done) showAchievement(g);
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
    showAchievement(award);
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
// Кто ушёл на сюжетный выход, по заказу: на возвращении заказа в снимке уже
// нет, а доклад называет кота по имени.
const autoOutWho = new Map();
// Темп, с которого сюжетный выход сбросил на ×1 (§12.436): вернётся вместе с
// докладом. `null` — не сбрасывали (игрок и так шёл на ×1 или на паузе).
let storyResume = null;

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
      setHomeReport({ who: autoOutWho.get(def) ?? "", def, resume });
      if (speed > 0) setSpeed(0);
      whenWikiFree(() => raidWinOpen || openRaidWindow());
    }
  }
  setAutoOutSeen(now);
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
function showAchievement(g) {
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
    showChallengeEnd(due);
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
  showChallengeEnd(g);
}

/// Экран итога: один на оба исхода, и путей дальше у него четыре —
/// «Продолжить», «Начать сначала», «Загрузить сохранение», «В главное меню».
/// Промах по сроку не кончает партию (§12.158): «Продолжить» оставляет мир
/// целым, и отсчёт уступает обычному дню.
function showChallengeEnd(g) {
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
  setNewsSeen(new Set());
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

/// Режим, выбранный в главном меню (§12.521). Живёт, пока меню открыто: заранее
/// не выбрано ничего (§12.526) — залитая строка рядом с «Продолжить» читалась
/// как уже принятое решение. Без цели со сроком в рулсете испытания нет, режим
/// один, и выбирать не из чего.
let menuModePick = null;

function menuMode() {
  return challengeDef() ? menuModePick : "free";
}

function hideMainMenu() {
  menuEl.hidden = true;
  menuModePick = null;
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
  // Режим выбирают, а запускает «Старт» (§12.521): клик по режиму мира не
  // трогает, поэтому галочка пролога стоит рядом с кнопкой — между выбором и
  // запуском. Видна она только тому, кто пролог прошёл (§12.501): новичку
  // раскоп у портала и есть обучение. Что она делает — подсказкой у «i».
  const skip = prologueSkipped();
  const prologue = prologuePassed()
    ? `<span class="menu-opt">` +
      `<label class="menu-check${skip ? " on" : ""}" data-menu="prologue">` +
      `<i class="menu-box-tick">${skip ? "✓" : ""}</i>пропустить пролог` +
      `${DEBUG ? " · отладка" : ""}</label>` +
      `<span class="menu-info" data-tip="${esc(PROLOGUE_TIP)}">i</span></span>`
    : "";
  const mode = menuMode();
  const choice = (act, label, sub) =>
    `<button class="menu-item menu-mode${mode === act ? " on" : ""}" ` +
    `role="radio" aria-checked="${mode === act}" data-menu="${act}">` +
    `<i class="menu-dot"></i><div><b>${esc(label)}</b>` +
    `<span>${esc(sub)}</span></div></button>`;
  const modes = [
    choice("free", "Свободная игра", "без сроков: база растёт, как захотите"),
  ];
  if (cdef) {
    modes.push(
      choice(
        "challenge",
        `Испытание: ${(cdef.label || cdef.id).toLowerCase()}`,
        `${month ? `за ${month}` : "к сроку"}: ${cdef.hint || ""}`,
      ),
    );
  }
  // Без выбранного режима «Старт» погашен и называет причину (§12.53, §12.526).
  // Залит он, только когда продолжать нечего: иначе главное — «Продолжить».
  const startLook = !mode
    ? ` off" aria-disabled="true" data-tip="Сначала выберите режим`
    : head
      ? ""
      : " primary";
  const start =
    `<div class="menu-start-row">${prologue}` +
    `<button class="menu-start${startLook}" data-menu="start">Старт</button></div>`;
  menuEl.innerHTML =
    `<div class="menu-box"><div class="menu-title">SP / Эсперы</div>` +
    head +
    `<div class="menu-cap">Новая игра</div>` +
    `<div role="radiogroup" aria-label="Режим новой игры">${modes.join("")}</div>` +
    start +
    `<div class="menu-sep"></div>` +
    item("load", "Загрузить файл", "снимок партии с диска", false) +
    (localStorage.getItem(SAVE_OLD_KEY) !== null
      ? item(
          "old",
          "Скачать прежнюю партию",
          "автосохранение от другой версии игры: здесь оно не загрузится",
          false,
        )
      : "") +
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
    if (saved === null) {
      // Слот опустел, пока меню стояло (соседняя вкладка): за меню заглушка,
      // и пускать в неё игрока нельзя (§12.535).
      showMainMenu();
      return;
    }
    hideMainMenu();
    worldAsked = true;
    worker.postMessage({ type: "load", json: saved, slot: true });
  } else if (act === "free" || act === "challenge") {
    menuModePick = act;
    showMainMenu();
    // Меню собрано заново — фокус клавиатуры возвращаем на выбранный режим.
    menuEl.querySelector(`[data-menu="${act}"]`)?.focus();
  } else if (act === "start") {
    const mode = menuMode();
    if (!mode) return;
    // Партия, которую затрёт новая, — идущая или в автосейве, — спрашивается:
    // автосохранение перепишет её через десяток секунд.
    const loses = gameLive || localStorage.getItem(SAVE_KEY) !== null;
    if (loses && !confirm("Начать новую партию? Текущая будет потеряна.")) {
      return;
    }
    startGame(mode);
  } else if (act === "load") {
    pickSaveFile();
  } else if (act === "old") {
    const old = localStorage.getItem(SAVE_OLD_KEY);
    if (old !== null) download(`sp-save-old-${stamp()}.json`, old);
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

// Название вылазки по индексу палитры — панели узла и миссии говорят о ней
// одним и тем же словом.

function topicLabel(def) {
  const d = (meta.research ?? [])[def];
  return d?.label || d?.id || "?";
}

function techLabel(id) {
  const def = (meta.research ?? []).find((r) => r.id === id);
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
  if (!add) setSelectedUnits([id]);
  else if (selectedUnits.includes(id))
    setSelectedUnits(selectedUnits.filter((u) => u !== id));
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
  setSelectedCell({ x: t.tx, y: t.ty });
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
  // Повторный клик, которому нечего приказать, снимает выделение, как Escape
  // (§12.430, §12.537): иначе он не делал бы ничего.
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
  } else if (cellReleases()) {
    setSelectedUnits([]);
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
  squad: "штаб группы",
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

// Снимет выделение — если приказывать некому или нечего. Котов не выбрано и на
// клетке кота нет (§12.430; с котом на клетке второй клик снова выбирает его,
// см. `command`) — либо выбраны, но клетка им не отвечает (§12.537): скала, на
// которую не встать, или отказ, уже названный в панели. Ответ ядра про эту
// клетку ещё не пришёл — не решаем: полка и завал тоже непроходимы, а приказ
// у них есть.
function cellDeselects() {
  if (!selectedCell) return false;
  const { x, y } = selectedCell;
  if (!selectedUnits.length) return !unitAt(x, y);
  if (lastHand?.key !== handAimKey()) return false;
  const hand = handOnCell();
  return hand ? !!HAND_REFUSALS[hand] : !isWalkable(x, y);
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
      setWheelGesture({ kind: wheelKind(e), at: now });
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
  // В штабе те же клавиши ведут его карту (§12.556).
  const over = topWindow()?.[0];
  if (over === "raid") {
    siteView?.key(e);
    return;
  }
  // Окно накрывает карту, и стрелки в нём — его прокрутка, а не камера.
  if (over) return;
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
  setSelectedCell(null);
  setSelectedUnits([]);
  updateSelectionOverlay();
}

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

// Shift держат, а не нажимают: кнопки сделок и рецептов обязаны перерисоваться
// на зажатие и на отпускание. `blur` здесь не перестраховка — отпустят клавишу
// в другом окне, и кнопка навсегда останется «×25».
function setShift(on) {
  if (shiftHeld === on) return;
  setShiftHeld(on);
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
    setBuildRot((buildRot + 1) % 4);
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
    if (skillPin && topWindow()?.[0] === "raid") {
      setSkillPin("");
      skillShow();
      return;
    }
    // Правка состава (§12.359) — внутри штаба, значит снимается раньше окна.
    if (crewEdit && topWindow()?.[0] === "raid") {
      setCrewEdit(null);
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

// Разделы тулбара: раскрыт ровно один. Инструментов стало на четыре механики
// больше, чем помещается в экран, и список уезжал под записку — а листать
// скроллом то, чем пользуешься каждые пять секунд, хуже, чем один клик.
const sections = [];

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
  setOpenSection(title);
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
    liveTitle(raidDoor, "Кто в какой группе, чем занят и куда его отправить");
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
  setWikiMuteBox(document.createElement("input"));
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

  // Камера карты штаба (§12.556).
  for (const [key, on, label, tip] of [
    [
      "sp-cam-lead",
      camLeads,
      "Камера ведёт",
      "Выбрали место — камера сама покажет базу и дорогу к нему",
    ],
    [
      "sp-cam-edge",
      camEdges,
      "Сдвиг у края экрана",
      "Подвели мышь к краю карты — карта едет в ту сторону",
    ],
  ]) {
    const row = document.createElement("label");
    row.className = "tool wiki-mute-opt";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = on();
    box.addEventListener("change", () =>
      localStorage.setItem(key, box.checked ? "1" : "0"),
    );
    row.append(box, label);
    liveTitle(row, tip);
    game.appendChild(row);
  }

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

initWorkers();

initHqMap();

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
  // Рейдеры сели на стоянку (§12.552). Где именно и кто — покажет карта: имени
  // у стоянки нет, а ступень игроку ещё не известна.
  if (n.kind === "lair") return ["на карте штаба", "видели рейдеров"];
  if (n.kind === "lair_found") return lairFoundText(n.def);
  const label = name(meta?.research, n.def);
  return n.opened
    ? ["лаборатория готова к теме", label]
    : ["тема закрылась", label];
}

// Логово раскрыто (§12.554): кто нашёл — из ядра (`LairSnap::by`), что нашли —
// его ступень: за ней и ходили.
function lairFoundText(camp) {
  const l = shownLairs().find((o) => lairCamp(o) === camp);
  const what = esc(l ? lairLabel(l) : "Логово");
  if (l?.by === "grown") return ["рейдеры разбили", what];
  const patron = meta?.missions?.[huntDef()]?.patron;
  return l?.by === "patron" && patron
    ? [`${esc(factionName(patron))} называет логово рейдеров`, what]
    : ["обнаружено логово рейдеров", what];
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
    openRaidWindow(null, null, null, () => aimRaid(def));
  } else if (kind === "lair" || kind === "lair_found") {
    const l = shownLairs().find((o) => lairCamp(o) === def);
    openRaidWindow(null, null, null, () => l && aimLair(l));
  }
  else if (kind === "recruit") openHireWindow();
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
    // «Видели рейдеров» про логово, которое уже раскрыли, — вчерашнее (§12.554).
    if (
      n.kind === "lair" &&
      shownLairs().some((l) => l.known && lairCamp(l) === n.def)
    )
      return false;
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
      setHomeRevealDue(true);
    }
    if (exitSeen === null) setExitSeen(exitNow);
    else if (exitNow && !exitSeen) {
      setExitSeen(true);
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
        ? `Свободные коты уходят без стола · ${nogate}`
        : (nogate ?? "Кто в какой группе, чем занят и куда его отправить"),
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
      newsPending("lair").length +
      newsPending("lair_found").length +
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

initWiki();
WINDOWS.push(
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
);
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
initStock();
app.ticker.add((t) => siteView?.tick(t.deltaMS));
initHqCam();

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
  setMode("cursor");
  // Инструмент кладётся из рук: и тайл, и объект. Иначе состояние переживает
  // выход из режима, а `modeChrome` и превью читают его как «в руке объект».
  setBuildStruct(-1);
  activate(null);
  applyModeChrome();
  askBuildMask(null);
}

// Режим стройки без инструмента: раздел «Постройка» раскрыт, а тайл ещё не
// взят. Клик по клетке в нём выводит из режима, как Escape (§12.457), — ни
// строит, ни выбирает котов.
function selectBuildIdle() {
  setMode("build");
  setBuildTile(null);
  setBuildStruct(-1);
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
  setMode("build");
  setBuildTile(i);
  setBuildStruct(-1);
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
  setMode("build");
  setBuildTile(-1);
  setBuildStruct(i);
  setBuildRot(0);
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

// Темп, к которому возвращает пробел (см. `speed` в `state.js`).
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
  noteSpeed(s);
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
