// Главный поток: PixiJS-рендер + ввод игрока. Логики нет — рисуем данные из воркера
// и шлём команды (постройка тайлов, приказы движения).

import { loadWiki, setAddonArticles } from "./wiki.js";
import {
  autoOpen,
  autoTidy,
  mapCells,
  setMapCells,
  meta,
  mode,
  openSection,
  orders,
  setExitSeen,
  setLastSnap,
  setMeta,
  setSelectedCell,
  setSelectedUnits,
  setSoundQuiet,
  speed,
  takeRaids,
  takeWorld,
} from "./state.js";
import { startWorker, worker } from "./command.js";
import {
  initChallenge,
  noteChallenge,
  setChallengeDue,
  setChallengeSeen,
} from "./game/challenge.js";
import {
  gameLive,
  initMenu,
  dropOldParty,
  setAddons,
  setGameLive,
  setWorldAsked,
  showMainMenu,
  worldAsked,
} from "./game/menu.js";
import { syncModalPause } from "./game/pause.js";
import {
  autoOutWho,
  hideSettling,
  noteAutoOutings,
  notePrologue,
  setSettleQuiet,
  setSettleStart,
  setStoryResume,
  settleQuiet,
  settleStart,
  showSettledRecap,
  showSettling,
} from "./game/prologue.js";
import { SAVE_KEY, download, shelveSave, stamp } from "./game/save.js";
import {
  initSounds,
  setAwaySeen,
  setKnownSeen,
  setTeachSeen,
  soundLessons,
  soundResearch,
  soundSquads,
} from "./game/sounds.js";
import { setLastHand } from "./hand.js";
import { syncHandAim } from "./input/click.js";
import { initDrag } from "./input/drag.js";
import {
  hoverDrawn,
  hoverSig,
  initHover,
  sameMask,
  setLastHover,
  syncHandTip,
  syncHoverAim,
  updateHover,
} from "./input/hover.js";
import { initKeys } from "./input/keys.js";
import { initCam, layout, setCam } from "./map/cam.js";
import { syncUnits, unitTiles, units } from "./map/cats.js";
import { setItemColors, setPaletteColors } from "./map/const.js";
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
import { hoverAt } from "./map/pick.js";
import { drawDeals, drawScrap } from "./map/piles.js";
import { buildMask, drawPlaceable, setBuildMask } from "./map/place.js";
import {
  portalArmed,
  setPortal,
  setPortalArmed,
  startPortal,
} from "./map/portal.js";
import { puffChanged } from "./map/sparks.js";
import {
  app,
  initStage,
  lighting,
  portalGfx,
  portalRubbleGfx,
} from "./map/stage.js";
import { drawBlueprints, drawWork } from "./map/work.js";
import { markNewsSeen, newsKey } from "./news.js";
import { initCatPanel, renderCatPanel } from "./panels/cat.js";
import { initCellPanel, renderCellPanel } from "./panels/cell.js";
import { renderTradePanel } from "./panels/deals.js";
import { finaleEl } from "./panels/finale.js";
import {
  GOALS_OPEN_KEY,
  initGoals,
  renderGoalsPanel,
  setGoalsDoneSeen,
  setGoalsOpen,
  setGoalsUi,
} from "./panels/goals.js";
import {
  initHeader,
  initHeaderHeight,
  renderClock,
  renderStock,
} from "./panels/header.js";
import { initNews, renderNews } from "./panels/news.js";
import { renderNotePanel } from "./panels/note.js";
import {
  initRaidPanel,
  renderCaptivePanel,
  renderMissionPanel,
} from "./panels/raids.js";
import { initTickers, renderTickers } from "./panels/tickers.js";
import { noteSkillUps, setSkillLevelsSeen } from "./panels/toasts.js";
import { initWatch, renderWatch } from "./panels/watch.js";
import {
  initWorkPanel,
  renderCraftPanel,
  renderResearchPanel,
} from "./panels/work.js";
import { buildToolbar, rubbleBtn, tidyBtn } from "./toolbar/build.js";
import { setHomeMetSeen, syncDoors, syncNewsMarks } from "./toolbar/doors.js";
import { rubbleSeen, setRubbleSeen, syncRubbleTool } from "./toolbar/mode.js";
import { syncTileButtons } from "./toolbar/palette.js";
import { syncScreenBar } from "./toolbar/rail.js";
import { initSections, openOnly, syncToolbarBare } from "./toolbar/sections.js";
import {
  buildIdEl,
  buildLabel,
  closeSetWindow,
  openSetWindow,
  setBuildId,
  setWinOpen,
} from "./toolbar/settings.js";
import { initSpeed } from "./toolbar/speed.js";
import { installGlyphSprite } from "./ui/glyph.js";
import { refreshLiveTip } from "./ui/livetip.js";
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
import { WINDOWS, setWikiBack, topWindow } from "./windows/manager.js";
import {
  closeSciWindow,
  openSciWindow,
  sciWinOpen,
  syncSciWindow,
  syncTopicButtons,
} from "./windows/science.js";
import {
  closeStockWindow,
  initStock,
  openStockWindow,
  stockWinOpen,
  syncStockWindow,
} from "./windows/stock.js";
import {
  closeWikiWindow,
  initWiki,
  noteWikiOpened,
  openWikiDoor,
  resetWiki,
  wikiOpen,
} from "./windows/wiki.js";
import { tuneFailed } from "./design/knobs.js";
import { DESIGN, takeProbe } from "./design/record.js";
import {
  closeDesignWindow,
  designOpen,
  initDesign,
  openDesignWindow,
} from "./design/window.js";
import { initHqCam } from "./hq/cam.js";
import { initHqClicks } from "./hq/clicks.js";
import { initHqMap } from "./hq/map.js";
import { onSquadRenamed } from "./hq/rename.js";
import {
  lead,
  raidWinOpen,
  setAutoOutSeen,
  setHomeReport,
  setHomeRevealDue,
  setPickedHex,
  siteView,
} from "./hq/state.js";
import {
  closeRaidWindow,
  openRaidWindow,
  renderRaidWindow,
} from "./hq/window.js";
import { initWorkers } from "./hq/workers.js";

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
initHeader();
initCellPanel();
initHqClicks();
initTickers();
initCatPanel();
initWorkPanel();
initRaidPanel();
initDossier();
initDesign();
await initStage();

