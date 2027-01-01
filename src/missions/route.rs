//! Дорога отряда по гексам: путь, его длина и сколько осталось.

use crate::components::*;
use crate::ground::{Ground, PLAIN_STEP};
use crate::hex::Hex;

use super::time::linked_span;

/// Гекс, где делается заказ (§12.498): цель зачистки, иначе гекс участка,
/// иначе гекс базы — заказ без места (вылазка за своим) делают у порога.
pub(crate) fn order_hex(sites: &SiteRules, site: Option<usize>, spot: Option<Hex>) -> Hex {
    spot.or_else(|| site.and_then(|s| sites.0.get(s).map(|r| r.at)))
        .unwrap_or(sites.1)
}

/// Путь полевого отряда по гексам (§12.498): самый быстрый (`Ground::route`,
/// §12.602), без начального гекса.
pub(crate) fn field_route(ground: &Ground, from: Hex, to: Hex) -> Vec<Hex> {
    ground.route(from, to).into_iter().skip(1).collect()
}

/// Доли тика (§12.514): путь полевого отряда меряется в них, чтобы ни срез
/// троп, ни цена гекса не терялись на округлении шага — остаток переходит на
/// следующий гекс. Тик ходьбы проходит ровно `STRIDE`; доля — процент троп от
/// единицы цены гекса (`PLAIN_STEP`), и делится всё нацело.
pub(crate) const STRIDE: i32 = 100 * PLAIN_STEP;

/// Длина шага по обычному гексу в долях тика у отряда с тропами (§12.514):
/// «Знание троп» ускоряет ходьбу на свой процент — тот же, что `travel` срезает у
/// вылазки в прогнозе, — ход и прогноз сходятся до тика. Шаг не бывает короче тика.
pub(crate) fn hex_len(pace: i32, cut: i32) -> i32 {
    (pace * (100 - cut.clamp(0, 100)) * PLAIN_STEP).max(STRIDE)
}

/// Длина пути ценой `price` (`Ground`) у отряда с обычным шагом `len`.
fn priced(len: i32, price: i32) -> i32 {
    len / PLAIN_STEP * price
}

/// Тиков, чтобы пройти `units` долей (вверх: недошедший шаг — ещё тик).
pub(crate) fn walk_ticks(units: i32) -> i32 {
    (units.max(0) + STRIDE - 1) / STRIDE
}

/// Тиков ходьбы между гексами (§12.498) самым быстрым путём (§12.602) у отряда с
/// обычным шагом `len` (`hex_len`).
pub(crate) fn field_road(ground: &Ground, len: i32, from: Hex, to: Hex) -> i32 {
    walk_ticks(priced(len, ground.dist(from, to)))
}

/// Длина `k`-го шага пути отряда (§12.602): по цене гексов, а с караваном — как
/// по обычным.
fn edge(ground: &Ground, len: i32, field: &Field, k: usize) -> i32 {
    let from = match k {
        0 => field.at,
        _ => field.route[k - 1],
    };
    match field.route.len() - k <= field.led {
        true => len,
        false => priced(len, ground.price(from, field.route[k])),
    }
}

/// Дорога участка, вдоль которой делают заказ (§12.601): гексы за `order_hex`.
/// Пусто — заказ делают в одной точке; зачистка (`spot`) по дороге не ходит.
pub(crate) fn order_road(sites: &SiteRules, site: Option<usize>, spot: Option<Hex>) -> &[Hex] {
    match (spot, site.and_then(|s| sites.0.get(s))) {
        (None, Some(site)) => &site.road,
        _ => &[],
    }
}

/// Подход к месту заказа (§12.530): доли тика ходьбы от гекса заказа до
/// самого места — то, чего на гексах карты не видно. «Пошарить рядом» и вылазка
/// за своим делаются у гекса базы, но не на нём. У участка с проложенной дорогой
/// (`lay_roads`) и у зачистки (`aimed`) весь путь — гексы, и подхода нет.
///
/// Считается остатком: дорога заказа туда (`leg_units`) минус путь от базы до
/// него и по дороге участка (`road` шагов с караваном). Поэтому путь с базы и путь
/// снаружи — одна мера.
fn order_spur(
    rule: &MissionRule,
    sites: &SiteRules,
    len: i32,
    cut: i32,
    target: Hex,
    road: usize,
) -> i32 {
    let price = sites.2.dist(sites.1, target) + road as i32 * PLAIN_STEP;
    (leg_units(rule, cut).0 - priced(len, price)).max(0)
}

