// Фигурка кота: силуэт, одежда, инструмент в руке.

import { TILE, itemColor, shade } from "./const.js";
import { meta } from "../state.js";

// Силуэт кота (§12.109): уши, корпус, хвост — и жилет, когда кот экипирован.
//
// До этого кот был кругом, и три кота на базе различались **только заливкой**.
// Круг честно отвечал на «здесь кто-то есть» и молчал обо всём остальном: куда
// он идёт, надето ли на нём хоть что-нибудь. Ради этого приходилось кликать, то
// есть карта не отвечала на вопросы, ради которых на неё и смотрят.
//
// Рисуется примитивами, а не спрайтом, по трём причинам: масштабируется вместе
// с `world.scale` без второго набора картинок под каждый dpr, перекрашивается
// той же палитрой `COLORS.unit`, что и раньше (цветовой словарь не тронут), и
// не заводит загрузку ассетов ради фигурки в 24 px. Фотореализм из `mockup/`
// сюда не влезает вовсе — он ушёл в портреты панелей, где для него есть место.
//
// Порядок слоёв значим: хвост уходит **за** корпус, поэтому рисуется первым.
// Обводка — не `stroke` по общему контуру (он обвёл бы и границы ушей о
// корпус, превратив силуэт в чертёж), а тёмная копия шире фигуры под ней.
// Ветка `cat-figure`: эспер — **прямоходящая фигурка**, как персонаж в SS13,
// а не кружок с ушами. Мокап (`mockup/esper-idle-v1.png`) обещает солдата в
// разгрузке, и круг на карте рассказывал другую игру. Пропорции — чиби: голова
// в треть роста, короткие ноги, толстая обводка, — иначе на большой базе при
// `world.scale < 1` фигура становится палочкой. Смотрит вправо; зеркало —
// `scale.x`. Начало координат остаётся в середине клетки: метки состояний и
// кольца стоят относительно него и лишь подняты на `MARK_LIFT`.
export const MARK_LIFT = TILE * 0.22;

// Инструмент в лапе (§12.252): молоток у стройки, лом у сноса. Держится у кисти
// и продолжает руку — рисуется один раз при создании кота.
export function drawTool(g, crowbar) {
  const r = TILE * 0.3;
  const dark = 0x0b0d12;
  if (crowbar) {
    // Лом держат **поперёк** руки, под прямым углом: продолжая руку, он
    // читался её гнущимся продолжением — щупальцем. Сталь, а не красный:
    // красным у сноса уже говорит крест на клетке. Рабочий конец — на `−x`
    // руки: на ударе (рука вперёд) он смотрит вниз, в клетку.
    const path = (q) =>
      q
        .moveTo(r * 0.3, r * 0.62)
        .lineTo(-r * 0.95, r * 0.62)
        .lineTo(-r * 1.1, r * 0.8);
    path(g).stroke({ color: dark, width: 3.2, cap: "round", join: "round" });
    path(g).stroke({
      color: 0x8a909c,
      width: 1.6,
      cap: "round",
      join: "round",
    });
  } else {
    g.roundRect(-r * 0.08, r * 0.6, r * 0.16, r * 0.6, 1).fill(0x8a6a3a);
    g.roundRect(-r * 0.3, r * 1.12, r * 0.6, r * 0.26, 1.5)
      .fill(0xaab0bc)
      .stroke({ color: dark, width: 1 });
  }
  return g;
}

// Лупа обследования (§12.379): ручка продолжает руку, стекло — у кисти.
// Голубое стекло с бликом — не металл инструмента: это взгляд, а не удар.
export function drawLens(g) {
  const r = TILE * 0.3;
  const dark = 0x0b0d12;
  g.roundRect(-r * 0.07, r * 0.6, r * 0.14, r * 0.42, 1).fill(0x6a4a2a);
  g.circle(0, r * 1.3, r * 0.34)
    .fill({ color: 0xa8d8f0, alpha: 0.55 })
    .stroke({ color: dark, width: 2.4 });
  g.circle(0, r * 1.3, r * 0.34).stroke({ color: 0xc9a24a, width: 1.2 });
  g.circle(-r * 0.1, r * 1.2, r * 0.08).fill({ color: 0xffffff, alpha: 0.85 });
  return g;
}

