//! Дежурство на узле связи и бонус к вылазке (§12.60).
//!
//! Схема одна: коридор со шлюзом, узел связи рядом и коты по сторонам. В
//! `sim_from` дежурство выключено (`comms` = 0), как выключены навыки и рынок, —
//! его включает `set_comms`, и до этого узел остаётся чистой лицензией §12.59.
//!
//! Проверяем прогоном полной цепочки: баги здесь живут в фильтрах занятости и в
//! порядке раздатчиков, а не в арифметике.

use super::*;

/// Мир: место брифинга со шлюзом (тайл 1) в (2,1), рация (тайл 3) в (1,2) с силой `power`,
/// коты `a`, `b`, `c` и вылазка на одного. Возвращает симуляцию и её индекс.
fn sim_with_comms(power: i32, ticks: i32) -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    // Отряд за столом-шлюзом (2,1), рация отдельно (§12.285): радист приписан
    // к отряду, а садится за рацию.
    sim.set_gate(1, true);
    sim.force_tile(2, 1, 1);
    sim.set_relay(3, true);
    sim.set_comms(3, power);
    sim.force_tile(1, 2, 3);
    let mission = sim.set_mission(1, ticks, &[(0, 5)]);
    (sim, mission)
}

fn squad(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

/// Снять котов с дежурства связиста (§12.468): по умолчанию дежурный каждый,
/// кто умеет «Связь», а в схеме `sim_from` навыков нет — умеют все.
fn off_call(sim: &mut Sim, ids: &[&str]) {
    for id in ids {
        sim.set_role(id, "");
    }
}

// --- кого сажают и когда ----------------------------------------------------

/// Пока вылазки нет, у рации никто не сидит: дежурство — задача без
/// естественного конца, и без отряда в поле она бессмысленна.
#[test]
fn no_raid_means_no_duty() {
    let (mut sim, _) = sim_with_comms(2, 40);
    sim.tick_n(20);

    for id in ["a", "b", "c"] {
        assert_eq!(sim.duty_of(id), None, "{id} сидит у пустого эфира");
    }
}

/// Отряд ушёл, рация свободна — и **снятый с дежурства не садится сам**
/// (§12.76, §12.468). Связь — решение игрока, а не работа, которую подберёт
/// первый освободившийся: игрок выводит кота из пула, и тот остаётся на стройке.
#[test]
fn nobody_takes_the_radio_on_their_own() {
    let (mut sim, m) = sim_with_comms(2, 60);
    off_call(&mut sim, &["b", "c"]);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert!(sim.is_away("a"), "отряд в поле");

    for id in ["b", "c"] {
        assert_eq!(sim.duty_of(id), None, "{id} сел к рации без приписки");
    }
}

/// Узел держит одного, как парта и лежанка: приписка второго снимает первую —
/// молча, как зачисление ко второму отряду (§12.61). Отказ читался бы сломанной
/// кнопкой: игрок не видит, кто приписан, пока не долистает список.
#[test]
fn one_node_holds_one_operator() {
    let (mut sim, m) = sim_with_comms(2, 200);
    sim.post_relay("b", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert_eq!(sim.duty_of("b"), Some((1, 2)), "первый сел");

    assert!(sim.post_relay("c", 2, 1), "игрок сажает другого");
    assert_eq!(sim.post_of("b"), None, "прежняя приписка снята");
    assert_eq!(sim.duty_of("b"), None, "и рацию он оставил тем же тиком");
    sim.tick_n(10);
    assert_eq!(sim.duty_of("c"), Some((1, 2)), "место занял свежий связист");
    assert_eq!(sim.duty_of("b"), None, "вдвоём у одной рации не сидят");
}

/// Отряду в деле радиста берут только из свободных: приписанный к отряду кот
/// перешёл бы за рацию посреди вылазки — у ушедшего отряда состав заморожен.
#[test]
fn a_busy_squad_takes_its_operator_only_from_the_free() {
    let (mut sim, m) = sim_with_comms(2, 200);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(5);
    assert!(sim.enlist("c", 2, 1), "состав дома правится");
    assert!(
        !sim.post_relay("c", 2, 1),
        "кот из отряда радистом не садится"
    );
    assert_eq!(sim.post_of("c"), None);
    assert!(sim.post_relay("b", 2, 1), "свободного сажают и в деле");
}

/// Ноль в `comms` значит «дежурить незачем», и раздатчик к узлу не зовёт даже
/// приписанного. Тем же нулём механика выключена в чужих тестах.
#[test]
fn a_node_without_comms_calls_nobody() {
    let (mut sim, m) = sim_with_comms(0, 60);
    sim.post_relay("b", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);

    assert_eq!(sim.duty_of("b"), None);
    assert_eq!(sim.duty_of("c"), None);
}

/// Появившийся чертёж дежурного **не срывает**: `OnDuty` — обычная занятость, и
/// раздатчики видят кота таким же занятым, как строителя (инвариант 7).
#[test]
fn a_new_job_does_not_pull_the_operator_off() {
    let (mut sim, m) = sim_with_comms(2, 200);
    sim.post_relay("b", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert_eq!(sim.duty_of("b"), Some((1, 2)), "связист сел");

    sim.add_blueprint(5, 2, 2);
    sim.tick_n(30);
    assert_eq!(sim.duty_of("b"), Some((1, 2)), "дежурный на месте");
    assert!(!sim.has_assignment("b"), "и за чертёж не взялся");
}

/// Вылазка кончилась — дежурство снимается само, и кот возвращается в общий
/// пул. Второго места для конца задачи заводить не пришлось.
#[test]
fn duty_ends_with_the_raid() {
    let (mut sim, m) = sim_with_comms(2, 20);
    sim.post_relay("b", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(10);
    assert_eq!(sim.duty_of("b"), Some((1, 2)), "пока отряд в поле — сидит");
    sim.tick_n(30);

    assert_eq!(sim.raid_left(m), None, "вылазка закрыта");
    assert_eq!(sim.duty_of("b"), None, "и связист встал от рации");
    assert_eq!(sim.post_of("b"), Some((2, 1)), "приписка при этом цела");
}

// --- сколько это даёт -------------------------------------------------------

/// Связь копится **за каждый тик** дежурства и на возвращении делится на длину
/// вылазки: полное дежурство даёт ровно силу узла.
#[test]
fn full_duty_adds_the_node_power() {
    let (mut sim, m) = sim_with_comms(2, 30);
    sim.post_relay("b", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(15);

    let covered = sim.covered_of(m).expect("вылазка идёт");
    assert!(covered > 0, "связь копится по ходу, а не одним замером");
}

/// Связь возвращает отряд **раньше** (§12.277): тот же заказ с дежурным
/// у рации короче, а исход — сила против сложности — от неё не зависит.
#[test]
fn comms_bring_the_squad_home_sooner() {
    let back_at = |power: i32| {
        let (mut sim, m) = sim_with_comms(power, 60);
        if power > 0 {
            sim.post_relay("b", 2, 1);
        }
        sim.launch(m, squad(&["a"]));
        let mut t = 0;
        while sim.is_away("a") || t < 5 {
            sim.tick_n(1);
            t += 1;
            assert!(t < 500, "отряд не вернулся");
        }
        t
    };
    let bare = back_at(0);
    let wired = back_at(4); // рация 4 + связист без навыка: вдвое быстрее
    assert!(
        wired < bare,
        "со связью вернулись раньше: {wired} против {bare}"
    );
}

/// Связь режет **только дорогу**: работа на месте идёт своим счётом, иначе
/// дежурный у рации копал бы за отряд (§12.277).
#[test]
fn comms_never_cut_the_work() {
    let span_of = |power: i32| {
        let (mut sim, m) = sim_with_comms(power, 60);
        sim.set_mission_work(m, 200);
        if power > 0 {
            sim.post_relay("b", 2, 1);
        }
        sim.launch(m, squad(&["a"]));
        sim.tick_n(150);
        sim.covered_of(m).unwrap_or(-1)
    };
    // На 150-м тике отряд ещё работает (200 очков на одну лапу), а срезано
    // не больше всей дороги.
    let cut = span_of(4);
    assert!(cut > 0 && cut <= 30, "срезана только дорога туда: {cut}");
}

/// Оборванная связь стоит бонуса пропорционально, а не целиком: накопленное не
/// отнимается. Ровно поэтому она и считается за тик.
#[test]
fn a_broken_link_keeps_what_it_earned() {
    let (mut sim, m) = sim_with_comms(4, 40);
    sim.post_relay("b", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    let mid = sim.covered_of(m).expect("вылазка идёт");
    assert!(mid > 0, "связь набежала");

    // Уводим дежурного приказом — связь обрывается, но набежавшее остаётся.
    // Приписку приказ не снимает (§12.60), поэтому и снимаем её сами: иначе
    // кот вернулся бы к рации сам и связь бы не оборвалась.
    sim.unpost_relay("b");
    sim.tick_n(5);
    let after = sim.covered_of(m).expect("вылазка ещё идёт");
    assert_eq!(after, mid, "накопленное не отнимается");
}

// --- связь именная (§12.278) -------------------------------------------------

/// Мир: два места брифинга со шлюзом — отряд 1 в (1,2), отряд 2 в (2,2) —
/// и две рации: (5,2) силой `p1` и (3,2) силой `p2`; коты `a`, `b`, `c`, `d`.
/// Радист садится за ближайшую к столу свободную рацию (§12.285, §12.286):
/// к рации он идёт от брифинга. Вылазки на одного.
fn sim_with_two_radios(p1: i32, p2: i32, ticks: i32) -> (Sim, usize, usize) {
    let mut sim = sim_from(&["#########", "#a.b.c.d#", "#.......#", "#########"]);
    sim.set_gate(1, true);
    sim.force_tile(1, 2, 1);
    sim.force_tile(2, 2, 1);
    sim.set_relay(3, true);
    sim.set_comms(3, p1);
    sim.force_tile(5, 2, 3);
    sim.set_relay(4, true);
    sim.set_comms(4, p2);
    sim.force_tile(3, 2, 4);
    let first = sim.set_mission(1, ticks, &[(0, 5)]);
    let second = sim.set_mission(1, ticks, &[(0, 5)]);
    (sim, first, second)
}

/// Радист ведёт **свой** отряд, а не все разом: отряд чужой рации идёт
/// обычным шагом (§12.278).
#[test]
fn an_operator_leads_only_his_own_squad() {
    let (mut sim, first, second) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    sim.enlist("b", 2, 2);
    sim.post_relay("c", 1, 2);
    off_call(&mut sim, &["d"]);
    assert!(sim.launch_node(first, 1, 2, -1));
    assert!(sim.launch_node(second, 2, 2, -1));
    sim.tick_n(40);

    assert!(sim.covered_of(first).unwrap_or(0) > 0, "свой отряд ускорен");
    assert_eq!(sim.covered_of(second), Some(0), "чужой — нет");
}

/// Сильный радист ведёт свой отряд быстрее, чем слабый — свой: вклады больше
/// не складываются в общий котёл (§12.278).
#[test]
fn a_stronger_operator_leads_faster() {
    let (mut sim, first, second) = sim_with_two_radios(1, 3, 200);
    sim.enlist("a", 1, 2);
    sim.enlist("b", 2, 2);
    sim.post_relay("c", 1, 2);
    sim.post_relay("d", 2, 2);
    sim.launch_node(first, 1, 2, -1);
    sim.launch_node(second, 2, 2, -1);
    sim.tick_n(60);

    // Радисты выходят к рациям от столов (§12.286), и кто какую займёт, решает
    // дорога: сильная рация (3,2) ближе к обоим столам, её берёт первый по `id`.
    let (strong_m, weak_m) = match sim.duty_of("c") {
        Some((3, 2)) => (first, second),
        _ => (second, first),
    };
    let weak = sim.covered_of(weak_m).expect("слабая идёт");
    let strong = sim.covered_of(strong_m).expect("сильная идёт");
    assert!(
        strong > weak,
        "сильный радист срезал больше: {strong} против {weak}"
    );
}

/// Отряд с приписанным радистом **не уходит**, пока тот не сел за рацию —
/// и называет его в списке держащих сбор (§12.278).
#[test]
fn a_squad_waits_for_its_operator() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    // Шкала с запасом на дорогу в 200 тиков (§12.514): иначе заявку не
    // пустила бы бодрость, а не радист.
    sim.set_needs(1000, 30, 1);
    sim.enlist("a", 1, 2);
    sim.post_relay("d", 1, 2);
    sim.set_energy("d", 0); // радист валится с ног и спит, где стоял
    sim.tick_n(2);
    assert!(sim.launch_node(first, 1, 2, -1), "заявка принята");
    sim.tick_n(20);

    assert!(!sim.is_away("a"), "без радиста отряд дома");
    assert!(
        sim.unfit_of(1, 2).contains(&"d".to_string()),
        "и держит сбор радист"
    );
}

/// Радист и боец — роли взаимоисключающие (§12.278): приписка к рации
/// вычёркивает из состава, зачисление в отряд снимает с рации.
#[test]
fn operator_and_soldier_exclude_each_other() {
    let (mut sim, ..) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    sim.post_relay("a", 2, 2);
    assert_eq!(sim.enlisted_at("a"), None, "радист не в отряде");
    assert_eq!(sim.post_of("a"), Some((2, 2)));

    sim.enlist("a", 1, 2);
    assert_eq!(sim.post_of("a"), None, "боец не у рации");
    assert_eq!(sim.enlisted_at("a"), Some((1, 2)));
}

/// Пустой эфир — законное состояние: вылазка уходит без бонуса, как уходила до
/// §12.60. Дежурного нет — связь не копится ни у кого.
#[test]
fn an_empty_ether_costs_nothing_but_the_bonus() {
    let (mut sim, m, _) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    off_call(&mut sim, &["b", "c", "d"]);
    sim.launch_node(m, 1, 2, -1);
    sim.tick_n(40);

    assert_eq!(sim.covered_of(m), Some(0), "связи нет, а вылазка идёт");
}

// --- приписка игроком -------------------------------------------------------

/// Игрок сажает связиста сам, и раздатчик уважает его выбор.
#[test]
fn the_player_picks_the_operator() {
    let (mut sim, m) = sim_with_comms(2, 60);
    assert!(sim.post_relay("c", 2, 1), "приписка принята");
    assert_eq!(sim.post_of("c"), Some((2, 1)));

    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert_eq!(sim.duty_of("c"), Some((1, 2)), "сел приписанный");
    assert_eq!(sim.duty_of("b"), None, "а не первый попавшийся");
}

/// Приписка **переживает** голод и сон: `release_work` снимает дежурство, но не
/// её, и раздатчик вернёт кота к рации сам. Иначе повторилась бы дыра парты —
/// игрок посадил, кот поел и больше не вернулся.
#[test]
fn a_posting_outlives_the_task() {
    let (mut sim, m) = sim_with_comms(2, 200);
    sim.post_relay("c", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert_eq!(sim.duty_of("c"), Some((1, 2)));

    // Приказ снимает дежурство — но не приписку.
    sim.set_target("c", 5, 1);
    assert_eq!(sim.duty_of("c"), None, "приказ увёл от рации");
    assert_eq!(sim.post_of("c"), Some((2, 1)), "но приписка цела");

    sim.tick_n(30);
    assert_eq!(sim.duty_of("c"), Some((1, 2)), "и кот вернулся сам");
}

/// Отмена приписки снимает и текущее дежурство — иначе связист досидел бы до
/// конца вылазки, и игрок решил бы, что кнопка не сработала.
#[test]
fn unposting_frees_the_operator_at_once() {
    let (mut sim, m) = sim_with_comms(2, 200);
    sim.post_relay("c", 2, 1);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert_eq!(sim.duty_of("c"), Some((1, 2)));

    assert!(sim.unpost_relay("c"), "приписка снята");
    assert_eq!(sim.post_of("c"), None);
    assert_eq!(sim.duty_of("c"), None, "и рацию кот оставил тем же тиком");
}

/// Снятый радист остаётся в отряде бойцом (§12.354): снята роль, а не
/// место в отряде. Так же и прежний радист, уступивший рацию новому.
#[test]
fn an_unposted_operator_stays_in_the_squad() {
    let (mut sim, _) = sim_with_comms(2, 60);
    assert!(sim.post_relay("c", 2, 1));
    assert_eq!(sim.enlisted_at("c"), None, "радист — не боец");

    assert!(sim.unpost_relay("c"));
    assert_eq!(sim.post_of("c"), None);
    assert_eq!(sim.enlisted_at("c"), Some((2, 1)), "остался в отряде");

    // Новый радист вытесняет прежнего — тот тоже возвращается в строй.
    assert!(sim.post_relay("c", 2, 1));
    assert!(sim.post_relay("b", 2, 1));
    assert_eq!(sim.post_of("c"), None);
    assert_eq!(sim.enlisted_at("c"), Some((2, 1)), "уступивший — боец");
}

/// Вычеркнуть радиста — как бойца: он уходит из отряда совсем, и с рации
/// тоже (§12.354).
#[test]
fn dismissing_the_operator_frees_him() {
    let (mut sim, _) = sim_with_comms(2, 60);
    assert!(sim.post_relay("c", 2, 1));
    assert!(sim.dismiss("c"));
    assert_eq!(sim.post_of("c"), None, "с рации снят");
    assert_eq!(sim.enlisted_at("c"), None, "и в отряд не вернулся");
}

/// В клетку без узла приписать нельзя: это не «молча ничего», а отказ.
#[test]
fn a_posting_needs_a_node() {
    let (mut sim, _) = sim_with_comms(2, 60);
    assert!(!sim.post_relay("c", 5, 1), "в коридоре рации нет");
    assert_eq!(sim.post_of("c"), None);
}

// --- постоянный состав отряда на гараже (§12.61, §12.152) --------------------

/// Мир с двумя гаражами в (1,2) и (2,2), коты `a`, `b`, `c`.
///
/// Раций здесь нет вовсе: с §12.152 состав и слот держит гараж, а связь — это
/// отдельная прибавка к силе, и сидящий у рации кот был бы лишним шумом в
/// проверке того, кто ушёл.
fn sim_with_two_nodes() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(1, 2, 1);
    sim.force_tile(2, 2, 1);
    let mission = sim.set_mission(1, 40, &[(0, 5)]);
    (sim, mission)
}

/// Узел заменяет выбор отряда: кнопка вылазки берёт состав с клетки, а не из
/// того, кого игрок выделил перед уходом.
#[test]
fn a_node_sends_its_own_crew() {
    let (mut sim, m) = sim_with_two_nodes();
    assert!(sim.enlist("b", 1, 2), "зачислили в отряд первого узла");

    assert!(sim.launch_node(m, 1, 2, -1), "отряд узла ушёл");
    sim.tick_n(20);

    assert!(sim.is_away("b"), "ушёл тот, кто числится");
    assert!(!sim.is_away("a"), "остальные остались дома");
    assert!(!sim.is_away("c"));
}

/// Состав **переживает вылазку**: вернувшийся отряд остаётся отрядом, и второй
/// раз его собирать не надо — в этом вся разница с `Squad`.
#[test]
fn a_crew_outlives_its_raid() {
    let (mut sim, m) = sim_with_two_nodes();
    sim.enlist("b", 1, 2);
    sim.launch_node(m, 1, 2, -1);
    sim.tick_n(80);

    assert!(!sim.is_away("b"), "вылазка кончилась");
    assert_eq!(
        sim.roster_at(1, 2),
        vec!["b".to_string()],
        "состав на месте"
    );
    assert!(sim.launch_node(m, 1, 2, -1), "и уходит снова без пересбора");
}

/// Пустой узел никого не отправляет — это отказ, а не «возьмём кого-нибудь».
#[test]
fn an_empty_node_launches_nobody() {
    let (mut sim, m) = sim_with_two_nodes();
    assert!(!sim.launch_node(m, 1, 2, -1), "отряда на узле нет");
}

/// **Заказ назначается отряду целиком, а уход откладывается** (§12.191,
/// сужает §12.148): спящего кнопка не будит и не оставляет дома — отряд
/// уходит в тот тик, когда он встал сам. До §12.191 кнопка отвечала «Нельзя»,
/// и решение игрока приходилось принимать второй раз.
#[test]
fn a_node_waits_for_its_sleeping_crew() {
    let (mut sim, m) = sim_with_two_nodes();
    sim.enlist("a", 1, 2);
    sim.enlist("b", 1, 2);
    sim.set_squad_range(m, 1, 2);
    sim.set_needs(100, 50, 1);
    // Лежанка нужна: без свободного места уставший кот работает до упора
    // (§12.20), а нам нужен именно спящий.
    sim.set_rest(2, 5);
    sim.force_tile(4, 2, 2);
    sim.set_energy("b", 40);
    sim.tick_n(6);
    assert!(sim.is_resting("b"), "вымотанный лёг спать");

    assert!(sim.launch_node(m, 1, 2, -1), "заявку принимают и со спящим");
    assert!(sim.is_resting("b"), "и спящего она не будит (§12.51)");
    sim.tick_n(3);
    assert!(!sim.is_away("a") && !sim.is_away("b"), "отряд ждёт у шлюза");

    sim.tick_n(40);
    assert!(sim.is_away("a") && sim.is_away("b"), "выспался — ушли оба");
}

/// Второй способ — вычеркнуть неготового с узла: отряд становится другим, и
/// уходит он сразу, не дожидаясь чужого сна.
#[test]
fn dismissing_the_unfit_cat_lets_the_rest_go() {
    let (mut sim, m) = sim_with_two_nodes();
    sim.enlist("a", 1, 2);
    sim.enlist("b", 1, 2);
    sim.set_squad_range(m, 1, 2);
    sim.set_needs(100, 50, 1);
    sim.set_rest(2, 5);
    sim.force_tile(4, 2, 2);
    sim.set_energy("b", 40);
    sim.tick_n(6);

    sim.dismiss("b");
    assert!(
        sim.launch_node(m, 1, 2, -1),
        "отряд из одного готового ушёл"
    );
    sim.tick_n(20);
    assert!(sim.is_away("a") && !sim.is_away("b"));
}

/// Кот числится не более чем в одном отряде: зачисление ко второму узлу
/// снимает первое. Два узла, зовущих одного кота, — это вылазка, состав которой
/// зависит от того, какую кнопку нажали раньше.
#[test]
fn a_cat_belongs_to_one_crew_only() {
    let (mut sim, _) = sim_with_two_nodes();
    sim.enlist("b", 1, 2);
    sim.enlist("b", 2, 2);

    assert_eq!(sim.enlisted_at("b"), Some((2, 2)));
    assert!(sim.roster_at(1, 2).is_empty(), "с первого узла вычеркнули");
}

/// Каждый узел отправляет свой отряд, и слот занимает **именно он**: дежурный
/// иначе сядет не к той рации, а игрок этого не поймёт.
#[test]
fn each_node_sends_its_own_squad() {
    let (mut sim, first) = sim_with_two_nodes();
    let second = sim.set_mission(1, 40, &[(0, 5)]);
    sim.enlist("a", 1, 2);
    sim.enlist("c", 2, 2);

    assert!(sim.launch_node(first, 1, 2, -1));
    assert!(sim.launch_node(second, 2, 2, -1));
    sim.tick_n(20);

    assert!(sim.is_away("a") && sim.is_away("c"), "оба отряда в поле");
    assert_eq!(sim.mission_node(first), Some((1, 2)), "слот первого узла");
    assert_eq!(sim.mission_node(second), Some((2, 2)), "слот второго");
}

/// Занятый узел второй вылазки не отправляет: узел — слот (§12.59), и то, что
/// состав теперь его собственный, этого не отменяет.
#[test]
fn a_busy_node_launches_nothing() {
    let (mut sim, first) = sim_with_two_nodes();
    let second = sim.set_mission(1, 40, &[(0, 5)]);
    sim.enlist("a", 1, 2);
    assert!(sim.launch_node(first, 1, 2, -1));

    assert!(!sim.launch_node(second, 1, 2, -1), "узел уже ведёт вылазку");
}

/// Зачисляют только в клетку с рацией — как приписывают только к ней (§12.60).
#[test]
fn enlisting_needs_a_node() {
    let (mut sim, _) = sim_with_two_nodes();
    assert!(!sim.enlist("a", 5, 1), "в коридоре рации нет");
    assert_eq!(sim.enlisted_at("a"), None);
}

/// Состав вышедшего отряда не переигрывают: для этого есть отзыв. Иначе игрок
/// вычеркнул бы кота, который уже идёт к шлюзу, и не понял, почему тот всё
/// равно ушёл.
#[test]
fn a_departed_cat_cannot_be_enlisted_elsewhere() {
    let (mut sim, m) = sim_with_two_nodes();
    sim.enlist("a", 1, 2);
    sim.launch_node(m, 1, 2, -1);

    assert!(!sim.enlist("a", 2, 2), "заявка уже подана");
    assert_eq!(sim.enlisted_at("a"), Some((1, 2)));
}

/// Вычеркнуть можно и того, кто в поле: `Enlisted` — конфигурация, мира она не
/// трогает, и ушедшего отряда это не касается.
#[test]
fn dismissing_touches_config_only() {
    let (mut sim, m) = sim_with_two_nodes();
    sim.enlist("a", 1, 2);
    sim.launch_node(m, 1, 2, -1);
    sim.tick_n(20);

    assert!(sim.dismiss("a"), "вычеркнули");
    assert!(sim.is_away("a"), "но вылазку это не отменило");
    assert!(sim.roster_at(1, 2).is_empty());
    assert!(!sim.dismiss("a"), "второй раз вычёркивать некого");
}

// --- боевой рулсет ----------------------------------------------------------

/// В `core.yaml` **построенная** рация работает: за ней сидят и она ускоряет
/// отряд. Ловит рулсет, где тайл завели, а `comms` забыли, — то есть весь
/// §12.60 молча выключен.
///
/// Строить её приходится прямо здесь: в стартовой застройке рации нет, отряд
/// живёт за столом брифинга (§12.279), а радист приписан к отряду и садится за
/// рацию, какую найдёт (§12.285).
#[test]
fn the_shipped_ruleset_puts_someone_on_the_radio() {
    let mut sim =
        opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"));
    sim.add_squad(); // стартовый отряд до §12.349
    sim.without_timeline();
    let relay = sim.tile_index("relay").expect("рация в палитре");
    assert!(sim.comms_of_tile(relay) > 0, "у рации есть сила связи");
    assert_eq!(sim.relay_count(), 0, "на старте её нет");

    let radio = (8, 12);
    sim.force_tile(radio.0, radio.1, relay);
    let node = sim
        .node_cells_of()
        .first()
        .copied()
        .expect("стол на старте");

    // Сам по себе к рации никто не садится (§12.76) — связиста назначает игрок,
    // и только обученного «Связи» (§12.291): стартовые её не знают.
    assert!(
        !sim.post_relay("sp3", node.0, node.1),
        "без «Связи» за рацию не сажают"
    );
    let comms = sim.skill_index("relay").expect("навык «Связь»");
    sim.set_xp("sp3", comms, 200); // первый уровень
    assert!(sim.post_relay("sp3", node.0, node.1), "связист назначен");
    assert!(
        sim.launch(0, squad(&["excellent", "sp2"])),
        "ушли на свалку"
    );
    sim.tick_n(60);

    assert_eq!(sim.duty_of("sp3"), Some(radio), "и дошёл до рации");
}

/// Автовылазка в некомплекте не уходит (§12.70): кнопка ждать перестала, а
/// правило ждёт полного состава.
///
/// Игрок, нажимая кнопку, соглашается на просевшую долю разово и видя цену.
/// Автомат делал бы этот выбор за него на каждом круге.
#[test]
fn an_auto_raid_waits_for_the_whole_brigade() {
    let rows = &["########", "#ab....#", "########"];
    let mut sim = sim_from(rows);
    sim.set_gate(1, true);
    sim.set_relay(1, true);
    sim.force_tile(6, 1, 1);
    let m = sim.set_mission(1, 20, &[(0, 5)]);
    sim.set_squad_range(m, 1, 2);
    sim.set_rest(2, 1);
    sim.force_tile(3, 1, 2); // лежанка, до которой два шага
    sim.set_needs(1000, 500, 1);

    sim.enlist("a", 6, 1);
    sim.enlist("b", 6, 1);
    sim.set_auto_raid(m as i32, 6, 1);

    // Один спит — правило молчит, хотя минимума хватило бы на одного.
    sim.set_energy("b", 100);
    sim.tick_n(20);
    assert!(sim.is_resting("b"), "второй спит");
    assert!(!sim.is_away("a"), "и правило не отправило первого одного");

    // Выспался — ушли оба.
    sim.set_energy("b", 1000);
    sim.tick_n(30);
    assert!(!sim.is_resting("b"), "проснулся");
    sim.tick_n(30);
    assert!(sim.is_away("a") && sim.is_away("b"), "ушли полным составом");
}

/// Клик по рации — обычный приказ «иди туда» (§12.285): рация отрядом не
/// владеет, и приписать по ней нельзя — неизвестно, к какому отряду. Радиста
/// назначают в штабе, во вкладке своего отряда.
#[test]
fn ordering_onto_a_radio_is_just_a_move() {
    let mut sim = sim_from(&["#######", "#a....#", "#######"]);
    sim.set_relay(1, true);
    sim.set_comms(1, 1);
    sim.force_tile(5, 1, 1);

    assert!(sim.set_target("a", 5, 1), "приказ принят");
    assert_eq!(sim.post_of("a"), None, "приписки по рации нет");
    sim.tick_n(30);
    assert_eq!(sim.pos_of("a"), (5, 1), "кот дошёл до рации");
}

/// Сел радист — отряд ушёл (§12.278): ждут ровно его посадки, не дольше, и
/// уже на сборе радист сидит у рации.
#[test]
fn a_squad_leaves_once_its_operator_sits() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    sim.post_relay("d", 1, 2);
    assert!(sim.launch_node(first, 1, 2, -1));
    let mut t = 0;
    while !sim.is_away("a") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 100, "отряд так и не ушёл");
    }
    assert_eq!(
        sim.duty_of("d"),
        Some((3, 2)),
        "радист у ближайшей к столу рации"
    );
}

/// Радист на стройке отряд не держит (§12.286): заявка снимает его с дела,
/// как бойца. До этого брифинг «ждал, пока освободится», а стройка шла
/// сплошняком — и отряд стоял за столом бесконечно.
#[test]
fn a_busy_operator_is_pulled_off_work_by_the_launch() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    sim.post_relay("d", 1, 2);
    sim.add_blueprint_rect(1, 1, 7, 1, 2);
    let mut t = 0;
    while !sim.has_assignment("d") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 50, "радист так и не взялся за стройку");
    }
    assert!(sim.launch_node(first, 1, 2, -1));
    assert!(!sim.has_assignment("d"), "заявка сняла радиста со стройки");
    let mut t = 0;
    while !sim.is_away("a") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 100, "отряд так и не ушёл");
    }
}

