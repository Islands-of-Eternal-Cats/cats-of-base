// Камера карты штаба и миникарта. Сам жест — в `sitecam.js`.

import { siteCam } from "../sitecam.js";
import { terrainTexture } from "../terrain.js";
import { topWindow } from "../windows/manager.js";
import {
  camEdges,
  camLeads,
  crewDrag,
  mapGo,
  mapPick,
  mapSpot,
  placeKey,
  raidUi,
  raidWinEl,
  setSiteView,
  setTripReveal,
  siteHexPx,
  siteHome,
  siteSpots,
  siteTrails,
  siteView,
  tripReveal,
  workDrag,
} from "./state.js";
import { wheelKind } from "../wheel.js";
import { LAIR_TINT, SITE_LAND } from "./map.js";
import { cellOf, shownLairs } from "./places.js";
import { atHome } from "./raids.js";
import { onPanelClick } from "../ui/dom.js";
import { hideLiveTip } from "../ui/livetip.js";

let siteRoads = [];

const siteLandImg = new Image();

export function buildSiteCam(svg, world, points, pads) {
  dropSiteCam();
  const q = (sel) => raidWinEl.querySelector(sel);
  siteRoads = [...svg.querySelectorAll(".map-road")].map((el) => [
    el,
    el
      .getAttribute("points")
      .split(" ")
      .map((p) => p.split(",").map(Number)),
  ]);
  siteLandImg.onload = () => siteView?.mini();
  siteLandImg.src = terrainTexture(...SITE_LAND);
  const [near, far] = [q('.cam-btn[data-cam="in"]'), q('.cam-btn[data-cam="out"]')];
  const [mapEl, list, rail, card, corner] = [
    ".raidwin-map",
    ".raidwin-crew",
    ".hq-rail",
    ".raidwin-jobs",
    ".site-cam",
  ].map(q);
  setSiteView(siteCam({
    stage: mapEl,
    svg,
    mini: q(".cam-mini"),
    world,
    wheelKind,
    pads,
    panels: () => {
      const open = [list, rail, card, corner].filter((e) => !e.hidden);
      const side = [list, rail].find((e) => !e.hidden);
      return {
        left: side ? side.offsetLeft + side.offsetWidth : 0,
        right: card.hidden ? mapEl.clientWidth : card.offsetLeft,
        pad: Math.min(
          card.hidden ? Infinity : card.offsetLeft,
          corner.offsetLeft,
        ),
        low: corner.offsetTop,
        rects: open.map((e) => [
          e.offsetLeft,
          e.offsetTop,
          e.offsetWidth,
          e.offsetHeight,
        ]),
      };
    },
    // Над панелями, поверх чужого окна и с котом в руке карта не едет.
    edgeOn: (at) =>
      camEdges() &&
      !crewDrag?.on &&
      !workDrag?.on &&
      topWindow()?.[0] === "raid" &&
      !at?.closest?.(
        ".raidwin-crew, .hq-rail, .raidwin-jobs, .site-cam, .slot-pop",
      ),
    onLevel: (can) => {
      near.classList.toggle("off", !can.in);
      far.classList.toggle("off", !can.out);
    },
    drawMini: (ctx) => drawSiteMini(ctx, world),
  }));
  siteView.points = points;
}

export function dropSiteCam() {
  siteView?.destroy();
  setSiteView(null);
}

// Мини-карта: местность, дороги и точка на место. Цвета — те же, что у значков.
function drawSiteMini(ctx, world) {
  ctx.fillStyle = "#0c1517";
  ctx.fillRect(world.x, world.y, world.w, world.h);
  if (siteLandImg.naturalWidth) {
    // Та же обрезка, что `slice` у самой карты: поле закрыто целиком, по центру.
    const [iw, ih] = [siteLandImg.naturalWidth, siteLandImg.naturalHeight];
    const k = Math.max(world.w / iw, world.h / ih);
    const [sw, sh] = [world.w / k, world.h / k];
    ctx.drawImage(
      siteLandImg,
      (iw - sw) / 2,
      (ih - sh) / 2,
      sw,
      sh,
      world.x,
      world.y,
      world.w,
      world.h,
    );
  }
  ctx.strokeStyle = "rgba(240, 164, 93, 0.6)";
  ctx.lineWidth = 8;
  for (const [el, line] of siteRoads) {
    if (el.style.display === "none") continue;
    ctx.beginPath();
    for (const p of line) ctx.lineTo(...p);
    ctx.stroke();
  }
  const dot = ([x, y], color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, 7);
    ctx.fill();
  };
  raidUi?.marks.forEach((g, i) => {
    const is = (c) => g.classList.contains(c);
    dot(
      siteSpots[i],
      is("on")
        ? "#e2c46a"
        : is("hot")
          ? "#f07c70"
          : is("fog") || is("idle")
            ? "#6d7688"
            : "#f0a45d",
    );
  });
  for (const l of shownLairs()) dot(siteHexPx(l.at), LAIR_TINT);
  if (siteHome) dot(siteHome, atHome() ? "#e2c46a" : "#8fd6de");
}

// Что выбрано на карте прошлым кадром — по смене «Камера ведёт» и наводит.
let ledPick = "";

export function leadCam() {
  const spot = mapSpot >= 0 ? cellOf(mapSpot)?.at : null;
  const key = placeKey();
  const trip = tripReveal;
  setTripReveal(null);
  if (key === ledPick && !trip) return;
  ledPick = key;
  if (siteView) siteView.mini();
  if (!siteView) return;
  if (!camLeads()) {
    // Выбранное под панелью карта подвигает сама (§12.557).
    const at =
      trip ??
      (mapPick >= 0
        ? siteSpots[mapPick]
        : spot
          ? siteHexPx(spot)
          : atHome()
            ? siteHome
            : mapGo
              ? siteHexPx(mapGo)
              : null);
    if (at) siteView.reveal(at);
    return;
  }
  if (mapPick >= 0) siteView.lead(siteTrails[mapPick]);
  else if (spot) siteView.lead([siteHome, siteHexPx(spot)]);
  else if (mapGo && !atHome()) siteView.lead([siteHome, siteHexPx(mapGo)]);
  else if (atHome()) siteView.lead([siteHome]);
  else siteView.all();
}

// Свёрнутая мини-карта (§12.557) — вид, а не мир: `localStorage`.
export function syncMiniFold() {
  raidUi?.box.classList.toggle(
    "mini-off",
    localStorage.getItem("sp-hq-mini") === "0",
  );
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initHqCam() {
  onPanelClick(raidWinEl, ".cam-btn", (b) => {
    if (b.dataset.cam === "hide" || b.dataset.cam === "show") {
      localStorage.setItem("sp-hq-mini", b.dataset.cam === "hide" ? "0" : "1");
      hideLiveTip();
      syncMiniFold();
      siteView?.mini();
      return;
    }
    if (b.dataset.cam === "all") siteView?.all();
    else siteView?.step(b.dataset.cam === "in" ? 1 : -1);
  });
}
