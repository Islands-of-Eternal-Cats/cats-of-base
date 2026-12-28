// Главный поток: PixiJS-рендер + ввод игрока. Логики нет — рисуем данные из воркера
// и шлём команды (постройка тайлов, приказы движения).

import { TILE_GLYPHS } from "./glyphs.js";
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
  autoKind,
  dayOf,
  days,
  doorTileClosed,
  itemKnownName,
  structOfTile,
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
import { initCam, layout, setCam } from "./map/cam.js";
import { syncUnits, unitTiles, units } from "./map/cats.js";
import {
  COLORS,
  TILE,
  paletteColors,
  setItemColors,
  setPaletteColors,
} from "./map/const.js";
import { drawMap } from "./map/floor.js";
import { initMarks, syncRuins, updateSelectionOverlay } from "./map/marks.js";
import {
  lastTick,
  perfTicks,
  setLastTick,
  setPerfTicks,
  setTickFrac,
  setTickMs,
  stepUnits,
} from "./map/motion.js";
import { hoverAt, isWalkable, setHoverAt, tileAt, unitAt } from "./map/pick.js";
import { drawDeals, drawScrap } from "./map/piles.js";
import {
  buildMask,
  drawPlaceable,
  setBuildMask,
  structShape,
  structSlots,
} from "./map/place.js";
import {
  portalArmed,
  setPortal,
  setPortalArmed,
  startPortal,
} from "./map/portal.js";
import { puffChanged } from "./map/sparks.js";
import {
  app,
  hoverRect,
  initStage,
  lighting,
  portalGfx,
  portalRubbleGfx,
  stageEl,
} from "./map/stage.js";
import { syncWallsDown, toggleView } from "./map/view.js";
import { drawBlueprints, drawWork } from "./map/work.js";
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
import { incomingByItem, owedByItem } from "./recipes.js";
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
  syncRadioPop,
  slotHost,
  syncDossier,
  setSpeed,
  cellIsArmed,
  openNewsTarget,
  toggleToolDoor,
  updateHover,
  stepOutOfBuild,
  syncLightStats,
});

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
const tickEl = document.getElementById("tick");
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
await initStage();

// Справочник грузится один раз за страницу и **не блокирует старт** (§12.204):
// тексты принадлежат игре, а не партии, и партия обязана подниматься, даже
// если файлы не доехали, — тогда значков «i» просто нет. Ждать их здесь значило
// бы поставить запуск мира в зависимость от лора.
loadWiki();
// Метка сборки ядра (§12.467) и её строка в «Настройках»: из какого кода
// собран WASM. Приезжает с `ready`; строка живёт в разделе «Партия».
let buildId = "";
let buildIdEl = null;
const buildLabel = () => (buildId ? `сборка ${buildId}` : "");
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
// Что уже заказано у воркера — чтобы не слать одно и то же каждым движением
// мыши: рамка меняется на каждый `pointermove`, а инструмент почти никогда.
let maskAsked = "";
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
    setPaletteColors(meta.palette.map((p) => hex(p.color)));
    setItemColors((meta.items ?? []).map((i) => hex(i.color)));
    // Новая партия и поднятый снимок выделения не наследуют: панель клетки
    // говорила бы о старом мире, а взведённый приказ — о котах, которых нет.
    setSelectedCell(null);
    setSelectedUnits([]);
    // ...и клетки котов: `id` у нового мира те же («cat1»), а стоят коты в
    // других местах, и узел поехал бы к ним через полкарты (§12.140).
    unitTiles.clear();
    setTickMs(m.tickMs ?? 0);
    buildId = m.build ?? "";
    if (buildIdEl) buildIdEl.textContent = buildLabel();
    setLastTick(-1);
    // ...и цели тоже: у нового мира своя история взятого, и старая сделала бы
    // всё уже закрытое «только что закрытым» (см. `goalsDoneSeen`).
    setGoalsDoneSeen(null);
    setExitSeen(null);
    homeMetSeen = null;
    setHomeRevealDue(false);
    // Портал (§12.372): играет первый снимок свежего мира, не загрузки — и не
    // обжитой базы (§12.501): кот там давно не у портала.
    setPortalArmed(!settleStart);
    setPortal(null);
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
    setCam(null); // карта нового мира своя — вписываем заново (§12.321)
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
      setBuildMask(mask);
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

initCam();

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
    setPerfTicks(perfTicks + Math.max(0, lastTick < 0 ? 1 : snap.tick - lastTick));
    setLastTick(snap.tick);
    setTickFrac(0);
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
  const seen = syncUnits(snap);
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
//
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

// Заказать у ядра маску правила доступа под то, что игрок держит в руке и
// куда целится. Рамку шлём вместе с тайлом: внутри неё правило считается с
// накоплением, как при самой разметке, — иначе превью обещало бы девять полок
// из мазка три на три, а разметилось бы восемь.
//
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
    setBuildMask(null);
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
  setHoverAt({ x: global.x, y: global.y });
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
app.canvas.addEventListener("pointerleave", () => {
  handTipOut = true;
  syncHandTip();
});
app.canvas.addEventListener("pointermove", () => {
  handTipOut = false;
});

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
initMarks();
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
