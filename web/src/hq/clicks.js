// Клики и жесты штаба.

import {
  nearBase,
} from "./places.js";
import {
  crewDrag,
  crewEdit,
  crewStay,
  NEARBY_X,
  nearbyPick,
  pickedHex,
  placeKey,
  raidWinEl,
  rosterView,
  setCrewDrag,
  setCrewEdit,
  setPickedHex,
  setRosterView,
  squadJoin,
} from "./state.js";
import { onPanelClick } from "../ui/dom.js";
import { endHomeReport } from "./map.js";
import { SCOUT, nodeAt } from "../labels.js";
import {
  crewAdd,
  crewEditing,
  crewEditRow,
  crewOut,
  focusOnNew,
  joinedCells,
  noteSent,
  pickGroup,
  pickLead,
  pickRest,
  pickSquad,
  pickTrip,
  squadNewPlan,
  squadPicked,
  syncNearbyPick,
  syncStay,
  toggleStay,
} from "./pick.js";
import { crewFrozen, leadNode, missionHolds, pickAt } from "./raids.js";
import { closeRaidWindow, renderRaidWindow } from "./window.js";
import { sendAction } from "../command.js";
import {
  homeGroups,
  rosterFolded,
  rosterOnly,
  setFold,
  setSquadDelArmed,
  squadDelArmed,
  toggleDutyList,
  tripFold,
} from "./roster.js";
import {
  closeSlotPop,
  pickRole,
  pickSlotItem,
  teachFromSlot,
  toggleSlot,
} from "../windows/slots.js";
import { lastSnap, meta, missionsOut } from "../state.js";
import {
  DRAG_START,
  crewDragEnd,
  crewDragMove,
  crewDragStart,
  crewDropAt,
} from "./drag.js";
import { clearMapPick } from "./aim.js";
import { setSkillPin, skillPin, skillShow } from "./crewline.js";
import { hideLiveTip } from "../ui/livetip.js";

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки; порядок
/// вызовов здесь — тоже порядок подписки.
export function initHqClicks() {
  raidWinEl.classList.add("screen");
  initCrewPicks();
  initSquadEdit();
  initCrewDrag();
  initSlots();
  initHeads();
  initSkillMarks();
  initFolds();
  initLaunch();
  initField();
  initClose();
}

// Отмеченные свободные коты — в порядке снимка.
const pickedFree = () => (lastSnap?.free ?? []).filter((id) => nearbyPick.has(id));

// Решение принято: отметки и добавленные группы снимаются.
function dropPicks() {
  nearbyPick.clear();
  squadJoin.clear();
  syncNearbyPick();
}

// Кого берут в вылазку: клик по коту и «Новый отряд».
function initCrewPicks() {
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
  onPanelClick(raidWinEl, ".home-report-go", () => endHomeReport());
  onPanelClick(raidWinEl, ".crew-pick", (b, e) => {
    if (e.target.closest("[data-ab]")) return;
    // Погашенная классом строка события мыши шлёт — тем и ценна (§12.121), —
    // поэтому отказ проверяем сами; причина написана в подсказке.
    if (b.classList.contains("nearby-pick")) return;
    // В правке состава строка делает то же, что её «+» или «−» (§12.556); вне
    // правки — решает, идёт ли этот кот (§12.524). Группу целиком берёт шапка.
    if (crewEdit) return crewEditRow(b);
    const x = Number(b.dataset.x);
    const y = Number(b.dataset.y);
    const at = pickAt(x, y);
    const n = nodeAt(x, y);
    if (!squadPicked(at?.x ?? x, at?.y ?? y)) {
      // Строка решает про одного кота и чужой выбор не снимает (§12.652).
      pickSquad(x, y, true);
      // Из невзятой группы идёт один этот кот, прочие остаются дома.
      if (n && !n.busy && squadPicked(x, y) && n.crew.includes(b.dataset.id)) {
        for (const id of n.crew) if (id !== b.dataset.id) crewStay.add(id);
        syncStay();
        renderRaidWindow();
      }
      return;
    }
    if (n && !n.busy && n.crew.includes(b.dataset.id)) toggleStay(b.dataset.id, n);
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
      // останется «Группой N». Модала нет: имя необязательно.
      focusOnNew(plan.cats[0]);
    }
    nearbyPick.clear();
    syncNearbyPick();
    renderRaidWindow();
  });
}

