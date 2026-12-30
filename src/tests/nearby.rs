//! «Пошарить рядом» (§12.349): заказ без отряда — свободные коты идут без
//! стола брифинга и без слота вылазки; добыча убывает до круга пола.

use super::*;

const EXIT: i16 = 3;
const GATE: (i32, i32) = (1, 3);

/// Комната со шлюзом и двумя котами; стола нет. Заказ без отряда: состав от
/// одного до трёх, добыча убывает — 3 лома, потом круг пола 1 и 5.
fn yard() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#.....#", "#..a.b#", "#.....#", "#######"]);
    sim.set_exit(EXIT, true);
    sim.force_tile(GATE.0, GATE.1, EXIT);
    let def = sim.set_mission(1, 20, &[]);
    sim.set_squad_range(def, 1, 3);
    sim.set_nearby(def);
    sim.set_yields(def, &[&[(0, 3)]], &[&[(0, 1)], &[(0, 5)]]);
    (sim, def)
}
/// Дождаться, пока заказ выполнится в очередной раз.
fn finishes(sim: &mut Sim, def: usize, ticks: usize) -> bool {
    let before = sim.tally_of(def);
    (0..ticks).any(|_| {
        sim.tick_n(1);
        sim.tally_of(def) > before && sim.mission_left().is_none()
    })
}

/// Без стола: свободный кот уходит через шлюз и возвращается с добычей на
/// шлюзе.
#[test]
fn a_free_cat_scavenges_without_a_table() {
    let (mut sim, def) = yard();
    assert_eq!(sim.gate_count(), 0, "стола нет");
    assert!(sim.scavenge(def, vec!["a".into()], -1), "заявка принята");
    let left = (0..100).any(|_| {
        sim.tick_n(1);
        sim.is_away("a")
    });
    assert!(left, "кот вышел через шлюз");
    assert!(finishes(&mut sim, def, 200), "и вернулся");
    assert_eq!(sim.scrap_at(GATE.0, GATE.1), 3, "добыча легла на шлюз");
}

/// Двое свободных уходят вместе — это не отряд, а просто двое у порога.
#[test]
fn two_free_cats_scavenge_together() {
    let (mut sim, def) = yard();
    assert!(sim.scavenge(def, vec!["a".into(), "b".into()], -1));
    let left = (0..100).any(|_| {
        sim.tick_n(1);
        sim.is_away("a") && sim.is_away("b")
    });
    assert!(left, "вышли оба");
}

/// Убывающая добыча: сперва список по порядку, дальше круг пола.
#[test]
fn a_depleting_order_runs_down_to_its_floor_round() {
    let (mut sim, def) = yard();
    let mut got = Vec::new();
    for _ in 0..4 {
        let before = sim.scrap_total();
        assert!(sim.scavenge(def, vec!["a".into()], -1));
        assert!(finishes(&mut sim, def, 300));
        got.push(sim.scrap_total() - before);
    }
    assert_eq!(got, vec![3, 1, 5, 1], "список, потом пол по кругу");
}

/// Кот из отряда не шарит: у него свой отряд. Свободный идёт.
#[test]
fn a_cat_in_a_squad_does_not_scavenge() {
    let (mut sim, def) = yard();
    let table: i16 = 4;
    sim.set_muster(table, true);
    sim.force_tile(5, 1, table);
    assert!(sim.enlist("a", 5, 1), "a в отряде");
    assert!(
        !sim.scavenge(def, vec!["a".into()], -1),
        "кот из отряда не идёт"
    );
    assert!(
        !sim.scavenge(def, vec!["a".into(), "b".into()], -1),
        "и вместе со свободным тоже"
    );
    assert!(sim.scavenge(def, vec!["b".into()], -1), "свободный идёт");
}

/// «Пошарить» слота не занимает: отряд единственного стола уходит на другой
/// заказ, пока свободный кот у порога.
#[test]
fn scavenging_takes_no_raid_slot() {
    let (mut sim, def) = yard();
    let table: i16 = 4;
    sim.set_muster(table, true);
    sim.force_tile(5, 1, table);
    let raid = sim.set_mission(1, 50, &[]);
    assert!(sim.scavenge(def, vec!["a".into()], -1), "кот ушёл шарить");
    assert!(
        sim.launch(raid, vec!["b".into()]),
        "и отряд всё равно уходит"
    );
}

