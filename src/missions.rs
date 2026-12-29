//! Вылазки: отряд уходит с базы и возвращается с добычей (§12.22, §12.23
//! concept.md).
//!
//! **Отряд выбирает игрок, поимённо** (§12.23) — единственная работа, где
//! исполнитель не раздаётся симуляцией. Причина ровно одна: от состава зависит
//! исход, а всё остальное на базе одинаково выполнимо любым котом (§12.16).
//!
//! Систем две:
//!   * `gather_squad` — рассаживает выбранный отряд за столом места брифинга,
//!     а собравшийся ведёт к ближайшему шлюзу (§12.279), переживая изменения
//!     карты. Состав не трогает: заменить выбывшего некем.
//!   * `run_missions` — отправляет собравшийся отряд, крутит таймер, считает
//!     исход и возвращает котов с добычей.
//!
//! Отдельного состояния «фаза миссии» нет, как его нет у `Haul` и `Rest`: где
//! отряд, видно по компонентам и по `Mission::exit`. Двери нет — отряд
//! рассаживается за столом; дверь выбрана — идёт к ней; `Away` — ушёл.
//!
//! **Добыча ложится кучей на шлюз**, а не в лапы котам: кот везёт один тип за
//! ходку (§12.21), а добыча бывает набором. Дальше её разносит обычная уборка
//! (§12.16) — и то, что миссия ничего не знает про склад, тут не упрощение,
//! а прямое следствие: возврат от сноса ложится под ноги ровно так же.
//!
//! **Исход детерминирован** (`outcome`): сила отряда против сложности вылазки,
//! без броска кубика. Плата за вылазку — бодрость: та же валюта котовремени, в
//! которой измеряется и сама отправка отряда (§12.23).

use bevy_ecs::prelude::*;
use bevy_ecs::system::SystemParam;

use crate::components::*;
use crate::ground::{Ground, PLAIN_STEP};
use crate::hauling::spill;
use crate::hex::Hex;
use crate::map::BaseMap;
use crate::path::find_path;
use crate::relay::{duty_gain, road_boost};
use crate::sites::spot_danger;
use crate::skills::{SKILL_RAID, SKILL_RELAY, level_of};
use crate::slots::{Owners, owners_of, seats_at, slot_cells};

/// Места брифинга, схлопнутые по объектам, в порядке обхода карты: он
/// фиксирован, значит и номер отряда, и очередь заявок детерминированы (§11).
///
/// С §12.279 это список **отрядов**: стол держит состав и слот вылазки, а
/// шлюз остаётся дверью. До неё ту же роль нёс гараж (§12.152), и дверь,
/// слот и состав жили на одной клетке.
///
/// **Порядок — по постановке, а не по карте** (§12.284): номер отряда держится
/// за отрядом, и новый стол встаёт в конец, где бы его ни поставили. До §12.284
/// порядок был row-major (§12.66), и стол выше на карте перенумеровывал все
/// старые отряды. Одиночная клетка без объекта (`set_gate` в тестах) идёт
/// после объектов, в порядке обхода; сортировка устойчивая.
pub(crate) fn node_cells(map: &BaseMap, rules: &TileRules, owners: &Owners) -> Vec<(i32, i32)> {
    let mut cells = slot_cells(map, rules, owners, TileRules::is_muster);
    cells.sort_by_key(|&(x, y)| owners.serial_at(x, y).unwrap_or(u32::MAX));
    cells
}

/// Самое длинное имя отряда, в символах (§12.300). Имя стоит во вкладке
/// штаба, в строке панели «Отряды» и в чужих подписях («отряд занят: …»), и
/// длинное разламывало бы все три.
pub(crate) const SQUAD_NAME_MAX: usize = 18;

/// Как группа называется на экране (§12.300, §12.524): имя игрока, а без него
/// — номер. «Отрядом» на экране зовутся те, кто пошёл на вылазку.
/// **Одно выражение на снимок и на ворота имени**: «Группа N» — это и подпись, и
/// то, с чем имя игрока не вправе совпасть, и второй экземпляр этой строки в
/// виде разошёлся бы с первым на первой же правке слова.
pub(crate) fn squad_label(n: usize, name: &str) -> String {
    if name.is_empty() {
        format!("Группа {n}")
    } else {
        name.to_string()
    }
}

/// Имя в том виде, в каком его хранят: пробелы по краям сняты, внутри сжаты в
/// один, управляющие символы выброшены. Иначе «Альфа» и «Альфа » — два разных
/// имени, которые на экране не различить.
pub(crate) fn tidy_squad_name(raw: &str) -> String {
    raw.split_whitespace()
        .map(|w| w.chars().filter(|c| !c.is_control()).collect::<String>())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Номер, если имя имеет форму номерной подписи («Группа 3», в любом регистре).
/// Такое имя занято **всегда**, даже когда отряда с этим номером ещё нет: стол
/// построят позже, и две «Группы 5» встанут рядом. Своё же номерное имя —
/// это просто возврат к умолчанию.
pub(crate) fn numbered_as(name: &str) -> Option<usize> {
    let zero = squad_label(0, "");
    let prefix = zero.strip_suffix('0')?.to_lowercase();
    let rest = name.to_lowercase();
    let digits = rest.strip_prefix(&prefix)?;
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// Можно ли дать отряду это имя, уже приведённое `tidy_squad_name` и не
/// номерное (§12.300). `others` — имена прочих отрядов, как их видит игрок
/// (`squad_label`). Пустая строка — «можно»; иначе тег, слово по нему
/// подбирает вид, как у `desk_gate`:
///
/// - `long` — длиннее `SQUAD_NAME_MAX`;
/// - `taken` — так уже зовут другой отряд: две «Альфы» сделали бы
///   бессмысленной подпись «в других отрядах: Альфа», ради которой имя и есть;
/// - `numbered` — имя номерное (`numbered_as`): «Группа 2» у первой группы
///   спорил бы со вторым, а «Группа 5» — с пятой, когда её соберут.
///
/// Сравнение без учёта регистра: «альфа» и «Альфа» глазами одно имя.
pub(crate) fn squad_name_gate(name: &str, others: &[String]) -> &'static str {
    if name.chars().count() > SQUAD_NAME_MAX {
        return "long";
    }
    if numbered_as(name).is_some() {
        return "numbered";
    }
    let low = name.to_lowercase();
    if others.iter().any(|o| o.to_lowercase() == low) {
        return "taken";
    }
    ""
}

/// Все шлюзы карты поклеточно, в порядке обхода (§12.279). Слотом шлюз больше
/// не считается — это дверь, и сколько их, столько и выходов, — поэтому
/// объекты здесь не схлопываются.
pub(crate) fn exit_cells(map: &BaseMap, rules: &TileRules) -> Vec<(i32, i32)> {
    (0..map.height)
        .flat_map(|y| (0..map.width).map(move |x| (x, y)))
        .filter(|&(x, y)| rules.is_gate(map.tile_at(x, y)))
        .collect()
}

/// Ближайший достижимый шлюз от клетки (§12.279): по длине маршрута, при
/// равенстве — первый по обходу карты (§11).
///
/// Это возвращение `pick_gate`, удалённого §12.152, — но довод против него
/// больше не работает. Тогда отряд был приписан к двери, и подменить её значило
/// отменить решение игрока молча; с §12.279 он приписан к столу, а дверь —
/// просто проход, выбор которого игроку не принадлежит.
pub(crate) fn nearest_exit(
    map: &BaseMap,
    rules: &TileRules,
    from: (i32, i32),
) -> Option<(i32, i32)> {
    exit_cells(map, rules)
        .into_iter()
        .filter_map(|cell| find_path(map, rules, from, cell).map(|p| (p.len(), cell)))
        .min_by_key(|&(len, (x, y))| (len, y, x))
        .map(|(_, cell)| cell)
}

/// Чьё место за столом (§12.279): `rank` — номер кота в отряде по `id`, места
/// — проходимые клетки роли объекта (`seats_at`). Котов больше, чем мест, —
/// лишние садятся по кругу на уже занятые: отказывать в сборе из-за стульев
/// значило бы завести второй предел состава рядом с вилкой заказа (§12.70).
pub(crate) fn seat_of(seats: &[(i32, i32)], rank: usize) -> Option<(i32, i32)> {
    (!seats.is_empty()).then(|| seats[rank % seats.len()])
}

/// Порядок мест за столом (§12.279): **сначала стороны, потом углы**.
///
/// По обходу карты первые трое садились в верхний ряд — шеренгой перед
/// столом, а не вокруг него. Стороны идут верх · низ · лево · право, чтобы
/// уже двое сидели друг напротив друга; углы — следом, в порядке обхода.
/// Центр — середина рамки мест (в удвоенных координатах, без дробей), так
/// что повёрнутый штамп рассаживается так же.
pub(crate) fn seat_order(mut seats: Vec<(i32, i32)>) -> Vec<(i32, i32)> {
    let (Some(x0), Some(x1)) = (
        seats.iter().map(|s| s.0).min(),
        seats.iter().map(|s| s.0).max(),
    ) else {
        return seats;
    };
    let y0 = seats.iter().map(|s| s.1).min().unwrap_or(0);
    let y1 = seats.iter().map(|s| s.1).max().unwrap_or(0);
    let (cx, cy) = (x0 + x1, y0 + y1);
    seats.sort_by_key(|&(x, y)| {
        let (dx, dy) = (2 * x - cx, 2 * y - cy);
        let side = match (dx.signum(), dy.signum()) {
            (0, -1) => 0, // верх
            (0, 1) => 1,  // низ
            (-1, 0) => 2, // лево
            (1, 0) => 3,  // право
            _ => 4,       // углы
        };
        (side, y, x)
    });
    seats
}

/// Чем кончится вылазка. Считается и на конце работы (§12.244), и каждый кадр для панели:
/// прогноз и результат обязаны быть одним и тем же выражением, иначе игрок
/// увидит одно, а получит другое.
#[derive(Clone, Copy)]
pub(crate) struct Outcome {
    pub(crate) strength: i32,
    /// Какая доля добычи достанется, в процентах (0..=100).
    pub(crate) share: i32,
    /// Провал: силы не хватило даже вполовину.
    pub(crate) failed: bool,
}

/// Правила, по которым считается исход вылазки, — одним параметром.
///
/// Свёрнуты не для красоты: у `run_missions` их четыре, и порознь система
/// упирается в предел числа параметров bevy. Тот же приём, что сборка цепочки
/// тремя группами в `schedule.rs`, и по той же причине.
/// Отряд в запросе `run_missions` — и для полевого шага (§12.498).
pub(crate) type CrewQuery<'w, 's> = Query<
    'w,
    's,
    (
        Entity,
        &'static Squad,
        &'static UnitId,
        &'static Position,
        Option<&'static Path>,
        Option<&'static Away>,
        Option<&'static Skills>,
        Option<&'static mut Energy>,
        Option<&'static Gear>,
        Option<&'static mut Health>,
        // Врождённое: им отряд режет опасность заказа (§12.70). Читается только
        // здесь и в прогнозе для панели — двумя вызывающими одного выражения,
        // как и сила (инвариант 14).
        Option<&'static Stats>,
        // Личное дело: вылазка — единственное место, где в него пишутся три
        // поля из пяти. ⚠️ **Только `Option`**: коты из ASCII-схем собираются
        // мимо `spawn_cat` и дела не имеют, а неоптиональный `&mut Record`
        // молча выкинул бы их из запроса — то есть сломал бы вылазки целиком.
        Option<&'static mut Record>,
        // Перки: «Знание троп» укорачивает дорогу всему отряду (§12.256).
        // Рядом — сытость: по ней полевой отряд считает запас хода (§12.498);
        // парой, потому что запрос упёрся в предел арности.
        // И рюкзак (§12.499): паёк и аптечка тратятся в поле по порогам, а
        // сытость поэтому пишется.
        (
            Option<&'static Perks>,
            Option<&'static mut Fed>,
            Option<&'static mut Pack>,
        ),
    ),
>;

#[derive(SystemParam)]
pub(crate) struct RaidRules<'w> {
    pub(crate) missions: Res<'w, MissionRules>,
    pub(crate) skills: Res<'w, SkillRules>,
    pub(crate) stats: Res<'w, StatRules>,
    pub(crate) items: Res<'w, ItemRules>,
    /// Числа перков (§12.256): «Знание троп» укорачивает дорогу отряда.
    pub(crate) perks: Res<'w, PerkRules>,
    /// Порог ранения: по нему личное дело считает **переход**, а не урон.
    /// Лежит здесь, а не шестнадцатым параметром системы, по той же причине,
    /// по которой свёрнуты остальные четыре.
    pub(crate) health: Res<'w, HealthRules>,
    /// Породы очагов: по ним считается надбавка за ступень (§12.198). Здесь же
    /// и по той же причине — система и без них у предела параметров.
    pub(crate) blights: Res<'w, BlightRules>,
    /// Ступени логов (§12.552): по ним заказ берёт сложность и добычу.
    pub(crate) lairs: Res<'w, LairRules>,
    /// Какой вылазкой база осваивает возможность отряда (§12.261).
    pub(crate) abilities: Res<'w, AbilityRules>,
    /// Карта штаба: гекс базы, на котором заросший вход надбавки не даёт
    /// (§12.497).
    pub(crate) sites: Res<'w, SiteRules>,
    /// Полевой отряд (§12.498): шаг по гексу, ставки бодрости и голод — по
    /// ним идёт плата снаружи и считается запас хода.
    pub(crate) field: Res<'w, FieldRules>,
    pub(crate) needs: Res<'w, NeedRules>,
    pub(crate) food: Res<'w, FoodRules>,
}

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
fn leg_units(rule: &MissionRule, cut: i32) -> (i32, i32) {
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
    let dist = |from: Hex| priced(len, ground.dist(from, to));
    let (left, walked) = match field.route.first() {
        Some(&next) => {
            let was = edge(ground, len, field, 0);
            let now = priced(len, ground.price(field.at, next));
            let left = field.step.clamp(0, was);
            let left = (i64::from(left) * i64::from(now) / i64::from(was)) as i32;
            (left, now - left)
        }
        None => (0, 0),
    };
    match field.route.first() {
        // С подхода ещё не сошли — шаг по гексам не начат.
        Some(&next) if walked > 0 && field.off == 0 => {
            if left + dist(next) <= walked + dist(field.at) {
                out.route = std::iter::once(next)
                    .chain(field_route(ground, next, to))
                    .collect();
                out.step = left;
            } else {
                out.at = next;
                out.route = std::iter::once(field.at)
                    .chain(field_route(ground, field.at, to))
                    .collect();
                out.step = walked;
            }
        }
        _ => {
            out.route = field_route(ground, field.at, to);
            out.step = match out.route.is_empty() {
                true => 0,
                false => edge(ground, len, &out, 0),
            };
        }
    }
    let ticks = walk_ticks(units_left(ground, len, &out));
    (out, ticks)
}

/// Заказ, нацеленный на гекс (§12.508). У зачистки своего места нет, и дорога
/// туда и обратно — **до выбранного гекса**, той же мерой, что у участка
/// (`Ruleset::lay_roads`: `Ground::dist` × `pace`) и у полевого отряда
/// (`field_road`). До §12.508 у неё стояло одно число на заказ (`travel` в
/// рулсете), и край очага у самой базы стоил дороги до дальнего корня.
///
/// Одно выражение на уход (`run_missions`), прогноз по цели (`node_aims`) и
/// снимок идущей вылазки (инвариант 14). Без масштаба карты (`pace: 0`,
/// синтетические схемы) и у «Расчистить вход» (`home`) остаётся число заказа.
pub(crate) fn aimed<'a>(
    rule: &'a MissionRule,
    sites: &SiteRules,
    field: &FieldRules,
    spot: Option<Hex>,
) -> std::borrow::Cow<'a, MissionRule> {
    match spot {
        Some(spot) if rule.targeted() && !rule.home && field.pace > 0 => {
            let mut aimed = rule.clone();
            let leg = field.step() * sites.2.dist(sites.1, spot);
            aimed.legs = Some((leg, leg));
            aimed.travel = crate::ruleset::laid_ticks((leg, leg));
            std::borrow::Cow::Owned(aimed)
        }
        _ => std::borrow::Cow::Borrowed(rule),
    }
}

