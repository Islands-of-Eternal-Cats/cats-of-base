// Работа в ячейке и чертежи.

import { mapCells, meta } from "../state.js";
import { craftItem, itemsIn } from "../recipes.js";
import { Container, Graphics } from "pixi.js";
import { COLORS, TILE, cellNoise, paletteColors } from "./const.js";
import { bpGfx, workLayer } from "./stage.js";
import { itemGlyphContext, tileGlyphContext } from "./glyphs.js";

// Что делается в ячейке станка и лаборатории — и докуда дошло (§12.30,
// §12.132).
//
// До этого карта о работе молчала: над мастером висел молоток, а что именно он
// делает, отвечала панель клетки — то есть по клику. Отвечать обязана сама
// клетка, и вот почему адресат — она, а не кот: заказ живёт в ячейке
// (`Craft::cell`, §12.96), мастера у него сменяются, а оплаченная штука
// остаётся на станке. Полоска под котом уехала бы вместе с ним туда, где не
// делают ничего, и пропала бы со станка, где работа стоит.
//
// Словарь тот же, что у сделки (`drawDeals`): глиф — «что», полоска — «сколько
// сделано». Вращается глиф потому, что заказ — это **идущая** работа: ждущий
// материала стоит (`supplied`), и разница видна без цифр и без клика.
//
// Разбор назван **входом**, а не выходом (§12.114): решение игрока звучит
// «разобрать комбинезон». Тема-вскрытие названа образцом — тем же предметом,
// который к ней везли ногами (§12.133); у темы без образца показывать нечего,
// и остаётся одна полоска.
export const workNodes = new Map();

function workCells(snap) {
  // Крутится глиф, только когда над заказом **стоят и работают** (§12.30):
  // ячейка занята с первой штуки и до последней, а мастера у неё сменяются —
  // спит, ест, ушёл в поле, ждёт материала. Вращение без кота обещало бы, что
  // работа идёт, ровно там, где она стоит, то есть отвечало бы неправдой на
  // единственный вопрос, ради которого движение и заведено.
  //
  // «На месте» спрашивается у **ядра** (`x`/`y` плюс `moving`), а не у
  // нарисованной клетки: кот числится в той, из которой вышел, пока не дойдёт
  // (§12.140), а работа начинается по приходу.
  const busy = new Set();
  for (const e of snap.entities ?? []) {
    if (e.moving) continue;
    if (e.job === "craft" || e.job === "research") busy.add(`${e.x},${e.y}`);
  }
  const out = [];
  for (const c of snap.crafting ?? []) {
    out.push({
      x: c.x,
      y: c.y,
      item: craftItem(c.def),
      tile: -1,
      live: busy.has(`${c.x},${c.y}`),
      p: c.progress,
      t: c.total,
      salvage: !!(meta.recipes ?? [])[c.def]?.salvage,
    });
  }
  for (const r of snap.research ?? []) {
    const spec = itemsIn((meta?.research ?? [])[r.def]?.specimen);
    const item = (meta?.items ?? []).findIndex((it) => spec.includes(it.id));
    // Тема без образца показывать нечего — крутится сама колба, глиф клетки, в
    // которой идёт работа. Вещи у такой темы и правда нет: изучают знание, а не
    // предмет, — и колба говорит ровно это. Берётся она с тайла под ногами, а не
    // по имени «лаборатория»: искать тайл по `id` значило бы завести в виде
    // второй экземпляр знания о том, где живёт наука.
    out.push({
      x: r.x,
      y: r.y,
      item,
      tile: item < 0 ? (mapCells?.[r.y * meta.width + r.x] ?? -1) : -1,
      live: busy.has(`${r.x},${r.y}`),
      p: r.progress,
      t: r.total,
    });
  }
  return out;
}

export function drawWork(snap) {
  if (!meta) return;
  const live = new Set();
  for (const w of workCells(snap)) {
    const key = `${w.x},${w.y}`;
    live.add(key);
    let n = workNodes.get(key);
    if (!n) {
      n = new Container();
      // Полоска по низу клетки: тёмная дорожка и заливка поверх. Дорожка —
      // чтобы «почти ничего не сделано» отличалось от «работы тут нет вовсе».
      const track = new Graphics()
        .rect(0, 0, TILE * 0.7, 3)
        .fill({ color: 0x000000, alpha: 0.45 });
      track.x = TILE * 0.15;
      track.y = TILE * 0.84;
      const bar = new Graphics()
        .rect(0, 0, TILE * 0.7, 3)
        .fill({ color: COLORS.craft });
      bar.x = TILE * 0.15;
      bar.y = TILE * 0.84;
      bar.scale.x = 0;
      n.addChild(track);
      n.addChild(bar);
      n.bar = bar;
      n.glyph = null;
      n.src = "";
      n.frac = -1;
      workLayer.addChild(n);
      workNodes.set(key, n);
    }
    n.x = w.x * TILE;
    n.y = w.y * TILE;
    // Глиф пересобирается только на смене предмета, а не каждым кадром: узел
    // строится командами рисования, и безусловная пересборка — те же грабли,
    // что у покадровых `sync*` (§12.84).
    const src = w.item >= 0 ? `item:${w.item}` : `tile:${w.tile}`;
    if (n.src !== src) {
      if (n.glyph) n.glyph.destroy();
      n.glyph = null;
      const ctx =
        w.item >= 0
          ? itemGlyphContext(w.item)
          : w.tile >= 0
            ? tileGlyphContext(w.tile)
            : null;
      if (ctx) {
        // Общий контекст принимается **только конструктором**: присваивание
        // `.context` живому узлу молча не рисует ничего.
        const g = new Graphics(ctx);
        g.pivot.set(12, 12); // вращаемся вокруг середины глифа, а не угла
        g.scale.set((TILE * 0.52) / 24);
        // Верхний левый угол клетки: кот стоит в середине, и значок в углу он
        // собой не закрывает.
        g.x = TILE * 0.3;
        g.y = TILE * 0.3;
        n.addChild(g);
        n.glyph = g;
      }
      n.src = src;
    }
    n.live = w.live;
    n.salvage = !!w.salvage;
    const frac = w.t > 0 ? Math.max(0, Math.min(1, w.p / w.t)) : 0;
    if (n.frac !== frac) {
      // Разбор идёт от целого к нулю — полоска пятится, а не растёт.
      n.bar.scale.x = n.salvage ? 1 - frac : frac;
      n.frac = frac;
    }
  }
  for (const [key, n] of workNodes) {
    if (live.has(key)) continue;
    n.destroy({ children: true });
    workNodes.delete(key);
  }
}

