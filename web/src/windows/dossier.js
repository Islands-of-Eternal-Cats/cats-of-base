// Окно «Личное дело».

import { mkTool, onPanelClick, setHtml } from "../ui/dom.js";
import {
  OUTFIT_WHY,
  ROLE_DOES,
  TEACH_AWAY,
  TEACH_QUEUE,
  TEACH_WHY,
  closeSlotPop,
  dossierSlotHtml,
  gearState,
  pickRole,
  pickSlotItem,
  roleChoosable,
  roleLabel,
  roleSlot,
  setSlotPick,
  skillNeedWhy,
  skillOpen,
  slotPick,
  slotsInPlay,
  syncSlotPop,
  teachFromSlot,
  toggleSlot,
  wearable,
} from "./slots.js";
import { sendAction } from "../command.js";
import { closeOtherWindows } from "./manager.js";
import { hideLiveTip, liveTitle } from "../ui/livetip.js";
import { readNews, ruleDefsAt } from "../news.js";
import { autoOpen, lastSnap, meta, selectedUnits } from "../state.js";
import { mkWindow } from "../ui/window.js";
import { selectUnit } from "../input/click.js";
import { jobLabel } from "../hq/raids.js";
import { openRaidWindow } from "../hq/window.js";
import { esc, plural } from "../ui/text.js";
import {
  JOB_TIPS,
  atStudy,
  dayOf,
  days,
  gearLine,
  itemLabel,
  loadPlaces,
  missionLabel,
  noRadioWhy,
  nodeNameAt,
  perkLabel,
  tutorWaitWord,
} from "../labels.js";
import { itemGlyph } from "../ui/glyph.js";
import { portraitHtml } from "../ui/portrait.js";
import { needBars, skillBlock } from "../ui/bars.js";

export const dossierEl = document.getElementById("dossier");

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
export let dossierOpen = false;

// Чьё дело открыто — `id` кота. Кот может уйти в поле или попасть в плен, пока
// окно открыто: это не повод его закрывать, дело от этого не исчезает.
export let dossierAt = null;

// Ссылки на живые узлы и подпись, по которой видно, что каркас устарел.
export let dossierUi = null;

export function openDossier(id) {
  closeOtherWindows("dossier");
  dossierOpen = true;
  dossierAt = id ?? dossierAt ?? pickDossierCat();
  dossierUi = null;
  syncDossier();
  dossierEl.hidden = false;
}

export function closeDossier() {
  if (!dossierOpen) return;
  if (slotPick?.host === "dos") setSlotPick(null);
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
      if (me?.learn.enrolled === i)
        sendAction({ type: "unteach", id: dossierAt });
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

  // Груз (§12.660): лапы, карманы и рюкзак строкой на место.
  const loadHead = document.createElement("div");
  loadHead.className = "cat-row";
  loadHead.innerHTML = "<span>Груз</span>";
  right.appendChild(loadHead);
  ui.load = document.createElement("div");
  ui.load.className = "dos-load";
  right.appendChild(ui.load);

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
  // Прибор — не карточкой, а в ячейке пояса ниже (§12.660).
  const cells = meta.outskirts?.pack ?? 0;
  const cards = slotsInPlay().filter((s) => s.id !== "belt" || !cells);
  ui.slotCards = cards.map(({ id, label }) => {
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
        on: !(me?.outfit.want ?? []).includes(i),
      });
    });
    btn.className = "tool dos-teach";
    row.appendChild(btn);
    right.appendChild(row);
    ui.gear.push({ row, live, btn, def, i });
  });

  // Пояс (§12.499, §12.660): ячейка на строку, узлы строятся раз, содержимое —
  // `setHtml` только на изменении (§12.118). Кнопки — делегированием.
  ui.packHead = document.createElement("div");
  ui.packHead.className = "cat-row";
  ui.packHead.innerHTML = "<span>Пояс</span>";
  right.appendChild(ui.packHead);
  ui.packRows = [];
  for (let k = 0; k < cells; k++) {
    const row = document.createElement("div");
    row.className = "dos-pack";
    right.appendChild(row);
    ui.packRows.push(row);
  }
  // Рюкзак (§12.665) — одним узлом: назначенное строками и один выбор на все
  // свободные места, а не шесть пустых ячеек.
  ui.bagHead = document.createElement("div");
  ui.bagHead.className = "cat-row";
  right.appendChild(ui.bagHead);
  ui.bag = document.createElement("div");
  ui.bag.className = "dos-pack";
  right.appendChild(ui.bag);

  ui.log = document.createElement("div");
  ui.log.className = "dos-log";
  right.appendChild(ui.log);

  dossierUi = ui;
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
    const worn = (e.outfit.worn ?? []).includes(i);
    const want = (e.outfit.want ?? []).includes(i);
    const gate = (e.outfit.gates ?? [])[i] ?? "";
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
  syncDossierBag(ui, e);
}