/// Дорога заказа туда и домой, в долях тика, со срезом троп (§12.256). У
/// проложенной по гексам (`legs`) половины свои, у прочих — равные.
pub(super) fn leg_units(rule: &MissionRule, cut: i32) -> (i32, i32) {
    let half = rule.travel * (PLAIN_STEP / 2);
    let (there, back) = rule.legs.unwrap_or((half, half));
    let rest = 100 - cut.clamp(0, 100);
    (there * rest, back * rest)
}

/// Путь отряда к заказу от точки, где он сейчас (§12.601): к месту, а у участка с
/// дорогой — дальше вдоль неё до конца. Возвращает отряд с путём, тики туда и
/// тики домой **от конца заказа**. Одно выражение на приказ, ворота и прогноз
/// (инвариант 14).
pub(crate) fn order_way(
    rule: &MissionRule,
    sites: &SiteRules,
    len: i32,
    cut: i32,
    from: &Field,
    site: Option<usize>,
    spot: Option<Hex>,
) -> (Field, i32, i32) {
    let target = order_hex(sites, site, spot);
    let road = order_road(sites, site, spot);
    let spur = order_spur(rule, sites, len, cut, target, road.len());
    let (mut way, _) = field_way(&sites.2, len, from, target, spur);
    let near = way.route.is_empty();
    way.route.extend(road);
    way.led = road.len();
    if near && !road.is_empty() {
        way.step = edge(&sites.2, len, &way, 0);
    }
    let there = walk_ticks(units_left(&sites.2, len, &way));
    let end = road.last().copied().unwrap_or(target);
    (way, there, way_back(sites, len, end, spur))
}

/// Ведёт ли отряд заказ вдоль дороги участка (§12.601): начало пройдено, конец
/// впереди.
pub(crate) fn on_road(field: &Field) -> bool {
    field.goal == Goal::Work && (1..=field.led).contains(&field.route.len())
}

/// Тиков от места заказа (гекс `at` и подход `spur`) до базы.
pub(crate) fn way_back(sites: &SiteRules, len: i32, at: Hex, spur: i32) -> i32 {
    walk_ticks(spur + priced(len, sites.2.dist(at, sites.1)))
}

/// Сколько отряду ещё идти по начатому пути, в долях тика: сойти с прежнего
/// подхода, гексы, новый подход.
fn units_left(ground: &Ground, len: i32, field: &Field) -> i32 {
    match field.route.len() {
        0 => (field.spur - field.off).abs(),
        n => {
            let steps: i32 = (1..n).map(|k| edge(ground, len, field, k)).sum();
            field.off + field.step + steps + field.spur
        }
    }
}

/// Новый путь отряда к гексу `to` и подходу `spur` от него **от точки, где он
/// сейчас** (§12.514, §12.530): отряд, вышедший из `at` к `route[0]` и не
/// дошедший, стоит на ребре. Дорога начинается с того конца ребра, через
/// который короче: дошагать до следующего гекса (остаток шага) или вернуться в
/// свой (пройденная часть). Телепорта в центр гекса нет, и пройденное не
/// пропадает. Стоящий на подходе сперва сходит с него.
///
/// Возвращает отряд с новым путём и сколько тиков ходьбы; `len` — обычный шаг
/// (`hex_len`), `Field::step` — остаток шага в тех же долях. Отпустивший караван
/// (`led`) остаток шага идёт уже своим ходом. Разворот посреди
/// шага пишется так: отряд числится в гексе, куда шёл, и идёт назад ровно
/// пройденную часть, — нарисован он в той же точке (`t = 1 − step/шаг`).
/// Одно выражение на приказы, автоповорот, прогноз и ворота (инвариант 14).
pub(crate) fn field_way(
    ground: &Ground,
    len: i32,
    field: &Field,
    to: Hex,
    spur: i32,
) -> (Field, i32) {
    let mut out = field.clone();
    out.spur = spur;
    out.led = 0;
    match turn(ground, len, field, to) {
        Some((true, next, step)) => {
            out.route = std::iter::once(next)
                .chain(field_route(ground, next, to))
                .collect();
            out.step = step;
        }
        Some((false, next, step)) => {
            out.at = next;
            out.route = std::iter::once(field.at)
                .chain(field_route(ground, field.at, to))
                .collect();
            out.step = step;
        }
        None => {
            out.route = field_route(ground, field.at, to);
            out.step = match out.route.is_empty() {
                true => 0,
                false => edge(ground, len, &out, 0),
            };
        }
    }
    (out, field_ticks(ground, len, field, to, spur))
}

