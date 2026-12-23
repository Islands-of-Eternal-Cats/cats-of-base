//! Автоповтор всем отрядом (§12.525): группы и свободные коты вместе, стол
//! остаётся за отрядом, пока правило стоит.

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

/// Смесь ходит кругами целиком: группы и свободный кот.
#[test]
fn a_mixed_squad_repeats_whole() {
    let (mut sim, m, _) = world(1);
    let one = key(sim.new_squad_of(ids(&["a"])));
    let two = key(sim.new_squad_of(ids(&["b"])));
    assert!(sim.set_auto_squad(m, vec![one.0, one.1, two.0, two.1], ids(&["c"])));
    for _ in 0..2 {
        sim.until_out("c");
        assert!(["a", "b", "c"].iter().all(|c| sim.in_squad(c)));
        assert!(!sim.in_squad("d"));
        sim.until_back();
    }
    assert_eq!(sim.rules_now().len(), 1, "правило стоит");
}

/// Одни свободные коты — тоже отряд: правило стоит на них без группы.
#[test]
fn free_cats_repeat_without_a_group() {
    let (mut sim, m, _) = world(1);
    assert!(sim.set_auto_squad(m, vec![], ids(&["a", "b"])));
    sim.until_out("a");
    sim.until_back();
    sim.until_out("b");
}

/// Отряд не распускается: дома его свободный кот не свободен ни для кого.
#[test]
fn a_free_cat_on_a_rule_is_taken() {
    let (mut sim, m, other) = world(2);
    sim.set_health_rules(100, 30, 0);
    sim.set_health("b", 10); // сбор стоит, и отряд дома
    assert!(sim.set_auto_squad(m, vec![], ids(&["a", "b"])));
    sim.tick_n(3);
    assert!(!sim.in_squad("a"), "правило ждёт раненого");
    assert!(!sim.free_cats().contains(&"a".to_string()));
    assert!(!sim.launch_nodes(other, vec![], ids(&["a"]), -1));
    assert!(!sim.scavenge(other, ids(&["a"]), -1));
    assert!(!sim.sortie(vec![], ids(&["a"]), -1));
    assert!(
        sim.launch_nodes(other, vec![], ids(&["c"]), -1),
        "второй стол цел"
    );
}

/// Стол занят и между вылазками: разовой вылазке нужен второй.
#[test]
fn the_rule_keeps_its_table() {
    let (mut sim, m, other) = world(1);
    sim.set_health_rules(100, 30, 0);
    sim.set_health("a", 10);
    assert!(sim.set_auto_squad(m, vec![], ids(&["a"])));
    assert_eq!(sim.raid_count(), 0);
    assert!(
        !sim.launch_nodes(other, vec![], ids(&["c"]), -1),
        "стол занят"
    );
    let id = sim.rules_now()[0].id;
    assert!(sim.drop_auto_squad(id));
    assert!(
        sim.launch_nodes(other, vec![], ids(&["c"]), -1),
        "стол отдан"
    );
}

/// Второму правилу стола не хватает — оно ждёт и берёт первый свободный.
#[test]
fn a_second_rule_waits_for_a_table() {
    let (mut sim, m, other) = world(1);
    assert!(sim.set_auto_squad(m, vec![], ids(&["a"])));
    assert!(sim.set_auto_squad(other, vec![], ids(&["c"])));
    let tables: Vec<bool> = sim.rules_now().iter().map(|r| r.table.is_some()).collect();
    assert_eq!(tables, [true, false]);
    sim.until_out("a");
    sim.until_back();
    assert!(!sim.in_squad("c"), "стол держит первый и дома");
    sim.force_tile(TWO.0, TWO.1, 1);
    sim.until_out("c");
}

/// Кого оставили дома, правило помнит: повторяется собранный отряд (§12.524).
#[test]
fn the_rule_remembers_who_stays() {
    let (mut sim, m, _) = world(1);
    let one = key(sim.new_squad_of(ids(&["a", "b"])));
    sim.set_stay_pick(ids(&["b"]));
    assert!(sim.set_auto_squad(m, vec![one.0, one.1], vec![]));
    for _ in 0..2 {
        sim.until_out("a");
        assert!(!sim.in_squad("b"));
        sim.until_back();
    }
}

