// Режим ввода: что в руке и как это видно на экране.

import {
  buildRot,
  buildStruct,
  buildTile,
  mapCells,
  meta,
  mode,
  openSection,
  setBuildRot,
  setBuildStruct,
  setBuildTile,
  setMode,
} from "../state.js";
import { COLORS, paletteColors } from "../map/const.js";
import { drawPlaceable } from "../map/place.js";
import { stageEl } from "../map/stage.js";
import { syncWallsDown } from "../map/view.js";
import { askBuildMask, redrawHover } from "../input/hover.js";
import { isRubble } from "../panels/cell.js";
import { rubbleBtn } from "./build.js";
import { openOnly } from "./sections.js";

// «Расчистить» (§12.432, §12.448; до неё «Разбор завала»): ластик только по
// завалу, тайл `-2`. Тот же код в воркере: им он выбирает `clear_rubble_rect` и маску `rubble_mask`.
export const RUBBLE_TOOL = -2;

// `rubble_met` прошлого снимка (§12.449): `null` — снимка этого мира ещё не
// было. Кольцо «новое» зажигает только переход `false → true` на глазах
// игрока: загруженная партия, где завал давно разбирали, кольца не получит.
export let rubbleSeen = null;

function cssColor(n) {
  return `#${n.toString(16).padStart(6, "0")}`;
}

// Как выглядит текущий режим ввода: подпись, цвет хрома (плашка и рамка вокруг
// карты) и `tint` — цвет самого размечаемого тайла. Единственное место, где это
// решается: хром, курсор и подсветка клетки обязаны говорить одно и то же,
// иначе игрок сверяет два разных сигнала.
//
// Хром и `tint` разведены намеренно: на карте рамка обязана быть цветом того,
// что игрок ставит (это ответ на «что именно»), а плашка — заметной (ответ на
// «я в режиме»), и тёмный пол в этой роли не работает.
export function modeChrome() {
  if (mode === "build") {
    if (buildStruct >= 0) {
      const d = meta?.structures?.[buildStruct];
      const name = d ? d.label || d.id : buildStruct;
      // Четверть оборота названа словом прямо в плашке: у объекта поворот —
      // половина решения, и «R — повернуть» игрок обязан прочесть до клика.
      return {
        key: "build",
        label: `СТРОЙКА: ${name} · R — повернуть (${buildRot * 90}°)`,
        color: COLORS.build,
        tint: COLORS.build,
      };
    }
    if (!toolInHand()) {
      return {
        key: "build",
        label: "СТРОЙКА: выберите, что строить",
        color: COLORS.build,
        tint: null,
      };
    }
    if (buildTile === RUBBLE_TOOL) {
      return {
        key: "erase",
        label: "РАСЧИСТКА: клик или рамка · Esc или ПКМ — выход",
        color: COLORS.erase,
        tint: null,
      };
    }
    if (buildTile < 0) {
      return {
        key: "erase",
        label: "СНОС: клик или рамка · Esc или ПКМ — выход",
        color: COLORS.erase,
        tint: null,
      };
    }
    const p = meta?.palette?.[buildTile];
    return {
      key: "build",
      label: `СТРОЙКА: ${p ? p.label || p.id : buildTile}`,
      color: COLORS.build,
      tint: paletteColors[buildTile] ?? COLORS.build,
    };
  }
  return { key: "cursor", label: "", color: COLORS.select, tint: null };
}

// Красит окно под режим: плашка над картой, обводка самого поля и курсор. Режим
// липкий (после мазка не сбрасывается), поэтому «я всё ещё в стройке» обязано
// читаться до клика — периферийным зрением и там, куда игрок смотрит.
export function applyModeChrome() {
  syncWallsDown();
  // Смена инструмента: тайл → объект или выход из режима гасит зелёные клетки
  // сразу, не дожидаясь следующей маски (§12.302).
  drawPlaceable();
  const m = modeChrome();
  stageEl.classList.remove("mode-cursor", "mode-build", "mode-erase");
  stageEl.classList.add(`mode-${m.key}`);
  stageEl.style.setProperty("--mode-color", cssColor(m.color));
  // Разметка модальна: пока она идёт, «управлять» нечем. Признак висит на
  // `body`, а не на тулбаре, потому что правые панели ему не родня, а гасить их
  // надо тем же переключателем. Панели перерисовываются каждым снапшотом
  // целиком, поэтому запрет обязан жить в CSS: любой список «что отключить»
  // пришлось бы восстанавливать каждый кадр.
  document.body.classList.toggle("marking", m.key !== "cursor");
  const banner = document.getElementById("mode-banner");
  if (!banner) return;
  // Свотч тайла — тем же приёмом, что и в кнопках тулбара: подпись говорит, что
  // ставим, а квадратик — каким это будет на карте.
  banner.innerHTML = m.tint
    ? `<span class="sw" style="background:${cssColor(m.tint)}"></span>${m.label}`
    : m.label;
}

function activate(btn) {
  for (const b of document.querySelectorAll("#toolbar .tool:not(.toggle)")) {
    b.classList.remove("active");
  }
  if (btn) btn.classList.add("active");
}

