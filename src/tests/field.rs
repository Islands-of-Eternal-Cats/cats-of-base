//! Полевой отряд (§12.498): отряд снаружи — фигура на гексе карты штаба.
//!
//! Проверяем прогоном цепочки: выход наружу собирается и уходит обычным
//! `run_missions`, шаги, работа, плата по времени и автоповорот — там же, а
//! приказы идут через фасад. Схема всюду одна: коридор со шлюзом (тайл 1, он
//! же место сбора) и коты рядом; карта штаба — участки на гексах вдоль оси.

use super::*;
use crate::hex::spot_code;
use crate::missions::{Crew, STRIDE};

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

const PACE: i32 = 5;
pub(super) const GATE: (i32, i32) = (3, 1);

/// Мир со шлюзом, шагом по гексу и двумя участками с заказами: ближний на
/// гексе `(2, 0)` даёт пять штук лома, дальний на `(4, 0)` — три.
fn field_world() -> (Sim, usize, usize) {
    let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    sim.set_pace(PACE);
    let near = sim.set_mission(2, 10, &[(0, 5)]);
    let far = sim.set_mission(2, 10, &[(0, 3)]);
    let a = sim.set_site("Ближний", (2, 0));
    let b = sim.set_site("Дальний", (4, 0));
    sim.set_mission_site(near, a);
    sim.set_mission_site(far, b);
    (sim, near, far)
}

pub(super) fn cats(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

impl Sim {
    fn set_pace(&mut self, pace: i32) {
        self.world.resource_mut::<FieldRules>().pace = pace;
    }

    /// Полевое состояние единственной вылазки; `None` — её нет или она обычная.
    pub(super) fn field_now(&mut self) -> Option<Field> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world)
            .find(|m| m.gone)
            .map(|m| m.field.clone())
    }

    /// Единственная вылазка мира.
    pub(super) fn only_mission(&mut self) -> Entity {
        let mut q = self.world.query_filtered::<Entity, With<Mission>>();
        q.single(&self.world).expect("одна вылазка")
    }

    fn missions_now(&mut self) -> usize {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).count()
    }

    /// Тикать, пока отряд не уйдёт за шлюз.
    pub(super) fn tick_until_away(&mut self, unit: &str) {
        for _ in 0..200 {
            if self.is_away(unit) {
                return;
            }
            self.tick();
        }
        panic!("{unit} так и не ушёл");
    }
}

/// Выход наружу без заказа: отряд собирается, уходит через шлюз и стоит у
/// порога — гекс базы, пока не прикажут.
#[test]
fn a_sortie_stands_outside_until_ordered() {
    let (mut sim, ..) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], -1), "вышли");
    sim.tick_until_away("a");
    sim.tick_n(100);

    let field = sim.field_now().expect("отряд снаружи");
    assert_eq!(field.at, [0, 0], "стоит на гексе базы");
    assert_eq!(field.goal, Goal::Stand);
    assert!(sim.is_away("a") && sim.is_away("b"), "оба снаружи");
}

/// Шаг по гексу стоит `pace` тиков: отряд идёт к гексу и встаёт там.
#[test]
fn a_field_squad_walks_hex_by_hex() {
    let (mut sim, ..) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([3, 0])));
    sim.tick_until_away("a");
    assert_eq!(sim.field_now().expect("снаружи").at, [0, 0]);

    for hex in 1..=3 {
        sim.tick_n(PACE as usize);
        assert_eq!(
            sim.field_now().expect("снаружи").at,
            [hex, 0],
            "через {hex} шага — на {hex}-м гексе"
        );
    }
    sim.tick_n(50);
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.at, [3, 0], "дошёл и стоит");
    assert!(field.route.is_empty());
}

/// Стадия полевого отряда идёт по его делу (§12.529): по ней карта штаба
/// рисует работающих кругом. Свободные коты без группы — та же вылазка.
#[test]
fn a_field_squad_names_its_phase() {
    use crate::missions::{Phase, field_phase};
    let (mut sim, near, _) = field_world();
    sim.set_mission_work(near, 40);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field_phase(&field), None, "стоит у порога");

    assert!(sim.field_order(GATE.0, GATE.1, near, -1));
    let mut seen = Vec::new();
    let mut done = 0;
    for _ in 0..100 {
        let field = sim.field_now().expect("снаружи");
        let phase = field_phase(&field);
        if phase == Some(Phase::Work) {
            done = done.max(sim.mission_done().expect("вылазка"));
        }
        if seen.last() != Some(&phase) {
            seen.push(phase);
        }
        sim.tick();
    }
    assert_eq!(seen, [Some(Phase::Travel), Some(Phase::Work), None]);
    assert!(done > 500, "доля работы растёт: {done}");

    assert!(sim.field_home(GATE.0, GATE.1));
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field_phase(&field), Some(Phase::Back));
}

/// Два заказа подряд без захода домой: добыча обоих едет с отрядом и ложится
/// на шлюз одной кучей, только когда отряд вошёл.
#[test]
fn two_orders_in_a_row_bring_all_the_loot_home() {
    let (mut sim, near, far) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let (x, y) = GATE;

    assert!(sim.field_order(x, y, near, -1), "приказ на ближний");
    sim.tick_n(60);
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.at, [2, 0], "стоит на ближнем участке");
    assert_eq!(field.goal, Goal::Stand, "отработал и ждёт приказа");
    assert_eq!(field.carried, vec![(0, 5)], "добыча с собой");
    assert_eq!(sim.item_at(x, y, 0), 0, "на шлюзе пока пусто");

    assert!(sim.field_order(x, y, far, -1), "оттуда — на дальний");
    sim.tick_n(60);
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.at, [4, 0]);
    assert_eq!(field.carried, vec![(0, 8)], "ноша сложилась");

    assert!(sim.field_home(x, y), "домой");
    sim.tick_n(4 * PACE as usize + 5);
    assert!(!sim.is_away("a"), "вернулись");
    assert_eq!(sim.missions_now(), 0, "вылазка закрыта");
    assert_eq!(sim.item_at(x, y, 0), 8, "вся добыча на шлюзе");
}

/// Дорога до следующего заказа считается от гекса, где отряд стоит, а не от
/// базы: с ближнего участка до дальнего — два шага.
#[test]
fn the_road_to_the_next_order_starts_where_the_squad_stands() {
    let (mut sim, near, far) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let (x, y) = GATE;
    assert!(sim.field_order(x, y, near, -1));
    sim.tick_n(60);

    let mission = sim.only_mission();
    let (from_near, _) = sim.field_gate(mission, far, None);
    assert_eq!(from_near, "", "дальний открыт");
    assert!(sim.field_order(x, y, far, -1));
    sim.tick_n(2 * PACE as usize);
    assert_eq!(
        sim.field_now().expect("снаружи").at,
        [4, 0],
        "два шага — и на месте"
    );
}

/// Отработанный заказ полевой отряд не держит: его снова можно взять.
#[test]
fn a_finished_field_order_is_free_again() {
    let (mut sim, near, _) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let (x, y) = GATE;
    assert!(sim.field_order(x, y, near, -1));
    let mission = sim.only_mission();
    assert_eq!(
        sim.world.get::<Mission>(mission).map(|m| m.def),
        Some(near),
        "пока идёт — заказ его"
    );
    sim.tick_n(60);
    assert_eq!(
        sim.world.get::<Mission>(mission).map(|m| m.def),
        Some(NO_ORDER),
        "отработал — отпустил"
    );
}

/// Обычная вылазка на дороге домой становится полевой по приказу: добыча
/// отработанного заказа уже с собой, и отряд идёт на следующий.
#[test]
fn a_raid_on_its_way_home_takes_the_next_order() {
    let (mut sim, near, far) = field_world();
    assert!(sim.launch(near, cats(&["a", "b"])), "обычная вылазка");
    let (x, y) = GATE;
    // Ждём конца работы: исход посчитан, отряд повернул домой.
    for _ in 0..100 {
        sim.tick();
        if sim.mission_phase() == Some("back") {
            break;
        }
    }
    assert_eq!(sim.mission_phase(), Some("back"), "идут домой");
    assert!(sim.field_order(x, y, far, -1), "разворот на дальний");
    let field = sim.field_now().expect("стала полевой");
    assert_eq!(field.carried, vec![(0, 5)], "добыча первого с собой");

    sim.tick_n(80);
    assert_eq!(sim.field_now().expect("снаружи").carried, vec![(0, 8)]);
    assert!(sim.field_home(x, y));
    sim.tick_n(80);
    assert!(!sim.is_away("a"), "вернулись");
    assert_eq!(sim.item_at(x, y, 0), 8, "добыча обоих на шлюзе");
}

