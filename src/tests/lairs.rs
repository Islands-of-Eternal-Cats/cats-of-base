//! Логова рейдеров на карте штаба (§12.552).
//!
//! Гоняем полную цепочку: растит, рассаживает и раскрывает логова `grow_places`,
//! берёт — `run_missions`, а заявку и прогноз считает фасад. Вид места
//! заводит `lair_world`: у схемы `sim_from` мест нет.

use super::*;
use crate::hex::{hex_distance, spot_code};
use crate::missions::Outcome;
use crate::places::{next_place, open_places, place_step_in};
use crate::ruleset::{PartialEnd, PlaceDef, Ruleset};
use crate::snapshot::DutySnap;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");
const GATE: (i32, i32) = (3, 1);
pub(super) const CAMPS: [Hex; 4] = [[3, 0], [-3, 0], [0, 3], [0, -3]];
/// Срок ступени и высылки, затишье.
const GROWS: u64 = 100;
const LULL: u64 = 250;
/// Логова в палитре мест — первые, и у схемы, и в боевом рулсете.
const LAIR: usize = 0;

pub(super) fn cats(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

/// Мир с двумя слотами, четырьмя стоянками и ступенями сложностью 1, 2 и 8.
/// Логов на карте ещё нет: сажает их сам тест.
pub(super) fn lair_world() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    sim.force_tile(GATE.0 + 1, GATE.1 + 1, 1);
    sim.world.resource_mut::<FieldRules>().pace = 5;
    let m = sim.set_mission(1, 10, &[(0, 6)]);
    sim.set_squad_range(m, 1, 3);
    sim.set_mission_work(m, 30);
    if let Some(rule) = sim.world.resource_mut::<MissionRules>().0.get_mut(m) {
        rule.target = Target::Place(LAIR);
        rule.effects = vec![Effect::Clear, Effect::Capture];
    }
    let rank = |danger, n, fame, standing| PlaceRank {
        danger,
        fame,
        standing,
        loot: vec![(0, n)],
        ..Default::default()
    };
    sim.world.insert_resource(PlaceRules(vec![PlaceKind {
        order: Some(m),
        ranks: vec![rank(1, 2, 5, 5), rank(2, 6, 10, 10), rank(8, 9, 20, 20)],
        spots: CAMPS.to_vec(),
        keeps: 1,
        max: 3,
        grows: GROWS,
        sends: GROWS,
        lull: LULL,
        hidden: true,
        guarded: true,
        partial: PartialEnd::Rank,
        ..Default::default()
    }]));
    (sim, m)
}

impl Sim {
    /// Посадить логово руками.
    pub(super) fn put_lair(&mut self, at: Hex, rank: i32, known: bool) {
        self.world
            .resource_mut::<MapPlaces>()
            .settle(LAIR, at, rank, 0, known);
    }

    fn lair(&self, at: Hex) -> Option<MapPlace> {
        self.world.resource::<MapPlaces>().at(at).cloned()
    }

    pub(super) fn lairs_now(&self) -> Vec<(Hex, i32)> {
        let places = self.world.resource::<MapPlaces>();
        places.of(LAIR).map(|l| (l.at, l.rank)).collect()
    }

    pub(super) fn lair_rules(&mut self) -> Mut<'_, PlaceKind> {
        let rules = self.world.resource_mut::<PlaceRules>();
        rules.map_unchanged(|r| &mut r.0[LAIR])
    }

    fn lair_clock(&mut self) -> Mut<'_, PlaceClock> {
        let places = self.world.resource_mut::<MapPlaces>();
        places.map_unchanged(|p| p.clock_mut(LAIR))
    }

    fn lull(&self) -> u64 {
        let clock = self.world.resource::<MapPlaces>().clock(LAIR);
        clock.map_or(0, |c| c.lull)
    }

    /// Тикать, пока отряд не отработает, — вернуть замороженный исход.
    fn tick_to_verdict(&mut self) -> Outcome {
        for _ in 0..500 {
            self.tick();
            let mut q = self.world.query::<&Mission>();
            if let Some(v) = q.iter(&self.world).find_map(|m| m.verdict) {
                return Outcome {
                    share: v.share,
                    failed: v.failed,
                    ..outcome_zero()
                };
            }
        }
        panic!("отряд так и не отработал");
    }
}

fn outcome_zero() -> Outcome {
    crate::missions::outcome(0, 0)
}

// --- рост ------------------------------------------------------------------

#[test]
fn a_lair_climbs_its_ranks_and_stops_at_the_camp() {
    let (mut sim, _) = lair_world();
    sim.lair_rules().sends = 0;
    sim.put_lair(CAMPS[0], 1, true);
    sim.tick_n(GROWS as usize - 1);
    assert_eq!(sim.lairs_now(), [(CAMPS[0], 1)], "срок ещё не вышел");
    sim.tick();
    assert_eq!(sim.lairs_now(), [(CAMPS[0], 2)]);
    sim.tick_n(GROWS as usize * 5);
    assert_eq!(sim.lairs_now(), [(CAMPS[0], 3)], "выше лагеря не растёт");
}

/// Часы пускает открывшийся заказ: до него логово стоит как стояло.
#[test]
fn a_lair_waits_for_its_order_to_open() {
    let (mut sim, m) = lair_world();
    sim.set_mission_fame(m, 0, 60);
    sim.put_lair(CAMPS[0], 2, true);
    sim.tick_n(GROWS as usize * 3);
    assert_eq!(
        sim.lairs_now(),
        [(CAMPS[0], 2)],
        "заказ закрыт — часы стоят"
    );

    sim.set_fame(60);
    sim.tick_n(GROWS as usize);
    assert_eq!(sim.lairs_now(), [(CAMPS[0], 3)], "открылся — пошли");
}

