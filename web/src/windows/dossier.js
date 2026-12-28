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
  missionLabel,
  noRadioWhy,
  nodeNameAt,
  pawsLine,
  perkLabel,
  tutorWaitWord,
} from "../labels.js";
import { itemGlyph } from "../ui/glyph.js";
import { portraitHtml } from "../ui/portrait.js";
import { needBars, statIndex, statLabel } from "../ui/bars.js";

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
export function packText(list) {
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
    ui.packRows.length > 0 && (choices.length > 0 || kit.some(([i]) => i >= 0));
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

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initDossier() {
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
}