/// Мир, где вылазка с базы отработала на ближнем `done` тиков из двадцати
/// (`work` 40 на двоих), а добыча там — двадцать штук лома.
pub(super) fn working_raid(partial: bool, done: usize) -> (Sim, usize, usize) {
    let (mut sim, _, far) = field_world();
    let near = sim.set_mission(2, 10, &[(0, 20)]);
    let site = sim.set_site("Свалка", (1, 0));
    sim.set_mission_site(near, site);
    sim.set_mission_work(near, 40);
    if partial {
        sim.set_partial(near);
    }
    assert!(sim.launch(near, cats(&["a", "b"])));
    for _ in 0..100 {
        sim.tick();
        if sim.mission_phase() == Some("work") {
            let field = sim.field_now().expect("снаружи");
            assert_eq!(field.work_span, 20);
            sim.tick_n(done - (field.work_span - field.work) as usize);
            return (sim, near, far);
        }
    }
    panic!("до работы не дошли");
}

/// Работающую вылазку можно перенаправить (§12.545): начатый заказ бросается,
/// и у обычного заказа за него ничего не дают — ни добычи, ни журнала.
#[test]
fn a_working_raid_is_redirected_and_drops_its_order() {
    let (mut sim, near, far) = working_raid(false, 10);
    let mission = sim.only_mission();
    assert_eq!(sim.field_kept(mission), vec![]);
    assert!(sim.field_order(GATE.0, GATE.1, far, -1));
    assert!(sim.field_now().expect("снаружи").carried.is_empty());

    sim.tick_n(100);
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.goal, Goal::Stand, "отработали и ждут приказа");
    assert_eq!(field.carried, vec![(0, 3)], "только добыча дальнего");
    assert_eq!(sim.tally_of(near), 0, "брошенный не выполнен");
    assert_eq!(sim.tally_of(far), 1);
}

/// Приказ на тот же заказ начал бы работу заново — ворота его не берут.
#[test]
fn a_working_raid_refuses_its_own_order() {
    let (mut sim, near, _) = working_raid(true, 10);
    let mission = sim.only_mission();
    assert_eq!(sim.field_gate(mission, near, None).0, "same");
    assert!(!sim.field_order(GATE.0, GATE.1, near, -1));
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.work, 10, "работа цела");
    assert_eq!(field.carried, vec![(0, 10)], "собранное при отряде");
}

/// Заказ рядом с базой берут только с базы (§12.559): отряд снаружи его не
/// берёт ни приказом, ни прогнозом.
#[test]
fn a_field_squad_never_takes_an_order_near_the_base() {
    let (mut sim, near, far) = working_raid(true, 10);
    sim.set_nearby(far);
    let mission = sim.only_mission();
    assert_eq!(sim.field_gate(mission, far, None).0, "base");
    assert!(!sim.field_order(GATE.0, GATE.1, far, -1));
    let mut q = sim.world.query::<&Mission>();
    assert_eq!(
        q.single(&sim.world).expect("одна").def,
        near,
        "заказ прежний"
    );
}

/// Заказ с `partial` отдаёт брошенной работой добычу по отработанному — всеми
/// тремя приказами одинаково и ровно ту, что обещал снимок.
#[test]
fn an_abandoned_partial_order_pays_by_the_work_done() {
    for order in ["home", "go", "order"] {
        let (mut sim, near, far) = working_raid(true, 10);
        let mission = sim.only_mission();
        assert_eq!(sim.field_kept(mission), vec![(0, 10)], "половина");
        assert!(match order {
            "home" => sim.field_home(GATE.0, GATE.1),
            "go" => sim.field_go(GATE.0, GATE.1, spot_code([2, 0])),
            _ => sim.field_order(GATE.0, GATE.1, far, -1),
        });
        let field = sim.field_now().expect("снаружи");
        assert_eq!(field.carried, vec![(0, 10)], "{order}");
        assert_eq!(sim.field_kept(mission), vec![], "второй раз не платят");
        assert_eq!(sim.tally_of(near), 0, "{order}: заказ не выполнен");
        assert_eq!(sim.fame(), 0);
        if order == "home" {
            sim.tick_n(60);
            assert!(!sim.is_away("a"), "вернулись");
            assert_eq!(sim.item_at(GATE.0, GATE.1, 0), 10, "и принесли");
        }
    }
}

/// Кончился запас посреди работы — отряд поворачивает сам и отработанное тоже
/// несёт с собой.
#[test]
fn a_tired_squad_keeps_the_work_done() {
    let (mut sim, _, _) = working_raid(true, 10);
    sim.set_needs(1000, 0, 0);
    sim.set_energy("a", 1);
    sim.set_energy("b", 1000);
    sim.tick();
    let field = sim.field_now().expect("снаружи");
    assert!(field.turned, "повернули сами");
    assert_eq!(
        field.carried,
        vec![(0, 11)],
        "одиннадцать тиков из двадцати"
    );
}

/// Провальную работу бросают с пустыми лапами: доля исхода у неё нулевая.
#[test]
fn an_abandoned_failure_pays_nothing() {
    let (mut sim, near, _) = working_raid(true, 0);
    sim.world.resource_mut::<MissionRules>().0[near].danger = 100;
    sim.tick_n(10);
    let mission = sim.only_mission();
    assert_eq!(sim.field_kept(mission), vec![]);
    assert!(sim.field_now().expect("снаружи").carried.is_empty());
}

/// По частям в боевом рулсете разбирают Свалку и ангар; у обоих есть работа на
/// месте — без неё делить нечего.
#[test]
fn the_shipped_ruleset_pays_partly_for_the_junkyard_and_the_hangar() {
    let sim = Sim::new(CORE).expect("рулсет");
    let partial: Vec<bool> = ["junkyard", "hangar", "convoy", "lair", "purge"]
        .iter()
        .map(|id| {
            let at = sim.mission_index(id).expect("заказ");
            let rule = &sim.world.resource::<MissionRules>().0[at];
            assert!(!rule.partial || rule.work > 0, "{id}: делить нечего");
            rule.partial
        })
        .collect();
    assert_eq!(partial, [true, true, false, false, false]);
}

/// Снаружи коты устают по времени, и у точки невозврата отряд сам
/// поворачивает домой — раньше, чем кто-то упадёт.
#[test]
fn a_tired_squad_turns_home_by_itself() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([2, 0])));
    sim.set_energy("a", 60);
    sim.tick_until_away("a");

    let mut turned = false;
    for _ in 0..200 {
        sim.tick();
        if let Some(field) = sim.field_now()
            && field.goal == Goal::Home
        {
            assert!(field.turned, "повернул сам");
            turned = true;
            break;
        }
    }
    assert!(turned, "отряд повернул домой");
    sim.tick_n(30);
    assert!(!sim.is_away("a"), "дошли");
    assert!(sim.energy_of("a") > 0, "и никто не упал по дороге");
}

/// Голод тоже держит отряд: пустой желудок домой приносят, а не доводят.
#[test]
fn a_hungry_squad_turns_home_too() {
    let (mut sim, ..) = field_world();
    sim.set_food(500, 100, 2);
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([2, 0])));
    sim.set_fed("b", 40);
    sim.tick_until_away("b");
    sim.tick_n(40);
    let gone_home = sim.field_now().is_none_or(|f| f.goal == Goal::Home);
    assert!(gone_home, "сытости на стояние не хватило — домой");
}

/// Скорость голода — число рулсета (§12.703), и запас хода считают по нему же: иначе
/// отряд поворачивал бы поздно и приходил с пустым желудком.
#[test]
fn a_faster_hunger_turns_the_squad_home_earlier() {
    let (mut sim, ..) = field_world();
    sim.set_food(5000, 100, 2);
    sim.world.resource_mut::<FoodRules>().drain = 5;
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([2, 0])));
    sim.set_fed("b", 400);
    sim.tick_until_away("b");
    // Запас считают впритык, поэтому ноль на последних тиках законен, дольше — нет.
    let mut empty = 0;
    for _ in 0..300 {
        sim.tick();
        if !sim.is_away("b") {
            break;
        }
        empty += i32::from(sim.fed_of("b") == 0);
    }
    assert!(empty <= 2, "сытость кончилась в поле на {empty} тиков");
    assert!(!sim.is_away("b"), "отряд вернулся сам");
}

/// Ворота приказа называют, чего не хватит: дойти, сделать и вернуться —
/// тем же выражением, каким отряд поворачивает домой.
#[test]
fn the_order_gate_says_what_the_squad_lacks() {
    let (mut sim, _, far) = field_world();
    sim.set_needs(100, 0, 0);
    sim.set_food(500, 100, 2);
    sim.set_health_rules(100, 30, 0);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let mission = sim.only_mission();
    let (ok, span) = sim.field_gate(mission, far, None);
    assert_eq!(ok, "", "сил хватает");
    assert_eq!(span, 4 * PACE, "четыре шага, работы на месте нет");

    sim.set_energy("a", 30);
    assert_eq!(sim.field_gate(mission, far, None).0, "tired");
    sim.set_energy("a", 100);
    sim.set_fed("b", 20);
    assert_eq!(sim.field_gate(mission, far, None).0, "hungry");
    sim.set_fed("b", 500);
    sim.set_health("a", 20);
    assert_eq!(sim.field_gate(mission, far, None).0, "hurt");
    assert!(
        !sim.field_order(GATE.0, GATE.1, far, -1),
        "и приказ отклонён"
    );
}

