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
        // В схеме вид один, и имени у него может не быть.
        let kind = rules.0.iter().position(|k| k.id == "vein").unwrap_or(VEIN);
        places.of(kind).map(|p| (p.at, p.rank)).collect()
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

/// Жилы — месторождения (§12.651): металл берут по ноше, у котов по четыре штуки в
/// лапах; на ближней девять штук, на дальней — двадцать.
fn deposits() -> (Sim, usize) {
    let (mut sim, m) = vein_world();
    sim.set_partial(m);
    sim.set_reserve(m, 1, 0);
    for (rank, n) in [(0, 9), (1, 20)] {
        let rank = &mut sim.world.resource_mut::<PlaceRules>().0[VEIN].ranks[rank];
        rank.loot = vec![(0, n)];
        rank.danger = 1;
    }
    for id in ["a", "b", "c"] {
        sim.set_carry(id, 4);
    }
    sim.put_veins(&[(NEAR, 1), (FAR, 2)]);
    (sim, m)
}

impl Sim {
    /// Сколько ещё лежит на жиле; `None` — её на карте нет.
    fn lies(&self, m: usize, at: Hex) -> Option<i32> {
        self.world.resource::<MapPlaces>().at(at)?;
        let rule = self.rule_at(m, Some(at)).expect("заказ");
        Some(self.stock_at((m, Some(at)), &rule).0[0].1)
    }
}

/// Малый отряд ходит несколько раз, большой забирает всё разом; пустая жила уходит с
/// карты, и только тогда начинается затишье. Соседняя цела.
#[test]
fn a_vein_lasts_until_it_is_empty() {
    for (squad, trips) in [(vec!["a"], vec![5, 1, 0]), (vec!["a", "b", "c"], vec![0])] {
        let (mut sim, m) = deposits();
        let kind = &mut sim.world.resource_mut::<PlaceRules>().0[VEIN];
        (kind.max, kind.lull) = (2, 5000);
        for left in trips {
            assert!(sim.launch_spot(m, cats(&squad), NEAR), "{squad:?}");
            sim.tick_until_home();
            assert_eq!(sim.lies(m, NEAR), (left > 0).then_some(left), "{squad:?}");
            let lull = sim.world.resource::<MapPlaces>().clock(VEIN);
            assert_eq!(lull.map_or(0, |c| c.lull) > 0, left == 0);
            assert_eq!(sim.item_total(0), 9 - left, "ничего не пропало");
        }
        assert_eq!(sim.lies(m, FAR), Some(20));
    }
}

/// Прогноз цели считает ношу и остаток именно этой жилы, и он сбывается.
#[test]
fn the_forecast_follows_what_is_left() {
    let (mut sim, m) = deposits();
    assert!(sim.enlist("a", GATE.0, GATE.1) && sim.enlist("b", GATE.0, GATE.1));
    let said = |sim: &mut Sim, at| {
        let aims = sim.node_aims(GATE.0, GATE.1);
        let aim = aims.iter().find(|a| a.spot == spot_code(at));
        let aim = aim.expect("прогноз цели");
        (aim.loot[0].1, aim.work)
    };
    let (full, work) = said(&mut sim, NEAR);
    assert_eq!(full, 8);
    assert_eq!(said(&mut sim, FAR).0, 8);
    let mut places = sim.world.resource_mut::<MapPlaces>();
    places.at_mut(NEAR).expect("жила").dug.take(&[(0, 6)]);
    let (rest, less) = said(&mut sim, NEAR);
    assert_eq!(rest, 3);
    assert!(less < work, "и работы меньше: {less} против {work}");
    assert!(sim.launch_spot(m, cats(&["a", "b"]), NEAR));
    sim.tick_until_home();
    assert_eq!(sim.item_total(0), 3);
    assert_eq!(sim.lies(m, NEAR), None);
}

/// Провал не приносит ничего и жилу не трогает.
#[test]
fn a_failure_leaves_the_vein_whole() {
    let (mut sim, m) = deposits();
    sim.world.resource_mut::<PlaceRules>().0[VEIN].ranks[0].danger = 20;
    assert!(sim.launch_spot(m, cats(&["a", "b"]), NEAR));
    sim.tick_n(200);
    assert_eq!(sim.lies(m, NEAR), Some(9));
    assert_eq!(sim.item_total(0), 0);
}

fn portion_of(sim: &mut Sim, id: &str, rule: &MissionRule) -> i32 {
    let mut q = sim.world.query::<(&UnitId, &Squad)>();
    let found = q.iter(&sim.world).find(|(u, _)| u.0 == id);
    let e = found.expect("в отряде").1.0;
    let m = sim.world.get::<Mission>(e).expect("вылазка");
    sim.mission_portion(m, rule)[0].1
}

