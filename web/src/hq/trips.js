// Отряды на карте штаба: путь, портреты, метки.

import {
  lastSnap,
  meta,
  missionsOut,
  nodes,
  speed,
  wounded,
} from "../state.js";
import {
  goAimSent,
  pickedHex,
  raidUi,
  siteApproaches,
  siteHexPx,
  siteHome,
} from "./state.js";
import { liveTitle } from "../ui/livetip.js";
import {
  fieldOfNode,
  leadNode,
  tripGains,
  raidHead,
  tripTitle,
} from "./raids.js";
import { mapHover, smoothTrail, syncGoMark, syncReach } from "./map.js";
import { tripFold, tripOn } from "./roster.js";
import { tripPicked } from "./aim.js";
import { esc } from "../ui/text.js";
import { portraitUrl } from "../ui/portrait.js";
import { ITEM_GLYPHS } from "../glyphs.js";
import { SITE_R } from "./hex.js";
import { hexOfCode, placeAt, sameHex, sharedAt, tripAt } from "./places.js";

// Путь отряда на карте штаба, который ещё впереди (§12.532): первая точка — где
// отряд нарисован, она же начало пунктира до отправки (`plannedTrail`). Гексы и
// остаток шага считает ядро (`MissionSnap::trail`, §12.599) — одни на вылазку с
// базы и на приказ снаружи; здесь только сглаживание. Пусто — карты ещё нет.
function tripAhead(m) {
  if (!siteHexPx || !m.trail.length) return null;
  const [a, b, ...rest] = m.trail.map(siteHexPx);
  if (!b) return [a];
  const t = Math.min(1, Math.max(0, 1 - m.step / m.pace));
  const at = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return smoothTrail([at, b, ...rest]);
}

// Гекс, где путь кончается и своего значка нет (§12.600): туда ставят кольцо.
// Участок, место и База отмечают себя сами, а стоящему отряду идти некуда. Так же
// отмечен конец заказа, который ведут вдоль дороги (§12.601).
function tripEnd(m) {
  if (m.trail.length < 2) return null;
  const p = placeAt(m.trail.at(-1));
  return p.home || p.site >= 0 || p.place ? null : p.hex;
}

// Идёт ли отряд к этому гексу: там кончается его путь или стоит его задание — у
// дороги это разные гексы (§12.601). Возвращающийся идёт к Базе.
const headsTo = (m, hex) =>
  !!hex && (sameHex(m.trail.at(-1), hex) || (m.phase !== "back" && tripAt(m, hex)));

// Показан ли путь отряда (§12.692): отряд выбран или под курсором, либо он идёт к
// гексу, который выбран или под курсором. `over` — `mapHover`.
const pathShown = (m, over) =>
  tripOn(m) ||
  over.trip === tripFold(m) ||
  headsTo(m, pickedHex) ||
  headsTo(m, over.hex);

// Центр участка на карте: туда приходит подход к нему.
const sitePoint = (i) => siteApproaches[i]?.at(-1) ?? null;

// Где отряд работает: участок, гекс-цель зачистки (§12.495) или база. `key` — одно
// место на всех, кто работает тут же; у базы шестигранник крупнее (`kind`).
function workPlace(m) {
  if (m.site >= 0)
    return { key: `s${m.site}`, at: siteHexPx(m.trail[0]), kind: "site" };
  if (m.spot >= 0)
    return { key: `c${m.spot}`, at: siteHexPx(hexOfCode(m.spot)), kind: "site" };
  return { key: "home", at: siteHome, kind: "home" };
}

// Где отряд на карте и как он там стоит (§12.587) — одно выражение на стопку,
// круг работающих, вспышку и наводку камеры. `how`: `base` — ещё на базе, не
// рисуется; `ring` — работает кругом у `place`; `pile` — стопкой в начале пути
// `ahead`.
function tripStand(m) {
  const ahead = tripAhead(m);
  if (m.away && m.phase === "work") {
    const place = workPlace(m);
    return { how: "ring", at: place.at, place, ahead };
  }
  const out = !!ahead && m.away;
  return { how: out ? "pile" : "base", at: out ? ahead[0] : null, ahead };
}