/// Состояние кота, от которого зависит запас хода полевого отряда (§12.498).
/// `None` — шкалы в мире нет (синтетические схемы), и она ничего не держит.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Stamina {
    pub(crate) energy: Option<i32>,
    pub(crate) fed: Option<i32>,
    pub(crate) health: Option<i32>,
    /// Ставка бодрости на ходу — `tire_rate` при `Toil::Walking`.
    pub(crate) walk: i32,
    /// Ставка бодрости стоя — `tire_rate` при `Toil::Idle` (§12.509): по ней
    /// прогноз «Дойти сюда» считает, сколько отряд простоит на месте.
    pub(crate) idle: i32,
    /// Сытость в рюкзаке (§12.499): сколько добавят пайки, съеденные на
    /// пороге `hungry`, — каждый не больше, чем влезет от порога до полной.
    pub(crate) meals: i32,
    /// Здоровье в рюкзаке (§12.499): аптечки разом.
    pub(crate) patch: i32,
    /// Спальник в рюкзаке (§12.499): скорость сна и потолок. `None` — нет.
    pub(crate) camp: Option<(i32, i32)>,
}

impl Stamina {
    /// Выбывает ли кот по ранам, даже с аптечками из рюкзака (§12.499).
    fn hurt(&self, hurts: &HealthRules) -> bool {
        hurts.max > 0 && self.health.is_some_and(|h| h + self.patch <= hurts.hurt)
    }
}

/// Чего коту не хватит на план полевого отряда (§12.498): пройти `walk`
/// тиков, пробыть снаружи `total` тиков и отработать плату заказа `toll`.
/// Пусто — хватит; иначе тег `hurt` · `tired` · `hungry`.
///
/// **Одно выражение на приказ, прогноз и автоповорот** (инвариант 14): штаб
/// спрашивает его про «дойти, сделать и вернуться», система — про «вернуться
/// отсюда», и разойдись они, отряд повернул бы домой с заказа, который штаб
/// разрешил. Бодрость меряется до `critical` (ниже — кот падает дома, §12.33),
/// сытость — до нуля: голод в поле не калечит, а жжёт бодрость (§12.36), и
/// пустой желудок отряд обязан принести домой, а не довести до него.
pub(crate) fn field_lack(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    total: i32,
    toll: i32,
) -> &'static str {
    field_gap(needs, hurts, cat, walk, total, toll).0
}

/// `field_lack` с недостачей: тег и сколько не хватает — бодрости у `tired`,
/// сытости у `hungry`, ноль у `hurt` и у пустого тега. Это **то же
/// выражение**, а не второе (инвариант 14): `field_lack` берёт из него тег, а
/// недостачу штаб пишет строкой в карточке заказа — кто из отряда не тянет и
/// насколько (§12.506).
pub(crate) fn field_gap(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    total: i32,
    toll: i32,
) -> (&'static str, i32) {
    if cat.hurt(hurts) {
        return ("hurt", 0);
    }
    // Спальник (§12.499) превращает нехватку бодрости во время: недостача
    // досыпается на привалах, и тики сна идут в счёт сытости.
    let mut sleep = 0;
    if needs.max > 0
        && let Some(e) = cat.energy
    {
        let short = cat.walk * walk + toll - (e - needs.critical);
        if short > 0 {
            match cat.camp {
                Some((rate, _)) => sleep = (short + rate - 1) / rate.max(1),
                None => return ("tired", short),
            }
        }
    }
    if let Some(f) = cat.fed {
        let short = total + sleep - (f + cat.meals);
        if short > 0 {
            return ("hungry", short);
        }
    }
    ("", 0)
}

/// Сколько бодрости коту не хватит на вылазку с базы (§12.514): пройти
/// `walk` тиков (туда и обратно) и отработать плату `toll` — **тем же
/// `field_gap`**, каким меряют полевой отряд, только от гекса Базы. Сытость не
/// меряется: её до ухода добирает еда (§12.370), раны — тоже: раненого отряд
/// ждёт и так. Ноль — хватит; иначе недостача в очках бодрости.
pub(crate) fn sortie_short(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    toll: i32,
) -> i32 {
    let cat = Stamina {
        fed: None,
        health: None,
        ..cat
    };
    match field_gap(needs, hurts, cat, walk, walk, toll) {
        ("tired", short) => short,
        _ => 0,
    }
}

/// Что бодрость значит для кота перед вылазкой с базы (§12.514): хватит,
/// хватит только выспавшись до полной — или не хватит и выспавшись. Одно
/// выражение на сбор (`run_missions` → `Mission::rest`), заявку и прогноз.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Readiness {
    Ready,
    /// Уйдёт, выспавшись: отряд ждёт, пока он поспит.
    Sleep,
    /// Не хватит и полной бодрости — недостача при полной.
    Never(i32),
}

pub(crate) fn readiness(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    toll: i32,
) -> Readiness {
    if sortie_short(needs, hurts, cat, walk, toll) <= 0 {
        return Readiness::Ready;
    }
    let full = Stamina {
        energy: cat.energy.map(|_| needs.max),
        ..cat
    };
    match sortie_short(needs, hurts, full, walk, toll) {
        0 => Readiness::Sleep,
        short => Readiness::Never(short),
    }
}

/// Потолок «простоит» (§12.509): дальше прогноз пишет «долго», а не число.
pub(crate) const FIELD_STAY_MAX: i32 = 1_000_000;