// Своей кнопки у этого состояния нет (§12.212): «ничего не размечаю» — не
// инструмент в ряду прочих, а отсутствие разметки, и рамке вокруг него не на
// чём стоять. Гасим все кнопки разом (`activate(null)`) — погашенный тулбар и
// есть весь ответ. Зовут отсюда: Escape, `openOnly` на выходе из
// «Постройки», `folds` у дверей и нажатие мыши вне карты и палитры (§12.236).
export function selectCursor() {
  setMode("cursor");
  // Инструмент кладётся из рук: и тайл, и объект. Иначе состояние переживает
  // выход из режима, а `modeChrome` и превью читают его как «в руке объект».
  setBuildStruct(-1);
  activate(null);
  applyModeChrome();
  askBuildMask(null);
  redrawHover();
}

// Режим стройки без инструмента: раздел «Постройка» раскрыт, а тайл ещё не
// взят. Клик по клетке в нём выводит из режима, как Escape (§12.457), — ни
// строит, ни выбирает котов.
export function selectBuildIdle() {
  setMode("build");
  setBuildTile(null);
  setBuildStruct(-1);
  activate(null);
  applyModeChrome();
  askBuildMask(null);
  redrawHover();
}

// Плоская кнопка разбора (§12.448): сворачивает «Постройку» (`openOnly` кладёт
// её инструмент) и берёт свой. Повторный клик по взятой — выход из режима
// целиком: раздела под ней нет, и «режим без инструмента» тут ничего не значит.
export function takeFlatTool(tile, btn) {
  // Кольцо «новое» (§12.449) гаснет на первом клике по самой кнопке.
  btn.classList.remove("fresh");
  if (btn.classList.contains("active")) {
    selectCursor();
    return;
  }
  selectBuild(tile, btn);
}

// Положить инструмент из рук: в раскрытой «Постройке» остаётся режим без
// инструмента, вне её — режима нет вовсе (§12.448).
function putDownTool() {
  if (openSection === "Постройка") selectBuildIdle();
  else selectCursor();
}

// Кнопка «Расчистить» видна, пока на карте есть завал (§12.432): без него
// инструменту нечего брать, и кнопка отвечала бы кликом «ничего».
// Ушёл последний — инструмент кладётся из рук.
//
// И только после первого разбора завала (§12.449, `rubble_met` из ядра):
// расчистку узнают с одной клетки — панель или приказ коту, — а инструмент на
// всю базу приходит следом. Признак монотонный, кнопка не пропадает.
export function syncRubbleTool() {
  if (!rubbleBtn || !meta || !mapCells) return;
  const met = rubbleSeen === true;
  const any = mapCells.some((t) => isRubble(meta.palette[t]));
  const hide = !(met && any);
  if (rubbleBtn.hidden !== hide) rubbleBtn.hidden = hide;
  if (!any && mode === "build" && buildTile === RUBBLE_TOOL) putDownTool();
}

export function toolInHand() {
  return mode === "build" && (buildStruct >= 0 || buildTile !== null);
}

// Шаг назад из режима стройки — один на Escape и короткий правый клик
// (§12.492): инструмент в руке кладётся первым шагом, раздел сворачивается
// вторым — вместе с ним уходит и режим.
export function stepOutOfBuild() {
  if (toolInHand() && openSection === "Постройка") {
    selectBuildIdle();
  } else if (toolInHand() && openSection === "Приказы") {
    // «Расчистить» и «Снести» (§12.451): инструмент кладётся, панель
    // «Приказов» остаётся — её свернёт следующий шаг.
    selectCursor();
  } else {
    openOnly(null);
    if (mode !== "cursor") selectCursor();
  }
}

// Повторный щелчок по взятому инструменту кладёт его из рук (§12.307), а вместе
// с ним гаснут рамка кнопки и зелёный прогноз. Раздел остаётся раскрытым и режим
// стройки цел: игрок передумал насчёт инструмента, а не насчёт стройки.
function putDownIfHeld(btn) {
  if (!btn.classList.contains("active")) return false;
  selectBuildIdle();
  return true;
}

// Времени выбор инструмента не касается: паузу ставит только игрок (§12.86).
export function selectBuild(i, btn) {
  if (putDownIfHeld(btn)) return;
  setMode("build");
  setBuildTile(i);
  setBuildStruct(-1);
  activate(btn);
  applyModeChrome();
  // Маску заказываем сразу, не дожидаясь движения мыши: игрок выбрал полку и
  // ведёт курсор на карту уже зная, куда её ставить нельзя.
  askBuildMask(null);
}

// Выбрать объект-штамп. Поворот сбрасывается: «повёрнутая» — свойство жеста,
// а не объекта, и подхваченная от прошлого инструмента четверть читалась бы
// как поломка (§12.162).
export function selectStructure(i, btn) {
  if (putDownIfHeld(btn)) return;
  setMode("build");
  setBuildTile(-1);
  setBuildStruct(i);
  setBuildRot(0);
  activate(btn);
  applyModeChrome();
  askBuildMask(null);
}

export function setRubbleSeen(v) {
  rubbleSeen = v;
}
