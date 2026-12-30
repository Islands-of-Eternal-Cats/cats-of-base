//! Порода очага — запись в YAML (§12.633): кода она не просит.
//!
//! Как очаг растёт, ползёт и закрывает заказы, проверяет `sites`; здесь — что порода со
//! своими повадками живёт рядом с «Биозаражением» и снимается теми же заказами.

use super::places::add;
use super::*;
use crate::ruleset::{PartialEnd, Ruleset};

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Растёт быстро, неполной доле уступает сразу и на выжженное возвращается скоро.
const FOG: &str = r##"
  - id: fog
    label: "Туман"
    grows: 40
    stages: 2
    spreads: true
    danger: 1
    ward: 30
    look: { tint: "#9fb4c8", root: "сердце тумана", edge: "край тумана" }
"##;

fn with_fog() -> String {
    let head = "  - id: junkyard\n    label: \"Свалка\"\n    at:";
    let text = add(CORE.to_string(), "blights", FOG);
    assert_eq!(text.matches(head).count(), 1, "участок Свалки");
    text.replacen(
        head,
        &head.replace("    at:", "    blight: fog\n    at:"),
        1,
    )
}

fn order(sim: &Sim, id: &str) -> usize {
    sim.missions.iter().position(|m| m.id == id).expect("заказ")
}

/// Порода села, закрыла заказ участка, выросла и доползла до базы; сняли её прежние
/// «Выжечь очаг» и «Расчистить вход», а земля отдыхает её собственный срок.
#[test]
fn a_new_blight_needs_only_yaml() {
    let yaml = with_fog();
    let mut sim = opened(Sim::new_game(&yaml, false, 7).expect("рулсет"));
    sim.without_timeline();
    let (junkyard, purge) = (order(&sim, "junkyard"), order(&sim, "purge"));
    let clear = order(&sim, "clear_entrance");
    let site = sim.sites.iter().position(|s| s.id == "junkyard");
    let site = site.expect("участок");
    assert_eq!(sim.blight_at(site), Some((0, 1)), "туман сел");
    assert!(!sim.raid_gates(junkyard).reachable, "и закрыл заказ");
    assert_eq!(sim.raid_gates(purge).targets, [sim.site_code(site)]);
    assert!(sim.raid_gates(clear).targets.is_empty(), "вход чист");
    sim.tick_n(40);
    assert_eq!(sim.blight_at(site), Some((0, 2)), "вырос по своим часам");

    let json = sim.save().expect("снимок");
    let mut sim = Sim::load_from(&yaml, &json).expect("загрузка");
    sim.open_rules();
    let home = sim.world.resource::<SiteRules>().1;
    for _ in 0..4_000 {
        if sim.world.resource::<Blights>().at(home).is_some() {
            break;
        }
        sim.tick();
    }
    assert_eq!(sim.raid_gates(clear).targets.len(), 1, "вход зарос");
    assert!(!sim.raid_gates(purge).reachable, "наружу не выйти");

    let cat = {
        let mut q = sim.world.query::<&UnitId>();
        q.iter(&sim.world).map(|u| u.0.clone()).min().expect("кот")
    };
    assert!(sim.scavenge(clear, vec![cat], -1), "расчищает один кот");
    for _ in 0..4_000 {
        if sim.tally_of(clear) > 0 {
            break;
        }
        sim.tick();
    }
    assert_eq!(sim.tally_of(clear), 1, "расчистил");
    let ward = sim.world.resource::<Blights>().ward_at(home);
    assert!(
        (1..=30).contains(&ward),
        "земля отдыхает срок породы: {ward}"
    );
}

/// Что делает неполная доля, говорит порода.
#[test]
fn a_partial_clear_follows_the_kind() {
    for (partial, left) in [(PartialEnd::Rank, Some(1)), (PartialEnd::Gone, None)] {
        let rules = BlightRules(vec![BlightRule {
            stages: 3,
            ward: 5,
            partial,
            ..Default::default()
        }]);
        let mut blights = Blights::default();
        blights.seed([1, 0], 0);
        blights.cells.get_mut(&[1, 0]).expect("очаг").stage = 2;
        rules.strike(&mut blights, [1, 0], 50);
        assert_eq!(blights.at([1, 0]).map(|b| b.stage), left);
        rules.strike(&mut blights, [1, 0], 100);
        assert!(blights.at([1, 0]).is_none());
        assert_eq!(blights.ward_at([1, 0]), 5);
    }
}

/// Порода со своим заказом чужому не достаётся, а без заказа вовсе рулсет не грузится.
#[test]
fn every_blight_must_have_a_cure() {
    let check = |from: &str, to: &str| {
        let text = with_fog();
        assert_eq!(text.matches(from).count(), 1, "{from}");
        let rs: Result<Ruleset, _> = serde_yaml::from_str(&text.replacen(from, to, 1));
        rs.map_err(|e| e.to_string())
            .and_then(|rs| rs.check_orders())
    };
    let purge = "    target: { kind: blight }\n    effects: [clear]";
    let entrance = "    target: { kind: entrance }\n    effects: [clear]";
    assert_eq!(check(purge, purge), Ok(()));
    assert!(check(purge, &purge.replace("blight }", "blight, id: bloom }")).is_err());
    assert!(check(purge, &purge.replace("blight }", "blight, id: rot }")).is_err());
    assert!(check(purge, &purge.replace("[clear]", "[]")).is_err());
    assert!(check(entrance, "    target: { kind: base }").is_err());
    assert!(
        check("    ward: 30\n", "    wards: 30\n").is_err(),
        "опечатка"
    );
}
