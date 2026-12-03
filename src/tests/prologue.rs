//! Пролог и автопилот «обжитой базы» (§12.501).

use super::*;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Прогнать автопилот до передачи базы. Возвращает число тиков прогона.
fn settle(sim: &mut Sim) -> u64 {
    while !sim.settle_step(500) {}
    sim.world.resource::<SimTime>().tick
}

/// Автопилот проходит боевой пролог: завалов и руин, с которыми база может
/// что-то сделать, не осталось, шлюз починен, местность вокруг шлюза исследована, отряд из трёх котов дома.
#[test]
fn the_shipped_ruleset_settles_by_autopilot() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let ticks = settle(&mut sim);
    assert!(
        ticks < crate::prologue::SETTLE_LIMIT,
        "автопилот упёрся в потолок прогона: {ticks}"
    );
    assert!(sim.prologue_done(), "пролог кончился");
    assert_eq!(sim.prologue_end(), Some(ticks), "часы идут с передачи");
    assert!(sim.exit_open(), "шлюз починен, выход открыт");
    assert!(sim.home_met(), "вход осмотрен");
    assert!(
        sim.rubble_mask().iter().all(|&c| c == 0),
        "завалов не осталось"
    );
    let (w, h) = (sim.width, sim.height);
    for y in 0..h {
        for x in 0..w {
            if sim.fix_target(x, y).is_some() {
                assert!(
                    !sim.fix_why(x, y).is_empty(),
                    "руину ({x}, {y}) можно было доделать, а автопилот её оставил"
                );
            }
        }
    }
    assert_eq!(sim.mission_left(), None, "отряд дома");
    assert_eq!(sim.unit_count(), 3, "найденные коты пришли");
}

/// Автопилот детерминирован: два прогона дают одну и ту же партию.
#[test]
fn the_autopilot_settles_the_same_base_twice() {
    let mut a = Sim::new(CORE).expect("рулсет");
    let mut b = Sim::new(CORE).expect("рулсет");
    settle(&mut a);
    settle(&mut b);
    assert_eq!(a.save().expect("снимок"), b.save().expect("снимок"));
}

/// Часы испытания стоят, пока пролог идёт, и пускаются его концом: срок —
/// длительность от него, а не абсолютный тик.
#[test]
fn the_challenge_clock_starts_at_the_end_of_the_prologue() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let goal = sim
        .world
        .resource::<GoalRules>()
        .0
        .iter()
        .position(|r| r.before.is_some())
        .expect("цель со сроком");
    let before = sim.world.resource::<GoalRules>().0[goal].before.unwrap();
    assert_eq!(sim.clock_start(), None, "на старте часы стоят");
    let end = settle(&mut sim);
    assert_eq!(sim.clock_start(), Some(end));
    let rule = &sim.world.resource::<GoalRules>().0[goal];
    assert_eq!(crate::goals::last_tick(rule, Some(end)), Some(end + before));
    assert!(!crate::goals::expired(rule, Some(end), end + before));
    assert!(crate::goals::expired(rule, Some(end), end + before + 1));
    assert!(
        !crate::goals::expired(rule, None, u64::MAX),
        "часы стоят — срок не выходит"
    );
}

/// Живой пролог ставит отметку сам — на тике возвращения с исследования
/// местности вокруг шлюза.
#[test]
fn the_prologue_ends_when_the_squad_is_back_from_the_gatehouse() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let explore = sim
        .mission_index("explore_gatehouse")
        .expect("исследование");
    // Пролог играет автопилот, но отметку ставит наблюдатель — раньше передачи.
    while !sim.settle_step(1) {
        if sim.prologue_end().is_some() {
            break;
        }
    }
    let end = sim.prologue_end().expect("пролог кончился");
    assert!(sim.world.resource::<Raids>().0.contains(&explore));
    sim.tick_n(5);
    assert_eq!(sim.prologue_end(), Some(end), "отметка не двигается");
}

/// Без пролога в рулсете часы идут с нулевого тика — так живут схемы.
#[test]
fn a_world_without_a_prologue_runs_its_clock_from_zero() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    assert_eq!(sim.clock_start(), Some(0));
    assert!(sim.prologue_done());
    sim.tick_n(3);
    assert_eq!(sim.prologue_end(), None, "отметки у мира без пролога нет");
}

/// Конец пролога переживает сохранение.
#[test]
fn the_prologue_end_survives_a_save() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let end = settle(&mut sim);
    let json = sim.save().expect("снимок");
    let back = Sim::load(CORE, &json).expect("загрузка");
    assert_eq!(back.prologue_end(), Some(end));
}