/// Сколько тиков кот простоит на гексе (§12.509), придя туда за `there` тиков
/// ходьбы, пока отряд не повернёт домой сам: шкалы сдвигаются на дорогу и
/// стояние ставкой `idle`, а «пора домой» спрашивает **тот же `field_lack`**,
/// каким автоповорот (`field_step`) меряет «дойти до базы»
/// (инвариант 14). `-1` — повернёт, не
/// дойдя: ворота приказа это и есть «простоит меньше нуля».
///
/// Голод на пустом желудке и привал здесь не разворачиваются по тикам, поэтому
/// это оценка («≈»): ворота зовут её при `t = 0`, где она точна.
pub(crate) fn field_stay(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    there: i32,
    back: i32,
) -> i32 {
    let after = |t: i32| Stamina {
        energy: cat.energy.map(|e| {
            e.saturating_sub(cat.walk.saturating_mul(there))
                .saturating_sub(cat.idle.saturating_mul(t))
        }),
        fed: cat.fed.map(|f| f.saturating_sub(there).saturating_sub(t)),
        ..cat
    };
    let ok = |t: i32| field_lack(needs, hurts, after(t), back, back, 0).is_empty();
    if !ok(0) {
        return -1;
    }
    if ok(FIELD_STAY_MAX) {
        return FIELD_STAY_MAX;
    }
    let (mut lo, mut hi) = (0, FIELD_STAY_MAX);
    while hi - lo > 1 {
        let mid = lo + (hi - lo) / 2;
        if ok(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

/// Запас хода кота в тиках ходьбы (§12.498): сколько он пройдёт, пока не
/// упрётся бодростью в `critical` или сытостью в ноль. Подача для штаба —
/// решает `field_lack`.
pub(crate) fn field_reserve(needs: &NeedRules, hurts: &HealthRules, cat: Stamina) -> i32 {
    if cat.hurt(hurts) {
        return 0;
    }
    let walk = cat.walk.max(1);
    let by_energy = match cat.energy {
        Some(e) if needs.max > 0 => ((e - needs.critical) / walk).max(0),
        _ => i32::MAX,
    };
    let food = cat.fed.map_or(i32::MAX, |f| f.saturating_add(cat.meals));
    match cat.camp {
        // Со спальником бодрость досыпается, и предел — еда (§12.499): тик
        // ходьбы сверх нынешней бодрости стоит ещё `walk / rate` тиков сна.
        Some((rate, _)) if food < i32::MAX => {
            let base = by_energy.min(food);
            let rest = (food - base) as i64 * rate as i64 / (rate + walk) as i64;
            base.saturating_add(rest as i32)
        }
        Some(_) => i32::MAX,
        None => by_energy.min(food),
    }
}

/// Тиков работы на месте (§12.498) — та же работа, что `duration` делит на лапы
/// (§12.70), без дороги. Ноль — исход считается в тик прихода.
pub(crate) fn field_work(rule: &MissionRule, paws: usize, crew: Crew) -> i32 {
    duration(rule, paws, crew) - travel(rule, crew)
}

/// Параметр, которым отряд режет опасность вылазки (§12.70). Имя, а не номер:
/// порядок записей `stats:` — дело рулсета, как и у доменов навыков.
pub(crate) const STAT_GUIDE: &str = "reflex";

/// Опасность заказа, какой её встретит этот отряд (§12.70).
///
/// **Реакция не прибавляет силу, а делит опасность** — и форма здесь важнее
/// величины. Прибавка к силе линейна и одинаково полезна везде; деление
/// нелинейно: чем тяжелее заказ, тем дороже каждая снятая единица, а при
/// `danger: 0` реакция не значит ничего вовсе. Из этого **даром** получается
/// то, ради чего иначе понадобилось бы поле «какой параметр меряет заказ»:
/// «уборка мусора — справится любой» следует из самого числа опасности.
///
/// Считается по **лучшему в отряде** (`guide` — его ступень), а не по сумме и
/// не по среднему. Сумма дала бы квадратичный рост по размеру отряда: число
/// котов уже входит в силу, и в делителе оно работало бы вторым концом дроби —
/// пятеро середняков закрывали бы топовый заказ на сотку. Среднее наказывало бы
/// за то, что кота взяли с собой: реакция врождённа и не растёт (§12.42),
/// значит слабый кот стал бы постоянным налогом на свою бригаду, а «потом» не
/// наступило бы никогда. Максимум же не мешает возить новичков: они едут с
/// проводником, ничего не портят и растят «Вылазки», то есть **силу** бригады.
///
/// Делитель ограничен, поэтому пол получается **по устройству формулы**, а не
/// отдельной проверкой: ступень 0 оставляет опасность как есть, ступень 3 режет
/// её до 40%, и ниже не бывает. Нулём опасность при этом не становится никогда:
/// «удаётся всегда» — свойство заказа, а не отряда.
pub(crate) fn raid_danger(danger: i32, guide: i32) -> i32 {
    if danger <= 0 {
        return danger;
    }
    (danger * 2 / (2 + guide.max(0))).max(1)
}

/// Сколько лап заказ **и правда** уведёт: больше `squad_max` не уходит никто
/// (§12.113), и прогноз обязан считать по этому числу, а не по длине состава
/// узла.
///
/// Живёт обрезка здесь, а не в снапшоте, по доводу инварианта 14: срок и
/// опасность считает одно выражение на уход и на прогноз, и обрезка, сделанная
/// снаружи, разошлась бы с ним на первой же перекомплектованной бригаде —
/// панель обещала бы «работа 480 / 5 котов» там, где в поле выйдут четверо.
/// На уходе она не меняет ничего: состав больше предела `launch_at` не примет.
///
/// Ноль в `squad_max` — «предела нет» (синтетические схемы), лапы идут как есть.
/// Подвинуть репутацию по исходу заказа: заказчику вверх, пострадавшему вниз,
/// на `standing` той же долей `share`, что и добычу (§12.43).
///
/// Одно выражение на конец работы отряда (`run_missions`) и на прогноз «чей
/// найм закроет этот заказ» (§12.272, `Sim::raid_drops`): разойдись они — и
/// карточка предупредила бы не о том, что случится (инвариант 14).
pub(crate) fn sway(
    standing: &mut Standing,
    factions: &FactionRules,
    rule: &MissionRule,
    share: i32,
) {
    let moved = rule.standing * share / 100;
    if let Some(f) = rule.patron {
        standing.add(f, moved, factions.span_of(f));
    }
    if let Some(f) = rule.against {
        standing.add(f, -moved, factions.span_of(f));
    }
}

fn capped_paws(rule: &MissionRule, paws: usize) -> usize {
    if rule.squad_max == 0 {
        paws
    } else {
        paws.min(rule.squad_max)
    }
}

/// Опасность заказа для отряда из `paws` лап (§12.113).
///
/// Обычному заказу размер отряда безразличен: он входит в исход силой. На
/// разведке (`stealth`) он входит вторым концом — **множителем на опасность**,
/// и это то же место и та же форма, что у проводника: не пятое выражение
/// поверх `share` (инвариант 14), а поправка к `danger` до `outcome`.
///
/// Вместе с `crew_force` (сила по лучшему, а не суммой) это и делает разведку
/// разведкой: второй кот силы не добавляет, а заметность добавляет. Порознь
/// они бесполезны — линейное на линейное даёт ту же долю, то есть решение,
/// которое ничего не решает.
///
/// Шанса здесь нет: «чем меньше котов, тем выше вероятность» отвергнуто в
/// §12.113 по доводу §12.23 — с броском кубика игрок не отличит «взял слишком
/// много» от «не повезло».
///
/// `paws` — **весь отряд**, а не работники (§12.522): десять котов у забора
/// шумят, даже если внутрь пошёл один.
///
/// `extra` — надбавка за ступень очага там, куда отряд идёт (§12.198). Она
/// складывается со сложностью заказа **до** деления на проводника: заражённый
/// участок это то же место, только хуже, и опытный проводник помогает против
/// него ровно так же. Ноль = карты нет или участок чист.
pub(crate) fn crew_danger(rule: &MissionRule, extra: i32, guide: i32, paws: usize) -> i32 {
    let danger = raid_danger(rule.danger + extra, guide);
    if rule.stealth {
        // Пустой отряд считается за одну лапу: множитель не должен обнулять
        // опасность — «удаётся всегда» это свойство заказа, а не состава.
        danger * paws.max(1) as i32
    } else {
        danger
    }
}

/// Сила отряда против этого заказа (§12.113): сумма вкладов, а на разведке —
/// **лучший** из них.
///
/// Максимум взят той же формой и по тем же доводам, что проводник (§12.70):
/// сумма даёт квадратичный рост по размеру отряда, среднее наказывает за то,
/// что кота взяли с собой. Разница в том, что у проводника максимум режет
/// опасность, а здесь — заменяет силу целиком.
///
/// Связь в свёртку не входит и прибавляется снаружи: она копится за время
/// вылазки и принадлежит не коту, а узлу (§12.60).
pub(crate) fn crew_force(rule: &MissionRule, forces: impl Iterator<Item = i32>) -> i32 {
    if rule.stealth {
        forces.max().unwrap_or(0)
    } else {
        forces.sum()
    }
}

/// Насколько этот проводник срезает опасность, в процентах (§12.71).
///
/// Выведено **из самой `raid_danger`**, а не повторено формулой: панель обязана
/// называть следствие реакции, а не её шкалу, — и следствие это не должно уметь
/// разойтись с тем, что случится на конце работы (инвариант 14). Сто здесь —
/// произвольная база для процента, а не опасность какого-то заказа: доля,
/// которую режет проводник, от заказа не зависит.
pub(crate) fn guide_cut(guide: i32) -> i32 {
    100 - raid_danger(100, guide)
}

/// Сырое значение «Реакции» кота — только чтобы назвать проводника по имени
/// (§12.70). В арифметику исхода не входит: там работает ступень, иначе шкала
/// 1–10 перевесила бы силу отряда.
///
/// Нужно оно вот зачем: ступень грубая, и у двоих котов с реакцией 5 и 7 она
/// одна. Назвать ведущим того, у кого реакция ниже, — значит показать игроку
/// заведомо неверное объяснение, хотя механика при этом права.
pub(crate) fn guide_value(rules: &StatRules, stats: Option<&Stats>) -> i32 {
    rules
        .index_of(STAT_GUIDE)
        .map_or(0, |stat| stats.map_or(0, |s| s.value_of(stat)))
}

/// Ступень проводника у одного кота: его «Реакция» в ступенях (§12.70).
///
/// Ступень **кота**, а не отряда: отрядную берут максимумом на месте, и это
/// сделано ради `run_missions` — держать `&Stats` в списке отряда значило бы
/// держать заимствование мира до конца тика, а там же коты правятся.
pub(crate) fn guide_of(rules: &StatRules, stats: Option<&Stats>) -> i32 {
    rules
        .index_of(STAT_GUIDE)
        .map_or(0, |stat| rules.step(stat, stats))
}

/// Что в составе отряда меняет срок и добычу (§12.256): перк «Знание троп» и
/// прибор сбора образцов. Оба — свойство **отряда**, а не кота: тропы знает
/// один, а идут по ним все; образцы собирает один прибор, и второй сбор не
/// ускоряет. Потому и не складываются.
///
/// Считает его одно выражение — `crew_traits`, — и зовут его уход и прогноз
/// в панели (инвариант 14).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Crew {
    /// На сколько процентов короче дорога: лучший перк с `road` в отряде
    /// («Знание троп»). Ноль — троп не знает никто.
    pub(crate) road_cut: i32,
    /// На сколько процентов длиннее работа: прибор сбора (`collects` у
    /// предмета). Ноль — прибора нет.
    pub(crate) work_toll: i32,
    /// Возможности отряда (§12.260) — объединение `grants` по надетому, маской
    /// по палитре `abilities:`. Ими отряд проходит ворота заказа и приносит
    /// `collected`-добычу.
    pub(crate) abilities: u64,
    /// Какие возможности вешают именно приборы сбора (§12.261): их цена
    /// (`work_toll`) платится, только пока возможность в деле.
    pub(crate) toll_grants: u64,
    /// Сколько котов отряда несут прибор сбора и сколько их всего (§12.264):
    /// образцы делятся по лапам — укомплектован весь отряд, собран весь запас
    /// заказа, половина — половина. `paws == 0` — делить нечем, запас целиком.
    pub(crate) collectors: i32,
    pub(crate) paws: i32,
    /// В отряде есть прибор, собирающий весь запас (§12.266): доля — 100 %.
    pub(crate) sweep: bool,
}

impl Crew {
    /// Отряд, каким он выйдет **на этот заказ** (§12.261): возможность,
    /// ещё не освоенная базой (`after` у записи `abilities:`), в поле не
    /// работает — ни добычи, ни цены. Исключение — заказ, который её сам
    /// требует: вылазка-урок и есть то место, где база её осваивает.
    /// Ворота заказа (`covers`) и «чего не хватает» спрашивают **несомое**,
    /// а не это: прибор у Антенны есть и до методики.
    pub(crate) fn fielded(self, rule_abilities: u64, active: u64) -> Crew {
        let abilities = self.abilities & (active | rule_abilities);
        let paid = self.toll_grants == 0 || abilities & self.toll_grants != 0;
        Crew {
            abilities,
            work_toll: if paid { self.work_toll } else { 0 },
            ..self
        }
    }
}

impl Crew {
    /// Есть ли у отряда возможность `ability` (индекс палитры `abilities:`).
    pub(crate) fn has(&self, ability: usize) -> bool {
        ability < 64 && self.abilities & (1 << ability) != 0
    }

    /// Несёт ли отряд всё, что требует заказ (§12.260).
    pub(crate) fn covers(&self, need: u64) -> bool {
        self.abilities & need == need
    }
}

/// Свернуть отряд в `Crew` по перкам и надетому (§12.256). Одно выражение на
/// уход и на прогноз: разойдись они, и панель пообещала бы не тот срок.
///
/// Числа — контент (§12.256): `road` у перка и `collects` у предмета. Берётся
/// **максимум** по отряду: тропы знает лучший, прибор нужен один.
pub(crate) fn crew_traits<'a>(
    items: &ItemRules,
    perks_rules: &PerkRules,
    cats: impl IntoIterator<Item = (Option<&'a Perks>, Option<&'a Gear>)>,
) -> Crew {
    let mut crew = Crew::default();
    for (perks, gear) in cats {
        crew.road_cut = crew.road_cut.max(perks_rules.road_of(perks));
        crew.work_toll = crew.work_toll.max(items.toll_of_gear(gear));
        crew.abilities |= items.grants_of_gear(gear);
        crew.toll_grants |= items.toll_grants_of_gear(gear);
        crew.paws += 1;
        crew.collectors += items.collects_any(gear) as i32;
        crew.sweep |= items.sweeps_any(gear);
    }
    crew
}

/// Свёртка отряда на заказе (§12.522): приборы и возможности — у работников,
/// тропы — у любого, кто идёт: дорога у отряда общая.
pub(crate) fn order_crew(workers: Crew, all: Crew) -> Crew {
    Crew {
        road_cut: all.road_cut,
        ..workers
    }
}

/// Кот глазами выбора работников (§12.522).
pub(crate) struct Hand {
    pub(crate) cat: Entity,
    pub(crate) id: String,
    /// Вклад в силу отряда — тот же, что в исходе.
    pub(crate) force: i32,
    /// Ступень проводника (`guide_of`).
    pub(crate) guide: i32,
    pub(crate) abilities: u64,
    pub(crate) collects: bool,
    /// Потянет ли дорогу и плату: 0 — сейчас, 1 — выспавшись, 2 — нет.
    pub(crate) tired: u8,
}

/// Кто встанет на заказ, если игрок не выбрал сам (§12.522): не больше
/// `limit` котов.
///
/// Порядок — от необходимого к полезному: носители возможностей, без которых
/// заказ не берут; приборы сбора, если заказ даёт образцы (`samples`); дальше
/// те, кто в силах, по убыванию силы. Проводник входит, только если с ним
/// отношение силы к опасности лучше, чем с последним по силе. Ничьи — по `id`
/// (§11).
pub(crate) fn pick_workers(
    rule: &MissionRule,
    samples: bool,
    limit: usize,
    mut hands: Vec<Hand>,
) -> Vec<Entity> {
    hands.sort_by(|a, b| {
        (a.tired, -a.force, -a.guide, &a.id).cmp(&(b.tired, -b.force, -b.guide, &b.id))
    });
    if hands.len() <= limit {
        return hands.iter().map(|h| h.cat).collect();
    }
    // Номера в `hands`; первые `fixed` — те, без кого заказ не взять.
    let mut picked: Vec<usize> = Vec::new();
    let mut lack = rule.abilities;
    for (i, h) in hands.iter().enumerate() {
        if picked.len() < limit && lack & h.abilities != 0 {
            lack &= !h.abilities;
            picked.push(i);
        }
    }
    for (i, h) in hands.iter().enumerate() {
        if samples && h.collects && picked.len() < limit && !picked.contains(&i) {
            picked.push(i);
        }
    }
    let fixed = picked.len();
    for i in 0..hands.len() {
        if picked.len() < limit && !picked.contains(&i) {
            picked.push(i);
        }
    }
    // Проводник — вместо последнего по силе, если исход с ним лучше: лучшая
    // ступень среди тех, кто в силах не хуже вытесняемого.
    let score = |set: &[usize]| {
        let force = crew_force(rule, set.iter().map(|&i| hands[i].force));
        let guide = set.iter().map(|&i| hands[i].guide).max().unwrap_or(0);
        (i64::from(force), i64::from(raid_danger(1000, guide)))
    };
    if picked.len() > fixed
        && let Some(&last) = picked.last()
        && let Some(guide) = (0..hands.len())
            .filter(|i| !picked.contains(i) && hands[*i].tired <= hands[last].tired)
            .min_by_key(|&i| (-hands[i].guide, i))
    {
        let mut other = picked.clone();
        other.pop();
        other.push(guide);
        let ((f0, d0), (f1, d1)) = (score(&picked), score(&other));
        if f1 * d0 > f0 * d1 {
            picked = other;
        }
    }
    picked.into_iter().map(|i| hands[i].cat).collect()
}

/// Плата бодростью за работу на месте для одного кота (§12.522): работнику —
/// плата заказа `toll`, ждущему рядом — простой за те же тики.
pub(crate) fn stay_toll(works: bool, toll: i32, idle: i32, work: i32) -> i32 {
    if works { toll } else { idle * work }
}

/// Дорога отряда в тиках (§12.256): «Знание троп» срезает свой процент. Это
/// **единственное** место этой арифметики для вылазки с базы — срок, стадия и
/// граница исхода берут дорогу отсюда, а у ушедшего отряда она заморожена
/// (`Mission::travel`). Полевой отряд режет тот же процент скоростью шага
/// (`hex_len`, §12.514): тропы ускоряют ходьбу, а не укорачивают заказ.
///
/// Туда и обратно по отдельности, каждый конец — целыми тиками вверх, как его
/// пройдёт отряд (`field_way`): прогноз и ход — одно число (§12.530).
pub(crate) fn travel(rule: &MissionRule, crew: Crew) -> i32 {
    let (there, back) = leg_units(rule, crew.road_cut);
    walk_ticks(there) + walk_ticks(back)
}

/// Работа на месте в очках (§12.256): прибор сбора добавляет свой процент —
/// образцы собирают, а не подбирают. Один раз на отряд, сколько бы приборов
/// ни несли.
pub(crate) fn work(rule: &MissionRule, crew: Crew) -> i32 {
    rule.work + rule.work * crew.work_toll.max(0) / 100
}

/// Сколько штук предмета принесёт вылазка при полной доле (§12.256): предмет
/// `collected` (образец) падает только отряду с нужной возможностью —
/// «сбор образцов» вешает прибор (§12.260). Потолок задаёт заказ, а **долю
/// запаса — число приборов на предел состава** (§12.267): запас рассчитан на
/// полный отряд `squad_max`, и каждый кот с прибором собирает свою часть.
pub(crate) fn loot_count(
    items: &ItemRules,
    crew: Crew,
    item: usize,
    count: i32,
    squad_max: usize,
) -> i32 {
    match items.collected(item) {
        Some(ability) if !crew.has(ability) => 0,
        Some(_) => count * gather(crew, squad_max) / 100,
        None => count,
    }
}

/// Приборы отряда, какими их заморозил приказ.
fn frozen(mission: &Mission) -> Crew {
    Crew {
        road_cut: 0,
        work_toll: mission.toll,
        abilities: mission.abilities,
        toll_grants: 0,
        collectors: mission.gather,
        paws: 100,
        sweep: false,
    }
}

/// Известность заказа при полной доле (§12.547): у места с запасом платят за
/// разобранное — той частью, какую порция составляет от полной ходки.
///
/// Обе стороны дроби — глазами **этого** отряда (`loot_count`): без прибора
/// полная ходка стоит полной известности, а место, где остались одни образцы,
/// — ничего. Одно выражение на начисление и на прогноз (инвариант 14).
pub(crate) fn order_fame(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    portion: &[(usize, i32)],
) -> i32 {
    if rule.reserve <= 0 {
        return rule.fame;
    }
    let count = |loot: &[(usize, i32)]| -> i32 {
        loot.iter()
            .map(|&(item, n)| loot_count(items, crew, item, n, rule.squad_max))
            .sum()
    };
    rule.fame * count(portion) / count(&rule.loot).max(1)
}

/// Что отряд принесёт с заказа при полной доле (§12.588).
pub(crate) struct OrderTake {
    pub(crate) loot: Vec<(usize, i32)>,
    pub(crate) fame: i32,
    /// Доля запаса образцов в процентах (`gather`).
    pub(crate) gather: i32,
    /// Надбавка срока за сбор; ноль — собирать нечем.
    pub(crate) samples: i32,
}

/// Одно выражение на прогноз группы дома и отряда снаружи (инвариант 14).
/// `crew` — уже `fielded` под этот заказ, `portion` — что лежит на месте.
pub(crate) fn order_take(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    portion: &[(usize, i32)],
) -> OrderTake {
    OrderTake {
        loot: portion
            .iter()
            .map(|&(i, n)| (i, loot_count(items, crew, i, n, rule.squad_max)))
            .collect(),
        fame: order_fame(items, crew, rule, portion),
        gather: gather(crew, rule.squad_max),
        samples: crew.work_toll,
    }
}

/// Добыча вылазки в штуках: доля исхода `share` от порции `portion`
/// (`Reserves::portion`, §12.546) и часть сделанной работы `done` (сделано, всего). Приборы — замороженные приказом.
/// Одно выражение на конец работы и на брошенную работу (§12.545).
fn mission_loot(
    items: &ItemRules,
    mission: &Mission,
    portion: &[(usize, i32)],
    share: i32,
    done: (i32, i32),
) -> Vec<(usize, i32)> {
    let traits = frozen(mission);
    portion
        .iter()
        .map(|&(item, count)| {
            let whole = loot_count(items, traits, item, count, 0) * share / 100;
            (item, whole * done.0 / done.1.max(1))
        })
        .filter(|&(_, n)| n > 0)
        .collect()
}

/// Собранное к этому тику работы (§12.548): прибавка к тому, что отряд уже взял
/// на этом заказе (`Mission::got`). Сюда же ляжет предел рюкзаков, когда он
/// появится: не влезло — осталось на месте.
fn collect(
    items: &ItemRules,
    mission: &mut Mission,
    portion: &[(usize, i32)],
    share: i32,
    done: (i32, i32),
) -> Vec<(usize, i32)> {
    let mut fresh = Vec::new();
    for (item, n) in mission_loot(items, mission, portion, share, done) {
        let more = match mission.got.iter_mut().find(|g| g.0 == item) {
            Some(had) => {
                let more = (n - had.1).max(0);
                had.1 += more;
                more
            }
            None => {
                mission.got.push((item, n));
                n
            }
        };
        if more > 0 {
            fresh.push((item, more));
        }
    }
    mission.got.sort_unstable();
    fresh
}

/// Что принёс тик работы заказа по кускам (§12.547, §12.548).
#[derive(Default)]
pub(crate) struct Earned {
    fame: i32,
    loot: Vec<(usize, i32)>,
}

/// Чем кончается брошенная работа (§12.545, §12.546): куда сдвинется репутация.
/// Добыча уже в рюкзаках, известность уже начислена (§12.547, §12.548).
#[derive(Clone, Default, Debug, PartialEq)]
pub(crate) struct Quit {
    pub(crate) def: usize,
    /// Сдвиг у заказчика: плюс за сделанное или, если отряд отозвал игрок, —
    /// штраф за несделанное.
    pub(crate) patron: i32,
    /// Сдвиг у пострадавшего: разобранное разобрано, кто бы ни отозвал отряд.
    pub(crate) against: i32,
}

/// Брось отряд работу прямо сейчас — что будет (§12.545, §12.546). `None` — не
/// работает или заказ доли не даёт. Репутация заказчика — так же, если отряд повернул сам, а
/// отозванный игроком (`recalled`) платит за несделанную часть. Одно выражение
/// на приказ игрока, на автоповорот и на подсказку в штабе (инвариант 14).
pub(crate) fn quit_work(
    mission: &Mission,
    field: &Field,
    rule: &MissionRule,
    out: Outcome,
    recalled: bool,
) -> Option<Quit> {
    if !rule.partial || !field.working() {
        return None;
    }
    let span = field.work_span.max(1);
    let done = field.work_span - field.work;
    let share = if out.failed { 0 } else { out.share };
    let part = |whole: i32| whole * share / 100 * done / span;
    // Штраф округляем вверх: отозвать за тик до конца — всё ещё отозвать.
    let undone = (rule.standing * field.work + span - 1) / span;
    Some(Quit {
        def: mission.def,
        patron: match (rule.patron, recalled) {
            (None, _) => 0,
            (_, true) => -undone,
            (_, false) => part(rule.standing),
        },
        against: rule.against.map_or(0, |_| -part(rule.standing)),
    })
}

impl Quit {
    /// Исполнить: ноша — отряду, взятое — из запаса, шкалы — на место. Одно
    /// место на приказ игрока (`Sim::quit_field`) и на автоповорот.
    pub(crate) fn settle(
        &self,
        rule: &MissionRule,
        reserves: &mut Reserves,
        standing: &mut Standing,
        factions: &FactionRules,
    ) {
        // Место тронуто: по записи фракция считается знакомой.
        reserves.take(self.def, &[]);
        for (side, by) in [(rule.patron, self.patron), (rule.against, self.against)] {
            if let Some(f) = side {
                standing.add(f, by, factions.span_of(f));
            }
        }
    }
}

/// Кому сколько обещано на месте с запасом (§12.564).
pub(crate) struct Claims {
    /// Порция каждого, кто ещё не отработал, — по ключу вылазки (`Mission::key`).
    pub(crate) shares: Vec<((i32, i32), Vec<(usize, i32)>)>,
    /// Что останется следующему.
    pub(crate) rest: Vec<(usize, i32)>,
}

impl Claims {
    pub(crate) fn of(&self, key: (i32, i32)) -> Option<&Vec<(usize, i32)>> {
        self.shares.iter().find(|s| s.0 == key).map(|s| &s.1)
    }
}

/// Поделить остаток места между отрядами, которые его разбирают (§12.564).
/// **Одно выражение на ход работы, прогноз и ворота** (инвариант 14).
///
/// Раньше взял заказ — раньше и обещано: очередь по тому, сколько отряд уже в
/// деле, при равенстве — по ключу. Собранное своё не отнимают ни у кого, поэтому
/// обещанное первым следующий не уменьшает, а вместе они не берут больше, чем
/// лежит.
pub(crate) fn claims<'a>(
    def: usize,
    rule: &MissionRule,
    turn: usize,
    reserves: &Reserves,
    items: &ItemRules,
    pace: i32,
    sites: &SiteRules,
    missions: impl Iterator<Item = &'a Mission>,
) -> Claims {
    let mut queue: Vec<(i32, (i32, i32), &Mission)> = missions
        .filter(|m| m.def == def && !m.done())
        .map(|m| {
            let since = match m.gone {
                true => m.span - trip_left(m, hex_len(pace, m.cut), sites),
                false => i32::MIN,
            };
            (since, m.key(), m)
        })
        .collect();
    queue.sort_unstable_by_key(|&(since, key, _)| (std::cmp::Reverse(since), key));
    let mut rest = reserves.left(def, rule);
    let mut shares = Vec::new();
    for (_, key, m) in queue {
        let mut portion = rule.loot_for(turn).to_vec();
        for (item, left) in &mut rest {
            let got = m.got.iter().find(|g| g.0 == *item).map_or(0, |g| g.1);
            for p in portion.iter_mut().filter(|p| p.0 == *item) {
                p.1 = p.1.min(*left + got);
                // Без прибора образцы не унести — они достанутся следующему.
                // До ухода приборы не посчитаны: держим всё.
                let takes = match m.gone {
                    true => loot_count(items, frozen(m), *item, p.1, rule.squad_max),
                    false => p.1,
                };
                *left -= (takes - got).clamp(0, *left);
            }
        }
        shares.push((key, portion));
    }
    Claims { shares, rest }
}

