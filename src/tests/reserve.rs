//! Запас у места, которое разбирают по кускам (§12.546): отряды берут из
//! одного остатка, а брошенная и законченная работа списывают его одинаково.

use super::field::{GATE, cats, working_raid};
use super::*;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Мир `working_raid` — место на `loads` ходок по двадцать штук, отряд
/// отработал `done` тиков из двадцати.
fn quarry(loads: i32, regrows: u32, done: usize) -> (Sim, usize) {
    let (mut sim, near, _) = working_raid(true, done);
    sim.set_reserve(near, loads, regrows);
    (sim, near)
}

/// Дождаться, пока отряд вернётся.
fn until_home(sim: &mut Sim) {
    for _ in 0..300 {
        if sim.raid_count() == 0 {
            return;
        }
        sim.tick();
    }
    panic!("отряд не вернулся");
}

/// Сходить ещё раз целиком и сказать, сколько лома прибавилось на базе и
/// сколько обещал прогноз.
fn trip(sim: &mut Sim, def: usize) -> (i32, i32) {
    let before = sim.item_total(0);
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    let said = sim.raid_portion((def, None), &rule)[0].1;
    assert!(sim.launch(def, cats(&["a", "b"])), "место открыто");
    until_home(sim);
    (sim.item_total(0) - before, said)
}

/// Первый бросил на половине, второй и третий продолжают с остатка — и вместе
/// уносят ровно то, что лежало; прогноз сбывается каждый раз.
#[test]
fn squads_share_one_reserve_and_never_exceed_it() {
    let (mut sim, near) = quarry(2, 0, 10);
    assert!(sim.field_home(GATE.0, GATE.1));
    assert_eq!(
        sim.reserve_left(near),
        vec![(0, 30)],
        "унесли половину ходки"
    );
    until_home(&mut sim);
    assert_eq!(sim.item_total(0), 10);
    assert_eq!(trip(&mut sim, near), (20, 20), "полная ходка");
    assert_eq!(trip(&mut sim, near), (10, 10), "остаток меньше ходки");
    assert_eq!(sim.item_total(0), 40, "две ходки по двадцать, не больше");
}

/// Карточка говорит, сколько из лежащего уже обещано (§12.657): отряд собрал
/// половину своих двадцати — вторая половина ещё лежит, но не ничья.
#[test]
fn the_card_tells_what_is_promised_to_a_working_squad() {
    let (mut sim, near) = quarry(2, 0, 10);
    let card = |sim: &mut Sim| sim.raid_gates(near).reserve.expect("запас");
    assert_eq!(card(&mut sim).left, vec![(0, 30)]);
    assert_eq!(card(&mut sim).claimed, 10);
    assert!(sim.field_home(GATE.0, GATE.1));
    assert_eq!(
        card(&mut sim).claimed,
        0,
        "отозванный больше ничего не ждёт"
    );
}

/// Вычищенное место исчезает: заказа нет ни в снимке, ни у заявки.
#[test]
fn a_cleared_place_is_gone_for_good() {
    let (mut sim, near) = quarry(1, 0, 10);
    until_home(&mut sim);
    assert_eq!(sim.reserve_left(near), vec![(0, 0)]);
    let gates = sim.raid_gates(near);
    assert!(!gates.possible);
    assert_eq!(gates.reserve.expect("запас").share, 0);
    assert!(!sim.launch(near, cats(&["a", "b"])));
    sim.tick_n(5000);
    assert!(!sim.raid_gates(near).possible, "само не набирается");
}

/// Брошенная работа место до дна не вычищает: последнее уносит законченная,
/// значит исчезнувший заказ всегда есть в журнале — цель на нём не запрётся.
#[test]
fn an_abandoned_work_never_empties_the_place() {
    let (mut sim, near) = quarry(1, 0, 19);
    assert!(sim.field_home(GATE.0, GATE.1));
    assert_eq!(sim.reserve_left(near), vec![(0, 1)]);
    assert!(sim.raid_gates(near).possible);
    assert_eq!(sim.tally_of(near), 0);
}