/// Второй отряд на ту же жилу — пока ему есть что обещать; у соседней свой счёт и свой
/// проход.
#[test]
fn squads_share_a_vein_while_it_lasts() {
    let (mut sim, m) = deposits();
    sim.set_squad_range(m, 1, 1);
    let near = |sim: &mut Sim| {
        let rule = sim.rule_at(m, Some(NEAR)).expect("заказ");
        sim.raid_is_shared((m, Some(NEAR)), &rule, None)
    };
    assert!(sim.launch_spot(m, cats(&["a"]), NEAR));
    assert!(near(&mut sim), "пять штук ещё ничьи");
    assert!(sim.launch_spot(m, cats(&["b"]), FAR));
    let rule = sim.rule_at(m, Some(FAR)).expect("заказ");
    assert_eq!(portion_of(&mut sim, "b", &rule), 4);
    for _ in 0..200 {
        sim.tick();
        let mut q = sim.world.query::<&Mission>();
        assert!(q.iter(&sim.world).all(|m| !m.field.waiting()), "не мешают");
    }
    assert_eq!((sim.lies(m, NEAR), sim.lies(m, FAR)), (Some(5), Some(16)));
    let mut places = sim.world.resource_mut::<MapPlaces>();
    places.at_mut(NEAR).expect("жила").dug.take(&[(0, 2)]);
    assert!(sim.launch_spot(m, cats(&["a"]), NEAR));
    assert!(
        !sim.launch_spot(m, cats(&["b"]), NEAR),
        "последние три обещаны"
    );
}

/// Жилу выгреб кто-то другой: с карты она уходит сама, а отряд в пути возвращается ни с
/// чем и не застревает.
#[test]
fn a_vein_emptied_by_others_sends_the_squad_home() {
    let (mut sim, m) = deposits();
    assert!(sim.launch_spot(m, cats(&["a"]), NEAR));
    sim.tick_until_away("a");
    let mut places = sim.world.resource_mut::<MapPlaces>();
    places.at_mut(NEAR).expect("жила").dug.take(&[(0, 9)]);
    sim.tick();
    assert_eq!(sim.lies(m, NEAR), None);
    sim.tick_until_home();
    assert_eq!(sim.item_total(0), 0);
    assert_eq!(sim.lies(m, FAR), Some(20));
}

/// Брошенная работа отдаёт набранное, остальное ждёт на жиле.
#[test]
fn a_recalled_squad_leaves_the_rest_in_the_vein() {
    let (mut sim, m) = deposits();
    assert!(sim.launch_spot(m, cats(&["a", "b"]), NEAR));
    for _ in 0..200 {
        sim.tick();
        if sim.lies(m, NEAR) != Some(9) {
            break;
        }
    }
    let (x, y) = {
        let mut q = sim.world.query::<&Mission>();
        q.single(&sim.world).expect("вылазка").node
    };
    assert!(sim.field_home(x, y));
    sim.tick_until_home();
    let got = sim.item_total(0);
    assert!((1..8).contains(&got), "{got}");
    assert_eq!(sim.lies(m, NEAR), Some(9 - got));
}

/// Без запаса и без предела лап заказ на место прежний: одно место — один отряд.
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
    let (at, _) = live.veins_now()[0];
    let mut places = live.world.resource_mut::<MapPlaces>();
    let dug = &mut places.at_mut(at).expect("жила").dug;
    dug.take(&[(7, 5)]);
    let dug = dug.clone();
    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.open_rules();
    assert_eq!(loaded.world.resource::<Seed>().0, 77);
    let kept = loaded.world.resource::<MapPlaces>().at(at).map(|p| &p.dug);
    assert_eq!(kept, Some(&dug), "и вынутое");
    for sim in [&mut live, &mut loaded] {
        let mut places = sim.world.resource_mut::<MapPlaces>();
        places.clock_mut(SHIPPED).lull = 5;
        sim.tick_n(10);
    }
    assert!(live.veins_now().len() > 1);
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