/// Набрать разобранные места заново (§12.546): раз в `regrows` тиков запас
/// прирастает одной полной ходкой, до прежнего предела.
///
/// Пока на месте отряд, который ещё не отработал, счёт стоит: иначе добыча
/// разошлась бы с прогнозом, по которому его послали (инвариант 14).
pub(crate) fn regrow_reserves(
    rules: Res<MissionRules>,
    items: Res<ItemRules>,
    mut reserves: ResMut<Reserves>,
    missions: Query<&Mission>,
) {
    for (def, rule) in rules.0.iter().enumerate() {
        reserves.sweep(def, rule, &items);
    }
    for (&def, place) in &mut reserves.0 {
        let Some(rule) = rules.0.get(def).filter(|r| r.regrows > 0) else {
            continue;
        };
        if place.taken.iter().all(|t| t.1 == 0) {
            place.age = 0;
            continue;
        }
        if missions.iter().any(|m| m.def == def && m.verdict.is_none()) {
            continue;
        }
        place.age += 1;
        if place.age < rule.regrows {
            continue;
        }
        place.age = 0;
        for t in &mut place.taken {
            let load = rule.loot.iter().find(|l| l.0 == t.0).map_or(0, |l| l.1);
            t.1 = (t.1 - load).max(0);
        }
    }
}

/// Доля запаса образцов в процентах, которую соберёт отряд (§12.264, §12.267).
///
/// Знаменатель — **предел состава заказа**, а не число ушедших лап: два кота
/// с приборами из четырёх возможных соберут половину, один — четверть, иначе
/// недобор по образцам ничего не стоил бы. У замороженной доли (`paws: 100`)
/// знаменатель уже сотня, и предел её не трогает.
pub(crate) fn gather(crew: Crew, squad_max: usize) -> i32 {
    let full = crew.paws.max(squad_max as i32);
    // Анализатор Антенны собирает весь запас сам (§12.266).
    if crew.sweep || full <= 0 {
        return 100;
    }
    (crew.collectors.clamp(0, full) * 100 / full).max(0)
}

/// Сколько тиков отряд из `paws` котов пробудет в поле (§12.70).
///
/// Дорога фиксирована, работа на месте делится на лапы: та же идиома, что
/// `BUILD_WORK / WORK_RATE` на базе (инвариант 9), только очки набивает не один
/// кот, а отряд. Отсюда и смысл большого состава — сила сверх `danger` пропадает
/// (`share` упирается в 100), а лишние лапы уходят в срок.
///
/// **Скорость берётся из числа котов, а не из их силы**, и это главное здесь
/// (§12.70): считай её силой — и сильный отряд выигрывал бы разом по обоим
/// циферблатам, а «послать толпу середняков» не имело бы смысла нигде.
/// Тропы и прибор (§12.256) правят дорогу и работу, а не скорость: это свойство
/// отряда, а не лап.
///
/// Зовут это двое — `run_missions` в момент ухода и снапшот для прогноза в
/// панели, — ровно как `outcome` (инвариант 14): игрок обязан видеть тот срок,
/// который получит.
///
/// Отряда без котов не бывает, но ноль сюда всё же доходит из панели, когда
/// бригада пуста; тогда работа не делается вовсе и остаётся одна дорога.
pub(crate) fn duration(rule: &MissionRule, paws: usize, crew: Crew) -> i32 {
    let road = travel(rule, crew);
    let work = work(rule, crew);
    let paws = capped_paws(rule, paws);
    if paws == 0 || work <= 0 {
        return road;
    }
    // Округление вверх, а не вниз: недоделанное очко — это ещё один тик в поле,
    // а срок, обнулённый делением, означал бы вылазку без работы.
    let paws = paws as i32;
    road + (work + paws - 1) / paws
}

/// Стадия ушедшей вылазки (§12.168): дорога туда → работа на месте → дорога
/// назад. Второго экземпляра в JS быть не должно (инвариант 14). Работы на
/// месте может не быть вовсе (`work: 0`) — тогда «работают» не наступает никогда.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Phase {
    /// Идут к месту.
    Travel,
    /// Работают на месте.
    Work,
    /// Возвращаются на базу.
    Back,
}

impl Phase {
    /// Тег для снимка. Слово по нему подбирает вид: ядро не занимается
    /// подписями (то же деление, что у календаря, §12.46).
    pub(crate) fn tag(self) -> &'static str {
        match self {
            Phase::Travel => "travel",
            Phase::Work => "work",
            Phase::Back => "back",
        }
    }
}

/// Стадия отряда снаружи — по его делу (§12.529), одна на все вылазки (§12.530).
/// `None` — стоит на гексе: ни дороги, ни работы.
pub(crate) fn field_phase(field: &Field) -> Option<Phase> {
    match (field.moving(), field.goal) {
        (_, Goal::Home) => Some(Phase::Back),
        (true, _) => Some(Phase::Travel),
        (false, Goal::Work) => Some(Phase::Work),
        (false, Goal::Stand) => None,
    }
}