/// Приказ «иди туда» отклоняется, если обратно не хватит запаса.
#[test]
fn a_field_squad_does_not_walk_past_its_reach() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let (x, y) = GATE;
    assert!(
        !sim.field_go(x, y, spot_code([20, 0])),
        "туда и обратно — 200 тиков"
    );
    assert!(sim.field_go(x, y, spot_code([3, 0])), "а сюда — можно");
}

/// Работа в поле платит платой заказа, а провал забирает всю бодрость — и
/// отряд тут же поворачивает домой.
#[test]
fn a_failed_field_order_sends_the_squad_home() {
    let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    sim.set_pace(PACE);
    sim.set_needs(100, 0, 0);
    let hard = sim.set_risky_mission(2, 10, 50, 10, &[(0, 5)]);
    let site = sim.set_site("Логово", (2, 0));
    sim.set_mission_site(hard, site);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    assert!(sim.field_order(GATE.0, GATE.1, hard, -1));
    sim.tick_n(2 * PACE as usize + 3);

    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.goal, Goal::Home, "провал — домой");
    assert!(field.carried.is_empty(), "без добычи");
    assert_eq!(sim.energy_of("a"), 0);
}

/// Полевой отряд переживает сохранение: гекс, путь, дело и ноша.
#[test]
fn a_field_squad_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let node = live.add_squad();
    assert!(live.sortie(vec![node.0, node.1], vec![], spot_code([2, 0])));
    live.tick_until_away("sp2");
    live.tick_n(3);
    let before = live.field_now().expect("снаружи");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.open_rules();
    assert_eq!(loaded.field_now(), Some(before), "то же поле");
    for _ in 0..60 {
        live.tick();
        loaded.tick();
        assert_eq!(loaded.field_now(), live.field_now(), "и дальше так же");
    }
}

/// Стоять снаружи — не работа: «Вылазка» растёт только за работу на заказе.
#[test]
fn standing_outside_does_not_train() {
    let (mut sim, near, _) = field_world();
    let raid = sim.set_skill("raid", &[100, 400]);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    sim.tick_n(200);
    assert_eq!(sim.xp_of("a", raid), 0, "стояли — опыта нет");
    assert!(sim.field_order(GATE.0, GATE.1, near, -1));
    sim.set_mission_work(near, 40);
    sim.tick_n(60);
    assert!(sim.xp_of("a", raid) > 0, "поработали — опыт есть");
}

/// Приданный кот (§12.500) идёт составом отряда, а вернувшись — снова
/// свободен: в отряд его никто не записывал.
#[test]
fn an_attached_cat_comes_home_free() {
    let (mut sim, ..) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("b");
    assert!(sim.in_squad("b"), "придан отряду");
    assert_eq!(sim.enlisted_at("b"), None, "но не зачислен");
    assert!(sim.field_home(GATE.0, GATE.1), "домой");
    sim.tick_n(20);
    assert!(!sim.is_away("b"), "вернулся");
    assert!(!sim.in_squad("b"), "свободен");
    assert_eq!(sim.enlisted_at("b"), None);
    assert_eq!(
        sim.roster_at(GATE.0, GATE.1),
        cats(&["a"]),
        "состав прежний"
    );
}

/// Свободные коты выходят наружу и без отряда (§12.523): стол держат, приказ
/// получают по нему, а вернувшись — снова свободны.
#[test]
fn free_cats_alone_go_outside_from_a_table() {
    let (mut sim, near, _) = field_world();
    assert!(sim.sortie(vec![], cats(&["a"]), -1), "без отряда");
    assert!(
        !sim.sortie(vec![], cats(&["b"]), -1),
        "стол один — второй вылазки нет"
    );
    sim.tick_until_away("a");
    let mission = sim.only_mission();
    let (x, y) = sim.world.get::<Mission>(mission).expect("вылазка").key();
    assert_eq!((x, y), GATE, "ключ — занятый стол");
    assert_eq!(sim.field_go_gate(mission, [1, 0]), "");
    assert_eq!(sim.field_gate(mission, near, None).0, "");
    assert!(
        sim.field_go(x, y, crate::hex::spot_code([1, 0])),
        "идут к гексу"
    );
    assert!(sim.field_home(x, y), "домой");
    sim.tick_n(200);
    assert!(!sim.is_away("a"), "вернулись");
    assert_eq!(sim.enlisted_at("a"), None);
    assert_eq!(sim.missions_now(), 0, "стол свободен");
}

/// Карточка «Дойти сюда» для одних свободных котов (§12.523): адрес —
/// заглушка «Окрестностей», ворота — те же, что у `sortie`.
#[test]
fn the_go_card_answers_free_cats() {
    let (mut sim, ..) = field_world();
    let at = crate::sim::NEARBY_AT;
    sim.set_go_aim(at.0, at.1, 1, 0);
    assert_eq!(sim.go_snap().expect("карточка").why, "empty");
    sim.set_nearby_pick(cats(&["a"]));
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.why, "");
    assert!(go.road > 0);
    assert!(sim.sortie(vec![], cats(&["a"]), go.code), "и пускает");
    sim.set_nearby_pick(cats(&["b"]));
    assert_eq!(sim.go_snap().expect("карточка").why, "tables");
}

/// Мир с двумя столами-шлюзами: `GATE` и `SECOND`.
const SECOND: (i32, i32) = (4, 1);

fn two_squad_world() -> (Sim, usize) {
    let (mut sim, near, _) = field_world();
    sim.force_tile(SECOND.0, SECOND.1, 1);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert!(sim.enlist("b", SECOND.0, SECOND.1));
    (sim, near)
}

/// Два отряда выходят наружу одной вылазкой (§12.523): стол один, а приказ
/// доходит по адресу любого из них.
#[test]
fn two_squads_go_outside_together() {
    let (mut sim, _) = two_squad_world();
    let cells = vec![GATE.0, GATE.1, SECOND.0, SECOND.1];
    sim.set_squad_pick(cells.clone());
    sim.set_go_aim(GATE.0, GATE.1, 1, 0);
    assert_eq!(sim.go_snap().expect("карточка").why, "");
    assert!(sim.sortie(cells, vec![], -1), "сборная");
    assert_eq!(sim.missions_now(), 1, "вылазка одна");
    sim.tick_until_away("a");
    sim.tick_until_away("b");
    let code = crate::hex::spot_code([1, 0]);
    assert!(sim.field_go(SECOND.0, SECOND.1, code), "по второму отряду");
    assert!(sim.field_home(GATE.0, GATE.1), "и по ведущему");
    sim.tick_n(200);
    assert!(!sim.is_away("a") && !sim.is_away("b"), "дома оба");
    assert_eq!(sim.roster_at(SECOND.0, SECOND.1), cats(&["b"]));
}

/// Группу с обязанностями берут и в сборную (§12.686), а чужих котов обязанности не
/// уводят: дошли — стоят и ждут приказа.
#[test]
fn a_ruled_squad_goes_outside_with_others() {
    let (mut sim, near) = two_squad_world();
    assert!(sim.set_auto_raid(near as i32, SECOND.0, SECOND.1));
    let cells = vec![GATE.0, GATE.1, SECOND.0, SECOND.1];
    assert!(sim.sortie(cells, vec![], spot_code([1, 0])));
    assert_eq!(sim.missions_now(), 1);
    sim.tick_until_away("a");
    sim.tick_until_away("b");
    sim.tick_n(60);
    assert!(sim.is_away("a") && sim.is_away("b"));
    assert_eq!(sim.field_now().expect("снаружи").at, [1, 0]);
}

/// Сборная на обычной вылазке получает полевые приказы (§12.523).
#[test]
fn a_mixed_raid_takes_field_orders() {
    let (mut sim, near) = two_squad_world();
    let cells = vec![GATE.0, GATE.1, SECOND.0, SECOND.1];
    assert!(sim.launch_nodes(near, cells, vec![], -1), "сборная ушла");
    sim.tick_until_away("a");
    sim.tick_until_away("b");
    let mission = sim.only_mission();
    assert_eq!(sim.field_go_gate(mission, [1, 0]), "");
    assert!(sim.field_home(GATE.0, GATE.1), "«Домой»");
}