// Что припас делает в поле (§12.499) — словом, по свойствам палитры.
function packUse(def) {
  if ((def.camp ?? 0) > 0) return "привал: сон в поле";
  if ((def.patch ?? 0) > 0) return "поднимает раненого в поле";
  if ((def.nutrition ?? 0) > 0) return "еда в поле";
  return "";
}

// Список `(предмет, сколько)` словами: «Паёк 3, Аптечка 1».
export function packText(list) {
  return list.map(([i, n]) => `${itemLabel(i)} ${n}`).join(", ");
}

// Слово по тегу ворот пояса (`gear::kit_gate`).
const KIT_WHY = {
  away: "Кота нет на базе — припасы собирают дома",
  unknown: "База ещё не поняла, что это",
};

// Кнопка ячейки пояса: шлёт `setKit` с готовыми числами.
function kitButton(slot, item, count, html, tip, off = false) {
  return (
    `<button class="tool kit-btn${off ? " off" : ""}" data-slot="${slot}"` +
    ` data-item="${item}" data-count="${count}" data-tip="${esc(tip)}">${html}</button>`
  );
}

// Кнопка прибора в ячейке пояса (§12.660): приписка снаряжения, а не припасов.
function toolButton(item, on, html, tip, off = false) {
  return (
    `<button class="tool kit-btn${off ? " off" : ""}" data-item="${item}"` +
    ` data-on="${on ? 1 : 0}" data-tip="${esc(tip)}">${html}</button>`
  );
}

// Прибор в ячейке: что это, в каком он состоянии, и «×», если его можно снять.
function toolCell(e, item) {
  const def = (meta.items ?? [])[item] ?? {};
  const why = OUTFIT_WHY[(e.outfit.gates ?? [])[item]] ?? "";
  const btn = def.personal
    ? ""
    : `<span class="dos-pack-btns">${toolButton(item, false, "×", why || "Снять: прибор кот положит под ноги", !!why)}</span>`;
  const does = (def.collects ?? 0) > 0 ? " · сбор образцов" : "";
  return (
    `<div class="cat-row"><span>${itemGlyph(item)} ${esc(def.label || def.id)}</span>${btn}</div>` +
    `<div class="cat-sub">${gearState(e, item)}${does}</div>`
  );
}

// Какие приборы предложить пустой ячейке. На поясе прибор один, и пока он есть,
// второго не предлагаем; невиданного не называем (§12.131).
function toolPicks(e) {
  if ((e.pack.tools ?? []).some((i) => i >= 0)) return "";
  return (meta.items ?? [])
    .map((def, i) => {
      if (def.slot !== "belt" || def.personal) return "";
      if (!(lastSnap?.gear_open ?? [])[i]) return "";
      const gate = (e.outfit.gates ?? [])[i] ?? "";
      const why = gate === "unskilled" ? skillNeedWhy(def) : OUTFIT_WHY[gate];
      return toolButton(
        i,
        true,
        `${itemGlyph(i)} ${esc(def.label || def.id)}`,
        why || "Повесить на пояс: кот сам сходит за прибором",
        !!why,
      );
    })
    .join("");
}

// Груз по местам (§12.660). На вылазке это часть кота в добыче отряда; что не влезло
// ни к кому, несут вместе — там, где ношу не меряют.
function loadHtml(e) {
  const goods = (list) =>
    list.length
      ? list
          .map(([i, n]) => `<span>${itemGlyph(i)} ${esc(itemLabel(i))} ${n}</span>`)
          .join("")
      : "<span>пусто</span>";
  const said = ({ list, full }) =>
    full ? "<span>занят припасами</span>" : goods(list);
  const rows = loadPlaces(e).map(
    (p) =>
      `<div class="dos-load-row"><b>${p.label}${p.max > 0 ? ` ${p.n}/${p.max}` : ""}</b>${said(p)}</div>`,
  );
  const spare = e.load.spare ?? [];
  if (spare.length)
    rows.push(
      `<div class="dos-load-row" data-tip="Каждому столько не унести: несут всем отрядом"><b>Сообща</b>${goods(spare)}</div>`,
    );
  return rows.join("");
}