// Правка группы: удалить, включить карандаш, добавить и вычеркнуть кота.
function initSquadEdit() {
  // Клик мимо снимает взвод крестика отряда.
  document.addEventListener(
    "mousedown",
    (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (squadDelArmed !== null && !t?.closest(".squad-del"))
        setSquadDelArmed(null);
    },
    true,
  );
  onPanelClick(raidWinEl, ".squad-del", (b) => {
    if (b.classList.contains("off")) return;
    const k = `${b.dataset.x},${b.dataset.y}`;
    if (squadDelArmed !== k) {
      setSquadDelArmed(k);
      renderRaidWindow();
      return;
    }
    setSquadDelArmed(null);
    sendAction({
      type: "deleteSquad",
      x: Number(b.dataset.x),
      y: Number(b.dataset.y),
    });
    setCrewEdit(null);
    pickLead(null);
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
      setCrewEdit(null);
    } else {
      setCrewEdit(`${x},${y}`);
      pickLead({ x, y }, true);
    }
    renderRaidWindow();
  });
  onPanelClick(raidWinEl, ".crew-add", crewAdd);
  onPanelClick(raidWinEl, ".crew-out", crewOut);
}

// Перетаскивание кота между группами (§12.392).
function initCrewDrag() {
  raidWinEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || crewDrag) return;
    const pick = e.target.closest(".crew-pick");
    if (!pick || !raidWinEl.contains(pick)) return;
    const cat = (lastSnap?.entities ?? []).find((c) => c.id === pick.dataset.id);
    // Ушедший и пленный не тащатся — их нет на базе. Ушедший отряд заморожен
    // (§12.22), собирающийся — нет (§12.694). Дежурный, который ведёт вылазку, отряду не принадлежит (§12.517), но и
    // бойцом до её конца не идёт.
    if (!cat || cat.away || cat.post.x !== -1) return;
    const from =
      cat.crew.x !== -1 ? { x: cat.crew.x, y: cat.crew.y } : null;
    if (from && crewFrozen(nodeAt(from.x, from.y))) return;
    setCrewDrag({
      id: cat.id,
      cat,
      from,
      x0: e.clientX,
      y0: e.clientY,
      px: e.clientX,
      py: e.clientY,
      ghost: null,
      on: false,
    });
  });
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
}

// Слоты в строке кота: специализация, снаряжение.
function initSlots() {
  onPanelClick(raidWinEl, ".role-pick", pickRole);
  // Слот снаряжения (§12.293): открывает список вещей для слота, повторный клик
  // закрывает. Это осмотр, а не команда — мимо `sendAction`.
  onPanelClick(raidWinEl, ".crew-slot", (b) => {
    if (toggleSlot(b, "raid")) renderRaidWindow();
  });
  // Строка списка — приписка, та же команда, что «Носить»/«Снять» в «Личном
  // деле». Замену прежней вещи в слоте делает ядро (`Sim::set_outfit`).
  onPanelClick(raidWinEl, ".slot-pick", pickSlotItem);
  onPanelClick(raidWinEl, ".slot-teach", teachFromSlot);
}

// Шапка отряда и крестик карточки.
function initHeads() {
  // Шапка отряда в общем списке (§12.349, §12.652): клик переключает выбор на
  // эту группу, «+» или Shift — прибавляет её. Отрядов дома и свободных котов в
  // одной вылазке бывает сколько угодно — первый взятый ведущий (`launch_nodes`).
  onPanelClick(raidWinEl, ".squad-add", (b) => {
    const n = nodeAt(Number(b.dataset.x), Number(b.dataset.y));
    hideLiveTip();
    if (n) pickGroup(n, true);
  });
  onPanelClick(raidWinEl, ".squad-sel", (b, e) => {
    const [x, y] = [Number(b.dataset.x), Number(b.dataset.y)];
    if (b.dataset.rest) return pickRest(x, y, e.shiftKey);
    // Плашка отряда в деле показывает его место на карте (§12.556) — и у того,
    // кого не выбрать: на автоповторе или ушедшего без стола.
    if (b.classList.contains("away")) {
      const { trip } = b.closest(".squad-box")?.dataset ?? {};
      const m =
        missionsOut.find((o) => tripFold(o) === trip) ??
        missionsOut.find((o) => missionHolds(o, x, y));
      if (m) return pickTrip(m);
    }
    pickSquad(x, y, e.shiftKey);
  });
  // «×» карточки: снять выбор места, а нет его — отряда, чья карточка открыта.
  onPanelClick(raidWinEl, ".card-x", () => {
    if (!pickedHex) pickLead(null);
    clearMapPick();
  });
}

