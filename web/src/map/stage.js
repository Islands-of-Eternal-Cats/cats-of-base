// Сцена Pixi: приложение, слои и постоянные узлы, в которые рисует карта.

import { Application, Container, Graphics } from "pixi.js";
import { COLORS, TILE } from "./const.js";
import { createLighting } from "../light.js";
import { wallRise } from "../oblique.js";
import { redrawView, view34 } from "./view.js";
import { catShapes } from "./figure.js";

export const stageEl = document.getElementById("stage");

export const app = new Application();

// Мир: тайлы -> лом -> чертежи -> юниты -> оверлей (подсветки).
export const world = new Container();

export const tileLayer = new Container();

export const scrapLayer = new Container(); // кучи лома на полу

const bpLayer = new Container(); // чертежи (призраки будущих тайлов)

export const dealLayer = new Container(); // контейнеры сделок в ячейках постов (§12.68)

export const unitLayer = new Container();

// Работа в ячейке (§12.30, §12.96, §12.132): что именно тут делают и докуда
// дошли. Слой стоит **поверх котов** намеренно: мастер стоит ровно на той
// клетке, о которой речь, и под ним значок был бы виден только тогда, когда
// кот от станка ушёл, — то есть когда работа как раз и не идёт.
export const workLayer = new Container();

const overlay = new Container();

// Всё, что свет освещает, — под одним контейнером: на него вешается
// HDR-фильтр (`hdr.js`). Метки работы и оверлей стоят вне его и читаются в
// любой тьме.
const lit = new Container();

// Стекло витрин над стеллажами (вид 3/4, `drawGlass`): поверх куч, но под
// котами и чертежами. Узел постоянный, перерисовывается вместе с картой.
export const glassGfx = new Graphics();

// Свет (прототип, `light.js`) — двумя слоями: высветление под котами (светит
// пол и мебель, кота не пересвечивает), тень поверх котов, но под метками
// работы и оверлеем — подсказки и выбор обязаны читаться и в тени.
export let lighting = null;

// Кучи, чертежи и сделки рисуются **в свой постоянный `Graphics`, который
// чистится каждым кадром**, а не в новый (§12.84).
//
// Это седьмое лицо тех же граблей, и самое дорогое из всех. Три слоя из снимка
// пересобираются каждые 16 мс — данные в них и правда меняются каждый тик, тут
// пересборка законна, — но `removeChildren()` **не разрушает** снятый узел, а
// `Graphics` в Pixi v8 держит `GraphicsContext` с оттесселированной геометрией
// на стороне рендерера, и та живёт до `destroy()`. Выброшенный из дерева, но не
// разрушенный узел остаётся в кэше рендерера навсегда: на базе с полутысячей
// куч это ~280 КБ в кадр, то есть **17 МБ в секунду** на ×10 и потолок кучи в
// четыре гигабайта примерно через три минуты. Видно это не падением, а
// удушьем: FPS сползает к четырём, счётчик тиков отстаёт, потом вкладка
// замирает совсем. Рефреш не помогает — партия поднимается из автосейва, и
// утечка начинается заново с той же скоростью.
//
// `clear()` вместо нового узла оставляет тот же контекст и переписывает его на
// месте: работы столько же, мусора — нисколько. Так уже нарисованы `cellMarker`
// и `hoverRect`; ⚠️ покадровый `new Graphics()` в мировых слоях заводить нельзя.
export const scrapGfx = new Graphics();

export const bpGfx = new Graphics();

// Искры стройки, крошки сноса и пыль достроенной клетки — один постоянный узел
// на все частицы, `clear()` каждым кадром, как у `bpGfx`: частицы живут сотни
// миллисекунд, и узел на каждую был бы тем самым седьмым лицом граблей §12.84.
export const sparkGfx = new Graphics();

// Портал начала партии (§12.372): открывается на пятачке посреди заваленной
// комнаты, выпускает кота и закрывается. Мира в нём нет — ни тайла, ни
// компонента: ядро ставит кота на клетку с нулевого тика, а вид только
// рассказывает, откуда он взялся. Узел постоянный (§12.84), под котами.
export const portalGfx = new Graphics();

// Завал под порталом (§12.403): кот выпадает не на пустой пятачок, а на груду
// камней, которая рассыпается, когда кольцо раскрылось. Только картинка — в
// ядре клетка пол с нулевого тика. Свой узел, рисуется один раз на старте и
// гаснет прозрачностью. **Над кольцом**, а не под ним: кольцо непрозрачно и
// шире клетки, и под ним завала не было бы видно вовсе — а так портал
// светится из-под груды по краям, пока её не разнесёт.
export const portalRubbleGfx = new Graphics();

export const dealGfx = new Graphics();

export const hoverRect = new Graphics();

// Кольца выбора здесь больше нет: с §12.140 оно ребёнок узла кота, потому что
// кот едет между клетками, а оверлей знает только клетки.
export const orderMarker = new Graphics();

