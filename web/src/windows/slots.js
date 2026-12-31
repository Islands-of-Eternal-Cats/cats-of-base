// Слоты кота — снаряжение и роль — и их всплывающий список: общие у штаба и
// «Личного дела» (§12.293, §12.297, §12.475).

import { sendAction } from "../command.js";
import { lastSnap, meta } from "../state.js";
import { esc, plural, signed } from "../ui/text.js";
import { atStudy, noRadioWhy, nodeAt, tutorWaitWord } from "../labels.js";
import { itemGlyph, statGlyph } from "../ui/glyph.js";
import { setHtml } from "../ui/dom.js";
import { slotHost } from "../hq/window.js";
import { syncDossier } from "./dossier.js";

// Строка списка специализации (§12.475): «без специализации», радист, учёный.
// В штабе и в «Личном деле» — одна команда.
export function pickRole(b) {
  if (b.classList.contains("off") || !slotPick) return;
  sendAction({ type: "setRole", id: slotPick.id, role: b.dataset.role ?? "" });
  closeSlotPop();
}

// Слово по тегу ворот обучения (§12.53). **Единственное место в JS, где тег
// превращается в текст**: считает их ядро одним выражением с `Sim::teach`
// (инвариант 14), а вид только называет.
export const TEACH_WHY = {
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
export const TEACH_AWAY =
  "Его нет на базе — встанет в очередь и сядет за парту сам, когда вернётся";

// Очередь — общее у двух тегов: кнопка горит, а клик ставит запись.
const TEACH_QUEUED = { taken: true, away: true };

// Подсказка «Учить», когда свободной парты нет, а очередь есть (§12.325).
export const TEACH_QUEUE =
  "Все парты заняты — встанет в очередь и сядет сам, когда парта освободится";

// Слово по тегу ворот приписки (§12.268). Считает ядро (`gear::outfit_gate`),
// вид только называет — как `TEACH_WHY`.
export const OUTFIT_WHY = {
  away: "Его нет на базе — переодеть некого",
  unseen: "Такой вещи база ещё не видела",
  unknown: "База ещё не поняла эту вещь",
  slot: "Слот занят личной вещью — её не снять",
  belt: "Пояс занят припасами — освободите ячейку в личном деле",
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
    if ((e.outfit.gates ?? [])[i] !== "unskilled") return;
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
    if (e.learn.enrolled === k) {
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
export function teachFromSlot(b) {
  if (b.classList.contains("off") || !slotPick) return;
  sendAction({ type: "teach", id: slotPick.id, skill: b.dataset.skill });
}

// Отказ `unskilled` (§12.269): какое умение нужно вещи — из `meta`, а не
// текстом, чтобы слово не разошлось с рулсетом. Набор приезжает `Map`.
export function skillNeedWhy(def) {
  const parts = [...(def.skills ?? new Map())].map(([id, n]) => {
    const s = (meta.skills ?? []).find((k) => k.id === id);
    return `${s?.label || id} ${n}`;
  });
  return `Не умеет им пользоваться: нужна ${parts.join(", ")}`;
}

// Сколько выходов осталось надетой вещи; ноль — не изнашивается.
function wearLeft(e, item) {
  const k = (e.outfit.worn ?? []).indexOf(item);
  return k < 0 ? 0 : ((e.outfit.left ?? [])[k] ?? 0);
}

// Надевается ли вещь вообще — по свойствам из `meta`: сила, сбор, карманы, возможность.
// Одно выражение на «Личное дело» и фишки штаба.
export function wearable(def) {
  return (
    (def.force ?? 0) > 0 ||
    (def.collects ?? 0) > 0 ||
    (def.pockets ?? 0) > 0 ||
    (def.grants ?? []).length > 0
  );
}

// Состояние приписанной вещи словом (§12.268) — **одно выражение** на строку
// «Личного дела» и на фишку в штабе: разойдись они, и одна сказала бы «сходит
// сам» там, где другая говорит «не хватит».
export function gearState(e, i) {
  const worn = (e.outfit.worn ?? []).includes(i);
  const want = (e.outfit.want ?? []).includes(i);
  const left = wearLeft(e, i);
  if ((e.outfit.gates ?? [])[i] === "personal") return "личное — не снимается";
  if (worn) {
    return left > 0
      ? `надето · ещё ${plural(left, "выход", "выхода", "выходов")}`
      : "надето";
  }
  if (!want) return "не носит";
  return (e.outfit.short ?? []).includes(i)
    ? "носит · не хватит на базе"
    : "носит · сходит сам";
}

// Слоты на коте (§12.293): одежда и прибор на поясе (§12.660). Какая вещь в какой слот,
// говорит рулсет (`slot` у предмета); здесь только порядок и слово. Рюкзак — §12.663.
const SLOTS = [
  { id: "body", label: "Одежда" },
  { id: "back", label: "За спиной" },
  { id: "belt", label: "На поясе" },
];

// Контур пустого слота: силуэт рубашки, лямки и пояс с пряжкой. Не глиф вещи — тот назвал бы
// предмет, которого база, может быть, ещё не видела (§12.131).
const SLOT_ICON = {
  body: '<svg class="slot-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3 4 6l2 4 2-1v11h8V9l2 1 2-4-5-3c-.6 1.6-1.8 2.5-3 2.5S9.6 4.6 9 3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"></path></svg>',
  back: '<svg class="slot-icon" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M9 6V4.5a3 3 0 0 1 6 0V6"></path><rect x="5.5" y="6" width="13" height="15" rx="3"></rect><path d="M5.5 12h13M10 12v3h4v-3"></path></g></svg>',
  belt: '<svg class="slot-icon" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 9h6M16 9h6M2 15h6M16 15h6"></path><rect x="8" y="7" width="8" height="10" rx="1.5"></rect><path d="M12 12h6"></path></g></svg>',
};

// Слоты, которые вообще бывают в этой игре: у какой-нибудь вещи палитры такой
// есть. Пустой слот показываем всегда — игрок видит, что сюда что-то ляжет, —
// но слот, которого рулсет не знает вовсе, был бы обещанием без механики.
export function slotsInPlay() {
  const items = meta.items ?? [];
  return SLOTS.filter((s) => items.some((d) => d.slot === s.id));
}

// Что сейчас в слоте у кота: надетое, иначе приписанное. Приписок в одном
// слоте больше одной не бывает (`Sim::set_outfit` заменяет), надетого — тоже.
function slotItem(e, slot) {
  const inSlot = (i) => (meta.items ?? [])[i]?.slot === slot;
  const worn = (e.outfit.worn ?? []).find(inSlot);
  if (worn !== undefined) return worn;
  const want = (e.outfit.want ?? []).find(inSlot);
  return want === undefined ? -1 : want;
}

// Слоты снаряжения в строке кота штаба (§12.293): клик открывает список вещей
// для слота. Здесь, а не только в «Личном деле», потому что в штабе видна цена
// решения — сила кота и прогноз заказа рядом (§12.80).
export function gearSlots(e) {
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
  const worn = i >= 0 && (e.outfit.worn ?? []).includes(i);
  const want = i >= 0 && (e.outfit.want ?? []).includes(i);
  const short = want && !worn && (e.outfit.short ?? []).includes(i);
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
    `<button class="${cls}" data-id="${esc(e.id)}" data-slot="${id}"${open ? "" : ` data-tip="${esc(tip)}"`}>` +
    (def ? itemGlyph(i) : SLOT_ICON[id]) +
    "</button>"
  );
}

// Слот в «Личном деле» (§12.297): та же кнопка, что в штабе, и рядом словом —
// что за слот, что в нём и в каком оно состоянии. Карточка целиком нажимается:
// мишень в 30 пикселей посреди широкой строки — это поиск, а не выбор.
export function dossierSlotHtml(e, id, label) {
  const i = slotItem(e, id);
  const def = i >= 0 ? meta.items[i] : null;
  const gives = def
    ? [
        def.force ? `${signed(def.force)} к силе` : "",
        (def.pockets ?? 0) > 0 ? `+${def.pockets} к грузу` : "",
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
export let slotPick = null;

// Клик по слоту: открыть список, повторный — закрыть. Осмотр, а не команда —
// мимо `sendAction`. Общий у штаба и «Личного дела».
export function toggleSlot(b, host) {
  if (b.classList.contains("off") || b.classList.contains("lock")) return false;
  const same =
    slotPick?.host === host &&
    slotPick.id === b.dataset.id &&
    slotPick.slot === b.dataset.slot;
  slotPick = same ? null : { host, id: b.dataset.id, slot: b.dataset.slot };
  return true;
}

// Строка списка — приписка (`Sim::set_outfit` сам заменяет прежнюю вещь слота).
export function pickSlotItem(b) {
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
export function syncSlotPop(host) {
  const at = slotHost(host);
  const pop = at?.pop;
  if (!pop) return;
  const mine = slotPick?.host === host;
  // Слот специализации (§12.475) — тот же узел и жест, список ролей.
  if (mine && slotPick.slot === "role") {
    syncRolePop(at, pop);
    return;
  }
  const e =
    mine && (lastSnap?.entities ?? []).find((c) => c.id === slotPick.id);
  const anchor = e && slotAnchor(at);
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
    const gate = (e.outfit.gates ?? [])[i] ?? "";
    const why = gate === "unskilled" ? skillNeedWhy(def) : OUTFIT_WHY[gate];
    const st = (lastSnap?.stock ?? [])[i];
    const have = (st?.stored ?? 0) + (st?.loose ?? 0);
    const gives = [
      def.force ? `${signed(def.force)} к силе` : "",
      (def.pockets ?? 0) > 0 ? `+${def.pockets} к грузу` : "",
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
  showSlotPop(
    pop,
    anchor,
    `<div class="slot-head">${esc(e.id)} · ${slot.label}</div>` + rows.join(""),
  );
}

// Кнопка, от которой раскрыт список: слот кота или радиста (`slotPick`).
export function slotAnchor(at) {
  return at.root.querySelector(
    `.crew-slot[data-id="${CSS.escape(slotPick.id)}"][data-slot="${slotPick.slot}"]`,
  );
}

// Показать список у его кнопки — одно на вещи, специализацию и радиста
// (§12.590). Место меряется каждым кадром: колонка состава прокручивается, а
// строки переставляются узлами. В «Личном деле» список встаёт **под карточкой**
// (§12.297): справа от кнопки он закрыл бы её же подпись — то самое «что сейчас
// в слоте», с которым игрок сравнивает выбор. За край экрана не вылезает.
export function showSlotPop(pop, anchor, html) {
  setHtml(pop, html);
  pop.hidden = false;
  const card = anchor.closest(".dos-slot");
  const r = (card || anchor).getBoundingClientRect();
  const [w, h] = [pop.offsetWidth, pop.offsetHeight];
  const under = r.bottom + 4 + h <= innerHeight - 8;
  const y = card ? (under ? r.bottom + 4 : r.top - 4 - h) : r.top;
  // У окна с размытым фоном (`backdrop-filter`) `position: fixed` мерит от него,
  // а не от экрана: откуда отсчёт, видно по тому, где список стоит сейчас.
  if (!pop.style.left) pop.style.left = pop.style.top = "0px";
  const now = pop.getBoundingClientRect();
  const fit = (v, size, room, from) =>
    `${Math.round(Math.max(8, Math.min(v, room - size - 8)) - from)}px`;
  const left = fit(
    card ? r.left : r.right + 6,
    w,
    innerWidth,
    now.left - parseFloat(pop.style.left),
  );
  const top = fit(y, h, innerHeight, now.top - parseFloat(pop.style.top));
  if (pop.style.left !== left) pop.style.left = left;
  if (pop.style.top !== top) pop.style.top = top;
}

// Специализация кота (§12.475): подпись и глиф — у вида, список и ворота — из
// ядра (`meta.roles`, `role`, `role_gates`). Глиф — значок домена в строке
// отряда (`STAT_GLYPHS`): рация у радиста, колба у учёного.
const ROLE_LABEL = { radio: "Радист", science: "Учёный" };

const ROLE_GLYPH = { radio: "relay", science: "science" };

export const ROLE_DOES = {
  "": "обычные руки — работает на базе и ходит на вылазки",
  radio:
    "остаётся на базе и дежурит у рации — ведёт вылазку до возвращения, а свободный сам подхватывает отряд, идущий без связи",
  science: "остаётся на базе — на вылазку не идёт и за рацию не садится",
};

// Почему роль сейчас не сменить (`role_lock` из ядра, §12.479).
export const ROLE_LOCK = {
  away: "На вылазке — специализацию меняют, когда вернётся",
  lent: "Держит связь вылазке — специализацию меняют, когда она вернётся",
};

export function roleLabel(role) {
  return ROLE_LABEL[role] ?? "Без специализации";
}

function roleGlyph(role) {
  return statGlyph(ROLE_GLYPH[role] ?? "force");
}

// Есть ли коту из чего выбрать: хоть одна специализация открыта или уже
// стоит. Нет — слота нет вовсе: кнопка, открывающая пустой список, — отказ
// без причины (§12.53).
export function roleChoosable(e) {
  if (e.role) return true;
  return (e.role_gates ?? []).some((g) => g === "");
}

// Слот специализации в строке кота — та же кнопка, что у вещей (§12.293).
// Пунктир — без специализации: выбрать можно, но не выбрано.
export function roleSlot(e, host = "raid") {
  if (!(meta.roles ?? []).length) return "";
  // Слот стоит у каждого кота (§12.556): чего не хватает, говорит подсказка.
  const never = !roleChoosable(e);
  const open =
    slotPick?.host === host && slotPick.id === e.id && slotPick.slot === "role";
  const idle = e.role === "radio" ? noRadioWhy() : "";
  // Кот в деле вылазки роль не меняет (§12.479): ворота — из ядра.
  const lock =
    ROLE_LOCK[e.role_lock ?? ""] ??
    (never ? "Ни «Связи», ни «Науки» пока не знает" : "");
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
    `<button class="${cls}" data-id="${esc(e.id)}" data-slot="role"${open ? "" : ` data-tip="${esc(tip)}"`}>` +
    roleGlyph(e.role) +
    "</button>"
  );
}

// Список специализаций (§12.475): каждая открытая рулсетом и «без
// специализации». Недоступная стоит погашенной с причиной словом — заодно
// отвечает, чему кота учить. У доступной справа уровень её навыка (§12.538):
// по нему и выбирают, кем коту быть.
function syncRolePop(at, pop) {
  const e = (lastSnap?.entities ?? []).find((c) => c.id === slotPick.id);
  const anchor = e && slotAnchor(at);
  // Роль заперта вылазкой (§12.479) — список закрывается, как у ушедшего.
  if (!e || !anchor || e.role_lock) {
    slotPick = null;
    pop.hidden = true;
    return;
  }
  const squad = e.crew.x !== -1 ? nodeAt(e.crew.x, e.crew.y) : null;
  const row = (role, why, level = "") => {
    const cur = (e.role ?? "") === role;
    const cost = [];
    if (role && squad) cost.push(`уйдёт из «${squad.name}»`);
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
      `<span class="slot-meta">${esc(why || level)}</span></button>`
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
    const lvl = e.skills?.[r.skill]?.level ?? 0;
    return row(r.id, why, lvl ? `${skill?.label || skill?.id || r.id} ${lvl}` : "");
  });
  rows.push(row("", ""));
  // Чем обойдётся перемена (§12.556): единственного специалиста не заменит никто.
  const only =
    !!e.role &&
    !(lastSnap?.entities ?? []).some(
      (o) => o.id !== e.id && o.role === e.role && !o.away && !o.captive,
    );
  const warn = only
    ? e.role === "radio"
      ? "Единственный радист: без него отряды идут без связи"
      : "Единственный учёный: другого на базе нет"
    : !e.role && squad
      ? `Специалист уйдёт из «${squad.name}»`
      : "";
  showSlotPop(
    pop,
    anchor,
    `<div class="slot-head">${esc(e.id)} · специализация</div>` +
      rows.join("") +
      (warn ? `<div class="slot-warn">${esc(warn)}</div>` : ""),
  );
}

export function closeSlotPop() {
  if (!slotPick) return false;
  const pop = slotHost(slotPick.host)?.pop;
  slotPick = null;
  if (pop) pop.hidden = true;
  syncDossier();
  return true;
}

// Открыта ли хоть одна парта — тайл с `teaches` (§12.259). Считает ядро
// (`tiles_open`), вид только спрашивает.
// Открыт ли домен для учёбы — готовым ответом ядра (`skills_open`), отдельно
// от тега отказа: «кот в поле» не должен перекрывать «парт ещё нет».
export function skillOpen(i) {
  return !!(lastSnap?.skills_open ?? [])[i];
}

export function setSlotPick(v) {
  slotPick = v;
}
