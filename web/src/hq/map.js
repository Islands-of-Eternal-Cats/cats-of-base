// Карта штаба: каркас SVG и его слои.

import {
  blightArea,
  blightCells,
  lastSnap,
  meta,
  missionsOut,
  sites,
  speed,
} from "../state.js";
import {
  homeReport,
  homeRevealDue,
  pickedHex,
  raidUi,
  setHomeReport,
  setHomeRevealDue,
  setSiteApproaches,
  setSiteHexPx,
  setSiteHome,
  setSiteSpots,
  setSiteTrails,
  siteApproaches,
  siteHexPx,
  siteView,
  siteSpots,
} from "./state.js";
import { setSpeed } from "../toolbar/speed.js";
import { costChips } from "../ui/glyph.js";
import { esc, plural } from "../ui/text.js";
import { HEX_R, SITE_R, SITE_STEP, hexXY, setSitePxHex, sitePxHex } from "./hex.js";
import {
  blightTint,
  goAim,
  hasTasks,
  hexOfCode,
  homeHex,
  placeLabel,
  placeOrder,
  placeLine,
  placeTip,
  raidHere,
  sameHex,
  shownPlaces,
  siteLine,
} from "./places.js";
import { newlyOpen } from "../news.js";
import { terrainTexture } from "../terrain.js";
import {
  mapUnmet,
  shownRaid,
} from "./raids.js";
import { liveTitle } from "../ui/livetip.js";
import { clearMapPick, pickPlace, rushMap } from "./aim.js";
import { syncRaidTrips, tripTag } from "./trips.js";
import { buildSiteCam, leadCam } from "./cam.js";
import { SITE_GLYPHS } from "../glyphs.js";
import { tripFold } from "./roster.js";
import { pickTrip } from "./pick.js";

// Реплика доклада по заказу — подача, ядро о ней не знает (§12.46).
const AUTO_REPORT = {
  inspect: "Снаружи тихо. Вокруг шлюза есть что пошарить",
};

/// Доклад выслушан (§12.436): кнопка «Показать карту» или закрытие штаба.
/// Возвращает темп, с которого сцену начали, — если игрок за это время сам
/// его не выбрал. Вспышка базы (`homeRevealDue`) ждала доклада и сыграет
/// следующим кадром карты.
export function endHomeReport() {
  const r = homeReport;
  if (!r) return;
  setHomeReport(null);
  if (r.resume !== null && speed === 0) setSpeed(r.resume);
}

function homeReportHtml(r) {
  const def = meta?.missions?.[r.def];
  const line = AUTO_REPORT[def?.id];
  const loot = def?.loot ? costChips(def.loot) : "";
  return (
    `<div class="home-report-h">${esc(r.who)} снова дома</div>` +
    (line ? `<div class="home-report-say">«${esc(line)}»</div>` : "") +
    (loot ? `<div class="home-report-loot">принёс: ${loot}</div>` : "") +
    '<button class="tool primary home-report-go">Показать карту</button>'
  );
}

// Область очагов на карте штаба (§12.494): гексы приходят из ядра
// (`blight_area`), вид только кладёт их одним контуром. Пересобирается на
// смене набора гексов — а он меняется раз в круг роста, не кадром.
function syncArea() {
  const layer = raidUi?.mapCol?.querySelector(".map-area");
  if (!layer || !siteHexPx) return;
  syncCells();
  syncMapPlaces();
  const key = blightArea.map(([at, kind]) => `${at}:${kind}`).join(";");
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  // Контур на породу: цвет у каждой свой (§12.633).
  const kinds = [...new Set(blightArea.map(([, kind]) => kind))];
  layer.innerHTML = kinds
    .map((kind) => {
      const d = blightArea
        .filter(([, k]) => k === kind)
        .map(([at]) => {
          const [x, y] = siteHexPx(at);
          return siteHex(HEX_R).replace(
            /(-?[\d.]+) (-?[\d.]+)/g,
            (_, a, b) => `${(x + +a).toFixed(1)} ${(y + +b).toFixed(1)}`,
          );
        })
        .join("");
      return `<path style="--blight:${blightTint(kind)}" d="${d}"/>`;
    })
    .join("");
}

