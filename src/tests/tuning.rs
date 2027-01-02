//! Ползунки геймдизайнера (§12.705–§12.707): правка на ходу действует сразу и целиком.

use super::{BUILD_TICKS, opened, sim_from};
use crate::components::*;
use crate::sim::Sim;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

fn set(name: &str, n: i32) -> (String, i32) {
    (name.to_string(), n)
}

fn knob(sim: &Sim, name: &str) -> i32 {
    (sim.tuning().iter().find(|k| k.0 == name)).expect(name).1
}

/// Каждое поле разделов — ползунок, и двигает он именно его.
#[test]
fn every_number_of_the_sections_is_a_knob() {
    let yaml: serde_yaml::Value = serde_yaml::from_str(CORE).expect("yaml");
    let mut sim = Sim::new(CORE).expect("рулсет");
    let mut want = Vec::new();
    for section in ["pace", "food", "energy", "health"] {
        for (key, n) in yaml[section].as_mapping().expect(section) {
            let n = n.as_i64().expect("число") as i32;
            want.push((format!("{section}.{}", key.as_str().expect("имя")), n));
        }
    }
    // Мебель: у места для сна два числа, у койки — одно.
    for tile in yaml["tiles"].as_sequence().expect("tiles") {
        let id = tile["id"].as_str().expect("id");
        let n = |key: &str| tile[key].as_i64().unwrap_or(0) as i32;
        let name = |key: &str| format!("tiles.{id}.{key}");
        if n("rest") > 0 {
            want.push((name("rest"), n("rest")));
            want.push((name("wake"), n("wake")));
        }
        if n("heal") > 0 {
            want.push((name("heal"), n("heal")));
        }
    }
    assert_eq!(sim.tuning().len(), want.len());
    for (name, n) in want {
        assert_eq!(knob(&sim, &name), n, "{name}");
        // «До полной» — ноль, и единица после него порогом не годится.
        let n = match name.ends_with(".wake") && n == 0 {
            true => {
                sim.retune(&[set(&name, 30000)]).expect(&name);
                30000
            }
            false => n,
        };
        let mut before = sim.tuning();
        sim.retune(&[set(&name, n + 1)]).expect(&name);
        before.iter_mut().find(|k| k.0 == name).expect("есть").1 += 1;
        assert_eq!(sim.tuning(), before, "{name}: сдвинулось только оно");
    }
}

/// Негодная правка не берётся вся: соседнее годное число остаётся прежним.
#[test]
fn a_bad_edit_changes_nothing() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let before = sim.tuning();
    for bad in [
        set("pace.build", 0),
        set("pace.step", 256),
        set("pace.pick_until", 75),
        set("food.max", 24000),
        set("food.drain", 0),
        set("food.max", i32::MAX),
        set("food.taste", 1),
        set("energy.tired", 36000),
        set("energy.critical", 9000),
        set("energy.floor_wake", 3000),
        set("energy.walk", 11),
        set("energy.idle", 7),
        set("energy.drain", 1001),
        set("health.hurt", 36000),
        set("health.mend", 0),
        set("tiles.bed.rest", 0),
        set("tiles.bed.wake", 9000),
        set("tiles.ward.heal", 0),
        set("energy.tired", 24000),
    ] {
        let err = sim.retune(&[set("pace.work", 20), bad.clone()]);
        assert!(err.is_err(), "{bad:?}");
        assert_eq!(sim.tuning(), before, "{bad:?}");
    }
    // А пара, годная только вместе, проходит.
    sim.retune(&[set("pace.pick_until", 80), set("pace.pick_from", 90)])
        .expect("вместе годны");
}

/// Ускорили работу посреди стройки — тайл встаёт раньше.
#[test]
fn work_speeds_up_in_the_middle_of_a_job() {
    let mut sim = sim_from(&["####", "#a.#", "####"]);
    assert!(sim.add_blueprint(1, 2, 0));
    sim.tick_n(BUILD_TICKS / 4);
    sim.retune(&[set("pace.work", 1000)]).expect("годно");
    sim.tick_n(2);
    assert_eq!(sim.tile(1, 2), 0);
}

/// Длину шага берут и ходьба, и посчитанные до правки обходы.
#[test]
fn a_longer_step_slows_the_walk() {
    let arrival = |step: Option<i32>| {
        let mut sim = sim_from(&["########", "#a.....#", "########"]);
        sim.tick_n(1);
        if let Some(n) = step {
            sim.retune(&[set("pace.step", n)]).expect("годно");
        }
        sim.command_at("a", 6, 1);
        (1..200)
            .find(|_| {
                sim.tick_n(1);
                sim.pos_of("a") == (6, 1)
            })
            .expect("дошёл")
    };
    assert!(arrival(Some(8)) > 3 * arrival(None));
}