/// Дозоры высылает только лагерь, по одному за срок и не больше предела.
#[test]
fn only_a_camp_sends_new_lairs_and_only_up_to_the_limit() {
    let (mut sim, _) = lair_world();
    sim.put_lair(CAMPS[0], 3, true);
    sim.tick_n(GROWS as usize - 1);
    assert_eq!(sim.lairs_now().len(), 1);
    sim.tick();
    assert_eq!(sim.lairs_now().len(), 2, "первый дозор");
    let scout = sim.lair(CAMPS[1]).expect("на первой свободной стоянке");
    assert_eq!((scout.rank, scout.known), (1, false), "дозор и не раскрыт");

    for _ in 0..GROWS * 10 {
        sim.tick();
        assert!(sim.lairs_now().len() <= 3, "предел держится каждый тик");
    }
    assert_eq!(sim.lairs_now().len(), 3);
}

/// Дозор садится там, где отрядов дольше всего не было.
#[test]
fn a_new_lair_picks_the_camp_left_alone_the_longest() {
    let (mut sim, _) = lair_world();
    sim.put_lair(CAMPS[0], 3, true);
    // Отряд постоял у второй и третьей стоянок — четвёртой не видел никто.
    sim.lair_clock().visits = vec![0, 40, 30, 0];
    assert_eq!(
        next_place(
            Seed(0),
            sim.world.resource::<PlaceRules>(),
            LAIR,
            sim.world.resource::<MapPlaces>(),
            sim.world.resource::<SiteRules>(),
            sim.world.resource::<Blights>(),
        ),
        Some((CAMPS[3], 1))
    );
    sim.tick_n(GROWS as usize);
    assert!(sim.lair(CAMPS[3]).is_some(), "сел у забытой");
}

/// Заражённая стоянка не годится, а накрытое логово замирает: не растёт и не
/// берётся.
#[test]
fn a_blight_freezes_a_lair_and_spoils_a_camp() {
    let (mut sim, m) = lair_world();
    let kind = sim.set_blight_kind(0, 3, false, 0);
    sim.put_lair(CAMPS[0], 1, true);
    sim.put_lair(CAMPS[1], 3, true);
    for at in [CAMPS[0], CAMPS[2]] {
        sim.world.resource_mut::<Blights>().seed(at, kind);
    }
    sim.tick_n(GROWS as usize);
    assert_eq!(sim.lair(CAMPS[0]).map(|l| l.rank), Some(1), "замерло");
    assert!(sim.lair(CAMPS[2]).is_none(), "в заражение не садятся");
    assert!(sim.lair(CAMPS[3]).is_some(), "сел на чистую");
    assert_eq!(
        sim.raid_gates(m).targets,
        [spot_code(CAMPS[1])],
        "накрытое логово не цель"
    );
    assert!(!sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
}

// --- разведка --------------------------------------------------------------

/// На нераскрытое логово заказа нет; прошедший рядом отряд его открывает.
#[test]
fn a_squad_passing_by_reveals_a_lair() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 1, false);
    sim.tick();
    assert!(!sim.raid_gates(m).possible, "под «?» заказа нет");
    assert!(!sim.launch_spot(m, cats(&["a"]), CAMPS[0]));

    // Встали за два гекса — ещё не видно, за один — видно.
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code([1, 0])));
    sim.tick_n(60);
    assert!(
        !sim.lair(CAMPS[0]).expect("стоит").known,
        "два гекса — далеко"
    );
    let e = sim.only_mission();
    let (x, y) = sim.world.get::<Mission>(e).expect("вылазка").key();
    assert!(sim.field_go(x, y, spot_code([2, 0])));
    sim.tick_n(20);
    assert!(sim.lair(CAMPS[0]).expect("стоит").known);
    assert!(sim.raid_gates(m).possible);
    // Разведавший может взять с ходу.
    assert!(sim.field_order(x, y, m, spot_code(CAMPS[0])));
    sim.tick_n(120);
    assert!(sim.lair(CAMPS[0]).is_none(), "взял и стоит снаружи дальше");
}

/// Дошедший до неразведанного участка его открывает, и навсегда (§12.565).
#[test]
fn a_squad_reaching_an_unknown_site_reveals_it() {
    let (mut sim, _) = lair_world();
    let site = sim.set_site("Отстойник", (2, 0));
    sim.tick();
    assert!(!sim.site_met(site), "дела там нет — «?»");
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code([2, 0])));
    let mut walked = 0;
    while sim.field_now().map(|f| f.at) != Some([2, 0]) {
        assert!(!sim.site_met(site), "ещё не дошли");
        sim.tick();
        walked += 1;
        assert!(walked < 200, "отряд так и не дошёл");
    }
    sim.tick();
    assert!(sim.site_met(site), "дошли — разведан");
    let e = sim.only_mission();
    let (x, y) = sim.world.get::<Mission>(e).expect("вылазка").key();
    assert!(sim.field_home(x, y));
    sim.tick_n(200);
    assert!(sim.site_met(site), "и остаётся разведанным");
}