// Красные гексы — цели (§12.495): по узлу на заражённый гекс без участка
// (гекс участка ловит сам кружок). Клик выбирает гекс целью «Выжечь очаг» —
// осмотр, мимо `sendAction`, как клик по кружку. Набор и выбор меняются
// редко, поэтому слой пересобирается только по ключу.
function syncCells() {
  const layer = raidUi?.mapCol?.querySelector(".map-cells");
  if (!layer || !siteHexPx) return;
  const onSite = new Set(sites.map((st) => st.code));
  // Гекс базы кнопкой не становится (§12.497): клик по нему — это база, и
  // «Расчистить вход» стоит в её колонке. Красным его кроет контур области.
  const list = blightCells.filter(
    (c) => !onSite.has(c.code) && !sameHex(c.at, homeHex()),
  );
  const key =
    list
      .map((c) => `${c.code}:${c.blight}${c.root ? "r" : ""}${c.cut ? "x" : ""}`)
      .join(";");
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  const r = HEX_R * 0.92;
  layer.innerHTML = list
    .map((c) => {
      const [x, y] = siteHexPx(c.at);
      const cls = [
        "map-cell",
        c.root ? "root" : "",
        c.cut ? "cut" : "",
      ].join(" ");
      return (
        `<path class="${cls}" data-hex="${c.at}" ` +
        `style="--blight:${blightTint(c.blight)};--hatch:url(#map-hatch-${c.blight})" ` +
        `transform="translate(${x.toFixed(1)},${y.toFixed(1)})" d="${siteHex(r)}"/>`
      );
    })
    .join("");
}

// Цвет места: у вида свой или цвет первого предмета его добычи; нераскрытое —
// всегда оранжевое.
export function placeTint(p) {
  if (!p.known) return UNKNOWN_TINT;
  const kind = meta?.places?.[p.kind];
  if (kind?.look?.tint) return kind.look.tint;
  const loot = kind?.ranks?.[p.rank - 1]?.loot;
  const [id] = loot instanceof Map ? loot.keys() : Object.keys(loot ?? {});
  return (meta?.items ?? []).find((i) => i.id === id)?.color ?? UNKNOWN_TINT;
}

// Вторая строка подписи — вблизи: что сейчас на месте. Меняется текстом, а не узлом:
// пересборка съела бы клик (§12.118).
function about(g, text) {
  const el = g?.querySelector(".map-about");
  if (!el || el.textContent === text) return;
  el.textContent = text;
  // Плашка вблизи накрывает обе строки.
  const plate = g.querySelector(".map-plate");
  const w = Math.max(plate.width.baseVal.value, text.length * 6.9 + 14);
  plate.classList.toggle("two", !!text);
  plate.style.setProperty("--w2", `${w.toFixed(0)}px`);
  plate.style.setProperty("--x2", `${(-w / 2).toFixed(0)}px`);
}

