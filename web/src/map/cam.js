// Камера карты базы: вписать, зум, сдвиг.

import { mapCells, meta, mode } from "../state.js";
import { TILE } from "./const.js";
import { app, stageEl, world } from "./stage.js";
import { hoverAt } from "./pick.js";
import { stepOutOfBuild } from "../toolbar/mode.js";
import { updateHover } from "../input/hover.js";
import {
  WHEEL_GAP,
  setWheelGesture,
  wheelGesture,
  wheelKind,
} from "../wheel.js";
import { topWindow } from "../windows/manager.js";
import { siteView } from "../hq/state.js";

// Во сколько раз карта растянута под размер окна (`layout`). Читают двое:
// само центрирование и текст внутри `world` — тот растеризуется в момент
// создания и без поправки на масштаб мылится.
export let worldScale = 1;

const FRAME = 2; // клеток скалы вокруг застройки в стартовом кадре

// Застройка с полем вокруг, в клетках: её вписывает стартовый вид. Пустая
// карта — вся целиком.
function builtBox() {
  const W = meta.width;
  const H = meta.height;
  let [x0, y0, x1, y1] = [W, H, -1, -1];
  for (let i = 0; i < (mapCells?.length ?? 0); i++) {
    if (mapCells[i] < 0) continue;
    const x = i % W;
    const y = (i - x) / W;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (x1 < 0) return { x: 0, y: 0, w: W, h: H };
  x0 = Math.max(0, x0 - FRAME);
  y0 = Math.max(0, y0 - FRAME);
  x1 = Math.min(W - 1, x1 + FRAME);
  y1 = Math.min(H - 1, y1 + FRAME);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Карта вписывается в отведённое ей место **масштабом контейнера**, а не
// пересчётом `TILE`. Довод не в лени: `TILE` ходит по полусотне мест — по
// позициям тайлов, по радиусам котов, по отступам меток, — и половина из них
// нарисована один раз при создании узла (`createUnit`, `orderMarker`). Сделай
// `TILE` переменной — и всё это пришлось бы пересобирать на каждом ресайзе.
// `world.scale` растит их разом и бесплатно.
//
// Ввод от этого не страдает: `tileAt` считает клетку через `world.toLocal()`,
// который масштаб уже учитывает. Второго места, знающего про масштаб, нет.
//
// Вписывается при старте не вся карта, а **застройка** (`builtBox`, §12.603):
// карта вдвое шире и выше базы, и целиком она показала бы пустую скалу.
export function layout(keep = false) {
  if (!meta) return;
  // В виде 3/4 стена над верхним рядом пола встаёт **над** картой: лицо и верх
  // северной стены занимают клетку выше (`oblique.js`, высота плюс толщина —
  // ровно клетка). Пол в нулевом ряду — и стена уходила за край сцены, а
  // комната читалась открытой сверху. Клетку над картой держим всегда — и не
  // по застройке (карта прыгала бы на первом чертеже в верхнем ряду), и не по
  // виду: на V клетки обязаны остаться там же, где были.
  const rise = TILE;
  const w = meta.width * TILE;
  const h = meta.height * TILE + rise;
  // Свободная полоса, а не вся сцена: `#stage` растянут во всё окно, а тулбар и
  // правая колонка стоят `position: fixed` **поверх** него (на этом держится
  // подсветка режима по периметру карты). Впиши карту в `app.screen` — и её
  // края уедут под панели.
  //
  // Ширины меряем у самих узлов, а не переписываем сюда числами из CSS: колонки
  // там правятся, а разъехавшийся дубль дал бы карту, наполовину скрытую под
  // панелью, — то есть ровно то, что чинится этим кодом.
  //
  // По вертикали полосу не режем намеренно: тулбар растёт и сжимается, когда
  // игрок раскрывает разделы, и карта прыгала бы под курсором на каждом клике.
  const stageBox = stageEl.getBoundingClientRect();
  const barBox = document.getElementById("toolbar")?.getBoundingClientRect();
  const sideBox = document.getElementById("side")?.getBoundingClientRect();
  const padLeft = barBox ? Math.max(8, barBox.right - stageBox.left + 12) : 8;
  const padRight = sideBox
    ? Math.max(8, stageBox.right - sideBox.left + 12)
    : 8;
  const availW = Math.max(TILE, app.screen.width - padLeft - padRight);
  // Рейку дверей (§12.311) вычитать незачем: тулбар стоит правее неё, и слева
  // сцену режет уже его край.
  const padTop = 8;
  const availH = Math.max(TILE, app.screen.height - padTop - 8);
  // Не мельчим ниже единицы: `TILE` подобран под самый маленький экран. Не
  // влезшую карту игрок двигает и мельчит сам — камерой (§12.321).
  const fit = Math.min(availW / w, availH / h);
  band = {
    left: padLeft,
    top: padTop,
    w: availW,
    h: availH,
    mapW: w,
    mapH: h,
    rise,
  };
  zoomMin = Math.max(ZOOM_FLOOR, Math.min(1, fit));
  if (!cam) {
    const box = builtBox();
    const bw = box.w * TILE;
    const bh = box.h * TILE + rise;
    const s = Math.min(ZOOM_CEIL, Math.max(1, Math.min(availW / bw, availH / bh)));
    worldScale = s;
    // Застройка — посередине полосы между панелями; не влезла по высоте — видно
    // её верх, где шлюз. За край карты вид не выпустит `clampCam`.
    cam = {
      s,
      x: padLeft + (availW - bw * s) / 2 - box.x * TILE * s,
      y: padTop + Math.max(0, availH - bh * s) / 2 + (rise - box.y * TILE) * s,
      fit: true,
    };
  } else if (cam.fit && !keep) {
    // Игрок камеру не трогал — вид следует за окном, как до §12.321.
    cam = null;
    return layout();
  }
  applyCam();
}

// Карта вписывается в свободную полосу между панелями, но не мельчит ниже
// единицы, — и на узком окне её край уходил под палитру, где на клетку не
// нажать. Камера отдаёт масштаб и сдвиг игроку: колесо (и щипок трекпада) —
// зум вокруг курсора, правая или средняя кнопка и WASD/стрелки — сдвиг, Home —
// снова вписать. Ядро и ввод о ней не знают: `tileAt` считает клетку через
// `world.toLocal()`, который трансформ уже учитывает.
//
// Сдвиг зажат так, что карта не уходит из полосы: шире полосы — края не
// отходят внутрь, уже — не выходят наружу. Любая клетка поэтому достижима, а
// потерять карту за панелью нельзя.
const ZOOM_FLOOR = 0.4;

const ZOOM_CEIL = 3;

const PAN_SPEED = 900; // пикселей экрана в секунду на клавишах

export let cam = null; // { s, x, y, fit } — null: ещё не вписана

let band = null; // свободная полоса и размер карты, считает `layout`

let zoomMin = ZOOM_FLOOR;

function clampCam() {
  if (!band || !cam) return;
  cam.s = Math.min(ZOOM_CEIL, Math.max(zoomMin, cam.s));
  const span = (drawn, pad, avail, v) =>
    drawn <= avail
      ? Math.min(pad + avail - drawn, Math.max(pad, v))
      : Math.min(pad, Math.max(pad + avail - drawn, v));
  const r = band.rise * cam.s;
  cam.x = span(band.mapW * cam.s, band.left, band.w, cam.x);
  cam.y = span(band.mapH * cam.s, band.top, band.h, cam.y - r) + r;
}

function applyCam() {
  clampCam();
  // `worldScale` — разрешение текста в мире (цифры сделок): он печётся в
  // текстуру, и пересоздавать его на каждом событии жеста — рывки. Догоняет
  // масштаб, когда жест утих (`settleText`).
  settleText();
  world.scale.set(cam.s);
  world.x = Math.round(cam.x);
  world.y = Math.round(cam.y);
  if (hoverAt) updateHover(hoverAt);
}

let textTimer = 0;

function settleText() {
  clearTimeout(textTimer);
  textTimer = setTimeout(() => {
    if (cam) worldScale = cam.s;
  }, 250);
}

// Зум вокруг точки экрана: клетка под курсором остаётся под курсором.
function zoomAt(sx, sy, k) {
  if (!cam) return;
  const s = Math.min(ZOOM_CEIL, Math.max(zoomMin, cam.s * k));
  if (s === cam.s) return;
  cam.x = sx - ((sx - cam.x) * s) / cam.s;
  cam.y = sy - ((sy - cam.y) * s) / cam.s;
  cam.s = s;
  cam.fit = false;
  applyCam();
}

// Колесо мыши зумит **плавно**: щелчок колеса копит целевой масштаб, а кадр
// доводит к нему (`easeZoom` в тикере). Сразу на событии — и зум идёт
// ступеньками, а частая прокрутка дёргает карту. Щипок трекпада идёт мимо:
// он и так непрерывный, и любая задержка под пальцами читается вязкостью.
let zoomGoal = null; // { s, sx, sy }

function zoomToward(sx, sy, k) {
  if (!cam) return;
  const from = zoomGoal?.s ?? cam.s;
  const s = Math.min(ZOOM_CEIL, Math.max(zoomMin, from * k));
  zoomGoal = { s, sx, sy };
}

function easeZoom(dtMs) {
  if (!zoomGoal || !cam) return;
  const a = 1 - Math.exp(-dtMs / 70);
  const s = cam.s + (zoomGoal.s - cam.s) * a;
  const done = Math.abs(zoomGoal.s - s) < 0.002;
  zoomAt(zoomGoal.sx, zoomGoal.sy, (done ? zoomGoal.s : s) / cam.s);
  if (done) zoomGoal = null;
}

function panBy(dx, dy) {
  if (!cam || (!dx && !dy)) return;
  zoomGoal = null; // тянут — значит, доводить зум уже некуда
  cam.x += dx;
  cam.y += dy;
  cam.fit = false;
  applyCam();
}

function resetCam() {
  cam = null;
  zoomGoal = null;
  layout();
}

// Сафари шлёт щипок своими событиями жеста (`scale` от начала жеста), а не
// колесом с `ctrlKey`; без запрета он масштабирует всю страницу целиком. Если
// тот же щипок пришёл и колесом, жест молчит: иначе зум удвоился бы.
let gestureScale = 1;

// Тянут правой или средней кнопкой: { id, x, y, button, sx, sy, moved }.
// Короткий правый клик без протяжки — шаг назад из режима стройки, как Escape
// (§12.492): жанровый жест «положить инструмент». Протяжка дальше порога —
// сдвиг камеры, и клика уже нет.
let camDrag = null;

const CAM_CLICK_SLOP = 6;

const endCamDrag = (e) => {
  if (!camDrag || e.pointerId !== camDrag.id) return;
  const click =
    e.type === "pointerup" && camDrag.button === 2 && !camDrag.moved;
  camDrag = null;
  if (click && mode !== "cursor") stepOutOfBuild();
};

// Клавиши сдвига держат, а не жмут: направление собирается из зажатых, а едет
// карта тикером — с повтором клавиатуры она дёргалась бы рывками.
const PAN_KEYS = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [1, 0],
  ArrowLeft: [1, 0],
  KeyD: [-1, 0],
  ArrowRight: [-1, 0],
};

const panHeld = new Set();

export function setCam(v) {
  cam = v;
}

/// Слушатели и тикеры. Зовёт `main.js` — на своём месте в порядке подписки.
export function initCam() {
  app.renderer.on("resize", layout);
  app.canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = app.canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const now = performance.now();
      // Щипок перебивает жест всегда: пальцы могли разъехаться посреди сдвига.
      if (e.ctrlKey || !wheelGesture || now - wheelGesture.at > WHEEL_GAP)
        setWheelGesture({ kind: wheelKind(e), at: now });
      wheelGesture.at = now;
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      if (wheelGesture.kind === "pad") {
        // Shift с вертикальной прокруткой — горизонталь, как у страницы.
        if (e.shiftKey && !dx) panBy(-dy, 0);
        else panBy(-dx, -dy);
        return;
      }
      if (wheelGesture.kind === "pinch") {
        zoomGoal = null;
        // Один шаг щипка не больше ×1.5: Firefox изредка шлёт выброс.
        const d = Math.max(-40, Math.min(40, dy));
        zoomAt(sx, sy, Math.exp(-d * 0.01));
        return;
      }
      // Мышь: щелчок — ×1.16 вне зависимости от того, сколько пикселей на
      // щелчок насчитал браузер (100 в Chrome, три строки в Firefox).
      if (!dy) return;
      const notches = Math.max(1, Math.min(4, Math.abs(dy) / 100));
      zoomToward(sx, sy, Math.pow(1.16, -Math.sign(dy) * notches));
    },
    { passive: false },
  );
  app.canvas.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    gestureScale = 1;
  });
  app.canvas.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    const k = e.scale / gestureScale;
    gestureScale = e.scale;
    if (
      wheelGesture?.kind === "pinch" &&
      performance.now() - wheelGesture.at < 300
    )
      return;
    const r = app.canvas.getBoundingClientRect();
    zoomGoal = null;
    zoomAt(e.clientX - r.left, e.clientY - r.top, k);
  });
  app.canvas.addEventListener("gestureend", (e) => e.preventDefault());
  app.ticker.add((t) => easeZoom(t.deltaMS));
  app.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  app.canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 1 && e.button !== 2) return;
    e.preventDefault();
    camDrag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
    };
    app.canvas.setPointerCapture(e.pointerId);
  });
  app.canvas.addEventListener("pointermove", (e) => {
    if (!camDrag || e.pointerId !== camDrag.id) return;
    panBy(e.clientX - camDrag.x, e.clientY - camDrag.y);
    camDrag.x = e.clientX;
    camDrag.y = e.clientY;
    if (
      Math.hypot(e.clientX - camDrag.sx, e.clientY - camDrag.sy) > CAM_CLICK_SLOP
    )
      camDrag.moved = true;
  });
  app.canvas.addEventListener("pointerup", endCamDrag);
  app.canvas.addEventListener("pointercancel", endCamDrag);
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // В штабе те же клавиши ведут его карту (§12.556).
    const over = topWindow()?.[0];
    if (over === "raid") {
      siteView?.key(e);
      return;
    }
    // Окно накрывает карту, и стрелки в нём — его прокрутка, а не камера.
    if (over) return;
    if (PAN_KEYS[e.code]) {
      panHeld.add(e.code);
      e.preventDefault();
    } else if (e.code === "Home" && !e.repeat) {
      resetCam();
    }
  });
  window.addEventListener("keyup", (e) => panHeld.delete(e.code));
  window.addEventListener("blur", () => panHeld.clear());
  app.ticker.add((t) => {
    if (!panHeld.size) return;
    let dx = 0;
    let dy = 0;
    for (const code of panHeld) {
      dx += PAN_KEYS[code][0];
      dy += PAN_KEYS[code][1];
    }
    const step = (PAN_SPEED * t.deltaMS) / 1000;
    panBy(Math.sign(dx) * step, Math.sign(dy) * step);
  });
  // Тулбар растёт с раскрытой «Постройкой», колонка справа — с панелями: полоса
  // меняется без ресайза окна. Карту при этом **не вписываем заново** (она
  // прыгала бы под курсором на каждом раскрытии раздела), а лишь зажимаем в
  // новую полосу — так край не уходит под выросшую палитру.
  {
    const watch = new ResizeObserver(() => layout(true));
    for (const id of ["toolbar", "side"]) {
      const el = document.getElementById(id);
      if (el) watch.observe(el);
    }
  }
}