/// Посланный прямо на «?» встаёт перед ним, раскрывает и ждёт приказа (§12.554).
#[test]
fn a_squad_sent_to_a_mark_stops_beside_it() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 1, false);
    sim.tick();
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code(CAMPS[0])));
    for _ in 0..100 {
        sim.tick();
        let at = sim.field_now().map(|f| f.at);
        assert_ne!(at, Some(CAMPS[0]), "в логово без заказа не заходят");
    }
    let field = sim.field_now().expect("снаружи");
    assert_eq!((field.at, field.moving()), ([2, 0], false));
    let lair = sim.lair(CAMPS[0]).expect("стоит");
    assert_eq!((lair.known, lair.by), (true, Some(Found::Squad)));

    // Тем же приказом снаружи, уже к раскрытому: остаётся где стоит.
    let e = sim.only_mission();
    let (x, y) = sim.world.get::<Mission>(e).expect("вылазка").key();
    assert!(sim.field_go(x, y, spot_code(CAMPS[0])));
    sim.tick_n(20);
    assert_eq!(sim.field_now().map(|f| f.at), Some([2, 0]));
    assert!(
        sim.field_order(x, y, m, spot_code(CAMPS[0])),
        "взять — можно"
    );
}

/// Снаружи — так же: и приказ, и карточка ведут до соседнего гекса.
#[test]
fn an_order_outside_and_its_card_stop_beside_the_mark() {
    let (mut sim, _) = lair_world();
    sim.put_lair(CAMPS[1], 1, false);
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code([1, 0])));
    sim.tick_n(60);
    let e = sim.only_mission();
    let (x, y) = sim.world.get::<Mission>(e).expect("вылазка").key();
    sim.set_go_aim(x, y, CAMPS[1][0], CAMPS[1][1]);
    let go = sim.go_snap().expect("карточка");
    assert!(go.beside);
    assert_eq!((go.at, go.route.last()), (CAMPS[1], Some(&[-2, 0])));
    assert_eq!(go.road, 15, "три шага, а не четыре");
    assert!(sim.field_go(x, y, spot_code(CAMPS[1])));
    sim.tick_n(60);
    assert_eq!(sim.field_now().map(|f| f.at), Some([-2, 0]));
    assert!(sim.lair(CAMPS[1]).expect("стоит").known);
}

/// Идущий мимо не останавливается: приказ игрока важнее находки.
#[test]
fn a_squad_passing_a_mark_keeps_walking() {
    let (mut sim, _) = lair_world();
    sim.put_lair([2, 0], 1, false);
    sim.tick();
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code([1, 2])));
    sim.tick_n(100);
    assert_eq!(sim.field_now().map(|f| f.at), Some([1, 2]));
}

/// До открытия заказа карта о рейдерах молчит — и остановка их не выдаёт.
#[test]
fn a_sleeping_lair_does_not_give_itself_away() {
    let (mut sim, m) = lair_world();
    sim.set_mission_fame(m, 0, 60);
    sim.put_lair(CAMPS[0], 1, false);
    sim.tick();
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code(CAMPS[0])));
    sim.tick_n(100);
    assert_eq!(sim.field_now().map(|f| f.at), Some(CAMPS[0]));
}

/// Находка — новость, и одна на событие: у севшего и тут же названного
/// заказчиком логова «видели рейдеров» молчит.
#[test]
fn a_found_lair_is_news_once() {
    let feed = |sim: &Sim| -> Vec<(NewsKind, usize)> {
        let news = sim.news();
        news.iter()
            .filter(|n| matches!(n.0, NewsKind::Place | NewsKind::PlaceFound))
            .map(|n| (n.0, n.1))
            .collect()
    };
    let (mut sim, m) = lair_world();
    let police = sim.set_faction(100);
    sim.set_mission_factions(m, Some(police), None, 0);
    sim.lair_rules().tips = 30;
    sim.lair_rules().grows = 0;
    sim.put_lair(CAMPS[0], 1, true);
    sim.tick();
    assert!(feed(&sim).is_empty(), "раскрытое с начала — не новость");

    sim.put_lair(CAMPS[1], 1, false);
    sim.tick();
    sim.put_lair(CAMPS[2], 3, false);
    sim.tick();
    let mut want = vec![(NewsKind::Place, 1), (NewsKind::PlaceFound, 2)];
    assert_eq!(feed(&sim), want, "лагерь виден сразу");
    assert_eq!(sim.lair(CAMPS[2]).and_then(|l| l.by), Some(Found::Grown));

    sim.set_standing(police, 30);
    sim.tick_n(5);
    want.push((NewsKind::PlaceFound, 1));
    assert_eq!(feed(&sim), want);
    assert_eq!(sim.lair(CAMPS[1]).and_then(|l| l.by), Some(Found::Patron));
}

/// Доверие заказчика раскрывает логова само.
#[test]
fn a_trusting_patron_names_the_place() {
    let (mut sim, m) = lair_world();
    let police = sim.set_faction(100);
    sim.set_mission_factions(m, Some(police), None, 0);
    sim.lair_rules().tips = 30;
    sim.put_lair(CAMPS[0], 1, false);
    sim.set_standing(police, 29);
    sim.tick();
    assert!(!sim.lair(CAMPS[0]).expect("стоит").known);
    sim.set_standing(police, 30);
    sim.tick();
    assert!(sim.lair(CAMPS[0]).expect("стоит").known);
    // Раскрытое остаётся раскрытым.
    sim.set_standing(police, -50);
    sim.tick();
    assert!(sim.lair(CAMPS[0]).expect("стоит").known);
}

