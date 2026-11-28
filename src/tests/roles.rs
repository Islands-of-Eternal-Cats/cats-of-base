//! Специализация кота на базе (§12.475): радист, учёный или без специализации.
//!
//! Специалист остаётся на базе: в отряд его не зачисляют и свободным бойцом не
//! зовут. Радист дежурит (§12.468), учёный — нет. Схема та же, что у тестов
//! связи: место брифинга со шлюзом, рация рядом и коты по сторонам.

use super::*;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Мир: стол-шлюз (тайл 1) в (2,1), рация (тайл 3) с силой 2 в (1,2), коты
/// `a`, `b`, `c` и вылазка на одного.
fn sim_with_radio() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(2, 1, 1);
    sim.set_relay(3, true);
    sim.set_comms(3, 2);
    sim.force_tile(1, 2, 3);
    let mission = sim.set_mission(1, 60, &[(0, 5)]);
    (sim, mission)
}

/// Случай, ради которого роль заведена: учёного вылазка радистом не зовёт, и
/// связь ведёт следующий радист — хотя учёный первый по `id`.
#[test]
fn a_scientist_is_not_called_to_the_radio() {
    let (mut sim, m) = sim_with_radio();
    assert!(sim.set_role("b", "science"));
    assert!(!sim.is_on_call("b"), "учёный не дежурит");
    sim.launch(m, vec!["a".to_string()]);
    sim.tick_n(20);

    assert_eq!(sim.post_of("b"), None, "учёного не позвали");
    assert_eq!(sim.duty_of("c"), Some((1, 2)), "связь ведёт радист");
}

/// Специалиста зачисляют в отряд (§12.484): отряд — явный выбор игрока, и он
/// сильнее роли. Роль сохраняется: вычеркнутый снова специалист, а радист,
/// пока в отряде, не дежурит.
#[test]
fn a_specialist_can_join_a_squad_and_keeps_its_role() {
    let (mut sim, _) = sim_with_radio();
    assert!(sim.set_role("b", "radio"));
    assert!(sim.enlist("b", 2, 1), "радист зачислен");
    assert_eq!(sim.role_key("b"), "radio", "роль цела");
    assert!(!sim.is_on_call("b"), "в отряде не дежурит");
    assert!(sim.dismiss("b"));
    assert!(sim.is_on_call("b"), "вычеркнули — снова дежурит");
}

/// Специалиста берёт на одну вылазку явный выбор игрока (§12.480): он есть
/// среди свободных, уходит бойцом, а вернувшись, остаётся при своей роли.
#[test]
fn a_specialist_goes_when_picked_and_keeps_its_role() {
    let (mut sim, m) = sim_with_radio();
    sim.world.resource_mut::<MissionRules>().0[m].nearby = true;
    assert!(sim.set_role("a", "science"));
    assert!(sim.free_cats().contains(&"a".to_string()), "в списке есть");
    assert!(
        sim.scavenge(m, vec!["a".to_string()], -1),
        "явный выбор берёт"
    );
    sim.tick_n(5);
    assert!(sim.is_away("a"), "ушёл бойцом");
    sim.tick_n(120);
    assert!(!sim.is_away("a"), "вернулся");
    assert_eq!(sim.role_key("a"), "science", "и остался учёным");
}

/// Автоматика специалиста не уводит (§12.480): автоосмотр берёт первого
/// свободного, но не учёного, даже первого по `id`.
#[test]
fn automation_leaves_specialists_home() {
    let (mut sim, m) = sim_with_radio();
    {
        let mut rules = sim.world.resource_mut::<MissionRules>();
        rules.0[m].nearby = true;
        rules.0[m].auto = true;
    }
    assert!(sim.set_role("a", "science"));
    sim.tick_n(3);
    assert!(!sim.is_away("a"), "учёного автоматика не взяла");
    assert!(sim.is_away("b"), "ушёл следующий");
}

/// Состав роль не трогает (§12.484); учёный и «без специализации» снимают
/// привязку радиста к столу вместе с дежурством.
#[test]
fn a_role_releases_what_it_excludes() {
    let (mut sim, _) = sim_with_radio();
    assert!(sim.enlist("a", 2, 1));
    assert!(sim.set_role("a", "science"));
    assert_eq!(
        sim.enlisted_at("a"),
        Some((2, 1)),
        "учёный остался в отряде"
    );

    assert!(sim.post_relay("c", 2, 1));
    assert!(sim.set_role("c", "radio"));
    assert_eq!(sim.post_of("c"), Some((2, 1)), "радист привязку держит");
    assert!(sim.set_role("c", "science"));
    assert_eq!(sim.post_of("c"), None, "учёный — нет");
}