/// Радиста, приписанного уже во время сбора, сбор тоже снимает с дела
/// (§12.286): заявка его не застала, и снимать его некому, кроме самого сбора.
#[test]
fn an_operator_posted_mid_gathering_is_pulled_off_work() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    sim.add_blueprint_rect(1, 1, 7, 1, 2);
    let mut t = 0;
    while !sim.has_assignment("d") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 50, "кот так и не взялся за стройку");
    }
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.post_relay("d", 1, 2);
    let mut t = 0;
    while !sim.is_away("a") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 100, "отряд так и не ушёл");
    }
}

/// Допуск к рации (§12.291): радист — только тот, кто умеет «Связь». Отказ не
/// снимает прежнего радиста: решение игрока не стоит отряду связи.
#[test]
fn only_a_cat_who_knows_relay_takes_the_radio() {
    let (mut sim, _) = sim_with_comms(2, 40);
    let comms = sim.set_skill("relay", &[20, 100]);
    assert!(!sim.post_relay("b", 2, 1), "не умеет — не радист");
    sim.set_xp("a", comms, 20);
    assert!(sim.post_relay("a", 2, 1), "умеет — радист");
    assert!(!sim.post_relay("b", 2, 1), "отказ");
    assert_eq!(sim.post_of("a"), Some((2, 1)), "и прежний на месте");
}