/// Другая длина шкалы не делает сытых голодными: доля у кота прежняя.
#[test]
fn a_longer_food_scale_keeps_the_share() {
    let mut sim = sim_from(&["####", "#a.#", "####"]);
    sim.set_food(1000, 300, 2);
    sim.set_fed("a", 800);
    sim.retune(&[set("food.max", 2000)]).expect("годно");
    assert_eq!(sim.fed_of("a"), 1600);
    sim.retune(&[set("food.max", 500)]).expect("годно");
    assert_eq!(sim.fed_of("a"), 400);
}

/// Бодрость и здоровье растягиваются так же, а соседняя шкала стоит на месте.
#[test]
fn longer_energy_and_health_keep_the_share() {
    let mut sim = sim_from(&["####", "#a.#", "####"]);
    sim.set_needs(1000, 300, 1);
    sim.set_health_rules(1000, 500, 1);
    sim.set_energy("a", 800);
    sim.set_health("a", 900);
    sim.world.resource_mut::<NeedRules>().drain = 1;
    sim.retune(&[set("energy.max", 2000)]).expect("годно");
    assert_eq!((sim.energy_of("a"), sim.health_of("a")), (1600, 900));
    sim.retune(&[set("health.max", 3000)]).expect("годно");
    assert_eq!((sim.energy_of("a"), sim.health_of("a")), (1600, 2700));
}

/// Подняли порог раны выше здоровья кота — он выбывает сразу, опустили — работает.
#[test]
fn the_wound_threshold_acts_at_once() {
    let mut sim = sim_from(&["####", "#a.#", "####"]);
    sim.set_health_rules(1000, 300, 1);
    sim.set_health("a", 600);
    sim.tick_n(2);
    assert_eq!(sim.probe_row().cats.rest, 0);
    sim.retune(&[set("health.hurt", 700)]).expect("годно");
    sim.tick_n(2);
    assert_eq!(sim.probe_row().cats.rest, 1);
}

/// Ускорили лежанку под спящим — он досыпает быстрее, а потолок сна действует сразу.
#[test]
fn a_bed_changes_under_the_sleeper() {
    let gain = |edit: Option<(String, i32)>| {
        let mut sim = opened(Sim::new(CORE).expect("рулсет"));
        sim.set_energy("excellent", 5000);
        let asleep = (0..600).any(|_| {
            sim.tick_n(1);
            sim.is_resting("excellent") && !sim.has_path("excellent")
        });
        assert!(asleep, "уставший дошёл до лежанки");
        sim.tick_n(5);
        sim.retune(&edit.into_iter().collect::<Vec<_>>())
            .expect("годно");
        let from = sim.energy_of("excellent");
        sim.tick_n(10);
        sim.energy_of("excellent") - from
    };
    let slow = gain(None);
    assert!(slow > 0);
    assert_eq!(gain(Some(set("tiles.bed.rest", 240))), 2 * slow);
}

/// Занятие аддона рассчитано на свою шкалу: короче его порогов она не станет, а до раны
/// оно кота не доведёт и при новом пороге.
#[test]
fn an_action_keeps_its_thresholds() {
    let addon = include_str!("../../assets/addons/meditation/addon.yaml");
    let yaml = Sim::with_addons(CORE, vec!["meditation".into()], vec![addon.into()]);
    let mut sim = Sim::new(&yaml.unwrap_or_else(|_| panic!("аддон"))).expect("рулсет");
    let before = sim.tuning();
    for bad in [set("energy.max", 30000), set("health.hurt", 26000)] {
        assert!(sim.retune(std::slice::from_ref(&bad)).is_err(), "{bad:?}");
        assert_eq!(sim.tuning(), before);
    }
    sim.retune(&[set("energy.max", 40000), set("health.hurt", 25000)])
        .expect("влезает");
}

/// Где голода нет, его на ходу не включить: сытости у котов не заведено.
#[test]
fn hunger_cannot_be_switched_on_mid_game() {
    let mut sim = sim_from(&["####", "#a.#", "####"]);
    assert!(sim.retune(&[set("food.max", 1000)]).is_err());
    assert_eq!(sim.world.resource::<FoodRules>().max, 0);
    sim.retune(&[set("pace.xp", 5)]).expect("темп правится");
}