#[test]
fn a_grown_camp_cannot_hide() {
    let (mut sim, _) = lair_world();
    sim.put_lair(CAMPS[0], 2, false);
    sim.tick_n(GROWS as usize - 1);
    assert!(!sim.lair(CAMPS[0]).expect("стоит").known);
    sim.tick();
    assert!(sim.lair(CAMPS[0]).expect("стоит").known);
}

/// Севшие рейдеры — новость, первое логово и разгром — нет.
#[test]
fn a_settled_lair_is_news_and_a_beaten_one_is_not() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 3, true);
    let lairs = |sim: &Sim| -> Vec<(usize, bool)> {
        let news = sim.news();
        news.iter()
            .filter(|n| n.0 == NewsKind::Place)
            .map(|n| (n.1, n.2))
            .collect()
    };
    sim.tick();
    assert!(lairs(&sim).is_empty(), "первое стояло с начала");
    sim.tick_n(GROWS as usize);
    assert_eq!(lairs(&sim), [(1, true)]);

    sim.lair_rules().ranks[2].danger = 1;
    assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
    sim.tick_to_verdict();
    sim.tick();
    assert!(sim.lair(CAMPS[0]).is_none());
    assert!(lairs(&sim).iter().all(|&(_, opened)| opened));
}

// --- остаток (§12.662) -------------------------------------------------------

const WRECK: usize = 1;

/// То же логово, но добычу уносят на себе — по четыре штуки, — а остаток ждёт своим
/// видом места под вторым заказом.
fn wreck_world() -> (Sim, usize, usize) {
    let (mut sim, lair) = lair_world();
    let haul = sim.set_mission(1, 10, &[(0, 6)]);
    sim.set_squad_range(haul, 1, 3);
    sim.set_mission_work(haul, 30);
    sim.set_partial(haul);
    sim.set_reserve(haul, 1, 0);
    let mut rules = sim.world.resource_mut::<MissionRules>();
    rules.0[lair].packs = vec![0];
    rules.0[haul].target = Target::Place(WRECK);
    rules.0[haul].effects = vec![Effect::Clear];
    let mut kinds = sim.world.resource_mut::<PlaceRules>();
    kinds.0[LAIR].leaves = Some(WRECK);
    let ranks = (kinds.0[LAIR].ranks.iter())
        .map(|r| PlaceRank {
            loot: r.loot.clone(),
            ..Default::default()
        })
        .collect();
    kinds.0.push(PlaceKind {
        order: Some(haul),
        ranks,
        max: 7,
        ..Default::default()
    });
    for id in ["a", "b", "c"] {
        sim.set_carry(id, 4);
    }
    (sim, lair, haul)
}

/// Унесли не всё — остаток ждёт на том же гексе, его вывозят отдельно, и пустое место
/// уходит с карты. Ничего не пропало и не напечатано.
#[test]
fn what_the_squad_leaves_waits_in_the_wreck() {
    let (mut sim, lair, haul) = wreck_world();
    sim.lair_rules().ranks[2].danger = 1;
    sim.put_lair(CAMPS[0], 3, true);
    assert!(sim.launch_spot(lair, cats(&["a"]), CAMPS[0]));
    sim.tick_until_home();
    assert_eq!(sim.item_total(0), 4);
    let left = sim.lair(CAMPS[0]).expect("остаток на карте");
    assert_eq!((left.kind, left.rank, left.known), (WRECK, 3, true));
    assert!(
        sim.lull() > 0,
        "лагерь взят — затишье, хоть остаток и стоит"
    );
    let fame = sim.fame();
    for (squad, total) in [(vec!["a"], 8), (vec!["a", "b"], 9)] {
        assert!(sim.launch_spot(haul, cats(&squad), CAMPS[0]), "{squad:?}");
        sim.tick_until_home();
        assert_eq!(sim.item_total(0), total);
    }
    assert!(sim.lair(CAMPS[0]).is_none(), "вывезли — место пусто");
    assert_eq!(sim.fame(), fame, "за вывоз известности нет");
}

/// Унесли всё — остатка не бывает; рейдеры, что лишь откатились, лишнее оставляют себе.
#[test]
fn a_wreck_needs_a_full_victory_and_a_leftover() {
    let (mut sim, lair, _) = wreck_world();
    sim.put_lair(CAMPS[0], 1, true);
    assert!(sim.launch_spot(lair, cats(&["a", "b"]), CAMPS[0]));
    sim.tick_until_home();
    assert_eq!(sim.item_total(0), 2);
    assert!(sim.lair(CAMPS[0]).is_none());

    let (mut sim, lair, _) = wreck_world();
    sim.lair_rules().ranks[2].danger = 2;
    sim.put_lair(CAMPS[0], 3, true);
    assert!(sim.launch_spot(lair, cats(&["a"]), CAMPS[0]));
    assert!(sim.tick_to_verdict().share < 100);
    let place = sim.lair(CAMPS[0]).expect("логово стоит");
    assert_eq!((place.kind, place.rank), (LAIR, 2));
}

/// Брошенные остатки новых рейдеров не останавливают: свободная стоянка лучше, но нет её
/// — садятся поверх.
#[test]
fn abandoned_wrecks_do_not_stop_the_raiders() {
    let (mut sim, ..) = wreck_world();
    for &at in &CAMPS[..3] {
        let mut places = sim.world.resource_mut::<MapPlaces>();
        places.settle(WRECK, at, 1, 0, true);
    }
    sim.tick();
    assert_eq!(sim.lairs_now(), [(CAMPS[3], 1)], "сперва свободная");
    let mut places = sim.world.resource_mut::<MapPlaces>();
    places.cells.retain(|p| p.at != CAMPS[3]);
    places.settle(WRECK, CAMPS[3], 1, 0, true);
    places.clock_mut(LAIR).lull = 0;
    sim.tick();
    assert_eq!(sim.lairs_now().len(), 1, "дальше — поверх остатка");
}