// Что видно на силуэте: одежда, рюкзак и приборы на поясе (цветами предметов).
export function wornLook(gear) {
  const items = (gear ?? []).map((i) => meta?.items?.[i]).filter(Boolean);
  const dress = (it) => (it.force ?? 0) > 0;
  const back = (gear ?? []).find((i) => meta?.items?.[i]?.slot === "back");
  return {
    suit: items.some(dress),
    pack: back === undefined ? null : itemColor(back),
    // Вместительный рюкзак и на карте крупнее (§12.664).
    bulk: Math.min(1.5, 0.75 + (meta?.items?.[back]?.pockets ?? 0) / 12),
    belt: items.filter((it) => !dress(it) && it.slot !== "back").map((it) => it.color ?? "#8fd6d0"),
  };
}

/// Объём кота для света (`hdr.js`): те же части, что рисует `drawCat`, но
/// телами — голова шаром, корпус, руки и лапы капсулами (вертикальная ось,
/// `rx` — полуширина, `ry` — радиус скругления торцов). Порядок — **от
/// ближнего к дальнему**: где части перекрылись, свет берёт первую. Обводка
/// входит в тело, иначе тёмный кант остался бы плоским ободком. Числа обязаны
/// ходить вместе с `drawCat`: разойдутся — шар уедет с нарисованной головы.
/// `arm` — часть в координатах узла передней руки (она машет, §12.252).
export function catShapes() {
  const r = TILE * 0.3;
  const hr = r * 0.82 * 1.16;
  const hy = -r * 1.3;
  const legs = [-r * 0.42, r * 0.02].map((lx) => ({
    cx: lx + r * 0.21,
    y0: r * 0.35 - 1,
    y1: r * 1.18,
    rx: r * 0.21 + 1,
    ry: r * 0.21 + 1,
  }));
  return {
    reach: r * 2.6,
    parts: [
      { cx: 0, y0: hy - hr, y1: hy + hr, rx: hr, ry: hr },
      {
        arm: true,
        cx: 0,
        y0: -r * 0.05 - 1,
        y1: r * 0.7 + 1,
        rx: r * 0.17 + 1,
        ry: r * 0.17 + 1,
      },
      {
        cx: 0,
        y0: -r * 0.55 - 1.5,
        y1: r * 0.5 + 1.5,
        rx: r * 0.75 + 1.5,
        ry: r * 0.4,
      },
      {
        cx: -r * 0.81,
        y0: -r * 0.4 - 1,
        y1: r * 0.35 + 1,
        rx: r * 0.17 + 1,
        ry: r * 0.17 + 1,
      },
      ...legs,
    ],
  };
}

