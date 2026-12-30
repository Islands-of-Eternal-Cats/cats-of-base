//! Жилы на карте штаба (§12.620) и случайность от сида (§12.619).
//!
//! Гоняем цепочку: кладёт жилы `grow_places`, берёт — `run_missions`, заявку и прогноз
//! считает фасад. У схемы `sim_from` жил нет — их заводит `vein_world`.

use super::*;
use crate::chance::roll;
use crate::hex::{hex_distance, on_board, spot_code};
use crate::places::next_place;
use crate::ruleset::{PlaceDef, Ruleset};
use std::collections::BTreeSet;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");
const GATE: (i32, i32) = (3, 1);
const LULL: u64 = 50;
/// Жилы в палитре мест: у схемы — единственные, в боевом рулсете — после логов.
const VEIN: usize = 0;
const SHIPPED: usize = 1;
const NEAR: Hex = [2, 0];
const FAR: Hex = [4, 0];

fn cats(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

/// Две породы сложностью 1 и 8: ближняя в двух-трёх гексах, дальняя — в четырёх-пяти.
fn vein_world() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a.b.c#", "#.....#", "#######"]);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    sim.force_tile(GATE.0 + 1, GATE.1 + 1, 1);
    sim.world.resource_mut::<FieldRules>().pace = 5;
    let m = sim.set_mission(1, 10, &[(0, 6)]);
    sim.set_squad_range(m, 1, 3);
    sim.set_mission_work(m, 30);
    if let Some(rule) = sim.world.resource_mut::<MissionRules>().0.get_mut(m) {
        rule.target = Target::Place(VEIN);
        rule.effects = vec![Effect::Clear, Effect::Capture];
    }
    let rank = |danger, n, ring, weight| PlaceRank {
        danger,
        loot: vec![(0, n)],
        ring,
        weight,
        ..Default::default()
    };
    sim.world.insert_resource(PlaceRules(vec![PlaceKind {
        order: Some(m),
        ranks: vec![rank(1, 4, [2, 3], 3), rank(8, 9, [4, 5], 1)],
        keeps: 2,
        max: 2,
        lull: LULL,
        ..Default::default()
    }]));
    (sim, m)
}

impl Sim {
    /// Жилы на карте: гекс и ступень.
    fn veins_now(&self) -> Vec<(Hex, i32)> {
        let rules = self.world.resource::<PlaceRules>();
        let places = self.world.resource::<MapPlaces>();
        places
            .of(rules.0.len() - 1)
            .map(|p| (p.at, p.rank))
            .collect()
    }

    /// Положить жилы руками; сами они больше не ложатся.
    fn put_veins(&mut self, veins: &[(Hex, i32)]) {
        self.world.resource_mut::<PlaceRules>().0[VEIN].max = 0;
        for &(at, rank) in veins {
            let mut places = self.world.resource_mut::<MapPlaces>();
            places.settle(VEIN, at, rank, 0, true);
        }
    }

    fn set_seed(&mut self, seed: u64) {
        self.world.insert_resource(Seed(seed));
    }
}

// --- бросок ------------------------------------------------------------------

/// Бросок — чистая функция: тот же вопрос — тот же ответ, а сид, назначение и номер
/// меняют его каждый сам по себе.
#[test]
fn a_roll_depends_only_on_what_was_asked() {
    let base = roll(Seed(7), "место", 3);
    assert_eq!(base, roll(Seed(7), "место", 3));
    assert_ne!(base, roll(Seed(8), "место", 3));
    assert_ne!(base, roll(Seed(7), "порода", 3));
    assert_ne!(base, roll(Seed(7), "место", 4));
}

// --- где ложатся --------------------------------------------------------------

/// Первая жила — первой породы, следующая — через затишье и другой породы, а
/// больше предела их не бывает.
#[test]
fn veins_come_one_by_one_and_never_two_of_a_kind() {
    let (mut sim, _) = vein_world();
    sim.tick();
    let first = sim.veins_now();
    assert_eq!(first.iter().map(|v| v.1).collect::<Vec<_>>(), [1]);
    sim.tick_n(LULL as usize);
    assert_eq!(sim.veins_now(), first, "затишье");
    sim.tick();
    let kinds: BTreeSet<i32> = sim.veins_now().iter().map(|v| v.1).collect();
    assert_eq!(kinds, BTreeSet::from([1, 2]));
    sim.tick_n(LULL as usize * 4);
    assert_eq!(sim.veins_now().len(), 2, "предел");
}

/// Закрытый заказ жил не приносит: металл ещё некуда деть.
#[test]
fn no_vein_comes_before_its_order_opens() {
    let (mut sim, m) = vein_world();
    sim.set_mission_fame(m, 0, 60);
    sim.tick_n(LULL as usize * 3);
    assert!(sim.veins_now().is_empty());
    sim.set_fame(60);
    sim.tick();
    assert_eq!(sim.veins_now().len(), 1);
}