/// Без стола — только рядом с базой (§12.367): свободный кот на обычный
/// заказ не идёт, а отряд «Пошарить» ходит (§12.363).
#[test]
fn free_cats_stay_near_and_squads_scavenge_too() {
    let (mut sim, def) = yard();
    let raid = sim.set_mission(1, 50, &[]);
    assert!(
        !sim.scavenge(raid, vec!["b".into()], -1),
        "обычный заказ без стола не уходит"
    );
    let table: i16 = 4;
    sim.set_muster(table, true);
    sim.force_tile(5, 1, table);
    assert!(sim.enlist("a", 5, 1));
    assert!(sim.launch_node(def, 5, 1, -1), "отряд идёт шарить");
}

/// Сюжетный «приходи один» (§12.367): только названный кот, один и без стола.
#[test]
fn an_alone_order_takes_only_the_named_cat() {
    let (mut sim, _) = yard();
    let raid = sim.set_mission(1, 50, &[]);
    sim.set_alone(raid, "a");
    assert!(!sim.scavenge(raid, vec!["b".into()], -1), "не тот кот");
    assert!(
        !sim.scavenge(raid, vec!["a".into(), "b".into()], -1),
        "не один"
    );
    let table: i16 = 4;
    sim.set_muster(table, true);
    sim.force_tile(5, 1, table);
    assert!(sim.enlist("b", 5, 1));
    assert!(!sim.launch_node(raid, 5, 1, -1), "отряд на «один» не идёт");
    assert!(sim.scavenge(raid, vec!["a".into()], -1), "сам — идёт");
}

/// Заказ, открываемый выполненным заказом (§12.367): до первого выполнения
/// предшественника его нет, после — есть навсегда.
#[test]
fn an_order_opens_after_its_predecessor() {
    let (mut sim, first) = yard();
    let next = sim.set_mission(1, 20, &[]);
    sim.set_nearby(next);
    sim.set_raided(next, first);
    assert!(!sim.raid_gates(next).unlocked, "предшественник не выполнен");
    assert!(!sim.scavenge(next, vec!["b".into()], -1));
    assert!(sim.scavenge(first, vec!["a".into()], -1));
    assert!(finishes(&mut sim, first, 300));
    assert!(sim.raid_gates(next).unlocked, "выполнен — открыт");
    assert!(sim.scavenge(next, vec!["b".into()], -1));
}

/// Кот-находка (§12.367): приходит к шлюзу, когда вылазка, на которой он
/// ждёт, выполнена и вернулась, — и ровно один раз.
#[test]
fn a_found_cat_comes_home_with_the_raid() {
    let (mut sim, def) = yard();
    sim.set_found("z", def);
    let before = sim.unit_count();
    assert!(sim.scavenge(def, vec!["a".into()], -1));
    let home = (0..400).any(|_| {
        sim.tick_n(1);
        sim.has_unit("z")
    });
    assert!(home, "кот пришёл");
    assert_eq!(
        sim.mission_left(),
        None,
        "и пришёл, когда вылазка вернулась"
    );
    assert_eq!(sim.pos_of("z"), GATE, "у шлюза");
    assert_eq!(sim.unit_count(), before + 1);
    assert!(sim.scavenge(def, vec!["a".into()], -1));
    assert!(finishes(&mut sim, def, 300));
    assert_eq!(sim.unit_count(), before + 1, "второй раз не приходит");
}

/// Двор на пятерых с двумя столами: предел заказа — трое.
fn crowd() -> (Sim, usize) {
    let mut sim = sim_from(&[
        "#########",
        "#.......#",
        "#.a.b.c.#",
        "#.d...e.#",
        "#.......#",
        "#########",
    ]);
    sim.set_exit(EXIT, true);
    sim.force_tile(1, 4, EXIT);
    let table: i16 = 4;
    sim.set_muster(table, true);
    sim.force_tile(2, 1, table);
    sim.force_tile(6, 1, table);
    let def = sim.set_mission(1, 20, &[]);
    sim.set_squad_range(def, 1, 3);
    sim.set_nearby(def);
    sim.set_yields(def, &[&[(0, 3)]], &[&[(0, 1)]]);
    (sim, def)
}

/// Несколько отрядов разом (§12.363): предел заказа считается по сумме
/// работников (§12.522), а лишний кот отряда ждёт рядом.
#[test]
fn two_squads_scavenge_together_within_the_limit() {
    let (mut sim, def) = crowd();
    assert!(sim.enlist("a", 2, 1) && sim.enlist("b", 2, 1));
    assert!(sim.enlist("c", 6, 1) && sim.enlist("d", 6, 1));
    assert_eq!(sim.raid_gates(def).room, Some(3), "пока никто не идёт");
    assert!(
        sim.launch_node(def, 2, 1, -1),
        "первый отряд — двое из трёх"
    );
    assert_eq!(sim.raid_gates(def).room, Some(1));
    assert!(sim.launch_node(def, 6, 1, -1), "второй идёт весь");
    assert!(sim.in_squad("c") && sim.in_squad("d"));
    assert_eq!(sim.raid_gates(def).room, Some(0));
}