/// Сколько тиков займёт `field_way`, не строя самого пути: подсветка спрашивает
/// это у каждого гекса карты на каждом снимке (§12.685).
pub(crate) fn field_ticks(ground: &Ground, len: i32, field: &Field, to: Hex, spur: i32) -> i32 {
    let dist = |from: Hex| priced(len, ground.dist(from, to));
    walk_ticks(match turn(ground, len, field, to) {
        Some((true, next, step)) => step + dist(next) + spur,
        Some((false, _, step)) => step + dist(field.at) + spur,
        None if field.at == to => (spur - field.off).abs(),
        None => field.off + dist(field.at) + spur,
    })
}

/// С какого конца ребра начнёт путь к `to` отряд, стоящий на нём: вперёд ли,
/// гекс впереди и сколько до выбранного конца. `None` — шаг по гексам не начат.
fn turn(ground: &Ground, len: i32, field: &Field, to: Hex) -> Option<(bool, Hex, i32)> {
    let &next = field.route.first()?;
    let was = edge(ground, len, field, 0);
    let now = priced(len, ground.price(field.at, next));
    let left = field.step.clamp(0, was);
    let left = (i64::from(left) * i64::from(now) / i64::from(was)) as i32;
    let walked = now - left;
    // С подхода ещё не сошли — шаг по гексам не начат.
    if walked <= 0 || field.off != 0 {
        return None;
    }
    let dist = |from: Hex| priced(len, ground.dist(from, to));
    let on = left + dist(next) <= walked + dist(field.at);
    Some((on, next, if on { left } else { walked }))
}

/// Заказ, нацеленный на гекс (§12.508). У зачистки своего места нет, и дорога
/// туда и обратно — **до выбранного гекса**, той же мерой, что у участка
/// (`Ruleset::lay_roads`: `Ground::dist` × `pace`) и у полевого отряда
/// (`field_road`). До §12.508 у неё стояло одно число на заказ (`travel` в
/// рулсете), и край очага у самой базы стоил дороги до дальнего корня.
///
/// Одно выражение на уход (`run_missions`), прогноз по цели (`node_aims`) и
/// снимок идущей вылазки (инвариант 14). Без масштаба карты (`pace: 0`,
/// синтетические схемы) и у «Расчистить вход» (`entrance`) остаётся число заказа.
pub(crate) fn aimed<'a>(
    rule: &'a MissionRule,
    sites: &SiteRules,
    field: &FieldRules,
    spot: Option<Hex>,
) -> std::borrow::Cow<'a, MissionRule> {
    match spot {
        Some(spot) if rule.targeted() && !rule.entrance() && field.pace > 0 => {
            let mut aimed = rule.clone();
            let leg = field.step() * sites.2.dist(sites.1, spot);
            aimed.legs = Some((leg, leg));
            aimed.travel = crate::ruleset::laid_ticks((leg, leg));
            std::borrow::Cow::Owned(aimed)
        }
        _ => std::borrow::Cow::Borrowed(rule),
    }
}

/// Где отряд на карте штаба и что ему ещё идти (§12.599) — одно выражение на
/// вылазку с базы и на приказ снаружи.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Trail {
    /// Гексы: из которого отряд вышел, следующий и дальше до цели. Один — стоит.
    pub(crate) hexes: Vec<Hex>,
    /// Остаток шага до второго гекса и весь этот шаг, в долях тика: он у каждой
    /// пары гексов свой (§12.602).
    pub(crate) step: i32,
    pub(crate) pace: i32,
    /// Отряд ведёт заказ вдоль дороги участка (`on_road`).
    pub(crate) along: bool,
}