// `back` — кот со спины (§12.280): тот, кто сидит за столом брифинга ниже его
// середины, смотрит от зрителя. Нет морды и розового в ушах, хвост лежит
// поверх корпуса, а не за ним, нагрудных подсумков не видно — лямки и ремень
// остаются: они и сзади те же.
export function drawCat(
  g,
  fur,
  worn,
  arm,
  asleep = false,
  drowsy = false,
  back = false,
) {
  const r = TILE * 0.3;
  const geared = !!worn?.suit;
  const belt = worn?.belt ?? [];
  const dark = 0x0b0d12;
  const furDark = shade(fur, -0.3);
  const suit = 0x2c2e27;
  const suitLight = 0x474a3d;
  const boot = 0x1f1b16;

  // Хвост — за спиной, влево и вниз; единственное, по чему виден разворот у
  // стоящего. Со спины он рисуется последним, поверх корпуса (см. ниже).
  const tail = (from, ctrl, to) => {
    for (const [w, col] of [
      [r * 0.5, dark],
      [r * 0.3, fur],
    ]) {
      g.moveTo(...from)
        .quadraticCurveTo(...ctrl, ...to)
        .stroke({ color: col, width: w, cap: "round" });
    }
  };
  if (!back)
    tail([-r * 0.4, r * 0.55], [-r * 1.4, r * 0.9], [-r * 1.35, -r * 0.1]);

  // Рюкзак (§12.663) — за корпусом: сбоку видно, как он выступает за спину, со спины он
  // рисуется поверх (см. ниже).
  const pack = worn?.pack ?? null;
  const bulk = worn?.bulk ?? 1;
  if (pack !== null && !back) {
    // Растёт вверх и назад: низ и спина на месте.
    const h = r * 1.06 * bulk;
    const w = r * (1.1 * bulk);
    const x = -r * 0.5 - w;
    const y = r * 0.4 - h;
    g.roundRect(x - r * 0.12, y - r * 0.12, w + r * 0.24, h + r * 0.24, r * 0.3).fill(dark);
    g.roundRect(x, y, w, h, r * 0.22).fill(pack);
    g.roundRect(x, y, w, h * 0.38, r * 0.2).fill(shade(pack, 0.18));
    g.rect(x, y + h * 0.36, w, r * 0.1).fill(shade(pack, -0.4));
  }

  // Ноги и ботинки. Обводка — тёмная копия шире фигуры (см. корпус).
  for (const [k, col] of [
    [1, dark],
    [0, geared ? suit : furDark],
  ]) {
    for (const lx of [-r * 0.42, r * 0.02]) {
      g.roundRect(
        lx - k,
        r * 0.35 - k,
        r * 0.42 + 2 * k,
        r * 0.8 + 2 * k,
        r * 0.15,
      ).fill(col);
    }
  }
  for (const lx of [-r * 0.42, r * 0.02]) {
    g.roundRect(lx, r * 0.88, r * 0.46, r * 0.3, r * 0.1).fill(boot);
  }

  // Корпус: у голого кота — мех, у экипированного — тёмный комбинезон с
  // разгрузкой. Форма одна, чтобы силуэт не менялся от одежды.
  for (const [k, col] of [
    [1.5, dark],
    [0, geared ? suit : furDark],
  ]) {
    g.roundRect(
      -r * 0.75 - k,
      -r * 0.55 - k,
      r * 1.5 + 2 * k,
      r * 1.05 + 2 * k,
      r * 0.3,
    ).fill(col);
  }
  // Руки по бокам. Передняя (по ходу взгляда, `+x`) — отдельный узел `arm`
  // с началом в плече: ею кот машет на стройке и сносе (§12.252, `hammerUnit`).
  // Рисуется она тем же выражением, что задняя, только в координатах плеча.
  arm.clear();
  for (const [k, col] of [
    [1, dark],
    [0, geared ? suit : furDark],
  ]) {
    g.roundRect(
      -r * 0.98 - k,
      -r * 0.4 - k,
      r * 0.34 + 2 * k,
      r * 0.75 + 2 * k,
      r * 0.15,
    ).fill(col);
    arm
      .roundRect(
        -r * 0.17 - k,
        -r * 0.05 - k,
        r * 0.34 + 2 * k,
        r * 0.75 + 2 * k,
        r * 0.15,
      )
      .fill(col);
  }
  if (geared) {
    // Разгрузка: две лямки, два подсумка, ремень. Это и есть «комплект надет»
    // (§12.34) — сила отряда, видимая с карты.
    g.rect(-r * 0.5, -r * 0.55, r * 0.22, r * 1.05).fill(suitLight);
    g.rect(r * 0.28, -r * 0.55, r * 0.22, r * 1.05).fill(suitLight);
    if (!back) {
      g.roundRect(-r * 0.45, -r * 0.05, r * 0.36, r * 0.34, 1.5).fill(0x6b6a4e);
      g.roundRect(r * 0.09, -r * 0.05, r * 0.36, r * 0.34, 1.5).fill(0x6b6a4e);
    }
    g.rect(-r * 0.75, r * 0.3, r * 1.5, r * 0.12).fill(0x8a7a3a);
  } else if (back) {
    // Спина — ровный мех без грудки, по хребту чуть темнее.
    g.roundRect(-r * 0.1, -r * 0.5, r * 0.2, r * 0.8, r * 0.1).fill({
      color: shade(fur, -0.15),
      alpha: 0.8,
    });
    if (belt.length)
      g.rect(-r * 0.75, r * 0.3, r * 1.5, r * 0.12).fill(0x5a4a2a);
  } else {
    // Светлая грудка — как у большинства окрасов.
    g.ellipse(0, -r * 0.05, r * 0.32, r * 0.42).fill({
      color: shade(fur, 0.35),
      alpha: 0.9,
    });
    // Прибор без комбинезона держится на простом ремне.
    if (belt.length)
      g.rect(-r * 0.75, r * 0.3, r * 1.5, r * 0.12).fill(0x5a4a2a);
  }
  if (pack !== null && back) {
    const w = r * 1.04 * bulk;
    const h = r * 0.82 * bulk;
    g.roundRect(-w / 2 - r * 0.08, r * 0.22 - h, w + r * 0.16, h + r * 0.16, r * 0.24).fill(dark);
    g.roundRect(-w / 2, r * 0.3 - h, w, h, r * 0.18).fill(pack);
    g.rect(-w / 2, -r * 0.2, w, r * 0.09).fill(shade(pack, -0.35));
    g.roundRect(-r * 0.25, -r * 0.04, r * 0.5, r * 0.26, 1.5).fill(shade(pack, -0.2));
  } else if (pack !== null) {
    // Лямка на груди: рюкзак виден и под разгрузкой комбинезона.
    g.rect(-r * 0.46, -r * 0.5, r * 0.13, r * 0.78).fill(shade(pack, -0.2));
  }
  // Приборы на поясе — коробочки цвета предмета с огоньком, по ходу взгляда.
  belt.forEach((col, k) => {
    const bx = r * 0.2 - k * r * 0.5;
    g.roundRect(bx - 1, r * 0.18 - 1, r * 0.42 + 2, r * 0.36 + 2, 2).fill(dark);
    g.roundRect(bx, r * 0.18, r * 0.42, r * 0.36, 1.5).fill(col);
    g.circle(bx + r * 0.3, r * 0.3, r * 0.06).fill(0xf4f0d0);
  });

  // Голова с ушами — поверх корпуса, чуть к правому плечу (смотрит вправо).
  const hy = -r * 1.3;
  const hr = r * 0.82;
  for (const [k, col] of [
    [1.16, dark],
    [1.0, fur],
  ]) {
    for (const sx of [-1, 1]) {
      g.moveTo(sx * hr * 0.75 * k, hy - hr * 0.35 * k)
        .lineTo(sx * hr * 0.5 * k, hy - hr * 1.35 * k)
        .lineTo(sx * hr * 0.05 * k, hy - hr * 0.7 * k)
        .closePath()
        .fill(col);
    }
    g.circle(0, hy, hr * k).fill(col);
  }
  if (back) {
    // Затылок: розового в ушах не видно, пятно окраса — на макушке, а
    // хвост — поверх корпуса, вниз и в сторону.
    g.ellipse(0, hy - hr * 0.35, hr * 0.42, hr * 0.28).fill({
      color: furDark,
      alpha: 0.7,
    });
    tail([0, r * 0.25], [r * 0.15, r * 1.25], [r * 1.0, r * 1.05]);
    return;
  }
  for (const sx of [-1, 1]) {
    g.moveTo(sx * hr * 0.6, hy - hr * 0.5)
      .lineTo(sx * hr * 0.48, hy - hr * 1.1)
      .lineTo(sx * hr * 0.2, hy - hr * 0.72)
      .closePath()
      .fill({ color: 0xe8a0a0, alpha: 0.8 });
  }
  // Морда: глаза со зрачками, нос. Глаза сдвинуты по ходу взгляда.
  if (asleep) {
    // Закрытые глаза — дуги вниз.
    for (const ex of [hr * 0.12, hr * 0.54]) {
      g.moveTo(ex - hr * 0.17, hy - hr * 0.1)
        .quadraticCurveTo(ex, hy + hr * 0.08, ex + hr * 0.17, hy - hr * 0.1)
        .stroke({ color: dark, width: 1.4, cap: "round" });
    }
  } else if (drowsy) {
    // Полуприкрытые: нижняя половина глаза со зрачком, сверху — веко дугой
    // **в ширину самого глаза**. Шире — и два века сходятся в одну черту над
    // переносицей, то есть в монобровь (глаза стоят в 0.42·hr друг от друга).
    for (const ex of [hr * 0.1, hr * 0.52]) {
      const ey = hy - hr * 0.08;
      const r = hr * 0.17;
      g.moveTo(ex - r, ey)
        .arc(ex, ey, r, Math.PI, 0, true)
        .closePath()
        .fill(0xf2f6e8);
      g.moveTo(ex - hr * 0.04, ey)
        .arc(ex + hr * 0.04, ey, hr * 0.08, Math.PI, 0, true)
        .closePath()
        .fill(dark);
      g.moveTo(ex - r, ey + hr * 0.02)
        .quadraticCurveTo(ex, ey - hr * 0.1, ex + r, ey + hr * 0.02)
        .stroke({ color: dark, width: 1.2, cap: "round" });
    }
  } else {
    g.ellipse(hr * 0.1, hy - hr * 0.1, hr * 0.2, hr * 0.24).fill(0xf2f6e8);
    g.ellipse(hr * 0.52, hy - hr * 0.1, hr * 0.2, hr * 0.24).fill(0xf2f6e8);
    g.ellipse(hr * 0.14, hy - hr * 0.08, hr * 0.09, hr * 0.18).fill(dark);
    g.ellipse(hr * 0.56, hy - hr * 0.08, hr * 0.09, hr * 0.18).fill(dark);
  }
  g.circle(hr * 0.72, hy + hr * 0.22, hr * 0.11).fill(0xe8a0a0);
  // Тёмное пятно на лбу — окрас, а не состояние.
  g.ellipse(-hr * 0.35, hy - hr * 0.45, hr * 0.32, hr * 0.22).fill({
    color: furDark,
    alpha: 0.7,
  });
}
