// Движение котов между снимками: шаг, брод, стук, разговор.

import { syncLightStats } from "../toolbar/settings.js";
import { speed } from "../state.js";
import { units } from "./cats.js";
import { workNodes } from "./work.js";
import { stepPortal } from "./portal.js";
import { addSpark, spawnHit, stepSparks } from "./sparks.js";
import { TILE } from "./const.js";
import { play } from "../sound.js";
import { app } from "./stage.js";

const perfEl = document.getElementById("perf");

// Сколько реального времени стоит сим-тик на ×1 — приходит из воркера в `ready`
// (§12.140). Ноль значит «мир ещё не приехал»: до него двигать нечего.
export let tickMs = 0;

// Когда в последний раз сменился `snap.tick`, и какой он был. По этой отметке
// считается доля тика внутри шага: ядро знает прогресс с точностью до тика, а
// кадров между тиками десяток.
export let lastTick = -1;

export let tickFrac = 0;

// Счётчик кадров и тиков (шапка). FPS считается по кадрам самого тикера Pixi,
// TPS — по смене `snap.tick`: второго источника «сколько сейчас идёт время» в
// проекте нет (§12.140), а на паузе тиков просто не приходит, и TPS честно
// падает в ноль. Обе величины усредняются за секунду настенных часов — по
// кадру они прыгали бы вдвое чаще, чем их успевают прочитать.
let perfFrames = 0;

export let perfTicks = 0;

let perfAt = performance.now();

function notePerf(now) {
  const span = now - perfAt;
  if (span < 1000) return;
  const fps = Math.round((perfFrames * 1000) / span);
  const tps = Math.round((perfTicks * 1000) / span);
  perfEl.textContent = `${fps} FPS · ${tps} TPS`;
  syncLightStats();
  perfFrames = 0;
  perfTicks = 0;
  perfAt = now;
}

/// Двигает котов между клетками — единственное место, которое пишет позицию
/// узла (§12.140).
///
/// Крутится в тикере Pixi, а не в `renderSnapshot`, и это не вкусовщина:
/// снапшот приходит по `setTimeout(16)` из воркера, кадр — по rAF, каденции у
/// них разные и дрейфуют друг относительно друга. Тикер даёт честный
/// `deltaMS` и отрабатывает **до** рендера — сам рендер Pixi висит в том же
/// тикере с `UPDATE_PRIORITY.LOW`, а мы идём с обычным.
///
/// Прогресс шага главный из ядра, доля тика — своя: ядро считает шаг тиками
/// (на ×1 тик это 167 мс), а кадров между тиками десяток, и промежуточные
/// кадры больше считать не по чему. Обнуляется доля на смене `snap.tick`,
/// значит дрейфа не набегает: каждый тик пересинхронизирует картинку.
///
/// Линейно намеренно: easing на клетку читается как остановка в каждой, а шаги
/// идут цепочкой.
export function stepUnits(ticker) {
  perfFrames += 1;
  notePerf(performance.now());
  if (!tickMs) return; // мир ещё не приехал
  // Скорость **умножает**, поэтому пауза (0) просто останавливает долю тика:
  // кот замирает между клетками ровно там, где он в симуляции, и делить на
  // ноль не на что. На ×10 тик короче кадра — доля упирается в единицу за
  // кадр, и картинка сама вырождается в прежний телепорт.
  tickFrac = Math.min(1, tickFrac + (ticker.deltaMS * speed) / tickMs);
  for (const c of units.values()) {
    if (!c.visible) continue;
    if (c.stepSpan <= 0) {
      c.x = c.fromX;
      c.y = c.fromY;
      wadeUnit(c, 0); // вставший кот выпрямляется
      hammerUnit(c, ticker.deltaMS);
      teachUnit(c, ticker.deltaMS);
      continue;
    }
    hammerUnit(c, 0); // пошёл — перестал стучать
    teachUnit(c, 0); // и перестал объяснять
    const k = Math.min(1, (c.stepSpan - c.stepLeft + tickFrac) / c.stepSpan);
    c.x = c.fromX + (c.toX - c.fromX) * k;
    c.y = c.fromY + (c.toY - c.fromY) * k;
    wadeUnit(c, ticker.deltaMS);
  }
  for (const c of units.values()) c.zIndex = c.y;
  // Глиф работы крутится здесь же, а не в своём тикере: `speed` — то самое, чем
  // умножается доля тика, поэтому на паузе мир и картинка встают вместе. Второй
  // копии «сколько сейчас идёт время» в проекте быть не должно (§12.140).
  stepPortal(ticker.deltaMS);
  stepSparks(ticker.deltaMS);
  for (const n of workNodes.values()) {
    if (n.glyph && n.live) {
      const dir = n.salvage ? -1 : 1;
      n.glyph.rotation += (dir * ticker.deltaMS * speed) / 1400;
    }
  }
}

