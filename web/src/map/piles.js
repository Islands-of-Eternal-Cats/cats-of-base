// Кучи на полу и контейнеры сделок.

import { Container, Graphics, Text } from "pixi.js";
import { surfaceRise } from "../oblique.js";
import { tileDefAt } from "../labels.js";
import { COLORS, TILE, itemColor, shade } from "./const.js";
import { app, dealGfx, dealLayer, scrapGfx, scrapLayer } from "./stage.js";
import { view34 } from "./view.js";
import { itemGlyphContext } from "./glyphs.js";
import { worldScale } from "./cam.js";

// Кучи предметов на полу и на полках. Куча — **стопка глифов того, что лежит**
// (§12.109: один словарь на шапку, лапы кота и карту): одна ткань, две, три —
// по объёму, чуть вразнобой, с тенью под ними. Абстрактный холмик говорил
// «что-то лежит», а глиф говорит «ткань», и это тот же значок, что в шапке.
// Точное число — в шапке и в панели клетки.
//
// ⚠️ Узлы глифов живут по (клетка, предмет) и переживают кадр (`stackNodes`,
// дословно `dealLabels`): `new Graphics(ctx)` каждым кадром — седьмое лицо
// граблей §12.84. Меняется в стопке только число видимых глифов и метка.
// Тень и метка «на склад» по-прежнему рисуются в `scrapGfx` — они дёшевы.
const stackNodes = new Map();

const STACK_MAX = 3;

// Раскладка стопки: смещения и поворот каждого глифа, от нижнего к верхнему.
// Повороты почти нулевые: у вытянутого глифа (колба) наклон в 12° читается как
// другой размер, а не как «навалено». Стопка — сдвиг, а не разброс.
const STACK_LAYOUT = [
  [-0.09, 0.08, -0.05],
  [0.09, 0.0, 0.04],
  [0.0, -0.09, -0.02],
];

// Кучи лома на полу. Точное количество — в шапке; здесь только «сколько
// примерно», чтобы куча читалась одним взглядом и не спорила с тайлом под ней.
export function drawScrap(list) {
  const g = scrapGfx;
  g.clear();
  const live = new Set();
  // Несколько типов на одной клетке (инвариант 12) — стопки расходятся по
  // горизонтали, а не ложатся друг на друга.
  const perCell = new Map();
  for (const s of list ?? []) {
    const k = `${s.x},${s.y}`;
    perCell.set(k, (perCell.get(k) ?? 0) + 1);
  }
  const slotOf = new Map();
  for (const s of list ?? []) {
    const x = s.x * TILE;
    // В виде 3/4 куча лежит на поверхности мебели (столешница стеллажа,
    // паллета) и поднята вместе с ней — иначе на сдвинутой вверх столешнице
    // нельзя сказать, чья это куча: стеллажа или паллеты позади.
    const rise = view34 ? surfaceRise(tileDefAt(s.x, s.y)?.id) * TILE : 0;
    const y = s.y * TILE - rise;
    const n = s.count >= 15 ? 3 : s.count >= 5 ? 2 : 1;
    const ck = `${s.x},${s.y}`;
    const m = perCell.get(ck);
    const slot = slotOf.get(ck) ?? 0;
    slotOf.set(ck, slot + 1);
    // Несколько типов на клетке: глиф **того же размера**, что и в одиночку, —
    // ужатие делало колбу на смешанной полке вдвое меньше колбы на чистой, и
    // это читалось как разный объём. Типы ложатся со сдвигом внахлёст, сеткой
    // 2×2, не вылезая из клетки; больше четырёх — по кругу в те же места.
    const GRID = [
      [-0.14, -0.12],
      [0.14, -0.12],
      [-0.14, 0.12],
      [0.14, 0.12],
    ];
    const cell =
      m === 1 ? [0, 0] : m === 2 ? [slot ? 0.14 : -0.14, 0] : GRID[slot % 4];
    const shift = cell[0] * TILE;
    const lift = cell[1] * TILE;
    const shrink = 1;
    const key = `${s.x},${s.y},${s.item}`;
    live.add(key);
    const ctx = itemGlyphContext(s.item);
    if (ctx) {
      let node = stackNodes.get(key);
      if (!node) {
        node = new Container();
        const size = TILE * 0.4;
        for (let i = 0; i < STACK_MAX; i++) {
          const [dx, dy, rot] = STACK_LAYOUT[i];
          // Тёмная подложка чуть шире глифа — иначе золотой лом на золотой
          // паллете сливается, как груз со шкурой кота (`loadDisc`).
          const back = new Graphics(ctx);
          back.tint = 0x0b0d12;
          back.scale.set((size / 24) * 1.22);
          back.pivot.set(12, 12);
          back.rotation = rot;
          back.x = TILE * (0.5 + dx);
          back.y = TILE * (0.58 + dy);
          back.alpha = 0.85;
          const gl = new Graphics(ctx);
          gl.scale.set(size / 24);
          gl.pivot.set(12, 12);
          gl.rotation = rot;
          gl.x = back.x;
          gl.y = back.y;
          const pair = new Container();
          pair.addChild(back);
          pair.addChild(gl);
          node.addChild(pair);
        }
        stackNodes.set(key, node);
        scrapLayer.addChild(node);
      }
      // Масштаб — вокруг центра клетки, поэтому опора узла в её середине.
      node.pivot.set(TILE / 2, TILE / 2);
      node.x = x + TILE / 2 + shift;
      node.y = y + TILE / 2 + lift;
      node.scale.set(shrink);
      for (let i = 0; i < STACK_MAX; i++) node.children[i].visible = i < n;
    } else {
      // Предмету рулсет глифа не дал — остаётся холмик своего цвета.
      const col = itemColor(s.item);
      const rw = TILE * 0.3;
      const rh = TILE * 0.18;
      g.ellipse(x + TILE / 2, y + TILE * 0.6, rw, rh).fill(shade(col, -0.2));
      g.ellipse(x + TILE / 2 - 2, y + TILE * 0.55, rw * 0.6, rh * 0.5).fill(
        shade(col, 0.15),
      );
    }
    g.ellipse(
      x + TILE / 2 + shift,
      y + TILE * 0.5 + lift + TILE * 0.32 * shrink,
      TILE * 0.3 * (0.6 + n * 0.15) * shrink,
      TILE * 0.07 * shrink,
    ).fill({ color: COLORS.shadow, alpha: 0.35 });
    // Помечена «на склад» — за ней придёт свободный кот. При автоуборке помечено
    // всё, что лежит вне склада, так что метка заодно показывает, что режим включён.
    // Метки «на склад» точкой над кучей больше нет (§12.387): при автоуборке
    // помечено всё, что лежит вне склада, и на старте партии, где склада нет
    // вовсе, точка горела над каждой кучей разобранного завала — шум, который
    // ничего не просит. Помечена ли куча, говорит панель клетки.
  }
  for (const [key, node] of stackNodes) {
    if (live.has(key)) continue;
    // `destroy()` без аргументов: общий контекст глифа остаётся в кэше.
    node.destroy();
    stackNodes.delete(key);
  }
}