// Кто ещё умеет: значки «Связи» и «Науки» в строках.
function initSkillMarks() {
  raidWinEl.addEventListener("mouseover", (e) =>
    skillShow(e.target.closest("[data-ab]")?.dataset.ab),
  );
  raidWinEl.addEventListener("mouseleave", () => skillShow());
  raidWinEl.addEventListener("mousedown", (e) => {
    if (!skillPin || e.target.closest("[data-ab], .crew-slot, .slot-pop")) return;
    setSkillPin("");
    skillShow();
  });
  onPanelClick(raidWinEl, "[data-ab]", (b) => {
    setSkillPin(skillPin === b.dataset.ab ? "" : b.dataset.ab);
    skillShow(b.dataset.ab);
  });
}

// Свёрнутый список, рейка и сворачивание групп.
function initFolds() {
  onPanelClick(raidWinEl, ".list-fold", () => {
    localStorage.setItem("sp-hq-list", "0");
    setCrewEdit(null);
    setRosterView(null);
    hideLiveTip();
    renderRaidWindow();
  });
  onPanelClick(raidWinEl, ".rail-btn", (b, e) => {
    const { rail, at } = b.dataset;
    hideLiveTip();
    if (rail === "trip") {
      const m = missionsOut.find((o) => tripFold(o) === at);
      if (m) pickTrip(m);
      return;
    }
    if (rail === "all") {
      localStorage.setItem("sp-hq-list", "1");
      setRosterView(null);
      renderRaidWindow();
    } else railGroup(at, e);
  });
  onPanelClick(raidWinEl, ".squad-fold", (b) => {
    const key = b.dataset.fold;
    // Состав, открытый из полоски, стрелка убирает с карты; выбор остаётся.
    if (rosterOnly()?.k === "group") {
      setRosterView(null);
      hideLiveTip();
      renderRaidWindow();
      return;
    }
    const folded = rosterFolded(key);
    // Свернули то, что правят, — правка окончена.
    if (crewEdit === key) setCrewEdit(null);
    setFold(key, !folded);
    renderRaidWindow();
  });
}

// Клик по группе в полоске (§12.652) только выбирает её: карта остаётся открытой.
// Состав открывает и закрывает «»» в углу кнопки, выбора он не трогает; открытый
// идёт за кликом.
function railGroup(key, e) {
  const g = homeGroups().find((o) => o.key === key);
  if (!g) return;
  const open = rosterView?.k === "group";
  if (e.target.closest(".rail-open"))
    setRosterView(open && rosterView.key === key ? null : { k: "group", key });
  else {
    if (open) setRosterView({ k: "group", key });
    pickGroup(g.n, e.shiftKey || !!e.target.closest(".rail-add"));
  }
  renderRaidWindow();
}

