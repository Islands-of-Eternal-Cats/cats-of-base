//! Участки внешнего мира и очаги на них (§12.198).
//!
//! Проверяем не отдельные функции, а прогон цепочки: очаг растёт и ползёт
//! системой `grow_blights`, а закрывает заказы и снимается на возвращении —
//! фасадом и `run_missions`, то есть в трёх разных местах одного тика.
//!
//! Схема всюду одна: коридор со шлюзом (тайл 1) и коты рядом. Карта заводится
//! явно (`set_site`, `set_blight_kind`) — у схемы `sim_from` её нет, как нет
//! фракций и рынка.

use super::*;
use crate::ground::PLAIN_STEP;
use crate::ruleset::TargetDef;

/// Гексы области очагов, без пород.
fn area_of(sim: &Sim) -> Vec<Hex> {
    let area = crate::sites::blight_area(sim.world.resource::<Blights>());
    area.into_iter().map(|(at, _)| at).collect()
}

/// Мир со шлюзом и заказом; карту тесты добавляют сами.
fn sim_with_gate(rows: &[&str], gate: (i32, i32), squad: usize, ticks: i32) -> (Sim, usize) {
    let mut sim = sim_from(rows);
    sim.set_gate(1, true);
    sim.force_tile(gate.0, gate.1, 1);
    let mission = sim.set_mission(squad, ticks, &[(0, 5)]);
    (sim, mission)
}

fn squad(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

// --- рост ------------------------------------------------------------------

#[test]
fn a_blight_climbs_a_stage_when_its_time_comes() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 3, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.seed_blight(site, kind);
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "сел первой ступенью");

    sim.tick_n(9);
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "срок ещё не вышел");
    sim.tick_n(1);
    assert_eq!(
        sim.blight_at(site),
        Some((kind, 2)),
        "и поднялся на ступень"
    );
    assert_eq!(sim.blight_age(site), 0, "счётчик пошёл заново");
}

#[test]
fn a_blight_stops_at_the_top_stage() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(5, 2, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.seed_blight(site, kind);

    sim.tick_n(100);
    assert_eq!(
        sim.blight_at(site),
        Some((kind, 2)),
        "выше предела не растёт"
    );
}

/// Ноль в `grows` — общее правило нулей: механика выключена, и очаг сидит на
/// той ступени, какой сел. На этом стоят все чужие тесты.
#[test]
fn a_blight_that_never_grows_just_sits() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(0, 3, true, 0);
    let a = sim.set_site("Свалка", (-1, 0));
    let b = sim.set_site("Шахты", (1, 0));
    sim.seed_blight(a, kind);

    sim.tick_n(500);
    assert_eq!(sim.blight_at(a), Some((kind, 1)), "ступень не двинулась");
    assert_eq!(sim.blight_at(b), None, "и никуда не расползлось");
}

/// Ноль в `stages` читается как единица: очаг без ступеней — это очаг одной
/// ступени, а не очаг, которого нет.
#[test]
fn no_stages_means_one_stage() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(5, 0, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.seed_blight(site, kind);

    sim.tick_n(50);
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "растить было некуда");
}

// --- расползание -----------------------------------------------------------

#[test]
fn a_ripe_blight_spreads_to_a_neighbour() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 2, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    // Первый по порядку сосед корня — на него корень и шагнёт (§12.496).
    let b = sim.set_site("Шахты", (1, 0));
    sim.seed_blight(a, kind);

    sim.tick_n(10); // ступень 1 → 2
    assert_eq!(sim.blight_at(a), Some((kind, 2)));
    assert_eq!(sim.blight_at(b), None, "на пределе, но ещё не пополз");

    sim.tick_n(10);
    assert_eq!(
        sim.blight_at(b),
        Some((kind, 1)),
        "сосед заражён первой ступенью"
    );
    assert_eq!(sim.blight_at(a), Some((kind, 2)), "а сам остался на месте");
    assert_eq!(sim.blight_count(), 2, "и только он один");
}

/// Всё идёт от корня (§12.496): очаг растёт кольцами вокруг него, и дальний
/// участок заражается только после того, как заняты все гексы ближе к корню.
#[test]
fn a_blight_reaches_the_nearer_site_first() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (3, 0));
    let near = sim.set_site("Шахты", (4, 0)); // последний по порядку сосед
    let far = sim.set_site("Дорога", (6, 0)); // три шага от корня
    sim.seed_blight(a, kind);

    sim.tick_n(60);
    assert_eq!(
        sim.blight_at(near),
        Some((kind, 1)),
        "кольцо — и ближний заражён"
    );
    assert_eq!(sim.blight_at(far), None, "до дальнего ещё кольцо");
    let mut guard = 0;
    while sim.blight_at(far).is_none() {
        sim.tick_n(1);
        guard += 1;
        assert!(guard < 1000, "дальний так и не заражён");
    }
    let root = sim.site_hex(a);
    let blights = sim.world.resource::<Blights>();
    for q in -2..=2 {
        for r in -2..=2 {
            let c = [root[0] + q, root[1] + r];
            if crate::hex::hex_distance(root, c) <= 2 {
                assert!(blights.at(c).is_some(), "{c:?} у корня осталось чистым");
            }
        }
    }
}

/// Область растёт, только пока за её краем есть чистый гекс поля: иначе фронт
/// полз бы в пустоту, а прогноз обещал бы шаг, после которого ничего не
/// меняется. Шаг — гекс, поэтому поле радиуса 2 занимается за 18 шагов.
#[test]
fn an_area_stops_where_nothing_is_left_to_take() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (0, 0));
    let b = sim.set_site("Шахты", (2, 0));
    sim.seed_blight(a, kind);

    assert!(
        matches!(
            sim.site_step(a),
            Some((Step::Spread { hits, .. }, 10)) if hits.is_empty()
        ),
        "сперва подползёт на гекс"
    );
    sim.tick_n(180);
    assert_eq!(sim.blight_at(b), Some((kind, 1)));
    assert_eq!(sim.blight_count(), 19, "поле радиуса 2 занято целиком");
    sim.tick_n(50);
    assert_eq!(
        sim.blight_count(),
        19,
        "за край поля очаг не ползёт — стоит"
    );
    assert_eq!(sim.site_step(a), Some((Step::Held, 0)));
}

/// Гекс базы область **не** обходит (§12.497): дошедший до базы очаг
/// заращивает вход.
#[test]
fn the_area_reaches_the_base_hex() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    sim.set_site("Теплицы", (-2, 0));
    sim.seed_blight(a, kind);
    sim.tick_n(200);
    let area = area_of(&sim);
    assert!(area.contains(&[1, 0]), "до порога дошла");
    assert!(area.contains(&[0, 0]), "и вход зарос");
}

/// Расползание идёт по гексу за шаг (§12.496): рост площади линеен — сколько
/// бы ни было краёв, ползёт один корень, и цепочки за тик не бывает.
#[test]
fn spreading_takes_one_step_at_a_time() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    sim.set_site("Дорога", (6, 0));
    sim.seed_blight(a, kind);

    for step in 1..=10 {
        sim.tick_n(9);
        assert_eq!(sim.blight_count(), step, "до шага {step} — ни гекса больше");
        sim.tick_n(1);
        assert_eq!(sim.blight_count(), step + 1, "шаг {step} — ровно один гекс");
    }
}

/// Некуда — счётчик стоит на пороге и тронется, как только сосед освободится:
/// ждать полный круг заново очаг не обязан, он всё это время был готов.
#[test]
fn a_blocked_blight_waits_at_the_threshold() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let rust = sim.set_blight_kind(0, 1, false, 0);
    // Поле радиуса 1: кольцо из шести гексов вокруг базы и сама база (§12.497).
    let a = sim.set_site("Свалка", (1, 0));
    let b = sim.set_site("Шахты", (1, -1));
    sim.seed_blight(a, kind);
    sim.seed_blight(b, rust);

    sim.tick_n(70);
    assert_eq!(sim.blight_count(), 7, "кольцо и вход заняты");
    assert_eq!(sim.site_step(a), Some((Step::Held, 0)), "идти некуда");

    // Соседа зачистили — очаг трогается ближайшим тиком, а не через 10.
    sim.clear_blight(b);
    sim.tick_n(1);
    assert_eq!(
        sim.blight_at(b),
        Some((kind, 1)),
        "занял освободившееся место"
    );
}

/// На занятый участок очаг не садится: два очага на одном месте — это второе
/// состояние там, где игрок видит один кружок.
#[test]
fn a_blight_never_lands_on_an_occupied_site() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let weed = sim.set_blight_kind(10, 1, true, 0);
    let rust = sim.set_blight_kind(0, 1, false, 0);
    let a = sim.set_site("Свалка", (0, 0));
    let b = sim.set_site("Шахты", (1, 0));
    sim.seed_blight(a, weed);
    sim.seed_blight(b, rust);

    sim.tick_n(30);
    assert_eq!(sim.blight_at(b), Some((rust, 1)), "чужой очаг не подменён");
}

