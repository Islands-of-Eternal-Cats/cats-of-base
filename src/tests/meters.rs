//! Своя шкала кота — запись в YAML (§12.634): мана и алтарь кода не просят.

use super::places::add;
use super::*;
use crate::ruleset::Ruleset;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

const MANA: &str = r##"meters:
  - id: mana
    label: "Мана"
    max: 1000
    low: 400
    tick: { work: -1, sleep: 2 }
    starve: 2
    look: { tint: "#7fa8ff", low: "мана на исходе", going: "идёт к алтарю" }
"##;

const ALTAR: &str = r##"  - { id: altar, label: "Алтарь", color: "#5a4f8e", cost: { scrap: 2 }, fills: { mana: 10 } }
"##;

const RITUAL: &str = r#"
  - id: ritual
    label: "Ритуал у порога"
    target: { kind: base }
    squad: [1, 2]
    travel: 10
    work: 20
    danger: 0
    spends: { mana: 300 }
    loot: { scrap: 4 }
"#;

/// Боевой рулсет, в который дописали только YAML: шкалу, постройку и заказ.
pub(super) fn with_mana() -> String {
    let text = add(CORE.to_string(), "missions", RITUAL);
    let shop = "  - { id: shop, ";
    assert_eq!(text.matches("\nmeters: []\n").count(), 1, "раздел шкал");
    assert_eq!(text.matches(shop).count(), 1, "мастерская в палитре");
    text.replace("meters: []\n", MANA)
        .replace(shop, &format!("{ALTAR}{shop}"))
}

/// Где стоит алтарь: пол посреди базы.
const AT: (i32, i32) = (5, 4);

fn world(yaml: &str) -> (Sim, usize) {
    let mut sim = opened(Sim::new_game(yaml, false, 7).expect("рулсет"));
    sim.without_timeline();
    let ritual = sim.missions.iter().position(|m| m.id == "ritual");
    (sim, ritual.expect("заказ"))
}

impl Sim {
    fn mana_of(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Meters>(cat).expect("шкала").0[0]
    }

    fn set_mana(&mut self, unit: &str, level: i32) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Meters(vec![level]));
    }

    /// Поставить алтарь: в палитре он открыт, как любая постройка без ворот.
    fn add_altar(&mut self) {
        let altar = self.tile_index("altar").expect("алтарь в палитре");
        assert!(self.tile_is_open(altar as usize), "алтарь можно строить");
        self.force_tile(AT.0, AT.1, altar);
    }
}

fn who(sim: &mut Sim) -> String {
    let mut q = sim.world.query::<&UnitId>();
    q.iter(&sim.world).map(|u| u.0.clone()).min().expect("кот")
}

/// Мана потрачена заказом, не пустила на следующий и восполнена у алтаря — туда кот
/// сходил сам, и дорогу пережила загрузка.
#[test]
fn mana_and_an_altar_need_only_yaml() {
    let yaml = with_mana();
    let (mut sim, ritual) = world(&yaml);
    let cat = who(&mut sim);
    let gate = |sim: &mut Sim| sim.nodes_gate(ritual, &[], std::slice::from_ref(&cat), None);
    assert_eq!(sim.mana_of(&cat), 1000, "кот приходит с полной");

    sim.set_mana(&cat, 500);
    assert_eq!(gate(&mut sim), "");
    assert!(sim.scavenge(ritual, vec![cat.clone()], -1));
    for _ in 0..2_000 {
        if sim.tally_of(ritual) > 0 {
            break;
        }
        sim.tick();
    }
    let left = sim.mana_of(&cat);
    assert!((100..=200).contains(&left), "ритуал стоил 300: {left}");
    for _ in 0..500 {
        if !sim.is_away(&cat) {
            break;
        }
        sim.tick();
    }
    assert_eq!(gate(&mut sim), "meter", "на второй не хватит");
    assert!(!sim.scavenge(ritual, vec![cat.clone()], -1));

    sim.add_altar();
    sim.tick_n(2);
    assert_eq!(sim.job_of(&cat).0, "refill", "пошёл сам");
    let json = sim.save().expect("снимок");
    let mut sim = Sim::load_from(&yaml, &json).expect("загрузка");
    sim.open_rules();
    assert_eq!(sim.job_of(&cat).0, "refill", "и после загрузки идёт");
    for _ in 0..600 {
        if sim.job_of(&cat).0 != "refill" {
            break;
        }
        sim.tick();
    }
    assert!(sim.mana_of(&cat) >= 990, "восполнил: {}", sim.mana_of(&cat));
    assert_eq!(gate(&mut sim), "", "и снова готов");
}