// Кот, чей шаг удлинён завалом, **бредёт** (§12.248): силуэт переваливается с
// боку на бок и приседает — тем сильнее, чем больше в шаге от завала. Без этого
// тормоз склада читался как «коты стали работать медленнее», а не как «здесь
// вязко»: скорость глаз списывает на случайность, походку — нет. Сколько в
// шаге завала, говорит ядро (`step_drag`) — вычитать чистый темп из `step_span`
// в JS значило бы завести здесь второй экземпляр правила (инвариант 14).
//
// Фаза идёт по `speed`, как доля тика: на паузе кот замирает в наклоне, а не
// качается на месте. Но **выше ×5 частота не растёт**: на ×10 шаг через завал
// длится четыре кадра, и качание, ускоренное вдесятеро, за них превращается в
// дрожь; ниже ×5 темп честный, пауза по-прежнему замораживает. Вдобавок под
// лапами лежит пятно (`wadeMark`) — статичная метка, читается с первого кадра.
// Пишем трансформ только бредущим и один раз при выходе из завала — грязный
// трансформ на каждого кота каждым кадром незачем (§12.84). `scale.x` не
// трогаем: это зеркало разворота (`c.face`).
const WADE_SPEED_CAP = 5;

function wadeUnit(c, deltaMS) {
  if (c.stepDrag > 0) {
    c.wadePhase += (deltaMS * Math.min(speed, WADE_SPEED_CAP)) / 220;
    const depth = Math.min(1, c.stepDrag / 3);
    c.body.rotation = Math.sin(c.wadePhase) * 0.3 * depth;
    c.body.scale.y = 1 - 0.16 * depth;
    if (!c.wading) c.wadeMark.visible = true;
    c.wading = true;
  } else if (c.wading) {
    c.body.rotation = 0;
    c.body.scale.y = 1;
    c.wadeMark.visible = false;
    c.wading = false;
  }
}

// Учитель у парты **объясняет** (§12.258): тело неторопливо покачивается из
// стороны в сторону, не подпрыгивая — прыжок читался суетой, а не рассказом. Темп тот же,
// что у стука и брода: по `speed` и не выше ×5, иначе на ×10 рассказ
// превращается в дрожь. Трансформ пишется только учащим и один раз на выходе.
// Радист у рации (§12.277) идёт тем же узлом, но тише — см. ниже.
const TEACH_SPEED_CAP = 5;

function teachUnit(c, deltaMS) {
  if (!(deltaMS > 0 && (c.teaching || c.onAir) && !c.wading && !c.down)) {
    if (c.swaying) {
      c.swaying = false;
      c.body.rotation = 0;
      // Заснувший прямо у парты лежит ниже — ту же поправку ставит `hammerUnit`.
      c.body.y = c.down ? TILE * 0.1 : 0;
    }
    return;
  }
  c.swaying = true;
  // Радист слушает эфир: качание вдвое медленнее и в два с половиной раза
  // мельче учительского — сидит, а не рассказывает.
  const [period, amp] = c.teaching ? [700, 0.1] : [1400, 0.04];
  c.teachPhase =
    (c.teachPhase ?? 0) +
    (deltaMS * Math.min(speed, TEACH_SPEED_CAP) * (c.teachRate ?? 1)) / period;
  c.body.rotation = Math.sin(c.teachPhase) * amp;
}

// Кот, дошедший до площадки, **стучит** по ней: тело кивает в сторону клетки
// работы, и на пике удара с неё сыплются искры (стройка) или крошки (снос).
// Клетку называет ядро (`work_x/work_y`), темп — тот же, что у бредущего:
// по `speed` и не выше ×5, иначе на ×10 кивок превращается в дрожь. Стройка —
// мягкая синусоида, снос — резкий удар и медленный замах. Трансформ пишется
// только стучащим и один раз на выходе; бредущий не стучит (он в пути).
export const HAMMER_SPEED_CAP = 5;