// --- прогноз ---------------------------------------------------------------

/// Прогноз считает **ядро**, и он обязан совпадать с тем, что случится: это
/// то же выражение, каким шагает сама система (инвариант 14).
#[test]
fn the_forecast_tells_what_will_actually_happen() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 2, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    let b = sim.set_site("Шахты", (1, 0));
    sim.seed_blight(a, kind);

    assert_eq!(
        sim.site_step(a),
        Some((Step::Grow(2), 10)),
        "сперва ступень"
    );
    sim.tick_n(4);
    assert_eq!(sim.site_step(a), Some((Step::Grow(2), 6)), "срок тикает");

    sim.tick_n(6);
    assert!(
        matches!(
            sim.site_step(a),
            Some((Step::Spread { from: [2, 0], to: [1, 0], hits }, 10)) if hits == vec![b]
        ),
        "на пределе — и названо, куда именно и откуда"
    );
}

#[test]
fn a_clean_site_has_no_forecast() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let site = sim.set_site("Свалка", (-1, 0));
    assert_eq!(sim.site_step(site), None, "очага нет — и шага нет");
}

// --- цена бездействия ------------------------------------------------------

/// Заражённый участок закрывает свои заказы. Это вся цена бездействия: игрок
/// теряет возможности, а не котов.
#[test]
fn a_blighted_site_closes_its_orders() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_site(m, site);
    assert!(sim.raid_gates(m).reachable, "пока чисто — заказ открыт");

    sim.seed_blight(site, kind);
    assert!(!sim.raid_gates(m).reachable, "заражено — заказ закрыт");
    assert!(!sim.launch(m, squad(&["a", "b"])), "и заявка отклонена");
    // С §12.242 заказ под очагом из колонки штаба прячется — его место на
    // карте, где стоит зачистка, — и лента говорит то же, что экран (§12.324).
    assert!(!sim.raid_is_open(m), "и в штабе его нет");
}

/// Заказ без места не закрывается никогда: вылазка за своим идёт за котом, а не
/// в точку, и запирать её картой значило бы сделать плен необратимым (§12.40).
#[test]
fn a_placeless_order_is_never_closed_by_the_map() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.seed_blight(site, kind);

    assert!(
        sim.raid_gates(m).reachable,
        "места у заказа нет — и ворот нет"
    );
    assert!(sim.launch(m, squad(&["a", "b"])), "заявка принята");
}

// --- разведка (§12.320) ----------------------------------------------------

/// Участок разведан, когда на нём открылся заказ; участок без заказов — нет.
#[test]
fn a_site_is_found_by_its_first_open_order() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let dump = sim.set_site("Свалка", (-1, 0));
    let empty = sim.set_site("Шахты", (1, 0));
    sim.set_mission_site(m, dump);

    sim.tick_n(1);
    assert!(sim.site_met(dump), "заказ открыт — участок разведан");
    assert!(!sim.site_met(empty), "заказов нет — и знать о нём нечего");
}

/// Заказ, до которого база не доросла, участок не открывает: на карте он
/// назвал бы место раньше, чем там появилось дело.
#[test]
fn a_locked_order_does_not_reveal_its_site() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let dump = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_site(m, dump);
    sim.set_mission_fame(m, 0, 20);

    sim.tick_n(1);
    assert!(!sim.site_met(dump), "известности мало — участок в тумане");
    sim.set_fame(20);
    sim.tick_n(1);
    assert!(sim.site_met(dump), "доросли — разведан");
}

/// Очаг открывает и свой участок, и тот, который заразит следующий шаг
/// (§12.494, §12.496): прогноз называет его по имени. Дальше туман стоит —
/// даже у соседа, до которого очередь ещё не дошла.
#[test]
fn a_blight_reveals_its_site_and_its_next_victims() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("А", (2, 0));
    let b = sim.set_site("Б", (1, 0));
    let c = sim.set_site("В", (3, 0));
    sim.seed_blight(a, kind);

    sim.tick_n(1);
    assert!(sim.site_met(a), "горящий участок разведан");
    assert!(sim.site_met(b), "и тот, кого заденет следующий шаг");
    assert!(!sim.site_met(c), "а следующий за ним — нет");
}

/// Разведанное не забывается: очаг снят, заказов на участке нет, а участок
/// остаётся на карте с именем.
#[test]
fn a_found_site_stays_found() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 2, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);
    sim.tick_n(1);
    assert!(sim.site_met(site));

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    sim.tick_n(30);
    assert_eq!(sim.blight_at(site), None, "очаг снят");
    assert!(sim.site_met(site), "а участок по-прежнему разведан");
}

// --- зачистка --------------------------------------------------------------

/// Заказ на зачистку открыт там, где очаг, и нигде больше.
#[test]
fn a_cleanup_order_lives_where_the_blight_is() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);

    assert!(!sim.raid_gates(m).possible, "очага нет — цели нет");
    assert!(!sim.raid_is_open(m), "и заказа в списке нет вовсе");
    assert!(sim.raid_gates(m).targets.is_empty());

    sim.seed_blight(site, kind);
    assert!(sim.raid_gates(m).possible, "очаг есть — есть и цель");
    assert!(sim.raid_is_open(m), "и заказ появился в списке");
    assert_eq!(
        sim.raid_gates(m).targets,
        vec![sim.site_code(site)],
        "и названо, куда идти"
    );
}

#[test]
fn a_successful_cleanup_clears_the_blight() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 2, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    assert_eq!(sim.mission_site(), Some(site), "цель заморожена в заявке");
    sim.tick_n(30);
    assert_eq!(sim.blight_at(site), None, "очаг снят");
}

/// Очаг гаснет **на конце работы, а не на возвращении** (§12.244): отряд,
/// который идёт домой, дело уже сделал, и гореть участку всю дорогу назад
/// незачем. Добыча при этом по-прежнему ложится на шлюз по приходу.
#[test]
fn a_cleanup_clears_the_blight_when_the_work_ends_not_at_the_gate() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    sim.set_mission_work(m, 20);
    let kind = sim.set_blight_kind(0, 2, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    // Дождаться ухода и пройти дорогу туда и работу — до первого тика «домой».
    let mut guard = 0;
    while sim.mission_phase() != Some("back") {
        assert_eq!(
            sim.blight_at(site),
            Some((kind, 1)),
            "пока работают — горит"
        );
        sim.tick_n(1);
        guard += 1;
        assert!(guard < 200, "стадия «домой» так и не настала");
    }
    assert_eq!(
        sim.blight_at(site),
        None,
        "снят в первый же тик дороги домой"
    );
    assert!(
        sim.raid_left(m).is_some_and(|l| l > 0),
        "а отряд ещё в поле"
    );
    assert_eq!(sim.item_at(3, 1, 0), 0, "добычи на шлюзе пока нет");
    let left = sim.raid_left(m).unwrap() as usize;
    sim.tick_n(left);
    assert_eq!(sim.raid_left(m), None, "вернулись");
    assert_eq!(sim.item_at(3, 1, 0), 5, "и только теперь добыча на шлюзе");
}

/// Провал не снимает ничего: доля меряет добычу, а половины очага не бывает.
#[test]
fn a_failed_cleanup_leaves_the_blight_alone() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    // Заведомо провальная: сложность вдвое выше силы двух безоружных котов.
    sim.set_risky_mission(2, 10, 0, 0, &[]);
    if let Some(rule) = sim.world.resource_mut::<MissionRules>().0.get_mut(m) {
        rule.danger = 40;
    }
    sim.seed_blight(site, kind);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    sim.tick_n(30);
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "очаг на месте");
}

/// Неполный успех сбивает ступень: отряд отработал, но не дотянул. Отсюда и
/// вся драматургия §12.206 — отлежаться и сходить снова, если сбиваешь быстрее,
/// чем очаг растёт обратно.
#[test]
fn a_partial_cleanup_knocks_one_stage_off() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    // Ступень тяжелее отряда, но не вдвое: доля неполная, провала нет.
    let kind = sim.set_blight_kind(0, 5, false, 1);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);
    sim.set_blight_stage(site, 4);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    sim.tick_n(30);
    assert_eq!(
        sim.blight_at(site),
        Some((kind, 3)),
        "ступень сбита на одну"
    );
}