// Сделка в ячейке торгового поста (§12.68). Словарь **один на обе стороны**:
// контур — «ячейка занята сделкой», заливка — «сколько уже здесь», цифра —
// «сколько тиков». Иначе покупка и продажа требовали бы двух значков, а игрок
// читал бы карту, только открыв панель.
//
// Покупка контейнер не наполняет: её заливка пустая до самого прибытия, а потом
// товар ложится обычной кучей и рисует его уже `drawScrap`. Продажа, наоборот,
// наполняется на глазах и уезжает целиком.
export function drawDeals(list) {
  // Цифры сроков (`dealLabels`) — дети того же слоя, и снимать их нечем: они
  // живут по клетке и убираются своим `destroy()` ниже. Чистится только контур.
  const g = dealGfx;
  g.clear();
  if (list && list.length) {
    for (const d of list) {
      const x = d.x * TILE;
      const y = d.y * TILE;
      const pad = TILE * 0.18;
      const side = TILE - pad * 2;
      const filled = d.buying ? 0 : d.count > 0 ? d.delivered / d.count : 0;
      if (filled > 0) {
        const h = side * Math.min(1, filled);
        g.rect(x + pad, y + pad + (side - h), side, h).fill({
          color: itemColor(d.item),
          alpha: 0.55,
        });
      }
      g.rect(x + pad, y + pad, side, side).stroke({
        width: 1.5,
        color: COLORS.select,
        alpha: 0.9,
      });
    }
  }
  // Цифра — только когда срок реально идёт. У неполной продажи его нет вовсе
  // (§12.68), и ноль на карте читался бы как «вот-вот уедет».
  //
  // ⚠️ Узел цифры живёт по клетке и переживает кадр (`dealLabels`), как узел
  // работы (`workNodes`). Пересоздавать `Text` каждым кадром нельзя: он
  // печётся в текстуру, то есть кадр стоит одной растеризации на сделку, а
  // снятый `removeChildren` текстуру не освобождает — при десятке отгрузок
  // это видно тормозами. Шестое лицо граблей §12.84. Меняется в цифре только
  // само число (и разрешение — на смене `world.scale`), их и пишем.
  const live = new Set();
  for (const d of list ?? []) {
    if (d.left <= 0) continue;
    const key = `${d.x},${d.y}`;
    live.add(key);
    const text = String(d.left);
    let n = dealLabels.get(key);
    const res = app.renderer.resolution * worldScale;
    if (n && n.res !== res) {
      n.destroy();
      dealLabels.delete(key);
      n = null;
    }
    if (!n) {
      n = new Text({
        text,
        style: { fontFamily: "monospace", fontSize: 10, fill: COLORS.select },
        // Текст — единственное, что внутри `world` не векторное: он печётся в
        // текстуру один раз, и растянутый `world.scale` мылит его. Печём сразу
        // в том разрешении, в каком он окажется на экране.
        resolution: res,
      });
      n.res = res;
      n.anchor.set(0.5);
      dealLabels.set(key, n);
    } else if (n.text !== text) {
      n.text = text;
    }
    n.x = d.x * TILE + TILE / 2;
    n.y = d.y * TILE + TILE / 2;
    dealLayer.addChild(n);
  }
  for (const [key, n] of dealLabels) {
    if (live.has(key)) continue;
    n.destroy();
    dealLabels.delete(key);
  }
}

// Цифры сроков сделок, по клетке. См. `drawDeals`.
const dealLabels = new Map();
