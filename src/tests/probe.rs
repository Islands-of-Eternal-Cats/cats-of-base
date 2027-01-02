//! Замер геймдизайнера (§12.704): числа сходятся с миром, а мир его не замечает.

use super::{BUILD_TICKS, sim_from};
use crate::sim::Sim;
use crate::snapshot::{CatsProbe, LevelProbe};

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Каждый кот ровно в одной графе, и графа — та, что в его карточке.
#[test]
fn every_cat_is_counted_once_by_what_he_does() {
    let mut sim = sim_from(&["#####", "#a.b#", "#####"]);
    assert_eq!(
        sim.probe_row().cats,
        CatsProbe {
            idle: 2,
            ..Default::default()
        }
    );
    assert!(sim.add_blueprint(1, 2, 0));
    sim.tick_n(BUILD_TICKS / 2);
    let row = sim.probe_row();
    assert_eq!(
        row.cats,
        CatsProbe {
            work: 1,
            idle: 1,
            ..Default::default()
        }
    );
    assert_eq!(row.jobs, [("build", 1)]);
}

/// Шкала меряется в процентах полной; нет шкалы — нет и числа.
#[test]
fn levels_name_the_mean_and_the_worst_cat() {
    let mut sim = sim_from(&["#####", "#a.b#", "#####"]);
    assert_eq!(sim.probe_row().energy, None);
    sim.set_needs(1000, 0, 0);
    sim.set_energy("a", 200);
    assert_eq!(
        sim.probe_row().energy,
        Some(LevelProbe { mean: 60, min: 20 })
    );
}

/// Замер мир не меняет: партия с ним и без него одна и та же.
#[test]
fn probing_leaves_the_world_alone() {
    let mut plain = Sim::new(CORE).expect("рулсет");
    let mut probed = Sim::new(CORE).expect("рулсет");
    while !plain.settle_step(200) {}
    while !probed.settle_step(200) {
        let row = probed.probe_row();
        let c = &row.cats;
        let all = c.work + c.walk + c.rest + c.idle + c.away;
        assert!(all >= 1, "коты на месте");
        assert_eq!(row.stock.len(), probed.items.len());
    }
    assert_eq!(
        plain.save().expect("снимок"),
        probed.save().expect("снимок")
    );
    let row = probed.probe_row();
    assert!(row.raids.iter().any(|&n| n > 0), "заказ пролога в журнале");
    assert!(!row.goals.is_empty(), "и цели взяты");
}