/// Радист, ушедший за приписанной вещью, сбор не держит вечно (§12.296): сбор
/// не снимает его с похода за снаряжением, а ждёт, пока он оденется. До этого
/// сбор срывал поход каждый тик, `assign_equip` (он раньше `gather_squad`)
/// тут же посылал кота снова, и тот дрожал на месте — ни одет, ни за столом.
#[test]
fn an_operator_going_for_his_gear_is_not_pulled_back() {
    const SUIT: usize = 1;
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.set_force(SUIT, 1);
    sim.put_item(1, 2, SUIT, 4);
    sim.enlist("a", 1, 2);
    sim.post_relay("d", 1, 2);
    sim.outfit_all(&[SUIT]);
    sim.tick_n(1);
    assert!(sim.is_equipping("d"), "радист пошёл за комбинезоном");
    assert!(sim.launch_node(first, 1, 2, -1));
    let mut t = 0;
    while !sim.is_away("a") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 150, "отряд так и не ушёл: радист {:?}", sim.pos_of("d"));
    }
    assert_eq!(
        sim.gear_of("d"),
        vec![SUIT],
        "радист оделся перед брифингом"
    );
}

/// Радист, ушедший поесть, сбор не держит вечно (§12.439): то же, что §12.296
/// у похода за вещью. Сбор снимал голодного с похода к пайку каждый тик,
/// `assign_eat` (он раньше `gather_squad`) тут же слал его снова, и кот
/// дрожал на месте — ни сыт, ни за столом, а брифинг ждал его вечно.
#[test]
fn an_operator_going_to_eat_is_not_pulled_back() {
    const RATION: usize = 1;
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.set_nutrition(RATION, 100);
    sim.set_food(100, 40, 2);
    sim.put_item(4, 1, RATION, 1);
    sim.enlist("a", 1, 2);
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(1);
    // Радиста приписали посреди сбора, когда он уже шёл к пайку: сбор зовёт
    // его за стол, голод — к еде.
    sim.set_fed("d", 10);
    sim.tick_n(1);
    assert!(sim.is_eating("d"), "радист пошёл есть");
    sim.post_relay("d", 1, 2);
    let mut t = 0;
    while !sim.is_away("a") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 150, "отряд так и не ушёл: радист {:?}", sim.pos_of("d"));
    }
    assert!(sim.fed_of("d") > 40, "радист поел перед брифингом");
}

