//! Логова рейдеров на карте штаба (§12.552).
//!
//! Соседи очагов (`sites`) по карте, но вопрос у них обратный: заражение
//! спрашивает «успею ли потушить», рейдеры — «бить сейчас или дать разжиреть».
//! Отсюда и вся разница:
//!   * логово — **точка**: один гекс, участков оно не закрывает;
//!   * **ступени** (`LairRank`) поднимают и опасность, и добычу;
//!   * новый дозор высылает **только** логово предельной ступени, а садится он
//!     на стоянку, где отрядов дольше всего не было (`next_camp`);
//!   * севшее логово игроку **не раскрыто** (`Lair::known`): заказа на него нет,
//!     пока рядом не пройдёт отряд, не подскажет заказчик или оно не дорастёт
//!     до предела.
//!
//! Рандома нет (§11): место выводится из маршрутов самого игрока.

use std::borrow::Cow;

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::hex::{Hex, hex_distance};
use crate::map::BaseMap;

/// Заказ глазами ступени логова: опасность, добыча, известность и доверие у
/// него — ступени, остальное — своё. Одно выражение на исход, прогноз и снимок
/// (инвариант 14). У жилы (§12.620) вместо ступени — порода. Цели нет или ступень
/// неизвестна — заказ как есть.
pub(crate) fn ranked<'a>(
    rule: &'a MissionRule,
    rules: &LairRules,
    rank: Option<i32>,
) -> Cow<'a, MissionRule> {
    let ranks = match rule.hunts {
        true => &rules.ranks,
        false => &rule.veins,
    };
    let found = rank.and_then(|r| ranks.get(usize::try_from(r - 1).ok()?));
    match found {
        Some(rank) => {
            let mut out = rule.clone();
            out.danger = rank.danger;
            out.loot = rank.loot.clone();
            out.fame = rank.fame;
            out.standing = rank.standing;
            Cow::Owned(out)
        }
        None => Cow::Borrowed(rule),
    }
}

/// Ступень того, что стоит на гексе-цели этого заказа: у логова — его ступень,
/// у жилы — порода (§12.620), от единицы.
pub(crate) fn rank_of(
    rule: &MissionRule,
    lairs: &Lairs,
    veins: &Veins,
    spot: Option<Hex>,
) -> Option<i32> {
    match rule.hunts {
        true => lairs.rank_at(spot),
        false if rule.digs() => veins.rank_at(spot),
        false => None,
    }
}

/// Ступень цели, к которой идёт вылазка: до конца работы — нынешняя, дальше
/// та, с которой её взяли (`Mission::rank`). Одно выражение на `run_missions`
/// и снимок.
pub(crate) fn mission_rank(
    m: &Mission,
    rule: Option<&MissionRule>,
    lairs: &Lairs,
    veins: &Veins,
) -> i32 {
    match m.verdict {
        Some(_) => m.rank,
        None => rule
            .and_then(|r| rank_of(r, lairs, veins, m.spot))
            .unwrap_or(m.rank),
    }
}

/// Можно ли взять логово на этом гексе: оно есть, раскрыто и не под очагом —
/// заражённое замирает вместе с заказом.
pub(crate) fn lair_is_open(lairs: &Lairs, blights: &Blights, at: Hex) -> bool {
    lairs.at(at).is_some_and(|l| l.known) && blights.at(at).is_none()
}

/// Логова, которые можно взять, — **от слабого к сильному**, при равенстве по
/// порядку гексов. Первое берёт заявка без названной цели, то есть правило
/// автовылазки: сильнейшее держало бы его дома, пока рядом стоит посильный дозор.
pub(crate) fn open_lairs(lairs: &Lairs, blights: &Blights) -> Vec<Hex> {
    let mut found: Vec<(i32, Hex)> = lairs
        .cells
        .iter()
        .filter(|l| lair_is_open(lairs, blights, l.at))
        .map(|l| (l.rank, l.at))
        .collect();
    found.sort_unstable();
    found.into_iter().map(|(_, at)| at).collect()
}

/// Куда сядет следующий дозор: свободная и не заражённая стоянка, где отрядов
/// дольше всего не было; при равенстве — первая по списку рулсета. `None` —
/// садиться некуда.
pub(crate) fn next_camp(rules: &LairRules, lairs: &Lairs, blights: &Blights) -> Option<Hex> {
    rules
        .camps
        .iter()
        .enumerate()
        .filter(|&(_, &at)| lairs.at(at).is_none() && blights.at(at).is_none())
        .min_by_key(|&(i, _)| (lairs.visits.get(i).copied().unwrap_or(0), i))
        .map(|(_, &at)| at)
}

/// Через сколько тиков логово сделает следующий шаг: вырастет или, доросшее до
/// предела, вышлет дозор. `None` — часы стоят: логово заражено, заказ ещё не
/// открыт или высылать некуда.
pub(crate) fn lair_step_in(
    rules: &LairRules,
    lairs: &Lairs,
    blights: &Blights,
    lair: &Lair,
) -> Option<u64> {
    if !lairs.awake || blights.at(lair.at).is_some() {
        return None;
    }
    if lair.rank < rules.top() {
        return (rules.grows > 0).then(|| rules.grows.saturating_sub(lair.age));
    }
    let room = lairs.cells.len() < rules.max && next_camp(rules, lairs, blights).is_some();
    (rules.sends > 0 && room).then(|| rules.sends.saturating_sub(lair.age).max(lairs.lull))
}