/// Отряд и свободные коты делят один предел (§12.363).
#[test]
fn a_squad_and_free_cats_share_the_limit() {
    let (mut sim, def) = crowd();
    assert!(sim.enlist("a", 2, 1) && sim.enlist("b", 2, 1));
    assert!(sim.launch_node(def, 2, 1, -1));
    assert!(
        sim.scavenge(def, vec!["c".into(), "d".into()], -1),
        "двое на одно место: второй ждёт рядом"
    );
    assert!(!sim.scavenge(def, vec!["e".into()], -1), "мест больше нет");
    // Отозвали свободных — место вернулось.
    assert!(sim.cancel_mission(def));
    assert_eq!(sim.raid_gates(def).room, Some(1));
    assert!(sim.in_squad("a"), "отзыв по заказу отряд не трогает");
}

/// Обе вылазки возвращаются, и каждая приносит свою добычу.
#[test]
fn parallel_scavenges_both_come_home() {
    let (mut sim, def) = crowd();
    assert!(sim.enlist("a", 2, 1));
    assert!(sim.launch_node(def, 2, 1, -1));
    assert!(sim.scavenge(def, vec!["c".into()], -1));
    let home = (0..800).any(|_| {
        sim.tick_n(1);
        sim.raid_gates(def).room == Some(3)
    });
    assert!(home, "обе вернулись, все места свободны");
    assert_eq!(sim.tally_of(def), 2, "обе вылазки выполнены");
}

/// Ворота заказа у свободных котов те же, что у отряда: закрытый
/// известностью заказ не уходит и без стола.
#[test]
fn free_cats_meet_the_same_gates() {
    let (mut sim, _) = yard();
    let raid = sim.set_mission(1, 50, &[]);
    sim.set_nearby(raid);
    sim.set_mission_fame(raid, 0, 10);
    assert!(!sim.scavenge(raid, vec!["a".into()], -1), "известности нет");
    sim.set_fame(10);
    assert!(sim.scavenge(raid, vec!["a".into()], -1), "дорос — уходит");
}

/// Свободных называет снимок — кот из отряда в списке не стоит.
#[test]
fn the_snapshot_names_only_free_cats() {
    let (mut sim, _) = yard();
    let table: i16 = 4;
    sim.set_muster(table, true);
    sim.force_tile(5, 1, table);
    assert!(sim.enlist("a", 5, 1));
    assert_eq!(sim.nearby_free(), vec!["b".to_string()]);
}

/// Клик свободным котом по шлюзу — дверь в окрестности (§12.349): тег руки
/// `nearby`, то есть ровно то, чего ждёт вид.
#[test]
fn a_free_cat_on_the_gate_opens_the_outskirts() {
    let (mut sim, _) = yard();
    assert_eq!(sim.hand_tag("a", GATE.0, GATE.1), "nearby");
}

/// **Боевой рулсет: один кот может вернуть пленного** (§12.349,
/// §12.40). Вылазка за своим идёт одним котом, значит плен обратим и до
/// первого стола: необратимых исходов в игре нет.
#[test]
fn the_shipped_ruleset_lets_one_cat_come_for_its_own() {
    let sim = opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let rules = sim.world.resource::<MissionRules>();
    assert!(
        rules.0.iter().any(|r| r.for_captive() && r.squad <= 1),
        "за своим не может пойти один — без стола плен необратим",
    );
}

