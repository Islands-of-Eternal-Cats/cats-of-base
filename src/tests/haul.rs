//! Ноша отряда и проход к месту с запасом (§12.650).

use super::field::cats;
use super::*;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");
const SCRAP: usize = 0;
const PART: usize = 1;
const SUIT: usize = 2;

/// Место на две ходки по двадцать лома и две детали, проход на двоих, четверо котов по
/// четыре штуки в лапах. Полная ходка — 44 очка работы, по два на штуку.
fn dump() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#ab.cd#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(1, 2, 1);
    sim.force_tile(2, 2, 1);
    let def = sim.set_mission(1, 10, &[(SCRAP, 20), (PART, 2)]);
    sim.set_squad_range(def, 1, 2);
    sim.set_mission_work(def, 44);
    sim.set_partial(def);
    sim.set_reserve(def, 2, 0);
    for id in ["a", "b", "c", "d"] {
        sim.set_carry(id, 4);
    }
    (sim, def)
}

fn home(sim: &mut Sim) -> i32 {
    sim.item_total(SCRAP) + sim.item_total(PART)
}

fn mission_with(sim: &mut Sim, id: &str) -> Entity {
    let mut q = sim.world.query::<(&UnitId, &Squad)>();
    let found = q.iter(&sim.world).find(|(u, _)| u.0 == id);
    found.expect("в отряде").1.0
}

fn field_with(sim: &mut Sim, id: &str) -> Field {
    let m = mission_with(sim, id);
    sim.world.get::<Mission>(m).expect("вылазка").field.clone()
}

/// Сколько котов работает на заказе прямо сейчас.
fn paws_inside(sim: &mut Sim) -> usize {
    let mut q = sim.world.query::<(&UnitId, &Squad)>();
    q.iter(&sim.world)
        .filter(|(id, s)| {
            let m = sim.world.get::<Mission>(s.0).expect("вылазка");
            m.field.working() && m.works(&id.0)
        })
        .count()
}

/// Каждый уносит, сколько влезет, и работы ровно на взятое; редкая деталь в ношу
/// попадает.
#[test]
fn a_squad_takes_what_it_can_carry() {
    for (squad, took, span) in [(vec!["a"], 4, 8), (vec!["a", "b"], 8, 8)] {
        let (mut sim, def) = dump();
        assert!(sim.launch(def, cats(&squad)));
        sim.tick_until_away("a");
        assert_eq!(field_with(&mut sim, "a").work_span, span);
        sim.tick_until_home();
        assert_eq!(home(&mut sim), took, "{squad:?}");
        assert!(sim.item_total(PART) > 0, "и деталь среди них");
    }
}

/// Карманы надетого — сверх лап.
#[test]
fn pockets_add_to_the_load() {
    let (mut sim, def) = dump();
    sim.set_pockets(SUIT, 4);
    let cat = sim.entity_of("a");
    sim.world.entity_mut(cat).insert(Gear(vec![SUIT]));
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 12);
}

/// Работают двое, а несут все четверо.
#[test]
fn those_who_wait_carry_too() {
    let (mut sim, def) = dump();
    assert!(sim.launch(def, cats(&["a", "b", "c", "d"])));
    let mut most = 0;
    for _ in 0..300 {
        sim.tick();
        most = most.max(paws_inside(&mut sim));
    }
    assert_eq!(most, 2);
    assert_eq!(home(&mut sim), 16);
}

/// Место разбирают до дна, и вынесено ровно то, что лежало.
#[test]
fn small_loads_empty_the_place_exactly() {
    let (mut sim, def) = dump();
    for _ in 0..20 {
        if !sim.raid_gates(def).possible {
            break;
        }
        assert!(sim.launch(def, cats(&["a", "b"])));
        sim.tick_until_home();
    }
    assert!(!sim.raid_gates(def).possible);
    assert_eq!((sim.item_total(SCRAP), sim.item_total(PART)), (40, 4));
}

