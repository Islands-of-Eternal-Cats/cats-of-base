//! Темп игры (§12.703): числа из `pace:` и вправду двигают мир.

use super::{BUILD_TICKS, sim_from};
use crate::components::*;
use crate::map::BaseMap;
use crate::ruleset::Ruleset;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Вдвое больше очков за тик — тайл встаёт вдвое быстрее.
#[test]
fn a_faster_work_rate_builds_sooner() {
    let mut sim = sim_from(&["####", "#a.#", "####"]);
    sim.world.resource_mut::<PaceRules>().work *= 2;
    assert!(sim.add_blueprint(1, 2, 0));
    sim.tick_n(BUILD_TICKS / 2 + 2);
    assert_eq!(sim.tile(1, 2), 0);
}

/// Опыт за тик работы берётся из рулсета.
#[test]
fn experience_follows_the_pace() {
    let earned = |xp: i32| {
        let mut sim = sim_from(&["####", "#a.#", "####"]);
        let build = sim.set_skill("build", &[1000]);
        sim.world.resource_mut::<PaceRules>().xp = xp;
        assert!(sim.add_blueprint(1, 2, 0));
        sim.tick_n(BUILD_TICKS + 4);
        sim.xp_of("a", build)
    };
    assert!(earned(1) > 0);
    assert_eq!(earned(3), 3 * earned(1));
}

/// Длина шага берётся из рулсета, и собранный по нему мир её знает.
#[test]
fn the_step_comes_from_the_ruleset() {
    let yaml = CORE.replace("\n  step: 2\n", "\n  step: 5\n");
    assert_ne!(yaml, CORE, "в рулсете есть темп шага");
    let sim = crate::sim::Sim::new(&yaml).expect("рулсет");
    let map = sim.world.resource::<BaseMap>();
    assert_eq!(map.step, 5);
    assert_eq!(map.step_cost(0, 0), 5);
}

/// Число, на котором игра встала бы, рулсет не пропускает и называет по имени.
#[test]
fn a_broken_pace_is_refused_by_name() {
    for (good, bad, name) in [
        ("\n  work: 10\n", "\n  work: 0\n", "work"),
        ("\n  clutter: 4\n", "\n  clutter: 0\n", "clutter"),
        ("\n  pick_from: 75\n", "\n  pick_from: 50\n", "pick_until"),
    ] {
        let yaml = CORE.replace(good, bad);
        assert_ne!(yaml, CORE, "{name}: строка на месте");
        let err = Ruleset::read(&yaml).expect_err(name);
        assert!(err.contains(name), "{err}");
    }
}
