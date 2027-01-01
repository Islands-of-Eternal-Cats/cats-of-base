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
    assert!(sim.take_duty(def, team.0, team.1));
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
    assert!(sim.take_duty(easy, team.0, team.1));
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
        assert!(sim.take_duty(def, team.0, team.1));
    }
    // Первую обязанность группа могла взять тем же тиком — спрашиваем выбор.
    let nodes = sim.team_snaps();
    assert_eq!(sim.rule_snaps(&nodes)[0].next, Some(near as i32));
}

/// Игрок посылает часть группы (§12.686): остальные свободны, как у любой, а обязанности
/// ждут, пока соберутся все. Прогноз обязанностей выбора «кто остаётся» не видит.
#[test]
fn a_part_of_a_group_on_duty_goes_by_order() {
    let (mut sim, m, other) = world(1);
    let (x, y) = on_duty(&mut sim, &["a", "b"], m);
    let before = reasons(&mut sim);
    sim.set_stay_pick(ids(&["b"]));
    assert_eq!(reasons(&mut sim), before);
    assert!(sim.launch_node(other, x, y, -1));
    sim.until_out("a");
    assert!(!sim.in_squad("b"));
    assert!(sim.free_cats().contains(&"b".to_string()));
    sim.until_back();
    sim.until_out("b");
    assert!(sim.in_squad("a"), "дальше снова вся группа");
}

/// Снятая обязанность уходит одна; последняя уносит правило и отдаёт стол.
#[test]
fn the_last_duty_frees_the_table() {
    let (mut sim, m, other) = world(1);
    sim.set_health_rules(100, 30, 0);
    sim.set_health("a", 10); // сбор стоит, и группа дома
    let team = on_duty(&mut sim, &["a"], m);
    assert!(sim.take_duty(other, team.0, team.1));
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
        assert!(sim.take_duty(def, team.0, team.1));
    }
    assert!(sim.set_scout(team.0, team.1, true));
    let rules = sim.rules_now();
    assert_eq!((rules[0].orders.len(), rules[0].scout), (2, true));
    assert!(rules[0].table.is_some());
    let back = Sim::load_from(yaml, &sim.save().expect("снимок")).expect("загрузка");
    assert_eq!(back.rules_now(), rules);
}

/// Постоянные места берут по очереди: ближнее не заслоняет дальнего навсегда (§12.677).
#[test]
fn standing_places_take_turns() {
    let (mut sim, far, near) = world(1);
    sim.world.resource_mut::<MissionRules>().0[far].travel = 30;
    let team = on_duty(&mut sim, &["a"], near);
    assert!(sim.take_duty(far, team.0, team.1));
    let mut went = Vec::new();
    for _ in 0..4 {
        sim.until_out("a");
        let e = sim.only_mission();
        went.push(sim.world.get::<Mission>(e).expect("вылазка").def);
        sim.until_back();
    }
    assert_eq!(went, [near, far, near, far]);
}

/// Чья очередь закрыта, того не ждут: едут к следующему.
#[test]
fn a_closed_turn_is_skipped() {
    let (mut sim, hard, near) = world(1);
    sim.world.resource_mut::<MissionRules>().0[hard].danger = 90;
    let team = on_duty(&mut sim, &["a"], near);
    assert!(sim.take_duty(hard, team.0, team.1));
    for _ in 0..2 {
        sim.until_out("a");
        assert!(sim.mission_of(near).is_some());
        sim.until_back();
    }
}

// --- границы репутации (§12.674) -------------------------------------------------

/// Две фракции и два зеркальных заказа по 20: первый злит вторую, второй — первую.
fn torn_world() -> (Sim, [usize; 2], [usize; 2]) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(3, 1, 1);
    sim.force_tile(4, 2, 1);
    let sides = [sim.set_faction(100), sim.set_faction(100)];
    let orders = [
        sim.set_mission(1, 10, &[(0, 1)]),
        sim.set_mission(1, 10, &[(0, 1)]),
    ];
    sim.set_mission_factions(orders[0], Some(sides[0]), Some(sides[1]), 20);
    sim.set_mission_factions(orders[1], Some(sides[1]), Some(sides[0]), 20);
    (sim, sides, orders)
}

fn duty_whys(sim: &mut Sim) -> Vec<String> {
    let nodes = sim.team_snaps();
    let rules = sim.rule_snaps(&nodes);
    (rules.iter().flat_map(|r| &r.duties))
        .map(|d| d.why.clone())
        .collect()
}

/// Заказ берут, пока граница цела, — ровно до неё, и стоят со словом.
#[test]
fn a_group_on_duty_stops_at_the_floor() {
    let (mut sim, [_, foe], [order, _]) = torn_world();
    sim.world
        .resource_mut::<StandingFloors>()
        .set(foe, Some(-40));
    let team = sim.new_squad_of(vec!["a".into()]);
    assert!(sim.take_duty(order, team[0], team[1]));
    for _ in 0..600 {
        sim.tick();
        assert!(sim.standing(foe) >= -40, "граница пробита");
    }
    assert_eq!(sim.standing(foe), -40, "до самой границы ходят");
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(duty_whys(&mut sim), ["floor"]);
}

/// Без границы не держит ничто: так было до §12.674.
#[test]
fn without_a_floor_duties_ignore_politics() {
    let (mut sim, [_, foe], [order, _]) = torn_world();
    let team = sim.new_squad_of(vec!["a".into()]);
    assert!(sim.take_duty(order, team[0], team[1]));
    sim.tick_n(600);
    assert!(sim.standing(foe) <= -60);
}