// Места на карте (§12.631): раскрытое — шестигранник с глифом и именем, нераскрытое —
// «?». Клик выбирает, а не отправляет. Пересобирается по ключу, как красные гексы:
// стоят места сутками, а сроки живут в подписи под картой.
function syncMapPlaces() {
  const layer = raidUi?.mapCol?.querySelector(".map-places");
  if (!layer || !siteHexPx) return;
  const news = new Set([...newlyOpen("place"), ...newlyOpen("place_found")]);
  const orders = newlyOpen("raid");
  const list = shownPlaces().map((p) => ({
    ...p,
    fresh: news.has(p.slot) || (p.known && orders.has(placeOrder(p.kind))),
  }));
  const key = list
    .map((p) => [p.code, p.kind, p.known, p.rank, p.held, p.fresh].join(":"))
    .join(";");
  if (layer.dataset.key === key) {
    // Остаток тает по ходу работы (§12.651).
    list.forEach((p, i) => p.known && about(layer.children[i], placeLine(p)));
    return;
  }
  layer.dataset.key = key;
  siteView?.mini();
  layer.innerHTML = list
    .map((p) => {
      const [x, y] = siteHexPx(p.at);
      const cls = [
        "map-place",
        p.known ? "" : "unknown",
        p.held ? "held" : "",
        p.fresh ? "fresh" : "",
      ].join(" ");
      const glyph = meta?.places?.[p.kind]?.look?.glyph;
      return (
        `<g class="${cls}" data-hex="${p.at}" style="--tint:${placeTint(p)}"` +
        ` transform="translate(${x.toFixed(1)},${y.toFixed(1)})">` +
        `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
        (p.known
          ? `<path class="map-ring" d="${siteHex(SITE_R)}"/>` +
            siteGlyph(SITE_GLYPHS[glyph] ? glyph : "place", SITE_R * 0.7) +
            siteName(placeLabel(p), SITE_R + 18, placeLine(p))
          : `<text class="map-place-mark" y="7">?</text>`) +
        CLAIM +
        "</g>"
      );
    })
    .join("");
}

// Куда шагнёт очаг — картинкой на карте штаба (§12.437, §12.496). Шаг
// считает ядро (`SiteSnap::step_path` — `[откуда, куда]` гексами, `step_in`) —
// то же, что `stepWords` говорит словом; вид только рисует: пунктирную стрелку
// с края на гекс, который корень заразит, и призрачный гекс там. Угроза у
// корня одна, поэтому стрелка у очага одна. Узлы пересобираются только на
// смене шага, срок пишется в текст.
function syncSpreads() {
  const layer = raidUi?.mapCol?.querySelector(".map-spreads");
  if (!layer || !siteHexPx) return;
  const list = sites
    .map((st, i) => ({ st, i }))
    .filter(
      ({ st }) =>
        (st?.step === "spread" || st?.step === "creep") &&
        st.step_path?.length === 2,
    );
  const key = list
    .map(({ st }) => `${st.blight}:${st.step_path.map((c) => c.join(",")).join(">")}`)
    .join(";");
  if (layer.dataset.key !== key) {
    layer.dataset.key = key;
    const r = HEX_R * 0.92;
    layer.innerHTML = list
      .map(({ st }) => {
        const [ax, ay] = siteHexPx(st.step_path[0]);
        const [bx, by] = siteHexPx(st.step_path[1]);
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const x0 = ax + ux * len * 0.25;
        const y0 = ay + uy * len * 0.25;
        const x1 = bx - ux * len * 0.25;
        const y1 = by - uy * len * 0.25;
        // Лёгкий изгиб — чтобы стрелка не сливалась с ребром гекса.
        const bend = len * 0.12;
        const cx = (x0 + x1) / 2 - uy * bend;
        const cy = (y0 + y1) / 2 + ux * bend;
        const lx = bx - uy * 14;
        const ly = by + ux * 14;
        return (
          `<g class="map-spread" style="--blight:${blightTint(st.blight)}">` +
          `<path class="map-spread-ghost" transform="translate(${bx.toFixed(1)},${by.toFixed(1)})" d="${siteHex(r)}"/>` +
          `<path class="map-spread-arrow" d="M${x0.toFixed(1)} ${y0.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}" marker-end="url(#map-spread-head-${st.blight})"/>` +
          `<text class="map-spread-in" x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}"></text>` +
          `</g>`
        );
      })
      .join("");
  }
  [...layer.querySelectorAll(".map-spread-in")].forEach((t, k) => {
    const want = `через ${list[k].st.step_in}`;
    if (t.textContent !== want) t.textContent = want;
  });
}

// Сторона текстуры местности (§12.305). Поле карты тянется за колонкой (§12.301),
// и печь текстуру под каждый его размер значило бы платить шумом за ресайз: одна
// квадратная кроется по полю, как `background-size: cover`.
export const SITE_LAND = [3000, 2010];

// Обводка выбранного гекса «Дойти сюда» (§12.509) — по ключу.
export function syncGoMark() {
  const layer = raidUi?.mapCol?.querySelector(".map-go");
  if (!layer || !siteHexPx) return;
  const aim = goAim();
  const key = aim ? aim.join(",") : "";
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  if (!aim) {
    layer.innerHTML = "";
    return;
  }
  const [x, y] = siteHexPx(aim);
  const r = HEX_R * 0.92;
  layer.innerHTML =
    `<path class="map-go-cell" transform="translate(${x.toFixed(1)},${y.toFixed(1)})"` +
    ` d="${siteHex(r)}"/>`;
}

// Сетка поля — кусками по `GRID_CHUNK` гексов, а не одним контуром (§12.688): браузер
// рисует карту плитками и обводит на каждой весь контур, который её задел. Ребро у
// соседей общее и рисуется раз: полупрозрачное, дважды оно вышло бы ярче.
const GRID_CHUNK = 6;

function gridLines(centers) {
  const size = GRID_CHUNK * SITE_STEP;
  const [w, h] = [SITE_STEP / 2, HEX_R / 2];
  const corners = [[0, -HEX_R], [w, -h], [w, h], [0, HEX_R], [-w, h], [-w, -h]];
  const seen = new Set();
  const chunks = new Map();
  for (const [x, y] of centers) {
    let d = "";
    corners.forEach(([ax, ay], i) => {
      const [bx, by] = corners[(i + 1) % 6];
      const edge = `${Math.round(2 * x + ax + bx)},${Math.round(2 * y + ay + by)}`;
      if (seen.has(edge)) return;
      seen.add(edge);
      d += `M${(x + ax).toFixed(1)} ${(y + ay).toFixed(1)}L${(x + bx).toFixed(1)} ${(y + by).toFixed(1)}`;
    });
    const key = `${Math.floor(x / size)},${Math.floor(y / size)}`;
    chunks.set(key, (chunks.get(key) ?? "") + d);
  }
  return [...chunks.values()]
    .map((d) => `<path class="map-gridline" pointer-events="none" d="${d}"/>`)
    .join("");
}