/// Свежее пятно неполный успех не снимает: очистка — это полный успех, иначе
/// «справился» и «почти справился» на первой ступени неразличимы, и состав
/// отряда там не значит ничего.
#[test]
fn a_partial_cleanup_never_clears_the_first_stage() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    // Сложность первой ступени выше силы двойки, но не вдвое: доля неполная.
    let kind = sim.set_blight_kind(0, 5, false, 3);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    sim.tick_n(30);
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "пятно на месте");
}

/// Сбитая ступень **покупает время**: счётчик роста обнуляется, иначе очаг
/// вернул бы её тем же тиком и работа отряда не значила бы ничего.
#[test]
fn a_knocked_blight_starts_its_clock_over() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(40, 5, false, 1);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);
    sim.set_blight_stage(site, 4);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    sim.tick_n(30);
    assert_eq!(sim.blight_at(site), Some((kind, 3)), "ступень сбита");
    // Счёт до следующей ступени пошёл заново — с конца работы отряда
    // (§12.244), а не с посева: это и есть купленное базе время.
    let (step, left) = sim.site_step(site).expect("очаг растёт дальше");
    assert_eq!(step, Step::Grow(4), "следующим шагом вернёт сбитое");
    // Считай очаг от посева — осталось бы десять (сорок минус тридцать
    // прожитых); он считает от конца работы, и потому заметно больше.
    assert!(left > 15, "счётчик пошёл заново: осталось {left}");
}

/// Провал зачистки пленных не оставляет: очаг — биологическая угроза от
/// природы, у неё нет ни воли, ни лагеря, и брать в плен там некому. Цена
/// провала прежняя — добыча и здоровье, — но кот возвращается всегда.
#[test]
fn a_failed_cleanup_takes_no_captives() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    // Вылазка за своим есть и открыта — то есть плен был бы возможен.
    sim.set_rescue_mission(1, 5, 0);
    if let Some(rule) = sim.world.resource_mut::<MissionRules>().0.get_mut(m) {
        rule.danger = 40;
    }
    sim.seed_blight(site, kind);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    sim.tick_n(30);
    assert_eq!(
        sim.blight_at(site),
        Some((kind, 1)),
        "провал, очаг на месте"
    );
    assert!(!sim.is_captive("a") && !sim.is_captive("b"), "оба дома");
    assert!(!sim.is_away("a") && !sim.is_away("b"), "и оба на базе");
}

/// Породу сверяем на месте: пока отряд шёл, очаг мог зачистить сосед, а на
/// освободившийся участок сесть что-то другое. Снять чужой очаг «за компанию»
/// значило бы отдать игроку работу, которой он не делал.
#[test]
fn a_cleanup_does_not_wipe_a_different_blight() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let weed = sim.set_blight_kind(0, 1, false, 0);
    let rust = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, weed);
    sim.seed_blight(site, weed);

    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    // Пока отряд в поле, очаг подменили другой породой.
    sim.tick_n(12);
    sim.clear_blight(site);
    sim.seed_blight(site, rust);

    sim.tick_n(20);
    assert_eq!(sim.blight_at(site), Some((rust, 1)), "чужой очаг не тронут");
}

// --- сложность -------------------------------------------------------------

/// Ступень делает зачистку тяжелее — тем же `outcome`, каким считается любой
/// исход: ходить рано дёшево, поздно дорого. В этом весь выбор игрока.
#[test]
fn a_riper_blight_is_harder_to_clear() {
    let clear_at = |stage: i32| {
        let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
        // Растить некогда: ступень выставляем прямо, чтобы мерить только её.
        let kind = sim.set_blight_kind(0, 5, false, 1);
        let site = sim.set_site("Свалка", (-1, 0));
        sim.set_mission_cleanses(m, kind);
        sim.seed_blight(site, kind);
        sim.set_blight_stage(site, stage);
        sim.launch_to(m, squad(&["a", "b"]), site);
        sim.tick_n(30);
        sim.blight_at(site).is_none()
    };

    assert!(clear_at(1), "свежий очаг двое снимают");
    assert!(!clear_at(5), "запущенный им уже не по зубам");
}

// --- цель ------------------------------------------------------------------

/// Не назвал участок — заказ идёт на самый запущенный очаг: это и есть
/// «держи район чистым» у правила автовылазки.
#[test]
fn an_unnamed_cleanup_goes_to_the_ripest_blight() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 3, false, 0);
    let a = sim.set_site("Свалка", (-1, 0));
    let b = sim.set_site("Шахты", (1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(a, kind);
    sim.seed_blight(b, kind);
    sim.set_blight_stage(b, 3);

    assert_eq!(sim.raid_aim(m), Some(b), "цель — самый запущенный");
    assert_eq!(
        sim.raid_gates(m).targets,
        vec![sim.site_code(b), sim.site_code(a)],
        "и список в том же порядке"
    );
}

/// Обычный заказ идёт к себе домой, участка называть нечего.
#[test]
fn a_placed_order_aims_at_its_own_site() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_site(m, site);
    assert_eq!(sim.raid_aim(m), Some(site));
    assert!(sim.raid_gates(m).targets.is_empty(), "целей у него нет");
}

/// Очаг зачистили, пока отряд собирался, — заявка отклоняется: заказ на
/// зачистку без цели это заказ, которого нет.
#[test]
fn a_cleanup_without_a_target_is_refused() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);

    assert!(!sim.launch(m, squad(&["a", "b"])), "идти некуда");
    assert!(
        !sim.launch_to(m, squad(&["a", "b"]), site),
        "и на чистый тоже"
    );
}

// --- посев расписанием -----------------------------------------------------

/// Расписание называет дату, карта — адрес (§12.198): вместе они делают записку
/// картой путей, а не списком дат.
#[test]
fn a_timeline_event_seeds_the_map() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    let event = sim.set_event(5, &[], &[], 0, 0);
    if let Some(rule) = sim.world.resource_mut::<TimelineRules>().0.get_mut(event) {
        rule.seeds = vec![(site, kind)];
    }

    sim.tick_n(4);
    assert_eq!(sim.blight_at(site), None, "срок не вышел");
    sim.tick_n(1);
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "очаг сел по адресу");
}

/// Посев не зависит от готовности базы: очаг — событие мира, а не штраф за
/// неуспетую технологию.
#[test]
fn seeding_ignores_whether_the_base_was_ready() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(0, 1, false, 0);
    let site = sim.set_site("Свалка", (-1, 0));
    let event = sim.set_event(5, &["нечто"], &[], 0, 0);
    if let Some(rule) = sim.world.resource_mut::<TimelineRules>().0.get_mut(event) {
        rule.seeds = vec![(site, kind)];
    }

    sim.tick_n(6);
    assert_eq!(
        sim.happened(event),
        Some(false),
        "событие прошло, база не успела"
    );
    assert_eq!(sim.blight_at(site), Some((kind, 1)), "очаг всё равно сел");
}

// --- сторожа на боевом рулсете ---------------------------------------------
//
// Разбираем **сам YAML**, а не мир `Sim::new`, по доводу §12.134: конструктор
// схлопывает пропавшие `id` через `filter_map`, то есть глотает как раз те
// опечатки, которые сторож и ловит. Опечатка в `site:` не падает, а тихо делает
// заказ безместным — то есть навсегда открытым, — и заметить это можно только
// по тому, что цена бездействия куда-то делась.

use crate::ruleset::Ruleset;

