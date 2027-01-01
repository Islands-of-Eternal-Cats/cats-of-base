//! Отряд — группа котов, стол — слот вылазки (§12.469).
//!
//! Схема: коридор, столы-шлюзы (тайл 1) в нижнем ряду, коты в верхнем. Отряд
//! заводится кнопкой (`new_squad`) и адресуется ключом, а не клеткой стола.

use super::*;

fn squad(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

/// Мир с `tables` столами в нижнем ряду и котами `a`, `b`, `c` наверху.
fn base(tables: i32) -> Sim {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    for i in 0..tables {
        sim.force_tile(1 + i, 2, 1);
    }
    sim
}

fn key(v: Vec<i32>) -> (i32, i32) {
    (v[0], v[1])
}

/// Отряд заводится без постройки, и отрядов может быть больше, чем столов.
#[test]
fn a_squad_needs_no_table() {
    let mut sim = base(1);
    let one = key(sim.new_squad());
    let two = key(sim.new_squad());
    assert!(sim.enlist("a", one.0, one.1));
    assert!(sim.enlist("b", two.0, two.1));
    assert_eq!(sim.squad_labels(), ["Группа 1", "Группа 2"]);
    assert_eq!(
        sim.roster_at(two.0, two.1),
        squad(&["b"]),
        "отряд из одного кота законен"
    );
}

/// Стол отряда не приводит (§12.470): пустой «Группа 1» за первым столом
/// загораживал свободных котов, а отряды заводит игрок.
#[test]
fn a_table_brings_no_squad() {
    let mut sim = base(1);
    sim.tick_n(5);
    assert!(sim.squad_labels().is_empty(), "стол стоит, отрядов нет");
    let raid = sim.set_mission(1, 30, &[(0, 5)]);
    assert!(
        sim.launch_nodes(raid, vec![], squad(&["a"]), -1),
        "свободные идут за стол без отряда"
    );
    sim.tick_n(5);
    assert!(sim.squad_labels().is_empty(), "и вылазка отряда не заводит");
}

/// Стол берёт вылазка: два отряда на один стол — уходит первый, второму
/// отказ, пока стол занят.
#[test]
fn one_table_one_raid() {
    let mut sim = base(1);
    let first = sim.set_mission(1, 30, &[(0, 5)]);
    let second = sim.set_mission(1, 30, &[(0, 5)]);
    let one = key(sim.new_squad());
    let two = key(sim.new_squad());
    sim.enlist("a", one.0, one.1);
    sim.enlist("b", two.0, two.1);

    assert!(sim.launch_node(first, one.0, one.1, -1), "первый взял стол");
    assert!(
        !sim.launch_node(second, two.0, two.1, -1),
        "все столы заняты"
    );
    assert_eq!(sim.raid_count(), 1);
}

/// Два стола — две вылазки разом, и каждый отряд садится за ближайший к себе.
#[test]
fn each_raid_takes_the_nearest_free_table() {
    let mut sim = base(5);
    let first = sim.set_mission(1, 30, &[(0, 5)]);
    let one = key(sim.new_squad());
    sim.enlist("c", one.0, one.1); // кот у правого края
    assert!(sim.launch_node(first, one.0, one.1, -1));
    let table = sim.mission_node(first).expect("вылазка");
    assert!(
        table.0 >= 4,
        "стол ближе к коту, а не первый по карте: {table:?}"
    );
}

/// Удалённый отряд отпускает котов: они становятся свободными. Отряд на
/// вылазке не удаляется.
#[test]
fn deleting_a_squad_frees_its_cats() {
    let mut sim = base(1);
    let def = sim.set_mission(1, 60, &[(0, 5)]);
    let one = key(sim.new_squad());
    sim.enlist("a", one.0, one.1);
    sim.launch_node(def, one.0, one.1, -1);
    assert!(!sim.delete_squad(one.0, one.1), "отряд в деле не удаляют");

    sim.tick_n(200);
    assert_eq!(sim.raid_left(def), None, "вылазка вернулась");
    assert!(sim.delete_squad(one.0, one.1));
    assert_eq!(sim.enlisted_at("a"), None, "кот свободен");
    assert!(sim.squad_labels().is_empty());
}

/// Смесь (этап 2): отряд и свободный кот уходят одной вылазкой за одним столом.
#[test]
fn a_squad_and_a_free_cat_go_together() {
    let mut sim = base(2);
    let def = sim.set_mission(1, 30, &[(0, 5)]);
    sim.set_squad_range(def, 1, 3);
    let one = key(sim.new_squad());
    sim.enlist("a", one.0, one.1);
    assert!(sim.launch_nodes(def, vec![one.0, one.1], squad(&["c"]), -1));
    sim.tick_n(30);
    assert!(sim.is_away("a") && sim.is_away("c"), "ушли вместе");
    assert_eq!(sim.raid_count(), 1, "одной вылазкой, одним столом");
}

/// Свободные коты на дальний заказ (этап 3): та же вылазка без отрядов — со
/// столом и брифингом.
#[test]
fn free_cats_take_a_table_for_a_far_raid() {
    let mut sim = base(1);
    let def = sim.set_mission(1, 30, &[(0, 5)]);
    sim.set_squad_range(def, 1, 3);
    assert!(sim.launch_nodes(def, vec![], squad(&["a", "b"]), -1));
    assert_eq!(sim.mission_node(def), Some((1, 2)), "заняли стол");
    sim.tick_n(30);
    assert!(sim.is_away("a") && sim.is_away("b"));
}

/// Правило отряда ждёт свободного стола, а не своего: стол занят чужой
/// вылазкой — ждёт; освободился — уходит.
#[test]
fn a_rule_waits_for_a_free_table() {
    let mut sim = base(1);
    let long = sim.set_mission(1, 60, &[(0, 5)]);
    let short = sim.set_mission(1, 20, &[(0, 5)]);
    let one = key(sim.new_squad());
    let two = key(sim.new_squad());
    sim.enlist("a", one.0, one.1);
    sim.enlist("b", two.0, two.1);
    assert!(sim.launch_node(long, one.0, one.1, -1));
    sim.set_auto_raid(short as i32, two.0, two.1);
    sim.tick_n(5);
    assert!(!sim.in_squad("b"), "стол занят — правило ждёт");
    let mut t = 0;
    while !sim.in_squad("b") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 400, "правило так и не дождалось стола");
    }
}