/// Остались одни образцы (§12.549) — место вычищено: заказ не держится ради
/// того, что лапами не взять. Пока лежит хоть одна обычная штука, он есть.
#[test]
fn the_shipped_junkyard_closes_with_only_samples_left() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    let def = sim.mission_index("junkyard").expect("свалка");
    let items = sim.world.resource::<ItemRules>();
    let all = sim.reserve_left(def);
    let (samples, bare): (Vec<_>, Vec<_>) = all
        .into_iter()
        .partition(|l| items.collected(l.0).is_some());
    assert!(!samples.is_empty() && !bare.is_empty());
    let mut most = bare.clone();
    most[0].1 -= 1;
    sim.world.resource_mut::<Reserves>().take(def, &most);
    let gates = sim.raid_gates(def);
    assert!(gates.possible);
    assert_eq!(gates.reserve.expect("запас").share, 1);
    sim.world
        .resource_mut::<Reserves>()
        .take(def, &[(bare[0].0, 1)]);
    let gates = sim.raid_gates(def);
    assert!(!gates.possible, "заказа больше нет");
    assert_eq!(gates.reserve.expect("запас").share, 0);
}

/// Вычищенный ангар теряет и образцы (§12.550), пропадает из списка и
/// возвращается с новой ходкой — ровно одной, образцы тоже новые.
#[test]
fn the_shipped_hangar_hides_until_it_regrows() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    sim.without_timeline();
    let def = sim.mission_index("hangar").expect("ангар");
    let items = sim.world.resource::<ItemRules>();
    let bare: Vec<_> = sim
        .reserve_left(def)
        .into_iter()
        .filter(|l| items.collected(l.0).is_none())
        .collect();
    assert!(sim.raid_gates(def).possible);
    sim.world.resource_mut::<Reserves>().take(def, &bare);
    assert!(!sim.raid_gates(def).possible);
    sim.tick();
    assert!(sim.reserve_left(def).iter().all(|l| l.1 == 0), "и образцы");
    let next = sim.raid_gates(def).reserve.expect("запас").next;
    sim.tick_n(next as usize);
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    assert_eq!(sim.reserve_left(def), rule.loot);
    assert!(sim.raid_gates(def).possible);
}

/// Место с `regrows` пустеет, но не исчезает, и набирается по ходке до предела.
#[test]
fn a_regrowing_place_fills_back_to_its_limit() {
    let (mut sim, near) = quarry(1, 100, 10);
    until_home(&mut sim);
    assert_eq!(sim.reserve_left(near), vec![(0, 0)]);
    let gates = sim.raid_gates(near);
    assert!(!gates.possible, "брать нечего — заказа не видно");
    assert!(!sim.launch(near, cats(&["a", "b"])), "и не принимают");
    let next = gates.reserve.expect("запас").next;
    assert!(next > 0 && next <= 100, "дорога домой уже в счёт: {next}");
    sim.tick_n(next as usize - 1);
    assert_eq!(sim.reserve_left(near), vec![(0, 0)]);
    sim.tick();
    assert_eq!(sim.reserve_left(near), vec![(0, 20)]);
    assert!(sim.raid_gates(near).possible, "набралось — вернулся");
    sim.tick_n(500);
    assert_eq!(
        sim.reserve_left(near),
        vec![(0, 20)],
        "выше предела не растёт"
    );
    assert_eq!(sim.raid_gates(near).reserve.expect("запас").next, 0);
}

/// Пока отряд не отработал, счёт стоит: иначе добыча разошлась бы с прогнозом.
#[test]
fn the_place_does_not_regrow_under_a_working_squad() {
    let (mut sim, near) = quarry(2, 3, 5);
    sim.world.resource_mut::<Reserves>().take(near, &[(0, 30)]);
    sim.tick_n(10);
    // Порция — десять: лежавшие пять и пять уже собранных. За пятнадцать тиков
    // из двадцати взяли семь.
    assert_eq!(sim.reserve_left(near), vec![(0, 3)]);
    until_home(&mut sim);
    assert_eq!(sim.item_total(0), 10, "ровно то, что лежало");
}

/// Шкалы заказа: известность 10, заказчик и пострадавший по 20.
fn with_sides(sim: &mut Sim, near: usize) -> (usize, usize) {
    let (patron, against) = (sim.set_faction(100), sim.set_faction(100));
    sim.set_mission_factions(near, Some(patron), Some(against), 20);
    sim.set_mission_fame(near, 10, 0);
    (patron, against)
}