// Отправить на заказ и отозвать заявку.
function initLaunch() {
  // Свободный кот (§12.349, §12.359): клик всегда отмечает его идти без
  // отряда — зачисляет только «+» в режиме правки.
  onPanelClick(raidWinEl, ".nearby-pick", (b, e) => {
    if (e.target.closest("[data-ab]")) return;
    if (b.classList.contains("off")) return;
    if (crewEdit) return crewEditRow(b);
    // Отмеченный свободный идёт **вместе** с выбранными отрядами дома — одна
    // вылазка (§12.489). Отряд в деле или на правиле смеси не берёт: тогда
    // отметка снимает его выбор. Правку состава отметка снимает (§12.359).
    const id = b.dataset.id;
    const now = leadNode();
    if (!now || now.busy) pickLead(null);
    setCrewEdit(null);
    if (nearbyPick.has(id)) nearbyPick.delete(id);
    else nearbyPick.add(id);
    syncNearbyPick();
    renderRaidWindow();
  });
  onPanelClick(raidWinEl, ".nearby-go", (b) => {
    if (b.classList.contains("off")) return;
    const def = Number(b.dataset.def);
    const units = pickedFree();
    if (!units.length) return;
    const site = b.dataset.site == null ? -1 : Number(b.dataset.site);
    // Дальний заказ свободные коты берут со столом (§12.469): та же вылазка, что
    // у отряда, только без отрядов. «Пошарить рядом» — как раньше, без стола.
    if (!nearBase((meta.missions ?? [])[def]))
      sendAction({ type: "launchNodes", mission: def, cells: [], units, site });
    else sendAction({ type: "scavenge", mission: def, units, site });
    noteSent({ ids: units });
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
    const units = pickedFree();
    const joins = joinedCells(x, y);
    noteSent({ x, y });
    if (units.length || joins.length) {
      sendAction({
        type: "launchNodes",
        mission: Number(b.dataset.def),
        cells: [x, y, ...joins],
        units,
        site,
      });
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
}

// У разведки заказа нет, и команда у неё своя (§12.675).
const dutyCommand = (def) =>
  def === SCOUT ? { type: "setScout" } : { type: "setDuty", mission: def };

// Приказы отряду снаружи, «Дойти сюда» и автовылазка.
function initField() {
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
  // «Дойти сюда» (§12.509): отряд снаружи — `fieldGo` или «Домой», отряд дома
  // выходит к гексу (`sortie`) вместе со всеми, кого отметили (§12.523).
  // Приказ отряду снаружи гекс снимает: решение принято, а выбран он сам.
  onPanelClick(raidWinEl, ".go-go", (b) => {
    if (b.classList.contains("off")) return;
    const x = Number(b.dataset.x);
    const y = Number(b.dataset.y);
    const code = Number(b.dataset.code);
    const { cmd } = b.dataset;
    if (cmd === "fieldHome") sendAction({ type: cmd, x, y });
    else if (cmd === "fieldGo") sendAction({ type: "fieldGo", x, y, site: code });
    else {
      // Состав любой (§12.523): отряды, свободные коты или и те и другие.
      const units = pickedFree();
      sendAction({
        type: "sortie",
        cells: x === NEARBY_X ? [] : [x, y, ...joinedCells(x, y)],
        units,
        site: b.dataset.home ? -1 : code,
      });
      noteSent({
        ...(x === NEARBY_X ? { ids: units } : { x, y }),
        hex: placeKey(),
      });
      return;
    }
    setPickedHex(null);
    renderRaidWindow();
  });
  // Обязанности группы (§12.673): «↻» карточки поручает заказ или разведку выбранной группе,
  // «↻» группы раскрывает весь список, × снимает всё.
  onPanelClick(raidWinEl, ".raid-auto", (b) => {
    if (b.classList.contains("off")) return;
    const at = { x: Number(b.dataset.x), y: Number(b.dataset.y) };
    if (b.dataset.off) sendAction({ type: "dropDuties", ...at });
    else {
      sendAction({ ...dutyCommand(Number(b.dataset.def)), ...at, on: true });
      dropPicks();
    }
    renderRaidWindow();
  });
  onPanelClick(raidWinEl, ".squad-duty", (b) => {
    if (b.classList.contains("off")) return;
    toggleDutyList(`${b.dataset.x},${b.dataset.y}`);
    renderRaidWindow();
  });
  onPanelClick(raidWinEl, ".floor-move", (b) =>
    sendAction({
      type: "moveFloor",
      faction: Number(b.dataset.f),
      up: b.dataset.up === "1",
    }),
  );
  onPanelClick(raidWinEl, ".floor-drop", (b) =>
    sendAction({ type: "dropFloor", faction: Number(b.dataset.f) }),
  );
  onPanelClick(raidWinEl, ".duty-pick", (b) => {
    if (b.classList.contains("off")) return;
    sendAction({
      ...dutyCommand(Number(b.dataset.def)),
      x: Number(b.dataset.x),
      y: Number(b.dataset.y),
      on: !b.classList.contains("on"),
    });
  });
}

// Закрыть окно и список слота.
function initClose() {
  onPanelClick(raidWinEl, ".raidwin-close", () => closeRaidWindow());
  // Клик по затемнению — тот же выход, что и Escape: окно модальное, и промах
  // мимо него это почти всегда «хватит».
  raidWinEl.addEventListener("mousedown", (e) => {
    if (e.target === raidWinEl) closeRaidWindow();
    // Клик мимо списка слота закрывает его; клик по слоту решает сам.
    else if (!e.target.closest(".slot-pop, .crew-slot")) closeSlotPop();
  });
}