// Справочник грузится один раз за страницу и **не блокирует старт** (§12.204):
// тексты принадлежат игре, а не партии, и партия обязана подниматься, даже
// если файлы не доехали, — тогда значков «i» просто нет. Ждать их здесь значило
// бы поставить запуск мира в зависимость от лора.
loadWiki();

// --- worker ---------------------------------------------------------------

// Главное меню встаёт ровно один раз за загрузку страницы (§12.465): `ready`
// приходит и после загрузки снимка, и после новой партии. Автосейв больше не
// поднимается молча — его продолжает пункт «Продолжить».
let menuShown = false;

startWorker();
if (DESIGN) worker.postMessage({ type: "record" });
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
    setAwaySeen(null);
    setKnownSeen(-1);
    setRubbleSeen(null);
    setTeachSeen(null);
    setMeta(m.meta);
    setAddons(m.addons ?? []);
    setAddonArticles(m.addonWiki ?? []);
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
    setBuildId(m.build ?? "");
    if (buildIdEl) buildIdEl.textContent = buildLabel();
    setLastTick(-1);
    // ...и цели тоже: у нового мира своя история взятого, и старая сделала бы
    // всё уже закрытое «только что закрытым» (см. `goalsDoneSeen`).
    setGoalsDoneSeen(null);
    setExitSeen(null);
    setHomeMetSeen(null);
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
    setStoryResume(null);
    setHomeReport(null);
    resetWiki();
    // Свёрнутость панели миру не принадлежит — это выбор игрока о своём экране,
    // и новая партия его не отменяет; берём то же, что и при загрузке страницы.
    setGoalsOpen(localStorage.getItem(GOALS_OPEN_KEY) === "1");
    setGoalsUi(null); // ...и каркас: палитра целей у нового мира своя (§12.118)
    // ...и выбранный на карте участок: палитра участков у нового мира своя, и
    // индекс от прошлого указал бы на чужое место (§12.198). Сами узлы графа
    // пересоберутся вместе с каркасом штаба.
    setPickedHex(null);
    buildToolbar();
    setMapCells(m.map.cells); // вид вписывает застройку, ей нужны клетки (§12.603)
    setCam(null); // карта нового мира своя — вписываем заново (§12.321)
    layout();
    drawMap(m.map);
    syncRubbleTool();
    // Итог испытания прошлого мира новому ни к чему (§12.465).
    finaleEl.hidden = true;
    delete finaleEl.dataset.hold;
    setChallengeSeen(null);
    setChallengeDue(null);
    dropOldParty();
    if (worldAsked) {
      setWorldAsked(false);
      setGameLive(true);
    }
    hideSettling();
    if (settleStart) setSettleQuiet(true);
    setSettleStart(false);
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
    setLastHover(m.hover ?? null);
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
      setSettleQuiet(false);
      markNewsSeen((m.snap.news ?? []).map(newsKey));
      showSettledRecap(m.snap);
    }
    notePrologue(m.snap);
    renderSnapshot(m.snap);
    setSoundQuiet(false);
  } else if (m.type === "probe") {
    takeProbe(m);
  } else if (m.type === "tuneFailed") {
    tuneFailed(m.message);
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
    setWorldAsked(false);
    showError(`Сохранение не загрузилось: ${m.message}.`);
    if (!gameLive) showMainMenu();
  } else if (m.type === "newFailed") {
    // Партия не собралась: прежний мир и автосейв на месте, меню возвращается.
    hideSettling();
    setSettleStart(false);
    dropOldParty(false);
    setWorldAsked(false);
    showError(`Новая партия не собралась: ${m.message}.`);
    showMainMenu();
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

function hex(s) {
  return parseInt(s.replace("#", ""), 16);
}

initCam();

function renderSnapshot(snap) {
  setLastSnap(snap);
  // Первый разбор завала на глазах игрока (§12.449): кнопка «Расчистить»
  // встаёт с кольцом «новое». Помним по снимкам, а не по `lastSnap` на
  // `ready`: тот ещё держит прошлый мир.
  const rubbleFirst = snap.rubble_met && rubbleSeen === false;
  if (rubbleFirst) rubbleBtn?.classList.add("fresh");
  setRubbleSeen(!!snap.rubble_met);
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
  renderClock(snap);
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
  renderStock(snap);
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
  // Штаб синхронизируется каждым кадром намеренно (§12.71): цена решения меняется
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
initGoals();
initChallenge();

initMenu();

initDrag();
initHover();

initSounds();
initKeys();

initSections();

initWorkers();

initHqMap();
initNews();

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
      const at = lead;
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
  [
    "design",
    () => designOpen,
    () => closeDesignWindow(),
    () => openDesignWindow,
  ],
  ["settings", () => setWinOpen, () => closeSetWindow(), () => openSetWindow],
);
initStock();
app.ticker.add((t) => siteView?.tick(t.deltaMS));
initHqCam();

function showError(message) {
  const el = document.getElementById("error");
  el.hidden = false;
  el.textContent = "Ошибка воркера: " + message;
  console.error(message);
}

initSpeed();

// Шаг котов едет здесь и больше нигде (§12.140). Вешается последним: до этой
// строки модуль ещё раскладывает состояние, которое `stepUnits` читает
// (`speed`), а первый кадр тикера придёт уже после.
app.ticker.add(stepUnits);
initMarks();
// Свет — после шага котов: пятно у кота едет за уже сдвинутым узлом.
app.ticker.add((t) => lighting.frame(units, t.deltaMS, speed));
app.ticker.add(syncModalPause);
app.ticker.add(syncScreenBar);

initHeaderHeight();
