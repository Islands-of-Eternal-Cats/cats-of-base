//! Работники на заказе (§12.522): отряд идёт любого размера, а предел заказа
//! меряет тех, кто на нём работает. Прочие идут вместе и ждут рядом.

use super::*;
use crate::missions::{Hand, pick_workers};

const GATE: (i32, i32) = (3, 1);

fn ids(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

impl Sim {
    /// Кто работает на единственной вылазке; пусто — работают все.
    pub(super) fn workers_now(&mut self) -> Vec<String> {
        let mut q = self.world.query::<&Mission>();
        q.single(&self.world).expect("одна вылазка").workers.clone()
    }

    /// Дождаться, пока вылазка закончится.
    fn until_home(&mut self) {
        for _ in 0..600 {
            self.tick();
            if self.raid_count() == 0 {
                return;
            }
        }
        panic!("вылазка не закончилась");
    }
}

/// Три кота у шлюза и заказ, на котором работают не больше `most`.
fn world(most: usize) -> (Sim, usize, usize) {
    let mut sim = sim_from(&["#######", "#a.c.b#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    let raid = sim.set_skill("raid", &[10, 20, 30]);
    let m = sim.set_mission(1, 20, &[(0, 5)]);
    sim.set_squad_range(m, 1, most);
    sim.set_mission_work(m, 40);
    (sim, m, raid)
}

/// Отряд больше предела уходит весь, а срок и опыт — по работникам.
#[test]
fn a_big_squad_goes_and_only_the_limit_works() {
    let (mut sim, m, raid) = world(2);
    assert!(sim.launch(m, ids(&["a", "b", "c"])), "заявка принята");
    assert_eq!(sim.workers_now(), ["a", "b"], "равные — по id");
    let span = sim.mission_span_of(m, 2);
    while !["a", "b", "c"].iter().all(|c| sim.is_away(c)) {
        sim.tick();
    }
    assert_eq!(sim.mission_span(), Some(span), "работают двое");
    sim.until_home();
    assert!(sim.xp_of("a", raid) > 0 && sim.xp_of("b", raid) > 0);
    assert_eq!(sim.xp_of("c", raid), 0, "ждавший не научился");
}

/// Без выбора игрока работают сильнейшие.
#[test]
fn the_core_picks_the_strongest() {
    let (mut sim, m, _) = world(1);
    sim.set_skill_level("c", "raid", 2);
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    assert_eq!(sim.workers_now(), ["c"]);
}

/// Выбор игрока сильнее умолчания, действует один раз и только на тот отряд,
/// для которого сделан.
#[test]
fn the_player_picks_who_works() {
    let (mut sim, m, raid) = world(1);
    sim.set_skill_level("c", "raid", 2);
    sim.set_workers(m, ids(&["b"]), ids(&["c", "b", "a"]));
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    assert_eq!(sim.workers_now(), ["b"]);
    sim.until_home();
    // Поработав, `b` догнал `c` навыком — возвращаем разницу.
    sim.set_xp("b", raid, 0);
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    assert_eq!(sim.workers_now(), ["c"], "второй раз выбирает ядро");
    sim.until_home();

    sim.set_workers(m, ids(&["b"]), ids(&["b", "c"]));
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    assert_eq!(sim.workers_now(), ["c"], "отряд другой — выбор не о нём");
}

/// Выбор больше предела не действует: предел заказа обойти нельзя.
#[test]
fn a_pick_over_the_limit_is_ignored() {
    let (mut sim, m, _) = world(1);
    sim.set_workers(m, ids(&["b", "c"]), ids(&["a", "b", "c"]));
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    assert_eq!(sim.workers_now(), ["a"]);
}

/// Поставить можно и меньше предела — остальные ждут.
#[test]
fn the_player_may_put_fewer_to_work() {
    let (mut sim, m, _) = world(3);
    sim.set_workers(m, ids(&["b"]), ids(&["a", "b", "c"]));
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    assert_eq!(sim.workers_now(), ["b"]);
}

/// Плата заказа — с работников; ждущий платит простоем.
#[test]
fn the_waiting_cat_pays_for_idling_only() {
    let (mut sim, _, _) = world(1);
    let m = sim.set_risky_mission(1, 20, 0, 300, &[]);
    sim.set_mission_work(m, 40);
    sim.set_needs(10_000, 100, 1);
    sim.set_drain(5);
    sim.set_toil(2, 1);
    for cat in ["a", "b", "c"] {
        sim.set_energy(cat, 10_000);
    }
    assert!(sim.launch(m, ids(&["a", "b"])));
    while !sim.is_away("a") {
        sim.tick();
    }
    let (a, b) = (sim.energy_of("a"), sim.energy_of("b"));
    let span = sim.mission_span().expect("ушли");
    while sim.mission_left().is_some_and(|l| l > 1) {
        sim.tick();
    }
    let (a, b) = (a - sim.energy_of("a"), b - sim.energy_of("b"));
    // Дорога у обоих одна; разница — плата заказа против сорока тиков простоя.
    assert_eq!(a - b, 300 - 40, "потратили {a} и {b} за {span}");
}

/// Провал бьёт по работникам: ждавшие целы и на свободе.
#[test]
fn a_failure_hurts_only_the_workers() {
    let (mut sim, _, _) = world(1);
    let m = sim.set_risky_mission(1, 20, 100, 0, &[]);
    sim.set_mission_work(m, 20);
    sim.set_mission_harm(m, 40);
    sim.set_rescue_mission(1, 20, 0);
    sim.set_health_rules(100, 10, 1);
    for cat in ["a", "b", "c"] {
        sim.set_health(cat, 100);
    }
    sim.set_workers(m, ids(&["b"]), ids(&["a", "b", "c"]));
    assert!(sim.launch(m, ids(&["a", "b", "c"])));
    sim.until_home();
    assert!(sim.is_captive("b"), "в плену работник, а не первый по id");
    assert!(!sim.is_captive("a") && !sim.is_captive("c"));
    assert_eq!(sim.health_of("a"), 100, "ждавший цел");
    assert_eq!(sim.raids_of("a"), vec![], "и в деле вылазки нет");
}

/// Разведка: внутрь идёт один, а заметен весь отряд.
#[test]
fn a_stealth_order_counts_every_paw_outside() {
    let (mut sim, _, _) = world(1);
    let m = sim.set_risky_mission(1, 20, 1, 0, &[]);
    sim.set_stealth_mission(m);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    let alone = sim.node_dangers(GATE.0, GATE.1)[m];
    assert!(sim.enlist("b", GATE.0, GATE.1) && sim.enlist("c", GATE.0, GATE.1));
    assert_eq!(sim.node_dangers(GATE.0, GATE.1)[m], alone * 3);
}

/// Прогноз считает тех же, кто и правда встанет на заказ (инвариант 14).
#[test]
fn the_forecast_counts_the_workers() {
    let (mut sim, _, _) = world(1);
    let m = sim.set_risky_mission(1, 20, 4, 0, &[(0, 4)]);
    for cat in ["a", "b", "c"] {
        assert!(sim.enlist(cat, GATE.0, GATE.1));
    }
    sim.set_skill_level("c", "raid", 1);
    let (_, shares) = sim.node_forecast(GATE.0, GATE.1, false);
    assert_eq!(shares[m], 50, "сила двух, а не четырёх");
    assert!(sim.launch_node(m, GATE.0, GATE.1, -1));
    assert_eq!(sim.workers_now(), ["c"]);
    sim.until_home();
    assert_eq!(sim.item_total(0), 2, "и добыча та, что обещали");
}

/// Полевой отряд ставит на каждый заказ своих: уставшие ждут, пока работают
/// другие.
#[test]
fn a_field_squad_picks_workers_for_every_order() {
    let (mut sim, near, raid) = world(1);
    sim.world.resource_mut::<FieldRules>().pace = 5;
    let far = sim.set_mission(1, 10, &[(0, 3)]);
    let a = sim.set_site("Ближний", (2, 0));
    let b = sim.set_site("Дальний", (4, 0));
    sim.set_mission_site(near, a);
    sim.set_mission_site(far, b);
    let (x, y) = GATE;
    for cat in ["a", "b", "c"] {
        assert!(sim.enlist(cat, x, y));
    }
    assert!(sim.sortie(vec![x, y], vec![], -1), "трое снаружи");
    while !["a", "b", "c"].iter().all(|c| sim.is_away(c)) {
        sim.tick();
    }
    sim.set_workers(near, ids(&["b"]), ids(&["a", "b", "c"]));
    assert!(
        sim.field_order(x, y, near, -1),
        "отряд больше предела берут"
    );
    assert_eq!(sim.workers_now(), ["b"]);
    sim.tick_n(80);
    assert!(sim.xp_of("b", raid) > 0);
    assert_eq!(sim.xp_of("a", raid), 0);
    assert!(sim.workers_now().is_empty(), "заказ сделан — выбор снят");

    sim.set_workers(far, ids(&["c"]), ids(&["a", "b", "c"]));
    assert!(sim.field_order(x, y, far, -1));
    assert_eq!(sim.workers_now(), ["c"]);
}

fn hand(sim: &mut Sim, id: &str, force: i32, guide: i32, abilities: u64) -> Hand {
    Hand {
        cat: sim.entity_of(id),
        id: id.into(),
        force,
        guide,
        abilities,
        collects: false,
        tired: 0,
    }
}

/// Кто несёт нужное заказу, идёт первым, как бы слаб ни был.
#[test]
fn the_pick_never_leaves_a_required_ability_behind() {
    let (mut sim, m, _) = world(1);
    let mut rule = sim.world.resource::<MissionRules>().0[m].clone();
    rule.abilities = 1;
    let hands = vec![hand(&mut sim, "a", 9, 0, 0), hand(&mut sim, "b", 1, 0, 1)];
    let b = sim.entity_of("b");
    assert_eq!(pick_workers(&rule, false, 1, hands), vec![b]);
}

/// Проводник вытесняет последнего по силе, только если исход с ним лучше.
#[test]
fn the_pick_takes_a_guide_who_pays_off() {
    let (mut sim, m, _) = world(2);
    let rule = sim.world.resource::<MissionRules>().0[m].clone();
    let (a, b, c) = (sim.entity_of("a"), sim.entity_of("b"), sim.entity_of("c"));
    let near = vec![
        hand(&mut sim, "a", 4, 0, 0),
        hand(&mut sim, "b", 3, 0, 0),
        hand(&mut sim, "c", 2, 2, 0),
    ];
    assert_eq!(pick_workers(&rule, false, 2, near), vec![a, c]);
    let weak = vec![
        hand(&mut sim, "a", 1, 0, 0),
        hand(&mut sim, "b", 9, 0, 0),
        hand(&mut sim, "c", 0, 1, 0),
    ];
    assert_eq!(pick_workers(&rule, false, 1, weak), vec![b]);
}

/// Вымотанного без нужды не ставят: свежий слабый полезнее.
#[test]
fn the_pick_spares_the_tired() {
    let (mut sim, m, _) = world(1);
    let rule = sim.world.resource::<MissionRules>().0[m].clone();
    let mut tired = hand(&mut sim, "a", 9, 3, 0);
    tired.tired = 1;
    let fresh = hand(&mut sim, "b", 1, 0, 0);
    let b = sim.entity_of("b");
    assert_eq!(pick_workers(&rule, false, 1, vec![tired, fresh]), vec![b]);
}

/// Работники переживают сохранение: загруженная вылазка кончается тем же.
#[test]
fn the_workers_survive_a_save() {
    let yaml = include_str!("../../assets/rulesets/core.yaml");
    let mut live = opened(Sim::new(yaml).expect("рулсет"));
    let node = live.add_squad();
    let crew = live.roster_of(node.0, node.1);
    let def = (0..live.world.resource::<MissionRules>().0.len())
        .find(|&d| {
            live.set_workers(d, crew[1..2].to_vec(), crew.clone());
            live.launch_node(d, node.0, node.1, -1)
        })
        .expect("хоть один заказ открыт");
    assert_eq!(live.workers_now(), crew[1..2], "заказ {def}");
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(yaml, &json).expect("загрузка");
    assert_eq!(loaded.workers_now(), crew[1..2]);
}

/// Мир с группой из всех троих и её ключом.
fn grouped() -> (Sim, usize, (i32, i32)) {
    let (mut sim, m, _) = world(3);
    let key = sim.new_squad_of(ids(&["a", "b", "c"]));
    (sim, m, (key[0], key[1]))
}

/// Из группы берут часть (§12.524): оставленный работает на базе, в группе
/// остаётся, а второй раз ту же группу не послать.
#[test]
fn a_group_may_leave_someone_home() {
    let (mut sim, m, (x, y)) = grouped();
    sim.set_stay_pick(ids(&["b"]));
    assert_eq!(
        sim.roster_of(x, y),
        ["a", "c"],
        "прогноз и заявка — по идущим"
    );
    assert!(sim.launch_node(m, x, y, -1));
    while !(sim.is_away("a") && sim.is_away("c")) {
        sim.tick();
    }
    assert!(!sim.is_away("b") && !sim.in_squad("b"));
    assert_eq!(sim.roster_of(x, y), ["a", "c"], "ушедшие — те же");
    assert!(!sim.launch_node(m, x, y, -1), "группа в деле");
    sim.until_home();
    assert_eq!(sim.roster_of(x, y), ["a", "b", "c"], "группа прежняя");
}

/// Оставленный дома сбора не держит: спящего ждать незачем.
#[test]
fn the_one_left_home_does_not_hold_the_muster() {
    let (mut sim, _, (x, y)) = grouped();
    sim.set_health_rules(100, 30, 1);
    sim.set_health("b", 10);
    assert_eq!(sim.unfit_of(x, y), ["b"]);
    sim.set_stay_pick(ids(&["b"]));
    assert!(sim.unfit_of(x, y).is_empty());
}

/// Оставить можно любого, но не всех: пустая группа никуда не идёт.
#[test]
fn a_group_left_home_whole_does_not_go() {
    let (mut sim, m, (x, y)) = grouped();
    sim.set_stay_pick(ids(&["a", "b", "c"]));
    assert!(!sim.launch_node(m, x, y, -1));
}

/// Правило ходит всей группой: разовый выбор оно не читает и не тратит.
#[test]
fn the_rule_takes_the_whole_group() {
    let (mut sim, m, (x, y)) = grouped();
    assert!(sim.set_auto_raid(m as i32, x, y));
    sim.set_stay_pick(ids(&["b"]));
    sim.tick();
    assert!(["a", "b", "c"].iter().all(|c| sim.in_squad(c)));
}

/// Смесь группы со свободным берёт ту же часть.
#[test]
fn a_mixed_squad_leaves_the_same_cat_home() {
    let (mut sim, m, (x, y)) = grouped();
    sim.dismiss("c");
    sim.set_stay_pick(ids(&["b"]));
    assert!(sim.launch_nodes(m, vec![x, y], ids(&["c"]), -1));
    assert!(sim.in_squad("a") && sim.in_squad("c") && !sim.in_squad("b"));
}

/// И «Дойти сюда» — тоже, а выбор после ухода забыт.
#[test]
fn a_sortie_leaves_the_same_cat_home() {
    let (mut sim, _, (x, y)) = grouped();
    sim.set_stay_pick(ids(&["b"]));
    assert!(sim.sortie(vec![x, y], Vec::new(), -1));
    assert!(sim.in_squad("a") && sim.in_squad("c") && !sim.in_squad("b"));
    assert!(sim.stay_pick.is_empty());
}

/// Ждущий, которому хватит стоять, но не работать, уйти не мешает — и назван
/// отдельно от того, кто мешает (§12.555). Дома и снаружи одинаково.
#[test]
fn the_waiting_cat_too_weak_to_work_is_named_apart() {
    let (mut sim, m, _) = world(1);
    sim.set_needs(100, 0, 0);
    sim.world.resource_mut::<MissionRules>().0[m].toll = 50;
    let (x, y) = GATE;
    for cat in ["a", "b", "c"] {
        assert!(sim.enlist(cat, x, y));
    }
    let names = |list: &[crate::snapshot::FieldShort]| -> Vec<String> {
        list.iter().map(|s| s.unit.clone()).collect()
    };
    assert!(sim.sortie(vec![x, y], vec![], -1));
    while !["a", "b", "c"].iter().all(|c| sim.is_away(c)) {
        sim.tick();
    }
    sim.set_energy("a", 100);
    sim.set_energy("b", 65);
    sim.set_energy("c", 100);
    let mission = sim.only_mission();
    sim.set_workers(m, ids(&["a"]), ids(&["a", "b", "c"]));
    let (why, _, shorts, weak) = sim.field_gate_full(mission, m, None);
    assert_eq!((why, shorts.len()), ("", 0), "ждать ему по силам");
    assert_eq!(names(&weak), ["b"]);
    // Поставили — и он же теперь мешает: недостача та же.
    let pct = weak[0].pct;
    sim.set_workers(m, ids(&["b"]), ids(&["a", "b", "c"]));
    let (why, _, shorts, weak) = sim.field_gate_full(mission, m, None);
    assert_eq!((why, names(&shorts)), ("tired", ids(&["b"])));
    assert_eq!(shorts[0].pct, pct);
    assert!(weak.is_empty());
}

/// Дома мерят выспавшимся: не потянет работой только тот, кому мало и полной.
#[test]
fn at_home_a_weak_waiter_is_one_whom_sleep_does_not_help() {
    let (mut sim, m, _) = world(1);
    sim.set_needs(100, 0, 0);
    let (x, y) = GATE;
    for cat in ["a", "b"] {
        assert!(sim.enlist(cat, x, y));
    }
    sim.set_workers(m, ids(&["a"]), ids(&["a", "b"]));
    sim.world.resource_mut::<MissionRules>().0[m].toll = 50;
    sim.set_energy("b", 1);
    let (_, nevers, weaks) = sim.node_rests(x, y);
    assert!(nevers[m].is_empty() && weaks[m].is_empty(), "выспится");
    sim.world.resource_mut::<MissionRules>().0[m].toll = 200;
    let (_, nevers, weaks) = sim.node_rests(x, y);
    assert_eq!(nevers[m].len(), 1);
    assert_eq!(nevers[m][0].unit, "a");
    assert_eq!(weaks[m].len(), 1);
    assert_eq!(weaks[m][0].unit, "b");
}
