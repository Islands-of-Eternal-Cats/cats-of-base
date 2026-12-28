// Портал: первая сцена свежей партии.

import { prop as obliqueProp } from "../oblique.js";
import { tileDefAt } from "../labels.js";
import { TILE, cellNoise, shade } from "./const.js";
import { view34 } from "./view.js";
import { portalGfx, portalRubbleGfx } from "./stage.js";
import { drawFurniture } from "./furniture.js";
import { addSpark } from "./sparks.js";
import { play } from "../sound.js";
import { units } from "./cats.js";

// Портал (§12.372). Время — настенное, а не тики: это заставка партии, и
// на паузе она доигрывает, а на ×10 не проскакивает за кадр. Взводится на
// `ready`, запускается первым снимком, если мир свежий (тик у нуля), — у
// поднятой из сохранения партии портала нет.
// Кот **вываливается** из портала: падает, кувыркаясь на бок, лежит, пока
// кольцо схлопывается за ним, и только потом встаёт и отряхивается.
// Пауза перед порталом (§12.403): партия начинается тишиной над заваленной
// комнатой, и только потом в груде загорается кольцо. Отсчёт идёт с минуса,
// поэтому остальные отметки ниже не сдвигаются.
const PORTAL_DELAY = 1500;

const PORTAL_OPEN = 900; // кольцо раскрылось — кот вываливается, завал рассыпается

const PORTAL_CLEAR = 1150; // от завала под порталом не осталось ничего

const PORTAL_LAND = 1250; // упал на бок

const PORTAL_SHUT = 1500; // кольцо начинает схлопываться

const PORTAL_GONE = 2200; // кольца нет

const PORTAL_RISE = 2400; // кот начинает вставать

const PORTAL_UP = 2900; // встал — отряхивается

const PORTAL_END = 3150;

export let portalArmed = false;

export let portal = null; // { id, x, y, t, out }

export function startPortal(snap) {
  portalArmed = false;
  const e = snap.entities?.[0];
  if (!e || snap.tick > 2) return;
  portal = {
    id: e.id,
    x: (e.x + 0.5) * TILE,
    y: (e.y + 0.5) * TILE,
    t: -PORTAL_DELAY,
    out: false,
    landed: false,
    gone: false,
    // Бок, на который упадёт, — случайный, как у спящего (это вид).
    side: Math.random() < 0.5 ? -1 : 1,
  };
  // Завал на клетке портала (§12.403): тот же рисунок, что у настоящего
  // завала вокруг, — плоский или коробками 3/4.
  const g = portalRubbleGfx;
  g.clear();
  g.alpha = 1;
  const n = cellNoise(e.x, e.y);
  if (view34) {
    obliqueProp(g, "rubble", e.x, e.y, 0, n, { T: TILE, shade, tileDefAt });
  } else {
    drawFurniture(g, "rubble", e.x, e.y, 0, n);
  }
}

// Завал разлетается крошкой и оседает пылью (§12.403).
function portalCrumble(x, y) {
  const stones = [0x6b6052, 0x7d7262, 0x5a5145, 0x8a7f6c];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const v = 0.04 + Math.random() * 0.05;
    addSpark({
      kind: "chip",
      x: x + (Math.random() - 0.5) * TILE * 0.5,
      y: y + (Math.random() - 0.5) * TILE * 0.5,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 0.04,
      g: 0.0004,
      life: 650,
      max: 650,
      size: 2 + Math.random() * 2.5,
      color: stones[i % 4],
    });
  }
  portalDust(x, y);
}

// Сколько кота уже видно: до раскрытия кольца — нисколько, потом проявляется.
export function portalVeil(id) {
  if (!portal || portal.id !== id) return 1;
  return Math.max(0, Math.min(1, (portal.t - PORTAL_OPEN) / 150));
}

// Поза тела во время портала: падение с кувырком, лёжка, подъём, встряска.
// Пишет только `body` (поворот, сдвиг, сжатие), `scale.x` — разворот кота —
// не трогает. Прочие анимации пишут те же поля только на переходах, так что
// после портала всё возвращается в ноль одной записью.
function portalPose(c, t, side) {
  const lie = TILE * 0.1;
  const ease = (k) => 1 - (1 - k) ** 3;
  let rot;
  let dy = 0;
  let sy = 1;
  if (t < PORTAL_LAND) {
    const k = Math.max(0, (t - PORTAL_OPEN) / (PORTAL_LAND - PORTAL_OPEN));
    dy = lie - TILE * 0.6 * (1 - k * k); // падает с ускорением
    rot = side * (Math.PI / 2) * (0.2 + 0.8 * k); // и заваливается на бок
  } else if (t < PORTAL_RISE) {
    const k = (t - PORTAL_LAND) / 180;
    dy = lie - (k < 1 ? Math.sin(Math.PI * k) * TILE * 0.08 : 0); // отскок
    rot = side * (Math.PI / 2);
  } else if (t < PORTAL_UP) {
    const k = ease((t - PORTAL_RISE) / (PORTAL_UP - PORTAL_RISE));
    rot = side * (Math.PI / 2) * (1 - k);
    dy = lie * (1 - k);
    sy = 1 - 0.14 * Math.sin(Math.PI * k);
  } else {
    const k = (t - PORTAL_UP) / (PORTAL_END - PORTAL_UP);
    rot = Math.sin((t - PORTAL_UP) * 0.06) * 0.14 * (1 - k); // отряхивается
  }
  c.body.rotation = rot;
  c.body.y = dy;
  c.body.scale.y = sy;
}