/// Зачисленный в группу свободный из отряда выходит; пустой отряд снимается.
#[test]
fn enlisting_a_cat_takes_it_off_the_rule() {
    let (mut sim, m, _) = world(1);
    assert!(sim.set_auto_squad(m, vec![], ids(&["a", "b"])));
    sim.new_squad_of(ids(&["a"]));
    // `a` не свободен, но на базе и не в группе: команда игрока сильнее.
    assert_eq!(sim.rules_now()[0].units, ["b"]);
    sim.new_squad_of(ids(&["b"]));
    assert!(sim.rules_now().is_empty());
}

/// Удалённая группа выпадает, остальные ходят дальше.
#[test]
fn a_deleted_group_leaves_the_squad() {
    let (mut sim, m, _) = world(1);
    let one = key(sim.new_squad_of(ids(&["a"])));
    assert!(sim.set_auto_squad(m, vec![one.0, one.1], ids(&["c"])));
    assert!(sim.delete_squad(one.0, one.1));
    sim.until_out("c");
    assert!(!sim.in_squad("a"));
}

/// Отзыв снимает правило и у отряда без групп (§12.440).
#[test]
fn recalling_a_loose_auto_squad_lifts_the_rule() {
    let (mut sim, m, _) = world(1);
    assert!(sim.set_auto_squad(m, vec![], ids(&["c"])));
    sim.tick();
    assert!(sim.in_squad("c") && !sim.is_away("c"));
    assert!(sim.cancel_mission(m));
    assert!(sim.rules_now().is_empty());
}

/// Выполненный навсегда заказ стола не держит.
#[test]
fn a_spent_order_frees_the_table() {
    let (mut sim, m, _) = world(1);
    sim.world.resource_mut::<MissionRules>().0[m].once = true;
    assert!(sim.set_auto_squad(m, vec![], ids(&["a"])));
    sim.until_out("a");
    sim.until_back();
    sim.tick();
    assert!(sim.rules_now().is_empty());
}

/// Правило, его состав и стол переживают сохранение.
#[test]
fn an_auto_squad_survives_a_save() {
    let yaml = include_str!("../../assets/rulesets/core.yaml");
    let mut sim = opened(Sim::new(yaml).expect("рулсет"));
    sim.add_squad();
    sim.set_tech("callsigns");
    sim.dismiss("sp3");
    let one = sim.squad_keys()[0];
    sim.set_stay_pick(ids(&["sp2"]));
    assert!(sim.set_auto_squad(0, vec![one.0, one.1], ids(&["sp3"])));
    let rules = sim.rules_now();
    assert!(rules[0].table.is_some());
    let back = Sim::load_from(yaml, &sim.save().expect("снимок")).expect("загрузка");
    assert_eq!(back.rules_now(), rules);
}

/// Правило, поставленное отряду в поле, повторяет его состав: свободный — с
/// ним, оставшийся дома — дома.
#[test]
fn a_rule_set_in_the_field_repeats_that_squad() {
    let (mut sim, m, _) = world(1);
    let one = key(sim.new_squad_of(ids(&["a", "b"])));
    sim.set_stay_pick(ids(&["b"]));
    assert!(sim.launch_nodes(m, vec![one.0, one.1], ids(&["c"]), -1));
    sim.until_out("a");
    assert!(sim.set_auto_squad(m, vec![one.0, one.1], vec![]));
    let rule = sim.rules_now().remove(0);
    assert_eq!((rule.units, rule.home), (ids(&["c"]), ids(&["b"])));
    assert_eq!(rule.table, Some(ONE), "стол тот же");
    sim.until_back();
    sim.until_out("c");
    assert!(sim.in_squad("a") && !sim.in_squad("b"));
}