/// Второй отряд ждёт ровно столько, сколько обещал прогноз, в проходе не тесно, и своё
/// он получает.
#[test]
fn the_second_squad_waits_as_forecast() {
    let (mut sim, def) = dump();
    sim.set_mission_work(def, 440);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_away("a");
    assert!(sim.launch(def, cats(&["c", "d"])));
    sim.tick_until_away("c");
    let second = mission_with(&mut sim, "c");
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    let comes = {
        let field = &sim.world.get::<Mission>(second).expect("в пути").field;
        let sites = sim.world.resource::<SiteRules>();
        crate::missions::road_there(field, sim.field_pace(), sites, 0)
    };
    let said = sim.wait_at((def, None), &rule, comes, 2, Some(second));
    assert!(said > 0, "ждать придётся");
    for _ in 0..500 {
        sim.tick();
        assert!(paws_inside(&mut sim) <= 2);
        if field_with(&mut sim, "c").working() {
            break;
        }
    }
    let waited = field_with(&mut sim, "c").waited;
    assert!((waited - said).abs() <= 2, "ждали {waited}, обещали {said}");
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 16);
}

/// Хватает прохода — работают разом.
#[test]
fn a_wide_passage_lets_both_in() {
    let (mut sim, def) = dump();
    sim.set_squad_range(def, 1, 4);
    sim.set_mission_work(def, 440);
    assert!(sim.launch(def, cats(&["a", "b"])));
    assert!(sim.launch(def, cats(&["c", "d"])));
    let mut most = 0;
    for _ in 0..300 {
        sim.tick();
        most = most.max(paws_inside(&mut sim));
    }
    assert_eq!(most, 4);
}

/// Ждущего отзывают без штрафа и с пустыми лапами.
#[test]
fn a_waiting_squad_is_recalled_for_free() {
    let (mut sim, def) = dump();
    sim.set_mission_work(def, 440);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_away("a");
    assert!(sim.launch(def, cats(&["c", "d"])));
    for _ in 0..200 {
        sim.tick();
        if field_with(&mut sim, "c").waiting() {
            break;
        }
    }
    let m = mission_with(&mut sim, "c");
    assert!(sim.field_quit(m).is_none(), "бросать нечего");
    let (x, y) = sim.world.get::<Mission>(m).expect("ждёт").key();
    assert!(sim.field_home(x, y));
    assert!(field_with(&mut sim, "c").carried.is_empty());
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 8, "принёс только первый");
}

/// Ушедшая вылазка по нулевому заказу — без мира вокруг.
fn gone_mission(node: i32) -> Mission {
    Mission {
        def: 0,
        node: (node, 0),
        exit: None,
        brief: 0,
        site: None,
        spot: None,
        rank: 0,
        gone: true,
        span: 0,
        covered: 0,
        saved: 0,
        verdict: None,
        cut: 0,
        toll: 0,
        abilities: 0,
        gather: 0,
        load: None,
        stint: None,
        first: None,
        solo: false,
        crew: None,
        joined: Vec::new(),
        part: None,
        workers: Vec::new(),
        drained: 0,
        harmed: 0,
        fame: 0,
        got: Vec::new(),
        due: 0,
        rest: Vec::new(),
        field: Field::default(),
        sure: false,
        outgrown: false,
    }
}

/// Очередь — по приходу: меньший отряд не обгоняет большего, даже если поместился бы.
#[test]
fn nobody_jumps_the_queue() {
    let rule = MissionRule {
        squad_max: 5,
        reserve: 1,
        ..Default::default()
    };
    let at = |node, work, waited| {
        let mut m = gone_mission(node);
        m.field.goal = Goal::Work;
        m.field.work = work;
        m.field.work_span = 10;
        m.field.waited = waited;
        m
    };
    let (inside, big, small) = (at(1, 5, 0), at(3, 0, 9), at(2, 0, 4));
    let mut passage =
        crate::missions::Passage::of([(&inside, 3), (&big, 4), (&small, 2)].into_iter());
    assert!(
        !passage.open((0, None), big.key(), Some(&rule), 4),
        "не помещается"
    );
    assert!(
        !passage.open((0, None), small.key(), Some(&rule), 2),
        "не его очередь"
    );
    passage.enter((0, None), big.key(), 4);
    assert!(
        !passage.open((0, None), small.key(), Some(&rule), 2),
        "полно"
    );
}