// Где отряд нарисован сейчас; `null` — ещё на базе.
export const tripPoint = (m) => tripStand(m).at;

// Значки ушедших отрядов на карте штаба (§12.292, §12.397): пунктир пути
// впереди (§12.532) — только у тех, о ком спросили (`pathShown`), — и в его начале **стопка портретов** отряда там, где он сейчас. Где стоять, считает
// ядро (`MissionSnap::trail`, инвариант 14). Узлы живут по отряду и правятся
// на месте, как всё в штабе (§12.118): пересборка съедала бы клик по соседу и
// сбивала бы анимацию.
export function syncRaidTrips() {
  const layer = raidUi?.mapCol?.querySelector(".map-trips");
  if (!layer) return;
  // Пауза мира останавливает всё живое на карте разом: кот на карте не идёт и
  // не работает, пока стоит время.
  layer.ownerSVGElement?.classList.toggle("paused", speed === 0);
  const seen = new Set();
  // Сколько отрядов уже отметили гекс: кольца встают одно в другом.
  const ends = new Map();
  const over = mapHover();
  missionsOut.forEach((m) => {
    const { how, ahead } = tripStand(m);
    // Путь есть уже на сборе: цель занята с заявки, а не с ухода.
    if (!ahead) return;
    const key = `${m.x},${m.y}`;
    seen.add(key);
    let g = layer.querySelector(`[data-key="${key}"]`);
    if (!g) {
      g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("class", "map-trip");
      g.dataset.key = key;
      g.innerHTML =
        `<polyline class="map-trip-path"/>` +
        `<polyline class="map-trip-radio"/>` +
        `<circle class="map-trip-end"/>` +
        `<g class="map-trip-mark"></g>`;
      layer.appendChild(g);
    }
    const back = m.phase === "back";
    const setPoints = (line, pts) => {
      const path = pts
        .map((p) => p.map((v) => v.toFixed(1)).join(","))
        .join(" ");
      if (line.getAttribute("points") !== path)
        line.setAttribute("points", path);
    };
    const shown = pathShown(m, over);
    const line = g.querySelector(".map-trip-path");
    const seenAs = shown ? "" : "none";
    if (line.style.display !== seenAs) line.style.display = seenAs;
    // Пунктир пишется от цели к отряду: штрихи отсчитываются от первой точки, и
    // начатые от отряда ползли бы вместе с ним каждый тик.
    const toSquad = [...ahead].reverse();
    setPoints(line, toSquad);
    // Связь (§12.277): пока радист за рацией, по пути от базы бегут импульсы.
    // Режет она только дорогу, поэтому на работе импульсов нет.
    const radio = g.querySelector(".map-trip-radio");
    // Бегут они прочь от базы: домой база — цель, наружу — за спиной отряда.
    setPoints(radio, back ? toSquad : ahead);
    const live = shown && m.manned && (m.phase === "travel" || back);
    if (radio.style.display !== (live ? "" : "none"))
      radio.style.display = live ? "" : "none";
    const tag = tripTag(m);
    g.style.setProperty("--squad", tag.tint);
    const ring = g.querySelector(".map-trip-end");
    const end = tripEnd(m);
    ring.style.display = end ? "" : "none";
    if (end) {
      const nth = ends.get(String(end)) ?? 0;
      ends.set(String(end), nth + 1);
      const [cx, cy] = siteHexPx(end);
      ring.setAttribute("cx", cx.toFixed(1));
      ring.setAttribute("cy", cy.toFixed(1));
      ring.setAttribute("r", 9 + nth * 6);
      // Заливка прячет хвост пунктира внутри кольца; внешнее не закрывает
      // внутреннего.
      ring.classList.toggle("outer", nth > 0);
      ring.style.setProperty("--squad", tripTint(m));
    }
    const mark = g.querySelector(".map-trip-mark");
    markTrip(mark, m);
    const html = tripStackSvg(m);
    if (mark._html !== html) {
      mark._html = html;
      mark.innerHTML = html;
    }
    // Место пишется CSS-свойством, а не атрибутом: снимок двигает стопку
    // скачком раз в тик, а переход в стиле сглаживает его в ровный ход.
    const [x, y] = ahead[0];
    const at = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    if (mark.style.transform !== at) mark.style.transform = at;
    // Кругом у места работы рисует `syncOrbits`. Отряд ещё на базе не рисуется:
    // где он, и так ясно, а цель названа плашкой у кружка или кольцом.
    const show = how === "pile" ? "" : "none";
    if (mark.style.display !== show) mark.style.display = show;
    liveTitle(mark, tripTitle(m, tag.full));
  });
  syncReach();
  syncGoMark();
  syncPlanPath();
  for (const g of [...layer.children]) if (!seen.has(g.dataset.key)) g.remove();
  syncOrbits();
  syncHeld();
  syncFlashes();
}