// Что вообще можно положить: это припасы, сюда они влезают и база их видела.
function kitChoices(gates = []) {
  return (meta.items ?? [])
    .map((def, i) => ({ def, i, gate: gates[i] ?? "pack" }))
    .filter(({ gate }) => !["pack", "bulky", "unseen"].includes(gate));
}

// Кнопки выбора припаса для пустого места `slot`; `count` — сколько класть разом.
function kitPicks(choices, slot, count) {
  return choices
    .map(({ def, i, gate }) => {
      const why = KIT_WHY[gate] ?? "";
      return kitButton(
        slot,
        i,
        count(def),
        `${itemGlyph(i)} ${esc(def.label || def.id)}`,
        why ||
          `Положить: ${packUse(def)}. Кот сам сходит за вещью, потраченное доберёт`,
        !!why,
      );
    })
    .join("");
}

const NO_STOCK =
  'data-tip="Свободного запаса на базе нет: уйдёт без"';

// Припасы в рюкзаке (§12.665): каждый занимает место добычи. Номера мест идут за
// ячейками пояса, сколько их и что назначено — из ядра (`pack.bag`).
function syncDossierBag(ui, e) {
  const bag = e.pack.bag ?? [];
  const belt = e.pack.want ?? [];
  const choices = kitChoices(e.pack.bag_gates);
  const booked = bag.filter(([i]) => i >= 0).length;
  const show = bag.length > 0 && (choices.length > 0 || booked > 0);
  ui.bagHead.hidden = ui.bag.hidden = !show;
  if (!show) return;
  setHtml(
    ui.bagHead,
    `<span>Рюкзак</span><span class="cat-sub">под добычу ${bag.length - booked} из ${bag.length}</span>`,
  );
  // Ядро считает заполненным сперва пояс: в рюкзаке — то, что сверх него.
  const left = new Map(e.pack.has ?? []);
  for (const [i, n] of belt) if (i >= 0) left.set(i, (left.get(i) ?? 0) - n);
  const short = new Map(e.pack.short ?? []);
  const away = !!e.away;
  const rows = bag.map(([item], k) => {
    if (item < 0) return "";
    const def = (meta.items ?? [])[item] ?? {};
    const here = (left.get(item) ?? 0) > 0;
    left.set(item, (left.get(item) ?? 0) - 1);
    const state = here
      ? "с собой"
      : away
        ? "нет с собой"
        : (short.get(item) ?? 0) > 0
          ? `<b class="bad" ${NO_STOCK}>на базе нет</b>`
          : "ещё не взял";
    const off = kitButton(
      belt.length + k,
      -1,
      0,
      "×",
      away ? KIT_WHY.away : "Убрать: место вернётся под добычу",
      away,
    );
    const use = packUse(def);
    return (
      `<div class="cat-row"><span>${itemGlyph(item)} ${esc(def.label || def.id)}</span>` +
      `<span class="dos-pack-btns">${off}</span></div>` +
      `<div class="cat-sub">${state}${use ? ` · ${use}` : ""}</div>`
    );
  });
  const free = bag.findIndex(([i]) => i < 0);
  const picks = free < 0 ? "" : kitPicks(choices, belt.length + free, () => 1);
  setHtml(
    ui.bag,
    rows.join("") +
      (picks
        ? `<div class="cat-sub" data-tip="Каждый припас займёт место добычи; съеденный в пути его освободит">Положить припасы</div>` +
          `<div class="dos-pack-picks">${picks}</div>`
        : ""),
  );
}