/// Свободные коты на обычной вылазке из-за стола — тоже (§12.523).
#[test]
fn a_raid_of_free_cats_takes_field_orders() {
    let (mut sim, near, _) = field_world();
    assert!(
        sim.launch_nodes(near, vec![], cats(&["a", "b"]), -1),
        "ушли"
    );
    sim.tick_until_away("a");
    let mission = sim.only_mission();
    assert_eq!(sim.field_go_gate(mission, [1, 0]), "");
}

/// Отряд с приданным котом на обычной вылазке приказ получает: поле — у
/// отряда, приданные идут с ним.
#[test]
fn a_squad_with_an_attached_cat_takes_field_orders() {
    let (mut sim, near, _) = field_world();
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert!(sim.launch_nodes(near, vec![GATE.0, GATE.1], cats(&["b"]), -1));
    sim.tick_until_away("b");
    let mission = sim.only_mission();
    assert_eq!(sim.field_go_gate(mission, [1, 0]), "");
}

#[test]
#[ignore]
fn dump_field_demo_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let _ = live.add_squad();
    let inspect = live.mission_index("inspect").expect("осмотр входа");
    live.world.resource_mut::<Raids>().0.push(inspect);
    live.set_fame(100);
    live.tick_n(5);
    let json = live.save().expect("снимок");
    std::fs::write(std::env::var("DUMP").expect("DUMP"), json).expect("запись");
}

/// Карточка заказа называет, кто из отряда не тянет и насколько (§12.498):
/// тот же `field_gap`, каким ворота отказали, — поимённо и долей шкалы.
#[test]
fn the_order_gate_names_who_falls_short() {
    let (mut sim, _, far) = field_world();
    sim.set_needs(100, 0, 0);
    sim.set_food(500, 100, 2);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let mission = sim.only_mission();
    let (why, _, shorts, _) = sim.field_gate_full(mission, far, None);
    assert_eq!(why, "");
    assert!(shorts.is_empty(), "хватает всем — строки нет");

    sim.set_energy("a", 1);
    sim.set_fed("b", 1);
    let (why, _, shorts, _) = sim.field_gate_full(mission, far, None);
    assert_eq!(why, "tired", "тег — первого по id, как и раньше");
    let named: Vec<(&str, &str)> = shorts
        .iter()
        .map(|s| (s.unit.as_str(), s.why.as_str()))
        .collect();
    assert_eq!(named, [("a", "tired"), ("b", "hungry")]);
    assert!(shorts.iter().all(|s| s.pct > 0 && s.pct <= 100));
}

/// Прогноз полевого приказа считается **от гекса, где отряд стоит**
/// (§12.508): с ближнего участка до дальнего два шага, а не четыре от базы, и
/// дорога домой — своим слагаемым. Исход — по составу снаружи.
#[test]
fn the_field_forecast_counts_the_road_from_where_the_squad_stands() {
    let (mut sim, near, far) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let mission = sim.only_mission();

    let field = sim.field_now().expect("снаружи");
    let from_home = sim
        .field_forecast(mission, &field, far, None)
        .expect("прогноз");
    assert_eq!(from_home.road, 4 * PACE, "с порога — четыре шага");
    assert_eq!(from_home.back, 4 * PACE);

    let (x, y) = GATE;
    assert!(sim.field_order(x, y, near, -1));
    sim.tick_n(60);
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.at, [2, 0], "стоит на ближнем");

    let here = sim
        .field_forecast(mission, &field, near, None)
        .expect("прогноз");
    assert_eq!(here.road, 0, "ближний — прямо здесь");
    let next = sim
        .field_forecast(mission, &field, far, None)
        .expect("прогноз");
    assert_eq!(next.road, 2 * PACE, "до дальнего — два шага отсюда");
    assert_eq!(next.back, 4 * PACE, "а домой от дальнего — четыре");
    assert_eq!(next.force, 2, "сила — двое снаружи");
    assert_eq!(next.share, 100, "заказ без опасности — вся добыча");
    assert!(
        next.road_toll < from_home.road_toll,
        "и дорога дешевле: {} против {}",
        next.road_toll,
        from_home.road_toll
    );
}

/// Провал прогноз называет тем же `outcome`, каким его посчитает конец работы
/// (§12.508, инвариант 14): обещанный провал и случается.
#[test]
fn the_field_forecast_names_the_failure_it_will_be() {
    let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    sim.set_pace(PACE);
    sim.set_needs(100, 0, 0);
    let hard = sim.set_risky_mission(2, 10, 50, 10, &[(0, 5)]);
    let site = sim.set_site("Логово", (2, 0));
    sim.set_mission_site(hard, site);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");

    let mission = sim.only_mission();
    let field = sim.field_now().expect("снаружи");
    let cast = sim
        .field_forecast(mission, &field, hard, None)
        .expect("прогноз");
    assert!(cast.failed, "сила 2 против 50 — провал");
    assert_eq!(cast.danger, 50);

    assert!(sim.field_order(GATE.0, GATE.1, hard, -1));
    sim.tick_n(2 * PACE as usize + 3);
    assert_eq!(
        sim.field_now().expect("снаружи").goal,
        Goal::Home,
        "и он случился"
    );
}

/// Карточка «Дойти сюда» с базы (§12.509): дорога туда и домой от гекса
/// базы, а «простоит» — ровно столько, сколько отряд и правда простоит на
/// месте до автоповорота: одно выражение `field_lack` на прогноз и на поворот.
#[test]
fn the_go_card_stands_as_long_as_the_squad_will() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    sim.set_nearby_pick(cats(&["b"]));
    sim.set_go_aim(GATE.0, GATE.1, 3, 0);
    let go = sim.go_snap().expect("карточка");
    assert!(!go.field, "отряд дома");
    assert_eq!(go.why, "", "можно");
    assert_eq!((go.road, go.back), (3 * PACE, 3 * PACE));
    assert_eq!(go.code, spot_code([3, 0]));
    assert!(
        go.stay > 0 && go.stay < 100,
        "простоит конечное время: {}",
        go.stay
    );

    assert!(
        sim.sortie(vec![GATE.0, GATE.1], cats(&["b"]), go.code),
        "вышли"
    );
    sim.tick_until_away("a");
    // С базы это оценка: к шлюзу коты идут по базе и тратят бодрость. На тике
    // ухода прогноз считается уже от гекса базы снаружи — и совпадает.
    let out = sim.go_snap().expect("карточка снаружи");
    assert!(out.field, "уже снаружи");
    assert!(
        out.stay <= go.stay && out.stay + 10 >= go.stay,
        "оценка с базы близка"
    );
    let mut stood = 0;
    for _ in 0..400 {
        sim.tick();
        let field = sim.field_now().expect("снаружи");
        if field.goal == Goal::Home {
            assert!(field.turned, "повернули сами");
            break;
        }
        if field.route.is_empty() && field.at == [3, 0] {
            stood += 1;
        }
    }
    assert!(
        (stood - out.stay).abs() <= 1,
        "простояли {stood}, прогноз {}",
        out.stay
    );
}

/// Добычу отряда снаружи прогноз считает по тем, кто снаружи (§12.588): прибор
/// сбора ушёл с `a`, и образцы ему обещаны — ровно те, что он потом несёт.
#[test]
fn the_field_forecast_counts_the_collector_it_took_along() {
    for with in [false, true] {
        let (mut sim, near, _) = field_world();
        sim.set_item_traits(0, 0, false, true);
        sim.set_item_traits(1, 10, false, false);
        if with {
            sim.put_gear("a", &[1]);
        }
        sim.set_squad_range(near, 1, 1);
        assert!(sim.go_out(GATE, &["a"], -1));
        sim.tick_until_away("a");
        let mission = sim.only_mission();
        let field = sim.field_now().expect("снаружи");
        let cast = sim
            .field_forecast(mission, &field, near, None)
            .expect("прогноз");
        let expected = if with { 5 } else { 0 };
        assert_eq!(cast.loot, [(0, expected)], "с прибором: {with}");
        assert_eq!(cast.samples > 0, with);
        assert_eq!(cast.share, 100);

        assert!(sim.field_order(GATE.0, GATE.1, near, -1));
        for _ in 0..100 {
            sim.tick();
            if sim.field_now().is_some_and(|f| !f.carried.is_empty()) {
                break;
            }
        }
        let carried: i32 = sim
            .field_now()
            .map_or(0, |f| f.carried.iter().map(|c| c.1).sum());
        assert_eq!(carried, expected, "обещанное и принесли");
    }
}

