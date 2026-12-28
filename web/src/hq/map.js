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
  cardNode,
  goAim,
  homeReport,
  homeRevealDue,
  mapGo,
  mapPick,
  mapSpot,
  raidHome,
  raidUi,
  raidWinAt,
  setHomeReport,
  setHomeRevealDue,
  setMapGo,
  setMapHome,
  setMapPick,
  setMapSpot,
  setSiteApproaches,
  setSiteHexPx,
  setSiteHome,
  setSiteSpots,
  setSiteTrails,
  siteApproaches,
  siteHexPx,
  siteSpots,
} from "./state.js";
import { setSpeed } from "../toolbar/speed.js";
import { costChips } from "../ui/glyph.js";
import { esc, plural } from "../ui/text.js";
import { SITE_R, SITE_STEP, hexXY, setSitePxHex, sitePxHex } from "./hex.js";
import {
  cellWords,
  goSite,
  huntDef,
  lairAt,
  lairCamp,
  lairLabel,
  pickedSite,
  raidAtSite,
  raidAtSpot,
  shownLairs,
  siteBusy,
  siteIndexOf,
  siteLine,
  tasksAt,
} from "./places.js";
import { newlyOpen, readNews } from "../news.js";
import { terrainTexture } from "../terrain.js";
import {
  atHome,
  fieldOfNode,
  mapUnmet,
  pickAt,
  ruleName,
  rulesOf,
  shownRaid,
} from "./raids.js";
import { liveTitle } from "../ui/livetip.js";
import {
  aimGo,
  aimLair,
  clearMapPick,
  pickSite,
  rushMap,
  rushTip,
} from "./aim.js";
import { syncRaidTrips, tripTag } from "./trips.js";
import { buildSiteCam, leadCam } from "./cam.js";
import { SITE_GLYPHS } from "../glyphs.js";
import { tripFold } from "./roster.js";
import { pickTrip } from "./pick.js";
import { renderRaidWindow } from "./window.js";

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
  syncLairs();
  const key = blightArea.map((c) => c.join(",")).join(";");
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  const r = SITE_STEP / Math.sqrt(3);
  layer.setAttribute(
    "d",
    blightArea
      .map((c) => {
        const [x, y] = siteHexPx(c);
        return siteHex(r).replace(
          /(-?[\d.]+) (-?[\d.]+)/g,
          (_, a, b) => `${(x + +a).toFixed(1)} ${(y + +b).toFixed(1)}`,
        );
      })
      .join(""),
  );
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
  const home = meta?.outskirts?.home ?? [0, 0];
  const list = blightCells.filter(
    (c) => !onSite.has(c.code) && !(c.at[0] === home[0] && c.at[1] === home[1]),
  );
  const key =
    list
      .map((c) => `${c.code}:${c.root ? "r" : ""}${c.cut ? "x" : ""}`)
      .join(";") + `|${mapSpot}`;
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
  layer.innerHTML = list
    .map((c) => {
      const [x, y] = siteHexPx(c.at);
      const cls = [
        "map-cell",
        c.root ? "root" : "",
        c.cut ? "cut" : "",
        c.code === mapSpot ? "on" : "",
      ].join(" ");
      return (
        `<path class="${cls}" data-code="${c.code}" data-tip="${esc(cellWords(c))}" ` +
        `transform="translate(${x.toFixed(1)},${y.toFixed(1)})" d="${siteHex(r)}"/>`
      );
    })
    .join("");
}