/// Бодрость платят за свою долю груза (§12.667): сколько его на кота отряда, столько и
/// устал, а число котов само по себе ничего не меняет. Прогноз сбывается.
#[test]
fn a_cat_tires_by_its_own_share() {
    for (squad, heavy, span, toll) in [
        (vec!["a"], 4, 8, 160),
        (vec!["a", "b"], 4, 8, 160),
        // «Носильщик» работает за одного, а набивают его вдвоём.
        (vec!["a", "b"], 8, 12, 240),
        // Проход на двоих, а сменяются четверо: дольше, но не тяжелее.
        (vec!["a", "b", "c", "d"], 4, 16, 160),
    ] {
        let (mut sim, def) = dump();
        sim.world.resource_mut::<MissionRules>().0[def].toll = 440;
        sim.set_carry("a", heavy);
        sim.set_nearby_pick(cats(&squad));
        let node = sim.outskirts_snap();
        assert_eq!(node.orders[def].cast.toll, toll, "прогноз {squad:?}");
        assert!(sim.launch(def, cats(&squad)));
        sim.tick_until_away("a");
        assert_eq!(field_with(&mut sim, "a").work_span, span, "{squad:?}");
        let m = mission_with(&mut sim, "a");
        let mut paid = 0;
        for _ in 0..200 {
            sim.tick();
            paid = paid.max(sim.world.get::<Mission>(m).map_or(0, |m| m.drained));
        }
        assert_eq!(paid, toll, "{squad:?}");
    }
}

/// Толпа сменяется в узком проходе (§12.667): устают и учатся все поровну. Двоим одним такая ноша была бы не по силам.
#[test]
fn a_crowd_takes_turns_in_the_passage() {
    let (mut sim, def) = dump();
    let raid = sim.set_skill(crate::skills::SKILL_RAID, &[10_000]);
    sim.set_mission_work(def, 440);
    sim.set_needs(220, 0, 0);
    sim.world.resource_mut::<MissionRules>().0[def].toll = 440;
    let all = ["a", "b", "c", "d"];
    let sums = |sim: &mut Sim| all.map(|c| sim.xp_of(c, raid));
    assert!(sim.launch(def, cats(&all)), "вдвоём ушло бы по 320 из 220");
    sim.tick_until_away("a");
    while !field_with(&mut sim, "a").working() {
        sim.tick();
    }
    let (before, fresh) = (sums(&mut sim), all.map(|c| sim.energy_of(c)));
    let span = field_with(&mut sim, "a").work_span;
    assert_eq!(span, 160);
    while field_with(&mut sim, "a").working() {
        assert!(paws_inside(&mut sim) <= 2);
        sim.tick();
    }
    let after = sums(&mut sim);
    let gains: Vec<i32> = (0..4).map(|i| after[i] - before[i]).collect();
    let (low, high) = (gains.iter().min().unwrap(), gains.iter().max().unwrap());
    assert!(high - low <= 2, "поровну: {gains:?}");
    let total: i32 = gains.iter().sum();
    assert!(
        (total - 2 * span).abs() <= 4,
        "и не больше, чем вдвоём: {total}"
    );
    let paid: Vec<i32> = (0..4).map(|i| fresh[i] - sim.energy_of(all[i])).collect();
    assert!(paid.iter().all(|&p| p == paid[0] && p >= 160), "{paid:?}");
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 16);
}

/// Место сложностью `danger`, на котором есть чем пораниться.
fn risky_dump(danger: i32) -> (Sim, usize) {
    let (mut sim, def) = dump();
    sim.set_health_rules(1000, 0, 0);
    sim.set_mission_harm(def, 440);
    sim.world.resource_mut::<MissionRules>().0[def].danger = danger;
    (sim, def)
}