/// Остаток — не новость: место игрок сам и взял.
#[test]
fn a_wreck_is_not_news() {
    let (mut sim, ..) = wreck_world();
    let mut places = sim.world.resource_mut::<MapPlaces>();
    places.settle(WRECK, CAMPS[0], 1, 0, true);
    let place = sim.lair(CAMPS[0]).expect("остаток");
    let rules = sim.world.resource::<PlaceRules>();
    assert_eq!(rules.slot_of(&place), None);
    assert_eq!(rules.slots(), CAMPS.len());
}

// --- заказ -----------------------------------------------------------------

/// Полная доля снимает логово, а платят по его ступени.
#[test]
fn a_full_success_takes_the_lair_and_pays_by_rank() {
    let (mut sim, m) = lair_world();
    let police = sim.set_faction(100);
    sim.set_mission_factions(m, Some(police), None, 0);
    sim.put_lair(CAMPS[0], 2, true);
    sim.put_lair(CAMPS[1], 1, true);
    assert!(sim.launch_spot(m, cats(&["a", "b"]), CAMPS[0]));
    assert_eq!(sim.tick_to_verdict().share, 100);
    assert!(sim.lair(CAMPS[0]).is_none());
    assert!(sim.lair(CAMPS[1]).is_some(), "соседнее стоит");
    assert_eq!((sim.fame(), sim.standing(police)), (10, 10), "схрон");
    assert_eq!(sim.lull(), 0, "сняли не лагерь — затишья нет");

    sim.tick_n(100);
    assert_eq!(sim.item_total(0), 6, "добыча схрона, а не заказа");
}

/// Неполная доля сбивает ступень, провал не меняет ничего.
#[test]
fn a_partial_success_knocks_a_rank_off_and_a_failure_does_not() {
    for (danger, left) in [(2, 2), (20, 3)] {
        let (mut sim, m) = lair_world();
        sim.lair_rules().ranks[2].danger = danger;
        sim.put_lair(CAMPS[0], 3, true);
        // Второе логово держит карту непустой, третье — предел: дозоров не будет.
        sim.put_lair(CAMPS[1], 1, true);
        sim.put_lair(CAMPS[2], 1, true);
        assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
        let out = sim.tick_to_verdict();
        assert!(out.share < 100);
        assert_eq!(out.failed, left == 3, "сложность {danger}");
        assert_eq!(sim.lair(CAMPS[0]).map(|l| l.rank), Some(left));
    }
}

/// Дозор неполной долей не снять: ниже первой ступени сбивать нечего.
#[test]
fn a_partial_success_never_removes_the_lowest_rank() {
    let (mut sim, m) = lair_world();
    sim.lair_rules().ranks[0].danger = 2;
    sim.put_lair(CAMPS[0], 1, true);
    assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
    assert!(sim.tick_to_verdict().share < 100);
    assert_eq!(sim.lair(CAMPS[0]).map(|l| l.rank), Some(1));
}

/// Пока на логове работают, оно не растёт: прогноз не протухает в руках.
#[test]
fn a_lair_under_attack_does_not_grow() {
    let (mut sim, m) = lair_world();
    sim.set_mission_work(m, GROWS as i32 * 4);
    sim.put_lair(CAMPS[0], 1, true);
    assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
    let mut worked = 0;
    for _ in 0..GROWS * 3 {
        sim.tick();
        let working = sim.field_now().is_some_and(|f| f.working());
        worked += u64::from(working);
    }
    assert!(worked > GROWS, "работали дольше срока ступени: {worked}");
    assert_eq!(sim.lair(CAMPS[0]).map(|l| l.rank), Some(1));
}

/// Два отряда — в разные логова, в одно вдвоём не ходят.
#[test]
fn two_squads_take_two_lairs_but_never_one() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 1, true);
    sim.put_lair(CAMPS[1], 1, true);
    assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
    assert!(!sim.launch_spot(m, cats(&["b"]), CAMPS[0]), "уже идут");
    assert!(sim.launch_spot(m, cats(&["b"]), CAMPS[1]));
    assert_eq!(sim.raid_count(), 2);
}

/// Прогноз цели — по её ступени, и он же исход (инвариант 14). Без названной
/// цели берут слабейшее.
#[test]
fn every_lair_has_its_own_forecast() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 3, true);
    sim.put_lair(CAMPS[1], 1, true);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert_eq!(sim.raid_spot(m), Some(CAMPS[1]), "слабейшее первым");
    let aims = sim.node_aims(GATE.0, GATE.1);
    let of = |at: Hex| {
        let a = aims.iter().find(|a| a.spot == spot_code(at));
        let a = a.expect("прогноз цели");
        let r = sim.rule_at(m, Some(at)).expect("заказ");
        (a.danger, a.share, r.loot.clone(), r.fame, r.standing)
    };
    assert_eq!(of(CAMPS[0]), (8, 0, vec![(0, 9)], 20, 20));
    assert_eq!(of(CAMPS[1]), (1, 100, vec![(0, 2)], 5, 5));
    assert_eq!(
        sim.node_dangers(GATE.0, GATE.1)[m],
        1,
        "карточка — о ней же"
    );
    // Дорога карточки — до гекса логова: три шага по пять тиков, туда и назад.
    assert_eq!(sim.node_terms(GATE.0, GATE.1).0[m], 30);
    assert_eq!(sim.node_spans(GATE.0, GATE.1)[m], 60);
    assert_eq!(sim.node_work_spans(GATE.0, GATE.1)[m], 30);
    let gates = sim.raid_gates(m);
    assert_eq!(
        gates.work_slow, 30,
        "до выбора состава — одна работа, без дороги"
    );
}