/// Докуда сделана работа на месте, в тысячных (§12.397); ноль — ещё идут,
/// тысяча — отработали и идут домой с исходом.
pub(crate) fn field_done(m: &Mission) -> i32 {
    let field = &m.field;
    if m.verdict.is_some() {
        1000
    } else if field.working() {
        (field.work_span - field.work) * 1000 / field.work_span.max(1)
    } else {
        0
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
    let (to, road) = match m.def {
        NO_ORDER => (m.field.route.last().copied().unwrap_or(m.field.at), &[][..]),
        _ => (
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

/// Сколько из `trip_left` — дорога: до места и обратно.
fn road_left(m: &Mission, len: i32, sites: &SiteRules) -> i32 {
    let field = &m.field;
    let there = walk_ticks(units_left(&sites.2, len, field));
    if field.goal == Goal::Home {
        return there;
    }
    let at = field.route.last().copied().unwrap_or(field.at);
    there + way_back(sites, len, at, field.spur)
}

/// Плата коту за тик дороги (§12.507): ставка ходьбы (`walk`, с вычетом
/// «Выносливости»), вдвое дороже на пустой желудок — дословно `tire` дома и
/// `tire` снаружи (§12.498): дорога стоит одинаково, кто бы по ней ни шёл.
pub(crate) fn road_toll(
    needs: &NeedRules,
    food: &FoodRules,
    stats: &StatRules,
    cat: Option<&Stats>,
    fed: Option<&Fed>,
) -> i32 {
    let starving = fed.is_some_and(|f| f.0 <= 0);
    crate::needs::tire_rate(needs, stats, cat, crate::needs::Toil::Walking)
        * if starving { food.starve.max(1) } else { 1 }
}

/// Плата коту за тик простоя снаружи (§12.498, §12.522): стоит у гекса или
/// ждёт, пока другие работают на заказе.
pub(crate) fn idle_toll(
    needs: &NeedRules,
    food: &FoodRules,
    stats: &StatRules,
    cat: Option<&Stats>,
    fed: Option<&Fed>,
) -> i32 {
    let starving = fed.is_some_and(|f| f.0 <= 0);
    crate::needs::tire_rate(needs, stats, cat, crate::needs::Toil::Idle)
        * if starving { food.starve.max(1) } else { 1 }
}

/// Что впереди у вылазки, которую ведёт дежурный (§12.515, §12.516): сколько
/// тиков она ещё пробудет снаружи и сколько из них — дорога, с обратной.
/// Работа и стоянка связь не прерывают. Отряд, который ждёт приказов, стоит
/// сколько угодно, поэтому срок есть только у идущего домой и у приказа
/// «выполни и вернись». `None` — вести некого: отряд на базе либо вылазка без
/// стола (`solo`, §12.468).
pub(crate) fn time_ahead(m: &Mission, pace: i32, sites: &SiteRules) -> Option<(i32, i32)> {
    if m.solo || !m.gone {
        return None;
    }
    let len = hex_len(pace, 0);
    let stay = if m.field.back || m.field.goal == Goal::Home {
        trip_left(m, len, sites)
    } else {
        i32::MAX
    };
    Some((stay, road_left(m, len, sites)))
}

/// Срок вылазки, если радист продержит связь всю дорогу (§12.277, §12.278):
/// дорога туда и обратно проходится в `(100 + boost) / 100` раза быстрее, работа
/// — как была. Это прогноз для штаба, а не правило: срез идёт по тикам
/// дежурства (`run_missions`), и ушедший на полпути радист срежет меньше.
pub(crate) fn linked_span(travel: i32, span: i32, boost: i32) -> i32 {
    if boost <= 0 {
        return span;
    }
    let walked = (travel * 100 + 100 + boost - 1) / (100 + boost);
    span - (travel - walked)
}

/// Исход по силе отряда и сложности вылазки — **без броска кубика** (§12.23).
///
/// Детерминизм здесь не формальность: он единственное, что делает выбор отряда
/// читаемым. С кубиком игрок не отличил бы «выбрал слабый отряд» от «не
/// повезло», а вылазок за сеанс столько, что вероятность так и не проступит.
///
/// Хватило силы — вся добыча; не хватило — её доля; вдвое меньше нужного —
/// провал: ни добычи, ни сил. Нулевая сложность удаётся всегда, по общему
/// правилу нулей в рулсете (цена тайла, ёмкость склада, потолок бодрости).
pub(crate) fn outcome(danger: i32, strength: i32) -> Outcome {
    if danger <= 0 {
        return Outcome {
            strength,
            share: 100,
            failed: false,
        };
    }
    let failed = strength * 2 < danger;
    Outcome {
        strength,
        share: if failed {
            0
        } else {
            (strength * 100 / danger).min(100)
        },
        failed,
    }
}

/// Коты собирающегося отряда, которым сперва выспаться (§12.514):
/// `Readiness::Sleep`. Кому не хватит и полной бодрости, ждать незачем — его
/// не пустила заявка, а если он всё же здесь, сон его не починит.
fn rest_due(
    needs: &NeedRules,
    food: &FoodRules,
    items: &ItemRules,
    stats: &StatRules,
    hurts: &HealthRules,
    crew: &CrewQuery,
    squad: &[(Entity, (i32, i32), bool, bool, i32, i32)],
    walk: i32,
    // Плата заказа, тики работы на месте и кто работает (§12.522).
    (toll, work, hands): (i32, i32, &[Entity]),
) -> Vec<Entity> {
    if needs.max <= 0 {
        return Vec::new();
    }
    squad
        .iter()
        .filter(|&&(e, ..)| {
            crew.get(e)
                .is_ok_and(|(.., energy, _, health, cat, _, (_, fed, pack))| {
                    let st = stamina_of(needs, food, items, stats, energy, health, cat, fed, pack);
                    let toll = stay_toll(hands.contains(&e), toll, st.idle, work);
                    readiness(needs, hurts, st, walk, toll) == Readiness::Sleep
                })
        })
        .map(|&(e, ..)| e)
        .collect()
}

/// Держит выбранный игроком отряд идущим к месту брифинга, а собравшийся — к шлюзу.
///
/// Состав здесь не трогается: его назначил `Sim::launch` в момент заявки, и
/// заменить выбывшего некем — это выбор игрока, а не раздача работы (§12.23).
/// Система нужна ровно для того, чтобы маршрут переживал изменения карты:
/// шлюз снесли, кота выбросило из ямы, боец проснулся после истощения.
/// Тот же случай, что `retry_orders` у приказа игрока.
///
/// **Сбор идёт в два шага** (§12.279). Сначала каждый садится на своё место
/// за столом (`seat_of`); когда сели **все** — спящий и раненый держат сбор,
/// как держали его у гаража (§12.191), — выбирается ближайший к столу шлюз, и
/// отряд идёт к нему. Уходит он, когда все стоят на шлюзе (`run_missions`).
pub(crate) fn gather_squad(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    structures: Res<StructureRules>,
    placed: Query<&Structure>,
    mut commands: Commands,
    mut missions: Query<(Entity, &mut Mission)>,
    // Весь состав, спящие и раненые включительно: по нему считается место за
    // столом (номер по `id`) и то, сели ли **все**.
    members: Query<(&Squad, &UnitId)>,
    crew: Query<
        (
            Entity,
            &Squad,
            &UnitId,
            &Position,
            Option<&Path>,
            Option<&Away>,
        ),
        // Спящего не трогаем: маршрут разбудил бы его, а истощение — не повод
        // гнать кота дальше. Проснётся — эта же система его и подберёт. Идущего
        // за снаряжением — тем более: одетым он уйдёт сильнее (§12.29, §12.34).
        // Раненого — тоже: в отряд его не берут вовсе, а если ранило уже
        // назначенного, отряд ждёт, пока тот встанет (§12.23, §12.37).
        // Идущего поесть перед вылазкой (§12.370) — тоже: сытость ему нужна
        // на весь срок, а отряд его подождёт.
        (
            Without<Rest>,
            Without<Equipping>,
            Without<Healing>,
            Without<Eating>,
        ),
    >,
    // Радисты (§12.286): за стол брифинга садится и приписанный к отряду
    // радист. Одолженный дежурный (`lent`) — нет (§12.519): он не член отряда,
    // идёт сразу к рации (`assign_relay`), и брифинг его не ждёт. Все, кто на базе, — по ним считается «сели ли все».
    operators: Query<(&Posted, &UnitId), Without<Away>>,
    // Уже сидящие (или идущие) на своём стуле — их стул держит `OnDuty`.
    seated_ops: Query<(Entity, &Posted, &UnitId, &Position, &OnDuty, Option<&Path>)>,
    // Свободные — те же фильтры, что у `assign_relay`. С дела радиста снимает
    // сама заявка (`launch_at`), как бойца: ждать, пока он освободится сам,
    // значило ждать вечно — стройка и подвоз идут сплошняком.
    free_ops: Query<(Entity, &Posted, &UnitId, &Position), Free>,
) {
    if missions.is_empty() {
        return;
    }
    let map = &*map;
    let owners = owners_of(map, &structures, &placed);

    for (mission_e, mut mission) in &mut missions {
        // Номера за столом — по `id` всего состава, а не тех, кто сейчас на
        // ногах: иначе заснувший пересаживал бы соседей.
        let mut ids: Vec<&str> = members
            .iter()
            .filter(|(s, _)| s.0 == mission_e)
            .map(|(_, id)| id.0.as_str())
            .collect();
        ids.sort_unstable();
        // Кто в отряде и где он. Пустой маршрут считается пройденным:
        // `move_units` снимет его только следующим тиком.
        let mut left_base = false;
        let squad: Vec<(Entity, usize, (i32, i32), bool)> = crew
            .iter()
            .filter(|(_, s, ..)| s.0 == mission_e)
            .inspect(|(.., away)| left_base |= away.is_some())
            .map(|(e, _, id, p, path, _)| {
                let walking = path.is_some_and(|p| !p.steps.is_empty());
                let rank = ids.iter().position(|&i| i == id.0).unwrap_or(0);
                (e, rank, (p.x, p.y), walking)
            })
            .collect();
        // Отряд ушёл — дверь больше не пересматривается: вернутся коты туда,
        // откуда ушли, даже если шлюз успели снести.
        if left_base {
            continue;
        }

        // **Заказ без отряда** (§12.349) стола не знает: дверь выбрана на заявке, и кот
        // идёт прямо к ней. Снесли её — берётся ближайшая к ней; нет ни одной —
        // заявка снимается, коты возвращаются к делам.
        if mission.solo {
            let at = mission.exit.unwrap_or(mission.node);
            if !tiles.is_gate(map.tile_at(at.0, at.1)) {
                mission.exit = nearest_exit(map, &tiles, at);
            }
            let Some(exit) = mission.exit else {
                for &(cat_e, ..) in &squad {
                    commands.entity(cat_e).remove::<(Squad, Path, Stride)>();
                }
                commands.entity(mission_e).despawn();
                continue;
            };
            for &(cat_e, _, at, walking) in &squad {
                if walking || at == exit {
                    continue;
                }
                if let Some(steps) = find_path(map, &tiles, at, exit) {
                    commands.entity(cat_e).insert(Path { steps });
                }
            }
            continue;
        }

        // **Снесённое место брифинга распускает собирающийся отряд** (§12.152,
        // §12.279). Правило то же, по которому снесённый станок уносит свой
        // заказ (§12.96): вылазка живёт в объекте, а объекта больше нет.
        let node = mission.node;
        // Радист вылазки приписан к её ключу (§12.469): к ведущему отряду, а у
        // вылазки без отрядов — к столу.
        let key = mission.key();
        let seats = seat_order(seats_at(map, &tiles, &owners, node, TileRules::is_muster));
        if !tiles.is_muster(map.tile_at(node.0, node.1)) || seats.is_empty() {
            for &(cat_e, ..) in &squad {
                commands.entity(cat_e).remove::<(Squad, Path, Stride)>();
            }
            commands.entity(mission_e).despawn();
            continue;
        }

        // Шлюз снесли по дороге — дверь не приписана к отряду, значит берётся
        // следующая ближайшая; нет ни одной — отряд возвращается за стол.
        if let Some(exit) = mission.exit
            && !tiles.is_gate(map.tile_at(exit.0, exit.1))
        {
            mission.exit = nearest_exit(map, &tiles, node);
        }

        // Все сели — брифинг, а за ним дверь (§12.280). «Все» — это весь
        // состав: спящий в `squad` не попал, и пока он спит, `ids` длиннее.
        // Встал кто-то посреди брифинга — счёт с нуля.
        // Радисты отряда садятся **после** бойцов (§12.286): их номера за
        // столом продолжают состав, по `id`.
        let mut ops: Vec<&str> = operators
            .iter()
            .filter(|(p, _)| p.spot == key && !p.lent)
            .map(|(_, id)| id.0.as_str())
            .collect();
        ops.sort_unstable();
        let op_seat = |id: &str| {
            let j = ops.iter().position(|&o| o == id).unwrap_or(0);
            seat_of(&seats, ids.len() + j)
        };

        if mission.exit.is_none() {
            let seated = squad
                .iter()
                .filter(|&&(_, rank, at, walking)| !walking && seat_of(&seats, rank) == Some(at))
                .count();
            let ops_seated = seated_ops
                .iter()
                .filter(|(_, p, id, at, duty, path)| {
                    p.spot == key
                        && !p.lent
                        && Some(duty.spot) == op_seat(id.0.as_str())
                        && (at.x, at.y) == duty.spot
                        && path.is_none_or(|p| p.steps.is_empty())
                })
                .count();
            // Радиста, пришедшего к столу, сажаем на его стул: `OnDuty` на
            // стуле — та же занятость, что у рации, и раздатчики его не тронут.
            for (cat_e, p, id, at) in &free_ops {
                if p.spot != key || p.lent {
                    continue;
                }
                let Some(seat) = op_seat(id.0.as_str()) else {
                    continue;
                };
                let steps = find_path(map, &tiles, (at.x, at.y), seat).unwrap_or_default();
                commands
                    .entity(cat_e)
                    .insert((OnDuty { spot: seat }, Path { steps }));
            }
            // Сидящего не на своём стуле — пересаживаем. Номер стула радиста
            // продолжает состав, и состав, выросший при сидящем радисте
            // (отозвали и тут же отправили снова, с новым бойцом), сдвигает
            // его стул: `OnDuty` держит прежний, `free_ops` его не видит, и
            // брифинг ждал бы, пока радист не свалится без сил.
            for (cat_e, p, id, at, duty, _) in &seated_ops {
                if p.spot != key || p.lent {
                    continue;
                }
                let Some(seat) = op_seat(id.0.as_str()) else {
                    continue;
                };
                if duty.spot == seat {
                    continue;
                }
                let steps = find_path(map, &tiles, (at.x, at.y), seat).unwrap_or_default();
                commands
                    .entity(cat_e)
                    .insert((OnDuty { spot: seat }, Path { steps }));
            }
            if seated == ids.len() && ops_seated == ops.len() && seated > 0 {
                if mission.brief >= tiles.brief_of(map.tile_at(node.0, node.1)) {
                    mission.exit = nearest_exit(map, &tiles, node);
                } else {
                    mission.brief += 1;
                }
            } else {
                mission.brief = 0;
            }
        }

        for &(cat_e, rank, at, walking) in &squad {
            let Some(goal) = mission.exit.or_else(|| seat_of(&seats, rank)) else {
                continue;
            };
            if walking || at == goal {
                continue;
            }
            if let Some(steps) = find_path(map, &tiles, at, goal) {
                commands.entity(cat_e).insert(Path { steps });
            }
        }
    }
}

/// Знакома ли база с фракцией (§12.214): взяла ли она хоть раз доведённый до
/// конца заказ, где эта сторона названа заказчиком или пострадавшим, — или
/// брошенный посреди работы (§12.546): репутацию он двигает тоже.
///
/// **Одно выражение на снимок и на тесты** (инвариант 14): второй его экземпляр
/// однажды покажет в шапке сторону, о которой игра ещё молчит, — или спрячет ту,
/// с которой база уже поссорилась.
///
/// Считается **из журнала**, а не из самой репутации: та знаковая и умеет
/// вернуться в ноль, а знакомство закрываться не умеет (тот же довод, что у
/// `Seen`, §12.131). Журнал пишется ровно там, где двигается репутация (§12.43),
/// значит это одно и то же событие — и нового сохраняемого флага не нужно.
pub(crate) fn faction_is_met(
    rules: &MissionRules,
    done: &Raids,
    begun: &Reserves,
    faction: usize,
) -> bool {
    done.0.iter().chain(begun.0.keys()).any(|&def| {
        rules
            .0
            .get(def)
            .is_some_and(|m| m.patron == Some(faction) || m.against == Some(faction))
    })
}

/// Сколько на базе мест брифинга — **потолок одновременных вылазок** (§12.279).
/// До §12.279 его держал гараж (§12.152), а ещё раньше рация (§12.59);
/// счётность при этом никуда не делась, только переехала на стол, за которым
/// отряд и живёт.
///
/// Наружу едет числом (§12.53): снесённое место брифинга делает вылазку невозможной, и
/// молчащая кнопка «Отправить» читается как поломка.
pub(crate) fn node_count(map: &BaseMap, tiles: &TileRules, owners: &Owners) -> usize {
    node_cells(map, tiles, owners).len()
}

/// Есть ли на базе силы прийти за пленным — считается **до** того, как его
/// оставят (§12.40).
///
/// Плен обратим по определению: он стоит котовремени, а не кота (§12.37). Но
/// обратимость держится не на обещании, а на этой проверке: если базе некем
/// снарядить самый маленький спасательный отряд, отряд тащит раненого сам, и
/// плена не случается вовсе. Иначе провал на трёх котах запирал бы игру
/// насмерть — та самая необратимость, которой §12.10 избегает.
///
/// Считаются вылазки, доступные **прямо сейчас**: известность только растёт
/// (§12.24), но ждать её, сидя в плену, кот будет столько же, сколько никогда.
///
/// Фракционных ворот здесь нет **намеренно** (§12.43), и это не экономия. Вся
/// обратимость плена держится на том, что известность монотонна: до порога
/// база рано или поздно дорастёт, и проверка честна. Репутация умеет падать —
/// значит база, рассорившаяся со всеми, теряла бы кота навсегда. Это смерть
/// через чёрный ход, которой в игре нет (§12.37), поэтому вылазка за своим не
/// закрыта ни репутацией, ни `needs` у самого правила.
fn rescue_is_possible(rules: &MissionRules, fame: i32, on_base: usize) -> bool {
    rules
        .0
        .iter()
        .any(|r| r.rescue && r.requires <= fame && r.squad <= on_base)
}

/// Дежурные, дошедшие до рации (§12.60).
type DutyQuery<'w, 's> = Query<
    'w,
    's,
    (
        Entity,
        &'static OnDuty,
        Option<&'static Skills>,
        Option<&'static Posted>,
    ),
    Without<Path>,
>;

/// Что вылазка двигает у базы — одним параметром: у системы предел арности.
#[derive(SystemParam)]
pub(crate) struct RaidBooks<'w> {
    fame: ResMut<'w, Fame>,
    standing: ResMut<'w, Standing>,
    /// Журнал совершённого (§12.58) и номер выполнения (§12.349).
    raids: ResMut<'w, Raids>,
    tally: ResMut<'w, RaidTally>,
    /// Запасы мест (§12.546).
    reserves: ResMut<'w, Reserves>,
    /// Обе угрозы карты.
    blights: ResMut<'w, Blights>,
    lairs: ResMut<'w, Lairs>,
}

/// Отправляет собравшийся отряд, крутит таймер и возвращает котов с добычей.
///
/// Стоит после `move_units`: кот, шагнувший на шлюз в этом тике, засчитывается
/// сразу, — и до `settle_stacks`, чтобы добыча, вывалившаяся в свежую яму,
/// съехала на пол тем же тиком (§12.15).
///
/// **Провал может оставить кота в плену** (§12.40), а вылазка с `rescue` —
/// привести пленных обратно. И то, и другое — работа с составом отряда, а не с
/// добычей, поэтому живёт здесь же: другого места, где известно, чем кончилась
/// вылазка, нет.
pub(crate) fn run_missions(
    raid_rules: RaidRules,
    factions: Res<FactionRules>,
    mut books: RaidBooks,
    mut commands: Commands,
    mut missions: Query<(Entity, &mut Mission)>,
    mut crew: CrewQuery,
    // Весь личный состав базы: по нему считается, есть ли кому прийти за
    // пленным. **Ушедшие сюда входят** (§12.59): кот в поле — твой кот, он
    // вернётся и сходит за товарищем, — тот же довод, что у `WorldFacts::cats`
    // в целях. Фильтр `Without<Away>` стоял здесь, пока вылазка была одна; с
    // несколькими узлами связи он превращался в бесплатную страховку — «отправь
    // второй отряд, и первый никого не потеряет», — потому что второй отряд не
    // попадал в счёт и проверка занижала силы базы.
    // Весь личный состав — и для счёта котов, и для приписки радиста (§12.278):
    // отряд ждёт своего радиста, если тот приписан и сейчас на базе.
    roster: Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    // Пленные — те, за кем идёт вылазка с `rescue`. Только сущности: позицию
    // им ставит `Commands`, иначе этот запрос конфликтовал бы с `crew` за
    // `Position` и bevy уронил бы систему на старте.
    captives: Query<Entity, With<Captive>>,
    // Дежурные на узлах связи (§12.60). Только те, кто **дошёл**: идущий к рации
    // ещё не держит связь, и засчитывать ему дорогу значило бы платить за
    // намерение. Позиция сюда не нужна — `assign_relay` ведёт кота маршрутом, и
    // «дошёл» это снятый `Path`.
    duty: DutyQuery,
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    mut stacks: Query<(Entity, &Position, &mut Stack)>,
    // Надетые вещи с прочностью (§12.317): износ снимается с них самих.
    mut worn_things: Query<(&Thing, &Place, &mut Wear)>,
) {
    let RaidRules {
        missions: rules,
        skills: skill_rules,
        stats: stat_rules,
        items,
        perks: perk_rules,
        health: hurts,
        blights: blight_rules,
        lairs: lair_rules,
        sites: site_rules,
        field: field_rules,
        needs,
        food,
        ..
    } = &raid_rules;
    let raid = skill_rules.index_of(SKILL_RAID);
    let comms = skill_rules.index_of(SKILL_RELAY);
    // Пленные, взятые **в этом же тике**: `Captive` вешает `Commands`, то есть
    // запрос `captives` увидит их только следующим тиком, а вернуться разом
    // может не один отряд (§12.59). Без этого счётчика два провала подряд
    // оставили бы двоих там, где база тянет только одного.
    let mut lost_this_tick = 0usize;
    // **Связь именная** (§12.278, отменяет §12.152 в этой части): дежурный
    // ведёт **свой** отряд — тот, к столу которого приписан (§12.285), — с
    // любой рации, где сидит, поэтому крутой радист и новичок ускоряют свои
    // отряды по-разному. Вклады считаются **один раз за тик**, до цикла по
    // миссиям; ключ — стол отряда, а сила — рация под лапами.
    let duty_at: Vec<((i32, i32), i32)> = duty
        .iter()
        // Стул за столом брифинга (§12.286) — тоже `OnDuty`, но не эфир.
        .filter(|(_, on_duty, ..)| tiles.is_relay_node(map.tile_at(on_duty.spot.0, on_duty.spot.1)))
        .filter_map(|(_, on_duty, skills, post)| {
            let gain = duty_gain(&tiles, &map, skill_rules, skills, on_duty.spot);
            post.map(|p| (p.spot, gain))
        })
        .collect();
    // Сколько раций с толком от дежурства есть на базе (§12.285): радист ждёт
    // свободную, а если сесть ему некуда вовсе — отряд его не ждёт, иначе
    // снесённая рация заперла бы вылазку навсегда.
    let radios = crate::relay::relay_cells(&map, &tiles)
        .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
        .count();
    // Есть ли кому платить опытом: домен «Связь» растёт от дежурства, но только
    // пока в поле кто-то есть — пустой эфир это не работа (§12.17, §12.60).
    let mut anyone_away = false;
    // Кому сколько обещано там, где место разбирают вместе (§12.564): до цикла,
    // чтобы порядок обхода вылазок ничего не решал (§11).
    let shared: Vec<(usize, Claims)> = {
        let mut defs: Vec<usize> = missions
            .iter()
            .filter(|(_, m)| !m.done() && rules.0.get(m.def).is_some_and(|r| r.reserve > 0))
            .map(|(_, m)| m.def)
            .collect();
        defs.sort_unstable();
        defs.dedup();
        defs.into_iter()
            .map(|def| {
                let all = missions.iter().map(|(_, m)| m);
                let pace = field_rules.step();
                let turn = books.tally.of(def);
                (
                    def,
                    claims(
                        def,
                        &rules.0[def],
                        turn,
                        &books.reserves,
                        items,
                        pace,
                        site_rules,
                        all,
                    ),
                )
            })
            .collect()
    };
    for (mission_e, mut mission) in &mut missions {
        // Логово растёт, пока отряд идёт (§12.552): заказ берём по ступени.
        mission.rank = crate::lairs::mission_rank(&mission, &books.lairs);
        // У полевого отряда заказа может не быть вовсе (§12.498): он стоит,
        // идёт к гексу или домой. Обычной вылазке без заказа делать нечего.
        let ranked = rules
            .0
            .get(mission.def)
            .map(|r| crate::lairs::ranked(r, lair_rules, Some(mission.rank)));
        let rule_of = ranked.as_deref();
        if rule_of.is_none() && mission.def != NO_ORDER {
            continue;
        }
        // Дверь, через которую ушли и куда вернутся (§12.279). Пока отряд
        // рассаживается, её нет, и уходить ему некуда.
        let gate = mission.exit.unwrap_or(mission.node);

        let squad: Vec<(Entity, (i32, i32), bool, bool, i32, i32)> = crew
            .iter()
            .filter(|(_, s, ..)| s.0 == mission_e)
            .map(|(e, _, _, p, path, away, skills, _, gear, _, stats, ..)| {
                let walking = path.is_some_and(|p| !p.steps.is_empty());
                // Вклад кота в силу отряда: сам он стоит единицу, навык —
                // сверху, надетое — ещё сверху. Нулевой навык поэтому не значит
                // «бесполезен», а снаряжение — второе слагаемое, которое растёт
                // не от навыка и не упирается в его потолок (§12.29).
                let force = 1
                    + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                    + items.force_of_gear(gear);
                (
                    e,
                    (p.x, p.y),
                    walking,
                    away.is_some(),
                    force,
                    guide_of(stat_rules, stats),
                )
            })
            .collect();

        // Кто из отряда работает на заказе (§12.522): по ним исход, плата,
        // раны, износ и опыт. Прочие идут вместе и ждут рядом.
        let hands: Vec<Entity> = crew
            .iter()
            .filter(|(_, s, id, ..)| s.0 == mission_e && mission.works(&id.0))
            .map(|(e, ..)| e)
            .collect();

        // Отряд в поле. База о нём ничего не знает: ни обычной усталости, ни
        // маршрутов — вылазка считается, а не симулируется (§12.22). Исход
        // встаёт на конце работы (§12.244), плата заказа копится до него по
        // тикам (§12.369); домой отряд несёт только долю добычи.
        if squad.iter().any(|&(.., away, _, _)| away) {
            // Опыт капает за тик в поле, как и на любой другой работе (§12.17):
            // начисляет его `train_skills` в конце цепочки, здесь только маркер.
            // Растит её заказ — с выхода до конца, вместе с дорогой (§12.530);
            // стоять снаружи без заказа — не работа, иначе стояние у порога
            // стало бы партой без потолка (§12.498).
            let toiling = mission.def != NO_ORDER && !mission.field.camp;
            if let Some(skill) = raid
                && toiling
            {
                for &cat_e in &hands {
                    commands.entity(cat_e).insert(Worked(skill));
                }
            }
            // Связь копится **за каждый тик**, пока где-то на базе сидит
            // дежурный (§12.60, §12.152). Одним замером её мерить нельзя: на
            // уходе хватило бы посадить кота на тик, а на возвращении бонус
            // повис бы на том, кто случайно оказался у рации в последний тик, —
            // это уже не решение игрока, а расписание.
            // Отряд, который уже отработал, только идёт домой (§12.244): эфир
            // ему больше ничего не даёт, и связь за эти тики не копится —
            // иначе дежурство после дела поднимало бы уже посчитанный исход.
            anyone_away = true;

            // Исход по составу **сейчас** — тем же выражением, что и прогноз в
            // штабе (инвариант 14). До конца работы это прогноз, по которому
            // копятся раны; на конце работы — сам исход. Опасность — та, какую
            // встретил этот отряд: проводник режет её делением (§12.70), а
            // разведка умножает на число лап (§12.113). Надбавка за очаг там,
            // куда ходили (§12.198): цель заморожена в момент заявки, а ступень
            // берётся **сейчас** — в этом и цена промедления.
            let working = || squad.iter().filter(|(e, ..)| hands.contains(e));
            let guide = working().map(|&(.., g)| g).max().unwrap_or(0);
            let extra = spot_danger(blight_rules, site_rules, &books.blights, mission.spot);
            let out = rule_of.map(|rule| {
                let force: i32 = crew_force(rule, working().map(|&(.., f, _)| f));
                outcome(crew_danger(rule, extra, guide, squad.len()), force)
            });

            // Отряд снаружи живёт шагами (§12.498, §12.530) — любой: вылазка с
            // базы это тот же отряд с приказом «выполни и вернись».
            let field = std::mem::take(&mut mission.field);
            let cats: Vec<Entity> = squad.iter().map(|&(e, ..)| e).collect();
            let node = mission.key();
            let boost = road_boost(
                duty_at
                    .iter()
                    .filter(|(spot, _)| *spot == node)
                    .map(|(_, g)| g)
                    .sum(),
            );
            let portion = rule_of.map_or_else(Vec::new, |rule| {
                let mine = shared.iter().find(|s| s.0 == mission.def);
                match mine.and_then(|s| s.1.of(mission.key())) {
                    Some(portion) => portion.clone(),
                    None => books.reserves.portion(
                        mission.def,
                        rule,
                        books.tally.of(mission.def),
                        &mission.got,
                    ),
                }
            });
            let mut quit = None;
            let mut earned = Earned::default();
            let def = mission.def;
            let step = field_step(
                FieldCtx {
                    rules: field_rules,
                    needs,
                    food,
                    hurts,
                    stats: stat_rules,
                    items,
                    perks: perk_rules,
                    blights: &books.blights,
                    lairs: &books.lairs,
                    portion: &portion,
                    sites: site_rules,
                    boost,
                },
                field,
                &mut mission,
                rule_of,
                out,
                &cats,
                &hands,
                &mut crew,
                &mut quit,
                &mut earned,
            );
            books.fame.0 += earned.fame;
            if !earned.loot.is_empty() {
                books.reserves.take(def, &earned.loot);
            }
            if let (Some(quit), Some(rule)) = (quit, rule_of) {
                quit.settle(rule, &mut books.reserves, &mut books.standing, &factions);
            }
            match step {
                FieldStep::Go(field) => {
                    mission.field = field;
                    continue;
                }
                FieldStep::Settle(field) => mission.field = field,
                FieldStep::Home(field) => {
                    homecoming(
                        &mut commands,
                        &mut stacks,
                        &mut books.blights,
                        blight_rules,
                        site_rules,
                        &captives,
                        &cats,
                        gate,
                        &field.carried,
                        field.rescued,
                    );
                    commands.entity(mission_e).despawn();
                    continue;
                }
            }
            let (Some(rule), Some(out)) = (rule_of, out) else {
                continue;
            };

            settle_work(
                &mut commands,
                &raid_rules,
                &factions,
                &mut books,
                &mut crew,
                &mut worn_things,
                &roster,
                &captives,
                &mut lost_this_tick,
                (mission_e, &mut mission),
                (rule, out),
                &hands,
                squad.len(),
                &portion,
            );
            continue;
        }

        muster(
            &mut commands,
            &raid_rules,
            &books,
            (&map, &tiles),
            &crew,
            &roster,
            (&duty, &duty_at, radios),
            (mission_e, &mut mission),
            rule_of,
            &squad,
            &hands,
        );
    }

    // Опыт дежурным — **один раз за тик**, за циклом: внутри него он
    // начислялся бы по разу на вылазку. Сидит у рации только тот, чей отряд в
    // поле (`assign_relay`, §12.278), так что пустой эфир работой не считается
    // и здесь (§12.17).
    if anyone_away && let Some(skill) = comms {
        for (cat_e, d, ..) in &duty {
            if !tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)) {
                continue;
            }
            commands.entity(cat_e).insert(Worked(skill));
        }
    }
}

/// Отряд закончил дело: исход, плата за него и приказ дальше (§12.244).
///
/// Зовёт `run_missions` в тот тик, когда полевой шаг дал `FieldStep::Settle`.
/// `out` — исход этого же тика, `hands` — работавшие, `party` — весь отряд.
/// `lost_this_tick` общий на тик: пленных, взятых в нём, запрос ещё не видит.
fn settle_work(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    factions: &FactionRules,
    books: &mut RaidBooks,
    crew: &mut CrewQuery,
    worn_things: &mut Query<(&Thing, &Place, &mut Wear)>,
    roster: &Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    captives: &Query<Entity, With<Captive>>,
    lost_this_tick: &mut usize,
    (mission_e, mission): (Entity, &mut Mission),
    (rule, out): (&MissionRule, Outcome),
    hands: &[Entity],
    party: usize,
    portion: &[(usize, i32)],
) {
    let RaidRules {
        missions: rules,
        items,
        health: hurts,
        blights: blight_rules,
        lairs: lair_rules,
        sites: site_rules,
        field: field_rules,
        ..
    } = raid_rules;
    let RaidBooks {
        fame,
        standing,
        raids,
        tally,
        reserves,
        blights,
        lairs,
    } = books;
    // Конец работы (§12.244): исход считается **здесь**, а не на
    // возвращении. Очаг гаснет, известность и репутация двигаются, раны
    // и плен случаются в тот тик, когда отряд закончил дело, — иначе
    // зачищенный участок горел бы на карте всю дорогу домой.
    //
    // Сила берётся по составу **сейчас**: за дорогу и работу навык
    // вырос, и отнимать этот рост у самой вылазки было бы странно.
    // Исход — тот самый `out`, посчитанный выше этим же тиком: по нему
    // же докопилась и плата (§12.369), так что раны и бодрость к этому
    // месту уже сведены к итогу, кроме провала.

    // Кто из отряда остался там (§12.40). Выбор — **первый по `id`**, и
    // это намеренно ничего не значит: причины плена игра не называет.
    // Ни здоровье, ни навык сюда не входят — «оставили того, кому
    // досталось больше» рассказывало бы, что своих раненых бросают, а
    // это не про боевых котов. Что известно игроку — то и решает:
    // провал вылазки, дальше подробности за кадром. `id` здесь ровно
    // за детерминизмом (§11): порядок сущностей в ECS зависит от
    // истории вставок, а «кого оставили» игрок увидит и запомнит.
    //
    // Своя же вылазка за пленным пленных не оставляет никогда, иначе
    // неудачное спасение плодит второго пленника и база уходит в
    // спираль. И некому идти — тоже не оставляет: см. `rescue_is_possible`.
    //
    // **Зачистка очага — второе такое исключение** (§12.198): очаг это
    // биологическая угроза от природы, у неё нет ни воли, ни лагеря, и
    // брать в плен там некому. Провал зачистки стоит добычи и здоровья,
    // но кот возвращается всегда. Отдельного поля у правила нет и не
    // нужно: `cleanses` уже говорит, с чем отряд имел дело. Третье —
    // «Пошарить рядом» (§12.349): у порога брать в плен некому.
    //
    // Считается это **личным составом за вычетом пленных и минус один
    // за нового** (§12.59), а не «кто сейчас дома»: иначе число зависело
    // бы от того, сколько отрядов случайно в поле, и второй отряд
    // страховал бы первый от потери.
    let on_base = roster
        .iter()
        .count()
        .saturating_sub(captives.iter().count() + *lost_this_tick + 1);
    let captive = if out.failed
        && !rule.rescue
        && rule.cleanses.is_none()
        && !rule.nearby
        && rescue_is_possible(rules, fame.0, on_base)
    {
        crew.iter()
            .filter(|(e, ..)| hands.contains(e))
            .map(|(e, _, id, ..)| (id.0.as_str(), e))
            .min()
            .map(|(_, e)| e)
    } else {
        None
    };
    if captive.is_some() {
        *lost_this_tick += 1;
    }

    for &cat_e in hands {
        let taken_captive = Some(cat_e) == captive;
        // Пленный остаётся в поле: `Away` при нём, из отряда он выбыл
        // здесь же — домой идут без него, и на возвращении его уже нет
        // в составе.
        if taken_captive {
            commands
                .entity(cat_e)
                .remove::<Squad>()
                .insert(Captive { site: mission.site });
        }
        // Плата за вылазку — котовремя: та же валюта, в которой
        // измеряется и сама отправка отряда. Копилась она по тикам
        // (§12.369) и к этому тику уже взята целиком; провал забирает
        // сверх неё всё, что осталось, и коты валятся у шлюза —
        // `collapse_exhausted` подберёт их.
        //
        // Раны — той же долей, что и добыча (§12.37), и тоже уже взяты
        // копилкой: она дошла до конца работы по этому же `out`.
        if let Ok((.., energy, _, health, _, record, _)) = crew.get_mut(cat_e) {
            if out.failed
                && let Some(mut energy) = energy
            {
                energy.0 = 0;
            }
            // Личное дело помнит не урон, а **выход из строя**: сколько
            // раз вылазка довела кота до порога ранения. Царапина, после
            // которой он продолжил работать, — не то, о чём игрок
            // рассказывает про своего кота. Здоровье до вылазки — то,
            // что есть, плюс снятое ею (`harmed`).
            let crossed =
                health.is_some_and(|h| h.0 <= hurts.hurt && h.0 + mission.harmed > hurts.hurt);
            // Три поля дела из пяти — здесь, соседними строками с самими
            // событиями, как и журнал `Raids` ниже. Вылазка засчитывается
            // и провальная: «сходил» — это про кота, а не про добычу.
            if let Some(mut record) = record {
                record.note_raid(mission.def);
                if crossed {
                    record.wounds += 1;
                }
                if taken_captive {
                    record.captures += 1;
                }
            }
        }
        // Провал ломает снаряжение: до него он стоил только бодрости, а
        // она восстанавливается бесплатно — то есть заведомо провальная
        // вылазка была способом качать «Вылазку» за одно лишь время
        // (§12.29). С §12.268 успех тоже изнашивает — но по выходу, а не
        // целиком: `wear` у предмета говорит, сколько выходов вещь
        // выдержит, и та же доля `share`, что у добычи и ран, решает,
        // сколько снимет эта вылазка (`gear::wear_toll`). Потерянное
        // кот доберёт сам — по приписке (`Outfit`).
        // Личная вещь не ломается и не изнашивается (§12.256):
        // анализатор Антенны другого пути в мир не имеет, и его потеря
        // заперла бы образцы навсегда.
        if let Ok((.., Some(gear), _, _, _, _)) = crew.get(cat_e) {
            let kept: Vec<usize> = match out.failed {
                true => gear.items().filter(|&i| items.personal(i)).collect(),
                false => crate::gear::worn_after(items, gear, cat_e, worn_things, out.share),
            };
            match kept.is_empty() {
                true => commands.entity(cat_e).remove::<Gear>(),
                false => commands.entity(cat_e).insert(Gear(kept)),
            };
        }
    }
    // Известность идёт той же долей, что и добыча: слухи расходятся по
    // сделанному, а не по задуманному. Провал не приносит ничего — но и
    // не отнимает: ворота, которые закрываются, читаются как поломка
    // (§12.24).
    // Заказ по кускам почти всё уже выплатил по ходу работы (§12.547).
    let whole = order_fame(items, frozen(mission), rule, portion) * out.share / 100;
    fame.0 += (whole - mission.fame).max(0);
    mission.fame = mission.fame.max(whole);
    // Журнал совершённого (§12.58). Пишется **здесь и только здесь**:
    // это единственный момент, когда вылазка засчитана, — как деньги за
    // продажу считает только `work_hauls`. Провал в журнал не идёт:
    // «сходил и вернулся ни с чем» — не поступок, за который дают цель.
    if !out.failed && !raids.0.contains(&mission.def) {
        raids.0.push(mission.def);
    }
    // Номер выполнения (§12.349) — тем же условием, рядом с журналом.
    if !out.failed {
        tally.bump(mission.def);
    }
    // Зачистка снимает очаг **целиком на полном успехе, а на неполном
    // сбивает ступень** (§12.206). Провал не двигает ничего.
    //
    // Новой арифметики здесь нет: читается та же `out.share`, которой
    // меряются добыча, известность, раны и репутация (инвариант 14), —
    // просто у очага она читается ступенью, а не долей. Гриндом это не
    // становится ровно потому, что очаг растёт, пока раненый отлёживается:
    // отряд, сбивающий ступень медленнее, чем она возвращается, не
    // выигрывает никогда — это гонка, а не терпение. Отсюда и то, что
    // ступень сбивает **любой** неполный успех: доля уже назвала, чего
    // отряд стоит, и второй порог поверх неё был бы четвёртым числом там,
    // где хватает трёх.
    //
    // Породу сверяем **на месте**: пока отряд шёл, очаг могли зачистить
    // с соседнего гаража, а на освободившийся участок могло сесть
    // что-то другое. Снять чужой очаг «за компанию» значило бы отдать
    // игроку работу, которой он не делал.
    if let (Some(kind), Some(spot)) = (rule.cleanses, mission.spot)
        && !out.failed
        && blights.at(spot).is_some_and(|b| b.def == kind)
    {
        if out.share >= 100 {
            // Земля выжжена на круг роста этой породы (§12.323); корень
            // уносит весь очаг, край — только свой гекс (§12.495).
            let ward = blight_rules.0.get(kind).map_or(0, |b| b.grows);
            blights.scorch(spot, ward);
        } else {
            blights.knock(spot);
        }
    }
    // Логово (§12.552) — тем же чтением доли, что и очаг.
    if let Some(spot) = mission.spot
        && rule.hunts
        && !out.failed
    {
        crate::lairs::strike(lair_rules, lairs, spot, out.share);
    }
    // Репутация расходится **по сделанному** — тем же выражением, что и
    // добыча с известностью (§12.43). Отсюда её главное свойство: у
    // провала доля нулевая, значит провал не двигает репутацию вовсе.
    // Сорванный налёт на Синдикат Синдикат не разозлил — базе просто
    // нечего ему предъявить, и наказания поверх наказания не выходит
    // (§12.23 уже забрал добычу, силы, снаряжение и кота).
    //
    // Заказчику вверх, пострадавшему вниз, и **ровно настолько же**:
    // это и делает нейтралитет нулевым, а не бесплатным. Две зеркальные
    // вылазки, взятые по очереди, оставляют базу там же, где нашли.
    sway(standing, factions, rule, out.share);
    // В плену остался единственный кот отряда: домой идти некому, и
    // вылазка кончилась здесь. Иначе она без состава не завершилась бы
    // никогда — держала бы стол и своего радиста (§12.515).
    if captive.is_some() && party == 1 {
        commands.entity(mission_e).despawn();
        return;
    }
    // Добычу отряд несёт с собой (§12.498). Дальше — по приказу
    // (§12.530): «выполни и вернись» ведёт домой, и заказ остаётся за
    // отрядом до возвращения (§12.59); приказ снаружи отпускает заказ,
    // и отряд ждёт следующего на месте.
    // Порция посчитана до того, как счёт выполнений вырос (§12.349), и
    // унесённое списывается с запаса места (§12.546).
    let mut field = std::mem::take(&mut mission.field);
    // Заказ по кускам всё уже собрал по ходу работы (§12.548).
    let got = collect(items, mission, portion, out.share, (1, 1));
    if rule.reserve > 0 {
        reserves.take(mission.def, &got);
    }
    for (item, n) in got {
        field.carry(item, n);
    }
    field.rescued |= rule.rescue && !out.failed;
    if field.back {
        let len = hex_len(field_rules.step(), mission.cut);
        field = field_way(&site_rules.2, len, &field, site_rules.1, 0).0;
        field.goal = Goal::Home;
        field.work = 0;
        mission.verdict = Some(Verdict {
            share: out.share,
            failed: out.failed,
        });
    } else {
        field.goal = Goal::Stand;
        drop_order(&mut field, mission);
    }
    mission.field = field;
}

/// С чем собравшийся отряд выходит наружу.
enum Leave<'a> {
    /// Выполнить заказ этим составом.
    Order(&'a MissionRule, Crew),
    /// Без заказа (§12.498): дойти до гекса `to` шагом `len`.
    Walk { len: i32, to: Hex },
}

/// Отряд ещё на базе: ждёт сбора у шлюза и уходит, когда готов.
///
/// Зовёт `run_missions` каждый тик, пока наружу не вышел никто. По дороге пишет
/// прогноз срока (`Mission::due`) и кому сперва выспаться (`Mission::rest`).
fn muster(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    books: &RaidBooks,
    (map, tiles): (&BaseMap, &TileRules),
    crew: &CrewQuery,
    roster: &Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    // Дежурные, сила связи по столам и сколько на базе раций с толком.
    (duty, duty_at, radios): (&DutyQuery, &[((i32, i32), i32)], usize),
    (mission_e, mission): (Entity, &mut Mission),
    rule_of: Option<&MissionRule>,
    squad: &[(Entity, (i32, i32), bool, bool, i32, i32)],
    hands: &[Entity],
) {
    let RaidRules {
        stats: stat_rules,
        items,
        perks: perk_rules,
        health: hurts,
        abilities: ability_rules,
        sites: site_rules,
        field: field_rules,
        needs,
        food,
        ..
    } = raid_rules;
    let RaidBooks { raids, blights, .. } = books;
    let exit = mission.exit;
    let gate = exit.unwrap_or(mission.node);
    // Уходим, когда все, кого взяли, стоят на шлюзе: пустой отряд здесь —
    // это «ещё идут», а не «недобрали».
    //
    // **Кого взяли, решено в момент клика** (§12.70): спящего, раненого и не
    // вернувшегося `launch_at` в отряд не записал вовсе, и ждать их некому.
    // Ждут ровно тех, кто уже в `Squad`, — они идут ногами, и это видимая
    // игроку беготня, а не простой.
    // Минимум вилки здесь больше не спрашивается (§12.113): недокомплект
    // разрешён и уже оплачен — долей добычи и сроком. Ждать некого, если
    // все, кого взяли, дошли.
    // Приписанный к отряду радист (§12.278, §12.285) держит сбор, пока не
    // сел: отряд без связи, которую игрок назначил, не уходит. Пленного не
    // ждём — его не дождаться, — и не ждём, когда рации нет свободной.

    // Дорога зачистки — до выбранного гекса (§12.508): срок замёрзнет по ней.
    let order = rule_of.map(|rule| aimed(rule, site_rules, field_rules, mission.spot));
    let order = order.as_deref();
    // С чем уходят и ждут ли радиста.
    let (leave, operator_waits) = if let Some(rule) = order {
        let node = mission.key();
        let seated_elsewhere = duty
            .iter()
            .filter(|(_, d, _, p)| {
                p.is_none_or(|p| p.spot != node)
                    && tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1))
            })
            .count();
        let operator_waits = roster
            .iter()
            .any(|(post, away)| !away && post.is_some_and(|p| p.spot == node))
            && !duty_at.iter().any(|(spot, _)| *spot == node)
            && radios > seated_elsewhere;
        // Прогноз срока для сытости (§12.370): тем же `duration` и теми же
        // тропами и приборами, что замёрзнут на уходе, — по нынешнему составу.
        // Срез связью сюда не входит: прогноз про запас, и пусть он будет с
        // запасом.
        let traits_of = |cats: &dyn Fn(Entity) -> bool| {
            crew_traits(
                items,
                perk_rules,
                crew.iter()
                    .filter(|(e, s, ..)| s.0 == mission_e && cats(*e))
                    .map(|(.., gear, _, _, _, (perks, ..))| (perks, gear)),
            )
        };
        let traits = order_crew(traits_of(&|e| hands.contains(&e)), traits_of(&|_| true));
        let traits = traits.fielded(rule.abilities, ability_rules.active(raids));
        mission.due = if squad.is_empty() {
            0
        } else {
            duration(rule, hands.len(), traits)
        };
        // Кому сперва выспаться (§12.514): дорога туда и обратно этим составом
        // (с тропами) и плата заказа — тем же `field_gap`, что у полевого отряда.
        mission.rest = rest_due(
            needs,
            food,
            items,
            stat_rules,
            hurts,
            crew,
            squad,
            travel(rule, traits),
            (rule.toll, field_work(rule, hands.len(), traits), hands),
        );
        (Leave::Order(rule, traits), operator_waits)
    } else {
        // Выход наружу без заказа (§12.498): отряд ждёт только сбора у шлюза —
        // ни брифинга по заказу, ни прогноза срока, ни радиста. Ушёл — стоит на
        // гексе базы или идёт к названному гексу.
        mission.due = 0;
        // Кому сперва выспаться (§12.514): дорога до названного гекса и
        // обратно — тем же шагом с тропами, каким отряд пойдёт.
        let len = hex_len(
            field_rules.step(),
            crew_traits(
                items,
                perk_rules,
                crew.iter()
                    .filter(|(_, s, ..)| s.0 == mission_e)
                    .map(|(.., gear, _, _, _, (perks, ..))| (perks, gear)),
            )
            .road_cut,
        );
        let to = mission.field.route.last().copied().unwrap_or(site_rules.1);
        let walk = 2 * field_road(&site_rules.2, len, site_rules.1, to);
        mission.rest = rest_due(
            needs,
            food,
            items,
            stat_rules,
            hurts,
            crew,
            squad,
            walk,
            (0, 0, &[]),
        );
        (Leave::Walk { len, to }, false)
    };
    // Заросший вход (§12.497) держит сбор: наружу не выйти, пока его не
    // расчистили, — кроме самой расчистки. Отряд ждёт у шлюза, как ждёт
    // спящего.
    let ready = exit.is_some()
        && mission.rest.is_empty()
        && (order.is_some_and(|rule| rule.home)
            || !crate::sites::home_overgrown(site_rules, blights))
        && !operator_waits
        && !squad.is_empty()
        && squad
            .iter()
            .all(|&(_, at, walking, ..)| at == gate && !walking);
    if !ready {
        return;
    }
    let start = Field {
        at: site_rules.1,
        // Приказ «выполни и вернись» (§12.530) — только у заказа.
        back: order.is_some(),
        ..Field::default()
    };
    match leave {
        // От гекса базы к месту заказа тем же `take_order`, что и приказ
        // снаружи. Приборы, работа и срок замерзают здесь же (§12.70, §12.256,
        // §12.261).
        Leave::Order(rule, traits) => take_order(
            mission,
            &start,
            rule,
            site_rules,
            field_rules,
            traits,
            hands.len(),
        ),
        Leave::Walk { len, to } => {
            mission.field = field_way(&site_rules.2, len, &start, to, 0).0;
        }
    }
    mission.gone = true;
    for &(cat_e, ..) in squad {
        commands.entity(cat_e).insert(Away);
    }
}