/// Растит логова, рассаживает дозоры и раскрывает найденное.
///
/// Стоит сразу за `grow_blights`: севший в этот тик очаг уже держит логово под
/// собой. Обход — по порядку гексов, и двое созревших разом делят стоянки и
/// предел по нему (§11).
pub(crate) fn grow_lairs(
    rules: Res<LairRules>,
    orders: Res<MissionRules>,
    time: Res<SimTime>,
    fame: Res<Fame>,
    techs: Res<Techs>,
    map: Res<BaseMap>,
    raids: Res<Raids>,
    standing: Res<Standing>,
    blights: Res<Blights>,
    missions: Query<&Mission>,
    mut lairs: ResMut<Lairs>,
) {
    let Some(order) = orders.0.get(rules.order).filter(|r| r.hunts) else {
        return;
    };
    // Отряды снаружи: где прошли — там и посмотрели.
    let scouts: Vec<Hex> = missions
        .iter()
        .filter(|m| m.gone)
        .map(|m| m.field.at)
        .collect();
    let near = |at: Hex| scouts.iter().any(|&s| hex_distance(s, at) <= 1);
    lairs.visits.resize(rules.camps.len(), 0);
    for (i, &at) in rules.camps.iter().enumerate() {
        if near(at) {
            lairs.visits[i] = time.tick;
        }
    }
    // Часы пускает открывшийся заказ: расти они с начала партии — игрок впервые
    // увидел бы уже предельную ступень.
    lairs.awake = lairs.awake || order.unlocked(fame.0, &techs, &map, &raids);
    if !lairs.awake {
        return;
    }
    lairs.lull = lairs.lull.saturating_sub(1);

    let top = rules.top();
    let sites: Vec<Hex> = lairs.cells.iter().map(|l| l.at).collect();
    for at in sites {
        // Работают на нём или накрыл очаг — логово замерло.
        let busy = missions
            .iter()
            .any(|m| m.def == rules.order && m.spot == Some(at) && m.field.working());
        if busy || blights.at(at).is_some() {
            continue;
        }
        let Some(lair) = lairs.at_mut(at) else {
            continue;
        };
        if lair.rank < top {
            if rules.grows == 0 {
                continue;
            }
            lair.age += 1;
            if lair.age >= rules.grows {
                lair.age = 0;
                lair.rank += 1;
            }
            continue;
        }
        if rules.sends == 0 {
            continue;
        }
        // Предельная ступень копит срок до высылки и ждёт на пороге, пока не
        // выйдет затишье, не освободится место или стоянка.
        lair.age = (lair.age + 1).min(rules.sends);
        if lair.age < rules.sends || lairs.lull > 0 || lairs.cells.len() >= rules.max {
            continue;
        }
        if let Some(camp) = next_camp(&rules, &lairs, &blights) {
            lairs.settle(camp, 1, time.tick, false);
            if let Some(lair) = lairs.at_mut(at) {
                lair.age = 0;
            }
        }
    }
    // Логов не осталось вовсе — после затишья дозор приходит сам: карта не
    // пустеет навсегда, даже если до предела никто не дорос.
    if lairs.cells.is_empty()
        && lairs.lull == 0
        && rules.max > 0
        && let Some(camp) = next_camp(&rules, &lairs, &blights)
    {
        lairs.settle(camp, 1, time.tick, false);
    }

    // Раскрыть: прошёл отряд, подсказал заказчик или уже не спрятать.
    let tipped = rules.tips > 0
        && order
            .patron
            .is_some_and(|f| standing.value_of(f) >= rules.tips);
    for lair in lairs.cells.iter_mut().filter(|l| !l.known) {
        lair.by = if near(lair.at) {
            Some(Found::Squad)
        } else if lair.rank >= top {
            Some(Found::Grown)
        } else {
            tipped.then_some(Found::Patron)
        };
        lair.known = lair.by.is_some();
    }
}

/// Где встанет отряд, посланный на гекс `to` по пути `way` (концы включительно):
/// у логова — на последнем гексе перед ним (§12.554), иначе на самом гексе. В
/// логове отряд бывает, только когда его берёт, а разведке довольно соседнего.
/// Пока часы логов стоят, карта о рейдерах молчит — молчит и приказ.
pub(crate) fn stand_off(lairs: &Lairs, way: &[Hex], to: Hex) -> Hex {
    if !lairs.awake || lairs.at(to).is_none() {
        return to;
    }
    way.iter().rev().find(|&&h| h != to).copied().unwrap_or(to)
}

/// Итог работы на логове: полная доля снимает его, неполная сбивает ступень —
/// то же чтение доли, что у очага (§12.206). После предельной ступени и после
/// последнего логова на карте — затишье.
pub(crate) fn strike(rules: &LairRules, lairs: &mut Lairs, at: Hex, share: i32) {
    if share < 100 {
        if let Some(lair) = lairs.at_mut(at) {
            lair.rank = (lair.rank - 1).max(1);
            lair.age = 0;
        }
        return;
    }
    let Some(lair) = lairs.at(at) else {
        return;
    };
    let camp = lair.rank >= rules.top();
    lairs.cells.retain(|l| l.at != at);
    if camp || lairs.cells.is_empty() {
        lairs.lull = rules.lull;
    }
}