/// Не хватает силы — берут меньше, зато без ран и лишнего износа (§12.679).
#[test]
fn a_weak_squad_takes_less_and_comes_back_unhurt() {
    let (mut sim, def) = risky_dump(4);
    sim.set_wear(SUIT, 3);
    sim.put_gear("a", &[SUIT]);
    sim.tick();
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_away("a");
    while sim.raid_count() > 0 {
        sim.tick();
        assert_eq!((sim.health_of("a"), sim.health_of("b")), (1000, 1000));
    }
    let got = home(&mut sim);
    assert!((4..8).contains(&got), "часть ноши: {got}");
    assert_eq!(sim.wear_left("a", SUIT), Some(2), "износ обычный");
}

/// Место, где штука стоит паре котов по `price` бодрости каждому, при шкале в тысячу и
/// пороге в сотню. Лапы у пары — на восемь штук.
fn tiring_dump(price: i32) -> (Sim, usize) {
    let (mut sim, def) = dump();
    sim.set_needs(1000, 0, 10);
    sim.world.resource_mut::<NeedRules>().critical = 100;
    sim.world.resource_mut::<MissionRules>().0[def].toll = price * 22;
    (sim, def)
}

/// Бодрости на полную ношу не хватит и выспавшись — берут, на сколько хватит, а порог
/// остаётся нетронутым (§12.682).
#[test]
fn a_squad_takes_what_its_energy_allows() {
    let (mut sim, def) = tiring_dump(200);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_away("a");
    while sim.raid_count() > 0 {
        sim.tick();
        assert!(sim.energy_of("a") >= 100 && sim.energy_of("b") >= 100);
    }
    assert_eq!(home(&mut sim), 4);
}

/// Платить за штуку делят все: вчетвером на той же бодрости уносят вдвое больше пары.
#[test]
fn more_cats_stretch_the_energy() {
    let (mut sim, def) = tiring_dump(200);
    assert!(sim.launch(def, cats(&["a", "b", "c", "d"])));
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 8);
}

/// Не хватит и на одну штуку — прежний отказ.
#[test]
fn a_squad_without_energy_for_one_piece_stays_home() {
    let (mut sim, def) = tiring_dump(900);
    assert!(!sim.launch(def, cats(&["a", "b"])));
}

/// Уставшие дома сперва высыпаются и едут за тем же, за чем поехали бы бодрые, а не за
/// парой штук, — и у шлюза не засыпают снова.
#[test]
fn a_tired_squad_sleeps_first_and_takes_as_much() {
    let (mut sim, def) = tiring_dump(200);
    sim.set_energy("a", 300);
    sim.set_energy("b", 300);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 4);
}

/// Снаружи меряют от нынешней бодрости, дома — от полной; решает самый слабый.
#[test]
fn outside_the_weakest_cat_sets_the_load() {
    let (mut sim, def) = tiring_dump(200);
    let pair = [sim.entity_of("a"), sim.entity_of("b")];
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    sim.set_energy("a", 520);
    let stint = |sim: &Sim| {
        let crew = sim.traits_of(&pair);
        sim.with_stint(crew, &rule, &pair, Some(0)).stint
    };
    assert_eq!(stint(&sim), Some(4));
    for cat in pair {
        sim.world.entity_mut(cat).insert(Away);
    }
    assert_eq!(stint(&sim), Some(2));
}

/// Простояв у прохода, второй отряд берёт меньше, но пустым не уходит.
#[test]
fn a_squad_tired_of_waiting_takes_less() {
    let (mut sim, def) = tiring_dump(100);
    sim.set_mission_work(def, 880);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_away("a");
    assert!(sim.launch(def, cats(&["c", "d"])));
    sim.tick_until_away("c");
    let second = mission_with(&mut sim, "c");
    let whole = sim.world.get::<Mission>(second).expect("вылазка").stint;
    let mut left = whole;
    while let Some(m) = sim.world.get::<Mission>(second) {
        left = m.stint;
        sim.tick();
    }
    assert_eq!(whole, Some(8));
    assert!(left < whole, "простой стоил ноши: {left:?}");
    assert_eq!(home(&mut sim), 8 + left.expect("предел"));
}