/// Место одно: второй ждёт своей очереди, а не толкается у алтаря.
#[test]
fn a_source_takes_one_cat_at_a_time() {
    let (mut sim, _) = world(&with_mana());
    sim.add_altar();
    let mut cats: Vec<String> = {
        let mut q = sim.world.query::<&UnitId>();
        q.iter(&sim.world).map(|u| u.0.clone()).collect()
    };
    cats.sort();
    for cat in &cats {
        sim.set_mana(cat, 300);
    }
    for _ in 0..1_500 {
        sim.tick();
        let mut q = sim.world.query::<&Refilling>();
        assert!(q.iter(&sim.world).count() <= 1, "у алтаря двое");
    }
    for cat in &cats {
        assert!(sim.mana_of(cat) > 400, "{cat} остался без маны");
    }
}

/// Снесённый алтарь кота не держит, а без алтаря он работает дальше.
#[test]
fn a_lost_source_lets_the_cat_go() {
    let (mut sim, _) = world(&with_mana());
    let cat = who(&mut sim);
    sim.add_altar();
    sim.set_mana(&cat, 100);
    sim.tick_n(2);
    assert_eq!(sim.job_of(&cat).0, "refill");
    sim.force_tile(AT.0, AT.1, 0);
    sim.tick_n(60);
    assert_ne!(sim.job_of(&cat).0, "refill");
}

/// Пустая шкала жжёт бодрость во столько раз быстрее, сколько сказано в `starve`.
#[test]
fn an_empty_meter_burns_energy() {
    let (mut sim, _) = world(&with_mana());
    let rules = sim.world.resource::<MeterRules>();
    let burn = |level| crate::meters::burn(rules, Some(&Meters(vec![level])));
    assert_eq!((burn(1), burn(0)), (1, 2));

    let cat = who(&mut sim);
    let mut spent = |level: i32| {
        sim.set_mana(&cat, level);
        sim.set_energy(&cat, 30_000);
        let entity = sim.entity_of(&cat);
        sim.world
            .entity_mut(entity)
            .insert(Position { x: AT.0, y: AT.1 });
        let mut tire = Schedule::default();
        tire.add_systems(crate::needs::tire);
        tire.run(&mut sim.world);
        30_000 - sim.energy_of(&cat)
    };
    let full = spent(1000);
    assert!(full > 0);
    assert_eq!(spent(0), full * 2);
}

/// Боевой рулсет своих шкал пока не заводит — коты живут, как жили.
#[test]
fn the_shipped_ruleset_has_no_meters_yet() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    let cat = who(&mut sim);
    let entity = sim.entity_of(&cat);
    assert!(sim.world.get::<Meters>(entity).is_none());
}

/// Противоречие в шкалах — ошибка загрузки, а не застрявший кот.
#[test]
fn a_broken_meter_does_not_load() {
    let check = |from: &str, to: &str| {
        let text = with_mana();
        assert_eq!(text.matches(from).count(), 1, "{from}");
        let rs: Result<Ruleset, _> = serde_yaml::from_str(&text.replacen(from, to, 1));
        rs.map_err(|e| e.to_string())
            .and_then(|rs| rs.check_meters())
    };
    assert_eq!(check("    low: 400\n", "    low: 300\n"), Ok(()));
    assert!(
        check("    low: 400\n", "    low: 299\n").is_err(),
        "дороже low"
    );
    assert!(check(", fills: { mana: 10 }", ", fills: { manna: 10 }").is_err());
    assert!(check("    spends: { mana: 300 }", "    spends: { manna: 300 }").is_err());
    assert!(
        check("    low: 400\n", "    lo: 400\n").is_err(),
        "опечатка"
    );
    assert!(check(", fills: { mana: 10 }", ", fills: { mana: 0 }").is_err());
    // Алтаря нет, но мана копится во сне — этого довольно; ни того ни другого — нет.
    assert_eq!(check(", fills: { mana: 10 }", ""), Ok(()));
    let dry = with_mana()
        .replace(", fills: { mana: 10 }", "")
        .replace(", sleep: 2 }", " }");
    let rs: Ruleset = serde_yaml::from_str(&dry).expect("разбор");
    assert!(rs.check_meters().is_err(), "восполнить нечем");
}
