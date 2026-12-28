// Узлы котов: создать и обновить по снимку.

import { Container, Graphics } from "pixi.js";
import { atStudy, nodeAt, tileDefAt } from "../labels.js";
import { lessonFrac } from "../panels/desk.js";
import { COLORS, TILE } from "./const.js";
import { itemGlyphContext } from "./glyphs.js";
import { MARK_LIFT, drawCat, drawLens, drawTool, wornLook } from "./figure.js";
import { portalVeil } from "./portal.js";
import { unitLayer } from "./stage.js";
import { meta } from "../state.js";

export const units = new Map(); // id -> Container

export const unitTiles = new Map(); // id -> { x, y } (в тайлах)

/// Котов снимка — на узлы карты: шаг, поза, метки. Возвращает, кого видели:
/// остальных `renderSnapshot` убирает.
export function syncUnits(snap) {
  const seen = new Set();
  // Кто сидит у парты (ученик или дошедший учитель): штамп «ученик · стол ·
  // учитель» (§12.258) ставит их в один ряд через стол, и смотрят они друг на
  // друга, а не туда, откуда пришли. Только картинка: пару ядро не называет.
  const seated = (e) => !e.moving && (atStudy(e) || e.job === "teach");
  const deskSeats = new Map();
  for (const e of snap.entities) {
    if (seated(e)) deskSeats.set(`${e.x},${e.y}`, e.id);
  }
  const deskPartner = (e) => {
    if (!seated(e)) return 0;
    for (const d of [2, -2, 1, -1]) {
      const id = deskSeats.get(`${e.x + d},${e.y}`);
      if (id !== undefined && id !== e.id) return d;
    }
    return 0;
  };
  // Кто сидит на брифинге (§12.280): состав вылазки, которая говорит
  // `briefing`. Признак у вылазки, а не у кота — брифинг про отряд целиком.
  const briefing = new Set(
    (snap.missions ?? []).filter((m) => m.briefing).flatMap((m) => m.squad),
  );
  const briefNodes = new Set(
    (snap.missions ?? []).filter((m) => m.briefing).map((m) => `${m.x},${m.y}`),
  );
  for (const e of snap.entities) {
    seen.add(e.id);
    const c = units.get(e.id) ?? createUnit(e);
    // Ушедшего на вылазку на карте нет: его позиция — это шлюз, с которого он
    // ушёл, и она ничего не говорит о том, где кот на самом деле (§12.22).
    // Из `unitTiles` он тоже выпадает — иначе клик по шлюзу выбирал бы призрака.
    c.visible = !e.away;
    if (e.away) {
      unitTiles.delete(e.id);
      continue;
    }
    // Позицию узла здесь **не пишем**: снапшот шаг только запоминает, а едет
    // им `stepUnits` в тикере Pixi (§12.140). Ядро отдаёт шаг честно — из
    // какой клетки, в какую и сколько тиков осталось, — а вид добавляет к
    // прогрессу долю текущего тика: тик длится 167 мс на ×1, кадр 16 мс.
    const from = { x: e.x * TILE + TILE / 2, y: e.y * TILE + TILE / 2 };
    const to = { x: e.to_x * TILE + TILE / 2, y: e.to_y * TILE + TILE / 2 };
    // Шага не было — садимся на клетку. Сюда же попадают появление кота
    // (найм), возвращение с вылазки и загрузка чужого мира: клетка меняется
    // прыжком, которого ядро шагом сделать не может (только 4-сосед).
    const was = unitTiles.get(e.id);
    const jump = !was || Math.abs(e.x - was.x) + Math.abs(e.y - was.y) > 1;
    c.fromX = from.x;
    c.fromY = from.y;
    c.toX = to.x;
    c.toY = to.y;
    c.stepLeft = e.step_span > 0 ? e.step_left : 0;
    c.stepSpan = e.step_span;
    c.stepDrag = e.step_drag;
    // Клетка, над которой кот стучит (из ядра: он стоит на соседней, §12.250).
    c.workX = e.work_x ?? -1;
    c.workY = e.work_y ?? -1;
    c.workDemolish = e.job === "demolish";
    // Обследование руины (§12.379) — тот же чертёж, что стройка, но кот не
    // стучит, а **разглядывает**: молоток читался ремонтом раньше ремонта.
    // Ядро зовёт обе работы `build`, поэтому вид узнаёт её по самой клетке:
    // на ней руина с `examine`, и чертёж на ней — то, во что она обследуется.
    c.workExamine = c.workX >= 0 && examinesAt(snap, c.workX, c.workY);
    // Учит только дошедший (§12.258): идущий к парте ещё не объясняет.
    // Брифинг за столом брифинга (§12.280) качается тем же `teachUnit`: со
    // стороны это тот же разговор, только слушают все разом.
    // Радист отряда слушает тот же брифинг (§12.286) — за своим столом.
    c.teaching =
      (e.job === "teach" ||
        briefing.has(e.id) ||
        (e.job === "brief" && briefNodes.has(`${e.post_x},${e.post_y}`))) &&
      !e.moving;
    // Радист в эфире покачивается тоже, но едва заметно (`teachUnit`).
    c.onAir = e.job === "relay" && !e.moving;
    if (jump || e.step_span <= 0) {
      c.x = from.x;
      c.y = from.y;
    }
    c.stuckRing.visible = !!e.stuck;
    // Разворот: куда шагнул, туда и смотрит, — и **остаётся** смотреть, встав.
    // Считается по клеткам ядра (`was` выше), а не по нарисованной дельте:
    // момент смены клетки и есть тот момент, когда кот повернулся, а дельта
    // пикселей давала бы субпиксельный шум и мигание на месте. Зеркалим силуэт,
    // а не весь узел: метки состояний — соседние дети контейнера, и они бы
    // уехали вместе с ним.
    // Работающий смотрит на свою площадку, а не туда, откуда пришёл.
    // Севший за стол брифинга (§12.280) — на стол: центр берём по местам отряда
    // из ядра (`seats`), а не по клетке стола, чтобы повёрнутый штамп и стол
    // любой формы не требовали второго правила. Сидящие сверху и снизу
    // остаются как были: силуэт умеет смотреть только влево и вправо.
    const partner = deskPartner(e);
    // Сидящий ниже середины стола смотрит от зрителя — рисуется со спины.
    const table = (() => {
      if (e.job !== "squad" || e.moving) return null;
      const seats = nodeAt(e.x, e.y)?.seats ?? [];
      if (!seats.length) return null;
      const xs = seats.map(([sx]) => sx);
      const ys = seats.map(([, sy]) => sy);
      return {
        dx: Math.min(...xs) + Math.max(...xs) - 2 * e.x,
        dy: Math.min(...ys) + Math.max(...ys) - 2 * e.y,
      };
    })();
    const tableTurn = table?.dx ?? 0;
    // Со спины кот виден ещё в двух случаях: **идёт вверх** по экрану — то
    // есть от зрителя, и мордой к нам он читался пятящимся, — и **работает
    // над клеткой выше себя**: лицом к площадке, как боковой разворот выше.
    // Остановился без дела — снова лицом: иначе кот, дошедший вверх до
    // лежанки, так и стоял бы к зрителю спиной.
    const goingUp = e.step_span > 0 && e.to_y < e.y;
    const workingUp = !e.moving && c.workX >= 0 && c.workY < e.y;
    const facingAway = (!!table && table.dy < 0) || goingUp || workingUp;
    const turn = partner
      ? partner
      : tableTurn
        ? tableTurn
        : c.workX >= 0 && c.workX !== e.x
          ? c.workX - e.x
          : was && was.x !== e.x
            ? e.x - was.x
            : 0;
    if (turn) {
      const face = turn > 0 ? 1 : -1;
      // Только на смене: `scale` и `x` — это грязный трансформ у Pixi, и писать
      // их каждым кадром на каждого кота незачем.
      if (face !== c.face) {
        c.face = face;
        c.body.scale.x = face;
        c.load.x = face * TILE * 0.3;
      }
    }
    // Силуэт пересобираем только на смене экипировки: `Graphics` строится
    // командами рисования, и безусловный `clear()` каждые 16 мс — это разбор
    // фигуры шестьдесят раз в секунду на каждого кота.
    // Спящий — без одежды и с закрытыми глазами (только картинка: снаряжение
    // на нём, ядро его не снимало). Ключ перерисовки — пара «что видно».
    // Рисуем то, что на коте надето (§12.268): одежда (`force` у предмета) —
    // комбинезоном, прибор без силы (анализатор, пробоотборник) — на поясе.
    const napping = e.job === "rest" && !e.moving;
    const worn = napping ? null : wornLook(e.gear);
    // Дремлет (§12.52: задачи нет, а место для сна под лапами) — глаза
    // полуприкрыты: не спит, но и не работает. Ключ `nap` даёт ядро (`Busy`).
    const drowsy = e.job === "nap" && !e.moving;
    const look = `${!!worn?.suit}|${worn?.belt.join(",") ?? ""}|${napping}|${drowsy}|${facingAway}`;
    if (look !== c.look) {
      c.look = look;
      c.body.clear();
      drawCat(c.body, c.fur, worn, c.arm, napping, drowsy, facingAway);
    }
    c.load.visible = e.carrying > 0;
    // Глиф груза — **новый узел** на смене типа, а не подмена контекста у
    // старого: `Graphics` принимает общий контекст только конструктором
    // (`new Graphics(ctx)`), а присваивание `.context` живому узлу молча
    // ничего не рисует — кот носил пустой тёмный кружок. Смена типа редка
    // (ходка целиком идёт одним предметом, инвариант 12), так что пересоздание
    // здесь ничего не стоит.
    if (e.carrying > 0 && e.carrying_item !== c.loadItem) {
      c.loadItem = e.carrying_item;
      c.loadGlyph?.destroy();
      c.loadGlyph = null;
      const ctx = itemGlyphContext(e.carrying_item);
      if (ctx) {
        const size = TILE * 0.3;
        const gl = new Graphics(ctx);
        gl.scale.set(size / 24);
        gl.x = -size / 2;
        gl.y = -size / 2;
        c.load.addChild(gl);
        c.loadGlyph = gl;
      }
    }
    // «Дошёл и делает» против «ещё идёт»: маркер вешается только на первое —
    // кот в пути к лежанке не спит, а идёт (§12.41).
    const asleep = e.job === "rest" && !e.moving;
    const lying = e.job === "heal" && !e.moving;
    // Спящий кот пригашен: игрок должен видеть, почему тот не работает.
    // Лежачий раненый — тоже: причины разные, а следствие для базы одно (§12.37).
    c.alpha = (asleep || lying ? 0.55 : 1) * portalVeil(e.id);
    // Лежит — значит лежит (SS13): фигурка поворачивается на бок. Только на
    // смене — `rotation` грязный трансформ, а `wadeUnit` его у стоящего не
    // трогает (бредут только идущие).
    const down = asleep || lying;
    if (down !== c.down) {
      c.down = down;
      // Бок — случайный на каждое укладывание: ряд спящих, повёрнутых
      // одинаково, читался строем, а не сном. Случайность законна — это вид.
      c.body.rotation = down
        ? (Math.random() < 0.5 ? -1 : 1) * (Math.PI / 2)
        : 0;
      c.body.y = down ? TILE * 0.1 : 0;
    }
    c.sleepMark.visible = asleep;
    // Крест — над раненым; он важнее «зззз», потому что лежачий кот выбыл не на
    // сотню тиков, а до конца лечения, и это единственная необратимая на вид
    // потеря, какая в игре есть.
    c.woundMark.visible = lying;
    // Учёба — потраченное котовремя, и это вся её цена (§12.18): не видно её —
    // игрок просто недосчитается рабочих лап.
    const studying = e.job === "study" && !e.moving;
    c.studyMark.visible = studying;
    // Полоска редка не потому, что жалко перерисовки (навык растёт каждый
    // тик и полосе положено меняться), а по тому же счёту, что у стройки и
    // заказа станка: своё выражение прогресса, а не поворот самого глифа.
    c.studyProgress.visible = studying;
    if (studying) {
      // Навык — задача за партой (`lesson`), а не приписка: у севшего по
      // правилу «в простое» приписки нет, и полоска рисовалась полной
      // (§12.338). Доля — та же, что в карточке парты.
      const p = lessonFrac(e, e.lesson ?? e.study);
      // Низ, как у заказа станка (§12.96): та же дорожка-и-заливка, то же
      // место относительно фигуры — под лапами, а не над головой рядом с
      // книжкой, где стоят состояния, а не счётный прогресс.
      c.studyProgress.clear();
      c.studyProgress
        .rect(-TILE * 0.35, TILE * 0.34, TILE * 0.7, 3)
        .fill({ color: 0x000000, alpha: 0.45 });
      if (p > 0) {
        c.studyProgress
          .rect(-TILE * 0.35, TILE * 0.34, TILE * 0.7 * p, 3)
          .fill({ color: COLORS.study });
      }
    }
    // Медик — только дошедший: лечит он с соседней клетки, и до неё ещё надо
    // добраться. Иначе пустой крест ехал бы через полбазы, обещая лечение.
    c.medicMark.visible = e.job === "treat" && !e.moving;
    unitTiles.set(e.id, { x: e.x, y: e.y });
  }
  return seen;
}

