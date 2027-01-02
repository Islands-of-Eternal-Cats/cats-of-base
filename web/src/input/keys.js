// Клавиши игры.

import {
  buildRot,
  buildStruct,
  mode,
  openSection,
  selectedCell,
  selectedUnits,
  setBuildRot,
  setShiftHeld,
  shiftHeld,
  speed,
} from "../state.js";
import { syncTradeButtons } from "../market.js";
import { syncCraftSize } from "../windows/stock.js";
import { hoverAt } from "../map/pick.js";
import { lighting } from "../map/stage.js";
import { toggleView } from "../map/view.js";
import { closeAnyWindow, topWindow } from "../windows/manager.js";
import { closeSlotPop } from "../windows/slots.js";
import { setSkillPin, skillPin, skillShow } from "../hq/crewline.js";
import { stepBackInRaid } from "../hq/aim.js";
import { crewEdit, setCrewEdit } from "../hq/state.js";
import { renderRaidWindow } from "../hq/window.js";
import { dragFrom, endDrag } from "./drag.js";
import { applyModeChrome, stepOutOfBuild } from "../toolbar/mode.js";
import { askBuildMask, updateHover } from "./hover.js";
import { clearSelection } from "./click.js";
import { syncLightUi, toggleSound } from "../toolbar/settings.js";
import { openOnly } from "../toolbar/sections.js";
import { lastSpeed, setSpeed } from "../toolbar/speed.js";
import { endNumEdit } from "../ui/numedit.js";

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

// Shift держат, а не нажимают: кнопки сделок и рецептов обязаны перерисоваться
// на зажатие и на отпускание. `blur` здесь не перестраховка — отпустят клавишу
// в другом окне, и кнопка навсегда останется «×25».
function setShift(on) {
  if (shiftHeld === on) return;
  setShiftHeld(on);
  syncTradeButtons();
  syncCraftSize();
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initKeys() {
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
      // Штаб — место, а не окно (§12.709): Escape снимает в нём выбор, а на базу
      // уводит дверь «База».
      if (topWindow()?.[0] === "raid") {
        stepBackInRaid();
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
}