pub(super) fn shipped() -> Ruleset {
    serde_yaml::from_str(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет читается")
}

/// Каждое имя участка и породы, названное где угодно, существует.
#[test]
fn the_shipped_ruleset_names_only_sites_that_exist() {
    let rs = shipped();
    let sites: Vec<&str> = rs.sites.iter().map(|s| s.id.as_str()).collect();
    let kinds: Vec<&str> = rs.blights.iter().map(|b| b.id.as_str()).collect();

    for site in &rs.sites {
        assert!(
            site.blight.is_empty() || kinds.contains(&site.blight.as_str()),
            "стартовый посев на «{}» называет неизвестную породу «{}»",
            site.id,
            site.blight,
        );
    }
    rs.check_orders().expect("цели заказов");
    for e in &rs.timeline {
        for (site, kind) in &e.seeds {
            assert!(
                sites.contains(&site.as_str()),
                "событие «{}» сеет на несуществующий участок «{site}»",
                e.id,
            );
            assert!(
                kinds.contains(&kind.as_str()),
                "событие «{}» сеет неизвестную породу «{kind}»",
                e.id,
            );
        }
    }
}

/// У каждой породы очага есть, чем её снять, и снятие **ничем не закрыто**.
///
/// Очаг умеет только расти, а известность и репутация — ворота, которые база
/// может ещё не пройти или уже потерять (§12.43). Заказ на зачистку за такими
/// воротами означал бы пожар, который нечем тушить, — то есть необратимую
/// потерю территории, а необратимости в игре нет (§12.5, §12.40).
#[test]
fn the_shipped_ruleset_can_answer_its_own_blight() {
    let rs = shipped();
    for kind in &rs.blights {
        let cure = rs
            .missions
            .iter()
            .find(|m| match &m.target {
                TargetDef::Blight(id) => id.as_ref().is_none_or(|id| *id == kind.id),
                _ => false,
            })
            .unwrap_or_else(|| panic!("породу «{}» нечем зачистить", kind.id));
        assert_eq!(
            cure.requires, 0,
            "зачистка «{}» закрыта известностью",
            kind.id
        );
        assert!(
            cure.needs.is_empty(),
            "зачистка «{}» закрыта репутацией — рассорившаяся база теряла бы \
             территорию навсегда",
            kind.id,
        );
    }
}

/// Расползающемуся очагу есть куда ползти, а участок, где он садится, ведёт к
/// заказам: иначе цены бездействия нет вовсе.
///
/// Обход в ширину, а не «есть ли сосед»: очаг, запертый в тупике из двух пустых
/// участков, растёт три ступени и не отнимает у базы ничего — мёртвый контент,
/// ровно как правило, которое не срабатывает никогда (§12.157).
#[test]
fn the_shipped_ruleset_lets_a_blight_threaten_something() {
    let rs = shipped();
    let index = |id: &str| rs.sites.iter().position(|s| s.id == id);
    let seeds = rs.timeline.iter().flat_map(|e| e.seeds.iter()).chain(
        rs.sites
            .iter()
            .filter_map(|s| (!s.blight.is_empty()).then_some((&s.id, &s.blight))),
    );
    let mut any = false;
    for (site, kind) in seeds {
        any = true;
        let spreads = rs
            .blights
            .iter()
            .find(|b| &b.id == kind)
            .is_some_and(|b| b.spreads);
        assert!(spreads, "посеянная порода «{kind}» никуда не ползёт");
        let from = index(site).expect("участок посева");
        // Область растёт кругом (§12.494), значит дотянется до любого участка;
        // спрашиваем другое — есть ли рядом то, что базе дорого: первый же
        // шаг или два обязаны задеть участок с заказом.
        let near = rs.sites.iter().any(|s| {
            s.id != *site
                && crate::hex::hex_distance(rs.sites[from].at, s.at) <= 2
                && rs.missions.iter().any(|m| m.target.site() == s.id)
        });
        assert!(
            near,
            "очаг на «{site}» в двух шагах не задевает ни одного заказа — \
             отнимать ему нечего",
        );
    }
    assert!(
        any,
        "очаг не сеется вообще ниоткуда: механика выключена молча"
    );
}

// --- прогноз по каждой цели ------------------------------------------------

/// У заказа на зачистку целей несколько, а сложность у них разная — она растёт
/// со ступенью. Один прогноз на карточку обещал бы исход самого запущенного
/// очага и на кнопке свежего: игрок читал бы «провал» там, где отряд справится.
#[test]
fn every_target_gets_its_own_forecast() {
    let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(3, 1, 1);
    let m = sim.set_risky_mission(2, 10, 1, 0, &[(0, 5)]);
    // Ступень стоит по единице: двое безоружных котов (сила 2) свежий очаг
    // снимают, а запущенный им уже не по зубам — ровно та развилка, ради
    // которой прогноз и считается по каждой цели.
    let kind = sim.set_blight_kind(0, 3, false, 1);
    let fresh = sim.set_site("Свалка", (-1, 0));
    let ripe = sim.set_site("Шахты", (1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(fresh, kind);
    sim.seed_blight(ripe, kind);
    sim.set_blight_stage(ripe, 3);
    sim.enlist("a", 3, 1);
    sim.enlist("b", 3, 1);

    let at = (3, 1);
    let (soft, ..) = sim.aim_forecast(at, m, fresh).expect("цель — свежий очаг");
    let (hard, ..) = sim.aim_forecast(at, m, ripe).expect("цель — запущенный");
    assert!(
        soft < hard,
        "свежий очаг легче запущенного: {soft} против {hard}",
    );
    // И это тот же исход, какой посчитается на возвращении (инвариант 14).
    assert!(sim.launch_to(m, squad(&["a", "b"]), fresh));
    sim.tick_n(30);
    assert_eq!(sim.blight_at(fresh), None, "свежий очаг сняли");
    assert_eq!(sim.blight_at(ripe), Some((kind, 3)), "запущенный на месте");
}

/// **Свежий очаг обязан быть по зубам стартовой базе.**
///
/// Сторож про то же, про что `the_shipped_ruleset_has_a_reachable_ladder` у
/// лестницы вылазок, только с другого конца: очаг закрывает заказы, то есть
/// отнимает доход, а сила отряда растёт **от вылазок**. Заказ на зачистку,
/// непосильный с первого дня, превращает первый же разлив в спираль — база
/// теряет заказы, а вернуть их нечем, — и это была бы первая необратимость в
/// игре, которой §12.5 и §12.40 не предусмотрели.
///
/// Мерим **первую ступень**: дальше цена растёт намеренно, и «поздно — дорого»
/// это и есть решение, которое §12.198 просит принять.
#[test]
fn the_shipped_ruleset_lets_the_first_squad_answer_a_fresh_blight() {
    let mut sim =
        opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    sim.add_squad(); // стартовый отряд до §12.349
    // Связь глушим по тому же доводу, что и в лестнице вылазок: дежурный у
    // рации прибавляет силы, а тут меряется сам заказ (§12.60).
    sim.without_comms();
    let rs = shipped();
    let kind = rs
        .blights
        .iter()
        .position(|b| !b.id.is_empty())
        .expect("порода очага");
    let purge = rs
        .missions
        .iter()
        .position(|m| matches!(m.target, TargetDef::Blight(_)))
        .expect("заказ на зачистку");
    let site = rs
        .sites
        .iter()
        .position(|s| rs.missions.iter().any(|m| m.target.site() == s.id))
        .expect("участок с заказом");

    // Стартовый отряд целиком — тот, что у базы есть в первый день.
    let gate = sim
        .node_cells_of()
        .first()
        .copied()
        .expect("рация стартовой застройки");
    let crew: Vec<String> = sim.unit_ids();
    for id in &crew {
        sim.enlist(id, gate.0, gate.1);
    }
    sim.seed_blight(site, kind);

    let (danger, share, failed) = sim
        .aim_forecast(gate, purge, site)
        .expect("прогноз по свежему очагу");
    assert!(
        !failed,
        "стартовый отряд ({} котов) не тушит свежий очаг: сложность {danger}, доля {share} %",
        crew.len(),
    );
}

/// **Боевой рулсет**: с очага уносят по ноше (§12.669) — двое без одежды берут восемь
/// вещей из четырнадцати, и образцы среди них все. Лом вперёд — по слову игрока.
#[test]
fn the_shipped_ruleset_packs_samples_off_a_blight() {
    let mut sim = Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет");
    sim = opened(sim);
    sim.add_squad();
    let purge = sim.mission_index("purge").expect("зачистка");
    let lesson = sim.mission_index("sampling").expect("калибровка");
    let item = |sim: &Sim, id: &str| sim.item_index(id).expect("предмет");
    let (sample, scrap) = (item(&sim, "sample"), item(&sim, "scrap"));
    let analyzer = item(&sim, "analyzer");
    sim.world.resource_mut::<Raids>().0.push(lesson);
    let gate = sim.node_cells_of()[0];
    for cat in ["excellent", "sp2"] {
        sim.put_gear(cat, &[]);
        assert!(sim.enlist(cat, gate.0, gate.1));
    }
    sim.put_gear("sp2", &[analyzer]);
    sim.set_stay_pick(vec!["sp3".into()]);
    // Меряем ношу, а не силу: двое новичков берут свежий очаг не целиком.
    for cat in ["excellent", "sp2"] {
        sim.set_skill_level(cat, "raid", 3);
    }
    sim.seed_blight(0, 0);
    let take = |sim: &mut Sim| {
        let aims = sim.node_aims(gate.0, gate.1);
        let aim = aims.into_iter().find(|a| a.def == purge).expect("очаг");
        assert_eq!(aim.share, 100, "по силам");
        assert_eq!(aim.load, Some(8), "двое с пустыми карманами");
        let count = |i: usize| aim.loot.iter().find(|l| l.0 == i).map_or(0, |l| l.1);
        (count(sample), count(scrap))
    };
    assert_eq!(take(&mut sim), (6, 2));
    sim.set_loot_first(purge, scrap as i32);
    assert_eq!(take(&mut sim), (0, 8));
}

// --- дальность на карте: гексы (§12.292, §12.491) ---------------------------

/// Дорога участка — шаги по гексам (§12.491): прямая от базы до `at` плюс
/// `road`, каждая клетка соседняя с предыдущей, и `travel` туда и домой по
/// `pace` на шаг. Сторож §12.292 держал в согласии число и картинку; теперь
/// число из клеток выводится, и сторожить остаётся сам вывод.
///
/// Заказ на участке своей дороги не пишет: YAML разбирается **сам**, по доводу
/// сторожа дерева (§12.134) — конструктор дорогу с участка на заказ уже
/// перенёс, и продублированная в заказе дорога в нём не видна.
#[test]
fn the_shipped_ruleset_walks_roads_by_hex() {
    let mut rs: crate::ruleset::Ruleset =
        serde_yaml::from_str(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет");
    for m in rs.missions.iter().filter(|m| !m.target.site().is_empty()) {
        assert!(
            rs.sites.iter().any(|s| s.id == m.target.site()),
            "у «{}» участок «{}», которого нет",
            m.label,
            m.target.site()
        );
        assert_eq!(
            m.travel, 0,
            "«{}» пишет свою дорогу, а её считают гексы участка",
            m.label
        );
    }
    let pace = rs.outskirts.pace;
    assert!(pace > 0, "у карты нет масштаба — дороги нулевые");
    rs.lay_roads().expect("дороги прокладываются");
    let home = rs.outskirts.home;
    let ground = rs.ground();
    for s in &rs.sites {
        assert_eq!(
            s.route.first(),
            Some(&home),
            "«{}»: путь не от базы",
            s.label
        );
        assert!(
            s.route
                .windows(2)
                .all(|w| crate::hex::hex_adjacent(w[0], w[1])),
            "«{}»: путь рвётся: {:?}",
            s.label,
            s.route
        );
        assert_eq!(s.route[s.route.len() - 1 - s.road.len()], s.at);
        // Дорога цены гексов (§12.602): с караваном обычным шагом, домой — самым
        // быстрым путём от конца; у точки это та же дорога.
        let end = *s.route.last().expect("путь не пуст");
        let there = ground.dist(home, s.at) + s.road.len() as i32 * PLAIN_STEP;
        let back = ground.dist(end, home);
        assert_eq!(s.legs, (pace * there, pace * back), "«{}»", s.label);
        let ticks = |cost: i32| (pace * cost + PLAIN_STEP - 1) / PLAIN_STEP;
        assert_eq!(s.travel, ticks(there) + ticks(back), "«{}»", s.label);
        assert!(s.travel > 0, "«{}» стоит на гексе базы", s.label);
    }
    // Два участка в одном гексе — один кружок поверх другого.
    for (i, a) in rs.sites.iter().enumerate() {
        for b in &rs.sites[i + 1..] {
            assert_ne!(a.at, b.at, "«{}» и «{}» в одном гексе", a.label, b.label);
        }
    }
}

/// Разрыв в `road` — ошибка контента, а не короткая дорога (§12.491):
/// прокладка отказывает, и рулсет не читается.
#[test]
fn a_broken_hex_road_is_refused() {
    let mut rs: crate::ruleset::Ruleset =
        serde_yaml::from_str(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет");
    let road = rs
        .sites
        .iter_mut()
        .find(|s| !s.road.is_empty())
        .expect("участок-дорога");
    road.road.insert(1, [40, 40]);
    assert!(rs.lay_roads().is_err());
}

/// Прямая по гексам: концы на месте, длина — расстояние плюс один, шаги
/// соседние, и ответ не зависит от вызова (§11).
#[test]
fn a_hex_line_walks_neighbour_to_neighbour() {
    use crate::hex::{HEX_DIRS, hex_adjacent, hex_distance, hex_line};
    for &a in &[[0, 0], [2, -1], [-3, 4]] {
        for &b in &[[0, 0], [1, -1], [5, -2], [-4, 1], [0, 3]] {
            let line = hex_line(a, b);
            assert_eq!(line.len() as i32, hex_distance(a, b) + 1);
            assert_eq!((line[0], *line.last().unwrap()), (a, b));
            assert!(line.windows(2).all(|w| hex_adjacent(w[0], w[1])));
            assert_eq!(line, hex_line(a, b));
        }
    }
    assert!(HEX_DIRS.iter().all(|&d| hex_distance([0, 0], d) == 1));
}

/// Дорога заказа на участке приходит с участка (§12.292) — и в правила, и в
/// палитру `meta`, которую читает вид: разные числа там значили бы срок в
/// штабе, не совпадающий с тем, что отряд проходит.
#[test]
fn the_shipped_ruleset_takes_mission_roads_from_sites() {
    let sim = opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    let rules = sim.world.resource::<MissionRules>();
    for (i, m) in sim.missions.iter().enumerate() {
        if let Some(site) = sim.sites.iter().find(|s| s.id == m.target.site()) {
            assert_eq!(m.travel, site.travel, "палитра: «{}»", m.label);
            assert_eq!(rules.0[i].travel, site.travel, "правила: «{}»", m.label);
            assert_eq!(rules.0[i].legs, Some(site.legs), "половины: «{}»", m.label);
        }
    }
}

// --- два отряда на зачистке (§12.315) -----------------------------------------

/// Мир с двумя слотами и двумя горящими участками одной породы.
fn two_squads_two_blights() -> (Sim, usize, usize, usize) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(1, 2, 1);
    sim.force_tile(2, 2, 1);
    let m = sim.set_mission(1, 30, &[(0, 5)]);
    let kind = sim.set_blight_kind(0, 2, false, 0);
    let a = sim.set_site("Свалка", (-1, 0));
    let b = sim.set_site("Шахты", (1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(a, kind);
    sim.seed_blight(b, kind);
    (sim, m, a, b)
}

/// Зачистка — один заказ с целью на каждый очаг (§12.198), и занимает
/// отряд **очаг**, а не весь заказ: второй отряд уходит в другой очаг.
#[test]
fn two_squads_clean_two_blights_at_once() {
    let (mut sim, m, a, b) = two_squads_two_blights();
    assert!(sim.launch_to(m, squad(&["a"]), a), "первый — в первый очаг");
    assert!(sim.launch_to(m, squad(&["b"]), b), "второй — во второй");
    assert_eq!(sim.raid_count(), 2);
    sim.tick_n(60);
    assert_eq!(sim.blight_at(a), None, "оба очага сняты");
    assert_eq!(sim.blight_at(b), None);
}

/// А в один очаг двоих не шлют: ключ — пара (заказ, очаг).
#[test]
fn two_squads_never_go_to_one_blight() {
    let (mut sim, m, a, _) = two_squads_two_blights();
    assert!(sim.launch_to(m, squad(&["a"]), a));
    assert!(!sim.launch_to(m, squad(&["b"]), a), "этот очаг уже жгут");
    assert_eq!(sim.raid_count(), 1);
}

/// Без названной цели (так ходит правило автовылазки) второй отряд берёт
/// очаг, куда ещё никто не идёт, а не упирается в занятый.
#[test]
fn an_unnamed_cleanup_skips_a_blight_already_taken() {
    let (mut sim, m, a, b) = two_squads_two_blights();
    assert!(sim.launch(m, squad(&["a"])));
    assert!(sim.launch(m, squad(&["b"])), "второй ушёл в свободный очаг");
    sim.tick_n(60);
    assert_eq!(sim.blight_at(a), None);
    assert_eq!(sim.blight_at(b), None);
}

/// На старте боевой партии разведаны только участки с открытыми заказами:
/// шахты и отстойник заказов не имеют вовсе, теплицы ждут технологии (§12.320),
/// а свалка — стола брифинга (§12.349): до него наружу ходят только
/// «Пошарить рядом».
#[test]
fn the_shipped_ruleset_starts_with_unexplored_sites() {
    let rs = shipped();
    let at = |id: &str| rs.sites.iter().position(|s| s.id == id).expect(id);
    let mut sim =
        opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    sim.without_timeline();
    for id in ["junkyard", "mines", "sump", "greenhouse"] {
        assert!(!sim.site_met(at(id)), "«{id}» на старте в тумане");
    }
    sim.add_squad();
    sim.tick_n(1);
    assert!(
        sim.site_met(at("junkyard")),
        "стол брифинга встал — свалка разведана"
    );
}

/// Разведка переживает снимок, а снимок старше неё добирается по миру.
#[test]
fn explored_sites_survive_a_save() {
    let core = include_str!("../../assets/rulesets/core.yaml");
    let rs = shipped();
    let mines = rs.sites.iter().position(|s| s.id == "mines").unwrap();
    let dump = rs.sites.iter().position(|s| s.id == "junkyard").unwrap();
    let mut live = opened(Sim::new(core).expect("рулсет"));
    // Свалку открывает стол брифинга (§12.349).
    live.add_squad();
    live.world.resource_mut::<SitesMet>().mark(mines);

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(core, &json).expect("загрузка");
    assert!(loaded.site_met(mines), "разведанное помнится");

    let mut old: serde_json::Value = serde_json::from_str(&json).unwrap();
    old["state"].as_object_mut().unwrap().remove("sites_met");
    let old = Sim::load_from(core, &old.to_string()).expect("старый снимок грузится");
    assert!(
        old.site_met(dump),
        "участок с открытым заказом добран по миру"
    );
    assert!(!old.site_met(mines), "а историю старый снимок не знает");
}

// --- выжженная земля (§12.323) ----------------------------------------------

/// Отправить зачистку на участок и дождаться конца работы — тика, когда очаг
/// сняли.
fn cleanse_until_back(sim: &mut Sim, m: usize, site: usize) {
    assert!(sim.launch_to(m, squad(&["a", "b"]), site));
    let mut guard = 0;
    while sim.mission_phase() != Some("back") {
        sim.tick_n(1);
        guard += 1;
        assert!(guard < 200, "стадия «домой» так и не настала");
    }
}

/// Корень на пределе ждал на пороге и садился на очищенный гекс тем же
/// тиком — полная зачистка на заражённой карте не значила ничего. Выжженный
/// гекс держится круг роста той породы, что с него сняли (§12.323, §12.495).
#[test]
fn a_scorched_site_keeps_a_ripe_neighbour_out_for_one_growth() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(30, 1, true, 0);
    // Поле радиуса 1 вокруг базы: корень на «Шахтах» занимает кольцо.
    let dump = sim.set_site("Свалка", (1, 0));
    let mines = sim.set_site("Шахты", (1, -1));
    sim.set_mission_cleanses(m, kind);
    // Вход выжжен надолго: заросший, он закрыл бы и саму зачистку (§12.497).
    sim.world.resource_mut::<Blights>().scorch([0, 0], 10_000);
    sim.seed_blight(mines, kind);
    sim.tick_n(200);
    assert_eq!(sim.blight_count(), 6, "кольцо занято целиком");
    assert_eq!(sim.blight_at(dump), Some((kind, 1)), "и «Свалка» — краем");
    assert_eq!(sim.site_step(mines), Some((Step::Held, 0)), "ползти некуда");

    cleanse_until_back(&mut sim, m, dump);
    assert_eq!(sim.blight_at(dump), None, "выжгли край");
    assert_eq!(sim.blight_count(), 5, "только его");
    let ward = sim.site_ward(dump);
    assert!(ward > 0 && ward < 30, "земля выжжена на круг роста: {ward}");
    assert_eq!(
        sim.site_step(mines),
        Some((Step::Held, 0)),
        "на выжженное корень не шагает"
    );

    sim.tick_n(ward as usize - 1);
    assert_eq!(sim.blight_at(dump), None, "пока выжжено — чисто");
    sim.tick_n(1);
    assert_eq!(
        sim.blight_at(dump),
        Some((kind, 1)),
        "остыла — корень, ждавший на пороге, сел тем же тиком"
    );
}

/// На выжженную землю очаг не садится (§12.494): корень шагает дальше, к
/// свободному, и обходит её.
#[test]
fn scorched_ground_is_covered_but_not_taken() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (0, 0));
    let b = sim.set_site("Шахты", (1, 0));
    let c = sim.set_site("Отстойник", (2, 0));
    sim.seed_blight(a, kind);
    let cell = sim.site_hex(b);
    sim.world.resource_mut::<Blights>().scorch(cell, 1000);

    assert!(
        matches!(
            sim.site_step(a),
            Some((Step::Spread { to, hits, .. }, 10)) if to != cell && hits.is_empty()
        ),
        "шаг обходит выжженное и никого не заражает"
    );
    sim.tick_n(20);
    assert_eq!(
        sim.blight_at(c),
        None,
        "за выжженным — тень: прямо за ним очаг ещё не прошёл"
    );
    sim.tick_n(170);
    assert_eq!(
        sim.blight_at(c),
        Some((kind, 1)),
        "а обошёл — и взял (§12.495)"
    );
    assert_eq!(sim.blight_at(b), None, "выжженный не тронут");
}

/// Выжженный гекс в области — дырка (§12.494): земля чиста и защищена, и
/// закрашенная она врала бы, что зачистка не удалась. Остыла — корень берёт
/// её в свой черёд.
#[test]
fn scorched_ground_is_a_hole_in_the_area() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    let b = sim.set_site("Шахты", (3, 0)); // последний по порядку сосед корня
    sim.set_site("Дорога", (6, 0));
    sim.seed_blight(a, kind);
    let cell = sim.site_hex(b);
    sim.world.resource_mut::<Blights>().scorch(cell, 15);
    let area = area_of;

    sim.tick_n(10);
    assert!(area(&sim).contains(&[1, 0]), "первый сосед закрашен");
    assert!(!area(&sim).contains(&[3, 0]), "а выжженный — дырка");
    sim.tick_n(5);
    assert_eq!(sim.blight_at(b), None, "остыл, но до него очередь не дошла");
    sim.tick_n(45);
    assert_eq!(sim.blight_at(b), Some((kind, 1)), "шестой шаг — и заражён");
    assert!(area(&sim).contains(&[3, 0]), "и дырка закрылась");
}

/// Снятый очаг уносит свою область (§12.494): тень без источника не держится.
#[test]
fn a_cleared_blight_takes_its_area_along() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let a = sim.set_site("Свалка", (0, 0));
    sim.set_site("Дорога", (4, 0));
    sim.seed_blight(a, kind);
    sim.tick_n(180);
    let area = area_of;
    assert_eq!(area(&sim).len(), 19, "круг радиуса 2 вместе с гексом базы");
    sim.clear_blight(a);
    assert!(area(&sim).is_empty(), "очага нет — и области нет");
}

/// Неполная зачистка землю не выжигает: очаг там остался, выжигать нечего.
#[test]
fn a_partial_cleanup_scorches_nothing() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    // Ступень тяжелее отряда, но не вдвое — как в `a_partial_cleanup_knocks_one_stage_off`.
    let kind = sim.set_blight_kind(0, 5, false, 1);
    let site = sim.set_site("Свалка", (-1, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(site, kind);
    sim.set_blight_stage(site, 4);
    cleanse_until_back(&mut sim, m, site);
    assert_eq!(sim.blight_at(site), Some((kind, 3)), "ступень сбита");
    assert_eq!(sim.site_ward(site), 0, "и только");
}

/// Выжженная земля переживает снимок, а снимок старше неё грузится без неё.
#[test]
fn scorched_ground_survives_a_save() {
    let core = include_str!("../../assets/rulesets/core.yaml");
    let mut live = opened(Sim::new(core).expect("рулсет"));
    let cell = live.site_hex(2);
    live.world.resource_mut::<Blights>().scorch(cell, 321);

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(core, &json).expect("загрузка");
    assert_eq!(loaded.world.resource::<Blights>().ward_at(cell), 321);

    let mut old: serde_json::Value = serde_json::from_str(&json).unwrap();
    old["state"].as_object_mut().unwrap().remove("wards");
    let old = Sim::load_from(core, &old.to_string()).expect("старый снимок грузится");
    assert_eq!(old.world.resource::<Blights>().ward_at(cell), 0);
}

// --- гексы и корень (§12.495) ----------------------------------------------

/// Очаг с корнем на «Свалке» `(2, 0)`, разросшийся на кольцо вокруг (шесть
/// шагов по гексу, §12.496), и заказ на зачистку. Дальнейший рост отложен
/// надолго, чтобы вылазка встречала ровно эту картину. Поле — до «Дороги»
/// `(5, 0)`.
fn grown_blight() -> (Sim, usize, usize, usize) {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(10, 1, true, 0);
    let root = sim.set_site("Свалка", (2, 0));
    sim.set_site("Дорога", (5, 0));
    sim.set_mission_cleanses(m, kind);
    sim.seed_blight(root, kind);
    sim.tick_n(60);
    let rule = &mut sim.world.resource_mut::<BlightRules>().0[kind];
    (rule.grows, rule.ward) = (100_000, 100_000);
    (sim, m, kind, root)
}

/// Красный гекс без участка — такая же цель, как участок (§12.495): выжженный
/// край уходит один, корень остаётся.
#[test]
fn an_edge_hex_burns_alone() {
    let (mut sim, m, kind, root) = grown_blight();
    assert_eq!(sim.blight_count(), 7, "корень и кольцо");
    assert_eq!(sim.blight_cell([1, 0]), Some((kind, 1, false)), "край");
    assert!(
        sim.raid_gates(m)
            .targets
            .contains(&crate::hex::spot_code([1, 0])),
        "край — в списке целей"
    );

    assert!(sim.launch_spot(m, squad(&["a", "b"]), [1, 0]));
    assert_eq!(sim.mission_spot(), Some([1, 0]), "цель — гекс");
    assert_eq!(sim.mission_site(), None, "участка на нём нет");
    sim.tick_n(30);
    assert_eq!(sim.blight_cell([1, 0]), None, "край выжжен");
    assert!(
        sim.world.resource::<Blights>().ward_at([1, 0]) > 0,
        "и земля под ним выжжена"
    );
    assert_eq!(sim.blight_at(root), Some((kind, 1)), "корень на месте");
    assert_eq!(sim.blight_count(), 6, "остальное горит");
}

/// Выжженный корень оставляет сирот (§12.496): края без корня не растут, а
/// угасают по ступени за круг роста и сходят на нет. Выжжен только корень —
/// угасшую землю никто не жёг.
#[test]
fn a_burnt_root_orphans_its_edges() {
    let (mut sim, m, kind, root) = grown_blight();
    assert!(sim.launch_to(m, squad(&["a", "b"]), root));
    sim.tick_n(30);
    assert_eq!(sim.blight_at(root), None, "корня нет");
    assert_eq!(sim.blight_count(), 6, "а края ещё горят");
    assert!(
        sim.world.resource::<Blights>().ward_at([2, 0]) > 0,
        "корень выжжен"
    );

    sim.world.resource_mut::<BlightRules>().0[kind].grows = 10;
    sim.tick_n(10);
    assert_eq!(sim.blight_count(), 0, "сироты угасли за круг");
    let blights = sim.world.resource::<Blights>();
    assert!(
        [[1, 0], [3, 0], [2, 1]]
            .iter()
            .all(|&c| blights.ward_at(c) == 0),
        "земля под угасшими не выжжена"
    );
}

/// Корень тяжелее края — в этом выбор «сдержать дёшево или убить дорого»
/// (§12.495). Без названной цели зачистка берёт самое тяжёлое — корень.
#[test]
fn a_root_is_harder_than_its_edges_and_goes_first() {
    let (mut sim, m, kind, root) = grown_blight();
    sim.world.resource_mut::<BlightRules>().0[kind].danger = 2;
    sim.world.resource_mut::<BlightRules>().0[kind].stages = 3;
    sim.set_blight_stage(root, 3);
    let danger = |sim: &Sim, cell| {
        crate::sites::spot_danger(
            sim.world.resource::<BlightRules>(),
            sim.world.resource::<SiteRules>(),
            sim.world.resource::<Blights>(),
            Some(cell),
        )
    };
    assert_eq!(danger(&sim, [2, 0]), 6, "корень третьей ступени");
    assert_eq!(danger(&sim, [1, 0]), 2, "край первой");
    assert_eq!(sim.raid_spot(m), Some([2, 0]), "без цели — корень");
    assert_eq!(sim.raid_gates(m).targets[0], sim.site_code(root));
    assert_eq!(sim.raid_gates(m).targets.len(), 7, "и все края следом");
}

/// Неполный успех на краю ничего не сбивает: край и так первой ступени.
#[test]
fn a_partial_cleanup_leaves_an_edge_as_it_was() {
    let (mut sim, m, kind, _) = grown_blight();
    sim.world.resource_mut::<BlightRules>().0[kind].danger = 3;
    assert!(sim.launch_spot(m, squad(&["a", "b"]), [1, 0]));
    sim.tick_n(30);
    assert_eq!(sim.blight_cell([1, 0]), Some((kind, 1, false)), "край цел");
    assert_eq!(sim.world.resource::<Blights>().ward_at([1, 0]), 0);
}

/// Просека (§12.495, §12.496): отрезанная от корня часть очага не растёт, а
/// угасает, как сирота, — растёт только то, что связано с корнем.
#[test]
fn a_firebreak_starves_what_it_cuts_off() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 2, true, 0);
    sim.set_site("Дорога", (6, 0));
    {
        let mut b = sim.world.resource_mut::<Blights>();
        b.seed([2, 0], kind);
        b.spread_to([3, 0], kind, [2, 0]);
        b.spread_to([4, 0], kind, [2, 0]);
        b.scorch([3, 0], 1000);
    }
    assert_eq!(
        crate::sites::rooted(sim.world.resource::<Blights>(), [2, 0]),
        vec![[2, 0]],
        "за просекой — отрезанное"
    );
    sim.tick_n(9);
    assert_eq!(sim.blight_cell([4, 0]), Some((kind, 1, false)), "ещё тлеет");
    sim.tick_n(1);
    assert_eq!(sim.blight_cell([4, 0]), None, "и угасло за круг");
    assert_eq!(sim.blight_cell([5, 0]), None, "дальше не пошло");
}