/// Отозвал игрок: известность — за сделанное, заказчик штрафует за
/// несделанное, пострадавший помнит разобранное. Все три приказа одинаково и
/// ровно так, как обещал снимок.
#[test]
fn a_recall_costs_the_patrons_trust() {
    for order in ["home", "go"] {
        let (mut sim, near) = quarry(3, 0, 4);
        let (patron, against) = with_sides(&mut sim, near);
        sim.tick();
        let mission = sim.only_mission();
        let quit = sim.field_quit(mission).expect("работают");
        assert_eq!((quit.patron, quit.against), (-15, -5));
        assert_eq!(sim.fame(), 2, "уже начислено, отзыв не доплачивает");
        assert!(match order {
            "home" => sim.field_home(GATE.0, GATE.1),
            _ => sim.field_go(GATE.0, GATE.1, crate::hex::spot_code([2, 0])),
        });
        assert_eq!(sim.fame(), 2, "{order}");
        assert_eq!(sim.standing(patron), -15, "{order}");
        assert_eq!(sim.standing(against), -5, "{order}");
        assert!(
            sim.faction_is_met(patron),
            "шкала двинулась — сторона видна"
        );
        sim.tick_n(60);
        assert_eq!(sim.standing(patron), -15, "второй раз не штрафуют");
    }
}

/// Отряд повернул сам, от усталости: это не отзыв, и заказчик засчитывает
/// сделанное.
#[test]
fn a_tired_squad_is_not_fined() {
    let (mut sim, near) = quarry(3, 0, 9);
    let (patron, against) = with_sides(&mut sim, near);
    sim.set_needs(1000, 0, 0);
    sim.set_energy("a", 1);
    sim.set_energy("b", 1000);
    sim.tick();
    assert!(sim.field_now().expect("снаружи").turned);
    assert_eq!(sim.fame(), 5);
    assert_eq!(sim.standing(patron), 10);
    assert_eq!(sim.standing(against), -10);
    assert_eq!(sim.reserve_left(near), vec![(0, 50)]);
}

/// Ничейный заказ («Свалка») отзывом ни с кем не ссорит.
#[test]
fn a_neutral_place_has_nobody_to_fine() {
    let (mut sim, near) = quarry(3, 0, 9);
    sim.set_mission_fame(near, 10, 0);
    sim.tick();
    let mission = sim.only_mission();
    let quit = sim.field_quit(mission).expect("работают");
    assert_eq!((sim.fame(), quit.patron, quit.against), (5, 0, 0));
}

/// Добыча ложится в рюкзаки по ходу работы (§12.548), и на каждом тике место
/// теряет ровно то, что прибавилось в ноше; прогноз вылазки при этом стоит.
#[test]
fn loot_moves_into_the_packs_as_the_place_is_worked() {
    let (mut sim, near) = quarry(1, 0, 0);
    let mission = sim.only_mission();
    for done in 1..20 {
        sim.tick();
        let field = sim.field_now().expect("снаружи");
        assert_eq!(field.carried, vec![(0, done)], "по штуке за тик");
        assert_eq!(sim.reserve_left(near), vec![(0, 20 - done)]);
        let m = sim.world.get::<Mission>(mission).expect("вылазка");
        let rule = &sim.world.resource::<MissionRules>().0[near];
        let portion = sim
            .world
            .resource::<Reserves>()
            .stock(near, rule)
            .portion(rule, 0, &m.got);
        assert_eq!(portion, vec![(0, 20)], "порция та, с какой начали");
    }
    until_home(&mut sim);
    assert_eq!(sim.item_total(0), 20);
    assert_eq!(sim.reserve_left(near), vec![(0, 0)]);
}

/// Известность растёт с работой (§12.547): по звезде, ровно до полной, и ни
/// конец работы, ни возвращение второй раз не платят.
#[test]
fn fame_grows_as_the_place_is_worked() {
    let (mut sim, near) = quarry(3, 0, 0);
    sim.set_mission_fame(near, 10, 0);
    let mut seen = vec![sim.fame()];
    for _ in 0..300 {
        if sim.raid_count() == 0 {
            break;
        }
        sim.tick();
        if *seen.last().unwrap() != sim.fame() {
            seen.push(sim.fame());
        }
    }
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(seen, (0..=10).collect::<Vec<_>>());
}