/// Полевой шаг отряда за тик (§12.498) и что из него вышло.
pub(crate) enum FieldStep {
    /// Идёт, стоит или работает дальше.
    Go(Field),
    /// Конец работы на месте: исход считает `run_missions`.
    Settle(Field),
    /// Дошёл до гекса базы и входит в шлюз.
    Home(Field),
}

/// Правила и мир, нужные полевому шагу (§12.498), — одним свёртком.
pub(crate) struct FieldCtx<'a> {
    pub(crate) rules: &'a FieldRules,
    pub(crate) needs: &'a NeedRules,
    pub(crate) food: &'a FoodRules,
    pub(crate) hurts: &'a HealthRules,
    pub(crate) stats: &'a StatRules,
    pub(crate) items: &'a ItemRules,
    pub(crate) perks: &'a PerkRules,
    pub(crate) blights: &'a Blights,
    pub(crate) lairs: &'a Lairs,
    /// Порция, которую отдаёт место этому выполнению (`Reserves::portion`).
    pub(crate) portion: &'a [(usize, i32)],
    pub(crate) sites: &'a SiteRules,
    /// Насколько связь ускоряет дорогу сейчас (`relay::road_boost`, §12.277):
    /// дежурный у рации режет тики пути полевому отряду так же, как вылазке
    /// с базы (§12.514).
    pub(crate) boost: i32,
}

