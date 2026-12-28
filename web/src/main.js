// Главный поток: PixiJS-рендер + ввод игрока. Логики нет — рисуем данные из воркера
// и шлём команды (постройка тайлов, приказы движения).

import { loadWiki } from "./wiki.js";
import { play } from "./sound.js";
import {
  autoOpen,
  autoTidy,
  fame,
  favorites,
  lastSnap,
  mapCells,
  meta,
  mode,
  money,
  openSection,
  orders,
  setExitSeen,
  setLastSnap,
  setMeta,
  setSelectedCell,
  setSelectedUnits,
  setSoundQuiet,
  soundQuiet,
  speed,
  standing,
  takeRaids,
  takeWorld,
} from "./state.js";
import { startWorker, worker } from "./command.js";
import { bindLate } from "./late.js";
import { dayOf, days, itemKnownName } from "./labels.js";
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
import { NEWS_SEEN_KEY, markNewsSeen, newsKey, setNewsSeen } from "./news.js";
import { initCatPanel, renderCatPanel } from "./panels/cat.js";
import { initCellPanel, renderCellPanel } from "./panels/cell.js";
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
import { initSpeed, setSpeed, tickEl } from "./toolbar/speed.js";
import { installGlyphSprite, itemGlyph } from "./ui/glyph.js";
import { hideLiveTip, liveTitle, refreshLiveTip } from "./ui/livetip.js";
import { esc } from "./ui/text.js";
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
  keepsakeGone,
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
  whenWikiFree,
  wikiOpen,
} from "./windows/wiki.js";
import { dropMapPick } from "./hq/aim.js";
import { initHqCam } from "./hq/cam.js";
import { initHqClicks } from "./hq/clicks.js";
import { initHqMap } from "./hq/map.js";
import { syncRadioPop } from "./hq/radio.js";
import { onSquadRenamed } from "./hq/rename.js";
import {
  autoOutSeen,
  raidWinAt,
  raidWinOpen,
  setAutoOutSeen,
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
  syncRadioPop,
  slotHost,
  syncDossier,
  showMainMenu,
  pickSaveFile,
});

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
    setRubbleSeen(null);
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

initDrag();
initHover();

// --- звук (§12.253) -----------------------------------------------------------
let awaySeen = null;
let knownSeen = -1;
let teachSeen = null;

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