export function drawBlueprints(list) {
  const g = bpGfx;
  g.clear();
  if (!list || !list.length) return;
  for (const b of list) {
    const x = b.x * TILE;
    const y = b.y * TILE;
    const isDemolish = b.tile < 0;
    const color = isDemolish
      ? COLORS.erase
      : (paletteColors[b.tile] ?? 0x888888);
    const supplied = b.delivered >= b.need;

    if (isDemolish) {
      // Снос: перечёркиваем существующий тайл, не пряча его под заливкой —
      // игрок должен видеть, что именно уйдёт.
      g.moveTo(x + 6, y + 6)
        .lineTo(x + TILE - 6, y + TILE - 6)
        .moveTo(x + TILE - 6, y + 6)
        .lineTo(x + 6, y + TILE - 6)
        .stroke({ color, width: 2, alpha: 0.9 });
      g.rect(x + 1, y + 1, TILE - 2, TILE - 2).stroke({
        color,
        width: 1,
        alpha: 0.6,
      });
    } else {
      // Постройка: призрачная заливка будущего тайла + рамка. Пока лом не
      // завезли, площадка бледная — работа туда ещё не назначена.
      g.rect(x + 1, y + 1, TILE - 2, TILE - 2)
        .fill({ color, alpha: supplied ? 0.28 : 0.1 })
        .stroke({ color, width: 1, alpha: supplied ? 0.85 : 0.35 });
    }

    if (!supplied) {
      // Полоса подвоза материала — на месте полосы работы: пока она не полна,
      // работа и не начнётся.
      const m = b.need > 0 ? b.delivered / b.need : 1;
      g.rect(x + 3, y + TILE - 6, TILE - 6, 3).fill({
        color: COLORS.scrap,
        alpha: 0.2,
      });
      if (m > 0) {
        g.rect(x + 3, y + TILE - 6, (TILE - 6) * m, 3).fill({
          color: COLORS.scrap,
          alpha: 0.95,
        });
      }
      continue;
    }
    // прогресс-бар работы
    const p = b.total > 0 ? Math.min(1, b.progress / b.total) : 0;
    if (p > 0 && !isDemolish) {
      // Клетка проявляется снизу вверх: будущий тайл набирает плотность по
      // мере работы, а не возникает целиком на последнем тике.
      const h = (TILE - 2) * p;
      g.rect(x + 1, y + TILE - 1 - h, TILE - 2, h).fill({
        color,
        alpha: 0.45,
      });
    } else if (p > 0) {
      // Снос: клетка темнеет и трескается. Трещины — из шума клетки, то есть
      // одни и те же от кадра к кадру: дрожащая трещина читалась бы молнией.
      g.rect(x + 1, y + 1, TILE - 2, TILE - 2).fill({
        color: 0x000000,
        alpha: 0.35 * p,
      });
      const cracks = Math.ceil(p * 3);
      for (let i = 0; i < cracks; i++) {
        let cx = x + TILE * (0.25 + 0.5 * cellNoise(b.x, b.y, i * 3 + 1));
        let cy = y + TILE * (0.25 + 0.5 * cellNoise(b.x, b.y, i * 3 + 2));
        g.moveTo(cx, cy);
        for (let j = 0; j < 3; j++) {
          cx += (cellNoise(b.x, b.y, i * 7 + j + 10) - 0.5) * TILE * 0.45;
          cy += (cellNoise(b.x, b.y, i * 7 + j + 20) - 0.5) * TILE * 0.45;
          g.lineTo(
            Math.max(x + 2, Math.min(x + TILE - 2, cx)),
            Math.max(y + 2, Math.min(y + TILE - 2, cy)),
          );
        }
        g.stroke({ color: 0x0a0a0c, width: 1.2, alpha: 0.85 });
      }
    }
    if (p > 0) {
      g.rect(x + 3, y + TILE - 6, (TILE - 6) * p, 3).fill({
        color: COLORS.select,
        alpha: 0.95,
      });
    }
  }
}