/// Добыча и известность в прогнозе цели — её ступени (§12.614): общий прогноз
/// заказа — о слабейшем логове, и карточка сильного обещала его образцы.
#[test]
fn every_lair_forecasts_its_own_loot() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 3, true);
    sim.put_lair(CAMPS[1], 1, true);
    // Добыча логов — образцы, прибор есть у каждого из трёх.
    let tool = 1;
    sim.set_item_traits(0, 0, false, true);
    sim.set_item_traits(tool, 10, false, false);
    for id in ["a", "b", "c"] {
        sim.put_gear(id, &[tool]);
        assert!(sim.enlist(id, GATE.0, GATE.1));
    }
    let take = |sim: &mut Sim, at: Hex| {
        let aims = sim.node_aims(GATE.0, GATE.1);
        let a = aims.iter().find(|a| a.def == m && a.spot == spot_code(at));
        let a = a.expect("прогноз цели");
        (a.loot.clone(), a.fame, a.gather, a.samples)
    };
    assert_eq!(take(&mut sim, CAMPS[0]), (vec![(0, 9)], 20, 100, 10));
    assert_eq!(take(&mut sim, CAMPS[1]), (vec![(0, 2)], 5, 100, 10));
    // Прибор у одного из трёх — треть запаса той же ступени.
    sim.put_gear("b", &[]);
    sim.put_gear("c", &[]);
    assert_eq!(take(&mut sim, CAMPS[0]), (vec![(0, 2)], 20, 33, 10));
}

/// Отряд снаружи видит прогноз каждого логова своим: ворота и числа приказа — по
/// названной цели, а не по слабейшей.
#[test]
fn a_squad_outside_forecasts_the_lair_it_is_sent_to() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 3, true);
    sim.put_lair(CAMPS[1], 1, true);
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code([1, 0])));
    sim.tick_n(60);
    let mission = sim.only_mission();
    let field = sim
        .world
        .get::<Mission>(mission)
        .expect("вылазка")
        .field
        .clone();
    let orders = sim.field_orders(mission, &field);
    let (whole, aims): (Vec<_>, Vec<_>) = orders.iter().partition(|o| o.spot == -1);
    let count = sim.world.resource::<MissionRules>().0.len();
    assert!(
        whole.iter().map(|o| o.def).eq(0..count),
        "каждый заказ палитры — ровно раз и без цели"
    );
    let of = |at: Hex| {
        let a = aims.iter().find(|a| a.spot == spot_code(at)).expect("цель");
        (a.def, a.cast.danger, a.cast.share, a.cast.failed)
    };
    assert_eq!(aims.len(), 2);
    assert_eq!(of(CAMPS[0]), (m, 8, 0, true));
    assert_eq!(of(CAMPS[1]), (m, 1, 100, false));
}

// --- затишье ---------------------------------------------------------------

/// Разгром лагеря — затишье, хотя другие логова ещё стоят.
#[test]
fn a_beaten_camp_buys_quiet() {
    let (mut sim, m) = lair_world();
    sim.lair_rules().ranks[2].danger = 1;
    sim.lair_rules().grows = 0;
    sim.put_lair(CAMPS[0], 3, true);
    sim.put_lair(CAMPS[1], 3, true);
    sim.lair_clock().lull = LULL;
    assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
    sim.tick_to_verdict();
    assert!(sim.lull() + 1 >= LULL, "счёт пошёл заново: {}", sim.lull());
    sim.tick_n(LULL as usize - 5);
    assert_eq!(
        sim.lairs_now(),
        [(CAMPS[1], 3)],
        "затишье держит и второй лагерь"
    );
    sim.tick_n(10);
    assert_eq!(sim.lairs_now().len(), 2, "вышло — выслал");
}

/// Карта не пустеет навсегда: после последнего логова и затишья приходит дозор.
#[test]
fn raiders_come_back_after_the_last_lair() {
    let (mut sim, m) = lair_world();
    sim.put_lair(CAMPS[0], 1, true);
    assert!(sim.launch_spot(m, cats(&["a"]), CAMPS[0]));
    sim.tick_to_verdict();
    assert!(sim.lairs_now().is_empty());
    sim.tick_n(LULL as usize - 5);
    assert!(sim.lairs_now().is_empty(), "затишье");
    sim.tick_n(10);
    let now = sim.lairs_now();
    assert_eq!(now.len(), 1);
    assert_ne!(now[0].0, CAMPS[0], "не туда, где только что были коты");
}

// --- сохранение и боевой рулсет ----------------------------------------------

/// Логова, затишье и память о проходах переживают загрузку, и мир после неё
/// идёт тем же ходом.
#[test]
fn lairs_survive_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    live.set_fame(60);
    {
        let mut places = live.world.resource_mut::<MapPlaces>();
        places.settle(LAIR, [-4, 2], 3, 0, true);
        places.at_mut([-4, 2]).expect("сел").age = 7100;
        places.clock_mut(LAIR).visits = vec![5, 0, 9, 0, 0, 0, 0];
    }
    live.tick_n(20);
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.open_rules();
    assert_eq!(
        loaded.world.resource::<MapPlaces>(),
        live.world.resource::<MapPlaces>()
    );
    live.tick_n(150);
    loaded.tick_n(150);
    assert_eq!(live.lairs_now().len(), 3, "дозор уже выслан");
    assert_eq!(
        loaded.world.resource::<MapPlaces>(),
        live.world.resource::<MapPlaces>()
    );
}