/// Тайник не растёт, поэтому прячется и на последней ступени (§12.693), пока рядом не
/// встанет отряд.
#[test]
fn a_shipped_cache_hides_at_any_rank() {
    let mut sim = shipped(0);
    let junkyard = sim.mission_index("junkyard").expect("Свалка");
    sim.world.resource_mut::<Raids>().0.push(junkyard);
    let rules = sim.world.resource::<PlaceRules>();
    let kind = rules.0.iter().position(|k| k.id == "cache").expect("вид");
    let top = rules.0[kind].top();
    let mut places = sim.world.resource_mut::<MapPlaces>();
    for rank in 1..=top {
        places.settle(kind, [-12, 2 * rank], rank, 0, false);
    }
    sim.tick_n(3);
    let places = sim.world.resource::<MapPlaces>();
    assert!(places.clock(kind).expect("часы").awake);
    assert_eq!(places.of(kind).count(), top as usize);
    assert!(places.of(kind).all(|p| !p.known));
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

/// Место от сида платит за тик кота не больше каравана, даже у ближнего края кольца и с
/// полной ношей, — иначе ходили бы только за ним. Жилы, тайники и обломки (§12.693).
#[test]
fn the_shipped_places_never_beat_the_convoy() {
    let mut rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    rs.lay_roads().expect("дороги");
    let convoy = (rs.missions.iter().find(|m| m.id == "convoy")).expect("караван");
    let crew = convoy.squad.bounds().0 as f64;
    let par = worth(&rs, &convoy.loot) / (crew * f64::from(convoy.travel));

    let by_seed = |p: &&PlaceDef| p.keeps > 0 && p.spots.is_empty();
    assert!(rs.places.iter().filter(by_seed).count() > 1);
    for place in rs.places.iter().filter(by_seed) {
        let dig = (rs.missions.iter())
            .find(|m| m.target.place() == place.id)
            .expect("заказ");
        // Работа на всё место делится на лапы и на ношу, дорогу проходит каждый (§12.651).
        let work = f64::from(dig.work) * dig.squad.bounds().0 as f64;
        let mut last = 0.0;
        for k in &place.ranks {
            let road = f64::from(2 * k.ring[0] * rs.outskirts.pace);
            let whole = worth(&rs, &k.loot);
            let bulk = f64::from(k.loot.values().sum::<i32>());
            // Обычный кот в комбинезоне. Носильщик унесёт больше — это его талант.
            let share = (8.0 / bulk).min(1.0);
            let rate = whole * share / (work * share + road);
            assert!(rate <= par, "{}: {rate:.2} против {par:.2}", k.label);
            assert!(whole > last, "{}: дальше и опаснее — дороже", k.label);
            last = whole;
        }
    }
}

/// События идут по всей карте (§12.693): на сотне сидов каждому виду находится место, и
/// ложатся они во все четыре стороны, в том числе далеко от базы.
#[test]
fn the_shipped_places_cover_the_whole_board() {
    let sim = shipped(0);
    let rules = sim.world.resource::<PlaceRules>();
    let sites = sim.world.resource::<SiteRules>();
    let home = sites.1;
    let mut far = BTreeSet::new();
    for kind in (0..rules.0.len()).filter(|&k| rules.0[k].keeps > 0) {
        for &at in &rules.0[kind].spots {
            assert!(on_board(home, at), "{at:?} за краем");
        }
        if !rules.0[kind].spots.is_empty() {
            continue;
        }
        for seed in 0..100 {
            let mut places = MapPlaces::default();
            for _ in 0..rules.0[kind].keeps {
                let blights = Blights::default();
                let (at, rank) = next_place(Seed(seed), rules, kind, &places, sites, &blights)
                    .expect("место есть всегда");
                places.settle(kind, at, rank, 0, true);
                places.clock_mut(kind).born += 1;
                if hex_distance(home, at) >= 12 {
                    let (dq, dr) = (at[0] - home[0], at[1] - home[1]);
                    far.insert((2 * dq + dr > 0, dr > 0));
                }
            }
        }
    }
    assert_eq!(far.len(), 4, "{far:?}");
}

/// Жила рассчитана на большой отряд (§12.651): пятеро в комбинезонах уносят её разом,
/// двоим без них приходится возвращаться.
#[test]
fn the_shipped_veins_are_sized_for_a_big_squad() {
    let rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    let dig = rs.missions.iter().find(|m| m.id == "vein").expect("заказ");
    let suit = rs
        .items
        .iter()
        .find(|i| i.id == "suit")
        .expect("комбинезон");
    let paws = 4;
    let (few, most) = dig.squad.bounds();
    for k in &veins_of(&rs).ranks {
        let whole: i32 = k.loot.values().sum::<i32>() * dig.reserve;
        assert!(whole <= most as i32 * (paws + suit.pockets), "{}", k.label);
        assert!(whole > few as i32 * (paws + suit.pockets), "{}", k.label);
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

// --- обязанность (§12.673) ------------------------------------------------------

/// Жила легла — группа выехала сама; до того стоит и говорит, что ехать некуда.
#[test]
fn a_group_on_duty_goes_for_a_vein_when_it_appears() {
    let (mut sim, m) = vein_world();
    sim.put_veins(&[]);
    let team = sim.new_squad_of(cats(&["a", "b"]));
    assert!(sim.set_duty(m, team[0], team[1], true));
    sim.tick_n(5);
    assert_eq!(sim.raid_count(), 0);
    let nodes = sim.team_snaps();
    assert_eq!(sim.rule_snaps(&nodes)[0].duties[0].why, "none");
    sim.put_veins(&[(NEAR, 1)]);
    sim.tick();
    let mission = sim.only_mission();
    assert_eq!(sim.world.get::<Mission>(mission).unwrap().spot, Some(NEAR));
}

/// Из двух жил берут ближнюю, даже если дальняя беднее: порядок ядра здесь —
/// от слабой к сильной, а группа меряет дорогу.
#[test]
fn a_group_on_duty_takes_the_nearest_vein() {
    let (mut sim, m) = vein_world();
    sim.world.resource_mut::<PlaceRules>().0[VEIN].ranks[1].danger = 1;
    sim.put_veins(&[(FAR, 1), (NEAR, 2)]);
    let team = sim.new_squad_of(cats(&["a", "b"]));
    assert!(sim.set_duty(m, team[0], team[1], true));
    sim.tick();
    let mission = sim.only_mission();
    assert_eq!(sim.world.get::<Mission>(mission).unwrap().spot, Some(NEAR));
}

/// Тяжёлая жила под носом не мешает взять посильную подальше.
#[test]
fn a_group_on_duty_passes_a_vein_it_cannot_take_whole() {
    let (mut sim, m) = vein_world();
    sim.put_veins(&[(NEAR, 2), (FAR, 1)]);
    let team = sim.new_squad_of(cats(&["a", "b"]));
    assert!(sim.set_duty(m, team[0], team[1], true));
    sim.tick();
    let mission = sim.only_mission();
    assert_eq!(sim.world.get::<Mission>(mission).unwrap().spot, Some(FAR));
}

/// Жила, на которую сил хватает не целиком, — тоже дело: остаток подождёт, а ран там нет
/// (§12.679). Проваливаться группа не поедет.
#[test]
fn a_group_on_duty_takes_part_of_a_deposit() {
    for (danger, goes) in [(3, true), (5, false)] {
        let (mut sim, m) = deposits();
        sim.set_health_rules(1000, 0, 0);
        sim.set_mission_harm(m, 440);
        for rank in &mut sim.world.resource_mut::<PlaceRules>().0[VEIN].ranks {
            rank.danger = danger;
        }
        let team = sim.new_squad_of(cats(&["a", "b"]));
        let near = spot_code(NEAR);
        let said = |sim: &mut Sim| {
            let nodes = sim.team_snaps();
            let aim = nodes[0].aims.iter().find(|a| a.spot == near).expect("жила");
            (aim.loot[0].1, aim.harm, aim.failed)
        };
        let (loot, harm, failed) = said(&mut sim);
        assert_eq!((harm == 0, failed), (goes, !goes));
        assert!(sim.set_duty(m, team[0], team[1], true));
        sim.tick();
        assert_eq!(sim.raid_count() > 0, goes, "сложность {danger}");
        if !goes {
            continue;
        }
        assert!(loot < 8, "не вся ноша: {loot}");
        while sim.raid_count() > 0 {
            sim.tick();
            assert_eq!(sim.health_of("a"), 1000);
        }
        assert_eq!(sim.item_total(0), loot, "привезли обещанное");
    }
}

/// Появившееся на карте берут раньше постоянного места, хоть оно и ближе.
#[test]
fn a_vein_comes_before_a_standing_order() {
    let (mut sim, vein) = vein_world();
    let yard = sim.set_mission(1, 2, &[(0, 1)]);
    sim.put_veins(&[(FAR, 1)]);
    let team = sim.new_squad_of(cats(&["a", "b"]));
    // Раненый держит сбор, пока раздают обязанности.
    sim.set_health_rules(100, 30, 0);
    sim.set_health("a", 10);
    assert!(sim.set_duty(yard, team[0], team[1], true));
    assert!(sim.set_duty(vein, team[0], team[1], true));
    sim.set_health("a", 100);
    sim.tick();
    let mission = sim.only_mission();
    assert_eq!(sim.world.get::<Mission>(mission).unwrap().def, vein);
}