/// Края растут до ступени на одну ниже корня (§12.496), а корень шагает
/// наружу, только когда дозрели все: дозревший в этот тик край пускает его
/// тем же тиком.
#[test]
fn edges_ripen_one_stage_below_the_root() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 3, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    sim.set_site("Дорога", (6, 0));
    sim.seed_blight(a, kind);

    sim.tick_n(30); // ступени 2, 3 и первый шаг
    assert_eq!(
        sim.blight_cell([1, 0]),
        Some((kind, 1, false)),
        "край первой"
    );
    assert!(
        matches!(sim.site_step(a), Some((Step::Spread { .. }, 10))),
        "следующий шаг — когда дозреет край"
    );
    sim.tick_n(10);
    assert_eq!(
        sim.blight_cell([1, 0]),
        Some((kind, 2, false)),
        "край второй"
    );
    assert_eq!(sim.blight_count(), 3, "и тем же тиком — новый гекс");
    sim.tick_n(100);
    let blights = sim.world.resource::<Blights>();
    assert!(
        blights
            .cells
            .iter()
            .filter(|(at, _)| **at != [2, 0])
            .all(|(_, b)| b.stage <= 2),
        "ни один край не догнал корень"
    );
}

/// Сбитый край держит весь фронт (§12.496): корень ждёт, пока он снова
/// дозреет, и прогноз называет этот срок, а не свой.
#[test]
fn a_knocked_edge_holds_the_front() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let kind = sim.set_blight_kind(10, 3, true, 0);
    let a = sim.set_site("Свалка", (2, 0));
    sim.set_site("Дорога", (6, 0));
    sim.seed_blight(a, kind);
    sim.tick_n(45); // корень 3, края: [1,0] второй, [1,1] первой
    assert_eq!(sim.blight_count(), 3);
    assert!(
        sim.world.resource_mut::<Blights>().knock([1, 0]),
        "край сбит"
    );
    let (step, left) = sim.site_step(a).expect("очаг растёт");
    assert!(matches!(step, Step::Spread { .. }));
    assert_eq!(left, 10, "корень готов через 5, а край — через 10");
    sim.tick_n(9);
    assert_eq!(sim.blight_count(), 3, "ждёт края");
    sim.tick_n(1);
    assert_eq!(sim.blight_count(), 4, "дозрел — и шаг ровно в срок");
}