/// Заказ, который на куски не делится, платит за результат — разом.
#[test]
fn an_indivisible_order_pays_its_fame_at_the_end() {
    let (mut sim, near, _) = working_raid(false, 0);
    sim.set_mission_fame(near, 10, 0);
    let mut seen = vec![0];
    for _ in 0..300 {
        sim.tick();
        if *seen.last().unwrap() != sim.fame() {
            seen.push(sim.fame());
        }
    }
    assert_eq!(seen, vec![0, 10]);
}

/// Платят за разобранное (§12.547): остаток в четверть ходки — четверть
/// известности, и не больше.
#[test]
fn leftovers_pay_only_their_share_of_fame() {
    let (mut sim, near) = quarry(1, 0, 0);
    sim.set_mission_fame(near, 20, 0);
    sim.world.resource_mut::<Reserves>().take(near, &[(0, 15)]);
    until_home(&mut sim);
    assert_eq!(sim.fame(), 5);
}

/// **Боевой рулсет**: без прибора полная ходка на Свалку стоит полной
/// известности, а одни оставшиеся образцы — ничего: заказ без него не
/// исчезает, и вечной дойной коровой ему быть нельзя.
#[test]
fn the_shipped_ruleset_pays_no_fame_for_samples_left_behind() {
    let sim = Sim::new(CORE).expect("рулсет");
    let rule = &sim.world.resource::<MissionRules>().0[sim.mission_index("junkyard").unwrap()];
    let items = sim.world.resource::<ItemRules>();
    let fame = |loot: &[(usize, i32)]| {
        crate::missions::order_fame(items, crate::missions::Crew::default(), rule, loot)
    };
    assert_eq!(fame(&rule.loot), rule.fame);
    let samples: Vec<_> = rule
        .loot
        .iter()
        .map(|&(i, n)| (i, if items.collected(i).is_some() { n } else { 0 }))
        .collect();
    assert!(samples.iter().any(|s| s.1 > 0));
    assert_eq!(fame(&samples), 0);
}

/// Начисленное переживает сохранение: загруженный отряд не получает второй раз —
/// ни известности, ни добычи (§12.548).
#[test]
fn paid_fame_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    let def = live.mission_index("junkyard").expect("свалка");
    live.add_squad();
    assert!(live.launch(def, cats(&["sp1", "sp2", "sp3"])));
    for _ in 0..3000 {
        live.tick();
        if live.fame() >= 1 && live.mission_phase() == Some("work") {
            break;
        }
    }
    assert_eq!((live.fame(), live.mission_phase()), (1, Some("work")));
    let scrap = live.item_index("scrap").expect("лом");
    let home = |s: &mut Sim| s.item_total(scrap);
    let (before, full) = (
        home(&mut live),
        live.reserve_left(def)
            .iter()
            .find(|l| l.0 == scrap)
            .unwrap()
            .1,
    );
    let mut back = Sim::load_from(CORE, &live.save().expect("снимок")).expect("загрузка");
    until_home_long(&mut back);
    until_home_long(&mut live);
    // Двое в лапах уносят восемь из двадцати девяти (§12.650).
    assert_eq!((back.fame(), live.fame()), (3, 3));
    let left = |s: &Sim| s.reserve_left(def).iter().find(|l| l.0 == scrap).unwrap().1;
    assert_eq!(home(&mut back), home(&mut live), "и добыча та же");
    assert!(home(&mut back) > before && left(&back) < full);
    assert_eq!(left(&back), left(&live));
}

fn until_home_long(sim: &mut Sim) {
    for _ in 0..3000 {
        if sim.raid_count() == 0 {
            return;
        }
        sim.tick();
    }
    panic!("отряд не вернулся");
}

/// Запас и счёт его возвращения переживают сохранение.
#[test]
fn the_reserve_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    let hangar = live.mission_index("hangar").expect("ангар");
    let scrap = live.item_index("scrap").expect("лом");
    live.world
        .resource_mut::<Reserves>()
        .take(hangar, &[(scrap, 40)]);
    live.tick_n(50);
    let left = live.reserve_left(hangar);
    assert!(left.contains(&(scrap, 80)));
    let mut back = Sim::load_from(CORE, &live.save().expect("снимок")).expect("загрузка");
    assert_eq!(back.reserve_left(hangar), left);
    let next = |s: &mut Sim| s.raid_gates(hangar).reserve.expect("запас").next;
    assert_eq!(next(&mut back), next(&mut live));
}

