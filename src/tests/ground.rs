//! Цена гексов и выбор пути (§12.602).

use super::field::GATE;
use super::*;
use crate::ground::{Ground, PLAIN_STEP};
use crate::hex::{Hex, board, hex_adjacent, hex_distance, hex_line};
use crate::missions::{
    Crew, STRIDE, advance, field_ticks, field_way, hex_len, on_road, order_time, order_way,
    road_there, task_left, walk_ticks,
};

const PACE: i32 = 4;

/// Вдвое быстрая дорога в обход: от `[0, 2]` рядом `r = 2` до `[8, 2]`.
fn road() -> Vec<Hex> {
    (0..=8).map(|q| [q, 2]).collect()
}

fn with_road() -> Ground {
    Ground::new([0, 0], road().into_iter().map(|h| (h, 50)))
}

fn price(ground: &Ground, way: &[Hex]) -> i32 {
    way.windows(2).map(|w| ground.price(w[0], w[1])).sum()
}

/// Без цен карта прежняя: путь — прямая, цена — число шагов.
#[test]
fn plain_ground_walks_straight() {
    let ground = Ground::new([0, 0], [([3, 0], 100)]);
    for to in board([0, 0]) {
        assert_eq!(ground.route([1, 1], to), hex_line([1, 1], to));
        let steps = hex_distance([1, 1], to);
        assert_eq!(ground.dist([1, 1], to), steps * PLAIN_STEP);
    }
}

/// На боевой карте путь между любыми гексами связный, стоит ровно `dist`, в обе
/// стороны одинаково и не дороже прямой; где дорога не помогает — он и есть прямая.
#[test]
fn the_shipped_ground_finds_the_cheapest_way_both_ways() {
    let mut rs = super::sites::shipped();
    rs.lay_roads().expect("дороги");
    let ground = rs.ground();
    let all = board(rs.outskirts.home);
    let mut bent = 0;
    for &a in all.iter().step_by(7) {
        for &b in all.iter().step_by(5) {
            let way = ground.route(a, b);
            assert_eq!((way[0], *way.last().unwrap()), (a, b));
            assert!(way.windows(2).all(|w| hex_adjacent(w[0], w[1])));
            assert_eq!(price(&ground, &way), ground.dist(a, b), "{a:?} — {b:?}");
            assert_eq!(ground.dist(a, b), ground.dist(b, a));
            let line = hex_line(a, b);
            let straight = price(&ground, &line);
            assert!(ground.dist(a, b) <= straight);
            if ground.dist(a, b) == straight {
                assert_eq!(way, line, "зря петляет");
            } else {
                bent += 1;
            }
        }
    }
    assert!(bent > 0, "дорога никому не помогла");
}

/// Мир с дорогой в обход: гекс базы `[0, 0]`, участок `[8, 2]` в её конце.
fn road_world() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    let site = sim.set_site("Дальний", (8, 2));
    let def = sim.set_mission(1, 0, &[(0, 5)]);
    sim.set_mission_site(def, site);
    sim.world.insert_resource(FieldRules {
        pace: PACE,
        pack: 0,
    });
    let ground = with_road();
    let leg = PACE * ground.dist([0, 0], [8, 2]);
    sim.world.resource_mut::<SiteRules>().2 = ground;
    sim.world.resource_mut::<MissionRules>().0[def].legs = Some((leg, leg));
    (sim, def)
}