/// Две группы разом границу не пробивают: ушедшая уже отняла своё.
#[test]
fn groups_in_the_field_share_one_floor() {
    let (mut sim, [_, foe], [order, _]) = torn_world();
    let twin = sim.set_mission(1, 10, &[(0, 1)]);
    sim.set_mission_factions(twin, None, Some(foe), 20);
    sim.world
        .resource_mut::<StandingFloors>()
        .set(foe, Some(-20));
    for (cat, def) in [("a", order), ("b", twin)] {
        let team = sim.new_squad_of(vec![cat.into()]);
        assert!(sim.take_duty(def, team[0], team[1]));
    }
    let mut most = 0;
    for _ in 0..300 {
        sim.tick();
        most = most.max(sim.raid_count());
        assert!(sim.standing(foe) >= -20, "граница пробита");
    }
    assert_eq!(sim.standing(foe), -20);
}

/// Фракцию ниже границы поднимают раньше прочих дел.
#[test]
fn a_faction_below_its_floor_comes_first() {
    let (mut sim, [friend, _], [order, _]) = torn_world();
    // Без сторон и с меньшим номером он при прочих равных был бы первым.
    sim.set_mission_factions(order, None, None, 0);
    let lift = sim.set_mission(1, 10, &[(0, 1)]);
    sim.set_mission_factions(lift, Some(friend), None, 20);
    let team = sim.new_squad_of(vec!["a".into()]);
    assert!(sim.take_duty(order, team[0], team[1]));
    assert!(sim.take_duty(lift, team[0], team[1]));
    let next = |sim: &mut Sim| {
        let nodes = sim.team_snaps();
        sim.rule_snaps(&nodes)[0].next
    };
    assert_eq!(next(&mut sim), Some(order as i32));
    sim.world
        .resource_mut::<StandingFloors>()
        .set(friend, Some(10));
    assert_eq!(next(&mut sim), Some(lift as i32));
}

/// Границы, которые не выполнить разом, группа называет спором, а не молчит.
#[test]
fn two_floors_at_odds_are_reported() {
    let (mut sim, [friend, foe], [order, _]) = torn_world();
    let mut floors = sim.world.resource_mut::<StandingFloors>();
    floors.set(friend, Some(20));
    floors.set(foe, Some(0));
    let team = sim.new_squad_of(vec!["a".into()]);
    assert!(sim.take_duty(order, team[0], team[1]));
    sim.tick();
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(duty_whys(&mut sim), ["clash"]);
}

/// Заявку игрока граница не держит.
#[test]
fn a_floor_does_not_bind_the_player() {
    let (mut sim, [_, foe], [order, _]) = torn_world();
    sim.world.resource_mut::<StandingFloors>().set(foe, Some(0));
    let team = sim.new_squad_of(vec!["a".into()]);
    assert!(sim.launch_node(order, team[0], team[1], -1));
}

/// Граница встаёт под нынешней репутацией, ходит шагом и не выходит за предел.
#[test]
fn a_floor_moves_by_steps_within_the_span() {
    let (mut sim, [side, _], _) = torn_world();
    let floor = |sim: &Sim| sim.world.resource::<StandingFloors>().of(side);
    sim.set_standing(side, -25);
    assert!(sim.move_floor(side, true));
    assert_eq!(floor(&sim), Some(-30));
    assert!(sim.move_floor(side, true));
    assert_eq!(floor(&sim), Some(-20));
    for _ in 0..20 {
        sim.move_floor(side, false);
    }
    assert_eq!(floor(&sim), Some(-100));
    assert!(sim.drop_floor(side) && !sim.drop_floor(side));
    assert_eq!(floor(&sim), None);
    assert!(!sim.move_floor(9, true), "такой фракции нет");
}

/// Первый раз на заказ идут по приказу игрока (§12.695): до этого его не поручить,
/// а поручённое прежде выпадает. Пройденный открыт любой группе.
#[test]
fn an_order_is_proven_by_hand_first() {
    let (mut sim, m, other) = world(1);
    let team = key(sim.new_squad_of(ids(&["a"])));
    assert!(sim.duty_fits(m) && !sim.set_duty(m, team.0, team.1, true));
    sim.world
        .resource_mut::<crate::components::AutoRaids>()
        .set(team, m, true);
    sim.tick();
    assert!(sim.rules_now().is_empty(), "не пройден — не обязанность");
    assert_eq!(sim.raid_count(), 0);

    assert!(sim.launch_node(m, team.0, team.1, -1));
    sim.until_out("a");
    sim.until_back();
    assert!(sim.set_duty(m, team.0, team.1, true));
    assert!(!sim.set_duty(other, team.0, team.1, true), "у каждого свой");
    sim.until_out("a");
}

/// Провал заказа не открывает.
#[test]
fn a_failed_order_is_not_proven() {
    let (mut sim, m, _) = world(1);
    sim.world.resource_mut::<MissionRules>().0[m].danger = 1000;
    let team = key(sim.new_squad_of(ids(&["a"])));
    assert!(sim.launch_node(m, team.0, team.1, -1));
    sim.until_out("a");
    sim.until_back();
    assert!(!sim.set_duty(m, team.0, team.1, true));
}