/// Провал по-прежнему ранит работников и не приносит ничего.
#[test]
fn a_failure_still_hurts_the_workers() {
    let (mut sim, def) = risky_dump(5);
    let all = ["a", "b", "c", "d"];
    assert!(sim.launch(def, cats(&all)));
    sim.tick_until_home();
    let hurt = all.iter().filter(|c| sim.health_of(c) < 1000).count();
    assert_eq!((hurt, home(&mut sim)), (2, 0));
}

/// Сила режет ношу, а не порцию: остаток, который слабому по плечу, берут целиком, и
/// последняя штука на округлении не теряется.
#[test]
fn a_weak_squad_finishes_what_it_can_lift() {
    use crate::missions::{part_of, reap};
    let (sim, def) = dump();
    let mut rule = sim.world.resource::<MissionRules>().0[def].clone();
    for (lies, took) in [(28, 19), (17, 17), (1, 1)] {
        rule.hauled = Some((lies, 28));
        assert_eq!(part_of(&rule, lies, reap(&rule, 66, false)), took);
        assert_eq!(reap(&rule, 0, true), 0);
    }
}

/// **Боевой рулсет**: кот уносит столько же, сколько на базе, в комбинезоне — вдвое
/// больше, а «Носильщик» множит лапы, но не карманы.
#[test]
fn the_shipped_ruleset_loads() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let suit = sim.item_index("suit").expect("комбинезон");
    let paws = Carry(sim.carry_max_of("excellent"));
    let items = sim.world.resource::<ItemRules>();
    let suit = Gear(vec![suit]);
    let load = |carry: &Carry, gear| {
        items.load_of(Bearer {
            carry: Some(carry),
            gear,
            ..Default::default()
        })
    };
    assert_eq!(
        (load(&paws, None), load(&paws, Some(&suit))),
        (Some(4), Some(8))
    );
    let strong = Carry(paws.0 * 4);
    assert_eq!(load(&strong, None), Some(16));
    assert_eq!(load(&strong, Some(&suit)), Some(20));
}

/// Склад на шестьдесят у правой стены, лапы по четыре, в комбинезоне ещё четыре.
fn base_with_suits(cats: &[&str], dressed: &[&str]) -> Sim {
    let mut sim = sim_from(&["#########", "#a.b...##", "####.####", "#########"]);
    sim.set_capacity(1, 60);
    sim.force_tile(4, 2, 1);
    sim.set_pockets(SUIT, 4);
    for cat in cats {
        sim.set_carry(cat, 4);
    }
    for cat in dressed {
        let cat = sim.entity_of(cat);
        sim.world.entity_mut(cat).insert(Gear(vec![SUIT]));
    }
    sim
}

/// Самый большой груз кота, пока идёт работа.
fn biggest_load(sim: &mut Sim, cat: &str, ticks: u32) -> i32 {
    let mut most = 0;
    for _ in 0..ticks {
        sim.tick();
        most = most.max(sim.carrying_of(cat));
    }
    most
}

/// На базе карманы работают так же, как снаружи (§12.656): раздетый носит четыре,
/// одетый — восемь, и лом не пропадает.
#[test]
fn pockets_work_on_the_base() {
    for (dressed, load) in [(&[][..], 4), (&["a", "b"][..], 8)] {
        let mut sim = base_with_suits(&["a", "b"], dressed);
        sim.put_scrap(6, 1, 24);
        let most = biggest_load(&mut sim, "b", 600);
        assert_eq!(most, load, "{dressed:?}");
        assert_eq!(sim.scrap_at(4, 2), 24, "всё на складе");
    }
}

/// Раздача обещает ходку с карманами: на восемь штук хватает одного одетого, а
/// раздетых идут двое.
#[test]
fn a_dressed_cat_promises_a_full_load() {
    for (dressed, sent) in [(&[][..], 2), (&["a", "b"][..], 1)] {
        let mut sim = base_with_suits(&["a", "b"], dressed);
        sim.put_scrap(6, 1, 8);
        for _ in 0..3 {
            sim.tick();
            let went = ["a", "b"].iter().filter(|c| sim.has_haul(c)).count();
            assert_eq!(went, sent, "{dressed:?}");
        }
    }
}

