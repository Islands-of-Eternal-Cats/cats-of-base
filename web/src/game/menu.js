// Главное меню: режим новой партии, «Продолжить», загрузка файла (§12.465).

import { worker } from "../command.js";
import { NEWS_SEEN_KEY, setNewsSeen } from "../news.js";
import { setSpeed } from "../toolbar/speed.js";
import { SAVE_KEY, SAVE_OLD_KEY, download, stamp } from "./save.js";
import {
  DEBUG,
  PROLOGUE_TIP,
  prologuePassed,
  prologueSkipped,
  setPrologueSkipped,
  setSettleStart,
  settleStart,
  showSettling,
} from "./prologue.js";
import { challengeDef } from "./challenge.js";
import { meta } from "../state.js";
import { days } from "../labels.js";
import { hideLiveTip } from "../ui/livetip.js";
import { esc } from "../ui/text.js";
import { finaleEl } from "../panels/finale.js";

export const menuEl = document.getElementById("mainmenu");

// Режим выбирается один раз, в главном меню, и дальше живёт в ядре
// (`GameMode`, в снимке). Разница режимов одна: цель со сроком существует только
// в испытании, — поэтому «испытание» вид находит по самой цели со сроком, а не
// по своему списку: второй экземпляр правила однажды показал бы отсчёт в
// свободной игре.

/// Идёт ли за меню настоящая партия. При загрузке страницы воркер поднимает
/// мир-заглушку, и «Продолжить» тогда значит «поднять автосейв»; после выбора
/// режима или загрузки — «вернуться к идущей партии».
export let gameLive = false;

/// Запрошен мир (новая партия или снимок), а `ready` ещё не пришёл. Партия
/// становится настоящей по ответу воркера, а не по клику: отказ загрузки
/// оставляет игрока там, откуда он грузил.
export let worldAsked = false;

/// Выбор файла снимка — один на настройки, итог испытания и главное меню:
/// второй `<input type=file>` разошёлся бы с первым поведением.
const savePicker = document.createElement("input");

export function pickSaveFile() {
  savePicker.click();
}

// Аддоны (§12.639): строки меню от ядра и что игрок отметил. Отметка — его настройка и
// живёт между партиями; у идущей партии набор свой и не меняется.
//
// Меню показывает их только в режиме отладки (§12.641): без ключа список пуст, и
// отмеченное раньше в новую партию не попадёт.
let addons = [];
const ADDONS_KEY = "sp.addons";

export function setAddons(list) {
  addons = DEBUG ? list : [];
}

function savedAddons() {
  try {
    const ids = JSON.parse(localStorage.getItem(ADDONS_KEY) ?? "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

/// Отмеченные и исправные — в порядке списка игры, а не кликов: порядок склейки
/// решает индексы палитр.
function pickedAddons() {
  const on = new Set(savedAddons());
  return addons.filter((a) => !a.error && on.has(a.id)).map((a) => a.id);
}

function toggleAddon(id) {
  const on = new Set(pickedAddons());
  if (!on.delete(id)) on.add(id);
  localStorage.setItem(ADDONS_KEY, JSON.stringify([...on]));
}

/// Заказана новая партия, а мир ещё не пришёл.
let newAsked = false;

/// Мир новой партии готов: чистим автосейв и прочитанные новости прежней. У новой
/// партии своя лента, а старые ключи гасили бы в ней новости, которых игрок не видел
/// (§12.120). До ответа воркера стирать нельзя: партия с аддонами может не собраться.
export function dropOldParty(ready = true) {
  if (newAsked && ready) {
    localStorage.removeItem(SAVE_KEY);
    localStorage.removeItem(NEWS_SEEN_KEY);
    setNewsSeen(new Set());
  }
  newAsked = false;
}

/// Новая партия в режиме `free` или `challenge`.
export function startGame(mode) {
  newAsked = true;
  // Обжитая база (§12.501) — только если пролог уже пройден и игрок выбрал
  // его пропустить: новичку раскоп и есть обучение.
  setSettleStart(prologueSkipped());
  worker.postMessage({
    type: "newGame",
    mode,
    settled: settleStart,
    addons: pickedAddons(),
  });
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
export function showMainMenu() {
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
  // Аддоны (§12.639): сломанный не прячем — гасим и называем причину.
  const picked = new Set(pickedAddons());
  const addonRows = addons
    .map((a) => {
      const on = picked.has(a.id);
      return (
        `<button class="menu-check menu-addon${on ? " on" : ""}${a.error ? " off" : ""}" ` +
        `role="checkbox" aria-checked="${on}" ` +
        `${a.error ? 'aria-disabled="true" ' : ""}` +
        `data-menu="addon" data-addon="${esc(a.id)}">` +
        `<i class="menu-box-tick">${on ? "✓" : ""}</i>` +
        `<div><b>${esc(a.label)}</b>` +
        `<span>${esc(a.error ? `не включить: ${a.error}` : a.hint)}</span></div></button>`
      );
    })
    .join("");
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
    (addonRows ? `<div class="menu-cap">Аддоны</div>${addonRows}` : "") +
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

export function setGameLive(v) {
  gameLive = v;
}

export function setWorldAsked(v) {
  worldAsked = v;
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initMenu() {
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
    } else if (act === "addon") {
      const { addon } = e.target.closest("[data-addon]").dataset;
      if (addons.find((a) => a.id === addon)?.error) return;
      toggleAddon(addon);
      showMainMenu();
      menuEl.querySelector(`[data-addon="${addon}"]`)?.focus();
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
}