/// Отряды переживают сохранение: номер, имя и состав (§12.469).
#[test]
fn squads_survive_a_save() {
    let yaml = include_str!("../../assets/rulesets/core.yaml");
    let mut sim = opened(Sim::new(yaml).expect("рулсет"));
    let one = key(sim.new_squad());
    let two = key(sim.new_squad());
    assert_eq!(sim.rename_squad(two.0, two.1, "Мусорщики"), "");
    let cat = sim.unit_ids()[0].clone();
    assert!(sim.enlist(&cat, two.0, two.1));
    let before = sim.squad_labels();

    let json = sim.save().expect("снимок");
    let mut loaded = Sim::load_from(yaml, &json).expect("загрузка");
    assert_eq!(loaded.squad_labels(), before);
    assert_eq!(loaded.enlisted_at(&cat), Some(two));
    let three = key(loaded.new_squad());
    assert_ne!(three, one, "номера не переиспользуются");
    assert_eq!(three.1, 3);
}

/// Прогноз смеси без отрядов не роняет снимок (§12.469): одних свободных
/// котов считает «Окрестности», а смесь молчит. Здесь паниковал `cells[0]`.
#[test]
fn a_free_only_pick_has_no_combo_forecast() {
    let mut sim = base(1);
    sim.set_nearby_pick(squad(&["a"]));
    sim.set_squad_pick(vec![]);
    assert!(sim.combo_snap().is_none());
}