function createUnit(e) {
  const c = new Container();
  // Свой ритм у каждого кота (§12.280): сдвиг фазы и темп покачивания из
  // `id`. С общей фазой трое за столом качались строем, как метроном, — а
  // слушающие кивают каждый в своё время. Хеш, а не `Math.random`: случайность
  // в виде законна, но кот, перезагруженный с партией, менял бы походку.
  let h = 0;
  for (const ch of e.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  // Перемешать биты: у соседних `id` («sp2», «sp3») сырой хеш отличается на
  // единицу, и оба кота качались бы почти в такт.
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x45d9f3b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  c.teachPhase = ((h % 1000) / 1000) * Math.PI * 2;
  c.teachRate = 0.8 + ((h >>> 10) % 400) / 1000;
  const body = new Graphics();
  // Передняя рука — ребёнок тела: зеркалится вместе с ним (`c.face`), а
  // поворачивается сама, вокруг плеча. Инструмент — ребёнок руки, виден только
  // за работой.
  const arm = new Graphics();
  arm.position.set(TILE * 0.3 * 0.81, -TILE * 0.3 * 0.35);
  const hammer = drawTool(new Graphics(), false);
  const crowbar = drawTool(new Graphics(), true);
  const lens = drawLens(new Graphics());
  hammer.visible = crowbar.visible = lens.visible = false;
  arm.addChild(hammer, crowbar, lens);
  drawCat(body, COLORS.unit[e.sprite] ?? COLORS.unitDefault, null, arm);
  body.addChild(arm);
  // Кольцо выбора живёт **на самом узле**, как и кольцо «застрял» ниже
  // (§12.140): кот теперь едет между клетками, и кольцо, поставленное по
  // клетке ядра, прыгало бы вокруг него. Заодно ушло пересоздание `Graphics`
  // каждым кадром — четвёртое лицо тех же граблей, что `onPanelClick` и
  // покадровые `sync*` (§12.84).
  const selectRing = new Graphics();
  selectRing
    .circle(0, 0, TILE * 0.44)
    .stroke({ color: COLORS.select, width: 2 });
  selectRing.visible = false;
  // Кольцо «кот застрял» — шире кольца выбора, чтобы читались вместе.
  const stuckRing = new Graphics();
  stuckRing
    .circle(0, 0, TILE * 0.52)
    .stroke({ color: COLORS.stuck, width: 2, alpha: 0.9 });
  stuckRing.visible = false;
  // Груз — глиф того, что кот несёт (§12.109). Был белый брусок, крашенный в
  // цвет предмета: он говорил «что-то несёт», но не «что». Теперь это тот же
  // значок, что стоит в шапке и в ценах, — ради чего единый словарь и заводился.
  //
  // Едет он **в лапах**: ниже и в сторону хода, а не над головой. Над головой
  // ноша читалась как ярлык-состояние («у кота значок»), а не как предмет,
  // который он тащит, — и стояла в одном ряду с «зззз», книжкой и крестом,
  // которые как раз состояния и есть. Заодно освободилось место: диск груза
  // подпирал сон и учёбу.
  //
  // Дети контейнера центрированы по нулю, а смещает их сам контейнер — так
  // разворот меняет одну координату (`load.x`), не трогая глиф. Зеркалить его
  // вместе с телом нельзя: контуры несимметричны, и паёк поехал бы задом наперёд.
  //
  // Тёмный кружок под ним нужен: кот несёт груз поверх собственной шкуры, а она
  // бывает золотой ровно как лом.
  const load = new Container();
  const loadDisc = new Graphics();
  loadDisc.circle(0, 0, TILE * 0.19).fill({
    color: 0x0b0d12,
    alpha: 0.85,
  });
  load.addChild(loadDisc);
  load.x = TILE * 0.3; // по умолчанию силуэт смотрит вправо — груз в руках спереди
  load.y = TILE * 0.02;
  load.visible = false;
  // «Зззз» — три пузырька над спящим, выше бруска груза: спать можно и с ломом.
  const sleepMark = new Graphics();
  sleepMark
    .circle(-4, -TILE * 0.62, 1.5)
    .fill(COLORS.rest)
    .circle(1, -TILE * 0.7, 2)
    .fill(COLORS.rest)
    .circle(7, -TILE * 0.78, 2.5)
    .fill(COLORS.rest);
  sleepMark.visible = false;
  // Книжка — на месте «зззз»: спать и учиться одновременно нельзя, а состояния
  // читаются одинаково («кот занят собой, а не базой»).
  const studyMark = new Graphics();
  studyMark
    .rect(-TILE * 0.18, -TILE * 0.74, TILE * 0.36, TILE * 0.2)
    .fill(COLORS.study)
    .stroke({ color: 0x000000, width: 1 })
    .moveTo(0, -TILE * 0.74)
    .lineTo(0, -TILE * 0.54)
    .stroke({ color: 0x000000, width: 1 });
  studyMark.visible = false;
  // Полоска прогресса под книжкой — докуда доведёт текущий урок (§12.84):
  // очков опыта в домене к порогу следующего уровня. Книжку саму не крутим —
  // прогресс читается по этой полоске, как у стройки и заказа станка.
  const studyProgress = new Graphics();
  studyProgress.visible = false;
  // Красный крест — на месте «зззз» и книжки: три состояния «кот занят не
  // базой» читаются одинаково и не совмещаются (§12.37).
  const woundMark = new Graphics();
  woundMark
    .rect(-2, -TILE * 0.78, 4, TILE * 0.22)
    .fill(COLORS.wound)
    .rect(-TILE * 0.11, -TILE * 0.71, TILE * 0.22, 4)
    .fill(COLORS.wound);
  woundMark.visible = false;
  // Тот же крест, но пустой — над медиком: лечение шло всегда, а видно его не
  // было, и база выглядела так, будто раны затягиваются сами (§12.41).
  // Контур против заливки — это «лечит» против «лечится»: одна картинка на
  // двоих читается как пара, а не как два разных состояния.
  const medicMark = new Graphics();
  medicMark
    .rect(-2, -TILE * 0.78, 4, TILE * 0.22)
    .rect(-TILE * 0.11, -TILE * 0.71, TILE * 0.22, 4)
    .stroke({ color: COLORS.wound, width: 1.5 });
  medicMark.visible = false;
  // Пятно под лапами бредущего (§12.248): на ×10 шаг через завал длится
  // четыре кадра, и покачивание за это время не читается, а пятно — статичная
  // метка, её видно с первого кадра. Гаснет вместе с завалом.
  const wadeMark = new Graphics();
  wadeMark
    .ellipse(0, TILE * 0.3, TILE * 0.42, TILE * 0.16)
    .fill({ color: 0x1a1208, alpha: 0.55 });
  wadeMark.visible = false;
  // Тень под котом — всегда: это глубина, а не состояние.
  const shadowMark = new Graphics();
  shadowMark
    .ellipse(0, TILE * 0.36, TILE * 0.3, TILE * 0.1)
    .fill({ color: COLORS.shadow, alpha: 0.38 });
  // Фигурка выше кружка: метки над головой поднимаются на `MARK_LIFT`.
  for (const m of [sleepMark, studyMark, studyProgress, woundMark, medicMark]) {
    m.y = -MARK_LIFT;
  }
  c.addChild(selectRing);
  c.addChild(shadowMark);
  c.addChild(wadeMark);
  c.addChild(body);
  c.addChild(stuckRing);
  c.addChild(load);
  c.addChild(sleepMark);
  c.addChild(studyMark);
  c.addChild(studyProgress);
  c.addChild(woundMark);
  c.addChild(medicMark);
  c.selectRing = selectRing;
  c.stuckRing = stuckRing;
  c.wadeMark = wadeMark;
  c.load = load;
  c.loadGlyph = null;
  c.body = body;
  c.arm = arm;
  c.hammer = hammer;
  c.crowbar = crowbar;
  c.lens = lens;
  c.fur = COLORS.unit[e.sprite] ?? COLORS.unitDefault;
  // Что уже нарисовано, помним на самом узле: силуэт пересобирается только
  // когда кот оделся или разделся, а не каждым кадром (тот же довод, что у покадровых
  // `sync*`, §12.84 — безусловная перерисовка каждые 16 мс).
  c.look = "";
  c.loadItem = -1;
  // Куда смотрит: 1 — вправо, −1 — влево. Двигает две вещи разом (зеркало тела
  // и сторону, с которой висит груз), поэтому живёт на узле, а не выводится
  // заново в каждом месте.
  c.face = 1;
  c.down = false;
  // Шаг, который кот проходит прямо сейчас (§12.140): откуда, куда и сколько
  // тиков осталось. Приезжает из ядра снапшотом, а между снапшотами по нему
  // едет `stepUnits`. Позицию ставим сразу: до первого кадра тикера узел иначе
  // мигнёт в левом верхнем углу.
  c.fromX = e.x * TILE + TILE / 2;
  c.fromY = e.y * TILE + TILE / 2;
  c.toX = c.fromX;
  c.toY = c.fromY;
  c.stepLeft = 0;
  c.stepSpan = 0;
  // Вязкость (§12.248): сколько тиков шага — завал, и фаза покачивания.
  // Ноль — идёт чисто, силуэт стоит ровно.
  c.stepDrag = 0;
  c.wadePhase = 0;
  c.wading = false;
  c.x = c.fromX;
  c.y = c.fromY;
  c.sleepMark = sleepMark;
  c.studyMark = studyMark;
  c.studyProgress = studyProgress;
  c.woundMark = woundMark;
  c.medicMark = medicMark;
  unitLayer.addChild(c);
  units.set(e.id, c);
  return c;
}

function examinesAt(snap, x, y) {
  const def = tileDefAt(x, y);
  if (!def?.examine) return false;
  const bp = (snap.blueprints ?? []).find((b) => b.x === x && b.y === y);
  return !!bp && meta.palette[bp.tile]?.id === def.examine;
}