/// Очаг, гексы и корни, и гекс-цель идущей вылазки переживают снимок.
#[test]
fn blight_cells_and_a_spot_survive_a_save() {
    let core = include_str!("../../assets/rulesets/core.yaml");
    let mut live = opened(Sim::new(core).expect("рулсет"));
    let kind = 0;
    {
        let mut b = live.world.resource_mut::<Blights>();
        b.seed([1, -2], kind);
        b.spread_to([1, -1], kind, [1, -2]);
        b.wards.insert([0, -2], 77);
    }
    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(core, &json).expect("загрузка");
    let (a, b) = (
        live.world.resource::<Blights>(),
        loaded.world.resource::<Blights>(),
    );
    assert_eq!(a.cells, b.cells, "гексы и корни те же");
    assert_eq!(b.ward_at([0, -2]), 77, "и выжженная земля");
}

/// Ключ гекса-цели обратим (§12.495): его вид шлёт, его фасад читает.
#[test]
fn a_spot_code_round_trips() {
    for h in [[0, 0], [-3, 2], [5, -7], [-40, -40]] {
        assert_eq!(crate::hex::spot_of(crate::hex::spot_code(h)), Some(h));
    }
    assert_eq!(crate::hex::spot_of(-1), None, "-1 — цель не названа");
}

