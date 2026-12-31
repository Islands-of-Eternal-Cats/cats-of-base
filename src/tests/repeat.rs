//! Обязанности групп (§12.673): что группа берёт сама, как выбирает цель и чей
//! стол держит (§12.525).

use super::*;

const ONE: (i32, i32) = (3, 1);
const TWO: (i32, i32) = (4, 1);

fn ids(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

fn key(v: Vec<i32>) -> (i32, i32) {
    (v[0], v[1])
}

/// Четыре кота, `tables` столов и два заказа.
fn world(tables: usize) -> (Sim, usize, usize) {
    let mut sim = sim_from(&["########", "#ab..cd#", "########"]);
    sim.set_gate(1, true);
    for &(x, y) in [ONE, TWO].iter().take(tables) {
        sim.force_tile(x, y, 1);
    }
    let m = sim.set_mission(1, 20, &[(0, 5)]);
    let other = sim.set_mission(1, 20, &[(0, 5)]);
    (sim, m, other)
}

impl Sim {
    fn rules_now(&self) -> Vec<crate::components::AutoSquad> {
        self.world
            .resource::<crate::components::AutoRaids>()
            .0
            .clone()
    }

    fn until_out(&mut self, cat: &str) {
        for _ in 0..200 {
            if self.is_away(cat) {
                return;
            }
            self.tick();
        }
        panic!("{cat} не ушёл");
    }

    fn until_back(&mut self) {
        for _ in 0..400 {
            if self.raid_count() == 0 {
                return;
            }
            self.tick();
        }
        panic!("отряд не вернулся");
    }
}

/// Группа со всеми названными котами и обязанностью `def`.
fn on_duty(sim: &mut Sim, cats: &[&str], def: usize) -> (i32, i32) {
    let team = key(sim.new_squad_of(ids(cats)));
    assert!(sim.set_duty(def, team.0, team.1, true));
    team
}

/// Почему группа не берётся за каждую свою обязанность.
fn reasons(sim: &mut Sim) -> Vec<String> {
    let nodes = sim.team_snaps();
    let rule = sim.rule_snaps(&nodes).remove(0);
    rule.duties.into_iter().map(|d| d.why).collect()
}

/// Группа ходит кругами целиком: разовый выбор «кто остаётся» ей не указ.
#[test]
fn a_group_on_duty_goes_whole_again_and_again() {
    let (mut sim, m, _) = world(1);
    on_duty(&mut sim, &["a", "b"], m);
    sim.set_stay_pick(ids(&["b"]));
    for _ in 0..2 {
        sim.until_out("b");
        assert!(sim.in_squad("a") && !sim.in_squad("c"));
        sim.until_back();
    }
    assert_eq!(sim.rules_now().len(), 1, "обязанность стоит");
}

/// Из нескольких обязанностей группа берёт посильную: тяжёлая не держит её дома.
#[test]
fn a_hard_duty_does_not_hold_the_group() {
    let (mut sim, hard, easy) = world(1);
    let team = on_duty(&mut sim, &["a"], hard);
    sim.world.resource_mut::<MissionRules>().0[hard].danger = 90;
    sim.tick_n(3);
    assert_eq!(sim.raid_count(), 0, "не по силам");
    assert_eq!(reasons(&mut sim), ["weak"]);
    assert!(sim.set_duty(easy, team.0, team.1, true));
    sim.until_out("a");
    assert!(sim.mission_of(easy).is_some());
}

/// Среди равных — ближайшая.
#[test]
fn the_group_takes_the_nearest_duty() {
    let (mut sim, far, near) = world(1);
    sim.world.resource_mut::<MissionRules>().0[far].travel = 80;
    let team = on_duty(&mut sim, &["a"], far);
    sim.drop_duties(team.0, team.1);
    for def in [far, near] {
        assert!(sim.set_duty(def, team.0, team.1, true));
    }
    // Первую обязанность группа могла взять тем же тиком — спрашиваем выбор.
    let nodes = sim.team_snaps();
    assert_eq!(sim.rule_snaps(&nodes)[0].next, near as i32);
}

/// Снятая обязанность уходит одна; последняя уносит правило и отдаёт стол.
#[test]
fn the_last_duty_frees_the_table() {
    let (mut sim, m, other) = world(1);
    sim.set_health_rules(100, 30, 0);
    sim.set_health("a", 10); // сбор стоит, и группа дома
    let team = on_duty(&mut sim, &["a"], m);
    assert!(sim.set_duty(other, team.0, team.1, true));
    assert!(!sim.launch_nodes(m, vec![], ids(&["c"]), -1), "стол занят");
    assert!(sim.set_duty(m, team.0, team.1, false));
    assert_eq!(sim.rules_now()[0].orders, [other]);
    assert!(sim.rules_now()[0].table.is_some());
    assert!(sim.set_duty(other, team.0, team.1, false));
    assert!(sim.rules_now().is_empty());
    assert!(sim.launch_nodes(m, vec![], ids(&["c"]), -1), "стол отдан");
}

/// Второй группе стола не хватает — она ждёт и берёт первый свободный.
#[test]
fn a_second_group_waits_for_a_table() {
    let (mut sim, m, other) = world(1);
    on_duty(&mut sim, &["a"], m);
    on_duty(&mut sim, &["c"], other);
    let tables: Vec<bool> = sim.rules_now().iter().map(|r| r.table.is_some()).collect();
    assert_eq!(tables, [true, false]);
    sim.until_out("a");
    sim.until_back();
    assert!(!sim.in_squad("c"), "стол держит первая и дома");
    sim.force_tile(TWO.0, TWO.1, 1);
    sim.until_out("c");
}

/// Удалённая группа уносит обязанности с собой.
#[test]
fn a_deleted_group_drops_its_duties() {
    let (mut sim, m, _) = world(1);
    let team = on_duty(&mut sim, &["a"], m);
    assert!(sim.delete_squad(team.0, team.1));
    sim.tick();
    assert!(sim.rules_now().is_empty());
}

/// Разовые, сюжетные и вылазка за своим в обязанности не годятся.
#[test]
fn one_off_orders_are_not_duties() {
    let (mut sim, m, _) = world(1);
    let team = key(sim.new_squad_of(ids(&["a"])));
    let rule = sim.world.resource::<MissionRules>().0[m].clone();
    let odd = [
        MissionRule {
            once: true,
            ..rule.clone()
        },
        MissionRule {
            alone: Some("a".into()),
            ..rule.clone()
        },
        MissionRule {
            target: Target::Captive,
            ..rule
        },
    ];
    for bad in odd {
        sim.world.resource_mut::<MissionRules>().0[m] = bad;
        assert!(!sim.set_duty(m, team.0, team.1, true));
    }
}

/// Обязанности и стол переживают сохранение.
#[test]
fn duties_survive_a_save() {
    let yaml = include_str!("../../assets/rulesets/core.yaml");
    let mut sim = opened(Sim::new(yaml).expect("рулсет"));
    sim.add_squad();
    sim.set_tech("callsigns");
    let team = sim.squad_keys()[0];
    for id in ["vein", "purge"] {
        let def = sim.mission_index(id).expect("заказ");
        assert!(sim.set_duty(def, team.0, team.1, true));
    }
    let rules = sim.rules_now();
    assert_eq!(rules[0].orders.len(), 2);
    assert!(rules[0].table.is_some());
    let back = Sim::load_from(yaml, &sim.save().expect("снимок")).expect("загрузка");
    assert_eq!(back.rules_now(), rules);
}
