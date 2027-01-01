//! Отказ заявки тегом (§12.621): кнопка в штабе и команда спрашивают одни ворота.

use super::*;
use crate::hex::{Hex, spot_of};

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");
/// Стол и дверь разом, как гараж до §12.279.
const GARAGE: i16 = 1;
const TABLE: (i32, i32) = (1, 2);

/// Гараж, группа из `a` и `b`, свободный `c` и заказ на двоих.
fn base() -> (Sim, usize, (i32, i32)) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(GARAGE, true);
    sim.force_tile(TABLE.0, TABLE.1, GARAGE);
    assert!(sim.enlist("a", TABLE.0, TABLE.1) && sim.enlist("b", TABLE.0, TABLE.1));
    let def = sim.set_mission(1, 30, &[(0, 5)]);
    sim.set_squad_range(def, 1, 2);
    let node = sim.team_snaps()[0].at();
    (sim, def, node)
}

impl crate::snapshot::NodeSnap {
    fn at(&self) -> (i32, i32) {
        (self.x, self.y)
    }
}

/// Тег из снимка группы, и команда с ним согласна.
fn why(sim: &mut Sim, def: usize, node: (i32, i32)) -> String {
    let snaps = sim.team_snaps();
    let snap = snaps.iter().find(|n| n.at() == node).expect("группа");
    let why = snap.orders[def].why.clone();
    let ok = sim.launch_node(def, node.0, node.1, -1);
    assert_eq!(ok, why.is_empty(), "кнопка и команда разошлись: «{why}»");
    if ok {
        assert!(sim.cancel_mission_at(node.0, node.1));
    }
    why
}

/// Тег и команда для отмеченных свободных котов.
fn loose_why(sim: &mut Sim, def: usize, ids: &[&str]) -> String {
    let units: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
    sim.set_nearby_pick(units.clone());
    let why = sim.outskirts_snap().orders[def].why.clone();
    let nearby = sim.nearby_room(def).is_some();
    let ok = match nearby {
        true => sim.scavenge(def, units, -1),
        false => sim.launch_nodes(def, vec![], units, -1),
    };
    assert_eq!(ok, why.is_empty(), "кнопка и команда разошлись: «{why}»");
    why
}

#[test]
fn an_open_order_has_no_refusal() {
    let (mut sim, def, node) = base();
    assert_eq!(why(&mut sim, def, node), "");
}

#[test]
fn a_busy_squad_is_named_before_the_taken_order() {
    let (mut sim, def, node) = base();
    assert!(sim.launch_node(def, node.0, node.1, -1));
    assert_eq!(why(&mut sim, def, node), "busy");
}

#[test]
fn a_taken_order_and_busy_tables_differ() {
    let (mut sim, def, node) = base();
    let other = sim.set_mission(1, 30, &[]);
    assert!(sim.launch_nodes(def, vec![], vec!["c".into()], -1));
    assert_eq!(
        why(&mut sim, other, node),
        "tables",
        "стол один, и он занят"
    );
    sim.force_tile(4, 2, GARAGE);
    assert_eq!(why(&mut sim, def, node), "taken");
    assert_eq!(why(&mut sim, other, node), "");
}

/// Немилость сама не пройдёт, а отряд освободится (§12.116): сперва она.
#[test]
fn distrust_comes_before_a_busy_squad() {
    let (mut sim, def, node) = base();
    let other = sim.set_mission(1, 30, &[]);
    sim.set_mission_needs(other, &[(0, 5)]);
    assert!(sim.launch_node(def, node.0, node.1, -1));
    assert_eq!(why(&mut sim, other, node), "trust");
}

#[test]
fn no_table_and_no_door_are_told_apart() {
    let (mut sim, def, node) = base();
    sim.set_exit(GARAGE, false);
    assert_eq!(why(&mut sim, def, node), "exit", "стол есть, двери нет");
    sim.force_tile(TABLE.0, TABLE.1, 0);
    let why = sim.node_gate(def, node.0, node.1, None);
    assert_eq!(why, "notable");
}

#[test]
fn an_empty_pick_is_named() {
    let (mut sim, def, _) = base();
    assert_eq!(loose_why(&mut sim, def, &[]), "empty");
    assert_eq!(loose_why(&mut sim, def, &["c"]), "");
}