// Портреты отряда на карте: чей это узел — для клика, выбранный — золотой.
function markTrip(el, m) {
  const key = tripFold(m);
  if (el.dataset.trip !== key) el.dataset.trip = key;
  el.style.setProperty("--squad", tripTint(m));
}

const tripTint = (m) => (tripOn(m) ? "#e2c46a" : tripTag(m).tint);

// Куда пойдёт отряд, пока цель только выбрана (§12.511): тот же пунктир, что
// у ушедшего (`syncRaidTrips`), — сглаженный, но золотой, как сам выбор: цвет
// отряда линия берёт, когда он вышел (§12.556). Путь один на гекс и на задание
// (§12.581) и считает его ядро, `GoSnap::route`: дома — от базы, снаружи — от точки, где
// отряд нарисован (§12.534). Никто не выбран — пути нет. Прямую в JS не считаем:
// она разошлась бы с ходом отряда.
function plannedTrail() {
  const aim = pickedHex;
  const go = lastSnap?.go;
  if (!aim || !go || go.here || !go.crew.length) return [];
  if (`${go.x},${go.y},${go.at.join(",")}` !== goAimSent) return [];
  if (!sameHex(go.at, aim)) return [];
  const out = fieldOfNode(leadNode());
  // Уже идёт туда — его путь на карте есть. Место занял другой — идти незачем,
  // если вдвоём там не работают (§12.564).
  if (missionsOut.some((m) => tripPicked(m) && (m === out || !sharedAt(m.def, m.spot))))
    return [];
  const route = [...go.route];
  // Встанут рядом с логовом (`GoSnap::beside`), а план ведёт до места, куда
  // щёлкнули (§12.565): обрыв за гекс до «?» читался ошибкой.
  if (route.length && go.beside) route.push(aim);
  // Заказ вдоль дороги кончается в её конце (§12.601), а не у значка. Очаг на
  // участке выжигают на его гексе — по дороге тогда не идут.
  const place = placeAt(aim);
  if (route.length && place.site >= 0 && !place.cell)
    route.push(...(meta?.sites?.[place.site]?.road ?? []));
  if (route.length < 2) return [];
  const line = route.map(siteHexPx);
  // Отряд снаружи стоит между гексами, и линия идёт от него самого (§12.534),
  // а не от центра гекса, где он числится: та выходила мимо портретов.
  const from = out && tripPoint(out);
  if (from) line[0] = from;
  return smoothTrail(line);
}

function syncPlanPath() {
  const layer = raidUi?.mapCol?.querySelector(".map-plan");
  if (!layer || !siteHexPx) return;
  const points = plannedTrail()
    .map((p) => p.map((v) => v.toFixed(1)).join(","))
    .join(" ");
  if (layer.dataset.key === points) return;
  layer.dataset.key = points;
  layer.querySelector(".map-plan-path").setAttribute("points", points);
}