/// Отряд сам выходит на дорогу и идёт по ней, и поход туда и обратно длится
/// ровно столько, сколько обещал прогноз.
#[test]
fn a_squad_takes_the_road_because_it_is_faster() {
    let (mut sim, def) = road_world();
    assert!(sim.launch(def, vec!["a".into()]));
    let plan = sim.mission_trail().expect("собираются").hexes;
    let on_road = plan.iter().filter(|h| road().contains(h)).count();
    assert!(on_road >= 8, "по дороге: {plan:?}");
    assert_ne!(plan, hex_line([0, 0], [8, 2]));
    let span = sim.mission_span_of(def, 1);
    assert!(span < 2 * PACE * hex_distance([0, 0], [8, 2]), "быстрее");
    sim.tick_until_away("a");
    let mut seen = vec![[0, 0]];
    let mut ticks = 0;
    while sim.is_away("a") {
        let at = sim.field_now().expect("снаружи").at;
        if *seen.last().unwrap() != at {
            seen.push(at);
        }
        sim.tick();
        ticks += 1;
        assert!(ticks <= span + 2, "дольше прогноза");
    }
    assert!((ticks - span).abs() <= 1, "{ticks} против {span}");
    assert!(seen.starts_with(&plan), "прошли по пунктиру: {seen:?}");
}

/// Разворот посреди быстрого шага: назад ровно пройденное, без прыжка.
#[test]
fn turning_back_on_the_road_keeps_the_walked_part() {
    let (mut sim, def) = road_world();
    assert!(sim.launch(def, vec!["a".into()]));
    sim.tick_until_away("a");
    let half = PACE * STRIDE / 2;
    // Первый тик шага по дороге: он вдвое короче обычного.
    let before = loop {
        let f = sim.field_now().expect("снаружи");
        let fast = f.route.first().is_some_and(|n| road().contains(n)) && road().contains(&f.at);
        if fast && f.step < half {
            break f;
        }
        sim.tick();
    };
    assert!(sim.field_home(GATE.0, GATE.1));
    let after = sim.field_now().expect("снаружи");
    if after.at == before.at {
        assert_eq!(after.step, before.step);
    } else {
        assert_eq!(after.at, before.route[0], "числится в гексе, куда шёл");
        assert_eq!(after.step, half - before.step, "назад — пройденное");
    }
}

/// До выбора отряда заказ называет только своё время (§12.608): у каравана это путь
/// с ним, у работы на месте — она одна, и дороги от базы нет ни у кого.
#[test]
fn an_order_without_a_squad_counts_only_its_own_time() {
    let mut sim =
        opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let rules = sim.world.resource::<MissionRules>().0.clone();
    let convoy = sim.mission_index("convoy").expect("караван");
    let road = {
        let sites = sim.world.resource::<SiteRules>();
        sites.0[rules[convoy].site().expect("участок")].road.len() as i32
    };
    assert_eq!(rules[convoy].work, 0);
    assert_eq!(sim.raid_gates(convoy).work_slow, road * sim.field_pace());
    let hangar = sim.mission_index("hangar").expect("ангар");
    let (work, squad) = (rules[hangar].work, rules[hangar].squad as i32);
    assert_eq!(sim.raid_gates(hangar).work_slow, (work + squad - 1) / squad);
}

/// У каравана путь с ним — работа, а дорога — только до начала и домой (§12.610).
#[test]
fn leading_a_convoy_is_work_and_not_road() {
    let mut sim =
        opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let def = sim.mission_index("convoy").expect("караван");
    let led = sim.raid_gates(def).work_slow;
    let span = sim.node_spans(GATE.0, GATE.1)[def];
    assert!(0 < led && led < span);
    assert_eq!(sim.node_work_spans(GATE.0, GATE.1)[def], led);
    let (there, back) = sim.node_road_spans(GATE.0, GATE.1);
    assert_eq!(there[def] + back[def], span - led);
    assert!(there[def] < back[def], "начало дороги ближе её конца");
}