/// Раненого свободного кота заявка не берёт и не ждёт — кнопка об этом говорит.
#[test]
fn a_hurt_free_cat_is_a_refusal_not_a_dead_button() {
    let (mut sim, _, _) = base();
    let near = sim.set_mission(1, 20, &[]);
    sim.set_squad_range(near, 1, 3);
    sim.set_nearby(near);
    sim.set_health_rules(100, 30, 0);
    sim.set_health("c", 10);
    assert_eq!(loose_why(&mut sim, near, &["c"]), "rest");
    sim.set_health("c", 100);
    assert_eq!(loose_why(&mut sim, near, &["c"]), "");
}

/// Сюжетный «приходи один» (§12.367): названный кот идёт, прочие — нет.
#[test]
fn a_lone_order_takes_only_its_cat() {
    let (mut sim, def, node) = base();
    sim.set_alone(def, "c");
    assert_eq!(why(&mut sim, def, node), "alone");
    assert_eq!(loose_why(&mut sim, def, &["c"]), "");
}

/// Проверка ворот мир не трогает: снимок снимают каждый кадр.
#[test]
fn asking_does_not_send() {
    let (mut sim, def, node) = base();
    sim.set_stay_pick(vec!["b".into()]);
    for _ in 0..3 {
        assert_eq!(sim.node_gate(def, node.0, node.1, None), "");
    }
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(sim.roster_of(node.0, node.1), ["a"], "выбор игрока цел");
}

/// На боевом рулсете тег пуст ровно тогда, когда команда принимает заявку, — по
/// каждому заказу и каждой цели, при разной известности и усталости.
#[test]
fn the_shipped_orders_answer_as_the_command_does() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    let _ = sim.add_squad();
    let snaps = sim.team_snaps();
    let node = snaps
        .iter()
        .find(|n| !n.crew.is_empty())
        .expect("группа")
        .at();
    // Заказа без цели нет, сколько бы столов ни было занято.
    let purge = (0..snaps[0].orders.len())
        .find(|&d| sim.raid_gates(d).unlocked && !sim.raid_gates(d).possible)
        .expect("заказ, которого сейчас нет");
    assert_eq!(sim.node_gate(purge, node.0, node.1, None), "none");
    let mut seen = std::collections::BTreeSet::new();
    for (fame, energy) in [(0, None), (500, None), (500, Some(1))] {
        sim.set_fame(fame);
        if let Some(energy) = energy {
            sim.set_energy("excellent", energy);
        }
        let snaps = sim.team_snaps();
        let snap = snaps.iter().find(|n| n.at() == node).expect("группа");
        let whole = (snap.orders.iter().enumerate()).map(|(def, o)| (def, -1, o.why.clone()));
        let aims = snap.aims.iter().map(|a| (a.def, a.spot, a.why.clone()));
        for (def, spot, why) in whole.chain(aims).collect::<Vec<_>>() {
            let ok = sim.launch_node(def, node.0, node.1, spot);
            let aim: Option<Hex> = spot_of(spot);
            assert_eq!(ok, why.is_empty(), "заказ {def}, цель {aim:?}: «{why}»");
            if ok {
                assert!(sim.cancel_mission_at(node.0, node.1));
            }
            seen.insert(why);
        }
    }
    assert!(
        seen.contains("") && seen.len() > 2,
        "проверили разное: {seen:?}"
    );
}

/// Стол держит группа с обязанностями, а сама она дома (§12.691): пока никто не выбран,
/// дело за выбором. Чужим котам стола нет, а ушла и она — его нет никому.
#[test]
fn a_held_table_is_not_busy_for_an_empty_pick() {
    let (mut sim, def, node) = base();
    let usual = sim.set_mission(1, 30, &[(0, 5)]);
    assert!(sim.set_auto_raid(usual as i32, node.0, node.1));
    assert_eq!(loose_why(&mut sim, def, &[]), "empty");
    assert_eq!(loose_why(&mut sim, def, &["c"]), "tables");
    assert_eq!(why(&mut sim, def, node), "", "сама группа поедет");
    assert!(sim.launch_node(usual, node.0, node.1, -1));
    assert_eq!(loose_why(&mut sim, def, &[]), "tables");
}