/// Подвоз к площадке — тоже с карманами.
#[test]
fn pockets_supply_a_site() {
    let mut sim = base_with_suits(&["a", "b"], &["a", "b"]);
    sim.set_cost(2, 7);
    sim.put_scrap(6, 1, 7);
    sim.add_blueprint(2, 1, 2);
    let mut most = 0;
    for _ in 0..100 {
        sim.tick();
        most = most.max(sim.carrying_of("a")).max(sim.carrying_of("b"));
    }
    assert_eq!(most, 7);
}

/// Гружёный сверх ноши обещает куче ноль, а не меньше нуля: на четыре штуки идёт
/// один, а не двое.
#[test]
fn an_overloaded_cat_keeps_the_count_honest() {
    let mut sim = sim_from(&["#########", "#a.c...b#", "####.####", "#########"]);
    sim.set_capacity(1, 60);
    sim.force_tile(4, 2, 1);
    for cat in ["a", "b", "c"] {
        sim.set_carry(cat, 4);
    }
    sim.put_scrap(5, 1, 4);
    sim.give_load("b", SCRAP, 8);
    let mut piles = sim.world.query::<(Entity, &Stack)>();
    let pile = piles.iter(&sim.world).next().expect("куча").0;
    sim.send_load("b", HaulTo::Store(Some(pile)));

    sim.tick();
    let went = ["a", "c"].iter().filter(|c| sim.has_haul(c)).count();
    assert_eq!(went, 1);
    sim.tick_n(600);
    assert_eq!(sim.scrap_at(4, 2), 12, "и груз, и куча на складе");
}

/// Сняли комбинезон с гружёного (§12.656): что не влезает в лапы, ложится под ноги,
/// остальное он несёт дальше. Меньше полных лап — не падает ничего.
#[test]
fn undressing_empties_the_pockets() {
    for (load, kept) in [(8, 4), (3, 3)] {
        let mut sim = base_with_suits(&["b"], &["b"]);
        sim.set_force(SUIT, 1);
        sim.give_load("b", SCRAP, load);
        sim.send_load("b", HaulTo::Store(None));
        assert!(sim.set_outfit("b", SUIT, false));
        assert_eq!(sim.carrying_of("b"), kept);
        // Рядом с выпавшим лежит и сам комбинезон.
        assert_eq!(sim.scrap_at(3, 1), load - kept + 1);
        assert!(sim.has_haul("b"), "ходка продолжается");
        sim.tick_n(600);
        assert_eq!(sim.scrap_at(4, 2), load + 1, "всё на складе");
    }
}

/// Выпавшая из карманов вещь помнит свою прочность (§12.317).
#[test]
fn what_falls_out_keeps_its_wear() {
    let mut sim = base_with_suits(&["b"], &["b"]);
    sim.set_force(SUIT, 1);
    let coat = 3;
    sim.set_force(coat, 1);
    sim.world.resource_mut::<ItemRules>().0[coat].wear = 6;
    sim.give_load("b", coat, 6);
    let cat = sim.entity_of("b");
    for _ in 0..6 {
        sim.world
            .spawn((Thing { item: coat }, Place::Paws(cat), Wear(2)));
    }
    assert!(sim.set_outfit("b", SUIT, false));
    sim.tick();
    assert_eq!(sim.wears_of(coat), vec![2; 6]);
    assert_eq!(sim.wears_in(Place::Paws(cat), coat).len(), 4);
}