/// Тот же сид — та же карта, другие сиды — другие места.
#[test]
fn the_seed_decides_where_veins_lie() {
    let map = |seed| {
        let (mut sim, _) = vein_world();
        sim.set_seed(seed);
        sim.tick_n(LULL as usize + 5);
        sim.veins_now()
    };
    assert_eq!(map(1), map(1));
    let places: BTreeSet<Vec<Hex>> = (0..20)
        .map(|s| map(s).iter().map(|v| v.0).collect())
        .collect();
    assert!(places.len() > 10, "разных карт всего {}", places.len());
}

// --- заказ --------------------------------------------------------------------

/// Прогноз цели — по её породе, он же исход; без названной цели берут безопасную.
#[test]
fn every_vein_has_its_own_forecast() {
    let (mut sim, m) = vein_world();
    sim.put_veins(&[(NEAR, 1), (FAR, 2)]);
    assert!(sim.enlist("a", GATE.0, GATE.1));
    assert_eq!(sim.raid_spot(m), Some(NEAR));
    let aims = sim.node_aims(GATE.0, GATE.1);
    let of = |at: Hex| {
        let a = aims.iter().find(|a| a.spot == spot_code(at));
        let a = a.expect("прогноз цели");
        (a.danger, a.share, a.loot.clone())
    };
    assert_eq!(of(NEAR), (1, 100, vec![(0, 4)]));
    assert_eq!((of(FAR).0, of(FAR).1), (8, 0));
}

/// Полная доля приносит металл породы и убирает жилу с карты; соседняя лежит.
#[test]
fn a_worked_vein_pays_and_leaves_the_map() {
    let (mut sim, m) = vein_world();
    sim.put_veins(&[(NEAR, 1), (FAR, 2)]);
    assert!(sim.launch_spot(m, cats(&["a"]), NEAR));
    sim.tick_n(200);
    assert_eq!(sim.veins_now(), [(FAR, 2)]);
    assert_eq!(sim.item_total(0), 4, "добыча породы, а не заказа");
}

/// Неполная доля вырабатывает жилу тоже — иначе слабый отряд черпал бы её вечно, —
/// а провал не трогает.
#[test]
fn a_partial_haul_ends_the_vein_and_a_failure_does_not() {
    for (danger, left) in [(3, 0), (20, 1)] {
        let (mut sim, m) = vein_world();
        sim.world.resource_mut::<PlaceRules>().0[VEIN].ranks[0].danger = danger;
        sim.put_veins(&[(NEAR, 1)]);
        assert!(sim.launch_spot(m, cats(&["a", "b"]), NEAR));
        sim.tick_n(200);
        assert_eq!(sim.veins_now().len(), left, "сложность {danger}");
        assert_eq!(sim.item_total(0) == 0, left == 1, "сложность {danger}");
    }
}

/// В разные жилы — разными отрядами, в одну — одним.
#[test]
fn two_squads_take_two_veins_but_never_one() {
    let (mut sim, m) = vein_world();
    sim.put_veins(&[(NEAR, 1), (FAR, 2)]);
    assert!(sim.launch_spot(m, cats(&["a"]), NEAR));
    assert!(!sim.launch_spot(m, cats(&["b"]), NEAR));
    assert!(sim.launch_spot(m, cats(&["b"]), FAR));
}

/// Под очагом жилу не взять: сперва выжечь гекс.
#[test]
fn a_blight_covers_a_vein() {
    let (mut sim, m) = vein_world();
    sim.put_veins(&[(NEAR, 1)]);
    sim.world.resource_mut::<Blights>().seed(NEAR, 1);
    assert!(!sim.raid_gates(m).possible);
    assert!(!sim.launch_spot(m, cats(&["a"]), NEAR));
}

// --- сохранение и боевой рулсет ------------------------------------------------

/// Боевая партия с торговым постом: жилы открыты.
fn shipped(seed: u32) -> Sim {
    let mut sim = opened(Sim::new_game(CORE, false, seed).expect("рулсет"));
    sim.without_timeline();
    let post = sim.tile_index("post").expect("пост");
    sim.world
        .resource_mut::<MissionRules>()
        .0
        .iter()
        .for_each(|r| assert!(r.place() != Some(SHIPPED) || r.after == Some(post)));
    let map = &mut sim.world.resource_mut::<BaseMap>();
    if map.ever.len() <= post as usize {
        map.ever.resize(post as usize + 1, false);
    }
    map.ever[post as usize] = true;
    sim
}