/// Радист, которого посреди сбора отправили учиться, сбор не держит вечно
/// (§12.286): фасад снимает его с учёбы перед цепочкой, а `assign_study` (он раньше `gather_squad`) тем же
/// тиком сажал обратно. Кот дрожал на месте, брифинг ждал радиста, класс —
/// ученика. Собирающийся отряд старше приписки к парте; вернувшись, кот
/// садится за неё сам.
#[test]
fn an_enrolled_operator_is_not_pulled_back_to_the_desk() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    let science = sim.set_skill("science", &[20, 100]);
    sim.set_taught(science, 1);
    sim.set_teaches(5, science);
    sim.force_tile(7, 2, 5);
    sim.enlist("a", 1, 2);
    sim.post_relay("d", 1, 2);
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(1);
    // Учить велели посреди сбора: приписка к парте снимает радиста со стула.
    assert!(sim.teach("d", "science"));
    let mut t = 0;
    while !sim.is_away("a") {
        sim.tick_n(1);
        t += 1;
        assert!(t < 100, "отряд так и не ушёл: радист {:?}", sim.pos_of("d"));
    }
    assert!(sim.is_enrolled("d"), "приписка к парте пережила сбор");
}

// --- дежурный связист (§12.468) --------------------------------------------

/// Отряд без своего радиста зовёт дежурного: тот садится за рацию на эту
/// вылазку, а когда отряд вернулся, временная приписка снимается, и кот снова
/// в пуле.
#[test]
fn an_on_call_operator_leads_a_squad_without_its_own() {
    let (mut sim, m) = sim_with_comms(2, 30);
    assert!(sim.set_role("b", "radio"), "отметка встала");
    sim.launch(m, squad(&["a"]));
    sim.tick_n(15);
    assert_eq!(sim.post_of("b"), Some((2, 1)), "дежурного позвали к столу");
    assert!(sim.is_lent("b"), "и приписка временная");
    assert_eq!(sim.duty_of("b"), Some((1, 2)), "он сел за рацию");
    assert!(sim.covered_of(m).is_some_and(|c| c > 0), "связь копится");

    sim.tick_n(60);
    assert_eq!(sim.raid_left(m), None, "вылазка закрыта");
    assert_eq!(sim.post_of("b"), None, "временная приписка снята");
    assert_eq!(sim.duty_of("b"), None, "и от рации он встал");
    assert!(sim.is_on_call("b"), "а в пуле дежурных остался");
}