/// У пустого места с `regrows` правило ждёт, пока прибавится, а исчезнувший
/// заказ правило снимает.
#[test]
fn the_rule_waits_at_an_empty_place() {
    for regrows in [0, 150] {
        let (mut sim, near) = quarry(1, regrows, 10);
        until_home(&mut sim);
        let team = sim.new_squad_of(cats(&["a", "b"]));
        // Вычищенное навсегда не поручить, а поручённое раньше снимается само.
        assert_eq!(sim.set_duty(near, team[0], team[1], true), regrows > 0);
        if regrows == 0 {
            let mut rules = sim.world.resource_mut::<AutoRaids>();
            rules.set((team[0], team[1]), near, true);
        }
        sim.tick();
        let nodes = sim.team_snaps();
        let rules = sim.rule_snaps(&nodes);
        if regrows == 0 {
            assert!(rules.is_empty(), "места нет — и правила нет");
            continue;
        }
        assert_eq!(rules[0].duties[0].why, "dry");
        assert_eq!(sim.raid_count(), 0, "ждут");
        sim.tick_n(200);
        assert!(sim.item_total(0) >= 20 && sim.raid_count() + sim.tally_of(near) >= 2);
    }
}

/// За остатком меньше ноши группа едет, только когда других дел нет (§12.681).
#[test]
fn a_scant_rest_waits_for_an_idle_group() {
    for busy in [false, true] {
        let (mut sim, near) = quarry(1, 100_000, 10);
        until_home(&mut sim);
        // Из двадцати осталось три, а вдвоём уносят больше.
        let left = |s: &Sim| s.reserve_left(near)[0].1;
        {
            let mut reserves = sim.world.resource_mut::<Reserves>();
            reserves.0.get_mut(&near).expect("место тронуто").taken = vec![(0, 17)];
        }
        assert_eq!(left(&sim), 3);
        let team = sim.new_squad_of(cats(&["a", "b"]));
        assert!(sim.set_duty(near, team[0], team[1], true));
        let other = busy.then(|| sim.set_mission(1, 10, &[(0, 1)]));
        if let Some(other) = other {
            assert!(sim.set_duty(other, team[0], team[1], true));
        }
        sim.tick_n(300);
        match other {
            // Другое дело есть всегда — до остатка очередь не доходит.
            Some(other) => {
                assert!(sim.tally_of(other) >= 2);
                assert_eq!(left(&sim), 3);
            }
            None => assert_eq!(left(&sim), 0, "остаток вывезен"),
        }
    }
}

/// **Боевой рулсет: Свалка кончается, партия — нет** (§12.546). Всё, что она
/// приносит, приносит и заказ, который не кончается, а известность на него
/// даёт сама Свалка. Ангар кончиться не может: он единственный мирит с
/// Синдикатом.
#[test]
fn the_shipped_ruleset_outlives_its_junkyard() {
    let sim = Sim::new(CORE).expect("рулсет");
    let rules = &sim.world.resource::<MissionRules>().0;
    let ends = |r: &MissionRule| r.once || (r.reserve > 0 && r.regrows == 0);
    let junkyard = &rules[sim.mission_index("junkyard").expect("свалка")];
    let hangar = &rules[sim.mission_index("hangar").expect("ангар")];
    assert!(ends(junkyard) && junkyard.reserve > 0);
    assert!(hangar.reserve > 0 && !ends(hangar));
    let fame = junkyard.fame * junkyard.reserve;
    for &(item, _) in &junkyard.loot {
        assert!(
            rules.iter().any(|r| !ends(r)
                && r.requires <= fame
                && r.needs.is_empty()
                && !r.on_blight()
                && r.loot.iter().any(|l| l.0 == item)),
            "предмет {item} после Свалки взять негде"
        );
    }
    for r in rules.iter().filter(|r| r.reserve > 0) {
        assert!(r.partial && r.work > 0 && r.yields.is_empty());
        assert!(
            r.patron.is_none() || !ends(r),
            "заказ стороны не исчезает: это дорога назад"
        );
    }
}

// --- вместе на одном месте (§12.564) ----------------------------------------

/// Место на `loads` ходок по двадцать, два стола и четверо котов.
fn shared_quarry(loads: i32) -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#ab.cd#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(1, 2, 1);
    sim.force_tile(2, 2, 1);
    let near = sim.set_mission(2, 10, &[(0, 20)]);
    sim.set_mission_work(near, 40);
    sim.set_partial(near);
    sim.set_reserve(near, loads, 0);
    (sim, near)
}