// Точка экрана, где курсор стоит над картой; `null` — не над ней.
let pointer = null;

// Гекс под точкой экрана.
function hexAt(svg, x, y) {
  const ctm = svg.getScreenCTM();
  if (!ctm || !sitePxHex) return null;
  const pt = new DOMPoint(x, y).matrixTransform(ctm.inverse());
  return sitePxHex([pt.x, pt.y]);
}

// Что под курсором на карте: отряд (`trip`, ключ `tripFold`) или гекс — в том же
// порядке, что и у клика: портреты, значок места, точка.
export function mapHover() {
  const svg = pointer && raidUi?.mapCol?.querySelector(".map-svg");
  if (!svg) return {};
  const trip = svg.querySelector("[data-trip]:hover")?.dataset.trip;
  if (trip) return { trip };
  const mark = svg.querySelector("[data-hex]:hover");
  return { hex: mark ? hexOf(mark) : hexAt(svg, ...pointer) };
}

// Гекс, куда выбранные дойдут и вернутся (§12.586): набор считает ядро
// (`Snapshot::reach`) тем же выражением, что примет приказ, — и для группы на базе,
// и для отряда снаружи. Узел на всю карту один и стоит под курсором (§12.687):
// достижимых гексов тысячи, а виден из них только этот. Зовут его и движение мыши, и
// снимок: набор и камера меняются и под неподвижным курсором.
export function syncReach() {
  const cell = raidUi?.mapCol?.querySelector(".map-reach-cell");
  if (!cell || !siteHexPx) return;
  const at = pointer && hexAt(cell.ownerSVGElement, ...pointer);
  // Гекса с заданиями в слое нет (§12.558): ни подсветки «Дойти сюда», ни
  // ухода по Shift — клик достаётся полю и выбирает задания.
  const on =
    !!at &&
    (lastSnap?.reach ?? []).some(([hex]) => sameHex(hex, at)) &&
    !hasTasks(at);
  const key = on ? String(at) : "";
  if (cell.dataset.key !== key) {
    cell.dataset.key = key;
    cell.style.display = on ? "" : "none";
    if (on) {
      const [x, y] = siteHexPx(at);
      cell.setAttribute("transform", `translate(${x.toFixed(1)},${y.toFixed(1)})`);
    }
  }
  // Меняется и на том же гексе: отряд сел за стол — Shift уже не отправит (§12.593).
  liveTitle(cell, on ? placeTip(at) : "");
}

// Одинаковое у всех мест (§12.583): выбор, подсказка и плашка идущих сюда отрядов.
// Новый вид места получает их сам — довольно `data-hex` на узле.
function syncPlaces(going) {
  const picked = pickedHex;
  for (const g of raidUi.mapCol.querySelectorAll("[data-hex]")) {
    const hex = hexOf(g);
    g.classList.toggle("on", sameHex(hex, picked));
    liveTitle(g, placeTip(hex));
    // Место занято с самой заявки, а не с ухода (§12.292, §12.543).
    const claim = g.querySelector(".map-claim");
    if (!claim) continue;
    const tags = going.get(String(hex)) ?? [];
    claim.style.display = tags.length ? "" : "none";
    const html = tagsSvg(tags);
    if (claim._html !== html) {
      claim._html = html;
      claim.innerHTML = html;
    }
    liveTitle(
      claim,
      tags.length
        ? `${tags.map((t) => t.full).join(" · ")} — назначены сюда`
        : "",
    );
  }
}

const hexOf = (el) => el.dataset.hex.split(",").map(Number);

const CLAIM = `<g class="map-claim" transform="translate(${SITE_R * 0.7},${-SITE_R * 0.7})" style="display:none"></g>`;