/// Досягаемые гексы (§12.586) — один вопрос для отряда дома и снаружи: в
/// набор входят ровно те, на которые пускает карточка «Дойти сюда».
#[test]
fn the_reach_agrees_with_the_go_card_at_home_and_outside() {
    let (mut sim, ..) = field_world();
    sim.set_needs(60, 0, 0);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    sim.set_nearby_pick(cats(&["b"]));
    let agrees = |sim: &mut Sim| {
        sim.set_go_aim(GATE.0, GATE.1, i32::MIN, 0);
        assert!(sim.go_snap().is_none(), "гекс не выбран — карточки нет");
        let reach = sim.go_reach();
        for q in -9..=9 {
            sim.set_go_aim(GATE.0, GATE.1, q, 0);
            let go = sim.go_snap().expect("карточка");
            if go.home || go.here {
                continue;
            }
            let lit = reach
                .iter()
                .any(|&(at, code)| at == [q, 0] && code == go.code);
            assert_eq!(lit, go.why.is_empty(), "гекс {q}: {}", go.why);
        }
        reach.len()
    };
    let home = agrees(&mut sim);
    assert!(home > 0, "дома гексы есть, хоть никто ещё не вышел");
    assert!(home < crate::hex::board([0, 0]).len() - 1, "и не вся карта");

    assert!(sim.sortie(vec![GATE.0, GATE.1], cats(&["b"]), spot_code([2, 0])));
    sim.set_go_aim(GATE.0, GATE.1, i32::MIN, 0);
    assert!(!sim.is_away("a"), "ещё рассаживаются");
    assert_eq!(
        sim.go_reach().len(),
        home,
        "подсветка та же, что до приказа"
    );
    sim.set_go_aim(GATE.0, GATE.1, 2, 0);
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.why, "same", "сюда он уже и собирается");
    assert_eq!(go.crew, ["a", "b"], "и видно, кто идёт");
    sim.tick_until_away("a");
    sim.tick_n(3 * PACE as usize);
    assert!(agrees(&mut sim) > 0, "снаружи — тем же набором");
}

/// Отряд дома (§12.514): кому не хватит запаса сейчас, сперва выспится —
/// карточка называет его и считает «простоит» по полной бодрости; а гекс, до
/// которого не хватит и выспавшись, гаснет с причиной поимённо, и выход на
/// него отклоняется — тем же `go_plan`.
#[test]
fn the_go_card_names_who_cannot_make_it() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    sim.set_nearby_pick(cats(&["b"]));
    sim.set_energy("a", 30);
    sim.set_go_aim(GATE.0, GATE.1, 5, 0);
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.why, "", "выспавшись, дойдёт");
    assert_eq!(go.sleeps, ["a"], "сперва выспится a");
    assert_eq!(go.stay, 50, "простоит по полной бодрости");

    sim.set_go_aim(GATE.0, GATE.1, 11, 0);
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.why, "tired");
    let names: Vec<&str> = go.shorts.iter().map(|s| s.unit.as_str()).collect();
    assert_eq!(names, ["a", "b"], "не дотянут и выспавшись");
    assert!(
        !sim.sortie(vec![GATE.0, GATE.1], cats(&["b"]), go.code),
        "и выход отклонён"
    );
    assert!(
        sim.sortie(vec![GATE.0, GATE.1], cats(&["b"]), spot_code([5, 0])),
        "а куда хватит выспавшись — можно"
    );
}

/// Пунктир «Дойти сюда» (§12.511) — тот самый путь, которым отряд пойдёт:
/// гекс за гексом от базы, а снаружи — от гекса, где он стоит.
#[test]
fn the_go_card_draws_the_road_the_squad_will_walk() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    sim.set_nearby_pick(cats(&["b"]));
    sim.set_go_aim(GATE.0, GATE.1, 3, -2);
    let go = sim.go_snap().expect("карточка");
    assert_eq!(go.route.first(), Some(&[0, 0]), "от базы");
    assert_eq!(go.route.last(), Some(&[3, -2]), "до цели");
    assert_eq!(go.route.len(), 4, "гекс за гексом");

    assert!(sim.sortie(vec![GATE.0, GATE.1], cats(&["b"]), go.code));
    sim.tick_until_away("a");
    let field = sim.field_now().expect("снаружи");
    let walked: Vec<[i32; 2]> = std::iter::once(field.at)
        .chain(field.route.iter().copied())
        .collect();
    assert_eq!(walked, go.route, "пошли ровно по пунктиру");

    sim.tick_n(PACE as usize);
    sim.set_go_aim(GATE.0, GATE.1, 0, 0);
    let back = sim.go_snap().expect("карточка снаружи");
    assert_eq!(
        back.route.first(),
        Some(&sim.field_now().expect("снаружи").at),
        "снаружи — от своего гекса"
    );
}

/// До задания — та же дорога, что до гекса (§12.581): пунктир отряда снаружи
/// ведёт от него самого, и приказ «выполнить» идёт ровно по нему.
#[test]
fn the_go_card_draws_the_road_to_an_order_from_outside() {
    let (mut sim, _, far) = field_world();
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([1, 2])));
    sim.tick_until_away("a");
    // Полтора шага: отряд стоит на ребре между гексами.
    sim.tick_n(PACE as usize + PACE as usize / 2);
    sim.set_go_aim(GATE.0, GATE.1, 4, 0);
    let go = sim.go_snap().expect("карточка");
    assert!(go.field);
    assert_ne!(go.route.first(), Some(&[0, 0]), "не от базы");
    assert_eq!(go.route.last(), Some(&[4, 0]), "до места");

    assert!(sim.field_order(GATE.0, GATE.1, far, -1));
    let field = sim.field_now().expect("снаружи");
    let walked: Vec<[i32; 2]> = std::iter::once(field.at)
        .chain(field.route.iter().copied())
        .collect();
    assert_eq!(walked, go.route, "пошли ровно по пунктиру");
}

/// Отряд снаружи (§12.509): дорога — от его гекса, гекс базы — «Домой», а
/// свой гекс — «уже здесь».
#[test]
fn the_go_card_of_a_field_squad_starts_where_it_stands() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([2, 0])));
    sim.tick_until_away("a");
    sim.tick_n(3 * PACE as usize);
    assert_eq!(sim.field_now().expect("снаружи").at, [2, 0]);

    sim.set_go_aim(GATE.0, GATE.1, 4, 0);
    let go = sim.go_snap().expect("карточка");
    assert!(go.field && !go.home && !go.here);
    assert_eq!(go.why, "");
    assert_eq!((go.road, go.back), (2 * PACE, 4 * PACE), "от гекса отряда");

    sim.set_go_aim(GATE.0, GATE.1, 0, 0);
    let go = sim.go_snap().expect("карточка");
    assert!(go.home, "гекс базы — домой");
    assert_eq!((go.why.as_str(), go.road), ("", 2 * PACE));

    sim.set_go_aim(GATE.0, GATE.1, 2, 0);
    assert_eq!(sim.go_snap().expect("карточка").why, "here");
}

/// Ворота «иди сюда» и автоповорот считают одну и ту же дорогу домой — от
/// точки, где отряд стоит, без шага запаса (§12.514): пускают ровно туда, откуда
/// хватит вернуться, и пущенный туда отряд доходит, не повернув.
#[test]
fn a_field_squad_goes_exactly_as_far_as_it_can_come_back() {
    let (mut sim, ..) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    // Туда и обратно на 4 гекса — 40 тиков ходьбы.
    sim.set_energy("a", 39);
    sim.set_energy("b", 100);
    assert!(
        !sim.field_go(GATE.0, GATE.1, spot_code([4, 0])),
        "на тик не хватает"
    );
    sim.set_energy("a", 40);
    assert!(
        sim.field_go(GATE.0, GATE.1, spot_code([4, 0])),
        "хватает впритык — можно"
    );
    for _ in 0..4 * PACE {
        sim.tick();
        assert!(
            !sim.field_now().expect("снаружи").turned,
            "не повернул по дороге"
        );
    }
    let field = sim.field_now().expect("снаружи");
    assert_eq!((field.at, field.moving()), ([4, 0], false), "дошёл");
}

/// Приказ посреди шага не переставляет отряд в центр гекса (§12.514): вперёд
/// он дошагивает начатое, назад — идёт пройденную часть.
#[test]
fn an_order_mid_step_starts_where_the_squad_is() {
    let (mut sim, ..) = field_world();
    sim.set_needs(1000, 0, 0);
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    assert!(sim.field_go(GATE.0, GATE.1, spot_code([4, 0])));
    sim.tick_n(2);
    let field = sim.field_now().expect("снаружи");
    assert_eq!((field.at, field.route[0]), ([0, 0], [1, 0]));
    let left = field.step;
    let len = PACE * STRIDE;
    assert_eq!(left, len - 2 * STRIDE, "прошли два тика шага");

    // Дальше по ходу — дошагивает с того же места.
    assert!(sim.field_go(GATE.0, GATE.1, spot_code([3, 0])));
    let field = sim.field_now().expect("снаружи");
    assert_eq!(
        (field.at, field.route[0], field.step),
        ([0, 0], [1, 0], left)
    );

    // Назад — пройденную часть: числится в гексе, куда шёл, и идёт обратно.
    assert!(sim.field_go(GATE.0, GATE.1, spot_code([-2, 0])));
    let field = sim.field_now().expect("снаружи");
    assert_eq!(field.at, [1, 0]);
    assert_eq!(field.route, vec![[0, 0], [-1, 0], [-2, 0]]);
    assert_eq!(field.step, 2 * STRIDE, "назад ровно два тика");
    sim.tick_n(2);
    assert_eq!(
        sim.field_now().expect("снаружи").at,
        [0, 0],
        "вернулся за два тика"
    );
}

