// Окно штаба: открыть, закрыть, перерисовать.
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

import { lastSnap, meta, missionsOut, nodes } from "../state.js";
import { dossierEl, dossierOpen, dossierUi } from "../windows/dossier.js";
import {
  NEARBY_X,
  NEARBY_Y,
  cardNode,
  crewEdit,
  crewStay,
  homeReport,
  nearbyPick,
  raidHome,
  raidSeenDefs,
  raidUi,
  raidWinAt,
  raidWinEl,
  raidWinOpen,
  renameDue,
  setCardNode,
  setCrewEdit,
  setMapHome,
  setNearbyPick,
  setRaidHome,
  setRaidUi,
  setRaidWinAt,
  setRaidWinOpen,
  setRenameDue,
  setRosterView,
  setTripReveal,
  setViewPlace,
  squadEdit,
  squadJoin,
} from "./state.js";
import { pickedHex } from "./places.js";
import { closeOtherWindows } from "../windows/manager.js";
import { dropMapPick, settleRush, syncGoAim } from "./aim.js";
import {
  applyJoinFocus,
  crewEditing,
  setAwayTeams,
  setSoloSeen,
  setSoloSquadSeen,
  settleReturnedPick,
  soloFreeCat,
  soloFreeSquad,
  soloSeen,
  soloSquadSeen,
  squadNewPlan,
  syncNearbyPick,
  syncSquadPick,
  syncStay,
} from "./pick.js";
import {
  markNewsSeen,
  newsKey,
  newsPending,
  readNews,
  ruleDefsAt,
} from "../news.js";
import { setSlotPick, slotPick, syncSlotPop } from "../windows/slots.js";
import { buildSiteGraph, endHomeReport, syncRaidMap } from "./map.js";
import { endSquadRename, startSquadRename } from "./rename.js";
import { dropSiteCam, syncMiniFold } from "./cam.js";
import { setHtml } from "../ui/dom.js";
import { esc } from "../ui/text.js";
import {
  gateHint,
  mapUnmet,
  missionHolds,
  outskirtsNode,
  pickAt,
  squadRuled,
} from "./raids.js";
import { nodeAt } from "../labels.js";
import { liveTitle } from "../ui/livetip.js";
import {
  rosterOnly,
  settleRosterView,
  settleTripPlace,
  syncCrewRows,
} from "./roster.js";
import { syncRaidCards } from "./cards.js";

// Стоял ли хоть раз какой-нибудь стол брифинга (§12.485): столов в палитре
// несколько (пыльный после ремонта, палитровый, большой), а `tileEverBuilt`
// берёт первый.
function mustersEverBuilt(snap) {
  const built = snap?.tiles_built ?? [];
  return (meta?.palette ?? []).some((d, i) => d?.muster && built[i]);
}

// Узел списка и окно, в котором ищем кнопку-якорь, — по `host`.
export function slotHost(host) {
  if (host === "dos")
    return dossierOpen ? { root: dossierEl, pop: dossierUi?.pop } : null;
  return raidWinOpen ? { root: raidWinEl, pop: raidUi?.pop } : null;
}