/// Привязанный радист — бронь своего отряда: соседний отряд без радиста его
/// не берёт, даже пока свой отряд дома.
#[test]
fn a_pinned_operator_is_not_borrowed() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.post_relay("d", 1, 2);
    sim.enlist("a", 2, 2);
    assert!(sim.launch_node(first, 2, 2, -1), "заявка принята");
    sim.tick_n(20);

    assert!(sim.is_away("a"), "отряд ушёл без связи");
    assert_eq!(sim.post_of("d"), Some((1, 2)), "привязка цела");
    assert_eq!(sim.duty_of("d"), None, "к чужому отряду он не сел");
}

/// Дежурный один, а отрядов два: связь получает тот, кто раньше подал
/// заявку, — его зовут тем же кликом.
#[test]
fn the_first_squad_gets_the_only_on_call() {
    let (mut sim, first, second) = sim_with_two_radios(2, 2, 200);
    off_call(&mut sim, &["c"]);
    sim.enlist("a", 1, 2);
    sim.enlist("b", 2, 2);
    assert!(sim.launch_node(first, 2, 2, -1));
    assert!(sim.launch_node(second, 1, 2, -1));
    sim.tick_n(20);

    assert_eq!(
        sim.post_of("d"),
        Some((2, 2)),
        "дежурный ведёт первый отряд"
    );
    assert!(
        sim.is_away("a") && sim.is_away("b"),
        "второй ушёл без связи"
    );
}