/// «Знание троп» ускоряет полевой отряд так же, как режет дорогу вылазке с
/// базы (§12.514): тропы знает кот, а не заказ.
#[test]
fn trails_speed_up_a_field_squad() {
    let walk = |trails: bool| {
        let (mut sim, ..) = field_world();
        sim.set_needs(1000, 0, 0);
        if trails {
            sim.set_perk_road("trails", 50);
            sim.set_perks("b", &["trails"]);
        }
        assert!(sim.go_out(GATE, &["a", "b"], spot_code([4, 0])));
        sim.tick_until_away("a");
        let mut ticks = 0;
        while sim.field_now().expect("снаружи").moving() {
            sim.tick();
            ticks += 1;
        }
        ticks
    };
    assert_eq!(walk(false), 4 * PACE);
    assert_eq!(walk(true), 2 * PACE, "по тропам вдвое быстрее");
}

/// Радист у рации режет дорогу и полевому отряду (§12.514), как вылазке с
/// базы (§12.277): лишние тики пути проходятся даром.
#[test]
fn comms_speed_up_a_field_squad() {
    let walk = |power: i32| {
        let mut sim = sim_from(&["########", "#a...bc#", "#......#", "########"]);
        sim.set_gate(1, true);
        sim.force_tile(GATE.0, GATE.1, 1);
        sim.set_relay(3, true);
        sim.set_comms(3, power);
        sim.force_tile(1, 2, 3);
        sim.set_pace(PACE);
        assert!(sim.go_out(GATE, &["a", "b"], spot_code([4, 0])));
        sim.tick_until_away("a");
        let mut ticks = 0;
        while sim.field_now().expect("снаружи").moving() {
            sim.tick();
            ticks += 1;
        }
        ticks
    };
    let plain = walk(0);
    assert_eq!(plain, 4 * PACE);
    assert!(walk(4) < plain, "с дежурным быстрее");
}

// --- «выполни и вернись» (§12.530) ----------------------------------------------

/// Сколько тиков отряд `a` проводит снаружи и что обещал срок на уходе.
fn trip(sim: &mut Sim, def: usize) -> (i32, i32) {
    assert!(sim.launch(def, cats(&["a", "b"])));
    sim.tick_until_away("a");
    let span = sim.mission_span().expect("ушли");
    assert_eq!(sim.mission_left(), Some(span), "на уходе впереди весь срок");
    let mut ticks = 0;
    while sim.is_away("a") {
        sim.tick();
        ticks += 1;
        assert!(ticks < 1000, "не вернулись");
        if let Some(left) = sim.mission_left() {
            assert_eq!(left, span - ticks, "остаток убывает по тику");
        }
    }
    (ticks, span)
}

/// Прогноз срока и сам поход — одно число: и по гексам, и с подходом за
/// участком, и у порога, и с тропами, у которых половина дороги не целая.
#[test]
fn a_raid_takes_exactly_its_forecast() {
    for (travel, work, at, cut) in [
        (20, 0, (2, 0), 0),
        (20, 7, (2, 0), 30),
        (50, 9, (2, 0), 0),
        (50, 9, (2, 0), 25),
        (30, 4, (0, 0), 0),
        (0, 6, (0, 0), 0),
    ] {
        let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
        sim.set_gate(1, true);
        sim.force_tile(GATE.0, GATE.1, 1);
        sim.set_pace(PACE);
        let def = sim.set_mission(2, travel, &[(0, 5)]);
        sim.set_mission_work(def, work);
        let site = sim.set_site("Место", at);
        sim.set_mission_site(def, site);
        if cut > 0 {
            sim.set_perk_road("trails", cut);
            sim.set_perks("a", &["trails"]);
        }
        let case = format!("дорога {travel}, работа {work}, гекс {at:?}, тропы {cut}");
        let forecast = {
            let traits = Crew {
                road_cut: cut,
                ..Crew::default()
            };
            let rules = sim.world.resource::<MissionRules>();
            crate::missions::duration(&rules.0[def], 2, traits)
        };
        let (ticks, span) = trip(&mut sim, def);
        assert_eq!(span, forecast, "срок на уходе — прогноз: {case}");
        // Без дороги исход и порог — один тик, и в шлюз отряд входит следующим
        // (§12.379).
        let door = i32::from(travel == 0);
        assert_eq!(ticks, span + door, "и поход идёт ровно столько: {case}");
        assert_eq!(sim.item_total(0), 5, "добыча дома: {case}");
    }
}

/// Вылазка с базы держит заказ до возвращения и домой идёт сама, а приказ
/// снаружи отпускает его на месте.
#[test]
fn a_raid_comes_home_by_itself() {
    let (mut sim, near, _) = field_world();
    assert!(sim.launch(near, cats(&["a", "b"])));
    sim.tick_until_away("a");
    assert!(sim.field_now().expect("снаружи").back);
    while sim.mission_phase() != Some("back") {
        sim.tick();
    }
    let mission = sim.only_mission();
    let def = sim.world.get::<Mission>(mission).map(|m| m.def);
    assert_eq!(def, Some(near), "заказ за отрядом, пока идёт домой");
    assert_eq!(sim.field_now().expect("снаружи").carried, [(0, 5)]);
}

/// Голод вылазку с базы не разворачивает (§12.530): иначе база без еды не
/// смогла бы за едой сходить.
#[test]
fn hunger_does_not_turn_a_raid_back() {
    let (mut sim, near, _) = field_world();
    sim.set_food(500, 100, 2);
    sim.set_fed("a", 1);
    sim.set_fed("b", 1);
    assert!(sim.launch(near, cats(&["a", "b"])));
    sim.tick_until_away("a");
    sim.tick_n(60);
    assert!(!sim.is_away("a"));
    assert_eq!(sim.item_total(0), 5, "сходили и принесли");
}

/// Кончились силы — вылазка с базы бросает заказ и поворачивает, как любой
/// отряд снаружи.
#[test]
fn an_exhausted_raid_turns_back() {
    let (mut sim, near, _) = field_world();
    sim.set_needs(100, 0, 0);
    sim.set_mission_work(near, 200);
    assert!(sim.launch(near, cats(&["a", "b"])));
    sim.tick_until_away("a");
    sim.tick_n(3);
    sim.set_energy("a", 5);
    sim.tick_n(2);
    let field = sim.field_now().expect("снаружи");
    assert!(field.turned && field.goal == Goal::Home, "{field:?}");
}

/// Снимок посреди подхода к месту заказа (§12.530): поход идёт дальше так же.
#[test]
fn a_raid_survives_a_save_on_its_way() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let def = live.mission_index("scavenge").expect("заказ");
    assert!(live.scavenge(def, vec!["sp2".into()], -1));
    live.tick_until_away("sp2");
    live.tick_n(3);
    let before = live.field_now().expect("снаружи");
    assert!(before.off > 0 && before.back, "на подходе: {before:?}");
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.open_rules();
    for _ in 0..150 {
        assert_eq!(loaded.field_now(), live.field_now());
        live.tick();
        loaded.tick();
    }
}

/// Отряд, который ещё не вышел, принимает другой приказ (§12.596): прежняя
/// заявка снята, новая собрана теми же котами, и брифинг идёт с начала.
#[test]
fn a_gathering_squad_takes_a_new_order_and_briefs_again() {
    let (mut sim, near, far) = field_world();
    sim.set_brief(1, 10);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert!(sim.launch_nodes(near, vec![GATE.0, GATE.1], cats(&["b"]), -1));
    let brief = |sim: &mut Sim| {
        let e = sim.only_mission();
        sim.world.get::<Mission>(e).expect("вылазка").brief
    };
    let mut left = 100;
    while brief(&mut sim) < 5 {
        sim.tick_n(1);
        left -= 1;
        assert!(left > 0, "брифинг не начался");
    }
    let table = {
        let e = sim.only_mission();
        sim.world.get::<Mission>(e).expect("вылазка").node
    };
    assert!(
        !sim.field_order(GATE.0, GATE.1, near, -1),
        "тот же заказ сборы не сбивает"
    );
    assert_eq!(brief(&mut sim), 5);

    assert!(sim.field_order(GATE.0, GATE.1, far, -1), "другой заказ");
    let e = sim.only_mission();
    let m = sim.world.get::<Mission>(e).expect("вылазка");
    assert_eq!((m.def, m.node), (far, table), "за тем же столом");
    assert!(m.brief <= 1, "брифинг сначала");
    assert_eq!(sim.crew_of(e).len(), 2, "оба кота на месте");

    assert!(sim.field_go(GATE.0, GATE.1, spot_code([2, 0])), "и на гекс");
    assert!(
        !sim.field_go(GATE.0, GATE.1, spot_code([2, 0])),
        "туда уже собираются"
    );
    assert!(brief(&mut sim) <= 1);
    sim.tick_until_away("a");
    assert!(sim.is_away("b"), "ушли вместе");
    assert_eq!(sim.missions_now(), 1);
}

