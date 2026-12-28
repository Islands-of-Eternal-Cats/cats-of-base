// Искры, крошки и пыль.

import { COLORS, TILE } from "./const.js";
import { play } from "../sound.js";
import { meta, speed } from "../state.js";
import { sparkGfx } from "./stage.js";
import { HAMMER_SPEED_CAP } from "./motion.js";

// Частицы: простые записи в массиве, рисуются одним `sparkGfx`. Случайность
// здесь законна — это вид, а не мир (инвариант 2 про ядро). Время — `speed`,
// как у доли тика: на паузе искры висят в воздухе вместе с котами.
const sparks = [];

const SPARKS_MAX = 240;

export function addSpark(p) {
  if (sparks.length >= SPARKS_MAX) sparks.shift();
  sparks.push(p);
}

export function spawnHit(x, y, demolish) {
  const n = demolish ? 4 : 3;
  for (let i = 0; i < n; i++) {
    addSpark(
      demolish
        ? {
            kind: "chip",
            x,
            y,
            vx: (Math.random() - 0.5) * 0.16,
            vy: -0.05 - Math.random() * 0.06,
            g: 0.0005,
            life: 450,
            max: 450,
            size: 1.5 + Math.random() * 1.5,
            color: 0x8a8f9a,
          }
        : {
            kind: "spark",
            x,
            y,
            vx: (Math.random() - 0.5) * 0.08,
            vy: -0.05 - Math.random() * 0.06,
            g: 0.0001,
            life: 380,
            max: 380,
            size: 1.2 + Math.random(),
            color: COLORS.scrap,
          },
    );
  }
}

// Клетка достроена или снесена: облачко пыли. Сравниваем карту с прошлой;
// много изменившихся разом — это загрузка или новая партия, а не работа.
export function puffChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length || !meta) return;
  const W = meta.width;
  const changed = [];
  for (let i = 0; i < next.length; i++) {
    if (prev[i] !== next[i]) changed.push(i);
    if (changed.length > 12) return;
  }
  if (changed.length) play("puff");
  for (const i of changed) {
    const x = ((i % W) + 0.5) * TILE;
    const y = (Math.floor(i / W) + 0.5) * TILE;
    for (let j = 0; j < 7; j++) {
      const a = (j / 7) * Math.PI * 2 + Math.random() * 0.5;
      addSpark({
        kind: "dust",
        x,
        y,
        vx: Math.cos(a) * 0.035,
        vy: Math.sin(a) * 0.035 - 0.01,
        g: 0,
        life: 550,
        max: 550,
        size: 3 + Math.random() * 2,
        color: 0xa8a49a,
      });
    }
  }
}

let sparksDrawn = false;

export function stepSparks(deltaMS) {
  if (!sparks.length) {
    if (sparksDrawn) sparkGfx.clear();
    sparksDrawn = false;
    return;
  }
  const dt = deltaMS * Math.min(speed, HAMMER_SPEED_CAP);
  const g = sparkGfx;
  g.clear();
  let w = 0;
  for (const p of sparks) {
    p.life -= dt;
    if (p.life <= 0) continue;
    p.vy += p.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const f = p.life / p.max;
    if (p.kind === "glint") {
      // Блик — четырёхлучевая звёздочка, разгорается и гаснет.
      const a = Math.sin(Math.PI * f);
      const s = p.size * (0.6 + 0.6 * a);
      g.moveTo(p.x - s, p.y)
        .lineTo(p.x + s, p.y)
        .moveTo(p.x, p.y - s)
        .lineTo(p.x, p.y + s)
        .stroke({ color: p.color, width: 1, alpha: a });
      g.circle(p.x, p.y, s * 0.3).fill({ color: 0xffffff, alpha: a });
    } else if (p.kind === "dust") {
      g.circle(p.x, p.y, p.size * (1.8 - f)).fill({
        color: p.color,
        alpha: 0.35 * f,
      });
    } else if (p.kind === "chip") {
      g.rect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size).fill({
        color: p.color,
        alpha: f,
      });
    } else {
      g.circle(p.x, p.y, p.size).fill({ color: p.color, alpha: f });
    }
    sparks[w++] = p;
  }
  sparks.length = w;
  sparksDrawn = true;
}
