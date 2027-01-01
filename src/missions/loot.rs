//! Добыча и известность: порция, сбор по кускам, запасы мест и брошенная работа.

use bevy_ecs::prelude::*;

use crate::components::*;

use super::crew::Crew;
use super::haul::{Grab, bulk, haul_of, pack_first, pack_load, part_of, reaped};
use super::route::{hex_len, trip_left};
use super::time::gather;
use super::verdict::Outcome;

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
pub(crate) fn frozen(mission: &Mission) -> Crew {
    Crew {
        road_cut: 0,
        work_toll: mission.toll,
        abilities: mission.abilities,
        toll_grants: 0,
        collectors: mission.gather,
        paws: 100,
        sweep: false,
        load: mission.load,
        stint: mission.stint,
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
    let (n, full) = bulk(items, crew, rule, portion);
    // Ноша мелкая (§12.650), и округление вниз съедало бы треть известности за ходку.
    let up = if rule.hauled.is_some() { full - 1 } else { 0 };
    (rule.fame * n + up) / full
}

/// Что отряд принесёт с заказа при полной доле (§12.588).
pub(crate) struct OrderTake {
    pub(crate) loot: Vec<(usize, i32)>,
    /// Сколько причитается с этим исходом там, где ношу набирают по порядку (§12.662);
    /// `loot` тогда — сколько из этого унесут, доля исхода уже вычтена. Иначе пусто.
    pub(crate) offer: Vec<(usize, i32)>,
    /// То же на глаз (§12.698); `None` — здесь всё называют числом.
    pub(crate) haul: Option<Grab>,
    /// Что игрок велел взять первым.
    pub(crate) first: Option<usize>,
    pub(crate) fame: i32,
    /// Доля запаса образцов в процентах (`gather`).
    pub(crate) gather: i32,
    /// Надбавка срока за сбор; ноль — собирать нечем.
    pub(crate) samples: i32,
}

/// Одно выражение на прогноз группы дома и отряда снаружи (инвариант 14).
/// `crew` — уже `fielded` под этот заказ, `portion` — что лежит на месте; `reap` — доля
/// исхода, `first` — что взять первым (§12.662), `rest` — что на месте никому не обещано.
pub(crate) fn order_take(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    portion: &[(usize, i32)],
    rest: &[(usize, i32)],
    reap: i32,
    first: Option<usize>,
) -> OrderTake {
    let (loot, offer) = trip_loot(items, crew, rule, portion, reap, first);
    let took = |item: usize| loot.iter().find(|l| l.0 == item).map_or(0, |l| l.1);
    let left: Vec<_> = (rest.iter())
        .map(|&(item, n)| (item, (n - took(item)).max(0)))
        .collect();
    OrderTake {
        haul: haul_of(rule, crew, (&loot, &offer), &left, reap),
        loot,
        offer,
        first,
        fame: order_fame(items, crew, rule, portion),
        gather: gather(crew, rule.squad_max),
        samples: crew.work_toll,
    }
}

/// Добыча прогноза и то, что причитается (`OrderTake::loot`, `OrderTake::offer`). Там, где
/// меряют ношу, доля `reap` из добычи уже вычтена; у прочих её вычитает вид.
pub(crate) fn trip_loot(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    portion: &[(usize, i32)],
    reap: i32,
    first: Option<usize>,
) -> (Vec<(usize, i32)>, Vec<(usize, i32)>) {
    let full: Vec<_> = (portion.iter())
        .map(|&(i, n)| (i, loot_count(items, crew, i, n, rule.squad_max)))
        .collect();
    if rule.packs.is_empty() || crew.load.is_none() {
        let loot = match rule.hauled {
            Some(_) => full
                .iter()
                .map(|&(i, n)| (i, part_of(rule, n, reap)))
                .collect(),
            None => full,
        };
        return (loot, Vec::new());
    }
    let offer: Vec<_> = full.iter().map(|&(i, n)| (i, n * reap / 100)).collect();
    (pack_first(rule, first, crew.load, &offer), offer)
}

/// Добыча вылазки в штуках: доля исхода `share` от порции `portion`
/// (`Reserves::portion`, §12.546) и часть сделанной работы `done` (сделано, всего). Приборы — замороженные приказом.
/// Одно выражение на конец работы и на брошенную работу (§12.545).
fn mission_loot(
    items: &ItemRules,
    mission: &Mission,
    rule: &MissionRule,
    portion: &[(usize, i32)],
    share: i32,
    done: (i32, i32),
) -> Vec<(usize, i32)> {
    let traits = frozen(mission);
    let due: Vec<_> = portion
        .iter()
        .map(|&(item, count)| {
            let whole = part_of(rule, loot_count(items, traits, item, count, 0), share);
            (item, whole * done.0 / done.1.max(1))
        })
        .collect();
    pack_first(rule, mission.first, mission.load, &due)
        .into_iter()
        .filter(|&(_, n)| n > 0)
        .collect()
}

/// Собранное к этому тику работы (§12.548): прибавка к тому, что отряд уже взял
/// на этом заказе (`Mission::got`). Не влезло — осталось на месте (§12.662).
pub(super) fn collect(
    items: &ItemRules,
    mission: &mut Mission,
    rule: &MissionRule,
    portion: &[(usize, i32)],
    share: i32,
    done: (i32, i32),
) -> Vec<(usize, i32)> {
    let mut fresh = Vec::new();
    for (item, n) in mission_loot(items, mission, rule, portion, share, done) {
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
    pub(super) fame: i32,
    pub(super) loot: Vec<(usize, i32)>,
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
    let share = if out.failed { 0 } else { reaped(rule, out) };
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
///
/// `at` — место, `rule` — заказ глазами цели, `stock` — что там лежит.
pub(crate) fn claims<'a>(
    at: Pitch,
    rule: &MissionRule,
    turn: usize,
    stock: Stock,
    items: &ItemRules,
    pace: i32,
    sites: &SiteRules,
    missions: impl Iterator<Item = &'a Mission>,
) -> Claims {
    let mut queue: Vec<(i32, (i32, i32), &Mission)> = missions
        .filter(|m| m.pitch() == at && !m.done())
        .map(|m| {
            let since = match m.gone {
                // Ожидание у прохода (§12.650) — тоже время в деле, иначе очередь
                // переставлялась бы, пока первый стоит.
                true => m.span - trip_left(m, hex_len(pace, m.cut), sites) + m.field.waited,
                false => i32::MIN,
            };
            (since, m.key(), m)
        })
        .collect();
    queue.sort_unstable_by_key(|&(since, key, _)| (std::cmp::Reverse(since), key));
    let mut rest = stock.0;
    let mut shares = Vec::new();
    for (_, key, m) in queue {
        // Ношей меряют и тех, кто ещё собирается: она у них по нынешнему составу.
        let limit = m.load.filter(|_| rule.reserve > 0);
        let mut portion = match limit {
            Some(load) => {
                let there: Vec<_> = rest
                    .iter()
                    .map(|&(item, left)| {
                        let got = m.got.iter().find(|g| g.0 == item).map_or(0, |g| g.1);
                        (item, left + got)
                    })
                    .collect();
                pack_load(items, frozen(m), rule, &there, load)
            }
            None => rule.loot_for(turn).to_vec(),
        };
        for (item, left) in &mut rest {
            let got = m.got.iter().find(|g| g.0 == *item).map_or(0, |g| g.1);
            for p in portion.iter_mut().filter(|p| p.0 == *item) {
                p.1 = p.1.min(*left + got);
                // Без прибора образцы не унести — они достанутся следующему.
                // До ухода приборы не посчитаны: держим всё.
                let takes = match m.gone || limit.is_some() {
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
    place_rules: Res<PlaceRules>,
    items: Res<ItemRules>,
    mut reserves: ResMut<Reserves>,
    mut places: ResMut<MapPlaces>,
    missions: Query<&Mission>,
) {
    crate::places::sweep_places(&place_rules, &rules, &mut places, &items);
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