/// Сид и жилы переживают загрузку, и следующая жила ложится туда же, куда легла бы.
#[test]
fn veins_and_the_seed_survive_a_save() {
    let mut live = shipped(77);
    live.tick_n(3);
    assert_eq!(live.veins_now().len(), 1);
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.open_rules();
    assert_eq!(loaded.world.resource::<Seed>().0, 77);
    for sim in [&mut live, &mut loaded] {
        let mut places = sim.world.resource_mut::<MapPlaces>();
        places.clock_mut(SHIPPED).lull = 5;
        sim.tick_n(10);
    }
    assert_eq!(live.veins_now().len(), 2);
    assert_eq!(live.veins_now(), loaded.veins_now());
}

/// На двухстах сидах подряд жила ложится на карту, в своё кольцо и мимо всего, что
/// там уже стоит; встречаются все породы, и редкая — реже частой.
#[test]
fn the_shipped_veins_always_find_a_free_place() {
    let sim = shipped(0);
    let (rules, sites) = (
        sim.world.resource::<PlaceRules>(),
        sim.world.resource::<SiteRules>(),
    );
    let camps = &rules.0[0].spots;
    let ranks = &rules.0[SHIPPED].ranks;
    let mut seen = vec![0; ranks.len()];
    for seed in 0..200 {
        let mut places = MapPlaces::default();
        for n in 0..4 {
            places.clock_mut(SHIPPED).born = n;
            let blights = Blights::default();
            let (at, rank) = next_place(Seed(seed), rules, SHIPPED, &places, sites, &blights)
                .expect("место есть всегда");
            let kind = rank as usize - 1;
            let [near, far] = ranks[kind].ring;
            assert!((near..=far).contains(&hex_distance(sites.1, at)));
            assert!(on_board(sites.1, at));
            assert!(!camps.is_empty() && camps.iter().all(|&c| hex_distance(c, at) > 1));
            for s in &sites.0 {
                assert!(hex_distance(s.at, at) > 1 && !s.road.contains(&at));
            }
            if n == 0 {
                assert_eq!(kind, 0, "первая — серебро");
            } else {
                seen[kind] += 1;
            }
        }
    }
    assert!(
        seen[0] > seen[1] && seen[1] > seen[2] && seen[2] > 0,
        "{seen:?}"
    );
}

fn veins_of(rs: &Ruleset) -> &PlaceDef {
    assert_eq!(rs.places[SHIPPED].id, "vein");
    &rs.places[SHIPPED]
}

/// Самое большее, что дают за набор в среднем по фазам.
fn worth(rs: &Ruleset, loot: &std::collections::BTreeMap<String, i32>) -> f64 {
    let price = |id: &String| {
        (rs.factions.iter())
            .filter_map(|f| f.prices.get(id))
            .map(|p| f64::from(p.phases.iter().sum::<i32>()) / p.phases.len() as f64)
            .fold(0.0, f64::max)
    };
    loot.iter().map(|(id, &n)| price(id) * f64::from(n)).sum()
}

/// Жила платит за тик кота не больше каравана, даже у ближнего края кольца, — иначе
/// ходили бы только за металлом, а остальное покупали.
#[test]
fn the_shipped_veins_never_beat_the_convoy() {
    let mut rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    rs.lay_roads().expect("дороги");
    let order = |id: &str| rs.missions.iter().find(|m| m.id == id).expect("заказ");
    let convoy = order("convoy");
    let crew = convoy.squad.bounds().0 as f64;
    let par = worth(&rs, &convoy.loot) / (crew * f64::from(convoy.travel));

    let dig = order("vein");
    // Работа делится на лапы, дорогу проходит каждый.
    let work = f64::from(dig.work) * dig.squad.bounds().0 as f64;
    let mut last = 0.0;
    for k in &veins_of(&rs).ranks {
        let road = f64::from(2 * k.ring[0] * rs.outskirts.pace);
        let whole = worth(&rs, &k.loot);
        let rate = whole / (work + crew * road);
        assert!(rate <= par, "{}: {rate:.2} против {par:.2}", k.label);
        assert!(whole > last, "{}: дальше и опаснее — дороже", k.label);
        last = whole;
    }
}

/// Металл только продаётся: купить его нельзя, и ни одна цена его не просит.
#[test]
fn the_shipped_metals_are_only_for_sale() {
    let rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    for id in veins_of(&rs).ranks.iter().flat_map(|k| k.loot.keys()) {
        let item = rs.items.iter().find(|i| i.id == *id).expect("предмет");
        assert!(item.unique, "{id} можно купить");
        assert!(rs.factions.iter().any(|f| f.prices.contains_key(id)));
        assert!(rs.tiles.iter().all(|t| !t.cost.contains_key(id)));
        assert!(rs.recipes.iter().all(|r| !r.cost.contains_key(id)));
    }
}