// Портрет кота на карте (§12.396, §12.397): круг в рамке. Картинка обрезается
// одним `clipPath` в долях рамки, поэтому годится любого размера.
function faceSvg(id, r, cls = "") {
  const e = (lastSnap?.entities ?? []).find((o) => o.id === id);
  const src = portraitUrl(e?.sprite);
  const hurt = wounded.has(id) ? " hurt" : "";
  return (
    `<g class="face${hurt} ${cls}"><circle class="face-ring" r="${r + 2}"/>` +
    (src
      ? `<image href="${src}" x="${-r}" y="${-r}" width="${r * 2}" height="${r * 2}" clip-path="url(#map-face-clip)" preserveAspectRatio="xMidYMid slice"/>`
      : `<text class="face-initial" y="4">${esc(id.slice(0, 1).toUpperCase())}</text>`) +
    `</g>`
  );
}

// Стопка портретов отряда в дороге (§12.397): проводник первым, за ним ещё
// двое внахлёст, остальные — «+N». Без покачивания шагом: стопка едет по
// пути ровно, а место считает ядро. Плашки у стопки нет (§12.543): сколько
// котов, видно по лицам и «+N», а чей путь — по цвету. На обратной дороге сбоку едет глиф добычи —
// «в лапах», а не над головой (§12.109), и только если её несут.
const STACK_R = 11;

function tripStackSvg(m) {
  const ids = [...(m.squad ?? [])].sort(
    (a, b) => (b === m.guide) - (a === m.guide),
  );
  const shown = ids.slice(0, 3);
  const more = ids.length - shown.length;
  const step = STACK_R * 1.25;
  const n = shown.length + (more > 0 ? 1 : 0);
  const x0 = (-(n - 1) * step) / 2;
  const faces = shown
    .map(
      (id, k) =>
        `<g transform="translate(${(x0 + k * step).toFixed(1)},0)">${faceSvg(id, STACK_R)}</g>`,
    )
    .join("");
  const plus =
    more > 0
      ? `<g transform="translate(${(x0 + shown.length * step).toFixed(1)},0)"><circle class="face-ring" r="${STACK_R + 2}"/><text class="face-more" y="4">+${more}</text></g>`
      : "";
  const right = x0 + (n - 1) * step + STACK_R;
  // Первое, что отряд **правда несёт**: образец без прибора сбора ядро везёт
  // строкой с нулём (`loot_count`), и первая строка набора (по имени, `sample`
  // раньше `scrap`) рисовала бы колбу у отряда без пробоотборника.
  const [carried] = tripGains(m);
  // Полевой отряд несёт ношу с собой, куда бы ни шёл: она едет из ядра.
  const item = m.field?.live
    ? m.field.carried?.[0]?.[0]
    : m.phase === "back" && !m.failed && m.share > 0
      ? carried?.[0]
      : null;
  const it = item != null ? (meta?.items ?? [])[item] : null;
  const loot =
    it && ITEM_GLYPHS[it.id]
      ? `<use class="trip-loot" href="#g-item-${it.id}" x="${(right + 3).toFixed(1)}" y="-3" width="15" height="15" style="color:${it.color};fill:currentColor"/>`
      : "";
  return `<g class="trip-stack">${faces}${plus}${loot}</g>`;
}

// Радиус портрета в круге и радиусы круга и дуги работы (§12.396, §12.397).
// Дуги вложены внутрь и не должны резать углы гекса; у базы вылазок бывает больше,
// поэтому и круг шире.
const NEAR_FACE = 13;

const ORBIT_AT = { home: SITE_R + 30, site: SITE_R + 26 };

// Вспышка стадии — вокруг портретов отряда, а не вокруг гекса.
const FLASH_R = 20;

const ARC_AT = { home: SITE_R + 13, site: SITE_R + 9 };

// Период круга — секунды настенных часов: это подача, а не время мира.
const NEAR_PERIOD = 14;