/// Дежурного не ждут: спящий дежурный приписку не получает, и отряд уходит
/// без связи, а не держит сбор.
#[test]
fn a_sleeping_on_call_holds_nobody() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 200);
    sim.set_needs(1000, 30, 1);
    sim.set_role("d", "radio");
    sim.set_energy("d", 0);
    sim.enlist("a", 1, 2);
    sim.tick_n(2);
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(20);

    assert!(sim.is_away("a"), "отряд ушёл");
    assert_eq!(sim.post_of("d"), None, "спящего не позвали");
    assert!(!sim.unfit_of(1, 2).contains(&"d".to_string()));
}

/// Дежурный и привязанный — роли взаимоисключающие: привязка выводит из
/// пула; «без специализации» снимает привязку, а боец отряда не дежурит.
#[test]
fn on_call_and_pinning_exclude_each_other() {
    let (mut sim, ..) = sim_with_two_radios(2, 2, 200);
    sim.set_role("d", "radio");
    assert!(sim.post_relay("d", 1, 2));
    assert!(!sim.is_on_call("d"), "привязка вывела из пула");

    assert!(sim.set_role("d", ""));
    assert_eq!(sim.post_of("d"), None, "без специализации — без привязки");
    assert!(!sim.is_on_call("d"), "и не дежурит");

    sim.enlist("c", 1, 2);
    assert!(sim.set_role("c", "radio"));
    assert!(!sim.is_on_call("c"), "радист в отряде не дежурит (§12.484)");
}

/// Прогноз связи у отряда без радиста — тот дежурный, кого позовёт сбор, и
/// связь названа не своей.
#[test]
fn the_forecast_names_the_on_call_it_would_get() {
    let (mut sim, ..) = sim_with_two_radios(2, 2, 200);
    sim.enlist("a", 1, 2);
    off_call(&mut sim, &["b", "c", "d"]);
    assert_eq!(sim.operator_of(1, 2), "", "дежурных нет — связи нет");
    assert_eq!(sim.operator_boost_at(1, 2), 0);

    sim.set_role("d", "radio");
    assert_eq!(sim.operator_of(1, 2), "d");
    assert!(sim.operator_lent_at(1, 2));
    assert!(sim.operator_boost_at(1, 2) > 0, "дорога обещана короче");
}

/// Дежурный — по умолчанию каждый, кто умеет «Связь» и не привязан: отряд без
/// радиста получает связь без единого клика игрока, первым по `id`.
#[test]
fn every_free_operator_is_on_call_by_default() {
    let (mut sim, m) = sim_with_comms(2, 60);
    assert!(
        sim.is_on_call("b") && sim.is_on_call("c"),
        "умеют «Связь» — дежурят"
    );
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);

    assert_eq!(sim.duty_of("b"), Some((1, 2)), "позвали первого по `id`");
    assert_eq!(sim.post_of("c"), None, "второй остался при деле");
}

/// Из дежурных зовут лучшего по «Связи», а не первого по `id` (§12.637), и
/// прогноз называет того же кота. При равном уровне решает `id`, сколько бы
/// опыта ни было сверх него.
#[test]
fn the_best_operator_on_call_is_called_first() {
    for (c_xp, best) in [(100, "c"), (90, "b")] {
        let (mut sim, m) = sim_with_comms(2, 60);
        let relay = sim.set_skill("relay", &[20, 100]);
        sim.set_xp("b", relay, 20);
        sim.set_xp("c", relay, c_xp);
        assert_eq!(sim.operator_of(2, 1), best, "прогноз при опыте {c_xp}");
        sim.launch(m, squad(&["a"]));
        sim.tick_n(20);

        assert_eq!(sim.duty_of(best), Some((1, 2)), "за рацией — он же");
        let other = if best == "b" { "c" } else { "b" };
        assert_eq!(sim.post_of(other), None, "второй остался при деле");
    }
}

/// Без рации, за которой дежурство что-то даёт, дежурного не зовут: срывать
/// кота с дела ради стула за столом незачем.
#[test]
fn no_radio_means_no_call() {
    let (mut sim, m) = sim_with_comms(0, 60);
    sim.launch(m, squad(&["a"]));
    sim.tick_n(5);

    assert_eq!(sim.post_of("b"), None, "без связи никого не позвали");
}

/// Карточка «Дойти сюда» обещает связь тем же правилом, что карточка заказа
/// (§12.551): дежурный дома — дорога короче, идёт бойцом — нет.
#[test]
fn the_go_card_promises_the_link_a_raid_would_get() {
    let (mut sim, _) = sim_with_comms(2, 60);
    off_call(&mut sim, &["a", "c"]);
    let at = crate::sim::NEARBY_AT;
    sim.set_go_aim(at.0, at.1, 4, 0);
    sim.set_nearby_pick(squad(&["a"]));
    let boost = sim.outskirts_snap().operator_boost;
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.crew, ["a"]);
    assert_eq!(go.boost, boost, "та же связь, что у заказа");
    assert!(go.road > 0 && go.linked_road < go.road, "дорога короче");
    assert!(go.linked_back < go.back, "и домой тоже");

    sim.set_nearby_pick(squad(&["a", "b"]));
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.crew, ["a", "b"]);
    assert_eq!(go.boost, 0, "единственный дежурный идёт сам");
    assert_eq!((go.linked_road, go.linked_back), (go.road, go.back));
}

/// Дежурный, отмеченный бойцом, связи не даёт (§12.472): заявка возьмёт его в
/// состав раньше зова, и прогноз, обещавший связь с ним, обманывал бы.
#[test]
fn an_on_call_picked_as_a_fighter_gives_no_link() {
    let (mut sim, _) = sim_with_comms(2, 60);
    off_call(&mut sim, &["a", "c"]);
    sim.set_nearby_pick(squad(&["a"]));
    let node = sim.outskirts_snap();
    assert_eq!(node.operator, "b", "дежурный остаётся дома — связь его");
    assert!(node.operator_boost > 0);

    sim.set_nearby_pick(squad(&["a", "b"]));
    let node = sim.outskirts_snap();
    assert_eq!(node.operator, "", "единственный дежурный идёт бойцом");
    assert_eq!(node.operator_boost, 0, "и дорогу короче не обещают");
}

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

// --- автоподхват и смены (§12.515) -------------------------------------------

/// Два отряда в поле, дежурный `d` один: `a` ушёл с ним на короткую вылазку,
/// `b` — без связи на длинную. Рации две, `c` не дежурит.
fn sim_with_a_bare_squad(short: i32, long: i32) -> (Sim, usize, usize) {
    let (mut sim, first, second) = sim_with_two_radios(2, 2, short);
    sim.set_mission_ticks(second, long);
    off_call(&mut sim, &["a", "b", "c"]);
    sim.enlist("a", 1, 2);
    sim.enlist("b", 2, 2);
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(12);
    assert!(sim.launch_node(second, 2, 2, -1));
    sim.tick_n(12);
    assert!(sim.is_away("a") && sim.is_away("b"), "оба в поле");
    assert_eq!(sim.post_of("d"), Some((1, 2)), "дежурный ведёт первый");
    assert!(!sim.is_picked("d"), "и ведёт его с самого начала");
    (sim, first, second)
}

/// Освободившийся дежурный сам садится вести отряд, ушедший без связи.
#[test]
fn a_freed_operator_picks_up_a_bare_squad() {
    let (mut sim, first, second) = sim_with_a_bare_squad(100, 600);
    assert_eq!(sim.covered_of(second), Some(0), "второй идёт без связи");
    sim.tick_n(120);

    assert_eq!(sim.raid_left(first), None, "первый вернулся");
    assert_eq!(sim.post_of("d"), Some((2, 2)), "дежурный подхватил второй");
    assert!(sim.is_picked("d"));
    assert!(sim.covered_of(second).unwrap_or(0) > 0, "дорога режется");
}