/// Повернуть полевой отряд домой (§12.498): заказ, к которому шли или на
/// котором работали, бросается — исхода у него не будет, плата за отработанное
/// уже взята, а итог брошенного (`quit_work`, §12.545) кладёт зовущий. Одно место
/// на приказ игрока и на автоповорот.
/// Путь домой — от точки, где отряд стоит (`field_way`, §12.514): посреди
/// шага он не прыгает в центр гекса, а идёт назад пройденную часть или
/// дошагивает, что короче.
pub(crate) fn turn_home(field: &mut Field, mission: &mut Mission, sites: &SiteRules, len: i32) {
    let (way, _) = field_way(&sites.2, len, field, sites.1, 0);
    *field = way;
    field.goal = Goal::Home;
    drop_order(field, mission);
}

/// Тик ходьбы (§12.498): `STRIDE` долей пути — сойти с подхода, гексы, новый
/// подход (§12.530). Перебор идёт в следующий отрезок (§12.514).
fn advance(ground: &Ground, field: &mut Field, len: i32) {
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

/// Поставить отряду заказ (§12.530) — одно место на уход с базы и на приказ
/// снаружи: путь к месту с подходом, срок работы и приборы по составу. `from` —
/// где отряд сейчас, `rule` — уже нацеленный (`aimed`) на `mission.spot`.
/// Вернётся ли он сам, говорит `from.back`.
pub(crate) fn take_order(
    mission: &mut Mission,
    from: &Field,
    rule: &MissionRule,
    sites: &SiteRules,
    rules: &FieldRules,
    traits: Crew,
    paws: usize,
) {
    let len = hex_len(rules.step(), traits.road_cut);
    let (mut field, there, back) = order_way(
        rule,
        sites,
        len,
        traits.road_cut,
        from,
        mission.site,
        mission.spot,
    );
    field.goal = Goal::Work;
    field.turned = false;
    field.work_span = field_work(rule, paws, traits);
    // Заказ прямо у порога: работа начинается без дороги.
    field.work = if field.moving() { 0 } else { field.work_span };
    mission.field = field;
    mission.cut = traits.road_cut;
    mission.toll = traits.work_toll;
    mission.abilities = traits.abilities;
    mission.gather = gather(traits, rule.squad_max);
    mission.verdict = None;
    // Весь срок — туда, работа и домой; с базы это ровно `duration`.
    mission.span = there + mission.field.work_span + back;
    mission.drained = 0;
    mission.harmed = 0;
    mission.fame = 0;
    mission.got.clear();
}

/// Снять с отряда заказ (§12.498): `def` отпускается, чтобы заказ снова был
/// свободен для других (§12.59).
pub(crate) fn drop_order(field: &mut Field, mission: &mut Mission) {
    field.work = 0;
    field.work_span = 0;
    field.back = false;
    mission.def = NO_ORDER;
    mission.site = None;
    mission.spot = None;
    mission.workers.clear();
    mission.verdict = None;
    mission.span = 0;
    mission.drained = 0;
    mission.harmed = 0;
    mission.fame = 0;
    mission.got.clear();
}

/// Взять с отряда плату заказа к этому тику работы (§12.369, §12.507): `toll`
/// бодрости и раны по прогнозу исхода — долей сделанного; сколько уже взято,
/// помнит вылазка, и снимается только разница. Прогноз умеет улучшиться —
/// тогда лишнее снятое здоровье возвращается. Работы на месте нет (`work: 0`)
/// — плата приходит целиком.
fn pay_work(
    ctx: &FieldCtx,
    field: &Field,
    mission: &mut Mission,
    rule: &MissionRule,
    out: Outcome,
    hands: &[Entity],
    crew: &mut CrewQuery,
) {
    let part = |whole: i32| match field.work_span {
        0 => whole,
        span => whole * (span - field.work) / span,
    };
    let drain = part(rule.toll);
    let harm = part(rule.harm * (100 - out.share) / 100);
    for &cat_e in hands {
        if let Ok((.., energy, _, health, _, _, _)) = crew.get_mut(cat_e) {
            if let Some(mut energy) = energy {
                energy.0 = (energy.0 - (drain - mission.drained)).max(0);
            }
            if let Some(mut health) = health {
                health.0 =
                    (health.0 - (harm - mission.harmed)).clamp(0, ctx.hurts.max.max(health.0));
            }
        }
    }
    mission.drained = drain;
    mission.harmed = harm;
}

/// Один тик отряда снаружи (§12.498).
///
/// Плата — **по времени**: ходьба и стояние стоят обычных ставок бодрости
/// (`walk`, `idle`, вдвое дороже на пустой желудок, как дома — `tire`), работа
/// на месте — платы заказа `toll`, разложенной по тикам работы, раны — по
/// прогнозу исхода, как у обычной вылазки (§12.369). Голод тикает сам
/// (`hunger`, §12.370).
///
/// **Запас кончился — отряд поворачивает домой сам**: каждый тик ядро
/// спрашивает `field_lack` у каждого кота, хватит ли ему дойти до базы от
/// точки, где отряд стоит (`field_way`, §12.514), а у работающего — ещё и
/// доработать. Не хватает одному — домой идут все: отряд не делится.
pub(crate) fn field_step(
    ctx: FieldCtx,
    mut field: Field,
    mission: &mut Mission,
    rule: Option<&MissionRule>,
    out: Option<Outcome>,
    cats: &[Entity],
    // Кто работает на заказе (§12.522); без заказа — все.
    hands: &[Entity],
    crew: &mut CrewQuery,
    // Брошенная от усталости работа (§12.546): исполняет зовущий, у него шкалы.
    quit: &mut Option<Quit>,
    earned: &mut Earned,
) -> FieldStep {
    // Шаг по гексу со срезом троп (§12.514): «Знание троп» знает кот отряда,
    // и по тропам идёт весь отряд — снаружи так же, как с базы (`travel`).
    let cut = crew_traits(
        ctx.items,
        ctx.perks,
        cats.iter()
            .filter_map(|&e| crew.get(e).ok())
            .map(|(.., gear, _, _, _, (perks, ..))| (perks, gear)),
    )
    .road_cut;
    let pace = hex_len(ctx.rules.step(), cut);
    // Рюкзак — первым (§12.499): поел и перевязался до платы этого тика.
    for &cat_e in cats {
        if let Ok((.., health, _, _, (_, fed, Some(mut pack)))) = crew.get_mut(cat_e) {
            use_pack(
                ctx.items,
                ctx.food,
                ctx.hurts,
                &mut pack,
                fed.map(|f| f.into_inner()),
                health.map(|h| h.into_inner()),
            );
        }
    }
    // Привал (§12.499): уставший со спальником останавливает отряд, и все со
    // спальником спят до его потолка; остальные стоят. Ни шагов, ни работы.
    if ctx.needs.max > 0 && !field.camp {
        field.camp = cats.iter().any(|&e| {
            crew.get(e)
                .is_ok_and(|(.., energy, _, _, _, _, (_, _, pack))| {
                    pack.is_some_and(|p| p.0.iter().any(|&(i, _)| ctx.items.camp_of(i).is_some()))
                        && energy.is_some_and(|en| en.0 <= ctx.needs.tired)
                })
        });
    }
    if field.camp {
        let mut rested = true;
        for &cat_e in cats {
            let Ok((.., energy, _, _, stats, _, (_, fed, pack))) = crew.get_mut(cat_e) else {
                continue;
            };
            let Some(mut energy) = energy else { continue };
            let bag = pack.and_then(|p| p.0.iter().find_map(|&(i, _)| ctx.items.camp_of(i)));
            match bag {
                Some((rate, wake)) => {
                    let ceiling = match wake > 0 {
                        true => wake.min(ctx.needs.max),
                        false => ctx.needs.max,
                    };
                    if energy.0 < ceiling {
                        energy.0 = (energy.0 + rate.max(1)).min(ceiling);
                    }
                    rested &= energy.0 >= ceiling;
                }
                None => {
                    let rate = idle_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref());
                    energy.0 = (energy.0 - rate).max(0);
                }
            }
        }
        if rested {
            field.camp = false;
        }
    } else if field.goal == Goal::Work && !field.moving() {
        // Ждущие рядом (§12.522) за тик работы платят простоем.
        for &cat_e in cats.iter().filter(|e| !hands.contains(e)) {
            if let Ok((.., energy, _, _, stats, _, (_, fed, _))) = crew.get_mut(cat_e)
                && let Some(mut energy) = energy
            {
                let rate = idle_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref());
                energy.0 = (energy.0 - rate).max(0);
            }
        }
        field.work = (field.work - 1).max(0);
        if let (Some(rule), Some(out)) = (rule, out) {
            pay_work(&ctx, &field, mission, rule, out, hands, crew);
            // Известность заказа по кускам растёт с работой (§12.547).
            if rule.partial {
                let whole =
                    order_fame(ctx.items, frozen(mission), rule, ctx.portion) * out.share / 100;
                let done = field.work_span - field.work;
                let now = mission.fame.max(whole * done / field.work_span.max(1));
                // Наружу — прибавкой: автоповорот ниже снимет заказ вместе со счётом.
                earned.fame = now - mission.fame;
                mission.fame = now;
                // И добыча: собранное — сразу в рюкзаки (§12.548).
                let done = (done, field.work_span);
                earned.loot = collect(ctx.items, mission, ctx.portion, out.share, done);
                for &(item, n) in &earned.loot {
                    field.carry(item, n);
                }
            }
        }
        if field.work == 0 {
            return FieldStep::Settle(field);
        }
    } else {
        let toil = if field.moving() {
            crate::needs::Toil::Walking
        } else {
            crate::needs::Toil::Idle
        };
        for &cat_e in cats {
            if let Ok((.., energy, _, _, stats, _, (_, fed, _))) = crew.get_mut(cat_e)
                && let Some(mut energy) = energy
            {
                let rate = match toil {
                    crate::needs::Toil::Walking => {
                        road_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref())
                    }
                    _ => idle_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref()),
                };
                energy.0 = (energy.0 - rate).max(0);
            }
        }
        if field.moving() {
            advance(&ctx.sites.2, &mut field, pace);
            // Связь режет дорогу (§12.277, §12.514): по очку `covered` на
            // процент, сотня — лишний тик пути даром, без платы бодростью, как
            // у вылазки с базы. Стоящему эфир ничего не копит.
            mission.covered += ctx.boost;
            while mission.covered >= 100 && field.moving() {
                advance(&ctx.sites.2, &mut field, pace);
                mission.covered -= 100;
                mission.saved += 1;
            }
        }
        mission.covered = mission.covered.min(100);
        if !field.moving() {
            mission.covered = 0;
        }
        // Пришли к заказу — начинаем работу. Цель зачистки могла погаснуть,
        // пока шли (её выжег сосед): делать здесь нечего, и отряд идёт домой,
        // если так велено, иначе стоит на гексе.
        if field.goal == Goal::Work && !field.moving() {
            let live = rule.is_some_and(|r| match (r.cleanses, mission.spot) {
                (_, Some(spot)) if r.hunts => {
                    crate::lairs::lair_is_open(ctx.lairs, ctx.blights, spot)
                }
                (Some(kind), Some(spot)) => ctx.blights.at(spot).is_some_and(|b| b.def == kind),
                _ => true,
            });
            if !live {
                if field.back {
                    turn_home(&mut field, mission, ctx.sites, pace);
                } else {
                    field.goal = Goal::Stand;
                    drop_order(&mut field, mission);
                }
            } else if field.work_span > 0 {
                field.work = field.work_span;
            } else {
                if let (Some(rule), Some(out)) = (rule, out) {
                    pay_work(&ctx, &field, mission, rule, out, hands, crew);
                }
                return FieldStep::Settle(field);
            }
        }
    }

    // Точка невозврата: дойти до базы (и доработать начатое) хватит не всем.
    // Дорога домой — от точки на ребре (`field_way`, §12.514): она меняется
    // на тик за тик, без скачка на целый шаг у нового гекса, поэтому шага
    // запаса нет — автоповорот ровно там, где кончается запас, и ворота
    // приказа спрашивают ту же дорогу.
    if field.goal != Goal::Home {
        let back = field_way(&ctx.sites.2, pace, &field, ctx.sites.1, 0).1;
        let (stay, toll) = match (field.goal, rule) {
            (Goal::Work, Some(rule)) if field.work > 0 => {
                (field.work, (rule.toll - mission.drained).max(0))
            }
            _ => (0, 0),
        };
        let short = cats.iter().any(|&e| {
            crew.get(e)
                .is_ok_and(|(.., energy, _, health, stats, _, (_, fed, pack))| {
                    // Раны начатой работы не срывают (§12.530): исход, а с
                    // ним и плен (§12.40), считается на её конце.
                    let health = health.filter(|_| !field.back && !field.working());
                    // Вылазку с базы держит только бодрость — то же, что
                    // меряла заявка (`readiness`): сытости она не спрашивает,
                    // и база без еды обязана мочь за едой сходить.
                    let fed = fed.filter(|_| !field.back);
                    let cat = stamina_of(
                        ctx.needs, ctx.food, ctx.items, ctx.stats, energy, health, stats, fed, pack,
                    );
                    let toll = stay_toll(hands.contains(&e), toll, cat.idle, stay);
                    !field_lack(ctx.needs, ctx.hurts, cat, back, back + stay, toll).is_empty()
                })
        });
        if short {
            // Отработанное — с собой и тут (§12.545): заказ бросает не игрок,
            // а запас, но место то же.
            if let (Some(rule), Some(out)) = (rule, out) {
                *quit = quit_work(mission, &field, rule, out, false);
            }
            turn_home(&mut field, mission, ctx.sites, pace);
            field.turned = true;
        }
    }
    if field.goal == Goal::Home && !field.moving() && field.at == ctx.sites.1 {
        return FieldStep::Home(field);
    }
    FieldStep::Go(field)
}