/// Пустой отряд со свободными котами не ведёт: уходят одни свободные, а
/// отряд остаётся дома и свободен.
#[test]
fn an_empty_squad_does_not_lead_free_cats() {
    let mut sim = base(2);
    let def = sim.set_mission(1, 30, &[(0, 5)]);
    sim.set_squad_range(def, 1, 3);
    let one = key(sim.new_squad());
    assert!(sim.launch_nodes(def, vec![one.0, one.1], squad(&["a", "b"]), -1));
    let other = sim.set_mission(1, 30, &[(0, 5)]);
    sim.enlist("c", one.0, one.1);
    assert!(
        sim.launch_node(other, one.0, one.1, -1),
        "пустой отряд в ту вылазку не ушёл"
    );
}

/// «+ Отряд» собирает отряд из отмеченных котов (§12.504): пустой заготовки
/// нет, отряд из одного кота законен.
#[test]
fn a_new_squad_is_made_of_the_picked_cats() {
    let mut sim = base(1);
    let one = key(sim.new_squad_of(squad(&["a", "c"])));
    assert_eq!(sim.roster_at(one.0, one.1), squad(&["a", "c"]));
    let two = key(sim.new_squad_of(squad(&["b"])));
    assert_eq!(sim.roster_at(two.0, two.1), squad(&["b"]));
    assert_eq!(sim.squad_labels(), ["Группа 1", "Группа 2"]);
}

/// Котов, уже числящихся в отряде, и ушедших новый отряд не берёт; не годен
/// никто — отряда нет.
#[test]
fn a_new_squad_takes_only_free_cats() {
    let mut sim = base(1);
    let one = key(sim.new_squad_of(squad(&["a"])));
    assert!(
        sim.new_squad_of(squad(&["a", "nobody"])).is_empty(),
        "годных нет — отряда нет"
    );
    assert_eq!(sim.squad_labels(), ["Группа 1"]);
    let two = key(sim.new_squad_of(squad(&["a", "b"])));
    assert_eq!(
        sim.roster_at(two.0, two.1),
        squad(&["b"]),
        "a остался в первом"
    );
    assert_eq!(sim.roster_at(one.0, one.1), squad(&["a"]));
}

/// Дежурный, который ведёт свободных котов, группы при загрузке не заводит
/// (§12.533). Его временная приписка называет стол вылазки, и загрузка
/// принимала её за отряд старого сейва: появлялась пустая «Группа 1», и вылазка
/// переписывалась на неё.
#[test]
fn a_lent_operator_does_not_found_a_squad_on_load() {
    let yaml = include_str!("../../assets/rulesets/core.yaml");
    let mut live = opened(Sim::new(yaml).expect("рулсет"));
    // Стол без отряда: свободные коты уходят из-за него сами.
    let fixed = live.tile_index("briefing_table").expect("стол");
    live.world.resource_mut::<BaseMap>().note_erected(fixed);
    let table = live.structure_index("muster").expect("место брифинга");
    live.force_structure(table, 3, 10);
    let def = live.mission_index("junkyard").expect("заказ");
    assert!(live.launch_nodes(def, vec![], vec!["sp2".into()], -1));
    let mut q = live.world.query::<&Mission>();
    let node = q.single(&live.world).expect("вылазка").node;
    let cat = live.entity_of("sp3");
    live.world.entity_mut(cat).insert(Posted {
        spot: node,
        picked: false,
    });

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(yaml, &json).expect("загрузка");
    assert!(
        loaded.world.resource::<Teams>().list.is_empty(),
        "групп игрок не заводил",
    );
    let mut q = loaded.world.query::<&Mission>();
    let crew = q.single(&loaded.world).expect("вылазка").crew;
    assert_eq!(crew, None, "вылазка осталась без группы");
    assert_eq!(loaded.post_of("sp3"), Some(node), "и дежурный при ней");
}