/// Группа `a` на брифинге к ближнему заказу, `b` свободен.
fn briefed_group() -> (Sim, usize, (i32, i32)) {
    let (mut sim, near, _) = field_world();
    sim.set_brief(1, 10);
    let key = sim.new_squad_of(cats(&["a"]));
    let key = (key[0], key[1]);
    assert!(sim.launch_nodes(near, vec![key.0, key.1], Vec::new(), -1));
    brief_on(&mut sim);
    (sim, near, key)
}

/// Дождаться середины брифинга единственной вылазки.
fn brief_on(sim: &mut Sim) {
    for _ in 0..100 {
        if the_trip(sim).brief >= 5 {
            return;
        }
        sim.tick_n(1);
    }
    panic!("брифинг не начался");
}

fn the_trip(sim: &mut Sim) -> &Mission {
    let e = sim.only_mission();
    sim.world.get::<Mission>(e).expect("вылазка")
}

/// Кот, зачисленный в группу на брифинге, едет с ней (§12.694): заказ и стол
/// прежние, брифинг с начала. Вычеркнули — то же без него.
#[test]
fn a_changed_group_briefs_again_for_the_same_order() {
    let (mut sim, near, key) = briefed_group();
    let table = the_trip(&mut sim).node;

    assert!(sim.enlist("b", key.0, key.1));
    let m = the_trip(&mut sim);
    assert_eq!((m.def, m.node, m.crew), (near, table, Some(key)));
    assert!(m.brief <= 1, "брифинг сначала");
    let e = sim.only_mission();
    assert_eq!(sim.crew_of(e).len(), 2, "новичок идёт");

    brief_on(&mut sim);
    let before = the_trip(&mut sim).brief;
    assert!(sim.enlist("b", key.0, key.1), "он и так здесь");
    assert_eq!(the_trip(&mut sim).brief, before, "сборы не сбиты");

    assert!(sim.dismiss("b"));
    let m = the_trip(&mut sim);
    assert_eq!((m.def, m.node, m.crew), (near, table, Some(key)));
    assert!(m.brief <= 1, "и снова сначала");
    sim.tick_until_away("a");
    assert!(!sim.is_away("b"), "вычеркнутый дома");
}

/// Вычеркнули последнего — ехать некому, заявка снята и стол свободен.
#[test]
fn dismissing_the_last_cat_cancels_the_gathering() {
    let (mut sim, near, key) = briefed_group();
    assert!(sim.dismiss("a"));
    assert_eq!(sim.missions_now(), 0);
    assert!(sim.enlist("b", key.0, key.1));
    assert!(sim.launch_nodes(near, vec![key.0, key.1], Vec::new(), -1));
}

/// Перевод из собирающейся группы в другую снимает кота с её вылазки.
#[test]
fn a_transferred_cat_leaves_the_gathering() {
    let (mut sim, near, key) = briefed_group();
    assert!(sim.enlist("b", key.0, key.1));
    let other = sim.new_squad();
    assert!(sim.enlist("b", other[0], other[1]));
    let e = sim.only_mission();
    assert_eq!(the_trip(&mut sim).def, near);
    assert_eq!(sim.crew_of(e).len(), 1);
    assert_eq!(sim.enlisted_at("b"), Some((other[0], other[1])));
}

/// Поездка без заказа сохраняет гекс, поездка по обязанностям — свою отметку.
#[test]
fn a_changed_group_keeps_its_hex_and_its_duty() {
    let (mut sim, _, key) = briefed_group();
    assert!(sim.field_go(key.0, key.1, spot_code([2, 0])));
    let e = sim.only_mission();
    sim.world.get_mut::<Mission>(e).expect("вылазка").sure = true;
    assert!(sim.enlist("b", key.0, key.1));
    let m = the_trip(&mut sim);
    assert_eq!(m.heading(), Some([2, 0]));
    assert!(m.sure, "едет по обязанностям");
    let e = sim.only_mission();
    assert_eq!(sim.crew_of(e).len(), 2);
}

/// Новичок, которому заказ не по силам, сборов не срывает: он в группе, но дома.
#[test]
fn a_newcomer_who_cannot_go_stays_home() {
    let (mut sim, near, key) = briefed_group();
    let shut = &mut sim.world.resource_mut::<MissionRules>().0[near];
    shut.requires = 99;
    let e = sim.only_mission();
    assert!(sim.enlist("b", key.0, key.1));
    assert_eq!(sim.only_mission(), e, "вылазка прежняя");
    assert_eq!(sim.crew_of(e).len(), 1);
    assert_eq!(sim.enlisted_at("b"), Some(key));
    sim.tick_until_away("a");
    assert!(!sim.is_away("b"));
}

/// Новый приказ невозможен — прежний остаётся, и отряд уходит по нему.
#[test]
fn a_refused_new_order_keeps_the_old_one() {
    let (mut sim, near, far) = field_world();
    sim.set_needs(100, 0, 0);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert!(sim.launch_nodes(near, vec![GATE.0, GATE.1], Vec::new(), -1));
    let e = sim.only_mission();
    assert!(!sim.field_go(GATE.0, GATE.1, spot_code([90, 0])), "далеко");
    assert!(
        !sim.reassign(e, |_, _, _, _| false),
        "отказ самой заявки тоже"
    );
    assert_eq!(sim.only_mission(), e);
    assert_eq!(sim.world.get::<Mission>(e).expect("вылазка").def, near);
    sim.tick_until_away("a");
    assert!(sim.mission_of(far).is_none());
}

/// Ворота и команда сходятся по каждому заказу, пока отряд дома: что карточка
/// обещает, то заявка берёт.
#[test]
fn the_home_gate_agrees_with_the_order() {
    for order in 0..3 {
        let (mut sim, near, far) = field_world();
        let shut = sim.set_mission(2, 10, &[(0, 1)]);
        sim.world.resource_mut::<MissionRules>().0[shut].requires = 99;
        assert!(sim.enlist("a", GATE.0, GATE.1));
        assert!(sim.launch_nodes(near, vec![GATE.0, GATE.1], Vec::new(), -1));
        let e = sim.only_mission();
        let def = [near, far, shut][order];
        let open = sim.field_gate(e, def, None).0.is_empty();
        assert_eq!(open, def == far);
        assert_eq!(sim.field_order(GATE.0, GATE.1, def, -1), open);
    }
}

/// За край карты отряд не выходит (§12.597): ни с базы, ни переходами снаружи,
/// сколько бы запаса у него ни было.
#[test]
fn a_squad_stays_on_the_board() {
    use crate::hex::on_board;
    let (mut sim, ..) = field_world();
    assert!(sim.enlist("a", GATE.0, GATE.1));
    let sortie = |sim: &mut Sim, q| sim.sortie(vec![GATE.0, GATE.1], Vec::new(), spot_code([q, 0]));
    assert!(!sortie(&mut sim, -23), "за край с базы");
    assert!(sortie(&mut sim, -22), "на самый край — можно");
    sim.tick_until_away("a");
    sim.tick_n(22 * PACE as usize + 5);
    assert_eq!(sim.field_now().expect("снаружи").at, [-22, 0]);

    assert!(!sim.field_go(GATE.0, GATE.1, spot_code([-23, 0])));
    sim.set_go_aim(GATE.0, GATE.1, -23, 0);
    assert_eq!(sim.go_snap().expect("карточка").why, "edge");
    let reach = sim.go_reach();
    assert!(!reach.is_empty());
    assert!(reach.iter().all(|&(at, _)| on_board([0, 0], at)));
}

/// Прямая между гексами карты с карты не сходит: отряд не идёт по пустоте.
#[test]
fn a_line_between_board_hexes_stays_on_the_board() {
    use crate::hex::{board, hex_line, on_board};
    let all = board([0, 0]);
    let rim: Vec<_> = all
        .iter()
        .copied()
        .filter(|h| {
            crate::hex::HEX_DIRS
                .iter()
                .any(|d| !on_board([0, 0], [h[0] + d[0], h[1] + d[1]]))
        })
        .collect();
    for &a in &rim {
        for &b in &rim {
            assert!(
                hex_line(a, b).into_iter().all(|h| on_board([0, 0], h)),
                "{a:?} — {b:?}"
            );
        }
    }
}