// Перекрасить карту под нынешний снимок. Узлы уже стоят (`buildSiteGraph`),
// меняются только заливка, ступень, метка отряда и подпись под графом.
export function syncRaidMap() {
  if (!raidUi?.marks?.length) return;
  // Карты нет, пока снаружи никто не был (§12.435): до осмотра входа штаб —
  // это состав и идущая вылазка, а карта появляется вместе с вернувшимся
  // котом, вспышкой базы (`homeRevealDue`).
  const unmet = mapUnmet();
  if (raidUi.mapCol.hidden !== unmet) raidUi.mapCol.hidden = unmet;
  raidUi.cam.hidden = unmet;
  if (unmet) return;
  // Доклад вернувшегося кота стоит на месте карты (§12.436), а миссии ждут
  // за ним: новая карточка появляется вместе с картой, по клику.
  const report = !!homeReport;
  raidUi.report.hidden = !report;
  raidUi.mapCol.hidden = raidUi.cam.hidden = report;
  if (report) {
    // Сравниваем свою строку, а не `innerHTML`: глифы фишек браузер
    // нормализует, и `setHtml` пересоздавал бы кнопку каждым кадром — клик по
    // ней умирал бы (§12.84).
    const html = homeReportHtml(homeReport);
    if (raidUi.reportHtml !== html) {
      raidUi.reportHtml = html;
      raidUi.report.innerHTML = html;
    }
    return;
  }
  // Кто куда идёт: цель вылазки заморожена в заявке (§12.22), и по ней участок
  // метится пунктирным кольцом, а сам отряд стоит значком на пути
  // (`syncRaidTrips`, §12.292).
  // Стадию называет ядро (`MissionSnap::phase`, §12.168): «сюда идёт» про
  // отряд на дороге домой — неправда, которую игрок видит по срокам. А
  // возвращающийся на карте не метится вовсе: участок он уже покинул, и
  // «где отряд» отвечает карточка идущей вылазки, а не кружок.
  // Плашка на отряд, сколько бы групп в нём ни было (§12.543): на участок
  // идут и несколько вылазок разом.
  const going = new Map();
  missionsOut.forEach((m) => {
    // На работе отряд стоит у участка кругом портретов (§12.397), и плашка
    // «назначен» рядом с ним говорила бы второй раз то же самое.
    const hex = meta.sites[m.site]?.at ?? hexOfCode(m.spot);
    if (hex && m.phase !== "back" && m.phase !== "work") {
      const key = String(hex);
      if (!going.has(key)) going.set(key, []);
      going.get(key).push({ ...tripTag(m), phase: m.phase });
    }
  });

  // Счёт заказов, ступень очага и остаток места — второй строкой подписи, вблизи
  // (`siteLine`, §12.556): на самом значке чисел нет.
  const fresh = newlyOpen("raid");
  const defs = (meta?.missions ?? []).map((_, k) => k);
  raidUi.marks.forEach((g, i) => {
    const st = sites[i] ?? {};
    const hex = meta.sites[i].at;
    const busy = going.has(String(hex));
    const lit = st.blight != null;
    // Туман (§12.320): участок, о котором база ещё ничего не знает, стоит
    // силуэтом — место и рёбра есть, имени, знака и дороги нет. Разведку
    // помнит ядро (`SiteSnap::met`, монотонно), вид её не выводит.
    const fog = st.met === false;
    if (g.classList.contains("fog") !== fog) {
      g.classList.toggle("fog", fog);
      g.ownerSVGElement
        ?.querySelector(`.map-road[data-site="${i}"]`)
        ?.style.setProperty("display", fog ? "none" : "");
    }
    g.classList.toggle("hot", lit);
    if (lit) g.style.setProperty("--blight", blightTint(st.blight));
    g.classList.toggle("mine", busy);
    const here = defs.filter((k) => shownRaid(k) && raidHere(k, hex));
    g.classList.toggle(
      "fresh",
      here.some((k) => fresh.has(k)),
    );
    // Участок без дела гаснет (§12.319): ни заказа, ни очага, ни отряда —
    // значит и кликать туда сейчас незачем, а одинаково яркие кружки
    // прятали те три, куда смотреть. Гаснет, а не пропадает: место есть, и
    // заказ на нём ещё откроется — тот же довод, что у тусклой двери (§12.151).
    g.classList.toggle("idle", !lit && !here.length && !busy);
  });

  syncArea();
  syncPlaces(going);
  syncSpreads();
  syncRaidTrips();
  // Туман над базой (§12.422): до выполненного `outskirts.raided` значок
  // базы — «?». Кликается по-прежнему: за ним и стоит сам осмотр.
  if (raidUi.home) {
    const fog = lastSnap?.home_met === false;
    raidUi.home.classList.toggle("fog", fog);
    if (!fog && homeRevealDue) {
      setHomeRevealDue(false);
      raidUi.home.classList.remove("reveal");
      void raidUi.home.getBoundingClientRect();
      raidUi.home.classList.add("reveal");
    }
  }
  raidUi.marks.forEach((g, i) => about(g, siteLine(i)));
  const home = (lastSnap?.entities ?? []).filter((e) => !e.away).length;
  about(raidUi.home, `${plural(home, "кот", "кота", "котов")} дома`);
  leadCam();
}

// Цвет места и цвет отряда (§12.310). Только подача: ядро о них не знает, и
// запись в рулсете сменила бы отпечаток партии. Место без записи — нейтральное.