/// Ноша отряда по котам (§12.660): поровну, не больше лап и карманов каждого, а что не
/// влезло — названо лишним. Ни одна штука не пропадает.
#[test]
fn the_squad_load_is_shared_out() {
    use crate::missions::{share_out, stow};
    let parts = share_out(&[(0, 5), (3, 2)], &[Some(4), Some(8)]);
    assert_eq!(parts[0].mine, vec![(0, 3), (3, 1)]);
    assert_eq!(parts[1].mine, vec![(0, 2), (3, 1)]);
    assert!(parts[0].spare.is_empty());

    let parts = share_out(&[(0, 9), (1, 4)], &[Some(2), Some(8)]);
    let mine: i32 = parts.iter().flat_map(|p| &p.mine).map(|c| c.1).sum();
    assert_eq!(parts[0].mine, vec![(0, 2)], "в лапы больше не лезет");
    assert_eq!(mine, 10);
    assert_eq!(parts[1].spare, vec![(1, 3)], "остальное тащат вместе");

    assert_eq!(share_out(&[(0, 9)], &[None])[0].mine, vec![(0, 9)]);
    assert!(share_out(&[(0, 9)], &[]).is_empty());

    assert_eq!(
        stow(&[(0, 3), (1, 6)], 4, &[(3, 4), (9, 3)]),
        vec![vec![(0, 3), (1, 1)], vec![(1, 4)], vec![(1, 1)]],
        "сперва лапы, потом карманы, потом рюкзак"
    );
    assert_eq!(stow(&[(0, 9)], 0, &[]), vec![vec![(0, 9)]]);
}

// --- ноша без запаса (§12.662) -------------------------------------------------

/// Караван: десять лома, четыре детали, комбинезон; ценное вперёд, лом последним. По
/// четыре штуки в лапах.
fn caravan() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#ab.cd#", "#.....#", "#######"]);
    sim.set_items(3);
    sim.set_gate(1, true);
    sim.force_tile(1, 2, 1);
    sim.force_tile(2, 2, 1);
    let def = sim.set_mission(1, 10, &[(SCRAP, 10), (PART, 4), (SUIT, 1)]);
    sim.set_squad_range(def, 1, 4);
    sim.world.resource_mut::<MissionRules>().0[def].packs = vec![SUIT, PART, SCRAP];
    for id in ["a", "b", "c", "d"] {
        sim.set_carry(id, 4);
    }
    (sim, def)
}

fn brought(sim: &mut Sim) -> [i32; 3] {
    [SCRAP, PART, SUIT].map(|i| sim.item_total(i))
}

/// Ценное вперёд, лишнее не приносят; хватает лап — берут всё.
#[test]
fn a_caravan_pays_only_what_the_squad_can_carry() {
    for (squad, want) in [
        (vec!["a"], [0, 3, 1]),
        (vec!["a", "b"], [3, 4, 1]),
        (vec!["a", "b", "c", "d"], [10, 4, 1]),
    ] {
        let (mut sim, def) = caravan();
        assert!(sim.launch(def, cats(&squad)));
        sim.tick_until_home();
        assert_eq!(brought(&mut sim), want, "{squad:?}");
    }
}

/// Названное игроком берут первым, и выбор живёт одну вылазку.
#[test]
fn the_player_names_what_goes_first() {
    let (mut sim, def) = caravan();
    sim.set_loot_first(def, SCRAP as i32);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_home();
    assert_eq!(brought(&mut sim), [8, 0, 0]);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_home();
    assert_eq!(brought(&mut sim), [11, 4, 1], "второй раз — как обычно");
}

/// Выбор можно вернуть, а чужого предмета и заказа без выбора он не касается.
#[test]
fn a_loot_pick_is_checked_and_can_be_undone() {
    let (mut sim, def) = caravan();
    sim.set_loot_first(def, SCRAP as i32);
    sim.set_loot_first(def, -1);
    assert!(sim.loot_pick.is_empty());
    sim.set_loot_first(def, 7);
    assert!(sim.loot_pick.is_empty(), "такого не дают");
    sim.world.resource_mut::<MissionRules>().0[def]
        .packs
        .clear();
    sim.set_loot_first(def, SCRAP as i32);
    assert!(sim.loot_pick.is_empty(), "ношу тут не меряют");
}

/// Прогноз называет и ношу, и причитающееся — с долей исхода, — и сбывается.
#[test]
fn the_caravan_forecast_comes_true() {
    let (mut sim, def) = caravan();
    sim.world.resource_mut::<MissionRules>().0[def].danger = 3;
    sim.set_loot_first(def, PART as i32);
    sim.set_nearby_pick(cats(&["a", "b"]));
    let node = sim.outskirts_snap();
    let cast = &node.orders[def].cast;
    assert!(cast.share < 100 && !cast.failed, "доля {}", cast.share);
    let part = |n: i32| n * cast.share / 100;
    assert_eq!(
        cast.offer,
        [(SCRAP, part(10)), (PART, part(4)), (SUIT, part(1))]
    );
    let said: Vec<i32> = cast.loot.iter().map(|l| l.1).collect();
    assert_eq!(said[PART], part(4), "названное первым");
    assert!(said.iter().sum::<i32>() <= 8);
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_home();
    assert_eq!(brought(&mut sim).to_vec(), said);
}