/// Всё, что стоит на карте в боевом рулсете, стоит не за её краем.
#[test]
fn the_shipped_ruleset_keeps_every_place_on_the_board() {
    let rs = super::sites::shipped();
    let home = rs.outskirts.home;
    let places = rs
        .sites
        .iter()
        .flat_map(|s| std::iter::once(s.at).chain(s.road.iter().copied()))
        .chain(rs.places.iter().flat_map(|p| p.spots.iter().copied()));
    for at in places {
        assert!(crate::hex::on_board(home, at), "{at:?} за краем");
    }
}

/// Мир с участком-дорогой: гекс `(2, 0)` и три гекса за ним; работа — вся в пути,
/// как у «Сопровождения каравана».
fn road_world() -> (Sim, usize) {
    let (mut sim, near, _) = field_world();
    {
        let mut sites = sim.world.resource_mut::<SiteRules>();
        sites.0[0].road = vec![[3, 0], [3, 1], [3, 2]];
        let mut rules = sim.world.resource_mut::<MissionRules>();
        // Туда пять гексов, домой от конца дороги `(3, 2)` — тоже пять, а от
        // начала было бы два: конец в стороне, и путь домой мимо начала.
        rules.0[near].travel = 2 * 5 * PACE;
        rules.0[near].work = 0;
    }
    (sim, near)
}

/// Путь отряда на карте за тик не прыгает и доходит до конца дороги; гексы в нём
/// соседние.
fn follow(sim: &mut Sim, ticks: usize) {
    let at = |sim: &mut Sim| {
        let t = sim.mission_trail()?;
        assert!(
            t.hexes
                .windows(2)
                .all(|w| crate::hex::hex_adjacent(w[0], w[1]))
        );
        let a = t.hexes[0].map(f64::from);
        Some(match t.hexes.get(1) {
            Some(b) => {
                let part = 1.0 - f64::from(t.step) / f64::from(PACE * STRIDE);
                [0, 1].map(|i| a[i] + (f64::from(b[i]) - a[i]) * part)
            }
            None => a,
        })
    };
    let step = 1.0 / f64::from(PACE) + 1e-9;
    let mut last = at(sim).expect("отряд есть");
    for _ in 0..ticks {
        sim.tick();
        let Some(now) = at(sim) else { break };
        assert!(
            (0..2).all(|i| (now[i] - last[i]).abs() <= step),
            "прыжок: {last:?} → {now:?}"
        );
        last = now;
    }
}

/// Отряд, получивший «Сопровождение» снаружи, идёт по карте вдоль дороги, а не
/// стоит у её начала (§12.599), и остаётся в её конце: заказ двухточечный (§12.601).
#[test]
fn a_field_squad_ends_a_road_order_at_its_far_end() {
    let (mut sim, near) = road_world();
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert!(sim.sortie(vec![GATE.0, GATE.1], Vec::new(), spot_code([1, 0])));
    sim.tick_until_away("a");
    sim.tick_n(PACE as usize + 2);
    assert!(sim.field_order(GATE.0, GATE.1, near, -1));
    let plan = sim.mission_trail().expect("идёт к началу");
    assert_eq!(plan.hexes, [[1, 0], [2, 0], [3, 0], [3, 1], [3, 2]]);
    assert!(!plan.along, "до начала дороги — просто в пути");
    follow(&mut sim, PACE as usize + 1);
    assert!(sim.mission_trail().expect("ведёт").along);
    assert!(
        !sim.field_order(GATE.0, GATE.1, near, -1),
        "тот же приказ на дороге не начинает её заново"
    );
    follow(&mut sim, 5 * PACE as usize);
    let end = sim.mission_trail().expect("ждёт приказа");
    assert_eq!((end.hexes, end.along), (vec![[3, 2]], false), "там и стоит");
    let field = sim.field_now().expect("снаружи");
    assert_eq!((field.goal, field.at), (Goal::Stand, [3, 2]));

    sim.set_go_aim(GATE.0, GATE.1, 0, 0);
    let plan = sim.go_snap().expect("карточка").route;
    assert!(sim.field_home(GATE.0, GATE.1));
    let back = sim.mission_trail().expect("идёт домой").hexes;
    assert_eq!(plan, back, "пошли ровно по пунктиру");
    assert_eq!(back, crate::hex::hex_line([3, 2], [0, 0]), "напрямик");
    follow(&mut sim, 6 * PACE as usize);
    assert!(!sim.is_away("a"), "вернулись");
}

/// Отозванный посреди дороги идёт домой от гекса, где он есть, а не к началу.
#[test]
fn a_recalled_road_squad_goes_home_from_where_it_is() {
    let (mut sim, near) = road_world();
    assert!(sim.launch(near, vec!["a".into(), "b".into()]));
    sim.tick_until_away("a");
    while sim.field_now().expect("снаружи").at != [3, 1] {
        sim.tick();
    }
    assert!(sim.field_home(GATE.0, GATE.1));
    let back = sim.mission_trail().expect("идёт домой");
    assert_eq!(back.hexes, crate::hex::hex_line([3, 1], [0, 0]));
}

/// Вылазка с базы: туда вдоль дороги, домой напрямик от её конца, и поход длится
/// ровно столько, сколько обещал прогноз.
#[test]
fn a_launched_road_raid_comes_home_from_the_far_end() {
    let (mut sim, near) = road_world();
    assert!(sim.launch(near, vec!["a".into(), "b".into()]));
    let plan = sim.mission_trail().expect("собираются");
    assert_eq!(
        plan.hexes,
        [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [3, 2]],
        "до конца дороги"
    );
    let span = sim.mission_span_of(near, 2);
    sim.tick_until_away("a");
    let mut seen = Vec::new();
    let mut ticks = 0;
    while sim.is_away("a") {
        if let Some(f) = sim.field_now()
            && f.goal == Goal::Home
        {
            seen.push(f.at);
        }
        sim.tick();
        ticks += 1;
        assert!(ticks <= span + 2, "дольше прогноза");
    }
    assert!((ticks - span).abs() <= 1, "{ticks} против {span}");
    assert_eq!(seen[0], [3, 2], "повернули в конце");
    let line = crate::hex::hex_line([3, 2], [0, 0]);
    assert!(seen.iter().all(|h| line.contains(h)), "{seen:?}");
}

/// Собирающийся на гекс показан путём от самой базы, как и собирающийся на заказ:
/// первого шага у него ещё нет, и пунктир не должен начинаться за гекс от неё.
#[test]
fn a_gathering_squad_shows_its_way_from_the_base() {
    let (mut sim, near, _) = field_world();
    let from_base = |sim: &mut Sim| {
        let t = sim.mission_trail().expect("собираются");
        assert_eq!(t.hexes, [[0, 0], [1, 0], [2, 0]]);
        assert_eq!(t.step, PACE * STRIDE, "первый шаг ещё впереди");
    };
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert!(sim.sortie(vec![GATE.0, GATE.1], Vec::new(), spot_code([2, 0])));
    while !sim.is_away("a") {
        from_base(&mut sim);
        sim.tick();
    }
    let (mut sim, ..) = field_world();
    assert!(sim.launch(near, vec!["a".into(), "b".into()]));
    while !sim.is_away("a") {
        from_base(&mut sim);
        sim.tick();
    }
}

/// Своя шкала (§12.634): отряду снаружи отказывают теми же воротами, что и заявке с
/// базы, и называют кота. Плата — на конце работы, по одному разу.
#[test]
fn a_party_outside_is_refused_by_a_short_meter() {
    let (mut sim, near, _) = field_world();
    sim.world.insert_resource(MeterRules(vec![MeterRule {
        max: 100,
        ..Default::default()
    }]));
    sim.world.resource_mut::<MissionRules>().0[near].spends = vec![(0, 50)];
    let (a, b) = (sim.entity_of("a"), sim.entity_of("b"));
    sim.world.entity_mut(a).insert(Meters(vec![80]));
    sim.world.entity_mut(b).insert(Meters(vec![30]));
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.tick_until_away("a");
    let mission = sim.only_mission();

    let (why, _, shorts, _) = sim.field_gate_full(mission, near, None);
    assert_eq!(why, "meter");
    let named: Vec<_> = (shorts.iter())
        .map(|s| (s.unit.as_str(), s.why.as_str(), s.meter, s.pct))
        .collect();
    assert_eq!(named, [("b", "meter", Some(0), 20)]);

    sim.world.entity_mut(b).insert(Meters(vec![70]));
    assert_eq!(sim.field_gate(mission, near, None).0, "");
    assert!(sim.field_order(GATE.0, GATE.1, near, -1));
    for _ in 0..300 {
        sim.tick();
    }
    let left = |e| sim.world.get::<Meters>(e).unwrap().0[0];
    assert_eq!((left(a), left(b)), (30, 20), "списано по разу");
}