/// Остаток заказа у вышедшего отряда — без дороги к месту и домой (§12.609): стоит,
/// пока идут, убывает по тику за делом и кончается вместе с ним.
#[test]
fn the_time_left_on_a_task_ignores_the_road() {
    let sim = opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let len = hex_len(sim.field_pace(), 0);
    let def = sim.mission_index("convoy").expect("караван");
    let site = sim.world.resource::<MissionRules>().0[def].site();
    let sites = sim.world.resource::<SiteRules>().clone();
    let field = Field {
        at: sites.1,
        goal: Goal::Work,
        ..Default::default()
    };
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    let (mut way, ..) = order_way(&rule, &sites, len, 0, &field, site, None);
    let whole = order_time(&rule, &sites, sim.field_pace(), rule.squad, Crew::default());
    let (mut walked, mut last) = (0, i32::MAX);
    while way.moving() {
        let left = task_left(&way, len, 0);
        let there = road_there(&way, len, &sites, 0);
        if on_road(&way) {
            walked += 1;
            assert_eq!(there, 0, "начало пройдено");
            assert!(left <= whole && left > 0, "ведут: {left} из {whole}");
        } else {
            assert_eq!(left, whole, "идут к месту");
            assert!(there > 0 && there < last, "дорога убывает: {there}");
            last = there;
        }
        advance(&sites.2, &mut way, len);
    }
    assert!(
        (walked - whole).abs() <= 1,
        "вели {walked} тиков из {whole}"
    );
    let mut at_work = Field {
        goal: Goal::Work,
        work: 7,
        work_span: 20,
        ..Default::default()
    };
    assert_eq!(task_left(&at_work, len, 100), 7, "за работой — её остаток");
    at_work.goal = Goal::Home;
    at_work.work = 0;
    assert_eq!(task_left(&at_work, len, 100), 0, "идут домой");
}

/// Караван идёт обычным шагом даже по дороге, а отпустивший его отряд — быстрым.
#[test]
fn a_convoy_walks_the_road_at_plain_pace() {
    let sim = opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let def = sim.mission_index("convoy").expect("заказ");
    let pace = sim.field_pace();
    let sites = sim.world.resource::<SiteRules>().clone();
    let rule = sim.world.resource::<MissionRules>().0[def].clone();
    let road = &sites.0[rule.site().expect("участок")].road;
    let end = *road.last().expect("дорога");
    let (there, back) = rule.legs.expect("проложена");
    let ground = &sites.2;
    let start = sites.0[rule.site().unwrap()].at;
    assert_eq!(
        there - pace * ground.dist(sites.1, start),
        pace * PLAIN_STEP * road.len() as i32,
        "с караваном — обычным шагом"
    );
    assert_eq!(back, pace * ground.dist(end, sites.1));
    let home = ground.route(end, sites.1);
    assert!(
        road.contains(&home[1]),
        "домой начинают по дороге: {home:?}"
    );
    assert!(back < pace * PLAIN_STEP * hex_distance(end, sites.1));
}

/// Срок без пути (`field_ticks`) — ровно длина пути, который построит `field_way`:
/// стоя, посреди шага и на подходе, с тропами и без.
#[test]
fn the_time_of_a_way_is_the_length_of_the_way() {
    let ground = with_road();
    let starts = [(0, 0), (1, 0), (1, 2), (3, 0), (0, 7)];
    for cut in [0, 25] {
        let len = hex_len(PACE, cut);
        for next in [[3, 1], [2, 2], [1, 2]] {
            for (part, off) in starts {
                let field = Field {
                    at: [2, 1],
                    route: if part > 0 { vec![next] } else { Vec::new() },
                    step: ground.price([2, 1], next) * (len / PLAIN_STEP) * part / 3,
                    off,
                    ..Field::default()
                };
                for to in board([0, 0]).into_iter().step_by(3) {
                    let (way, ticks) = field_way(&ground, len, &field, to, 5);
                    let hexes = [&[way.at], &way.route[..]].concat();
                    let units = match way.route.len() {
                        0 => (way.spur - way.off).abs(),
                        _ => {
                            let rest = len / PLAIN_STEP * price(&ground, &hexes[1..]);
                            way.off + way.step + rest + way.spur
                        }
                    };
                    assert_eq!(ticks, walk_ticks(units), "{field:?} — {to:?}");
                    assert_eq!(ticks, field_ticks(&ground, len, &field, to, 5));
                }
            }
        }
    }
}