// `aim` наводит карту на то, ради чего пришли (новость, ссылка на заказ).
export function openRaidWindow(x, y, pick = null, aim = null) {
  closeOtherWindows("raid");
  setRaidWinOpen(true);
  // Штаб открывается без выбора на карте (§12.553): участок с прошлого визита
  // читался бы подставленным. Место называет только тот, кто привёл сюда:
  // «Пошарить рядом» — Базу, новость — свой заказ.
  dropMapPick();
  if (pick != null) setMapHome(true);
  aim?.();
  // Кот на базе один и свободен — он и выбран (§12.373): выбирать не из кого,
  // и лишний клик перед первой же вылазкой был бы чистой формальностью.
  const solo = soloFreeCat();
  setSoloSeen(solo);
  if (pick == null && solo) pick = [solo];
  // Отряд дома один и других не бывает — он и выбран (§12.390), если только
  // окно не открыто на чём-то другом (клик по шлюзу, строка отряда).
  const squad = soloFreeSquad();
  setSoloSquadSeen(squad);
  setAwayTeams(null);
  if (pick == null && x == null && squad) {
    [x, y] = squad.split(",").map(Number);
  }
  // Кого клик по шлюзу привёл к «Пошарить рядом» (§12.349): они уже отмечены,
  // и окно открывается сразу на окрестностях.
  setNearbyPick(new Set(pick ?? []));
  syncNearbyPick();
  setRaidHome(pick != null);
  // Адресата дверь тулбара не называет: узел выбирает вид — первый свободный,
  // иначе первый по порядку `nodes` (§12.66), — а отряды листаются вкладками
  // внутри окна. Клик по строке новости и по вкладке узел называет сам.
  setRaidWinAt(x == null ? null : { x, y });
  setRaidUi(null);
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

export function closeRaidWindow() {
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
  readNews("lair");
  readNews("lair_found");
  setRaidWinOpen(false);
  setRaidWinAt(null);
  setRosterView(null);
  setViewPlace("");
  setTripReveal(null);
  crewStay.clear();
  syncStay();
  setCrewEdit(null);
  if (slotPick?.host === "raid") setSlotPick(null);
  setRaidUi(null);
  dropSiteCam();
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
  // Карта — подложка на всё окно, панели лежат поверх неё соседями (§12.556):
  // ребёнок карты отдавал бы ей протяжку и колесо.
  raidWinEl.innerHTML =
    '<div class="raidwin-box hq">' +
    '<div class="raidwin-map" hidden><div class="map-holder"></div></div>' +
    '<div class="hq-rail" hidden></div>' +
    '<div class="raidwin-col raidwin-crew">' +
    // Столы и отряды (§12.469): стол — слот вылазки, отряд заводится кнопкой.
    '<div class="raidwin-tables">' +
    '<span class="tables-count" data-tip="Дальний заказ занимает стол брифинга"></span>' +
    '<button class="squad-new" data-key="squad-new" data-drop="new">+ Группа</button>' +
    '<button class="list-fold" data-key="list-fold" data-tip="Свернуть список" aria-label="Свернуть список">«</button>' +
    "</div>" +
    '<div class="crew-groups"></div>' +
    "</div>" +
    '<div class="raidwin-col raidwin-jobs" hidden>' +
    '<button class="card-x" data-key="card-x" aria-label="Закрыть">×</button>' +
    '<div class="raid-cards"></div>' +
    "</div>" +
    '<div class="site-cam" hidden><div class="cam-box"><canvas class="cam-mini"></canvas>' +
    '<button class="cam-btn mini-fold" data-key="cam-hide" data-cam="hide" data-tip="Свернуть мини-карту" aria-label="Свернуть мини-карту">»</button></div>' +
    '<div class="cam-col">' +
    '<button class="cam-btn" data-key="cam-show" data-cam="show" data-tip="Показать мини-карту" aria-label="Показать мини-карту">«</button>' +
    '<button class="cam-btn" data-key="cam-in" data-cam="in" data-tip="Приблизить (+)" aria-label="Приблизить">+</button>' +
    '<button class="cam-btn" data-key="cam-out" data-cam="out" data-tip="Отдалить (−)" aria-label="Отдалить">−</button>' +
    '<button class="cam-btn" data-key="cam-all" data-cam="all" data-tip="Вся карта (Home)" aria-label="Вся карта">⤢</button>' +
    "</div></div>" +
    '<div class="home-report" hidden></div>' +
    '<div class="slot-pop" hidden></div>' +
    "</div>";
  const q = (sel) => raidWinEl.querySelector(sel);
  setRaidUi({
    box: q(".hq"),
    rail: q(".hq-rail"),
    crewCol: q(".raidwin-crew"),
    tables: q(".tables-count"),
    tablesRow: q(".raidwin-tables"),
    squadNew: q(".squad-new"),
    pop: q(".slot-pop"),
    at: key,
    crew: q(".crew-groups"),
    cards: q(".raid-cards"),
    mapCol: q(".raidwin-map"),
    cam: q(".site-cam"),
    jobsCol: q(".raidwin-jobs"),
    report: q(".home-report"),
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
  });
  raidUi.mapCol.hidden = !raidUi.marks.length;
  raidUi.home = q(".map-home");
  syncMiniFold();
}

// Штаб без единого отряда. Дверь **гаснет, но пускает** (§12.151), значит
// открытое окно обязано ответить на «чего ждать»: причина — та же строка
// `gateHint`, что стоит и в подсказке двери, второй её экземпляр разошёлся бы
// с первым. Каркас окна тут свой и без колонок: показывать нечего, а пустые
// «Кто идёт» и «Заказы» читались бы поломкой.
function renderEmptyRaidWindow() {
  setRaidUi(null);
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

export function renderRaidWindow() {
  if (!raidWinOpen || !meta || !lastSnap) return;
  const solo = soloFreeCat();
  if (solo !== soloSeen) {
    setSoloSeen(solo);
    if (solo && !nearbyPick.size && !crewEdit) {
      nearbyPick.add(solo);
      setRaidHome(true);
      syncNearbyPick();
    }
  }
  applyJoinFocus();
  settleReturnedPick();
  const squad = soloFreeSquad();
  if (squad !== soloSquadSeen) {
    setSoloSquadSeen(squad);
    if (squad && !nearbyPick.size && !crewEdit) {
      const [x, y] = squad.split(",").map(Number);
      setRaidWinAt({ x, y });
      setRaidHome(false);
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
  const named = raidWinAt && pickAt(raidWinAt.x, raidWinAt.y);
  const node =
    (named && !squadRuled(named) ? named : null) ??
    nodes.find((n) => !n.busy && !squadRuled(n)) ??
    nodes.find((n) => !squadRuled(n)) ??
    null;
  if (named && squadRuled(named)) setRaidWinAt(null);
  // Окрестности (§12.349): без столов окно другим не бывает, а со столами —
  // по выбору игрока. Пустое окно с одной причиной осталось рулсету, где
  // нет ни столов, ни заказа без отряда.
  if (!nodes.length && !(meta?.missions ?? []).length) {
    renderEmptyRaidWindow();
    return;
  }
  if (!node) setRaidHome(true);
  // Окно одно (§12.349): слева все коты — отряды группами и свободные, —
  // справа заказы. Выбран отряд — идёт он, иначе идут отмеченные свободные.
  const sel = raidHome ? null : node;
  if (sel) setRaidWinAt({ x: sel.x, y: sel.y });
  // Режим правки состава — только у выбранного отряда дома (§12.359): всё
  // прочее его снимает, иначе он пережил бы смену выбора скрытым состоянием —
  // ровно тем, из-за которого клик по коту зачислял его «не глядя».
  if (crewEdit && (!sel || sel.busy || !crewEditing(sel.x, sel.y))) {
    // Набранное имя не теряем: правка кончилась, но имя игрок уже назвал.
    endSquadRename(true);
    setCrewEdit(null);
    if (slotPick?.slot === "radio") setSlotPick(null);
  }
  // Поле имени живёт, пока правят его группу (§12.556). Правку кончают многие —
  // «✓», Escape, свёртка, отметка кота, — а поле закрывается здесь одно на всех.
  if (squadEdit && !crewEditing(squadEdit.x, squadEdit.y)) endSquadRename(true);
  // Отряды и свободные идут вместе (§12.489, отменяет §12.391), но отряд в
  // деле смеси не берёт: ушёл ведущий — выбор остальных снимается.
  if ((!sel || sel.busy) && squadJoin.size) squadJoin.clear();
  if (sel?.busy && nearbyPick.size) {
    nearbyPick.clear();
    syncNearbyPick();
  }
  syncStay();
  if (!raidUi) buildRaidWindow("one");
  const raid = sel
    ? missionsOut.find((m) => missionHolds(m, sel.x, sel.y))
    : null;

  settleTripPlace(raid);
  settleRosterView();
  syncCrewRows(sel);
  // Правка состава — сразу и поле имени (§12.556).
  if (crewEdit && !squadEdit)
    startSquadRename(...crewEdit.split(",").map(Number), null, "", false);
  // Столы (§12.469): сколько дальних вылазок база держит разом и сколько идёт.
  const tables = lastSnap?.tables ?? 0;
  // До первого стола строки нет вовсе (§12.485): дальних заказов ещё нет, и
  // причина про стол не относится ни к одной кнопке, а отряд без стола ничего
  // не даёт сверх свободных котов. «Хоть раз стоял» — снос стола строку не
  // прячет: отряды уже есть, и «столов нет» тогда правда.
  const seats = !!(tables || mustersEverBuilt(lastSnap));
  const only = rosterOnly();
  raidUi.tablesRow.hidden =
    (!seats && (mapUnmet() || !!homeReport)) || (!!only && only.k !== "home");
  raidUi.tables.hidden = raidUi.squadNew.hidden = !seats;
  setHtml(
    raidUi.tables,
    tables
      ? `столы ${lastSnap?.tables_busy ?? 0}/${tables}`
      : "столов нет",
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
  // Гекс любого выбранного места: по нему же рисуется путь до задания (§12.581).
  const aimHex = pickedHex();
  // Без отряда идут отмеченные свободные (§12.523) — адрес у них заглушка.
  const goAt = sel ?? (nearbyPick.size ? { x: NEARBY_X, y: NEARBY_Y } : null);
  syncGoAim(goAt && aimHex ? [goAt.x, goAt.y, ...aimHex] : null);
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
  setCardNode(mixed ?? sel ?? outskirtsNode());
  syncRaidCards(sel && raid ? raid : null, cardNode);
  // Список вещей слота (§12.293) — один на всю колонку.
  syncSlotPop("raid");
  // Карта — **после карточек**: прокрутка к выбранному участку ищет их узлы.
  syncRaidMap();
  raidWinEl.hidden = false;
  // Поле имени нового отряда — после отрисовки: оно встаёт поверх шапки,
  // которой до этого кадра не было (§12.504).
  if (renameDue && crewEditing(renameDue.x, renameDue.y)) {
    const r = renameDue;
    setRenameDue(null);
    startSquadRename(r.x, r.y);
  }
  settleRush();
}