// Метка «видели рейдеров» (§12.552): вопрос, а не угроза, — оранжевым.
const UNKNOWN_TINT = "#f0a13c";

// Плашки у цели (§12.543): по одной на отряд, глиф кота и сколько их. Глиф
// обязателен: рядом стоит счёт заказов, и голое число читалось бы вторым таким.
// Несколько отрядов растут вверх: вбок они накрыли бы плашку правила.
function tagsSvg(tags) {
  return tags
    .map((t, i) => {
      const w = 24 + 7 * String(t.n).length;
      return (
        `<g class="squad-tag" transform="translate(0,${-i * 20})" style="--squad:${t.tint}">` +
        `<rect x="${-w / 2}" y="-9" width="${w}" height="18" rx="4"/>` +
        `<use href="#g-door-dossier" x="${-w / 2 + 4}" y="-7" width="14" height="14"/>` +
        `<text x="${w / 2 - 5}" y="4">${t.n}</text></g>`
      );
    })
    .join("");
}

// Плавная кривая по ломаной (Чайкин) с сохранёнными концами. Результат — та же
// ломаная, только густая: `pointAlong` и пунктир едут по ней без второй арифметики.
export function smoothTrail(line) {
  let out = line;
  for (let pass = 0; pass < 4 && out.length > 2; pass++) {
    const next = [out[0]];
    for (let k = 0; k < out.length - 1; k++) {
      const [a, b] = [out[k], out[k + 1]];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

const siteName = (label, y, about = "") => {
  const w = label.length * 7.4 + 14;
  // Группа растёт на дальнем виде (`--nm`), чтобы подпись не мельчала; вторая
  // строка — что здесь есть — видна только вблизи (`.near`).
  return (
    `<g class="map-label" style="transform-origin:0 ${y - 13}px">` +
    `<rect class="map-plate${about ? " two" : ""}" style="--w2:${w}px;--x2:${-w / 2}px" x="${-w / 2}" y="${y - 13}" width="${w}" height="19" rx="4"/>` +
    `<text class="map-name" y="${y + 1}">${esc(label)}</text>` +
    `<text class="map-about" y="${y + 18}">${esc(about)}</text></g>`
  );
};

// Шестигранник острым углом вверх и глиф места в нём (§12.310).
function siteHex(r, [x, y] = [0, 0]) {
  const pts = Array.from({ length: 6 }, (_, k) => {
    const a = (Math.PI / 3) * k - Math.PI / 2;
    return `${(x + Math.cos(a) * r).toFixed(1)} ${(y + Math.sin(a) * r).toFixed(1)}`;
  });
  return `M${pts.join(" L")} Z`;
}

function siteGlyph(id, size) {
  const d = SITE_GLYPHS[id];
  const k = size / 24;
  return d
    ? `<path class="map-glyph" transform="translate(${-size / 2},${-size / 2}) scale(${k})" d="${d}"/>`
    : "";
}

// Граф участков в SVG (§12.198, §12.199): кружок на участок, линия на соседство.
//
// Рисуется **один раз** и дальше только перекрашивается (`syncRaidMap`):
// пересобирай его каждым кадром, и клик по кружку умирал бы так же, как умирали
// кнопки в перерисовываемых панелях (§12.84).
//
// Координаты `at` — подача, а не механика (§12.198): расстояние между кружками
// ни на что не влияет, дорога до места — свойство заказа (`travel`).
export function buildSiteGraph(holder) {
  const all = meta?.sites ?? [];
  if (!holder || !all.length) return [];
  // Карта на гексах (§12.491): `home`, `at` и `road` — осевые координаты
  // `[q, r]`, а дорогу по ним считает ядро (`Ruleset::lay_roads`). Вид только
  // переводит гекс в точку полотна: шаг между центрами соседей — единица, то
  // есть `pace` пути в один конец. Рамка полотна — по всем гексам карты.
  const home = hexXY(homeHex());
  const at = (s) => hexXY(s.at ?? [0, 0]);
  const pts = [
    home,
    ...all.flatMap((s) => [at(s), ...(s.road ?? []).map(hexXY)]),
    // Стоянки мест (§12.631): место не должно сесть за краем.
    ...(meta?.places ?? []).flatMap((k) => k.spots ?? []).map(hexXY),
  ];
  const minX = Math.min(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  const w = (Math.max(...pts.map((p) => p[0])) - minX) * SITE_STEP + SITE_R * 6;
  const h = (Math.max(...pts.map((p) => p[1])) - minY) * SITE_STEP + SITE_R * 6;
  const P = (p) => [
    (p[0] - minX) * SITE_STEP + SITE_R * 3,
    (p[1] - minY) * SITE_STEP + SITE_R * 3,
  ];
  const px = (i) => P(at(all[i]))[0];
  const py = (i) => P(at(all[i]))[1];
  // Путь отряда — **те самые гексы**, по которым ядро посчитало срок
  // (`route`: от базы до `at` и дальше вдоль дороги), через их центры.
  // Домой от конца дороги идут напрямик (§12.601), и этой линии здесь нет.
  // Сглаживание только скругляет углы: значок стоит на доле пути (`way`), и
  // срок от формы кривой не зависит.
  const routeOf = (s) =>
    (s.route?.length
      ? s.route
      : [homeHex(), s.at ?? [0, 0]]
    )
      .map(hexXY)
      .map(P);
  const roadLines = all.map((s) => {
    const r = routeOf(s);
    const n = (s.road ?? []).length;
    return n ? smoothTrail(r.slice(r.length - n - 1)) : [];
  });
  setSiteApproaches(all.map((s) => {
    const r = routeOf(s);
    return smoothTrail(r.slice(0, r.length - (s.road ?? []).length));
  }));
  setSiteSpots(all.map((_, i) => [px(i), py(i)]));
  setSiteTrails(all.map((_, i) => [
    ...siteApproaches[i],
    ...roadLines[i].slice(1),
  ]));
  const [hx, hy] = P(home);
  setSiteHome([hx, hy]);
  setSiteHexPx((c) => P(hexXY(c)));
  // Обратно — с округлением в кубических координатах: клик по любой точке
  // гекса попадает в его центр.
  setSitePxHex(([x, y]) => {
    const fx = (x - SITE_R * 3) / SITE_STEP + minX;
    const fy = (y - SITE_R * 3) / SITE_STEP + minY;
    const r = (fy * 2) / Math.sqrt(3);
    const q = fx - r / 2;
    const s = -q - r;
    let [rq, rr, rs] = [Math.round(q), Math.round(r), Math.round(s)];
    const [dq, dr, ds] = [Math.abs(rq - q), Math.abs(rr - r), Math.abs(rs - s)];
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    return [rq, rr];
  });
  const roads = all
    .map((_, i) =>
      roadLines[i].length
        ? `<polyline class="map-road" data-site="${i}" points="${roadLines[i].map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}"/>`
        : "",
    )
    .join("");

  // Поле карты — гексами масштаба (§12.301, §12.491): шаг между центрами
  // соседних гексов — единица полотна, то есть `pace` тиков пути в один конец
  // (§12.292), и база стоит в центре гекса. Это не подача: дорогу до участка
  // ядро считает шагами по этим самым гексам (`lay_roads`), так что гексы
  // можно считать глазами — «до Логова два гекса, 120 туда и обратно» — и
  // путь отряда идёт через их центры. Ориентация «вершиной вверх» — та же,
  // что у значков участков (`siteHex`).
  //
  // Гексы поля даёт ядро (`meta.board`, §12.597): дальше отряд не ходит, и
  // сетки там нет. Поле шире участков: камера ходит по нему свободно (§12.556).
  const board = (meta.board ?? []).map((c) => P(hexXY(c)));
  const onBoard = new Set((meta.board ?? []).map(String));
  const [xs, ys] = [board.map((p) => p[0]), board.map((p) => p[1])];
  const world = {
    x: Math.min(...xs) - SITE_STEP / 2,
    y: Math.min(...ys) - HEX_R,
  };
  world.w = Math.max(...xs) + SITE_STEP / 2 - world.x;
  world.h = Math.max(...ys) + HEX_R - world.y;
  const fieldBox = `x="${world.x}" y="${world.y}" width="${world.w}" height="${world.h}"`;
  const field =
    `<rect class="map-field" ${fieldBox}/>` +
    // Местность — между полем и сеткой (§12.305): клетки масштаба читаются поверх.
    `<image class="map-terrain" href="${terrainTexture(...SITE_LAND)}" ${fieldBox} preserveAspectRatio="xMidYMid slice" pointer-events="none"/>` +
    gridLines(board);
  holder.innerHTML =
    `<svg class="map-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">` +
    field +
    // Штриховка и наконечник стрелки — на породу очага: цвет у каждой свой, а от того,
    // кто на них ссылается, узор его не наследует (§12.633).
    `<defs>${(meta.blights ?? [])
      .map(
        (_, k) =>
          `<pattern id="map-hatch-${k}" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
          `<line class="map-hatch-line" style="--blight:${blightTint(k)}" x1="0" y1="0" x2="0" y2="9"/></pattern>` +
          `<marker id="map-spread-head-${k}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
          `<path class="map-spread-head" style="--blight:${blightTint(k)}" d="M0 0 L10 5 L0 10 Z"/></marker>`,
      )
      .join("")}</defs>` +
    // Область очагов (§12.494) — гексами под пятнами: пятно говорит, где
    // источник и какой он ступени, область — докуда он дотянулся.
    `<g class="map-area"></g>` +
    // Куда дойдёт выбранный отряд снаружи (§12.498): клик — «иди сюда».
    `<path class="map-reach-cell" d="${siteHex(HEX_R * 0.92)}" style="display:none"/>` +
    // Красные гексы — цели зачистки (§12.495): над областью, под кружками.
    `<g class="map-cells"></g>` +
    // Гекс «Дойти сюда» (§12.509): обводка, не кликается — клик ловит поле.
    `<g class="map-go"></g>` +
    // Пунктир пути, пока цель только выбрана (§12.511): как у ушедшего отряда.
    `<g class="map-plan"><polyline class="map-plan-path"/></g>` +
    roads +
    // Логова рейдеров (§12.552): над дорогами, под Базой и участками.
    `<g class="map-places"></g>` +
    `<g class="map-home" data-hex="${homeHex()}" transform="translate(${hx},${hy})">` +
    `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
    siteGlyph("home", SITE_R * 0.7) +
    siteName("База", SITE_R + 18) +
    // До осмотра входа база — силуэт «?» (§12.422), как неразведанный участок.
    `<text class="map-fog-mark" y="6">?</text>` +
    `<path class="map-home-flash" d="${siteHex(SITE_R)}"/>` +
    `</g>` +
    all
      .map(
        (s, i) =>
          `<g class="map-site" data-hex="${s.at}" transform="translate(${px(i)},${py(i)})">` +
          `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
          `<path class="map-ring" d="${siteHex(SITE_R)}"/>` +
          siteGlyph(s.id, SITE_R * 0.7) +
          siteName(s.label || s.id, SITE_R + 18) +
          // Неразведанный участок (§12.320) — знак вопроса вместо глифа и имени.
          `<text class="map-fog-mark" y="6">?</text>` +
          CLAIM +
          "</g>",
      )
      .join("") +
    // Куда расползётся очаг (§12.437): над местами — они занимают клетку
    // целиком и закрыли бы стрелку к соседу (§12.615).
    `<g class="map-spreads"></g>` +
    `<g class="map-held"></g>` +
    `<g class="map-orbits"></g>` +
    `<g class="map-trips"></g>` +
    `<g class="map-flashes"></g>` +
    `<defs><clipPath id="map-face-clip" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5"/></clipPath></defs>` +
    "</svg>";
  buildSiteCam(holder.querySelector(".map-svg"), world, [
    [hx, hy],
    ...siteSpots,
    ...roadLines.flat(),
  ]);
  const marks = [...holder.querySelectorAll(".map-site")];
  // Клик по карте — одно место на всё (§12.583): значок знает свой гекс, мимо
  // значка его даёт точка. Портреты выбирают отряд, а не место.
  const svg = holder.querySelector(".map-svg");
  svg.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest?.(".map-trip, .map-trips g, .near-orbit")) return;
    const mark = e.target.closest?.("[data-hex]");
    let hex = mark && hexOf(mark);
    if (!hex) {
      hex = hexAt(svg, e.clientX, e.clientY);
      if (!hex) return;
      // За краем поля гексов нет: клик там — «ничего не выбрано».
      if (!onBoard.has(String(hex))) return clearMapPick();
    }
    if (e.shiftKey && e.siteTap) rushMap();
    pickPlace(hex);
  });
  // `pointermove` приходит раньше `mouseover`: к прицелу подсказки узел уже на месте.
  svg.addEventListener("pointermove", (e) => {
    pointer = [e.clientX, e.clientY];
    syncReach();
  });
  svg.addEventListener("pointerleave", () => {
    pointer = null;
    syncReach();
  });
  // Клик по портретам отряда выбирает его (§12.557) — как плашка в списке.
  for (const cls of [".map-trips", ".map-orbits"])
    holder.querySelector(cls).onmousedown = (e) => {
      const key = e.target.closest?.("[data-trip]")?.dataset.trip;
      const m = key && missionsOut.find((o) => tripFold(o) === key);
      if (m) pickTrip(m);
    };
  return marks;
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initHqMap() {
  // Печём заранее, под загрузку: иначе первое открытие штаба замирает на полсекунды.
  setTimeout(() => terrainTexture(...SITE_LAND), 0);
}