/// Протокол несёт цель ключом (§12.495): кнопка в штабе шлёт `site` — ключ
/// гекса, и фасад отправляет отряд ровно туда; гекс, который не горит, — отказ.
#[test]
fn the_facade_reads_a_spot_from_its_code() {
    let (mut sim, m, _, _) = grown_blight();
    assert!(sim.enlist("a", 3, 1));
    assert!(sim.enlist("b", 3, 1));
    let cold = crate::hex::spot_code([9, 9]);
    assert!(!sim.launch_node(m, 3, 1, cold), "на чистый гекс не идут");
    let edge = crate::hex::spot_code([2, 1]);
    assert!(sim.launch_node(m, 3, 1, edge), "на красный — идут");
    assert_eq!(sim.mission_spot(), Some([2, 1]));
}

// --- заросший вход (§12.497) -------------------------------------------------

const EXIT: i16 = 3;

/// Двор со шлюзом и одним котом: «Пошарить рядом» и «Расчистить вход»,
/// порода с тяжёлой ступенью — чтобы надбавка за неё была видна, будь она в
/// счёте.
fn overgrown_yard() -> (Sim, usize, usize, usize) {
    let mut sim = sim_from(&["#######", "#.....#", "#..a..#", "#.....#", "#######"]);
    sim.set_exit(EXIT, true);
    sim.force_tile(1, 3, EXIT);
    let kind = sim.set_blight_kind(500, 3, false, 10);
    sim.set_site("Свалка", (2, 0));
    let scavenge = sim.set_mission(1, 20, &[]);
    sim.set_nearby(scavenge);
    let clear = sim.set_mission(1, 20, &[]);
    sim.set_nearby(clear);
    sim.set_mission_cleanses(clear, kind);
    sim.set_mission_home(clear);
    (sim, scavenge, clear, kind)
}