/// Шкалы кота для запаса хода (§12.498): одно место на полевой шаг и снимок.
pub(crate) fn stamina_of(
    needs: &NeedRules,
    food: &FoodRules,
    items: &ItemRules,
    rules: &StatRules,
    energy: Option<&Energy>,
    health: Option<&Health>,
    cat: Option<&Stats>,
    fed: Option<&Fed>,
    pack: Option<&Pack>,
) -> Stamina {
    let mut st = Stamina {
        energy: energy.map(|e| e.0),
        fed: fed.map(|f| f.0),
        health: health.map(|h| h.0),
        walk: crate::needs::tire_rate(needs, rules, cat, crate::needs::Toil::Walking),
        idle: crate::needs::tire_rate(needs, rules, cat, crate::needs::Toil::Idle),
        meals: 0,
        patch: 0,
        camp: None,
    };
    // Рюкзак (§12.499) — тем же разбором, каким его тратит `use_pack`.
    for &(item, n) in pack.map_or(&[][..], |p| &p.0[..]) {
        let meal = items.meal_of(item);
        if meal > 0 {
            // Паёк съедают на пороге: сверх полной он не насыщает.
            let room = match food.max > 0 {
                true => (food.max - food.hungry).max(0),
                false => meal,
            };
            st.meals += meal.min(room) * n;
        }
        st.patch += items.patch_of(item) * n;
        if let Some(camp) = items.camp_of(item) {
            st.camp = Some(camp);
        }
    }
    st
}

/// Потратить рюкзак по порогам (§12.499): голодный съедает паёк, выбывающий
/// по ранам — аптечку. По штуке за тик, первой по палитре. Одно место на всё
/// поле; запас хода считает его `stamina_of`.
pub(crate) fn use_pack(
    items: &ItemRules,
    food: &FoodRules,
    hurts: &HealthRules,
    pack: &mut Pack,
    fed: Option<&mut Fed>,
    health: Option<&mut Health>,
) {
    if let Some(fed) = fed
        && food.max > 0
        && fed.0 < food.hungry
        && let Some(&(item, _)) = pack.0.iter().find(|&&(i, _)| items.meal_of(i) > 0)
    {
        fed.0 = (fed.0 + items.meal_of(item)).min(food.max);
        pack.take(item, 1);
    }
    if let Some(health) = health
        && hurts.max > 0
        && health.0 <= hurts.hurt
        && let Some(&(item, _)) = pack.0.iter().find(|&&(i, _)| items.patch_of(i) > 0)
    {
        health.0 = (health.0 + items.patch_of(item)).min(hurts.max);
        pack.take(item, 1);
    }
}

/// Отряд вошёл в шлюз (§12.244, §12.498): пленные, которых вели, — домой,
/// отряд распущен, заросший вход прорублен (§12.497), добыча — кучей на шлюз.
fn homecoming(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    blights: &mut Blights,
    blight_rules: &BlightRules,
    site_rules: &SiteRules,
    captives: &Query<Entity, With<Captive>>,
    cats: &[Entity],
    gate: (i32, i32),
    loot: &[(usize, i32)],
    rescued: bool,
) {
    // Успешное спасение возвращает **всех**, кого нашли (§12.40).
    if rescued {
        for cat_e in captives {
            commands
                .entity(cat_e)
                .remove::<(Away, Captive)>()
                .insert(Position {
                    x: gate.0,
                    y: gate.1,
                });
        }
    }
    for &cat_e in cats {
        commands.entity(cat_e).remove::<(Away, Squad)>();
    }
    // Вход зарос, пока отряд был в поле (§12.497): домой они прорубаются —
    // вход выжжен на круг роста, как после «Расчистить вход». Исход вылазки
    // тут ни при чём: не пробиться домой значило бы бросить отряд снаружи.
    if let Some(b) = blights.at(site_rules.1) {
        let ward = blight_rules.0.get(b.def).map_or(0, |r| r.grows);
        blights.scorch(site_rules.1, ward);
    }
    // Добыча ложится кучей на шлюз; развозит её обычная уборка (§12.16).
    for &(item, got) in loot {
        if got > 0 {
            spill(commands, stacks, gate, item, got);
        }
    }
}