// Коты, работающие на месте (§12.396, §12.397), — кругом вокруг того, где
// работают: у базы (цель `base` или `entrance`) или у участка. Под ними дуга
// цвета отряда заполняется по доле работы (`MissionSnap::work` — из ядра,
// инвариант 14). Все коты одного места встают в **один** круг равными долями —
// пять кругов у одного кружка были бы кашей. Узлы живут по месту и по коту и
// правятся на месте (§12.118): пересборка сбивала бы анимацию.
function syncOrbits() {
  const layer = raidUi?.mapCol?.querySelector(".map-orbits");
  if (!layer || !siteHome) return;
  const spots = new Map();
  missionsOut.forEach((m) => {
    const { how, place } = tripStand(m);
    if (how !== "ring" || !place.at) return;
    const { key, at, kind } = place;
    if (!spots.has(key)) spots.set(key, { at, kind, trips: [] });
    spots.get(key).trips.push(m);
  });
  const seen = new Set();
  for (const [key, spot] of spots) {
    seen.add(key);
    let c = [...layer.children].find((n) => n.dataset.c === key);
    if (!c) {
      c = document.createElementNS("http://www.w3.org/2000/svg", "g");
      c.setAttribute("class", "orbit-spot");
      c.dataset.c = key;
      c.innerHTML = `<g class="orbit-arcs"></g><g class="orbit-cats"></g>`;
      layer.appendChild(c);
    }
    const at = `translate(${spot.at[0].toFixed(1)},${spot.at[1].toFixed(1)})`;
    if (c.getAttribute("transform") !== at) c.setAttribute("transform", at);
    const orbit = ORBIT_AT[spot.kind];
    // Дуги — по вылазке, вложенными кольцами: две вылазки у одного участка
    // идут каждая своим сроком.
    const arcs = c.querySelector(".orbit-arcs");
    const ahtml = spot.trips
      .map((m, k) => {
        const r = ARC_AT[spot.kind] - k * 4;
        const len = 2 * Math.PI * r;
        const tint = tripTag(m).tint;
        const done = (len * Math.max(0, Math.min(1000, m.work ?? 0))) / 1000;
        return (
          `<circle class="orbit-track" r="${r}"/>` +
          `<circle class="orbit-arc" r="${r}" transform="rotate(-90)" style="--squad:${tint}" ` +
          `stroke-dasharray="${done.toFixed(1)} ${len.toFixed(1)}"/>`
        );
      })
      .join("");
    if (arcs._html !== ahtml) {
      arcs._html = ahtml;
      arcs.innerHTML = ahtml;
    }
    const cats = c.querySelector(".orbit-cats");
    const list = spot.trips.flatMap((m) =>
      (m.squad ?? []).map((id) => ({ id, m })),
    );
    const mine = new Set();
    list.forEach(({ id, m }, k) => {
      mine.add(id);
      let g = [...cats.children].find((n) => n.dataset.id === id);
      if (!g) {
        g = document.createElementNS("http://www.w3.org/2000/svg", "g");
        g.setAttribute("class", "near-orbit");
        g.dataset.id = id;
        g.innerHTML =
          `<g transform="translate(${orbit},0)"><g class="near-face">` +
          faceSvg(id, NEAR_FACE) +
          `</g></g>`;
        cats.appendChild(g);
      }
      g.querySelector(".face")?.classList.toggle("hurt", wounded.has(id));
      // Ждущий рядом (§12.522): тусклый и без покачивания — он не работает.
      g.classList.toggle("waits", !(m.workers ?? []).includes(id));
      markTrip(g, m);
      // Несколько котов расходятся по кругу равными долями: задержка анимации
      // отрицательная, то есть каждый стартует уже со своего места.
      const delay = `${(-k * NEAR_PERIOD) / list.length}s`;
      if (g.style.animationDelay !== delay) {
        g.style.animationDelay = delay;
        g.querySelector(".near-face").style.animationDelay = delay;
      }
      liveTitle(g, tripTitle(m, id));
    });
    for (const g of [...cats.children]) if (!mine.has(g.dataset.id)) g.remove();
  }
  for (const c of [...layer.children]) if (!seen.has(c.dataset.c)) c.remove();
}

