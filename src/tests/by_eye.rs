//! Остаток места на глаз (§12.698): слово вместо числа, и числа наружу не едут.

use super::field::{GATE, working_raid};
use super::lairs::{CAMPS, lair_world};
use super::*;
use crate::missions::{Grab, haul_of};

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

#[test]
fn a_word_covers_its_range_to_the_edge() {
    let rules = UnitRules {
        amounts: vec![4, 8, 20, 40],
        ..Default::default()
    };
    let words = [0, 1, 4, 5, 8, 9, 20, 21, 40, 41, 500].map(|n| rules.amount(n));
    assert_eq!(words, [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
}

/// Частое вперёд, и порядок держится, пока место разбирают: мерят его полным запасом.
#[test]
fn the_shipped_places_name_the_commonest_first() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    let def = sim.mission_index("junkyard").expect("свалка");
    let names = |sim: &mut Sim| -> Vec<String> {
        let left = sim.raid_gates(def).reserve.expect("запас").left;
        left.iter().map(|&i| sim.items[i].id.clone()).collect()
    };
    assert_eq!(names(&mut sim), ["scrap", "ration", "part", "sample"]);
    let scrap = sim.items.iter().position(|i| i.id == "scrap").expect("лом");
    let part = sim
        .items
        .iter()
        .position(|i| i.id == "part")
        .expect("деталь");
    let mut take = |rows: &[(usize, i32)]| {
        sim.world.resource_mut::<Reserves>().take(def, rows);
        names(&mut sim)
    };
    assert_eq!(take(&[(scrap, 119)]), ["scrap", "ration", "part", "sample"]);
    assert_eq!(
        take(&[(part, 10)]),
        ["scrap", "ration", "sample"],
        "кончилось"
    );
}

/// Границы — это ноша (§12.698): кот, кот в комбинезоне, пятеро таких и пятеро других.
/// Поменял `carry` или карманы комбинезона — поправь и `amounts`, иначе слово соврёт.
#[test]
fn the_shipped_amounts_measure_a_haul() {
    let sim = Sim::new(CORE).expect("рулсет");
    let rules = sim.world.resource::<UnitRules>();
    let suit = sim
        .items
        .iter()
        .find(|i| i.id == "suit")
        .expect("комбинезон");
    let (bare, dressed) = (rules.carry, rules.carry + suit.pockets);
    assert_eq!(rules.amounts, [bare, dressed, 5 * bare, 5 * dressed]);
}

/// Предел ноши называют числом, а «всё» — словом: иначе число и было бы остатком.
#[test]
fn a_haul_names_a_number_only_when_something_stays() {
    let (sim, near, _) = working_raid(true, 0);
    let mut rule = sim.world.resource::<MissionRules>().0[near].clone();
    rule.reserve = 2;
    let crew = |load, stint| crate::missions::Crew {
        load: Some(load),
        stint,
        ..Default::default()
    };
    let take =
        |crew, took, left, reap| haul_of(&rule, crew, (&[(0, took)], &[]), &[(0, left)], reap);
    let most = |most| Some(Grab { most, all: false });
    let all = Some(Grab { most: 0, all: true });
    assert_eq!(take(crew(8, None), 8, 12, 100), most(8), "полные лапы");
    assert_eq!(take(crew(8, Some(5)), 5, 12, 100), most(5), "бодрость");
    assert_eq!(take(crew(8, None), 6, 12, 70), most(6), "сила");
    assert_eq!(take(crew(8, None), 7, 0, 100), all, "лежало меньше ноши");
    assert_eq!(take(crew(8, None), 8, 0, 100), all, "ровно ноша");
    assert_eq!(take(crew(8, None), 0, 12, 0), most(0), "провал");
    rule.reserve = 0;
    assert_eq!(
        haul_of(&rule, crew(8, None), (&[(0, 8)], &[]), &[], 100),
        None,
        "без запаса добычу называют числом"
    );
}

/// У вылазки в пути числа нет, а собранное — своё, его считают до штуки.
#[test]
fn a_squad_on_the_job_counts_only_what_it_holds() {
    let (mut sim, near, _) = working_raid(true, 10);
    sim.set_reserve(near, 2, 0);
    let mut trip = sim.mission_snaps().remove(0);
    trip.blur();
    assert!(trip.haul.is_some() && trip.loot.is_empty());
    assert_eq!(trip.kept, [(0, 10)]);
    assert!(sim.field_home(GATE.0, GATE.1));
    let mut trip = sim.mission_snaps().remove(0);
    trip.blur();
    assert_eq!(trip.haul, None, "домой — обещать больше нечего");
    assert_eq!(trip.field.expect("в поле").carried, [(0, 10)]);
}

/// Логово видно так же, как его остаток (§12.662): словом и до боя.
#[test]
fn a_lair_is_seen_by_eye_too() {
    let (mut sim, m) = lair_world();
    sim.world.resource_mut::<MissionRules>().0[m].packs = vec![0];
    sim.world.resource_mut::<UnitRules>().amounts = vec![4, 8];
    sim.put_lair(CAMPS[0], 2, true);
    let (places, _) = sim.place_snaps(0);
    let lies = places[0].reserve.as_ref().expect("логово");
    assert_eq!((lies.left.clone(), lies.size), (vec![0], 2));
}

/// Ни один прогноз места «на глаз» не выдаёт счёт, а плата каравана остаётся числом.
#[test]
fn the_shipped_snapshot_never_tells_the_count() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    sim.without_timeline();
    let rules = sim.world.resource::<MissionRules>().0.clone();
    let convoy = sim.mission_index("convoy").expect("караван");
    let mut node = sim.outskirts_snap();
    node.blur();
    assert!(rules.iter().any(|r| r.by_eye()));
    for (def, (rule, o)) in rules.iter().zip(&node.orders).enumerate() {
        assert_eq!(o.cast.haul.is_some(), rule.by_eye(), "заказ {def}");
        if rule.by_eye() {
            assert!(
                o.cast.loot.is_empty() && o.cast.offer.is_empty(),
                "заказ {def}"
            );
            assert!(o.loot_next.is_empty(), "заказ {def}");
        }
    }
    assert!(!node.orders[convoy].cast.loot.is_empty());
}