/// Путь вылазки на карте: у вышедшей — её гексы, а у собирающейся — вся дорога,
/// какой она пойдёт, от самой базы и до конца заказа: маршрут и первый шаг
/// заводит уход. Подход (`Field::spur`) не рисуется: отряд стоит в гексе заказа.
pub(crate) fn trail(m: &Mission, len: i32, sites: &SiteRules) -> Trail {
    if m.gone {
        return Trail {
            hexes: field_hexes(&m.field),
            step: m.field.step,
            pace: match m.field.route.is_empty() {
                true => len,
                false => edge(&sites.2, len, &m.field, 0),
            },
            along: on_road(&m.field),
        };
    }
    let (to, road) = match m.heading() {
        Some(to) => (to, &[][..]),
        None => (
            order_hex(sites, m.site, m.spot),
            order_road(sites, m.site, m.spot),
        ),
    };
    let mut hexes = sites.2.route(sites.1, to);
    let near = hexes.len() == 1;
    hexes.extend(road);
    let step = match hexes[..] {
        [a, b, ..] if !near => priced(len, sites.2.price(a, b)),
        _ => len,
    };
    Trail {
        hexes,
        step,
        pace: step,
        along: false,
    }
}

/// Гексы отряда: где он и что впереди. Ими же строится пунктир до отправки
/// (`GoSnap::route`).
pub(crate) fn field_hexes(field: &Field) -> Vec<Hex> {
    std::iter::once(field.at)
        .chain(field.route.iter().copied())
        .collect()
}

/// Сколько тиков ещё идти, работать и возвращаться отряду снаружи; ноль — ещё на
/// базе. Срок выводится из дела, а не хранится (§12.530): связь ускоряет ход —
/// и срок короче сам.
pub(crate) fn trip_left(m: &Mission, len: i32, sites: &SiteRules) -> i32 {
    if !m.gone {
        return 0;
    }
    let work = match (m.field.goal, m.field.working()) {
        (Goal::Work, true) => m.field.work,
        (Goal::Work, false) => m.field.work_span,
        _ => 0,
    };
    road_left(m, len, sites) + work
}

/// Сколько тиков осталось самому заказу у вышедшего отряда (§12.609): работа на
/// месте и путь с караваном — его связь (`boost`) ускоряет. Дороги до места и домой
/// здесь нет; ноль — отработали.
pub(crate) fn task_left(field: &Field, len: i32, boost: i32) -> i32 {
    if field.goal != Goal::Work {
        return 0;
    }
    if field.working() {
        return field.work;
    }
    let walk = walk_ticks(led_left(field, len));
    field.work_span + linked_span(walk, walk, boost)
}

/// Сколько отряду ещё вести караван, в долях тика.
fn led_left(field: &Field, len: i32) -> i32 {
    match field.led.min(field.route.len()) as i32 {
        0 => 0,
        // Уже ведут: первый шаг пройден частью.
        led if on_road(field) => field.step + (led - 1) * len,
        led => led * len,
    }
}

/// Сколько тиков вышедшему отряду идти до места заказа (§12.612); ноль — пришёл, ведёт
/// караван или идёт не к заказу.
pub(crate) fn road_there(field: &Field, len: i32, sites: &SiteRules, boost: i32) -> i32 {
    if field.goal != Goal::Work || field.working() || on_road(field) {
        return 0;
    }
    let walk = walk_ticks(units_left(&sites.2, len, field) - led_left(field, len));
    linked_span(walk, walk, boost)
}

/// Сколько из `trip_left` — дорога: до места и обратно.
pub(crate) fn road_left(m: &Mission, len: i32, sites: &SiteRules) -> i32 {
    let field = &m.field;
    let there = walk_ticks(units_left(&sites.2, len, field));
    if field.goal == Goal::Home {
        return there;
    }
    let at = field.route.last().copied().unwrap_or(field.at);
    there + way_back(sites, len, at, field.spur)
}

/// Тик ходьбы (§12.498): `STRIDE` долей пути — сойти с подхода, гексы, новый
/// подход (§12.530). Перебор идёт в следующий отрезок (§12.514).
pub(crate) fn advance(ground: &Ground, field: &mut Field, len: i32) {
    let mut go = STRIDE;
    while go > 0 && field.moving() {
        if field.route.is_empty() {
            let gap = field.spur - field.off;
            let part = gap.clamp(-go, go);
            field.off += part;
            go -= part.abs();
        } else if field.off > 0 {
            let part = go.min(field.off);
            field.off -= part;
            go -= part;
        } else {
            let part = go.min(field.step.max(0));
            field.step -= part;
            go -= part;
            if field.step <= 0 {
                field.at = field.route.remove(0);
                field.step = match field.route.is_empty() {
                    true => 0,
                    false => edge(ground, len, field, 0),
                };
            }
        }
    }
}