// Осмотренная клетка (§12.58): уголки, а не заливка, — заливкой рисуется
// `hoverRect`, и два одинаковых прямоугольника читались бы как один.
export const cellMarker = new Graphics();

// Сетка вида 3/4 со стройкой в руке (`drawGrid`) — в оверлее, над светом:
// внутри освещаемого слоя её гасила тень, и в тёмной скале она не читалась.
export const gridGfx = new Graphics();

// Куда тайл в руке поставить можно (§12.302) — по всей карте, а не только в
// рамке под курсором: крест в рамке отвечает «почему не здесь», а этот слой —
// «куда вообще», ещё до того, как игрок повёл мышь. Узел постоянный и
// перерисовывается только на смене маски (§12.84). Стоит под рамкой: рамка —
// ответ про конкретный жест и читается поверх.
export const placeGfx = new Graphics();

// Руины (§12.376, §12.379): пульсирующая рамка на клетке руины, пока с ней
// есть что делать, — «вот где», ещё до того, как игрок её выбрал. Узел постоянный: рамка перерисовывается только на
// смене карты или ворот, а пульс — это `alpha` в тикере.
// Рамка — свой узел на клетку (§12.417): у каждой своя фаза пульса, иначе
// два «?» на карте мигают в такт и читаются одним сигналом, а не двумя
// местами. Пересобираются они вместе со знаками и разрушаются явно (§12.84).
export const ruinFrames = new Container();

// Знак над руиной (§12.379): «?» — обследовать, ключ — починить. Узлы
// пересобираются только на смене ключа `syncRuins`, снятые разрушаются явно
// (§12.84); контекст глифа общий на глагол — `destroy()` без аргументов.
export const ruinMarks = new Container();

/// Слушатели и тикеры. Зовёт `main.js` — на своём месте в порядке подписки.
export async function initStage() {
  // `resolution` + `autoDensity` — иначе на retina канвас рисуется в половину
  // экранного разрешения: backing store совпадает с CSS-размером, и каждый пиксель
  // карты растягивается вдвое самим дисплеем. По умолчанию Pixi берёт `1`, то есть
  // вся карта была мыльной на любом экране с dpr > 1. `autoDensity` при этом
  // держит CSS-размер канваса прежним — растёт только буфер.
  await app.init({
    background: COLORS.rock,
    antialias: true,
    resizeTo: stageEl,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    // Колесо ведёт камера, а не Pixi: его слушатель читает `deltaY` раньше
    // `deltaMode`, и Firefox отдаёт мышь пикселями — `wheelKind` принял бы её
    // за трекпад, и карта ехала бы вместо зума (§12.321).
    eventFeatures: { wheel: false },
  });
  stageEl.appendChild(app.canvas);
  // Отладка вида (только dev): снимок мира крупным планом из консоли.
  if (import.meta.env.DEV) globalThis.__sp = { app, world };
  world.addChild(lit);
  lit.addChild(tileLayer);
  lit.addChild(scrapLayer);
  lit.addChild(glassGfx);
  lit.addChild(bpLayer);
  lit.addChild(dealLayer);
  // Нижний на экране кот рисуется поверх верхнего (§12.271): коты не входят в
  // проходимость (инвариант 8) и на диагонали налезают друг на друга, а порядок
  // по `y` читает наложение глубиной, а не столкновением. Ключ — `zIndex`,
  // который пишет `stepUnits` вместе с позицией; Pixi пересортирует слой только
  // когда ключ изменился.
  unitLayer.sortableChildren = true;
  lighting = createLighting(app, TILE);
  lighting.setWallRise(view34 ? wallRise(false) : 0);
  if (import.meta.env.DEV)
    Object.assign(globalThis.__sp, { lighting, redrawView });
  lit.addChild(lighting.glow);
  lit.addChild(unitLayer);
  lit.addChild(lighting.shade);
  lighting.attach(lit, world, tileLayer, unitLayer, catShapes());
  world.addChild(workLayer);
  world.addChild(overlay);
  app.stage.addChild(world);
  scrapLayer.addChild(scrapGfx);
  bpLayer.addChild(bpGfx);
  bpLayer.addChild(sparkGfx);
  bpLayer.addChild(portalGfx);
  bpLayer.addChild(portalRubbleGfx);
  dealLayer.addChild(dealGfx);
  orderMarker
    .circle(0, 0, TILE * 0.16)
    .fill({ color: COLORS.select, alpha: 0.9 })
    .circle(0, 0, TILE * 0.34)
    .stroke({ color: COLORS.select, width: 2, alpha: 0.8 });
  orderMarker.visible = false;
  overlay.addChild(gridGfx);
  overlay.addChild(placeGfx);
  overlay.addChild(ruinFrames);
  overlay.addChild(ruinMarks);
  overlay.addChild(hoverRect);
  overlay.addChild(orderMarker);
  overlay.addChild(cellMarker);
  app.stage.eventMode = "static";
  app.stage.hitArea = app.screen;
}
