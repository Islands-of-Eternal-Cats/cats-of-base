// Отряды на карте штаба: путь, портреты, метки.

import {
  lastSnap,
  meta,
  missionsOut,
  nodes,
  sites,
  speed,
  wounded,
} from "../state.js";
import {
  goAim,
  goAimSent,
  mapPick,
  mapSpot,
  raidHome,
  raidUi,
  raidWinAt,
  siteApproaches,
  siteHexPx,
  siteHome,
  siteTrails,
} from "./state.js";
import { liveTitle } from "../ui/livetip.js";
import {
  FIELD_GOAL,
  RAID_PHASE,
  fieldGoal,
  fieldOfNode,
  lootShare,
  pickAt,
  raidHead,
} from "./raids.js";
import { smoothTrail, syncGoMark, syncReach } from "./map.js";
import { tripFold, tripOn } from "./roster.js";
import { tripPicked } from "./aim.js";
import { lairAt } from "./places.js";
import { esc } from "../ui/text.js";
import { ITEM_GLYPHS } from "../glyphs.js";
import { SITE_R } from "./hex.js";

// Остаток ломаной от доли `f` её длины (0…1) до конца: первая точка — где
// стоит значок отряда, дальше — что ему ещё идти (§12.532).
function trailFrom(trail, f) {
  const seg = trail
    .slice(1)
    .map((p, k) => Math.hypot(p[0] - trail[k][0], p[1] - trail[k][1]));
  let left = Math.max(0, Math.min(1, f)) * seg.reduce((a, b) => a + b, 0);
  for (let k = 0; k < seg.length; k++) {
    if (left <= seg[k] || k === seg.length - 1) {
      const t = seg[k] > 0 ? Math.min(1, left / seg[k]) : 0;
      const [a, b] = [trail[k], trail[k + 1]];
      return [
        [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        ...trail.slice(k + 1),
      ];
    }
    left -= seg[k];
  }
  return trail;
}

// Путь отряда на карте штаба, который ещё впереди (§12.532): первая точка — где
// отряд нарисован, она же начало пунктира до отправки (`plannedTrail`). Пусто —
// рисовать нечего.
function tripAhead(m) {
  // Вдоль дороги участка идёт только **его собственный** заказ — тот, чью
  // дорогу пишет участок (`lay_roads`). Зачистка очага (§12.198)
  // приходит на участок со своей дорогой и работает в кружке (§12.322).
  const walks =
    (meta?.missions ?? [])[m.def]?.site === meta?.sites?.[m.site]?.id;
  // Зачистка на гекс без участка (§12.495) идёт путём из ядра
  // (`MissionSnap::spot_route`) — теми же клетками, что видит карта.
  // Полевой отряд (§12.498) идёт по гексам из ядра: от своего гекса через
  // оставшийся путь; где он внутри шага — доля `step` от `pace`.
  const fieldTrail =
    m.field?.live && siteHexPx
      ? [m.field.at, ...(m.field.route ?? [])].map(siteHexPx)
      : null;
  const trail =
    fieldTrail ??
    (m.site >= 0
      ? (walks ? siteTrails : siteApproaches)[m.site]
      : spotTrail(m));
  if (!trail) return { ahead: null, fieldTrail: null };
  // Рисуется только путь впереди (§12.532): пройденное ни на что не отвечает.
  // `way` мерит от базы, поэтому на обратной дороге ломаная идёт с конца.
  const back = m.phase === "back";
  const way = (m.way ?? 0) / 1000;
  const ahead = fieldTrail
    ? [fieldPoint(m.field, fieldTrail), ...fieldTrail.slice(1)]
    : back
      ? trailFrom([...trail].reverse(), 1 - way)
      : trailFrom(trail, way);
  return { ahead, fieldTrail };
}

// Значки ушедших отрядов на карте штаба (§12.292, §12.397): пунктир пути
// впереди (§12.532) и в его начале **стопка портретов** отряда там, где он сейчас. Где стоять, считает
// ядро (`MissionSnap::way`, тем же разложением срока, что и стадия, —
// инвариант 14); здесь только длина ломаной. Узлы живут по отряду и правятся
// на месте, как всё в штабе (§12.118): пересборка съедала бы клик по соседу и
// сбивала бы анимацию.
export function syncRaidTrips() {
  const layer = raidUi?.mapCol?.querySelector(".map-trips");
  if (!layer) return;
  // Пауза мира останавливает всё живое на карте разом: кот на карте не идёт и
  // не работает, пока стоит время.
  layer.ownerSVGElement?.classList.toggle("paused", speed === 0);
  const seen = new Set();
  missionsOut.forEach((m) => {
    const { ahead, fieldTrail } = tripAhead(m);
    // Пунктир пути виден уже на сборе: цель занята с заявки, а не с ухода.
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
    // Пунктир пишется от цели к отряду: штрихи отсчитываются от первой точки, и
    // начатые от отряда ползли бы вместе с ним каждый тик.
    const toSquad = [...ahead].reverse();
    setPoints(g.querySelector(".map-trip-path"), toSquad);
    // Связь (§12.277): пока радист за рацией, по пути от базы бегут импульсы.
    // Режет она только дорогу, поэтому на работе импульсов нет.
    const radio = g.querySelector(".map-trip-radio");
    // Бегут они прочь от базы: домой база — цель, наружу — за спиной отряда.
    setPoints(radio, back ? toSquad : ahead);
    const live = m.manned && (m.phase === "travel" || back);
    if (radio.style.display !== (live ? "" : "none"))
      radio.style.display = live ? "" : "none";
    const tag = tripTag(m);
    g.style.setProperty("--squad", tag.tint);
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
    // На работе отряд стоит кругом у участка (`syncOrbits`), а не стопкой на
    // пути; у участка-дороги конец пути — не кружок, там стопка остаётся.
    // Отряд ещё на базе (собирается) не рисуется: где он, и так ясно, а цель
    // названа плашкой у кружка и пунктиром пути.
    const there = m.phase === "work" && !walksRoad(m);
    const show = there || !(fieldTrail || m.way > 0) ? "none" : "";
    if (mark.style.display !== show) mark.style.display = show;
    const what = (meta?.missions ?? [])[m.def]?.label ?? "";
    const who = tag.full;
    liveTitle(
      mark,
      fieldTrail
        ? `${who} — ${FIELD_GOAL[fieldGoal(m.field)] ?? ""}${what ? `: ${what}` : ""}`
        : `${who} — ${RAID_PHASE[m.phase] ?? "сбор"}: ${what}`,
    );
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
  el.style.setProperty("--squad", tripOn(m) ? "#e2c46a" : tripTag(m).tint);
}

// Где отряд нарисован сейчас; `null` — ещё на базе.
export function tripPoint(m) {
  if (m.phase === "work" && !walksRoad(m)) {
    if (m.site >= 0) return siteApproaches[m.site]?.at(-1) ?? null;
    return spotTrail(m)?.at(-1) ?? siteHome;
  }
  const { ahead, fieldTrail } = tripAhead(m);
  return ahead && (fieldTrail || m.way > 0) ? ahead[0] : null;
}

// Где полевой отряд внутри шага (§12.498): от своего гекса к следующему на
// долю шага, прошедшую из `pace` (числа из ядра).
function fieldPoint(f, trail) {
  if (trail.length < 2 || !(f.pace > 0)) return trail[0];
  const t = Math.min(1, Math.max(0, 1 - f.step / f.pace));
  const [a, b] = trail;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Куда пойдёт отряд, пока цель только выбрана (§12.511): тот же пунктир, что
// у ушедшего (`syncRaidTrips`), — сглаженный, но золотой, как сам выбор: цвет
// отряда линия берёт, когда он вышел (§12.556). Путь считает ядро: у участка — подход
// `siteApproaches` (тот самый, по которому пойдёт вылазка), у «Дойти сюда» —
// `GoSnap::route` (снаружи — от точки, где отряд нарисован, §12.534). Прямую в JS не
// считаем: она разошлась бы с ходом отряда.
function plannedTrail() {
  const node = !raidHome && raidWinAt ? pickAt(raidWinAt.x, raidWinAt.y) : null;
  const aim = goAim();
  if (aim) {
    const go = lastSnap?.go;
    const fresh =
      go &&
      go.at[0] === aim[0] &&
      go.at[1] === aim[1] &&
      `${go.x},${go.y},${aim.join(",")}` === goAimSent;
    const route = fresh && !go.here ? [...(go.route ?? [])] : [];
    // Встанут рядом с логовом (`GoSnap::beside`), а план ведёт до места, куда
    // щёлкнули (§12.565): обрыв за гекс до «?» читался ошибкой.
    if (route.length && go.beside) route.push(aim);
    if (route.length < 2) return [];
    const line = route.map(siteHexPx);
    // Отряд снаружи стоит между гексами, и линия идёт от него самого (§12.534),
    // а не от центра гекса, где он числится: та выходила мимо портретов.
    const out = fieldOfNode(node);
    const from = out && tripAhead(out).ahead?.[0];
    if (from) line[0] = from;
    return smoothTrail(line);
  }
  const lair = mapPick < 0 ? lairAt(mapSpot) : null;
  if (!(mapPick >= 0) && !lair) return [];
  // Отряд снаружи пойдёт от своего гекса, а этой дороги у снимка нет: молчим,
  // чем рисовать путь от базы, которым он не пойдёт.
  if (node?.busy || missionsOut.some(tripPicked)) return [];
  if (lair) return smoothTrail(lair.route.map(siteHexPx));
  // Заказ ведёт вдоль всей дороги, зачистка — только до места (§12.322).
  const burning = sites[mapPick]?.blight != null;
  return (burning ? siteApproaches : siteTrails)[mapPick] ?? [];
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

// Путь до гекса-цели зачистки без участка (§12.495): клетки из ядра,
// сглаженные как подход к участку. `null` — у вылазки нет такой цели.
function spotTrail(m) {
  if (!(m.spot >= 0) || !m.spot_route?.length || !siteHexPx) return null;
  return smoothTrail(m.spot_route.map(siteHexPx));
}

// Заказ идёт вдоль дороги участка и работает на ней, а не в кружке (§12.292).
function walksRoad(m) {
  const site = meta?.sites?.[m.site];
  return (
    (meta?.missions ?? [])[m.def]?.site === site?.id &&
    (site?.road ?? []).length > 0
  );
}

// Портрет кота на карте (§12.396, §12.397): круг в рамке. Картинка обрезается
// одним `clipPath` в долях рамки, поэтому годится любого размера.
function faceSvg(id, r, cls = "") {
  const e = (lastSnap?.entities ?? []).find((o) => o.id === id);
  const src = e?.sprite
    ? `${import.meta.env.BASE_URL}portraits/${encodeURIComponent(e.sprite)}.png`
    : "";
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
  // раньше `scrap`) рисовала бы колбу у отряда без пробоотборника. Доля — та же
  // округлённая вниз арифметика, что на возвращении.
  const carried = (m.loot ?? []).find(
    ([, n]) => Math.floor((n * Math.min(100, lootShare(m))) / 100) > 0,
  );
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
// У базы шестигранник крупнее, поэтому и круг шире.
const NEAR_FACE = 13;

const ORBIT_AT = { home: SITE_R * 2.9, site: SITE_R * 2.4 };

const ARC_AT = { home: SITE_R * 2.05, site: SITE_R * 1.55 };

// Период круга — секунды настенных часов: это подача, а не время мира.
const NEAR_PERIOD = 14;

// Коты, работающие на месте (§12.396, §12.397), — кругом вокруг того, где
// работают: у базы (заказ без участка, `nearby`) или у участка. Под ними дуга
// цвета отряда заполняется по доле работы (`MissionSnap::work` — из ядра,
// инвариант 14). Все коты одного места встают в **один** круг равными долями —
// пять кругов у одного кружка были бы кашей. Узлы живут по месту и по коту и
// правятся на месте (§12.118): пересборка сбивала бы анимацию.
function syncOrbits() {
  const layer = raidUi?.mapCol?.querySelector(".map-orbits");
  if (!layer || !siteHome) return;
  const spots = new Map();
  missionsOut.forEach((m) => {
    if (!m.away || m.phase !== "work") return;
    let key, at, kind;
    const toSpot = m.site < 0 ? spotTrail(m) : null;
    if (toSpot) {
      // Работают у красного гекса (§12.495), кругом, как у участка.
      [key, at, kind] = [`c${m.spot}`, toSpot[toSpot.length - 1], "site"];
    } else if (m.site < 0) {
      [key, at, kind] = ["home", siteHome, "home"];
    } else {
      if (walksRoad(m)) return; // на дороге работают стопкой (`syncRaidTrips`)
      const trail = siteApproaches[m.site];
      if (!trail) return;
      [key, at, kind] = [`s${m.site}`, trail[trail.length - 1], "site"];
    }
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
      const what = (meta?.missions ?? [])[m.def]?.label ?? "";
      liveTitle(g, `${id} — ${RAID_PHASE[m.phase] ?? "сбор"}: ${what}`);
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
      const trail = siteApproaches[site];
      if (!trail) return "";
      const [x, y] = trail[trail.length - 1];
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
    const prev = was.get(key);
    const end =
      m.site >= 0
        ? (siteApproaches[m.site]?.at(-1) ?? siteHome)
        : (spotTrail(m)?.at(-1) ?? siteHome);
    // Полевой отряд (§12.529) меняет стадию там, где стоит, а не у базы.
    const at =
      m.field?.live && siteHexPx
        ? siteHexPx(m.field.at)
        : prev === "" || phase === ""
          ? siteHome
          : end;
    const ring = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle",
    );
    ring.setAttribute("class", "map-flash");
    ring.setAttribute("cx", at[0].toFixed(1));
    ring.setAttribute("cy", at[1].toFixed(1));
    ring.setAttribute("r", String(SITE_R));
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