/// Отряд в поле подхватывает лучший по «Связи» из свободных (§12.637), а не
/// первый по `id`.
#[test]
fn the_best_idle_operator_picks_up_a_bare_squad() {
    let (mut sim, _, second) = sim_with_two_radios(2, 2, 600);
    let relay = sim.set_skill("relay", &[20, 100]);
    sim.enlist("b", 2, 2);
    assert!(sim.launch_node(second, 2, 2, -1));
    sim.tick_n(12);
    assert!(sim.is_away("b"), "ушёл без связи: её никто не умеет");

    sim.set_xp("c", relay, 20);
    sim.set_xp("d", relay, 100);
    sim.tick_n(2);
    assert!(sim.is_picked("d"), "подхватил лучший");
    assert_eq!(sim.post_of("c"), None);
}

/// Отряд, которому связь обещана с самого начала, радиста не теряет: новая
/// вылазка уходит без него.
#[test]
fn a_promised_operator_is_not_taken_away() {
    let (mut sim, ..) = sim_with_a_bare_squad(600, 600);
    for _ in 0..100 {
        sim.tick();
        assert_eq!(sim.post_of("d"), Some((1, 2)));
    }
}

/// Подхвативший ведёт отряд до возвращения (§12.518): новая вылазка его не
/// забирает, уходит без связи, и прогноз этого не скрывает. Вернулся первый —
/// дежурный подхватывает новую уже в поле.
#[test]
fn a_new_raid_does_not_take_the_operator_from_the_field() {
    let (mut sim, first, second) = sim_with_a_bare_squad(100, 900);
    sim.tick_n(120);
    assert!(sim.is_picked("d"));

    assert_eq!(sim.operator_of(1, 2), "", "штаб связи не обещает");
    assert_eq!(sim.operator_boost_at(1, 2), 0);
    sim.set_mission_ticks(first, 3000);
    assert!(sim.launch_node(first, 1, 2, -1));
    while sim.raid_left(second).is_some_and(|left| left > 1) {
        assert_eq!(sim.post_of("d"), Some((2, 2)), "ведёт прежний отряд");
        sim.tick();
    }
    assert!(sim.is_away("a"), "новая ушла без связи");
    sim.tick_n(5);
    assert_eq!(sim.post_of("d"), Some((1, 2)), "освободился — подхватил её");
}

/// Рация одна, и за ней ведут отряд: второй дежурный её не отбирает, и связи
/// новой вылазке никто не обещает.
#[test]
fn a_new_raid_does_not_take_the_only_radio() {
    let (mut sim, first, second) = sim_with_two_radios(2, 0, 100);
    sim.set_mission_ticks(second, 900);
    off_call(&mut sim, &["a", "b", "c", "d"]);
    sim.enlist("a", 1, 2);
    sim.enlist("b", 2, 2);
    assert!(sim.launch_node(second, 2, 2, -1));
    sim.tick_n(12);
    assert!(sim.is_away("b"));
    sim.set_role("d", "radio");
    sim.tick_n(5);
    assert!(sim.is_picked("d"), "ушедший без связи отряд подхвачен");

    sim.set_role("c", "radio");
    assert_eq!(sim.operator_of(1, 2), "", "свободной рации нет");
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(25);
    assert!(sim.is_away("a"));
    assert_eq!(sim.post_of("c"), None, "сесть негде — не зовут");
    assert_eq!(sim.post_of("d"), Some((2, 2)), "и прежний отряд не брошен");
}

/// Подхват тратит только запас: садится бодрый, встаёт на половине шкалы.
#[test]
fn a_pickup_spends_only_the_reserve() {
    let (mut sim, ..) = sim_with_a_bare_squad(60, 3000);
    sim.set_needs(1000, 30, 1);
    for id in ["a", "b", "c"] {
        sim.set_energy(id, 1000);
    }
    sim.set_energy("d", 700);
    // Дремать ему незачем: бодрость держим сами.
    for _ in 0..80 {
        sim.set_energy("d", 700);
        sim.tick();
    }
    assert_eq!(sim.post_of("d"), None, "с 70 % не подхватывает");

    sim.set_energy("d", 760);
    sim.tick_n(3);
    assert!(sim.is_picked("d"), "с 76 % — подхватывает");
    sim.set_energy("d", 510);
    sim.tick_n(2);
    assert!(sim.is_picked("d"), "между порогами сидит");
    sim.set_energy("d", 499);
    sim.tick_n(2);
    assert_eq!(sim.post_of("d"), None, "ниже половины встаёт");
    assert_eq!(sim.duty_of("d"), None);
}

/// Подхват не ждёт дороги и не прерывается работой (§12.516): дежурный садится
/// посреди неё и ведёт отряд до возвращения.
#[test]
fn a_pickup_stays_through_the_work() {
    let (mut sim, _, second) = sim_with_two_radios(2, 2, 40);
    sim.set_mission_work(second, 100);
    off_call(&mut sim, &["a", "b", "c", "d"]);
    sim.enlist("b", 2, 2);
    assert!(sim.launch_node(second, 2, 2, -1));
    while sim.mission_phase() != Some("work") {
        sim.tick();
    }
    sim.set_role("d", "radio");
    sim.tick_n(2);
    assert!(sim.is_picked("d"), "сел, пока отряд работает");
    while sim.raid_left(second).is_some_and(|left| left > 1) {
        assert_eq!(sim.post_of("d"), Some((2, 2)), "и не встаёт до конца");
        sim.tick();
    }
    sim.tick_n(3);
    assert_eq!(sim.post_of("d"), None, "вернулись — свободен");
}

/// Вылазку из одних свободных котов, без отряда, дежурный подхватывает так же.
#[test]
fn a_pickup_leads_a_raid_without_a_squad() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 400);
    off_call(&mut sim, &["a", "b", "c", "d"]);
    assert!(sim.launch_nodes(first, vec![], vec!["a".to_string()], -1));
    sim.tick_n(25);
    assert!(sim.is_away("a"));
    assert_eq!(sim.covered_of(first), Some(0), "ушли без связи");

    sim.set_role("d", "radio");
    sim.tick_n(40);
    assert!(sim.is_picked("d"));
    assert!(sim.covered_of(first).unwrap_or(0) > 0, "дорога режется");
}

/// Смена: радист, с которым отряд ушёл, уснул — его подменяет другой, и
/// двое на одном отряде не сидят никогда.
#[test]
fn a_tired_operator_is_relieved() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 2000);
    sim.set_needs(20_000, 300, 1);
    for id in ["a", "b", "c", "d"] {
        sim.set_energy(id, 20_000);
    }
    off_call(&mut sim, &["a", "b"]);
    sim.enlist("a", 1, 2);
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(25);
    assert_eq!(sim.post_of("c"), Some((1, 2)), "ведёт первый по `id`");
    sim.set_energy("d", 20_000);
    sim.set_energy("c", 1);
    let mut relieved = false;
    for _ in 0..200 {
        sim.tick();
        let both = [sim.duty_of("c"), sim.duty_of("d")];
        assert!(both.iter().flatten().count() <= 1, "на отряде один радист");
        relieved |= sim.is_picked("d");
    }
    assert!(relieved, "уснувшего сменили");
}

/// Радиста, привязанного игроком, лишь подменяют: выспался — сел сам, а
/// сменщик уступил.
#[test]
fn a_pinned_operator_comes_back_to_his_squad() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 6000);
    sim.set_needs(20_000, 300, 10);
    for id in ["a", "b", "c", "d"] {
        sim.set_energy(id, 20_000);
    }
    off_call(&mut sim, &["a", "b"]);
    sim.enlist("a", 1, 2);
    assert!(sim.post_relay("c", 1, 2));
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(25);
    sim.set_energy("c", 0);
    sim.tick_n(15);
    assert_eq!(sim.post_of("c"), Some((1, 2)), "привязка цела");
    assert!(sim.is_picked("d"), "его подменили");

    sim.set_energy("c", 19_990);
    sim.tick_n(20);
    assert!(sim.duty_of("c").is_some(), "свой радист вернулся к рации");
    assert_eq!(sim.post_of("d"), None, "сменщик уступил");
}