/// Что обещано следующему отряду.
fn next_share(sim: &Sim, def: usize) -> i32 {
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    sim.raid_portion((def, None), &rule)[0].1
}

fn mission_of_cat(sim: &mut Sim, id: &str) -> Entity {
    let mut q = sim.world.query::<(&UnitId, &Squad)>();
    q.iter(&sim.world)
        .find(|(u, _)| u.0 == id)
        .expect("в отряде")
        .1
        .0
}

/// Два отряда на одном месте: первому — полная ходка, второму — остаток, как и
/// обещал прогноз, а вместе — ровно то, что лежало. Третьему обещать нечего.
/// Проход на двоих (§12.650), и второй отряд ждёт, пока первый закончит.
#[test]
fn two_squads_take_turns_and_share_what_is_left() {
    let (mut sim, near) = shared_quarry(2);
    sim.world.resource_mut::<Reserves>().take(near, &[(0, 10)]);
    assert_eq!(next_share(&sim, near), 20);
    assert!(sim.launch(near, cats(&["a", "b"])));
    sim.tick_until_away("a");
    assert_eq!(next_share(&sim, near), 10, "обещанное первым вычтено");
    assert!(sim.raid_gates(near).shared);
    assert!(sim.launch(near, cats(&["c", "d"])), "второй — туда же");
    assert!(!sim.raid_gates(near).shared, "третьему нечего");

    let mut waited = false;
    for _ in 0..300 {
        sim.tick();
        let mut q = sim.world.query::<&Mission>();
        let busy = q.iter(&sim.world).filter(|m| m.field.working()).count();
        assert!(busy < 2, "проход на один отряд");
        waited |= q.iter(&sim.world).any(|m| m.field.waiting());
        let packed: i32 = q
            .iter(&sim.world)
            .flat_map(|m| &m.field.carried)
            .map(|c| c.1)
            .sum();
        let left = sim.reserve_left(near)[0].1;
        assert_eq!(left + packed + sim.item_total(0), 30, "ничего лишнего");
    }
    assert!(waited, "второй ждал");
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(sim.item_total(0), 30);
    assert_eq!(sim.tally_of(near), 2);
}

/// Отозвали одного — второй работает дальше, и доля ушедшего достаётся ему.
#[test]
fn a_recalled_squad_leaves_its_share_to_the_other() {
    let (mut sim, near) = shared_quarry(2);
    sim.world.resource_mut::<Reserves>().take(near, &[(0, 15)]);
    assert!(sim.launch(near, cats(&["a", "b"])));
    sim.tick_until_away("a");
    assert!(sim.launch(near, cats(&["c", "d"])), "второму обещано пять");
    let first = mission_of_cat(&mut sim, "a");
    for _ in 0..100 {
        sim.tick();
        let m = sim.world.get::<Mission>(first).expect("в пути");
        if m.field.working() && m.field.work <= m.field.work_span / 2 {
            break;
        }
    }
    let (x, y) = sim.world.get::<Mission>(first).expect("работает").key();
    assert!(sim.field_home(x, y), "первого отозвали");
    until_home(&mut sim);
    assert_eq!(
        sim.item_total(0) + sim.reserve_left(near)[0].1,
        25,
        "ничего не потеряли и не напечатали"
    );
    assert!(sim.item_total(0) > 20, "второй забрал больше своих пяти");
}

/// Без запаса — по-прежнему по одному.
#[test]
fn a_place_without_a_reserve_is_not_shared() {
    let (mut sim, near) = shared_quarry(2);
    sim.set_reserve(near, 0, 0);
    assert!(sim.launch(near, cats(&["a", "b"])));
    assert!(!sim.raid_gates(near).shared);
    assert!(!sim.launch(near, cats(&["c", "d"])));
}

/// Боевой рулсет: вместе разбирают Свалку, ангар, жилы (§12.651), остаток логова
/// (§12.662), теплицы (§12.668), тайники и обломки (§12.693).
#[test]
fn the_shipped_ruleset_shares_only_places_with_a_reserve() {
    let sim = Sim::new(CORE).expect("рулсет");
    let rules = &sim.world.resource::<MissionRules>().0;
    let stocked = rules.iter().filter(|r| r.reserve > 0);
    assert!(stocked.clone().all(|r| r.partial && r.needs_table()));
    assert_eq!(stocked.count(), 7);
}