function portalDust(x, y) {
  for (let j = 0; j < 8; j++) {
    const a = (j / 8) * Math.PI * 2 + Math.random() * 0.5;
    addSpark({
      kind: "dust",
      x,
      y: y + TILE * 0.2,
      vx: Math.cos(a) * 0.03,
      vy: Math.sin(a) * 0.015 - 0.008,
      g: 0,
      life: 600,
      max: 600,
      size: 2.5 + Math.random() * 2,
      color: 0xa8a49a,
    });
  }
}

function portalBurst(x, y, n, speed0) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const v = speed0 * (0.6 + Math.random() * 0.6);
    addSpark({
      kind: "spark",
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      g: 0,
      life: 700,
      max: 700,
      size: 1.2 + Math.random() * 1.4,
      color: [0xb59cff, 0xd9ccff, 0x8a6cff][i % 3],
    });
  }
}

export function stepPortal(deltaMS) {
  if (!portal) return;
  const p = portal;
  p.t += deltaMS;
  const c = units.get(p.id);
  if (!p.out && p.t >= PORTAL_OPEN) {
    p.out = true;
    portalBurst(p.x, p.y, 18, 0.06);
    portalCrumble(p.x, p.y);
    play("portal");
  }
  // Завал гаснет за четверть секунды после раскрытия (§12.403).
  portalRubbleGfx.alpha =
    p.t < PORTAL_OPEN
      ? 1
      : Math.max(0, 1 - (p.t - PORTAL_OPEN) / (PORTAL_CLEAR - PORTAL_OPEN));
  if (!p.landed && p.t >= PORTAL_LAND) {
    p.landed = true;
    portalDust(p.x, p.y);
    play("puff");
  }
  if (!p.gone && p.t >= PORTAL_GONE) {
    p.gone = true;
    portalBurst(p.x, p.y, 10, 0.03);
  }
  const g = portalGfx;
  g.clear();
  if (p.t >= PORTAL_END) {
    portal = null;
    portalRubbleGfx.clear();
    if (c) {
      c.alpha = c.down ? 0.55 : 1;
      c.body.rotation = 0;
      c.body.y = c.down ? TILE * 0.1 : 0;
      c.body.scale.y = 1;
      // Если ядро уже уложило кота, пусть снимок положит его своим боком.
      c.down = false;
    }
    return;
  }
  if (c) {
    c.alpha = portalVeil(p.id);
    if (p.t >= PORTAL_OPEN) portalPose(c, p.t, p.side);
  }
  const ease = (k) => 1 - (1 - k) ** 3;
  const R = TILE * 0.62;
  const open = ease(Math.min(1, p.t / PORTAL_OPEN));
  const shut =
    p.t > PORTAL_SHUT
      ? ease(Math.min(1, (p.t - PORTAL_SHUT) / (PORTAL_GONE - PORTAL_SHUT)))
      : 0;
  const r = R * open * (1 - shut);
  if (r < 0.5) return;
  const { x, y } = p;
  const spin = p.t * 0.005;
  const pulse = 0.85 + 0.15 * Math.sin(p.t * 0.012);
  g.circle(x, y, r * 1.35).fill({ color: 0x8a6cff, alpha: 0.12 * pulse });
  g.circle(x, y, r).fill({ color: 0x241a46, alpha: 0.85 });
  g.circle(x, y, r).stroke({ color: 0xb59cff, width: 2.2, alpha: 0.9 });
  // Вихрь: три дуги, закрученные к центру.
  for (let i = 0; i < 3; i++) {
    for (const [k, w, a] of [
      [0.78, 1.6, 0.75],
      [0.5, 1.3, 0.6],
    ]) {
      const a0 = spin * (k > 0.6 ? 1 : -1.4) + (i * Math.PI * 2) / 3;
      const rr = r * k;
      g.moveTo(x + Math.cos(a0) * rr, y + Math.sin(a0) * rr)
        .arc(x, y, rr, a0, a0 + 1.6)
        .stroke({ color: 0xd9ccff, width: w, alpha: a });
    }
  }
  g.circle(x, y, r * 0.22 * pulse).fill({ color: 0xf0eaff, alpha: 0.8 });
}

export function setPortalArmed(v) {
  portalArmed = v;
}

export function setPortal(v) {
  portal = v;
}