/// Рюкзак (§12.663): надевается поверх комбинезона, места складываются, и носить его
/// можно, хотя силы он не даёт.
#[test]
fn a_backpack_adds_to_the_suit() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let suit = live.item_index("suit").expect("комбинезон");
    let bag = live.item_index("knapsack").expect("рюкзак");
    let cat = live.entity_of("excellent");
    let load = |live: &Sim, gear: Vec<usize>| {
        let items = live.world.resource::<ItemRules>();
        items.load_of(Bearer {
            carry: live.world.get(cat),
            gear: Some(&Gear(gear)),
            ..Default::default()
        })
    };
    assert_eq!(load(&live, vec![bag]), Some(7));
    assert_eq!(load(&live, vec![suit, bag]), Some(11));

    live.put_item(4, 3, suit, 1);
    live.put_item(4, 3, bag, 1);
    live.tick();
    assert!(live.set_outfit("excellent", suit, true));
    assert!(live.set_outfit("excellent", bag, true));
    live.tick_n(600);
    let worn = &live.world.get::<Gear>(cat).expect("одет").0;
    assert!(worn.contains(&suit) && worn.contains(&bag), "{worn:?}");
}

/// Большой рюкзак (§12.664): вдвое больше места, минус к силе. Надевается вместо
/// малого, и сила не уходит ниже нуля — на месте без опасности такой кот берёт всё.
#[test]
fn a_big_backpack_trades_force_for_room() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let small = live.item_index("knapsack").expect("малый");
    let big = live.item_index("backpack").expect("большой");
    let cat = live.entity_of("excellent");
    let items = live.world.resource::<ItemRules>().clone();
    let carry = live.world.get::<Carry>(cat);
    let gear = Gear(vec![big]);
    assert_eq!(
        items.load_of(Bearer {
            carry,
            gear: Some(&gear),
            ..Default::default()
        }),
        Some(10)
    );
    assert_eq!(items.force_of_gear(Some(&gear)), -1);

    live.put_item(4, 3, small, 1);
    live.put_item(4, 3, big, 1);
    live.tick();
    assert!(live.set_outfit("excellent", small, true));
    live.tick_n(300);
    assert!(live.set_outfit("excellent", big, true));
    live.tick_n(300);
    assert_eq!(live.gear_of("excellent"), vec![big]);
    assert_eq!(live.item_total(small), 1, "малый остался на базе");

    let (mut sim, def) = dump();
    let bag = 3;
    sim.set_pockets(bag, 6);
    sim.set_force(bag, -1);
    let cat = sim.entity_of("a");
    sim.world.entity_mut(cat).insert(Gear(vec![bag]));
    assert!(sim.launch(def, cats(&["a"])));
    sim.tick_until_home();
    assert_eq!(home(&mut sim), 10, "сила ноль, а ноша полная");
}

/// Провал сжигает комбинезон, но не рюкзак: вещь без износа — навсегда (§12.663).
#[test]
fn a_backpack_outlives_a_failed_raid() {
    let (mut sim, def) = dump();
    let bag = 3;
    sim.set_pockets(bag, 3);
    sim.set_force(SUIT, 1);
    sim.set_wear(SUIT, 6);
    let cat = sim.entity_of("a");
    sim.world.entity_mut(cat).insert(Gear(vec![SUIT, bag]));
    sim.world.resource_mut::<MissionRules>().0[def].danger = 100;
    assert!(sim.launch(def, cats(&["a"])));
    sim.tick_until_home();
    assert_eq!(
        sim.world.get::<Gear>(cat).map(|g| g.0.clone()),
        Some(vec![bag])
    );
}
