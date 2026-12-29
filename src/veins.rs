//! Жилы серебра, золота и платины на карте штаба (§12.620).
//!
//! Место и порода — от сида партии (§12.619), и игрок видит их до того, как решит
//! идти. Дальше кубика нет: опасность и добыча у породы свои, исход считает
//! общий `outcome`.
//!
//! Соседи логов по карте, но проще их: жила не растёт, не прячется и никого не
//! высылает. Нетронутая лежит, сколько угодно, — срок наказывал бы за занятость.

use bevy_ecs::prelude::*;

use crate::chance::pick;
use crate::components::*;
use crate::hex::{Hex, board, hex_distance};
use crate::map::BaseMap;

/// Можно ли взять жилу на этом гексе: она есть и не под очагом.
pub(crate) fn vein_is_open(veins: &Veins, blights: &Blights, at: Hex) -> bool {
    veins.at(at).is_some() && blights.at(at).is_none()
}

/// Жилы, которые можно взять, — по породе, то есть от безопасной к опасной.
/// Первую берёт заявка без названной цели.
pub(crate) fn open_veins(veins: &Veins, blights: &Blights) -> Vec<Hex> {
    let mut found: Vec<(usize, Hex)> = veins
        .cells
        .iter()
        .filter(|v| vein_is_open(veins, blights, v.at))
        .map(|v| (v.kind, v.at))
        .collect();
    found.sort_unstable();
    found.into_iter().map(|(_, at)| at).collect()
}

/// Жила номер `veins.born`: порода из тех, каких на карте нет, и свободный гекс её
/// кольца. Первая за партию — всегда первой породы: начинают с той, что по силам.
/// `None` — лечь некуда.
pub(crate) fn next_vein(
    seed: Seed,
    rules: &VeinRules,
    veins: &Veins,
    sites: &SiteRules,
    camps: &[Hex],
    blights: &Blights,
) -> Option<Vein> {
    let n = veins.born;
    let free: Vec<(usize, &VeinKind)> = rules
        .kinds
        .iter()
        .enumerate()
        .filter(|(i, _)| veins.cells.iter().all(|v| v.kind != *i))
        .collect();
    let (kind, rule) = if n == 0 {
        *free.first()?
    } else {
        let total: u64 = free.iter().map(|(_, k)| k.weight).sum();
        if total == 0 {
            return None;
        }
        let mut left = pick(seed, "порода жилы", n, total);
        *free.iter().find(|(_, k)| {
            let hit = left < k.weight;
            left = left.saturating_sub(k.weight);
            hit
        })?
    };
    let [near, far] = rule.ring;
    let spots: Vec<Hex> = board(sites.1)
        .into_iter()
        .filter(|&h| {
            (near.max(1)..=far).contains(&hex_distance(sites.1, h))
                && sites.0.iter().all(|s| !s.road.contains(&h))
                && blights.at(h).is_none()
                // Не вплотную к соседям: подпись места лежит на гексах под ним.
                && (sites.0.iter().map(|s| s.at))
                    .chain(camps.iter().copied())
                    .chain(veins.cells.iter().map(|v| v.at))
                    .all(|at| hex_distance(at, h) > 1)
        })
        .collect();
    if spots.is_empty() {
        return None;
    }
    let at = spots[pick(seed, "место жилы", n, spots.len() as u64) as usize];
    Some(Vein { at, kind })
}

/// Кладёт на карту новые жилы, пока их меньше предела. Часы пускает открывшийся
/// заказ: до торгового поста металл некуда деть.
pub(crate) fn grow_veins(
    rules: Res<VeinRules>,
    orders: Res<MissionRules>,
    seed: Res<Seed>,
    fame: Res<Fame>,
    techs: Res<Techs>,
    map: Res<BaseMap>,
    raids: Res<Raids>,
    sites: Res<SiteRules>,
    camps: Res<LairRules>,
    blights: Res<Blights>,
    mut veins: ResMut<Veins>,
) {
    let Some(order) = orders.0.get(rules.order).filter(|r| r.digs()) else {
        return;
    };
    if veins.cells.len() >= rules.max || !order.unlocked(fame.0, &techs, &map, &raids) {
        return;
    }
    if veins.lull > 0 {
        veins.lull -= 1;
        return;
    }
    if let Some(vein) = next_vein(*seed, &rules, &veins, &sites, &camps.camps, &blights) {
        veins.cells.push(vein);
        veins.cells.sort_by_key(|v| v.at);
        veins.born += 1;
        veins.lull = rules.lull;
    }
}

/// Жилу выработали: с карты она уходит, до следующей — затишье.
pub(crate) fn dig_out(rules: &VeinRules, veins: &mut Veins, at: Hex) {
    if veins.at(at).is_some() {
        veins.cells.retain(|v| v.at != at);
        veins.lull = rules.lull;
    }
}