/// Партия начинается схроном: он раскрыт, но заказ и часы ждут известности.
#[test]
fn the_shipped_ruleset_starts_with_one_known_lair() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    let hunt = sim.lair_rules().order.expect("заказ");
    assert_eq!(sim.missions[hunt].id, "lair");
    assert_eq!(sim.lairs_now(), [([4, -2], 2)]);
    sim.tick_n(5);
    assert!(!sim.raid_gates(hunt).unlocked);
    assert!(!sim.lair_clock().awake);
    sim.set_fame(60);
    sim.tick();
    assert!(sim.raid_is_open(hunt));
    assert!(sim.lair_clock().awake);
    let (rules, places) = (
        sim.world.resource::<PlaceRules>(),
        sim.world.resource::<MapPlaces>(),
    );
    let blights = sim.world.resource::<Blights>();
    assert_eq!(
        place_step_in(rules, places, blights, &places.cells[0]),
        Some(rules.0[LAIR].grows - 1)
    );
    assert_eq!(open_places(places, blights, LAIR), [[4, -2]]);
}

fn lairs_of(rs: &Ruleset) -> &PlaceDef {
    assert_eq!(rs.places[LAIR].id, "lair");
    &rs.places[LAIR]
}

/// Стоянки не ложатся на участки, дорогу и базу, а первое логово — стоянка.
#[test]
fn the_shipped_ruleset_keeps_camps_off_the_sites() {
    let rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    let camps = &lairs_of(&rs).spots;
    assert!((6..=8).contains(&camps.len()));
    let first = lairs_of(&rs).first.as_ref().expect("первое логово");
    assert!(camps.contains(&first.at));
    for (i, &camp) in camps.iter().enumerate() {
        assert!(!camps[..i].contains(&camp), "{camp:?} дважды");
        assert!(
            hex_distance(camp, rs.outskirts.home) >= 3,
            "{camp:?} у базы"
        );
        for site in &rs.sites {
            for &cell in std::iter::once(&site.at).chain(&site.road) {
                assert!(
                    hex_distance(camp, cell) >= 2,
                    "стоянка {camp:?} вплотную к «{}»",
                    site.label
                );
            }
        }
    }
}

/// Ступени идут вверх всем сразу: ждать обязано быть и опаснее, и выгоднее.
/// Числа самого заказа — для справочника, и они те же, что у первого логова.
#[test]
fn the_shipped_ruleset_pays_more_for_a_fatter_lair() {
    let rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    let ranks = &lairs_of(&rs).ranks;
    assert_eq!(ranks.len(), 3);
    for pair in ranks.windows(2) {
        let (low, high) = (&pair[0], &pair[1]);
        assert!(high.danger > low.danger);
        assert!(high.fame > low.fame && high.standing > low.standing);
        for (item, n) in &low.loot {
            assert!(high.loot[item] > *n, "«{item}» не растёт");
        }
    }
    let ids: Vec<&str> = rs.items.iter().map(|i| i.id.as_str()).collect();
    assert!(
        ranks
            .iter()
            .flat_map(|r| r.loot.keys())
            .all(|id| ids.contains(&id.as_str())),
        "добыча называет предметы, которые есть"
    );
    let hunt = rs
        .missions
        .iter()
        .find(|m| m.target.place() == "lair")
        .expect("заказ");
    let first = lairs_of(&rs).first.as_ref().expect("первое логово").rank as usize - 1;
    let rank = &ranks[first];
    assert_eq!(
        (hunt.danger, hunt.fame, hunt.standing, &hunt.loot),
        (rank.danger, rank.fame, rank.standing, &rank.loot)
    );
}

/// Логово выросло, пока группа шла: сама она работу не начинает и возвращается
/// целой (§12.673). Тот же поход по приказу игрока доводят до конца.
#[test]
fn a_group_on_duty_turns_back_from_an_outgrown_lair() {
    for own in [true, false] {
        let (mut sim, m) = lair_world();
        sim.lair_rules().grows = 0;
        sim.put_lair(CAMPS[0], 1, true);
        let team = sim.new_squad_of(cats(&["a", "b"]));
        if own {
            assert!(sim.set_duty(m, team[0], team[1], true));
        } else {
            assert!(sim.launch_node(m, team[0], team[1], -1));
        }
        for _ in 0..200 {
            if sim.is_away("a") && sim.is_away("b") {
                break;
            }
            sim.tick();
        }
        assert!(sim.is_away("a"), "вышли: {own}");
        let mission = sim.only_mission();
        let mut places = sim.world.resource_mut::<MapPlaces>();
        places.at_mut(CAMPS[0]).expect("логово").rank = 3;
        let (mut turned, mut worked) = (false, false);
        for _ in 0..500 {
            sim.tick();
            let Some(m) = sim.world.get::<Mission>(mission) else {
                break;
            };
            turned |= m.outgrown;
            worked |= m.field.working();
        }
        assert_eq!((turned, worked), (own, !own));
        if own {
            assert_eq!(sim.lairs_now(), [(CAMPS[0], 3)], "логово не тронули");
            assert!(!sim.is_away("a") && !sim.is_away("b"), "дома оба");
        }
    }
}

// --- разведка группой (§12.675) --------------------------------------------