/// **Боевой рулсет: круг пола «Пошарить» не ферма** (§12.349). Шарят сколько
/// угодно котов, значит деталей с пола на тик кота обязано быть меньше, чем у
/// **любой** другой вылазки при **любом** составе. Самый выгодный пол — у
/// одного кота: дорога на лапы не делится. Считается из самого рулсета.
#[test]
fn the_shipped_ruleset_never_farms_parts_upstairs() {
    let sim = opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let part = sim.item_index("part").expect("деталь в палитре");
    let scavenge = sim.mission_index("scavenge").expect("«Пошарить рядом»");
    let missions = sim.world.resource::<MissionRules>();
    let near = &missions.0[scavenge];
    let floor_parts: i64 = near
        .floor
        .iter()
        .flatten()
        .filter(|&&(i, _)| i == part)
        .map(|&(_, n)| n as i64)
        .sum();
    assert!(
        floor_parts > 0,
        "в круге пола нет детали — дороги назад нет"
    );
    let floor_ticks =
        near.floor.len() as i64 * crate::missions::duration(near, 1, Default::default()) as i64;

    let mut checked = 0;
    for (def, rule) in missions
        .0
        .iter()
        .enumerate()
        .filter(|&(d, _)| d != scavenge)
    {
        let parts: i64 = rule
            .loot
            .iter()
            .filter(|&&(i, _)| i == part)
            .map(|&(_, n)| n as i64)
            .sum();
        if parts == 0 {
            continue;
        }
        for paws in rule.squad.max(1)..=rule.squad_max.max(rule.squad) {
            let span = crate::missions::duration(rule, paws, Default::default()) as i64;
            let raid_ticks = paws as i64 * span;
            assert!(
                floor_parts * raid_ticks < parts * floor_ticks,
                "пол даёт {floor_parts} дет. за {floor_ticks} тиков кота, а вылазка №{def} \
                 отрядом в {paws} — {parts} за {raid_ticks}: у шлюза выгоднее",
            );
            checked += 1;
        }
    }
    assert!(
        checked > 0,
        "в рулсете нет вылазки с деталями — сравнивать не с чем"
    );
}

/// Номер выполнения едет в снимок: загруженная партия не находит окрестности
/// снова полными; признак заказа без отряда у идущей вылазки — тоже.
#[test]
fn the_tally_and_a_scavenge_survive_a_save() {
    let core = include_str!("../../assets/rulesets/core.yaml");
    let mut live = opened(Sim::new(core).expect("рулсет"));
    live.without_timeline();
    let def = live.mission_index("scavenge").expect("«Пошарить рядом»");
    assert!(live.scavenge(def, vec!["excellent".into()], -1));
    assert!(finishes(&mut live, def, 1500));
    assert!(live.scavenge(def, vec!["excellent".into()], -1));
    live.tick_n(5);
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(core, &json).expect("загрузка");
    assert_eq!(loaded.tally_of(def), 1, "счёт выполнений пережил загрузку");
    assert!(loaded.mission_is_nearby(), "заказ без отряда остался им");
}

/// Прогноз «Окрестностей» — тот же `NodeSnap`, что у отряда (§12.349):
/// по отмеченным свободным котам, на все заказы разом.
#[test]
fn the_forecast_follows_the_picked_cats() {
    let (mut sim, _) = yard();
    sim.set_nearby_pick(vec!["a".into(), "b".into()]);
    let node = sim.outskirts_snap();
    assert_eq!(node.crew, vec!["a".to_string(), "b".to_string()]);
    assert_eq!(node.ready.len(), 2, "оба готовы идти");
    sim.set_nearby_pick(vec!["a".into()]);
    assert_eq!(sim.outskirts_snap().crew, vec!["a".to_string()]);
}

/// Круг словами (§12.406): пока идут `yields`, круга в снимке нет, а дошёл
/// заказ до пола — «обычно» то, что в большинстве порций, «иногда» прочее.
#[test]
fn the_floor_round_is_told_as_usual_and_sometimes() {
    let mut sim = sim_from(&["#######", "#.....#", "#..a.b#", "#.....#", "#######"]);
    sim.set_exit(EXIT, true);
    sim.force_tile(GATE.0, GATE.1, EXIT);
    let def = sim.set_mission(1, 20, &[]);
    sim.set_squad_range(def, 1, 3);
    sim.set_nearby(def);
    sim.set_yields(
        def,
        &[&[(0, 3)]],
        &[&[(0, 1)], &[(0, 1)], &[(0, 2)], &[(1, 1)]],
    );
    assert!(
        sim.raid_gates(def).circle.is_empty(),
        "до круга порция названа как есть"
    );
    assert!(sim.scavenge(def, vec!["a".into()], -1));
    assert!(finishes(&mut sim, def, 300));
    assert_eq!(
        sim.raid_gates(def).circle,
        vec![(0, 2, true), (1, 1, false)],
        "лом обычно (наибольшая порция), деталь иногда"
    );
}

/// На боевом рулсете у «Пошарить рядом» деталь — «иногда», лом — «обычно»:
/// ради этой строки решение §12.406 и принято.
#[test]
fn the_shipped_ruleset_says_parts_come_sometimes() {
    let sim = opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let part = sim.item_index("part").expect("деталь");
    let scrap = sim.item_index("scrap").expect("лом");
    let scavenge = sim.mission_index("scavenge").expect("«Пошарить рядом»");
    let mix = sim.world.resource::<MissionRules>().0[scavenge].floor_mix();
    assert!(
        mix.iter().any(|&(i, _, usual)| i == scrap && usual),
        "лом обычно: {mix:?}"
    );
    assert!(
        mix.iter().any(|&(i, _, usual)| i == part && !usual),
        "деталь иногда: {mix:?}"
    );
}

