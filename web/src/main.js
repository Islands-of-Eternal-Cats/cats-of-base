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
  setSoundQuiet,
  shiftHeld,
  soundQuiet,
  speed,
  standing,
  takeRaids,
  takeWorld,
} from "./state.js";
import { startWorker, worker } from "./command.js";
import { bindLate } from "./late.js";
import {
  HIDDEN_TILES,
  atStudy,
  autoKind,
  dayOf,
  days,
  doorTileClosed,
  itemKnownName,
  nodeAt,
  structOfTile,
  tileDefAt,
} from "./labels.js";
import {
  HAND_DOORS,
  HAND_REFUSALS,
  HAND_WORDS,
  handAimKey,
  handOnCell,
  lastHand,
  setLastHand,
} from "./hand.js";
import { syncTradeButtons } from "./market.js";
import {
  NEWS_SEEN_KEY,
  RULE_DOOR,
  markNewsSeen,
  newlyOpen,
  newsKey,
  newsPending,
  readNews,
  ruleDefsAt,
  setNewsSeen,
} from "./news.js";
import { initCatPanel, renderCatPanel } from "./panels/cat.js";
import {
  cellSection,
  initCellPanel,
  isRubble,
  renderCellPanel,
} from "./panels/cell.js";
import { renderTradePanel } from "./panels/deals.js";
import { lessonFrac } from "./panels/desk.js";
import { finaleEl } from "./panels/finale.js";
import {
  GOALS_OPEN_KEY,
  goalDef,
  goalPartLabel,
  initGoals,
  renderGoalsPanel,
  setGoalsDoneSeen,
  setGoalsOpen,
  setGoalsUi,
} from "./panels/goals.js";
import { initNews, renderNews } from "./panels/news.js";
import { renderNotePanel } from "./panels/note.js";
import {
  initRaidPanel,
  renderCaptivePanel,
  renderMissionPanel,
} from "./panels/raids.js";
import { initTickers, renderTickers } from "./panels/tickers.js";
import {
  noteSkillUps,
  setSkillLevelsSeen,
  showToast,
} from "./panels/toasts.js";
import { initWatch, renderWatch } from "./panels/watch.js";
import {
  initWorkPanel,
  renderCraftPanel,
  renderResearchPanel,
} from "./panels/work.js";
import { craftItem, incomingByItem, itemsIn, owedByItem } from "./recipes.js";
import {
  WHEEL_GAP,
  setWheelGesture,
  wheelGesture,
  wheelKind,
} from "./wheel.js";
import { mkTool } from "./ui/dom.js";
import {
  costChips,
  doorHtml,
  glyphHtml,
  installGlyphSprite,
  itemGlyph,
} from "./ui/glyph.js";
import { hideLiveTip, liveTitle, refreshLiveTip } from "./ui/livetip.js";
import { endNumEdit } from "./ui/numedit.js";
import { esc } from "./ui/text.js";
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
import { lairCamp, shownLairs } from "./hq/places.js";
import { syncRadioPop } from "./hq/radio.js";
import { gateHint } from "./hq/raids.js";
import { onSquadRenamed } from "./hq/rename.js";
import {
  autoOutSeen,
  camEdges,
  camLeads,
  crewEdit,
  raidWinAt,
  raidWinOpen,
  setAutoOutSeen,
  setCrewEdit,
  setHomeReport,
  setHomeRevealDue,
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
  unitsAt,
  cellIsArmed,
  openNewsTarget,
  toggleToolDoor,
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
initCellPanel();
const menuEl = document.getElementById("mainmenu");
const countdownEl = document.getElementById("countdown");
initHqClicks();
const setWinEl = document.getElementById("setwin");
initTickers();
initCatPanel();
initWorkPanel();
initRaidPanel();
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
    setSoundQuiet(true);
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
    setGoalsDoneSeen(null);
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
    setSkillLevelsSeen(null);
    setAutoOutSeen(null);
    autoOutWho.clear();
    storyResume = null;
    setHomeReport(null);
    resetWiki();
    // Свёрнутость панели миру не принадлежит — это выбор игрока о своём экране,
    // и новая партия его не отменяет; берём то же, что и при загрузке страницы.
    setGoalsOpen(localStorage.getItem(GOALS_OPEN_KEY) === "1");
    setGoalsUi(null); // ...и каркас: палитра целей у нового мира своя (§12.118)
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
    setLastHand(m.hand ?? null);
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
    setSoundQuiet(false);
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

initWatch();

// База на карте штаба (§12.422): `home_met` из ядра, как видел его вид.
// Переход `false → true` — осмотр входа выполнен, и значок базы проявляется
// из «?» вспышкой (`homeRevealDue`) — сразу, если штаб открыт, иначе при
// следующем входе в него. Загруженная партия базовой линией не вспыхивает.
let homeMetSeen = null;
initGoals();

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
let handKey = "";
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
initNews();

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
