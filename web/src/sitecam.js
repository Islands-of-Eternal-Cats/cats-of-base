// Камера карты штаба (§12.556): карта во весь экран, панели лежат поверх неё.
//
// Двигается она окном `viewBox`, а не трансформом: контуры и подписи остаются
// векторными на любом масштабе. О мире камера не знает ничего — ей называют
// поле, точки кадра и чем рисовать мини-карту.
//
// Жесты — те же, что у карты базы (§12.321): протяжка с инерцией, колесо мыши —
// плавный зум к курсору, два пальца на трекпаде — сдвиг, щипок — зум.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const TAP = 5; // px: дальше — протяжка, а не клик
const GAP = 200; // мс тишины — и жест колеса опознаётся заново
const EDGE = 24; // полоса у края карты
const EDGE_WAIT = 180; // мс: мышь по пути к кнопкам карту не дёргает
const MOVE_KEYS = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

export function siteCam({
  stage, // узел карты: по нему тянут
  svg,
  mini, // canvas мини-карты
  world, // поле карты: { x, y, w, h }
  pads, // { left, right, top, bottom } — сколько местности испечено за краем поля
  panels, // () => { left, right, pad, low, rects } — что закрыто панелями
  wheelKind,
  edgeOn, // () => можно ли сейчас ехать от края экрана
  onLevel, // ({ in, out }) — есть ли куда жать кнопками
  drawMini, // (ctx) — содержимое мини-карты в координатах поля
}) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cam = { x: world.x + world.w / 2, y: world.y + world.h / 2, z: 1 };
  let W = 0;
  let H = 0;
  let goal = 1; // куда едет масштаб
  let anchor = null; // точка поля, что держится под курсором
  let fly = null;
  let vel = null;
  let miniDirty = true;
  // Запас за краем поля сейчас: догоняет панели плавно, иначе свёрнутый список
  // дёргал бы карту.
  let room = null;
  let shown = "";
  let level = "";
  const life = new AbortController();
  const on = (el, type, fn, opts) =>
    el.addEventListener(type, fn, { signal: life.signal, ...opts });

  const zmin = () => Math.max(W / world.w, H / world.h) || 1;
  const zmax = () => zmin() * 3.4;
  const levels = () => [zmin(), zmin() * 1.75, zmin() * 3];
  const nextLevel = (d) =>
    d > 0
      ? levels().find((v) => v > goal * 1.04)
      : levels().findLast((v) => v < goal * 0.96);
  const stop = () => {
    fly = anchor = vel = null;
    goal = cam.z;
  };
  // Край поля можно утянуть из-под панелей: ни один гекс не закрыт насовсем.
  const bound = (dt = 0) => {
    cam.z = clamp(cam.z, zmin(), zmax());
    const p = panels();
    const want = [p.left + 16, W - p.pad + 16, H - p.low + 16];
    const k = calm || !room ? 1 : 1 - Math.exp(-dt / 90);
    room = want.map((v, i) => {
      const from = room?.[i] ?? v;
      return Math.abs(v - from) < 0.5 ? v : from + (v - from) * k;
    });
    const l = Math.min(room[0] / cam.z, pads.left);
    const r = Math.min(room[1] / cam.z, pads.right);
    const d = Math.min(room[2] / cam.z, pads.bottom);
    const a = W / 2 / cam.z;
    const b = H / 2 / cam.z;
    const x0 = world.x + a - l;
    const y0 = world.y + b;
    cam.x = clamp(cam.x, x0, Math.max(x0, world.x + world.w - a + r));
    cam.y = clamp(cam.y, y0, Math.max(y0, world.y + world.h - b + d));
  };
  const zoomAt = (z, x = W / 2, y = H / 2, now = false) => {
    fly = vel = null;
    goal = clamp(z, zmin(), zmax());
    anchor = {
      x,
      y,
      a: cam.x + (x - W / 2) / cam.z,
      b: cam.y + (y - H / 2) / cam.z,
    };
    if (calm || now) cam.z = goal;
  };
  const flyTo = (x, y, z) => {
    anchor = vel = null;
    goal = z;
    fly = { x0: cam.x, y0: cam.y, z0: cam.z, x, y, z, t: calm ? 1 : 0 };
  };
  // Кадр вписывается в место между панелями, а не в центр окна.
  const frame = (pts, max = zmax()) => {
    if (!pts.length || !W) return;
    const p = panels();
    const [L, R, T, B] = [p.left + 34, p.right - 34, 60, H - 150];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    const z = clamp(
      Math.min((R - L) / (x1 - x0 + 170), (B - T) / (y1 - y0 + 150)),
      zmin(),
      Math.max(zmin(), max),
    );
    flyTo(
      (x0 + x1) / 2 - ((L + R) / 2 - W / 2) / z,
      (y0 + y1) / 2 - ((T + B) / 2 - H / 2) / z,
      z,
    );
  };
  // Выбранное оказалось под панелью или за экраном — карта подвигается ровно
  // настолько, чтобы его было видно.
  const reveal = ([a, b]) => {
    if (!W || !H) return;
    const { left, right, pad, low, rects } = panels();
    const x = W / 2 + (a - cam.x) * cam.z;
    const y = H / 2 + (b - cam.y) * cam.z;
    const under = rects.some(
      ([x0, y0, w, h]) =>
        x > x0 - 34 && x < x0 + w + 34 && y > y0 - 34 && y < y0 + h + 34,
    );
    if (!under && x > 34 && x < W - 34 && y > 34 && y < H - 60) return;
    const L = left + 70;
    const nx = clamp(x, L, Math.max(L, right - 70));
    const ny = clamp(y, 70, nx > pad - 40 ? low - 70 : H - 80);
    flyTo(cam.x + (x - nx) / cam.z, cam.y + (y - ny) / cam.z, cam.z);
  };
  const step = (d) => {
    const v = nextLevel(d);
    if (v) zoomAt(v);
  };

  // --- мышь и пальцы ---
  const local = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const ptr = new Map();
  let start = null;
  let last = null;
  let lastAt = 0;
  let pinch = 0;
  let moved = false;
  let mouse = null;
  let edgeFor = 0;
  // Клик по карте решается на отпускании: слои карты ловят `mousedown`, а с него
  // же начинается протяжка. Поэтому настоящее нажатие до них не доходит, а
  // отпускание без сдвига отдаёт им его заново — тем же событием.
  on(
    stage,
    "mousedown",
    (e) => {
      if (!e.siteTap) e.stopImmediatePropagation();
    },
    { capture: true },
  );
  on(stage, "pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button > 2) return;
    ptr.set(e.pointerId, local(e));
    start = last = local(e);
    lastAt = performance.now();
    moved = false;
    pinch = 0;
    stop();
  });
  on(window, "pointermove", (e) => {
    const p = local(e);
    mouse =
      e.pointerType === "touch"
        ? null
        : { x: p[0], y: p[1], cx: e.clientX, cy: e.clientY, at: e.target };
    if (!ptr.has(e.pointerId)) return;
    ptr.set(e.pointerId, p);
    if (ptr.size === 2) {
      const [a, b] = [...ptr.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) {
        zoomAt((cam.z * d) / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, true);
        moved = true;
      }
      pinch = d;
      last = null;
      return;
    }
    const now = performance.now();
    if (!last) {
      last = p;
      lastAt = now;
      return;
    }
    if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) < TAP) return;
    moved = true;
    stage.classList.add("drag");
    const dt = Math.max(8, now - lastAt);
    const dx = (p[0] - last[0]) / cam.z;
    const dy = (p[1] - last[1]) / cam.z;
    cam.x -= dx;
    cam.y -= dy;
    const o = vel ?? [0, 0];
    vel = [o[0] * 0.6 - (dx / dt) * 0.4, o[1] * 0.6 - (dy / dt) * 0.4];
    const speed = Math.hypot(...vel) * cam.z;
    if (speed > 1.4) vel = vel.map((v) => (v * 1.4) / speed);
    last = p;
    lastAt = now;
  });
  const up = (e) => {
    if (!ptr.delete(e.pointerId)) return;
    stage.classList.remove("drag");
    if (calm || !last || performance.now() - lastAt > 60) vel = null;
    last = null;
    pinch = 0;
    if (moved || ptr.size || e.type !== "pointerup" || e.button !== 0) return;
    const at = document.elementFromPoint(e.clientX, e.clientY);
    if (!at || !stage.contains(at)) return;
    const tap = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
    });
    tap.siteTap = true;
    at.dispatchEvent(tap);
  };
  on(window, "pointerup", up);
  on(window, "pointercancel", up);
  on(document, "mouseleave", () => (mouse = null));
  on(stage, "contextmenu", (e) => e.preventDefault());
  on(stage, "dragstart", (e) => e.preventDefault());

  let wheel = null; // { kind, at }
  on(
    stage,
    "wheel",
    (e) => {
      e.preventDefault();
      const now = performance.now();
      if (e.ctrlKey || !wheel || now - wheel.at > GAP)
        wheel = { kind: wheelKind(e), at: now };
      wheel.at = now;
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      if (wheel.kind === "pad") {
        const side = e.shiftKey && !dx;
        stop();
        cam.x += (side ? dy : dx) / cam.z;
        cam.y += (side ? 0 : dy) / cam.z;
      } else if (dy && wheel.kind === "pinch")
        zoomAt(cam.z * Math.exp(-clamp(dy, -40, 40) * 0.01), ...local(e), true);
      else if (dy)
        zoomAt(
          goal * Math.pow(1.16, -Math.sign(dy) * clamp(Math.abs(dy) / 100, 1, 4)),
          ...local(e),
        );
    },
    { passive: false },
  );
  // Сафари шлёт щипок своими событиями; пришедший ещё и колесом — не удваиваем.
  let pinched = 1;
  on(stage, "gesturestart", (e) => {
    e.preventDefault();
    pinched = 1;
  });
  on(stage, "gesturechange", (e) => {
    e.preventDefault();
    const k = e.scale / pinched;
    pinched = e.scale;
    if (wheel?.kind === "pinch" && performance.now() - wheel.at < 300) return;
    zoomAt(cam.z * k, ...local(e), true);
  });

  // --- мини-карта ---
  let miniHeld = false;
  const miniGo = (e) => {
    const r = mini.getBoundingClientRect();
    stop();
    cam.x = world.x + ((e.clientX - r.left) / r.width) * world.w;
    cam.y = world.y + ((e.clientY - r.top) / r.height) * world.h;
  };
  on(mini, "pointerdown", (e) => {
    miniHeld = true;
    mini.setPointerCapture(e.pointerId);
    miniGo(e);
  });
  on(mini, "pointermove", (e) => miniHeld && miniGo(e));
  on(mini, "pointerup", () => (miniHeld = false));
  on(mini, "pointercancel", () => (miniHeld = false));
  const paintMini = () => {
    miniDirty = false;
    const d = devicePixelRatio || 1;
    const w = Math.round(mini.clientWidth * d);
    const h = Math.round(mini.clientHeight * d);
    if (!w || !h) return;
    if (mini.width !== w || mini.height !== h) {
      mini.width = w;
      mini.height = h;
    }
    const ctx = mini.getContext("2d");
    const [kx, ky] = [w / world.w, h / world.h];
    ctx.setTransform(kx, 0, 0, ky, -world.x * kx, -world.y * ky);
    drawMini(ctx);
    ctx.strokeStyle = "#e6e8ee";
    ctx.lineWidth = 9;
    // Рамка — внутри мини-карты целиком, всеми четырьмя гранями.
    const e = ctx.lineWidth / 2;
    const [hw, hh] = [W / 2 / cam.z, H / 2 / cam.z];
    const x0 = Math.max(cam.x - hw, world.x + e);
    const y0 = Math.max(cam.y - hh, world.y + e);
    const x1 = Math.min(cam.x + hw, world.x + world.w - e);
    const y1 = Math.min(cam.y + hh, world.y + world.h - e);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  };

  // --- клавиши и край экрана ---
  const held = new Set();
  on(window, "keyup", (e) => held.delete(e.code));
  on(window, "blur", () => {
    held.clear();
    mouse = null;
  });
  // Клавиша камеры или чужая: `true` — забрали.
  const key = (e) => {
    if (MOVE_KEYS[e.code]) {
      held.add(e.code);
      stop();
    } else if (e.key === "+" || e.key === "=") step(1);
    else if (e.key === "-") step(-1);
    else if (e.code === "Home") api.all();
    else return false;
    e.preventDefault();
    return true;
  };
  const edge = () => {
    if (!mouse || ptr.size || miniHeld || !edgeOn(mouse.at)) return [0, 0];
    const { x, y, cx, cy } = mouse;
    const over = stage.contains(mouse.at);
    return [
      ((over && x > W - EDGE) || cx >= innerWidth - 2) -
        ((over && x < EDGE) || cx <= 1),
      ((over && y > H - EDGE) || cy >= innerHeight - 2) -
        ((over && y < EDGE) || cy <= 1),
    ];
  };

  let first = true;
  const size = new ResizeObserver(() => {
    W = stage.clientWidth;
    H = stage.clientHeight;
    if (!W || !H) return;
    goal = clamp(goal, zmin(), zmax());
    miniDirty = true;
    // Где был курсор до смены размера, уже неправда: край экрана переехал.
    mouse = null;
    if (!first) return;
    first = false;
    cam.z = goal = zmin();
    api.all();
    if (fly) fly.t = 1;
  });
  size.observe(stage);

  const api = {
    points: [],
    all: () => frame(api.points),
    frame,
    reveal,
    // «Показать дорогу»: не ближе второго уровня с небольшим.
    lead: (pts) => frame(pts, zmin() * 2.2),
    step,
    key,
    mini: () => (miniDirty = true),
    destroy() {
      life.abort();
      size.disconnect();
    },
    tick(ms) {
      if (!W || !H) return;
      const dt = Math.min(50, ms);
      if (fly) {
        fly.t = Math.min(1, fly.t + dt / 480);
        const k = 1 - (1 - fly.t) ** 3;
        cam.x = fly.x0 + (fly.x - fly.x0) * k;
        cam.y = fly.y0 + (fly.y - fly.y0) * k;
        cam.z = fly.z0 * (fly.z / fly.z0) ** k;
        if (fly.t >= 1) fly = null;
      } else if (anchor) {
        cam.z += (goal - cam.z) * (1 - Math.exp(-dt / 70));
        if (Math.abs(goal - cam.z) < 0.001) cam.z = goal;
        cam.x = anchor.a - (anchor.x - W / 2) / cam.z;
        cam.y = anchor.b - (anchor.y - H / 2) / cam.z;
        if (cam.z === goal) anchor = null;
      } else if (vel && !ptr.size) {
        cam.x += vel[0] * dt;
        cam.y += vel[1] * dt;
        const k = Math.exp(-dt / 190);
        vel = [vel[0] * k, vel[1] * k];
        if (Math.hypot(...vel) * cam.z < 0.01) vel = null;
      }
      let mx = 0;
      let my = 0;
      for (const code of held) {
        mx += MOVE_KEYS[code][0];
        my += MOVE_KEYS[code][1];
      }
      const [ex, ey] = edge();
      edgeFor = ex || ey ? edgeFor + dt : 0;
      if (edgeFor > EDGE_WAIT) {
        mx += ex;
        my += ey;
      }
      if (mx || my) {
        stop();
        const v = (0.65 * dt) / cam.z;
        cam.x += clamp(mx, -1, 1) * v;
        cam.y += clamp(my, -1, 1) * v;
      }
      bound(dt);
      const box = [
        cam.x - W / 2 / cam.z,
        cam.y - H / 2 / cam.z,
        W / cam.z,
        H / cam.z,
      ]
        .map((v) => v.toFixed(2))
        .join(" ");
      if (box !== shown) {
        shown = box;
        miniDirty = true;
        svg.setAttribute("viewBox", box);
        // Подпись не мельче обычного кегля на дальнем виде, а линии одной
        // толщины на любом (`--px` — точка экрана в единицах полотна).
        const px = `${(1 / cam.z).toFixed(4)}px`;
        if (svg._px !== px) {
          svg._px = px;
          svg.style.setProperty("--px", px);
          svg.style.setProperty("--nm", Math.max(0.79, 1 / cam.z).toFixed(3));
        }
        const r = cam.z / zmin();
        const lod = r < 1.35 ? "far" : r < 2.4 ? "mid" : "near";
        for (const c of ["far", "mid", "near"])
          svg.classList.toggle(c, c === lod);
      }
      const can = { in: !!nextLevel(1), out: !!nextLevel(-1) };
      const now = `${can.in}|${can.out}`;
      if (now !== level) {
        level = now;
        onLevel(can);
      }
      if (miniDirty) paintMini();
    },
  };
  return api;
}