/// Группа шарит без стола (§12.541): его нет на базе вовсе, а она выходит
/// прямо к шлюзу, возвращается и остаётся группой.
#[test]
fn a_group_scavenges_without_a_table() {
    let (mut sim, def) = yard();
    let far = sim.set_mission(1, 50, &[]);
    assert!(!sim.new_squad_of(vec!["a".into(), "b".into()]).is_empty());
    let (x, y) = sim.enlisted_at("a").expect("группа заведена");
    assert_eq!(sim.gate_count(), 0, "стола нет");
    assert!(!sim.launch_node(far, x, y, -1), "дальний заказ просит стол");
    assert!(sim.launch_node(def, x, y, -1), "рядом — нет");
    assert!(!sim.launch_node(def, x, y, -1), "второй раз группа занята");
    let left = (0..100).any(|_| {
        sim.tick_n(1);
        sim.is_away("a") && sim.is_away("b")
    });
    assert!(left, "вышли оба");
    assert!(finishes(&mut sim, def, 300), "и вернулись");
    assert_eq!(sim.enlisted_at("b"), Some((x, y)), "группа цела");
}

/// Группа у порога стола не занимает: другой отряд садится за единственный.
#[test]
fn a_scavenging_group_leaves_the_table_free() {
    let (mut sim, def) = yard();
    sim.set_muster(4, true);
    sim.force_tile(5, 1, 4);
    let raid = sim.set_mission(1, 50, &[]);
    assert!(sim.enlist("a", 5, 1));
    assert!(sim.launch_node(def, 5, 1, -1));
    assert!(
        sim.launch_nodes(raid, vec![], vec!["b".into()], -1),
        "стол свободен"
    );
    assert_eq!(sim.raid_count(), 2);
}

/// Группу без стола отзывают по её адресу, а отзыв свободных её не трогает.
#[test]
fn a_tableless_group_is_recalled_by_its_own_key() {
    let (mut sim, def) = crowd();
    assert!(sim.enlist("a", 2, 1) && sim.enlist("b", 6, 1));
    assert!(sim.launch_nodes(def, vec![2, 1, 6, 1], vec![], -1));
    assert!(sim.scavenge(def, vec!["c".into()], -1));
    assert!(sim.cancel_mission(def), "отозваны свободные");
    assert!(sim.in_squad("a") && sim.in_squad("b") && !sim.in_squad("c"));
    assert!(sim.cancel_mission_at(6, 1), "отзыв со второй группы");
    assert!(!sim.in_squad("a") && !sim.in_squad("b"));
}

/// Спящего группа ждёт и без стола (§12.191): отличие только в столе.
#[test]
fn a_tableless_group_waits_for_its_sleeper() {
    let (mut sim, def) = yard();
    sim.set_needs(100, 30, 1);
    sim.set_energy("a", 100);
    sim.set_energy("b", 0);
    assert!(!sim.new_squad_of(vec!["a".into(), "b".into()]).is_empty());
    let (x, y) = sim.enlisted_at("a").expect("группа");
    sim.tick_n(1);
    assert!(sim.launch_node(def, x, y, -1));
    sim.tick_n(15);
    assert!(sim.is_resting("b") && !sim.is_away("a"), "ждёт спящего");
}

/// Автоповтор рядом с базой стола не держит и без него не стоит (§12.541) —
/// у группы и у свободных котов; отзыв снимает правило у обоих.
#[test]
fn a_nearby_rule_holds_no_table() {
    for grouped in [true, false] {
        let (mut sim, def) = yard();
        let (cells, units) = if grouped {
            assert!(!sim.new_squad_of(vec!["a".into()]).is_empty());
            let (x, y) = sim.enlisted_at("a").expect("группа");
            (vec![x, y], vec![])
        } else {
            (vec![], vec!["a".to_string()])
        };
        assert!(sim.set_auto_squad(def, cells.clone(), units.clone()));
        sim.tick_n(1);
        assert!(sim.in_squad("a") && !sim.is_away("a"), "ещё на базе");
        assert!(sim.cancel_mission(def));
        let rules = |s: &Sim| s.world.resource::<AutoRaids>().0.clone();
        assert!(rules(&sim).is_empty(), "отзыв снял правило: {grouped}");
        assert!(sim.set_auto_squad(def, cells, units));
        assert!(finishes(&mut sim, def, 300), "сходили сами: {grouped}");
        assert!(finishes(&mut sim, def, 300), "и ещё раз: {grouped}");
        assert_eq!(rules(&sim)[0].table, None);
    }
}