/// Посадить за рацию — то же, что назвать радистом: выбранная игроком другая
/// специализация уступает приписке.
#[test]
fn posting_a_cat_makes_it_a_radio() {
    let (mut sim, _) = sim_with_radio();
    assert!(sim.set_role("c", "science"));
    assert!(sim.post_relay("c", 2, 1));
    assert_eq!(sim.role_key("c"), "radio");
}

/// Специализация требует своего домена; «без специализации» ворот не имеет.
#[test]
fn a_role_needs_its_skill() {
    let (mut sim, _) = sim_with_radio();
    sim.set_skill("science", &[100]);
    assert_eq!(sim.role_gate_of("a", "science"), "unskilled");
    assert!(!sim.set_role("a", "science"), "без «Науки» не учёный");
    assert_eq!(sim.role_gate_of("a", ""), "");

    sim.set_skill_level("a", "science", 1);
    assert_eq!(sim.role_gate_of("a", "science"), "");
    assert!(sim.set_role("a", "science"));
    assert_eq!(sim.role_key("a"), "science");
}

/// По умолчанию радист — кто умеет «Связь» (как дежурный §12.468), остальные
/// без специализации. Умолчание — только когда «Связь» есть в рулсете.
#[test]
fn a_relay_cat_is_a_radio_by_default() {
    let (mut sim, _) = sim_with_radio();
    assert_eq!(sim.role_key("a"), "", "в схеме без навыков — руки");
    sim.set_skill("relay", &[100]);
    sim.set_skill_level("a", "relay", 1);
    assert_eq!(sim.role_key("a"), "radio", "умеет «Связь» — радист");
    assert_eq!(sim.role_key("b"), "", "не умеет — без специализации");
    assert!(sim.is_on_call("a"));
}

/// Специализация — выбор игрока, и снимок её помнит.
#[test]
fn a_role_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    assert!(live.set_role("excellent", ""));
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    let cat = loaded.entity_of("excellent");
    assert!(
        loaded
            .world
            .get::<Role>(cat)
            .is_some_and(|r| r.0 == Spec::Free),
        "выбор «без специализации» пережил загрузку"
    );
}

/// Радист есть, а рации нет (§12.477): снимок говорит об этом тем же
/// выражением, каким зов решает, звать ли радиста, — и отряд уходит без связи.
#[test]
fn a_radio_without_a_radio_set_is_reported() {
    let (mut sim, m) = sim_with_radio();
    assert!(sim.useful_radio(), "рация стоит");
    sim.force_tile(1, 2, 0);
    assert!(!sim.useful_radio(), "рацию снесли");
    sim.launch(m, vec!["a".to_string()]);
    sim.tick_n(20);
    assert_eq!(sim.post_of("b"), None, "радиста не позвали — сесть некуда");
}

/// Антенна приходит учёной (§12.478): «Связь» у неё есть, но вылазка не зовёт
/// её радистом, и бойцом она тоже не числится.
#[test]
fn the_shipped_antenna_comes_as_a_scientist() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    let def = {
        let mut rules = sim.world.resource_mut::<RecruitRules>();
        let def = rules
            .0
            .iter()
            .position(|r| r.id == "antenna")
            .expect("Антенна в рулсете");
        rules.0[def].cost.clear();
        rules.0[def].needs.clear();
        def
    };
    let requires = sim.world.resource::<RecruitRules>().0[def].requires;
    sim.set_fame(requires);
    assert!(sim.hire(def), "Антенна нанята");
    assert_eq!(sim.role_key("antenna"), "science");
    assert!(!sim.is_on_call("antenna"), "радистом её не зовут");
}

/// Специализация в рулсете пишется ключом, который ядро знает: опечатка
/// молча оставила бы кандидата на умолчании.
#[test]
fn the_shipped_ruleset_names_known_roles() {
    let rs: crate::ruleset::Ruleset = serde_yaml::from_str(CORE).expect("рулсет");
    for r in &rs.recruits {
        assert!(
            Spec::from_key(&r.role).is_some(),
            "{}: неизвестная специализация «{}»",
            r.id,
            r.role
        );
    }
}

/// Кот в деле вылазки роль не меняет (§12.479): одолженный радист держит
/// связь, и «без специализации» сняла бы её посреди дела.
#[test]
fn a_lent_radio_keeps_its_role_until_the_raid_ends() {
    let (mut sim, m) = sim_with_radio();
    sim.launch(m, vec!["a".to_string()]);
    sim.tick_n(15);
    assert!(sim.is_lent("b"), "дежурного одолжили");
    assert_eq!(sim.role_gate_of("b", ""), "lent");
    assert!(!sim.set_role("b", ""), "сменить роль нельзя");
    assert!(!sim.set_role("b", "science"));
    assert_eq!(sim.role_gate_of("a", ""), "away", "ушедший тоже");

    sim.tick_n(80);
    assert_eq!(sim.raid_left(m), None, "вылазка закрыта");
    assert!(sim.set_role("b", ""), "вернулась — можно");
}
