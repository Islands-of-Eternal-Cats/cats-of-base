// Пролог: первый выход наружу, пропуск и обжитая база (§12.436, §12.501).

import { meta, speed } from "../state.js";
import { showToast } from "../panels/toasts.js";
import { setSpeed } from "../toolbar/speed.js";
import { whenWikiFree } from "../windows/wiki.js";
import {
  autoOutSeen,
  raidWinOpen,
  setAutoOutSeen,
  setHomeReport,
} from "../hq/state.js";
import { openRaidWindow } from "../hq/window.js";
import { menuEl } from "./menu.js";
import { days } from "../labels.js";
import { finaleEl } from "../panels/finale.js";
import { challengeGoal } from "./challenge.js";

// Кто ушёл на сюжетный выход, по заказу: на возвращении заказа в снимке уже
// нет, а доклад называет кота по имени.
export const autoOutWho = new Map();

// Темп, с которого сюжетный выход сбросил на ×1 (§12.436): вернётся вместе с
// докладом. `null` — не сбрасывали (игрок и так шёл на ×1 или на паузе).
export let storyResume = null;

export function noteAutoOutings(snap) {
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

// Пролог — от портала до возвращения кота с осмотра входа; конец ставит ядро
// (`Snapshot::prologue_end`). Пройденный однажды, он отмечается **в профиле**,
// а не в партии: это знание игрока, и новая партия его не стирает. После этого
// меню предлагает новую партию «с обжитой базы» — её проходит автопилот ядра
// (`Sim::settle_step`), второй карты нет.

const PROLOGUE_KEY = "sp-prologue";

/// Режим отладки (§12.502): `?debug=1` в адресе. Умеет два:
/// показывает в меню аддоны (§12.641) и даёт пропуск пролога без пройденного
/// пролога, чтобы после подъёма `FORMAT` (старые снимки не грузятся) не
/// раскапывать базу заново на каждом запуске. Профиль
/// он не трогает: отметки «пролог пройден» не ставит.
export const DEBUG = (() => {
  try {
    return new URLSearchParams(location.search).get("debug") === "1";
  } catch {
    return false;
  }
})();

const PROLOGUE_SKIP_KEY = "sp-prologue-skip";

/// Подсказка у «i» галочки пролога в главном меню.
export const PROLOGUE_TIP =
  "Партия начнётся с обжитой базы: завалы разобраны, находки починены, " +
  "местность вокруг шлюза исследована.\nРаботает в обоих режимах; " +
  "в испытании срок отсчитывается с этого момента.";

/// Партия, которую сейчас поднимает автопилот: портал не играем, а первым
/// снимком гасим новости и показываем сводку.
export let settleStart = false;

export let settleQuiet = false;

export function prologuePassed() {
  if (DEBUG) return true;
  try {
    return localStorage.getItem(PROLOGUE_KEY) === "1";
  } catch {
    return false;
  }
}

/// Пропускать ли пролог в новой партии. Пока игрок не выбрал — пропускать:
/// тот, кто прошёл пролог, второй раз идёт за вылазками.
export function prologueSkipped() {
  if (!prologuePassed()) return false;
  try {
    return localStorage.getItem(PROLOGUE_SKIP_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setPrologueSkipped(on) {
  try {
    localStorage.setItem(PROLOGUE_SKIP_KEY, on ? "1" : "0");
  } catch {
    // Хранилище закрыто — выбор живёт до перезагрузки меню.
  }
}

/// Отметка «пролог пройден» — по концу пролога в живой партии.
export function notePrologue(snap) {
  if (snap.prologue_end == null || prologuePassed()) return;
  try {
    localStorage.setItem(PROLOGUE_KEY, "1");
  } catch {
    // Без хранилища меню просто не предложит пропуск.
  }
}

/// «Обживаемся…» — пока автопилот проходит пролог. Узел — главное меню: оно
/// и так стоит поверх мира, а мира за ним до `ready` нет.
export function showSettling(share) {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
  menuEl.innerHTML =
    `<div class="menu-box"><div class="menu-title">Обживаемся…</div>` +
    `<div class="settle-bar"><i style="width:${pct}%"></i></div>` +
    `<div class="cat-sub">разбираем завалы и чиним находки</div></div>`;
  menuEl.dataset.settling = "1";
  menuEl.hidden = false;
}

export function hideSettling() {
  if (!menuEl.dataset.settling) return;
  delete menuEl.dataset.settling;
  menuEl.hidden = true;
}

/// Сводка обжитой базы: что сделано за игрока. Слова общие, а не про
/// конкретные находки — автопилот работает намерениями, и сводка тоже.
export function showSettledRecap(snap) {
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

export function setStoryResume(v) {
  storyResume = v;
}

export function setSettleStart(v) {
  settleStart = v;
}

export function setSettleQuiet(v) {
  settleQuiet = v;
}