// Логова рейдеров на карте (§12.552): раскрытое — шестигранник с черепом,
// ступенью числом и именем, нераскрытое — оранжевый «?». Клик выбирает, а не
// отправляет. Пересобирается по ключу, как красные гексы: стоят логова сутками,
// а сроки живут в подписи под картой.
function syncLairs() {
  const layer = raidUi?.mapCol?.querySelector(".map-lairs");
  if (!layer || !siteHexPx) return;
  const fresh = new Set([...newlyOpen("lair"), ...newlyOpen("lair_found")]);
  const open = newlyOpen("raid").has(huntDef());
  const aim = goAim();
  const list = shownLairs().map((l) => ({
    ...l,
    on: aim
      ? aim[0] === l.at[0] && aim[1] === l.at[1]
      : mapPick < 0 && mapSpot === l.code,
    fresh: fresh.has(lairCamp(l)) || (l.known && open),
  }));
  const key = list
    .map((l) => [l.code, l.known, l.rank, l.held, l.on, l.fresh].join(":"))
    .join(";");
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  layer.innerHTML = list
    .map((l) => {
      const [x, y] = siteHexPx(l.at);
      const cls = [
        "map-lair",
        l.known ? "" : "unknown",
        l.held ? "held" : "",
        l.on ? "on" : "",
        l.fresh ? "fresh" : "",
      ].join(" ");
      return (
        `<g class="${cls}" data-code="${l.code}" style="--tint:${l.known ? LAIR_RED : LAIR_TINT}"` +
        ` transform="translate(${x.toFixed(1)},${y.toFixed(1)})">` +
        `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
        (l.known
          ? `<path class="map-ring" d="${siteHex(SITE_R)}"/>` +
            siteGlyph("lair", SITE_R * 0.84) +
            siteName(lairLabel(l), SITE_R + 18, `ступень ${l.rank}`)
          : `<text class="map-lair-mark" y="7">?</text>`) +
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
    .map(({ st }) => st.step_path.map((c) => c.join(",")).join(">"))
    .join(";");
  if (layer.dataset.key !== key) {
    layer.dataset.key = key;
    const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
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
          `<g class="map-spread">` +
          `<path class="map-spread-ghost" transform="translate(${bx.toFixed(1)},${by.toFixed(1)})" d="${siteHex(r)}"/>` +
          `<path class="map-spread-arrow" d="M${x0.toFixed(1)} ${y0.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}" marker-end="url(#map-spread-head)"/>` +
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
export const SITE_LAND = [1560, 1080];

// Местность за краем поля (§12.557), в точках той же текстуры: туда карту
// утягивают, чтобы достать гексы из-под панелей.
const SITE_WILD = { left: 700, right: 560, top: 60, bottom: 300 };

const wildTexture = () =>
  terrainTexture(
    SITE_LAND[0] + SITE_WILD.left + SITE_WILD.right,
    SITE_LAND[1] + SITE_WILD.top + SITE_WILD.bottom,
    [-SITE_WILD.left, -SITE_WILD.top],
    0.7,
  );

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
  const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
  layer.innerHTML =
    `<path class="map-go-cell" transform="translate(${x.toFixed(1)},${y.toFixed(1)})"` +
    ` d="${siteHex(r)}"/>`;
}

// Досягаемые гексы выбранного отряда снаружи (§12.498) — набор из ядра
// (`FieldSnap::reach`, тем же `field_go_gate`, что примет приказ). Слой
// пересобирается по ключу: набор меняется с шагом отряда, а не кадром.
export function syncReach() {
  const layer = raidUi?.mapCol?.querySelector(".map-reach");
  if (!layer || !siteHexPx) return;
  const node = !raidHome && raidWinAt ? pickAt(raidWinAt.x, raidWinAt.y) : null;
  const fm = fieldOfNode(node);
  // Гекса с заданиями в слое нет (§12.558): ни подсветки «Дойти сюда», ни
  // ухода по Shift — клик достаётся полю и выбирает задания.
  const list = (fm?.field?.reach ?? []).filter(([at]) => !tasksAt(at));
  const key = fm
    ? `${fm.x},${fm.y}|${fm.field.code}|${list.map(([, c]) => c).join(",")}`
    : "";
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  layer.dataset.x = fm ? String(fm.x) : "";
  layer.dataset.y = fm ? String(fm.y) : "";
  const r = (SITE_STEP / Math.sqrt(3)) * 0.92;
  // Свой гекс не обводится (§12.512): отряд на нём видно портретами, а у
  // обычной вылазки портреты едут по дороге, и обводка вставала мимо них.
  layer.innerHTML = list
    .filter(([, code]) => code !== fm.field.code)
    .map(([at, code]) => {
      const [x, y] = siteHexPx(at);
      const here = false;
      return (
        `<path class="map-reach-cell${here ? " here" : ""}" data-code="${code}"` +
        ` data-q="${at[0]}" data-r="${at[1]}"` +
        ` data-tip="${here ? "Отряд здесь" : "Дойти сюда; Shift — сразу"}"` +
        ` transform="translate(${x.toFixed(1)},${y.toFixed(1)})" d="${siteHex(r)}"/>`
      );
    })
    .join("");
}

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
  // Выбор мира из прошлой партии сюда не доедет: `ready` сбрасывает `mapPick`
  // в «не выбран», а число за пределами палитры значило бы чужое место.
  if (mapPick >= raidUi.marks.length) setMapPick(-1);
  // Метку «?», на которую смотрит игрок, раскрыли (§12.552) — выбор становится
  // целью заказа сам: второй клик по тому же месту был бы лишним.
  const found = goAim()
    ? shownLairs().find(
        (l) => l.known && l.at[0] === mapGo[0] && l.at[1] === mapGo[1],
      )
    : null;
  if (found) aimLair(found);
  // Дело на участке кончилось или появилось, пока он выбран (§12.565): выбор
  // места остаётся, меняется карточка — заказ или «Дойти сюда».
  if (mapPick >= 0 && mapSpot < 0 && !siteBusy(mapPick)) {
    setMapGo(meta.sites[mapPick].at);
    setMapPick(-1);
    setMapHome(false);
  } else if (goSite() >= 0 && siteBusy(goSite())) {
    setMapPick(goSite());
    setMapGo(null);
  }
  const pick = Math.max(pickedSite(), goSite());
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
    if (m.site >= 0 && m.phase !== "back" && m.phase !== "work") {
      if (!going.has(m.site)) going.set(m.site, []);
      going.get(m.site).push({ ...tripTag(m), phase: m.phase });
    }
  });

  // Куда ходят правила автовылазки (§12.294): участок заказа правила, по
  // отряду. Правило живёт на столе и переживает вылазку (§12.175), поэтому
  // метка стоит и пока отряд в поле. Зачистка места заранее не знает — цель
  // ей выбирают при отправке (§12.199), — и на карте не метится.
  const ruled = new Map();
  for (const r of rulesOf()) {
    const site = siteIndexOf(meta.missions[r.def]?.site);
    if (site == null || site < 0) continue;
    if (!ruled.has(site)) ruled.set(site, []);
    ruled.get(site).push({ def: r.def, name: ruleName(r) });
  }

  // Счёт заказов, ступень очага и остаток места — второй строкой подписи, вблизи
  // (`siteLine`, §12.556): на самом значке чисел нет.
  const fresh = newlyOpen("raid");
  const defs = (meta?.missions ?? []).map((_, k) => k);
  const homeMark = raidUi.mapCol.querySelector(".map-home");
  if (homeMark)
    liveTitle(
      homeMark,
      fieldOfNode(cardNode)
        ? "Shift — сразу домой"
        : rushTip((k) => meta.missions[k].nearby),
    );
  raidUi.marks.forEach((g, i) => {
    const st = sites[i] ?? {};
    liveTitle(g, st.met === false ? "" : rushTip((k) => raidAtSite(k, i)));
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
    // В «Окрестностях» участок выбирается так же (§12.349): по нему
    // фильтруется колонка заказов свободных котов.
    g.classList.toggle("on", i === pick && !atHome() && mapSpot < 0);
    g.classList.toggle("hot", lit);
    g.classList.toggle("mine", going.has(i));
    // Участок занят отрядом — плашкой у кружка (§12.292, §12.543),
    // с самой заявки, а не с ухода: занят он уже тогда, и второй отряд туда не
    // пойдёт (двух вылазок по одному заказу не бывает).
    const claim = g.querySelector(".map-claim");
    const tags = going.get(i) ?? [];
    claim.style.display = tags.length ? "" : "none";
    const chtml = tagsSvg(tags);
    if (claim._html !== chtml) {
      claim._html = chtml;
      claim.innerHTML = chtml;
    }
    liveTitle(
      claim,
      tags.length
        ? `${tags.map((t) => t.full).join(" · ")} — назначены сюда`
        : "",
    );
    // Правило автовылазки — полой плашкой в другом углу (§12.294): «назначен»
    // — разовое решение и залито, правило — повторяющееся и контуром. На паузе
    // (§12.77) плашка тусклая: правило помнится, но отряд по нему не уходит.
    const rule = g.querySelector(".map-rule");
    const rs = ruled.get(i) ?? [];
    // Чьё правило, говорит подсказка: номера группы в игре больше нет (§12.543).
    rule.style.display = rs.length ? "" : "none";
    liveTitle(
      rule,
      rs
        .map(
          (r) =>
            `${r.name} — ходят сюда сами: «${meta.missions[r.def]?.label || ""}»`,
        )
        .join(" · "),
    );
    const here = defs.filter((k) => shownRaid(k) && raidAtSite(k, i));
    g.classList.toggle(
      "fresh",
      here.some((k) => fresh.has(k)),
    );
    // Участок без дела гаснет (§12.319): ни заказа, ни очага, ни отряда, ни
    // правила — значит и кликать туда сейчас незачем, а одинаково яркие кружки
    // прятали те три, куда смотреть. Гаснет, а не пропадает: место есть, и
    // заказ на нём ещё откроется — тот же довод, что у тусклой двери (§12.151).
    g.classList.toggle(
      "idle",
      !lit && !here.length && !going.has(i) && !rs.length,
    );
  });

  syncArea();
  syncSpreads();
  syncRaidTrips();
  raidUi.home?.classList.toggle("on", atHome());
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
  // Вторая строка подписи — вблизи: что сейчас на месте.
  const about = (g, text) => {
    const el = g?.querySelector(".map-about");
    if (!el || el.textContent === text) return;
    el.textContent = text;
    // Плашка вблизи накрывает обе строки.
    const plate = g.querySelector(".map-plate");
    const w = Math.max(plate.width.baseVal.value, text.length * 6.9 + 14);
    plate.classList.toggle("two", !!text);
    plate.style.setProperty("--w2", `${w.toFixed(0)}px`);
    plate.style.setProperty("--x2", `${(-w / 2).toFixed(0)}px`);
  };
  raidUi.marks.forEach((g, i) => about(g, siteLine(i)));
  const home = (lastSnap?.entities ?? []).filter((e) => !e.away).length;
  about(raidUi.home, `${plural(home, "кот", "кота", "котов")} дома`);
  leadCam();
}

// Цвет места и цвет отряда (§12.310). Только подача: ядро о них не знает, и
// запись в рулсете сменила бы отпечаток партии. Место без записи — нейтральное.
const LAIR_RED = "#f07c70";

// Метка «видели рейдеров» (§12.552): вопрос, а не угроза, — оранжевым.
export const LAIR_TINT = "#f0a13c";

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
function siteHex(r) {
  const pts = Array.from({ length: 6 }, (_, k) => {
    const a = (Math.PI / 3) * k - Math.PI / 2;
    return `${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}`;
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
  const home = hexXY(meta?.outskirts?.home ?? [0, 0]);
  const at = (s) => hexXY(s.at ?? [0, 0]);
  const pts = [
    home,
    ...all.flatMap((s) => [at(s), ...(s.road ?? []).map(hexXY)]),
    // Стоянки рейдеров (§12.552) — тоже места: логово не должно сесть за краем.
    ...(meta?.lairs?.camps ?? []).map(hexXY),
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
  // Назад отряд идёт им же, поэтому одного списка точек хватает на обе стадии.
  // Сглаживание только скругляет углы: значок стоит на доле пути (`way`), и
  // срок от формы кривой не зависит.
  const routeOf = (s) =>
    (s.route?.length
      ? s.route
      : [meta?.outskirts?.home ?? [0, 0], s.at ?? [0, 0]]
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
  // Поле шире участков: камера ходит по нему свободно (§12.556), и под панелями
  // тоже есть карта.
  // Слева от Базы запас больше: там лежит список котов.
  const world = {
    x: Math.min(hx - SITE_STEP * 11, -SITE_STEP),
    y: Math.min(hy - SITE_STEP * 9, -SITE_STEP),
  };
  world.w = Math.max(hx + SITE_STEP * 15, w + SITE_STEP) - world.x;
  world.h = Math.max(hy + SITE_STEP * 9, h + SITE_STEP) - world.y;
  const fieldBox = `x="${world.x}" y="${world.y}" width="${world.w}" height="${world.h}"`;
  // Плитка узора — два ряда гексов: ширина шаг, высота √3 шага. Гексы,
  // задевающие плитку, рисуются целиком — лишнее режет сам узор, а ребро на
  // шве плитки рисуют обе соседние, и обрезанных половин линии не остаётся.
  const hexR = SITE_STEP / Math.sqrt(3);
  const hexTile = hexR * 3;
  const hexCells = [
    [0, 0],
    [SITE_STEP, 0],
    [-SITE_STEP / 2, hexR * 1.5],
    [SITE_STEP / 2, hexR * 1.5],
    [SITE_STEP * 1.5, hexR * 1.5],
    [0, hexTile],
    [SITE_STEP, hexTile],
  ];
  // Как `slice` кроет поле местностью — и куда ложится продолжение за краем.
  const landK = Math.max(world.w / SITE_LAND[0], world.h / SITE_LAND[1]);
  const landX = world.x + (world.w - SITE_LAND[0] * landK) / 2;
  const landY = world.y + (world.h - SITE_LAND[1] * landK) / 2;
  const wild =
    `<image class="map-terrain" href="${wildTexture()}" preserveAspectRatio="none" pointer-events="none"` +
    ` x="${landX - SITE_WILD.left * landK}" y="${landY - SITE_WILD.top * landK}"` +
    ` width="${(SITE_LAND[0] + SITE_WILD.left + SITE_WILD.right) * landK}"` +
    ` height="${(SITE_LAND[1] + SITE_WILD.top + SITE_WILD.bottom) * landK}"/>`;
  const field =
    wild +
    `<defs><pattern id="map-grid" width="${SITE_STEP}" height="${hexTile.toFixed(2)}" ` +
    `patternUnits="userSpaceOnUse" x="${hx}" y="${hy}">` +
    hexCells
      .map(
        ([x, y]) =>
          `<path class="map-gridline" transform="translate(${x.toFixed(2)},${y.toFixed(2)})" d="${siteHex(hexR)}"/>`,
      )
      .join("") +
    `</pattern></defs>` +
    `<rect class="map-field" ${fieldBox}/>` +
    // Местность — между полем и сеткой (§12.305): клетки масштаба читаются поверх.
    `<image class="map-terrain" href="${terrainTexture(...SITE_LAND)}" ${fieldBox} preserveAspectRatio="xMidYMid slice" pointer-events="none"/>` +
    `<rect class="map-field-grid" ${fieldBox} fill="url(#map-grid)"/>`;
  holder.innerHTML =
    `<svg class="map-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">` +
    field +
    `<defs><pattern id="map-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<line class="map-hatch-line" x1="0" y1="0" x2="0" y2="9"/></pattern></defs>` +
    // Область очагов (§12.494) — гексами под пятнами: пятно говорит, где
    // источник и какой он ступени, область — докуда он дотянулся.
    `<path class="map-area" d=""/>` +
    // Куда дойдёт выбранный отряд снаружи (§12.498): клик — «иди сюда».
    `<g class="map-reach"></g>` +
    // Красные гексы — цели зачистки (§12.495): над областью, под кружками.
    `<g class="map-cells"></g>` +
    // Гекс «Дойти сюда» (§12.509): обводка, не кликается — клик ловит поле.
    `<g class="map-go"></g>` +
    // Пунктир пути, пока цель только выбрана (§12.511): как у ушедшего отряда.
    `<g class="map-plan"><polyline class="map-plan-path"/></g>` +
    roads +
    // Куда расползётся очаг (§12.437): над дорогами, под кружками.
    `<defs><marker id="map-spread-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
    `<path class="map-spread-head" d="M0 0 L10 5 L0 10 Z"/></marker></defs>` +
    `<g class="map-spreads"></g>` +
    // Логова рейдеров (§12.552): над дорогами, под Базой и участками.
    `<g class="map-lairs"></g>` +
    `<g class="map-home" transform="translate(${hx},${hy})">` +
    `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
    siteGlyph("home", SITE_R * 0.84) +
    siteName("База", SITE_R + 18) +
    // До осмотра входа база — силуэт «?» (§12.422), как неразведанный участок.
    `<text class="map-fog-mark" y="6">?</text>` +
    `<path class="map-home-flash" d="${siteHex(SITE_R)}"/>` +
    `</g>` +
    all
      .map(
        (s, i) =>
          `<g class="map-site" data-site="${i}" transform="translate(${px(i)},${py(i)})">` +
          `<path class="map-hex" d="${siteHex(SITE_R)}"/>` +
          `<path class="map-ring" d="${siteHex(SITE_R)}"/>` +
          siteGlyph(s.id, SITE_R * 0.84) +
          siteName(s.label || s.id, SITE_R + 18) +
          // Неразведанный участок (§12.320) — знак вопроса вместо глифа и имени.
          `<text class="map-fog-mark" y="6">?</text>` +
          `<g class="map-claim" transform="translate(${SITE_R * 0.95},${-SITE_R * 0.95})" style="display:none"></g>` +
          `<g class="map-rule rule-tag" transform="translate(${-SITE_R * 0.95},${-SITE_R * 0.95})" style="display:none">` +
          `<rect x="-9" y="-9" width="18" height="18" rx="4"/><text y="4">↻</text></g>` +
          "</g>",
      )
      .join("") +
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
  ], {
    left: world.x - landX + SITE_WILD.left * landK,
    right:
      landX + (SITE_LAND[0] + SITE_WILD.right) * landK - world.x - world.w,
    bottom:
      landY + (SITE_LAND[1] + SITE_WILD.bottom) * landK - world.y - world.h,
  });
  const marks = [...holder.querySelectorAll(".map-site")];
  // База — вход в окрестности (§12.349): «Пошарить рядом» участка не имеет,
  // окрестности — то, что вокруг самой базы. Осмотр, мимо `sendAction`.
  const homeMark = holder.querySelector(".map-home");
  if (homeMark && (meta?.missions ?? []).some((m) => m.nearby)) {
    homeMark.classList.add("pick");
    // Выбор отряда клик не снимает (§12.407): База — место, а не «без
    // отряда» (§12.355), и «Пошарить рядом» с §12.363 ходят и отряды.
    homeMark.onmousedown = () => {
      if (atHome()) {
        clearMapPick();
        return;
      }
      setMapHome(true);
      setMapPick(-1);
      setMapSpot(-1);
      // База — тоже гекс (§12.509): у отряда дома «встать у порога», у
      // отряда снаружи «Домой».
      setMapGo(meta?.outskirts?.home ?? [0, 0]);
      renderRaidWindow();
    };
  }
  // Клик по красному гексу — выбор цели зачистки (§12.495), как клик по
  // кружку: осмотр, а не отправка. Слушатель один на слой: узлы гексов
  // пересобираются по набору (`syncCells`).
  // Досягаемые гексы отряда снаружи (§12.498): клик выбирает гекс, слой рисует
  // только то, что пропустит ядро.
  const reachLayer = holder.querySelector(".map-reach");
  if (reachLayer) {
    reachLayer.onmousedown = (e) => {
      const cell = e.target.closest?.(".map-reach-cell");
      if (!cell) return;
      // Клик выбирает, а решает карточка «Дойти сюда» с прогнозом (§12.509).
      e.stopPropagation();
      aimGo([Number(cell.dataset.q), Number(cell.dataset.r)]);
    };
  }
  // Клик по любому гексу без участка и очага — «Дойти сюда» (§12.509):
  // выбор, а не отправка; решает карточка в колонке. Свои слои (участки,
  // красные гексы, База, досягаемое) ловят клик сами и сюда его не пускают.
  const svg = holder.querySelector(".map-svg");
  if (svg) {
    // Shift — раньше слоёв: выбирают место они сами. Портреты — выбор отряда.
    svg.addEventListener(
      "mousedown",
      (e) => {
        if (e.shiftKey && e.siteTap && !e.target.closest?.("[data-trip]"))
          rushMap();
      },
      true,
    );
    svg.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || !sitePxHex) return;
      if (
        e.target.closest?.(
          ".map-site, .map-cell, .map-lair, .map-reach-cell, .map-home, .map-trip, .map-trips g, .near-orbit",
        )
      )
        return;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
        ctm.inverse(),
      );
      // За краем поля гексов нет: клик там — «ничего не выбрано».
      if (
        pt.x < world.x ||
        pt.y < world.y ||
        pt.x > world.x + world.w ||
        pt.y > world.y + world.h
      )
        return clearMapPick();
      aimGo(sitePxHex([pt.x, pt.y]));
    });
  }
  // Клик по портретам отряда выбирает его (§12.557) — как плашка в списке.
  for (const cls of [".map-trips", ".map-orbits"])
    holder.querySelector(cls).onmousedown = (e) => {
      const key = e.target.closest?.("[data-trip]")?.dataset.trip;
      const m = key && missionsOut.find((o) => tripFold(o) === key);
      if (m) pickTrip(m);
    };
  const cellLayer = holder.querySelector(".map-cells");
  if (cellLayer) {
    cellLayer.onmousedown = (e) => {
      const cell = e.target.closest?.(".map-cell");
      if (!cell) return;
      if (mapSpot === Number(cell.dataset.code)) {
        clearMapPick();
        return;
      }
      setMapSpot(Number(cell.dataset.code));
      setMapPick(-1);
      setMapHome(false);
      setMapGo(null);
      renderRaidWindow();
      const cure = (meta?.missions ?? []).findIndex((_, k) =>
        raidAtSpot(k, mapSpot),
      );
      const el = cure >= 0 ? raidUi?.cardEls.get(String(cure)) : null;
      if (el && !el.hidden) el.scrollIntoView({ block: "nearest" });
    };
  }
  const lairLayer = holder.querySelector(".map-lairs");
  if (lairLayer) {
    lairLayer.onmousedown = (e) => {
      const code = Number(e.target.closest?.(".map-lair")?.dataset.code ?? -1);
      const l = lairAt(code);
      if (!l) return;
      const aim = goAim();
      if (
        aim
          ? aim[0] === l.at[0] && aim[1] === l.at[1]
          : mapPick < 0 && mapSpot === code
      ) {
        clearMapPick();
        return;
      }
      aimLair(l);
      readNews("lair", [lairCamp(l)]);
      readNews("lair_found", [lairCamp(l)]);
      if (l.known) readNews("raid", [huntDef()]);
      renderRaidWindow();
      const el = l.known ? raidUi?.cardEls.get(String(huntDef())) : null;
      if (el && !el.hidden) el.scrollIntoView({ block: "nearest" });
    };
  }
  // Клик по кружку — **выбор цели, а не отправка** (§12.75, §12.199): он
  // подсвечивает участок, прокручивает к его заказу и становится целью для
  // зачистки. Сама отправка остаётся кнопкой в карточке, где рядом написана
  // цена. `mousedown`, а не `click`, — по общему правилу проекта (§12.84).
  // Клик по кружку заодно **гасит новости его заказов** (§12.245, дословно
  // §12.224 у кнопки палитры): игрок явно пошёл смотреть этот участок, и
  // акцентное число на нём после клика говорило бы «не читано» про то, что
  // стоит в колонке справа. Закрытие окна остаётся вторыми воротами — для
  // участка, на который игрок не кликал, но чью карточку видел.
  marks.forEach((g, i) => {
    g.onmousedown = () => {
      // Дела на участке нет или он не разведан — туда можно просто дойти, как
      // на любой гекс (§12.565).
      if (siteBusy(i)) pickSite(i);
      else aimGo(meta.sites[i].at);
    };
  });
  return marks;
}

/// Слушатели окна. Зовёт `main.js` — на своём месте в порядке подписки.
export function initHqMap() {
  // Печём заранее, под загрузку: иначе первое открытие штаба замирает на полсекунды.
  setTimeout(() => terrainTexture(...SITE_LAND), 0);
  setTimeout(wildTexture, 0);
}