/// Чистый вход — заказа нет; зарос — он появляется, а заказы у базы
/// закрываются. Дальние заказы и вылазка за своим тут ни при чём.
#[test]
fn an_overgrown_entrance_closes_the_outskirts_and_opens_its_clearing() {
    let (mut sim, scavenge, clear, kind) = overgrown_yard();
    assert!(
        !sim.raid_gates(clear).possible,
        "вход чист — расчищать нечего"
    );
    assert!(sim.raid_gates(scavenge).reachable, "рядом пошарить можно");

    sim.seed_home(kind);
    let gates = sim.raid_gates(clear);
    assert!(gates.possible, "вход зарос — заказ появился");
    assert_eq!(
        gates.targets,
        vec![crate::hex::spot_code([0, 0])],
        "цель — гекс базы"
    );
    assert!(!sim.raid_gates(scavenge).reachable, "а у базы не пошарить");
    assert!(
        !sim.scavenge(scavenge, squad(&["a"]), -1),
        "и заявку фасад не примет"
    );
}

/// Один кот расчищает вход любой ступени (§12.497): разгребают, а не воюют, —
/// база, где кот всё проспал, обязана выбраться сама. Вход выжжен на круг, и
/// у базы снова можно пошарить.
#[test]
fn one_cat_clears_the_entrance_at_any_stage() {
    let (mut sim, scavenge, clear, kind) = overgrown_yard();
    sim.seed_home(kind);
    let home = sim.world.resource::<SiteRules>().1;
    sim.world
        .resource_mut::<Blights>()
        .cells
        .get_mut(&home)
        .unwrap()
        .stage = 3;

    assert!(sim.scavenge(clear, squad(&["a"]), -1), "одиночку пустили");
    let cleared = (0..300).any(|_| {
        sim.tick_n(1);
        sim.home_blight().is_none()
    });
    assert!(cleared, "вход расчищен");
    assert!(
        sim.world.resource::<Blights>().ward_at(home) > 0,
        "и земля выжжена"
    );
    assert!(
        sim.raid_gates(scavenge).reachable,
        "у базы снова можно пошарить"
    );
    assert!(!sim.is_captive("a"), "и кот дома, а не в плену");
}

/// Обычная зачистка вход не берёт, а зачистка входа — ничего, кроме него.
#[test]
fn only_the_entrance_order_aims_at_the_base() {
    let (mut sim, _, clear, kind) = overgrown_yard();
    let purge = sim.set_mission(2, 20, &[]);
    sim.set_mission_cleanses(purge, kind);
    let dump = sim.set_site("Шахты", (1, 0));
    sim.seed_home(kind);
    sim.seed_blight(dump, kind);

    assert_eq!(sim.raid_gates(purge).targets, vec![sim.site_code(dump)]);
    assert_eq!(
        sim.raid_gates(clear).targets,
        vec![crate::hex::spot_code([0, 0])]
    );
}

/// В боевом рулсете вход расчищает один свободный кот без риска (§12.497):
/// иначе база-одиночка, проспавшая очаг, теряла бы «Пошарить рядом» навсегда.
#[test]
fn the_shipped_ruleset_lets_one_cat_clear_the_entrance() {
    let rs = shipped();
    let m = rs
        .missions
        .iter()
        .find(|m| matches!(m.target, TargetDef::Entrance))
        .expect("заказ на заросший вход есть");
    assert_eq!(m.effects, [Effect::Clear], "это зачистка");
    assert_eq!(m.danger, 0, "сложности нет");
    assert_eq!(m.harm, 0, "ран нет");
    assert!(
        m.requires == 0 && m.tech.is_empty() && m.raided.is_empty() && m.after.is_empty(),
        "ворот нет"
    );
}

/// Заросший вход закрывает **всё** (§12.497): и дальний заказ, и зачистку, и
/// вылазку за своим, — наружу не выйти. Открыта только расчистка.
#[test]
fn an_overgrown_entrance_closes_every_way_out() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
    let kind = sim.set_blight_kind(500, 1, false, 0);
    let purge = sim.set_mission(2, 10, &[]);
    sim.set_mission_cleanses(purge, kind);
    let dump = sim.set_site("Свалка", (2, 0));
    sim.seed_blight(dump, kind);
    let rescue = sim.set_rescue_mission(1, 10, 0);
    sim.seed_home(kind);

    for def in [m, purge, rescue] {
        assert!(!sim.raid_gates(def).reachable, "заказ {def} закрыт");
    }
    assert!(!sim.launch(m, squad(&["a", "b"])), "и заявка отклонена");
}

/// Вход зарос, пока отряд собирался (§12.497): отряд ждёт у шлюза и уходит,
/// когда вход расчищен.
#[test]
fn a_gathering_squad_waits_for_the_entrance() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 50);
    let kind = sim.set_blight_kind(500, 1, false, 0);
    assert!(
        sim.launch(m, squad(&["a", "b"])),
        "заявка принята до заражения"
    );
    sim.seed_home(kind);
    sim.tick_n(30);
    assert!(!sim.is_away("a"), "наружу не выйти — ждут");

    let home = sim.world.resource::<SiteRules>().1;
    sim.world.resource_mut::<Blights>().cells.remove(&home);
    sim.tick_n(5);
    assert!(sim.is_away("a"), "расчистили — ушли");
}

/// Вход зарос, пока отряд был в поле (§12.497): домой отряд пробивается и
/// выжигает вход на круг роста, как после «Расчистить вход».
#[test]
fn a_squad_coming_home_cuts_through_the_entrance() {
    let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 50);
    let kind = sim.set_blight_kind(500, 1, false, 0);
    assert!(sim.launch(m, squad(&["a", "b"])));
    let left = (0..50).any(|_| {
        sim.tick_n(1);
        sim.is_away("a")
    });
    assert!(left, "ушли");
    sim.seed_home(kind);
    let back = (0..200).any(|_| {
        sim.tick_n(1);
        !sim.is_away("a")
    });
    assert!(back, "вернулись, хоть вход и зарос");
    assert_eq!(sim.home_blight(), None, "и вход расчистили");
    let home = sim.world.resource::<SiteRules>().1;
    assert!(sim.world.resource::<Blights>().ward_at(home) > 0, "на круг");
}

/// Дорога зачистки — до выбранного гекса и обратно (§12.508), той же мерой,
/// что у участка: шаг × `pace` × 2. Одно число на заказ делало край у базы
/// таким же далёким, как корень на краю карты.
#[test]
fn a_cleanup_road_runs_to_the_chosen_hex() {
    let span_to = |at: (i32, i32)| {
        let (mut sim, m) = sim_with_gate(&["#######", "#a...b#", "#######"], (3, 1), 2, 10);
        sim.world.resource_mut::<FieldRules>().pace = 5;
        let kind = sim.set_blight_kind(0, 1, false, 0);
        let site = sim.set_site("Свалка", at);
        sim.set_mission_cleanses(m, kind);
        sim.seed_blight(site, kind);
        assert!(sim.launch_to(m, squad(&["a", "b"]), site));
        for _ in 0..100 {
            if sim.is_away("a") {
                break;
            }
            sim.tick();
        }
        sim.mission_span().expect("ушли")
    };
    assert_eq!(span_to((1, 0)), 2 * 5, "шаг туда, шаг обратно");
    assert_eq!(span_to((3, 0)), 2 * 3 * 5, "три шага — втрое дольше");
}