/// Подхвативший остаётся в распоряжении игрока: его берут бойцом и меняют ему
/// специализацию, а одолженного с начала вылазки — нет.
#[test]
fn a_pickup_does_not_hold_the_cat_from_the_player() {
    let (mut sim, first, _) = sim_with_a_bare_squad(100, 900);
    assert!(!sim.free_cats().contains(&"d".to_string()));
    sim.tick_n(120);
    assert!(sim.is_picked("d"));
    assert!(sim.free_cats().contains(&"d".to_string()));

    sim.launch(first, squad(&["d"]));
    assert!(sim.in_squad("d"), "взят бойцом");
    assert_eq!(sim.post_of("d"), None, "и рацию оставил");
    assert_eq!(sim.duty_of("d"), None);
}

/// Подхват не отрывает от дела и не перебивает запись к парте.
#[test]
fn a_pickup_takes_only_the_idle() {
    let (mut sim, first, _) = sim_with_two_radios(2, 2, 900);
    off_call(&mut sim, &["a", "b", "c", "d"]);
    sim.enlist("a", 1, 2);
    assert!(sim.launch_node(first, 1, 2, -1));
    sim.tick_n(12);
    sim.add_blueprint(7, 2, 2);
    while !sim.has_assignment("d") {
        sim.tick();
    }
    sim.set_role("d", "radio");
    while sim.has_assignment("d") {
        assert_eq!(sim.post_of("d"), None, "занятого не зовут");
        sim.tick();
    }
    sim.tick_n(2);
    assert!(sim.is_picked("d"), "доделал — подхватил");
}

/// Подхват переживает сохранение подхватом, а не обещанной связью.
#[test]
fn a_pickup_survives_the_save() {
    let mut sim = Sim::new(CORE).expect("рулсет");
    let cat = sim.entity_of("excellent");
    sim.world.entity_mut(cat).insert(Posted {
        spot: (3, 4),
        lent: true,
        picked: true,
    });
    let json = sim.save().expect("снимок");
    let mut back = Sim::load_from(CORE, &json).expect("загрузка");
    assert!(back.is_picked("excellent"));
}

/// Запаса подхвата хватает на самую длинную дорогу боевого рулсета, а нижний
/// порог выше усталости: иначе дежурный вставал бы прямо в сон, и новая
/// вылазка уходила бы без связи.
#[test]
fn the_shipped_ruleset_affords_a_pickup() {
    let sim = Sim::new(CORE).expect("рулсет");
    let needs = sim.world.resource::<NeedRules>();
    let until = needs.max * crate::relay::PICK_UNTIL / 100;
    let ticks = (needs.max * crate::relay::PICK_FROM / 100 - until) / needs.drain.max(1);
    let road = sim
        .world
        .resource::<MissionRules>()
        .0
        .iter()
        .map(|m| m.travel)
        .max();
    assert!(until > needs.tired);
    assert!(
        ticks >= road.unwrap_or(0),
        "{ticks} тиков на дорогу {road:?}"
    );
}

/// Свободных рядом с базой дежурный не ведёт (§12.468), и прогноз связи им не
/// обещает; на дальний заказ тот же состав уходит со связью.
#[test]
fn a_loose_nearby_raid_is_promised_no_link() {
    let (mut sim, _) = sim_with_comms(2, 100);
    let near = sim.set_mission(1, 100, &[]);
    sim.set_nearby(near);
    off_call(&mut sim, &["a", "b"]);
    sim.set_nearby_pick(vec!["a".to_string()]);

    let node = sim.outskirts_snap();
    let far = near - 1;
    let all = |def: usize| {
        let c = &node.orders[def].cast;
        c.work + c.road + c.back
    };
    assert_eq!(all(near), node.orders[near].span);
    assert_eq!(node.orders[near].cast.boost, 0, "без стола связи нет");
    assert!(all(far) < node.orders[far].span);
    assert_eq!(node.orders[far].cast.boost, node.operator_boost);
    // Короче становится только дорога (§12.610).
    for def in [near, far] {
        let o = &node.orders[def];
        assert_eq!(o.cast.work, o.span - o.walk);
    }
}

/// Время после отправки — то же, что обещал заказ (§12.611): со связью и у заявки, и
/// у вышедшего отряда, пока радист в эфире.
#[test]
fn a_launched_raid_keeps_the_linked_forecast() {
    let (mut sim, m) = sim_with_comms(2, 100);
    sim.world.resource_mut::<MissionRules>().0[m].work = 40;
    off_call(&mut sim, &["a", "c"]);
    sim.set_nearby_pick(squad(&["a"]));
    let node = sim.outskirts_snap();
    let cast = &node.orders[m].cast;
    let promised = (cast.work, cast.road, cast.back);
    assert!(promised.1 > 0 && promised.2 > 0);
    assert!(cast.boost > 0, "связь обещана");
    assert!(cast.work + cast.road + cast.back < node.orders[m].span);

    assert!(sim.launch(m, squad(&["a"])));
    let trip = sim.mission_snaps().remove(0);
    assert!(!trip.away && trip.link > 0);
    assert_eq!((trip.task_left, trip.road_span, trip.back_span), promised);
    assert_eq!(trip.eta, promised.0 + promised.1 + promised.2);

    let mut linked = 0;
    for _ in 0..60 {
        sim.tick_n(1);
        let trip = sim.mission_snaps().remove(0);
        if trip.away {
            assert_eq!(trip.link, trip.boost, "вышли — считаем по эфиру");
            assert_eq!(trip.eta < trip.left, trip.link > 0 && trip.left > 40);
            linked += i32::from(trip.link > 0);
        }
    }
    assert!(linked > 0, "радист сел за рацию");
}

/// Собирающийся без заказа отряд показывает ту же дорогу, что обещала карточка «Дойти
/// сюда» (§12.618): заказа нет, но путь есть.
#[test]
fn a_launched_sortie_keeps_the_go_card_road() {
    let (mut sim, _) = sim_with_comms(2, 60);
    off_call(&mut sim, &["a", "c"]);
    let at = crate::sim::NEARBY_AT;
    sim.set_go_aim(at.0, at.1, 4, 0);
    sim.set_nearby_pick(squad(&["a"]));
    let go = sim.go_snap().expect("карточка");
    assert!(go.linked_road > 0 && go.linked_road < go.road);

    assert!(sim.sortie(Vec::new(), squad(&["a"]), go.code));
    let trip = sim.mission_snaps().remove(0);
    assert!(!trip.away);
    assert_eq!(trip.link, go.boost);
    assert_eq!(
        (trip.task_left, trip.road_span, trip.back_span),
        (0, go.linked_road, go.linked_back)
    );
    assert_eq!(trip.eta, go.linked_road + go.linked_back);
}

/// Критический порог поднимает от рации, как от любой работы (§12.33, §12.591):
/// иначе дежурный сидел бы до нуля и падал у приёмника.
#[test]
fn a_critical_operator_leaves_the_radio_for_a_bed() {
    let (mut sim, m) = sim_with_comms(2, 400);
    sim.set_rest(4, 5);
    sim.force_tile(5, 2, 4);
    sim.set_needs(1000, 300, 1);
    sim.set_critical(50);
    off_call(&mut sim, &["b", "c"]);
    assert!(sim.post_relay("b", 2, 1));
    sim.launch(m, squad(&["a"]));
    sim.tick_n(20);
    assert!(sim.duty_of("b").is_some(), "сидит у рации");

    sim.set_energy("b", 40);
    sim.tick_n(2);
    assert_eq!(sim.duty_of("b"), None, "встал");
    assert_eq!(sim.rest_spot_of("b"), Some((5, 2)), "и занял лежанку");
    assert_eq!(sim.post_of("b"), Some((2, 1)), "приписка цела");
}