/// Группа `a`+`b`, из которой ушёл один `a`, и второй заказ (§12.616).
fn split() -> (Sim, (i32, i32), usize, usize) {
    let mut sim = base(3);
    let first = sim.set_mission(1, 60, &[(0, 5)]);
    let second = sim.set_mission(1, 200, &[(0, 5)]);
    let team = key(sim.new_squad());
    sim.enlist("a", team.0, team.1);
    sim.enlist("b", team.0, team.1);
    sim.set_stay_pick(squad(&["b"]));
    assert!(sim.launch_node(first, team.0, team.1, -1));
    (sim, team, first, second)
}

fn part(sim: &mut Sim, def: usize) -> Option<((i32, i32), u32)> {
    let e = sim.mission_of(def).expect("вылазка");
    sim.world.get::<Mission>(e).unwrap().part
}

/// Остаток группы уходит вторым отрядом и из группы не выходит.
#[test]
fn the_rest_of_a_busy_group_goes_as_a_second_squad() {
    let (mut sim, team, first, second) = split();
    assert_eq!(sim.free_cats(), squad(&["b", "c"]), "b свободен на вылазку");
    assert!(sim.launch_nodes(second, vec![], squad(&["b"]), -1));
    sim.tick_n(30);
    assert!(sim.is_away("a") && sim.is_away("b"));
    assert_eq!(sim.raid_count(), 2);
    assert_eq!(part(&mut sim, first), None);
    assert_eq!(part(&mut sim, second), Some((team, 2)));
    assert_eq!(sim.enlisted_at("b"), Some(team));
    assert_eq!(
        sim.roster_of(team.0, team.1),
        squad(&["a"]),
        "у группы — её отряд"
    );
}

/// Без ушедшей группы кот остаётся за ней: один он не свободен.
#[test]
fn a_cat_of_a_group_at_home_is_not_free() {
    let mut sim = base(2);
    let def = sim.set_mission(1, 60, &[(0, 5)]);
    let team = key(sim.new_squad());
    sim.enlist("a", team.0, team.1);
    assert!(!sim.launch_nodes(def, vec![], squad(&["a"]), -1));
    assert_eq!(sim.free_cats(), squad(&["b", "c"]));
}

/// Первый отряд вернулся, второй ещё в поле: группа ходит теми, кто дома.
#[test]
fn a_returned_group_goes_without_its_second_squad() {
    let (mut sim, team, first, second) = split();
    assert!(sim.launch_nodes(second, vec![], squad(&["b"]), -1));
    for _ in 0..400 {
        sim.tick_n(1);
        if sim.mission_of(first).is_none() {
            break;
        }
    }
    assert!(sim.mission_of(first).is_none() && sim.is_away("b"));
    assert_eq!(sim.roster_of(team.0, team.1), squad(&["a"]));
    assert!(sim.unfit_of(team.0, team.1).is_empty(), "b сбора не держит");
    assert!(sim.launch_node(first, team.0, team.1, -1));
    sim.tick_n(30);
    assert!(sim.is_away("a"));
}

/// Рядом с базой и наружу без заказа остаток ходит так же, а номера второго и
/// третьего отрядов разные.
#[test]
fn the_rest_scavenges_and_marches_out() {
    let (mut sim, team, _, second) = split();
    // Пока группа на базе, новичок ушёл бы с ней (§12.694).
    sim.tick_until_away("a");
    sim.enlist("c", team.0, team.1);
    assert!(sim.sortie(vec![], squad(&["c"]), -1));
    assert!(sim.launch_nodes(second, vec![], squad(&["b"]), -1));
    assert_eq!(part(&mut sim, second), Some((team, 3)));

    let (mut sim, team, _, _) = split();
    let near = sim.set_mission(1, 30, &[(0, 5)]);
    sim.set_nearby(near);
    assert!(sim.scavenge(near, squad(&["b"]), -1));
    assert_eq!(part(&mut sim, near), Some((team, 2)));
}

