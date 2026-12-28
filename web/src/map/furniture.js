// Мебель: чем клетка с ролью отличается от голого пола.

import { LOOKS_LIKE } from "../oblique.js";
import { tileDefAt } from "../labels.js";
import { COLORS, TILE, shade } from "./const.js";

// Правило одно: каждая нарисованная деталь — либо **материал**, либо
// **состояние**. Фактура пола, крап скалы, блик на стене — материал; ничего из
// этого игрок не должен пытаться «прочесть». Мебель на клетке — существительное
// (лежанка выглядит лежанкой), и рисуется она из тех же примитивов, что и
// глифы: масштаб любой, ассетов нет, новый тайл рулсета остаётся квадратиком,
// пока ему не нарисуют мебель.
//
/// Мебель одной клетки. `id` — тайл рулсета; неизвестному ничего не рисуем,
/// комната остаётся тонированным полом.
export function drawFurniture(g, id, x, y, tint, n) {
  id = LOOKS_LIKE[id] ?? id;
  const T = TILE;
  const px = x * T;
  const py = y * T;
  const dark = 0x0b0d12;
  const shadowUnder = (rx, ry, rw, rh) =>
    g.roundRect(px + rx + 1.5, py + ry + 2, rw, rh, 3).fill({
      color: COLORS.shadow,
      alpha: 0.35,
    });
  switch (id) {
    case "rubble": {
      // Завал (§12.367): груда камней на всю клетку — непроходимо, но видно,
      // что это не стена, а то, что можно разобрать. Раскладка камней своя у
      // каждой клетки (`n`), иначе коридор читался бы обоями.
      g.rect(px, py, T, T).fill(0x2b2620);
      let seed = Math.floor(n * 9973) + 1;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 6; i++) {
        const r = T * (0.12 + rnd() * 0.12);
        const cx = px + T * (0.18 + rnd() * 0.64);
        const cy = py + T * (0.2 + rnd() * 0.62);
        const c = [0x6b6052, 0x7d7262, 0x5a5145, 0x8a7f6c][i % 4];
        g.circle(cx + 1.2, cy + 1.6, r).fill({
          color: COLORS.shadow,
          alpha: 0.45,
        });
        g.circle(cx, cy, r).fill(c);
        g.circle(cx - r * 0.3, cy - r * 0.3, r * 0.35).fill({
          color: 0xffffff,
          alpha: 0.12,
        });
      }
      break;
    }
    case "broken_bed": {
      // Сломанная лежанка (§12.423): голая рама без матраса — доски поперёк и
      // клок тряпья в углу.
      const m = T * 0.14;
      shadowUnder(m, m, T - 2 * m, T - 2 * m);
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).fill(0x5a4030);
      for (let i = 1; i < 4; i++) {
        g.rect(
          px + m + 1,
          py + m + ((T - 2 * m) * i) / 4,
          T - 2 * m - 2,
          1,
        ).fill(0x2e2218);
      }
      g.moveTo(px + T * 0.5, py + T * 0.58)
        .lineTo(px + T - m - 1, py + T * 0.52)
        .lineTo(px + T - m - 2, py + T - m - 1)
        .lineTo(px + T * 0.6, py + T - m - 2)
        .closePath()
        .fill(shade(tint, 0.1));
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).stroke({
        color: dark,
        width: 1,
      });
      break;
    }
    case "bed": {
      // Матрас, подушка у изголовья, одеяло с подворотом.
      const m = T * 0.14;
      shadowUnder(m, m, T - 2 * m, T - 2 * m);
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).fill(0x8f8a7c);
      g.roundRect(px + m + 2, py + m + 2, T - 2 * m - 4, T * 0.22, 2).fill(
        0xe9e4d4,
      );
      g.roundRect(px + m, py + T * 0.46, T - 2 * m, T * 0.4, 3).fill(
        shade(tint, 0.25),
      );
      g.rect(px + m, py + T * 0.46, T - 2 * m, 2).fill(shade(tint, 0.5));
      break;
    }
    case "nest": {
      // Круглая корзина с подушкой.
      const r = T * 0.36;
      g.circle(px + T / 2 + 1, py + T / 2 + 2, r).fill({
        color: COLORS.shadow,
        alpha: 0.35,
      });
      g.circle(px + T / 2, py + T / 2, r).fill(0x7a5a3a);
      g.circle(px + T / 2, py + T / 2, r * 0.72).fill(shade(tint, 0.3));
      g.circle(px + T / 2, py + T / 2, r).stroke({
        color: 0x4a3620,
        width: 1.5,
      });
      break;
    }
    case "storage": {
      // Пустая паллета: доски и жёлтая разметка места. ⚠️ Ящиков на ней нет
      // намеренно — содержимое рисует `drawScrap`, и нарисованная тара
      // читалась бы как «здесь что-то лежит» на пустом складе.
      shadowUnder(T * 0.12, T * 0.12, T * 0.76, T * 0.76);
      g.rect(px + T * 0.12, py + T * 0.12, T * 0.76, T * 0.76).fill(0x5a4a33);
      for (let i = 0; i < 3; i++) {
        g.rect(px + T * 0.12, py + T * 0.12 + i * T * 0.27, T * 0.76, 1.5).fill(
          0x3a2e1e,
        );
      }
      g.rect(px + T * 0.08, py + T * 0.08, T * 0.84, T * 0.84).stroke({
        color: 0xd9b64a,
        width: 1,
        alpha: 0.35,
      });
      break;
    }
    case "small_bin": {
      // Малый ящик (§12.402): открытый деревянный ящик сверху — кромка из
      // досок и тёмное нутро. Содержимое рисует `drawScrap`, поэтому крышки нет.
      const m = T * 0.16;
      const s = T - 2 * m;
      shadowUnder(m, m, s, s);
      g.rect(px + m, py + m, s, s).fill(0x8a6a42);
      g.rect(px + m + 3, py + m + 3, s - 6, s - 6).fill(0x2a1f14);
      g.rect(px + m + 3, py + m + 3, s - 6, 2).fill({ color: 0, alpha: 0.35 });
      // Стыки досок на кромке.
      for (const k of [0.33, 0.66]) {
        g.rect(px + m + s * k, py + m, 1, 3).fill(0x3e2c18);
        g.rect(px + m + s * k, py + m + s - 3, 1, 3).fill(0x3e2c18);
      }
      g.rect(px + m, py + m, s, s).stroke({ color: 0x3e2c18, width: 1 });
      break;
    }
    case "bin": {
      shadowUnder(T * 0.18, T * 0.18, T * 0.64, T * 0.64);
      g.roundRect(px + T * 0.18, py + T * 0.18, T * 0.64, T * 0.64, 2).fill(
        shade(tint, 0.1),
      );
      g.roundRect(px + T * 0.18, py + T * 0.18, T * 0.64, T * 0.2, 2).fill(
        shade(tint, 0.4),
      );
      g.roundRect(px + T * 0.18, py + T * 0.18, T * 0.64, T * 0.64, 2).stroke({
        color: dark,
        width: 1,
      });
      break;
    }
    case "rack": {
      // Стеллаж: непроходимый (§12.142), поэтому заполняет клетку целиком —
      // три **пустые** полки с тенью под каждой и стойки по бокам. Коробок
      // на полках нет: что лежит, рисует `drawScrap` (см. склад).
      g.rect(px, py, T, T).fill(0x3a3f4a);
      for (let i = 0; i < 3; i++) {
        const sy = py + T * 0.12 + i * T * 0.3;
        g.rect(px + 2, sy + T * 0.16, T - 4, T * 0.08).fill({
          color: COLORS.shadow,
          alpha: 0.5,
        });
        g.rect(px + 2, sy + T * 0.14, T - 4, 2.5).fill(0x8a8f9c);
      }
      g.rect(px + 1, py + 1, 2, T - 2).fill(0x6a707e);
      g.rect(px + T - 3, py + 1, 2, T - 2).fill(0x6a707e);
      g.rect(px, py, T, T).stroke({ color: dark, width: 1 });
      break;
    }
    case "broken_gate":
    case "gate_ruin": {
      // Обследованный (§12.379) выглядит так же — разница в глифе «?» / ключ.
      // Сломанный шлюз (§12.376): та же плита, но сорванная — перекошенные
      // полосы, провал посередине и обломки кромки. Читается «был выход».
      g.rect(px, py, T, T).fill(0x2c2a25);
      g.rect(px, py, T, T * 0.14).fill(0x1e1c18);
      g.rect(px + 2, py + T * 0.22, T * 0.42, 1.5).fill(0x4a463f);
      g.rect(px + T * 0.56, py + T * 0.3, T * 0.4, 1.5).fill(0x4a463f);
      g.rect(px + 2, py + T * 0.48, T * 0.3, 1.5).fill(0x4a463f);
      // Провал: тёмная рваная дыра.
      g.moveTo(px + T * 0.36, py + T * 0.34)
        .lineTo(px + T * 0.6, py + T * 0.4)
        .lineTo(px + T * 0.66, py + T * 0.62)
        .lineTo(px + T * 0.44, py + T * 0.7)
        .lineTo(px + T * 0.3, py + T * 0.54)
        .closePath()
        .fill(0x0e0d0b);
      // Две уцелевшие полосы кромки и обломок — кромки больше нет целиком.
      for (const i of [0, 2]) {
        g.moveTo(px + i * T * 0.25, py + T)
          .lineTo(px + i * T * 0.25 + T * 0.12, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.22, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.1, py + T)
          .closePath()
          .fill(0x8a7434);
      }
      g.rect(px + T * 0.78, py + T * 0.8, T * 0.12, T * 0.08).fill(0x5a5040);
      g.rect(px, py, T, T).stroke({ color: dark, width: 1 });
      break;
    }
    case "garage": {
      // Ворота: стальная плита с полосами и предупреждающей кромкой.
      g.rect(px, py, T, T).fill(0x3d3a33);
      g.rect(px, py, T, T * 0.14).fill(0x2a2822);
      for (let i = 0; i < 4; i++) {
        g.rect(px + 2, py + T * 0.2 + i * T * 0.19, T - 4, 1.5).fill(0x55514a);
      }
      // Диагональная полосатая кромка внизу — «здесь выезжают».
      // Четыре полосы с шагом в четверть клетки: пятая вылезала за край, и
      // пока стена лежала внутри клетки, её прятала стена.
      for (let i = 0; i < 4; i++) {
        g.moveTo(px + i * T * 0.25, py + T)
          .lineTo(px + i * T * 0.25 + T * 0.12, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.22, py + T - T * 0.14)
          .lineTo(px + i * T * 0.25 + T * 0.1, py + T)
          .closePath()
          .fill(0xd9b64a);
      }
      g.rect(px, py + T - T * 0.14, T, T * 0.14).stroke({
        color: dark,
        width: 1,
      });
      break;
    }
    // Парта — штамп на три клетки (§12.258): табурет ученика, стол посередине и
    // стул учителя. Стол у штампа свой, поэтому на месте ученика его больше не
    // рисуем — иначе стол стоял бы первым, а посередине оставался пустой пол.
    case "desk": {
      // Табурет ученика: сиденье без спинки.
      shadowUnder(T * 0.3, T * 0.3, T * 0.4, T * 0.4);
      g.roundRect(px + T * 0.3, py + T * 0.3, T * 0.4, T * 0.4, 4).fill(
        shade(tint, 0.2),
      );
      break;
    }
    case "desk_table": {
      // Стол: столешница на всю клетку, на ней лист.
      shadowUnder(T * 0.08, T * 0.14, T * 0.84, T * 0.72);
      g.roundRect(px + T * 0.08, py + T * 0.14, T * 0.84, T * 0.72, 2).fill(
        0x8a6a44,
      );
      g.rect(px + T * 0.32, py + T * 0.3, T * 0.36, T * 0.4).fill(0xe6e1d2);
      break;
    }
    // Место брифинга (§12.279): строится и рисуется **один стол**, а сидят
    // вокруг на свободных слотах (§12.283) — это обычный пол. Где слоты,
    // показывает превью постройки пунктиром; кто сел — сами коты.
    // Пыльный стол (§12.418): тот же круглый стол, но пустой — карты на нём
    // нет, столешница в серой пыли и паре следов лап.
    case "dusty_table": {
      shadowUnder(T * 0.06, T * 0.06, T * 0.88, T * 0.88);
      g.circle(px + T / 2, py + T / 2, T * 0.44).fill(0x6e5a40);
      g.circle(px + T / 2, py + T / 2, T * 0.44).stroke({
        color: dark,
        width: 1,
      });
      g.circle(px + T / 2, py + T / 2, T * 0.34).fill({
        color: 0xb8b0a0,
        alpha: 0.28,
      });
      for (const [ax, ay, r] of [
        [0.36, 0.38, 0.05],
        [0.6, 0.62, 0.04],
        [0.64, 0.36, 0.035],
      ]) {
        g.circle(px + T * ax, py + T * ay, T * r).fill({
          color: 0x4a3a26,
          alpha: 0.45,
        });
      }
      break;
    }
    // Починенный картой стол (§12.418) рисуется ровно как построенный.
    case "briefing_table":
    case "muster_table": {
      // Круглый стол с картой похода посередине.
      shadowUnder(T * 0.06, T * 0.06, T * 0.88, T * 0.88);
      g.circle(px + T / 2, py + T / 2, T * 0.44).fill(0x8a6a44);
      g.circle(px + T / 2, py + T / 2, T * 0.44).stroke({
        color: dark,
        width: 1,
      });
      // Карта развёрнута поверх столешницы: лист со сгибом посередине, река,
      // роща, пунктир маршрута от базы и крестик цели. Клетка всего 28 px,
      // поэтому каждая деталь — один-два штриха, а не рисунок.
      const mx = px + T * 0.2;
      const my = py + T * 0.24;
      const mw = T * 0.6;
      const mh = T * 0.52;
      g.rect(mx + 1, my + 1, mw, mh).fill({ color: 0x000000, alpha: 0.25 });
      g.rect(mx, my, mw, mh).fill(0xe2d6b0);
      g.rect(mx + mw / 2, my, mw / 2, mh).fill({
        color: 0x000000,
        alpha: 0.06,
      });
      g.moveTo(mx + mw / 2, my)
        .lineTo(mx + mw / 2, my + mh)
        .stroke({ color: 0xb8a97e, width: 0.6 });
      // Река наискосок.
      g.moveTo(mx + mw * 0.62, my)
        .quadraticCurveTo(mx + mw * 0.5, my + mh * 0.5, mx + mw * 0.9, my + mh)
        .stroke({ color: 0x5a86b0, width: 1.2 });
      // Роща — пара пятен.
      g.circle(mx + mw * 0.22, my + mh * 0.28, mw * 0.08).fill(0x6f8f4a);
      g.circle(mx + mw * 0.34, my + mh * 0.22, mw * 0.06).fill(0x6f8f4a);
      // База — квадратик, маршрут — пунктир до цели.
      g.rect(mx + mw * 0.1, my + mh * 0.7, mw * 0.12, mh * 0.14).fill(0x4a4438);
      const route = [
        [0.22, 0.74],
        [0.38, 0.62],
        [0.5, 0.66],
        [0.62, 0.48],
        [0.76, 0.36],
      ];
      for (let i = 0; i < route.length - 1; i++) {
        const [ax, ay] = route[i];
        const [bx, by] = route[i + 1];
        g.moveTo(mx + mw * ax, my + mh * ay)
          .lineTo(
            mx + mw * (ax + (bx - ax) * 0.6),
            my + mh * (ay + (by - ay) * 0.6),
          )
          .stroke({ color: 0xb04a3a, width: 1 });
      }
      const [cx, cy] = [mx + mw * 0.82, my + mh * 0.3];
      const k = mw * 0.07;
      g.moveTo(cx - k, cy - k)
        .lineTo(cx + k, cy + k)
        .moveTo(cx + k, cy - k)
        .lineTo(cx - k, cy + k)
        .stroke({ color: 0xb04a3a, width: 1.3 });
      break;
    }
    case "lectern": {
      // Стул учителя: сиденье со спинкой — отличается от табурета ученика.
      // Спинка стоит **со стороны, противоположной столу**: штамп вращается
      // (§12.160), и спинка, нарисованная всегда сверху, в вертикальной парте
      // смотрела бы на стол. Стол ищем среди четырёх соседей; нет его — сверху.
      const [dx, dy] = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ].find(([ox, oy]) => tileDefAt(x + ox, y + oy)?.id === "desk_table") ?? [
        0, 1,
      ];
      shadowUnder(T * 0.26, T * 0.26, T * 0.48, T * 0.48);
      g.roundRect(px + T * 0.3, py + T * 0.3, T * 0.4, T * 0.4, 4).fill(
        shade(tint, 0.2),
      );
      // Спинка — полоска у края сиденья, дальнего от стола.
      const back = shade(tint, 0.35);
      if (dx !== 0) {
        const bx = dx > 0 ? px + T * 0.2 : px + T * 0.7;
        g.roundRect(bx, py + T * 0.3, T * 0.1, T * 0.4, 2).fill(back);
      } else {
        const by = dy > 0 ? py + T * 0.2 : py + T * 0.7;
        g.roundRect(px + T * 0.3, by, T * 0.4, T * 0.1, 2).fill(back);
      }
      break;
    }
    case "lab": {
      // Верстак с колбами — стекло с цветной жидкостью.
      shadowUnder(T * 0.1, T * 0.42, T * 0.8, T * 0.4);
      g.roundRect(px + T * 0.1, py + T * 0.42, T * 0.8, T * 0.4, 2).fill(
        0x6a6f7c,
      );
      g.rect(px + T * 0.1, py + T * 0.42, T * 0.8, 2).fill(0x9aa0ae);
      const fl = [0x7fd6a0, 0xb08fde, 0x6ee0e8];
      for (let i = 0; i < 3; i++) {
        const fx = px + T * 0.22 + i * T * 0.24;
        g.rect(fx + 2, py + T * 0.18, T * 0.08, T * 0.12).fill(0xc8d0dc);
        g.circle(fx + 2 + T * 0.04, py + T * 0.36, T * 0.09).fill(fl[i]);
        g.circle(fx + 2 + T * 0.04, py + T * 0.36, T * 0.09).stroke({
          color: 0xdde4ee,
          width: 1,
          alpha: 0.7,
        });
      }
      break;
    }
    case "bench": {
      g.rect(px, py, T, T).fill(0x4a4458);
      g.rect(px + 2, py + T * 0.3, T - 4, T * 0.4).fill(0x6c6580);
      g.rect(px + 2, py + T * 0.3, T - 4, 2).fill(0x9a92b0);
      g.circle(px + T * 0.3, py + T * 0.5, 2.5).fill(0x6ee0e8);
      g.circle(px + T * 0.7, py + T * 0.5, 2.5).fill(0xb08fde);
      g.rect(px, py, T, T).stroke({ color: dark, width: 1 });
      break;
    }
    case "shop": {
      // Верстак с тисками и шестернёй на стене.
      shadowUnder(T * 0.08, T * 0.4, T * 0.84, T * 0.42);
      g.rect(px + T * 0.08, py + T * 0.4, T * 0.84, T * 0.42).fill(0x6b5230);
      g.rect(px + T * 0.08, py + T * 0.4, T * 0.84, 2.5).fill(0x9c7a48);
      g.rect(px + T * 0.62, py + T * 0.3, T * 0.22, T * 0.14).fill(0x8a8f9c);
      g.circle(px + T * 0.3, py + T * 0.22, T * 0.14).fill(0x8a8f9c);
      g.circle(px + T * 0.3, py + T * 0.22, T * 0.06).fill(0x3a3d46);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.rect(
          px + T * 0.3 + Math.cos(a) * T * 0.15 - 1.5,
          py + T * 0.22 + Math.sin(a) * T * 0.15 - 1.5,
          3,
          3,
        ).fill(0x8a8f9c);
      }
      break;
    }
    case "ward": {
      // Койка с белым бельём и красным крестом на изголовье.
      const m = T * 0.14;
      shadowUnder(m, m, T - 2 * m, T - 2 * m);
      g.roundRect(px + m, py + m, T - 2 * m, T - 2 * m, 3).fill(0xdcdad2);
      g.roundRect(px + m + 2, py + m + 2, T - 2 * m - 4, T * 0.2, 2).fill(
        0xf4f2ea,
      );
      g.roundRect(px + m, py + T * 0.5, T - 2 * m, T * 0.36, 3).fill(0xb8c4cc);
      g.rect(px + T / 2 - 1.5, py + m - 3, 3, 8).fill(0xd64a5a);
      g.rect(px + T / 2 - 4, py + m - 0.5, 8, 3).fill(0xd64a5a);
      break;
    }
    case "post": {
      // Прилавок с навесом и весами.
      shadowUnder(T * 0.08, T * 0.5, T * 0.84, T * 0.34);
      g.rect(px + T * 0.08, py + T * 0.5, T * 0.84, T * 0.34).fill(0x7a5a34);
      g.rect(px + T * 0.08, py + T * 0.5, T * 0.84, 2.5).fill(0xa8824c);
      for (let i = 0; i < 4; i++) {
        g.rect(
          px + T * 0.1 + i * T * 0.21,
          py + T * 0.12,
          T * 0.1,
          T * 0.1,
        ).fill(i % 2 ? 0xd9b64a : 0xe6e1d2);
        g.rect(
          px + T * 0.2 + i * T * 0.21,
          py + T * 0.12,
          T * 0.1,
          T * 0.1,
        ).fill(i % 2 ? 0xe6e1d2 : 0xd9b64a);
      }
      g.rect(px + T * 0.08, py + T * 0.22, T * 0.84, 1.5).fill(0x3a2e1e);
      break;
    }
    case "relay": {
      // Пульт и мачта с антенной.
      shadowUnder(T * 0.15, T * 0.55, T * 0.7, T * 0.3);
      g.rect(px + T * 0.15, py + T * 0.55, T * 0.7, T * 0.3).fill(0x3a4048);
      g.circle(px + T * 0.3, py + T * 0.7, 2).fill(0x6cf0a0);
      g.circle(px + T * 0.45, py + T * 0.7, 2).fill(0xff9a3c);
      g.rect(px + T / 2 - 1, py + T * 0.12, 2, T * 0.45).fill(0x9aa0ae);
      g.moveTo(px + T * 0.3, py + T * 0.12)
        .lineTo(px + T / 2, py + T * 0.26)
        .lineTo(px + T * 0.7, py + T * 0.12)
        .stroke({ color: 0x9aa0ae, width: 1.5 });
      break;
    }
    default:
      break;
  }
}