// Ячейки пояса в «Личном деле» (§12.499, §12.660). Приписка — по ячейкам, прибор,
// что при коте и чего не добрать — из ядра (`pack.tools`, `pack.has`, `pack.short`).
function syncDossierPack(ui, e) {
  const items = meta.items ?? [];
  const choices = kitChoices(e.pack.gates);
  const kit = e.pack.want ?? [];
  const tools = e.pack.tools ?? [];
  const hang = toolPicks(e);
  // Прибор ядро вешает в последнюю свободную ячейку (`gear::Belt`): там его и
  // предлагаем, иначе он появился бы не там, где нажали.
  const last = kit.findLastIndex(([i], k) => i < 0 && (tools[k] ?? -1) < 0);
  const show =
    ui.packRows.length > 0 &&
    (choices.length > 0 ||
      kit.some(([i]) => i >= 0) ||
      tools.some((i) => i >= 0) ||
      !!hang);
  ui.packHead.hidden = !show;
  const have = new Map((e.pack.has ?? []).map(([i, n]) => [i, n]));
  const short = new Map((e.pack.short ?? []).map(([i, n]) => [i, n]));
  ui.packRows.forEach((row, k) => {
    row.hidden = !show;
    if (!show) return;
    if ((tools[k] ?? -1) >= 0) {
      setHtml(row, toolCell(e, tools[k]));
      return;
    }
    const [item, n] = kit[k] ?? [-1, 0];
    if (item < 0) {
      const tool = k === last ? hang : "";
      const picks = kitPicks(choices, k, (def) => def.pack ?? 1);
      setHtml(
        row,
        `<div class="cat-sub">Ячейка ${k + 1} — пусто</div>` +
          (picks || tool
            ? `<div class="dos-pack-picks">${picks}${tool}</div>`
            : ""),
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
      `с собой ${Math.min(inPack, want)} из ${want}` +
      (packUse(def) ? ` · ${packUse(def)}` : "") +
      (lack > 0 && inPack < want && !away
        ? ` · <b class="bad" ${NO_STOCK}>на базе нет: ${lack}</b>`
        : "");
    const max = def.pack ?? 1;
    const btns =
      kitButton(
        k,
        n > 1 ? item : -1,
        n - 1,
        "−",
        away ? awayTip : "На штуку меньше",
        away,
      ) +
      kitButton(
        k,
        item,
        n + 1,
        "+",
        away
          ? awayTip
          : n >= max
            ? `В ячейку влезает ${max}`
            : "На штуку больше",
        away || n >= max,
      ) +
      kitButton(
        k,
        -1,
        0,
        "×",
        away ? awayTip : "Очистить ячейку: лишнее кот положит под ноги",
        away,
      );
    setHtml(
      row,
      `<div class="cat-row"><span>${itemGlyph(item)} ${esc(def.label || def.id)} × ${n}</span>` +
        `<span class="dos-pack-btns">${btns}</span></div>` +
        `<div class="cat-sub">${sub}</div>`,
    );
  });
}

export function syncDossier() {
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
  const squad = nodeNameAt(e.crew.x, e.crew.y);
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
    ui.squad.dataset.x = e.crew.x;
    ui.squad.dataset.y = e.crew.y;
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
  const day = dayOf(e.record.joined);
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
    const learning = e.learn.enrolled === i;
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
    const schooled = (e.record.schooled ?? []).includes(i)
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
      skillBlock(e, def, i, {
        flat: true,
        more: schooled + practice + waits,
      }),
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

  // Груз — состояние, а не история. Надетое назовут карточки слотов (§12.297);
  // нет их в рулсете — строка.
  setHtml(
    ui.load,
    loadHtml(e) +
      (ui.slotCards.length ? "" : `<div class="cat-sub">${gearLine(e)}</div>`),
  );

  syncDossierGear(ui, e);
  syncSlotPop("dos");

  // История. Пустой её не пишем вовсе: у кота, который никуда не ходил, это
  // не ответ на вопрос, а строка про отсутствие событий — соседняя дата
  // прихода на базу уже сказала, что он новичок.
  const been = (e.record.raids ?? [])
    .map((t) => `${esc(missionLabel(t.def))} ×${t.count}`)
    .join(" · ");
  const log = [];
  if (been) log.push(`Вылазок: ${been}`);
  if (e.record.wounds > 0)
    log.push(
      `Доходил до ранения: ${plural(e.record.wounds, "раз", "раза", "раз")}`,
    );
  if (e.record.captures > 0)
    log.push(
      `Оставался в плену: ${plural(e.record.captures, "раз", "раза", "раз")}`,
    );
  setHtml(
    ui.log,
    log.map((line) => `<div class="cat-sub">${line}</div>`).join(""),
  );
  ui.log.hidden = !log.length;
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initDossier() {
  // То же в «Личном деле» (§12.297): карточка слота нажимается целиком, а
  // кнопка-якорь списка — внутри неё.
  onPanelClick(dossierEl, ".dos-slot", (card) => {
    const b = card.querySelector(".crew-slot");
    if (b && toggleSlot(b, "dos")) syncDossier();
  });
  onPanelClick(dossierEl, ".slot-pick", pickSlotItem);
  // Ячейка пояса (§12.499): кнопка несёт готовые числа приписки, у прибора
  // (§12.660) — его приписку.
  onPanelClick(dossierEl, ".kit-btn", (b) => {
    if (b.classList.contains("off") || !dossierAt) return;
    if (b.dataset.on != null) {
      sendAction({
        type: "setOutfit",
        id: dossierAt,
        item: Number(b.dataset.item),
        on: b.dataset.on === "1",
      });
      return;
    }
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
}