/// Группу увёл чужой отряд — её остаток первый под этим именем, следующий второй.
#[test]
fn numbers_start_from_one_when_the_group_follows_another() {
    let mut sim = sim_from(&["#######", "#abcde#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    for x in 1..4 {
        sim.force_tile(x, 2, 1);
    }
    let defs: Vec<usize> = (0..3).map(|_| sim.set_mission(1, 200, &[(0, 5)])).collect();
    sim.set_squad_range(defs[0], 1, 5);
    let claw = key(sim.new_squad());
    let magic = key(sim.new_squad());
    sim.enlist("a", claw.0, claw.1);
    for id in ["b", "c", "d"] {
        sim.enlist(id, magic.0, magic.1);
    }
    sim.set_stay_pick(squad(&["c", "d"]));
    let both = vec![claw.0, claw.1, magic.0, magic.1];
    assert!(sim.launch_nodes(defs[0], both, vec![], -1));
    assert!(sim.launch_nodes(defs[1], vec![], squad(&["c"]), -1));
    assert!(sim.launch_nodes(defs[2], vec![], squad(&["d"]), -1));
    assert_eq!(part(&mut sim, defs[1]), Some((magic, 1)));
    assert_eq!(part(&mut sim, defs[2]), Some((magic, 2)));
}

/// Номер отряда переживает сохранение.
#[test]
fn a_second_squad_survives_a_save() {
    let (mut sim, team, _, second) = split();
    assert!(sim.launch_nodes(second, vec![], squad(&["b"]), -1));
    let json = sim.save().expect("снимок");
    let snap: serde_json::Value = serde_json::from_str(&json).expect("разбор");
    let parts: Vec<_> = snap["entities"]
        .as_array()
        .expect("сущности")
        .iter()
        .filter_map(|e| e["mission"].get("part"))
        .collect();
    assert_eq!(parts, [&serde_json::json!([[team.0, team.1], 2])]);
}

/// Группа на автоповторе ждёт ушедших вторым отрядом: сбор у правила полный.
#[test]
fn a_rule_waits_for_the_second_squad() {
    let (mut sim, team, first, second) = split();
    assert!(sim.launch_nodes(second, vec![], squad(&["b"]), -1));
    while sim.mission_of(first).is_some() {
        sim.tick_n(1);
    }
    sim.set_auto_raid(first as i32, team.0, team.1);
    sim.tick_n(5);
    assert!(sim.is_away("b"));
    assert!(sim.mission_of(first).is_none(), "ждёт b");
}

/// Первым в списке группы стоит тот, кто её и поведёт (§12.630): при равной
/// ступени решает сама «Реакция», а не имя. От выбора «кто идёт» он не зависит:
/// снятый с вылазки проводник не уезжает из-под курсора (§12.524).
#[test]
fn the_chief_of_a_team_is_the_quickest_even_when_left_at_home() {
    let mut sim = base(1);
    let (x, y) = key(sim.new_squad());
    sim.set_stat_steps("reflex", &[5]);
    for (cat, reflex) in [("a", 5), ("b", 7), ("c", 4)] {
        sim.set_stat(cat, 0, reflex);
        assert!(sim.enlist(cat, x, y));
    }
    assert_eq!(sim.chief_of(x, y), "b", "ступень одна, реакция выше у b");
    sim.set_stay_pick(squad(&["b"]));
    assert_eq!(sim.roster_of(x, y), squad(&["a", "c"]), "b остаётся дома");
    assert_eq!(sim.chief_of(x, y), "b", "и всё равно стоит первым");
    // Ниже первой ступени не ведёт никто.
    for cat in ["a", "b", "c"] {
        sim.set_stat(cat, 0, 4);
    }
    assert_eq!(sim.chief_of(x, y), "");
}
