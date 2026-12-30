//! Цель и последствия заказа (§12.632): новый вид вылазки собирается в YAML.
//!
//! Каждую цель и каждое последствие по отдельности проверяют их механики (`sites`,
//! `lairs`, `captivity`, `nearby`); здесь — что они сочетаются и без строки кода.

use super::places::with_wrecks;
use super::*;
use crate::hex::spot_code;
use crate::ruleset::Ruleset;

/// Два вида вылазки, каких в игре нет: обобрать место, не снимая его, и вернуть
/// пленных работой на участке.
const ORDERS: &str = r#"  - id: pilfer
    label: "Обобрать обломки"
    target: { kind: place, id: wreck }
    squad: [1, 3]
    work: 30
    loot: { scrap: 5 }
  - id: exchange
    label: "Обмен пленными"
    target: { kind: site, id: junkyard }
    effects: [free]
    squad: [1, 3]
    work: 30
    loot: { ration: 1 }
"#;

fn with_orders() -> String {
    let head = "  - id: junkyard\n    label: \"Свалка\"\n";
    let text = with_wrecks();
    assert!(text.contains(head));
    text.replacen(head, &format!("{ORDERS}{head}"), 1)
}

fn world() -> Sim {
    let mut sim = opened(Sim::new_game(&with_orders(), false, 7).expect("рулсет"));
    sim.without_timeline();
    sim.add_squad();
    sim.tick();
    sim
}

fn order(sim: &Sim, id: &str) -> usize {
    sim.missions.iter().position(|m| m.id == id).expect("заказ")
}

fn cats(sim: &mut Sim) -> Vec<String> {
    let mut q = sim.world.query::<&UnitId>();
    let mut ids: Vec<String> = q.iter(&sim.world).map(|u| u.0.clone()).collect();
    ids.sort();
    ids
}

/// До возвращения отряда на базу.
fn until_home(sim: &mut Sim, unit: &str) {
    let mut left = false;
    for _ in 0..20_000 {
        sim.tick();
        left |= sim.is_away(unit);
        if left && !sim.is_away(unit) {
            return;
        }
    }
    panic!("отряд не вернулся (вышел: {left})");
}

/// Без `clear` цель переживает удачную вылазку: добыча взята, место стоит.
#[test]
fn an_order_without_clear_leaves_its_target_standing() {
    let mut sim = world();
    let def = order(&sim, "pilfer");
    let kind = sim.world.resource::<MissionRules>().0[def].place();
    let kind = kind.expect("вид места");
    let at = sim.world.resource::<MapPlaces>().of(kind).next();
    let at = at.expect("обломки легли").at;
    assert_eq!(sim.raid_gates(def).targets, [spot_code(at)]);

    let cat = cats(&mut sim)[0].clone();
    assert!(
        sim.launch_spot(def, vec![cat.clone()], at),
        "заявка принята"
    );
    until_home(&mut sim, &cat);
    assert_eq!(sim.tally_of(def), 1, "заказ выполнен");
    assert!(
        sim.world.resource::<MapPlaces>().at(at).is_some(),
        "место осталось"
    );
}

/// Пленных возвращает последствие, а не вид цели: годится и работа на участке.
#[test]
fn an_order_on_a_site_can_free_captives() {
    let mut sim = world();
    let def = order(&sim, "exchange");
    let all = cats(&mut sim);
    let (goer, held) = (all[0].clone(), all[1].clone());
    sim.set_captive(&held, true);
    assert!(sim.launch(def, vec![goer.clone()]), "заявка принята");
    until_home(&mut sim, &goer);
    assert_eq!(sim.tally_of(def), 1, "заказ выполнен");
    assert!(!sim.is_captive(&held), "вернули своего");
}

/// Плен — последствие `capture`: без него провал никого не оставляет.
#[test]
fn only_capture_takes_a_captive() {
    for (effects, taken) in [(vec![Effect::Capture], true), (vec![], false)] {
        let mut sim = sim_from(&["#####", "#ab.#", "#...#", "#####"]);
        sim.set_gate(1, true);
        sim.force_tile(3, 1, 1);
        let m = sim.set_risky_mission(1, 5, 10, 0, &[(0, 5)]);
        sim.world.resource_mut::<MissionRules>().0[m].effects = effects;
        sim.set_rescue_mission(1, 5, 0);
        assert!(sim.launch(m, vec!["a".to_string()]));
        sim.tick_n(60);
        assert_eq!(sim.is_captive("a"), taken);
    }
}

/// Противоречивый заказ не загружается вовсе.
#[test]
fn a_contradictory_order_is_an_error() {
    let check = |from: &str, to: &str| {
        let text = with_orders();
        assert!(text.contains(from), "{from}");
        let rs: Result<Ruleset, _> = serde_yaml::from_str(&text.replacen(from, to, 1));
        rs.map_err(|e| e.to_string())
            .and_then(|rs| rs.check_orders())
    };
    let site = "{ kind: site, id: junkyard }\n    effects: [free]";
    assert_eq!(check(site, site), Ok(()));
    for bad in [
        "{ kind: site, id: nowhere }\n    effects: [free]",
        "{ kind: sight, id: junkyard }\n    effects: [free]",
        "{ kind: site, id: junkyard }\n    effects: [clear]",
        "{ kind: site, id: junkyard }\n    effects: [explode]",
        "{ kind: captive }\n    effects: []",
        "{ kind: captive }\n    effects: [free, capture]",
        "{ kind: site, id: junkyard }\n    nearby: true",
    ] {
        assert!(check(site, bad).is_err(), "{bad}");
    }
}