impl Sim {
    pub(super) fn scouts(&mut self, units: &[&str]) -> (i32, i32) {
        let team = self.new_squad_of(cats(units));
        assert!(self.set_scout(team[0], team[1], true));
        (team[0], team[1])
    }

    /// Почему первая группа не едет на разведку.
    fn scout_why(&mut self) -> String {
        let nodes = self.team_snaps();
        let rule = self.rule_snaps(&nodes).remove(0);
        let duty = rule.duties.into_iter().find(|d| d.def == DutySnap::SCOUT);
        duty.expect("разведка поручена").why
    }

    fn until_scouted(&mut self) {
        for _ in 0..500 {
            self.tick();
            if self.raid_count() == 0 {
                return;
            }
        }
        panic!("разведчики не вернулись");
    }
}

/// Группа сама доходит до метки, раскрывает её и сразу едет домой.
#[test]
fn a_scouting_group_reveals_a_mark_and_comes_home() {
    let (mut sim, m) = lair_world();
    sim.lair_rules().grows = 0;
    sim.put_lair(CAMPS[0], 1, false);
    sim.tick();
    sim.scouts(&["a", "b"]);
    sim.tick();
    assert_eq!(sim.raid_count(), 1, "выехали");
    sim.until_scouted();
    let lair = sim.lair(CAMPS[0]).expect("логово не тронули");
    assert_eq!((lair.known, lair.by), (true, Some(Found::Squad)));
    assert!(sim.raid_gates(m).possible);
    sim.tick_n(5);
    assert_eq!(sim.raid_count(), 0, "разведывать больше нечего");
    assert_eq!(sim.scout_why(), "none");
}

/// До неразведанного участка доходят вплотную.
#[test]
fn a_scouting_group_reaches_an_unknown_site() {
    let (mut sim, _) = lair_world();
    let site = sim.set_site("Отстойник", (2, 0));
    sim.scouts(&["a"]);
    sim.tick();
    assert_eq!(sim.raid_count(), 1);
    sim.until_scouted();
    assert!(sim.site_met(site));
}

/// До открытия заказа о рейдерах молчит и разведка.
#[test]
fn a_sleeping_mark_is_not_scouted() {
    let (mut sim, m) = lair_world();
    sim.world.resource_mut::<MissionRules>().0[m].requires = 60;
    sim.put_lair(CAMPS[0], 1, false);
    sim.scouts(&["a"]);
    sim.tick_n(5);
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(sim.scout_why(), "none");
}

/// К одному «?» второй отряд не едет, даже если первый послал игрок.
#[test]
fn a_mark_is_scouted_by_one_squad() {
    let (mut sim, _) = lair_world();
    sim.lair_rules().grows = 0;
    sim.put_lair(CAMPS[0], 1, false);
    sim.tick();
    assert!(sim.sortie(Vec::new(), cats(&["a"]), spot_code(CAMPS[0])));
    sim.scouts(&["b"]);
    sim.tick_n(3);
    assert_eq!(sim.raid_count(), 1);
    assert_eq!(sim.scout_why(), "taken");
}

/// «?» раскрылся сам, пока группа шла, — она поворачивает: и с дороги, и с порога, где
/// распустить вылазку значило бы бросить вышедшего снаружи.
#[test]
fn a_scouting_group_turns_back_when_the_mark_is_gone() {
    for walked in [0, 8] {
        let (mut sim, _) = lair_world();
        sim.lair_rules().grows = 0;
        sim.put_lair(CAMPS[1], 1, false);
        sim.tick();
        sim.scouts(&["a", "b"]);
        for _ in 0..100 {
            sim.tick();
            if sim.is_away("a") || sim.is_away("b") {
                break;
            }
        }
        sim.tick_n(walked);
        let mut places = sim.world.resource_mut::<MapPlaces>();
        places.at_mut(CAMPS[1]).expect("логово").known = true;
        sim.tick();
        if walked > 0 {
            assert_eq!(sim.field_now().expect("снаружи").goal, Goal::Home);
        }
        sim.until_scouted();
        assert!(!sim.is_away("a") && !sim.is_away("b"), "дома оба");
        assert!(
            sim.world
                .query::<&Squad>()
                .iter(&sim.world)
                .next()
                .is_none()
        );
    }
}

/// Не хватит бодрости на дорогу туда и обратно — группа ждёт.
#[test]
fn a_mark_too_far_keeps_the_group_home() {
    let (mut sim, _) = lair_world();
    // Своих меток на карту не сажаем: группа поехала бы к ближней.
    sim.lair_rules().keeps = 0;
    sim.set_needs(100, 0, 0);
    sim.set_site("Дальний", (15, 0));
    sim.scouts(&["a"]);
    sim.tick_n(3);
    assert_eq!(sim.raid_count(), 0);
    assert_eq!(sim.scout_why(), "tired");
}

/// Разведка — такая же обязанность: держит стол, а снятая последней уносит правило.
#[test]
fn scouting_holds_the_table_like_any_duty() {
    let (mut sim, m) = lair_world();
    let (x, y) = sim.scouts(&["a"]);
    assert!(sim.set_duty(m, x, y, true));
    assert!(sim.set_duty(m, x, y, false));
    let rule = sim.world.resource::<AutoRaids>().rule(x, y).cloned();
    let rule = rule.expect("разведка осталась");
    assert!(rule.scout && rule.table.is_some());
    assert!(sim.set_scout(x, y, false));
    assert!(!sim.world.resource::<AutoRaids>().runs(x, y));
}