function hammerUnit(c, deltaMS) {
  const working = deltaMS > 0 && c.workX >= 0 && !c.wading && !c.down;
  if (!working) {
    if (c.hammering) {
      c.hammering = false;
      c.body.x = 0;
      c.body.y = c.down ? TILE * 0.1 : 0;
      if (!c.wading) c.body.scale.y = 1;
      c.arm.rotation = 0;
      c.hammer.visible = c.crowbar.visible = c.lens.visible = false;
    }
    return;
  }
  if (c.workExamine) return examineUnit(c, deltaMS);
  c.lens.visible = false;
  // `visible` — не грязный трансформ, писать его каждым кадром дёшево, а кот
  // может перейти со стройки на снос, не переставая стучать.
  c.hammer.visible = !c.workDemolish;
  c.crowbar.visible = c.workDemolish;
  c.hammering = true;
  const period = c.workDemolish ? 200 : 300;
  const before = c.hamPhase ?? 0;
  c.hamPhase = before + (deltaMS * Math.min(speed, HAMMER_SPEED_CAP)) / period;
  const t = c.hamPhase % 1;
  // `k` — вынос к клетке, 1 на ударе. Удар стоит на обороте фазы: там же
  // рождаются частицы.
  const k = c.workDemolish
    ? t < 0.8
      ? t / 0.8
      : 1 - (t - 0.8) / 0.2
    : (1 - Math.cos(2 * Math.PI * t)) / 2;
  const cx = (c.workX + 0.5) * TILE;
  const cy = (c.workY + 0.5) * TILE;
  const dx = Math.sign(cx - c.x);
  const dy = Math.sign(cy - c.y);
  // Машет передней рукой: отрицательный поворот выносит кисть вперёд (`+x`),
  // зеркало тела делает «вперёд» стороной клетки. Стройка — короткие удары
  // сверху, снос — замах из-за головы. Тело лишь чуть подаётся за рукой.
  const [raised, struck] = c.workDemolish ? [-2.9, -1.3] : [-2.0, -0.9];
  c.arm.rotation = raised + (struck - raised) * k;
  c.body.x = dx * 1.2 * k;
  c.body.y = dy * 1.2 * k;
  c.body.scale.y = 1 - (c.workDemolish ? 0.08 : 0.03) * k;
  if (Math.floor(c.hamPhase) !== Math.floor(before)) {
    // Частицы — у края клетки, обращённого к коту: туда и бьёт.
    spawnHit(cx - dx * TILE * 0.3, cy - dy * TILE * 0.3, c.workDemolish);
    // Слышно только тех, кого видно; панорама — по месту на экране.
    const at = c.getGlobalPosition();
    if (
      at.x >= 0 &&
      at.y >= 0 &&
      at.x <= app.screen.width &&
      at.y <= app.screen.height
    ) {
      play(c.workDemolish ? "crowbar" : "hammer", {
        pan: (at.x / app.screen.width) * 2 - 1,
      });
    }
  }
}

// Обследование (§12.379): кот держит лупу перед собой и медленно водит ею над
// клеткой, подаваясь к ней телом; время от времени в стекле вспыхивает блик,
// а с руины поднимается искорка «заметил». Ни удара, ни звука — это не работа
// руками, а взгляд. Темп и потолок скорости — те же, что у стука.
function examineUnit(c, deltaMS) {
  c.hammer.visible = c.crowbar.visible = false;
  c.lens.visible = true;
  c.hammering = true;
  const before = c.hamPhase ?? 0;
  c.hamPhase = before + (deltaMS * Math.min(speed, HAMMER_SPEED_CAP)) / 1400;
  const t = c.hamPhase % 1;
  const sweep = Math.sin(2 * Math.PI * t);
  const lean = 0.6 + 0.4 * Math.sin(4 * Math.PI * t + 1);
  const cx = (c.workX + 0.5) * TILE;
  const cy = (c.workY + 0.5) * TILE;
  const dx = Math.sign(cx - c.x);
  const dy = Math.sign(cy - c.y);
  // Рука вытянута вперёд и плавно ходит вверх-вниз: лупа скользит по клетке.
  c.arm.rotation = -1.55 + 0.35 * sweep;
  c.body.x = dx * 1.6 * lean;
  c.body.y = dy * 1.6 * lean + Math.abs(sweep) * 0.4;
  c.body.scale.y = 1 - 0.04 * lean;
  // Дважды за проход — на краях, где взгляд задерживается.
  const half = Math.floor(c.hamPhase * 2);
  if (half !== Math.floor(before * 2)) {
    addSpark({
      kind: "glint",
      x: cx + (Math.random() - 0.5) * TILE * 0.6,
      y: cy + (Math.random() - 0.5) * TILE * 0.6,
      vx: 0,
      vy: -0.008,
      g: 0,
      life: 700,
      max: 700,
      size: 2 + Math.random() * 1.2,
      color: 0xbfe6ff,
    });
  }
}

export function setTickMs(v) {
  tickMs = v;
}

export function setLastTick(v) {
  lastTick = v;
}

export function setTickFrac(v) {
  tickFrac = v;
}

export function setPerfTicks(v) {
  perfTicks = v;
}