// Пленные (§12.397) — тусклым неподвижным портретом у участка, где их
// оставили (`EntitySnap::held_at`, из ядра). Карта говорит «он там, и за ним
// можно сходить» — и только это: причины плена игра не называет (§12.40).
function syncHeld() {
  const layer = raidUi?.mapCol?.querySelector(".map-held");
  if (!layer) return;
  const bySite = new Map();
  for (const e of lastSnap?.entities ?? []) {
    if (!e.captive || !(e.held_at >= 0)) continue;
    if (!bySite.has(e.held_at)) bySite.set(e.held_at, []);
    bySite.get(e.held_at).push(e.id);
  }
  const html = [...bySite]
    .map(([site, ids]) => {
      const at = sitePoint(site);
      if (!at) return "";
      const [x, y] = at;
      return ids
        .map((id, k) => {
          // Снаружи круга работающих (`ORBIT_AT.site`) и **по ту сторону
          // участка от базы**: со стороны базы к нему подходит путь отряда.
          // Второй и дальше — рядом, поперёк этого направления.
          const [hx, hy] = siteHome ?? [0, 0];
          const len = Math.hypot(x - hx, y - hy) || 1;
          const [dx, dy] = [(x - hx) / len, (y - hy) / len];
          const off = ORBIT_AT.site + NEAR_FACE + 4;
          const side = (k - (ids.length - 1) / 2) * NEAR_FACE * 1.9;
          const fx = x + dx * off - dy * side;
          const fy = y + dy * off + dx * side;
          return (
            `<g class="held-cat" data-tip="${esc(`${id} — в плену. За ним можно сходить: «За своим» в штабе`)}" ` +
            `transform="translate(${fx.toFixed(1)},${fy.toFixed(1)})">${faceSvg(id, NEAR_FACE * 0.85, "held")}</g>`
          );
        })
        .join("");
    })
    .join("");
  if (layer._html !== html) {
    layer._html = html;
    layer.innerHTML = html;
  }
}

// Вспышки на смене стадии (§12.397): отряд вышел за шлюз, дошёл до места,
// кончил работу. Это звонок, а не фон: одно кольцо на событие, и оно гаснет
// само. Прежняя стадия помнится на штабе (`raidUi.phases`), поэтому окно,
// открытое посреди вылазки, ничего не вспыхивает задним числом.
function syncFlashes() {
  const layer = raidUi?.mapCol?.querySelector(".map-flashes");
  if (!layer || !siteHome) return;
  const was = (raidUi.phases ??= new Map());
  const now = new Map();
  for (const m of missionsOut) {
    const key = `${m.def}@${m.x},${m.y}`;
    const phase = m.away ? m.phase : "";
    now.set(key, phase);
    if (!was.has(key) || was.get(key) === phase) continue;
    // Там, где отряд нарисован; у вышедшего и вернувшегося — на базе.
    const at = tripPoint(m) ?? siteHome;
    const ring = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle",
    );
    ring.setAttribute("class", "map-flash");
    ring.setAttribute("cx", at[0].toFixed(1));
    ring.setAttribute("cy", at[1].toFixed(1));
    ring.setAttribute("r", String(FLASH_R));
    ring.style.setProperty("--squad", tripTag(m).tint);
    ring.addEventListener("animationend", () => ring.remove());
    layer.appendChild(ring);
  }
  raidUi.phases = now;
}

const SQUAD_TINT = ["#7fc8ff", "#d9a0f2", "#8fdca0", "#f0b27a", "#9fb4ff"];

const squadTint = (n) => SQUAD_TINT[(Math.max(1, n) - 1) % SQUAD_TINT.length];

// Свободные коты на карте (§12.366) — свой нейтральный цвет: в цвете первого
// отряда их плашка читалась «Отрядом 1».
const FREE_TINT = "#e6e8ee";

// Отряд на карте (§12.543): имя — то же, что в списке слева (`raidHead`), цвет —
// ведущей группы, у отряда без групп нейтральный. Из каких групп он собран,
// карта не говорит: группа — заготовка, а идёт один отряд (§12.524).
export function tripTag(m) {
  const k = m.solo ? -1 : nodes.findIndex((o) => o.x === m.x && o.y === m.y);
  const squad = m.squad ?? [];
  const { name } = raidHead(m);
  const cats = squad.join(", ");
  return {
    n: squad.length,
    tint: k >= 0 ? squadTint(k + 1) : FREE_TINT,
    who: name,
    full: name === cats ? name : `${name} (${cats})`,
  };
}
