//! Действие на месте (§12.640) — на боевом аддоне «Медитация»: кот сам идёт к циновке,
//! меняет здоровье на бодрость и встаёт вовремя.

use super::addons::with;
use super::*;
use crate::ruleset::Ruleset;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Где лежит циновка.
const AT: (i32, i32) = (5, 4);

/// Обжитая база с циновкой посреди пола и одним котом под присмотром.
fn world() -> (Sim, String) {
    let mut sim = opened(Sim::new_game(&with("meditation"), false, 7).expect("рулсет"));
    sim.without_timeline();
    let mat = sim.tile_index("mat").expect("циновка");
    assert!(sim.tile_is_open(mat as usize), "циновку можно строить");
    sim.force_tile(AT.0, AT.1, mat);
    let mut q = sim.world.query::<&UnitId>();
    let cat = q.iter(&sim.world).map(|u| u.0.clone()).min().expect("кот");
    (sim, cat)
}

impl Sim {
    fn vigor(&mut self, unit: &str) -> (i32, i32) {
        let e = self.entity_of(unit);
        let get = |x: Option<i32>| x.expect("шкала");
        (
            get(self.world.get::<Energy>(e).map(|x| x.0)),
            get(self.world.get::<Health>(e).map(|x| x.0)),
        )
    }

    fn set_vigor(&mut self, unit: &str, energy: i32, health: i32) {
        let e = self.entity_of(unit);
        (self.world.entity_mut(e)).insert((Energy(energy), Health(health)));
    }

    /// Дождаться, пока кот сядет на циновку.
    fn seat(&mut self, unit: &str) {
        for _ in 0..200 {
            let e = self.entity_of(unit);
            let seated = self.world.get::<Acting>(e).is_some();
            if seated && self.world.get::<Path>(e).is_none() {
                let at = self.world.get::<Position>(e).expect("место");
                assert_eq!((at.x, at.y), AT, "сидит на самой циновке");
                return;
            }
            self.tick();
        }
        panic!("{unit} не дошёл до циновки");
    }
}

/// Сел сам, пока спать ещё не хочет; бодрость растёт, здоровье тает — ровно по записи.
#[test]
fn a_cat_trades_health_for_energy() {
    let (mut sim, cat) = world();
    sim.set_vigor(&cat, 14_000, 36_000);
    sim.seat(&cat);
    assert_eq!(sim.job_of(&cat).0, "act");
    let before = sim.vigor(&cat);
    sim.tick_n(10);
    let after = sim.vigor(&cat);
    assert_eq!((after.0 - before.0, after.1 - before.1), (2_400, -400));

    for _ in 0..200 {
        if sim.job_of(&cat).0 != "act" {
            break;
        }
        sim.tick();
    }
    let (energy, health) = sim.vigor(&cat);
    assert!(
        (32_900..=33_300).contains(&energy),
        "встал бодрым: {energy}"
    );
    assert!((32_000..34_000).contains(&health), "и недаром: {health}");
}

/// Здоровье на исходе — встаёт, не доведя себя до лазарета, и второй раз не садится.
#[test]
fn a_worn_cat_stops_before_it_is_hurt() {
    let (mut sim, cat) = world();
    sim.set_vigor(&cat, 14_000, 36_000);
    sim.seat(&cat);
    sim.set_vigor(&cat, 10_000, 26_200);
    let hurt = sim.world.resource::<HealthRules>().hurt;
    for _ in 0..40 {
        sim.tick();
        assert!(sim.vigor(&cat).1 > hurt, "довёл себя до раны");
    }
    assert_ne!(sim.job_of(&cat).0, "act", "встал");

    sim.set_vigor(&cat, 14_000, 29_000);
    for _ in 0..60 {
        sim.tick();
        assert_ne!(sim.job_of(&cat).0, "act", "сил на медитацию нет");
    }
}

/// Потраченное здоровье возвращается во сне — только с аддоном: сама игра здоровых не лечит.
#[test]
fn health_comes_back_in_sleep() {
    let gained = |mut sim: Sim, cat: &str| {
        sim.set_vigor(cat, 5_000, 27_000);
        // До лежанки ещё идти, а в пути здоровье не прибывает.
        for _ in 0..200 {
            if sim.job_of(cat) == ("rest", false) {
                break;
            }
            sim.tick();
        }
        let before = sim.vigor(cat).1;
        sim.tick_n(10);
        assert_eq!(sim.job_of(cat), ("rest", false), "спит");
        sim.vigor(cat).1 - before
    };
    let (sim, cat) = world();
    assert_eq!(gained(sim, &cat), 200);
    let mut plain = opened(Sim::new(CORE).expect("рулсет"));
    plain.without_timeline();
    assert_eq!(gained(plain, &cat), 0);
}

/// Место на одного, а стоящий на нём без дела уступает.
#[test]
fn an_idle_cat_gives_up_the_mat() {
    let (mut sim, cat) = world();
    let mut q = sim.world.query::<&UnitId>();
    let other = (q.iter(&sim.world).map(|u| u.0.clone()))
        .find(|u| *u != cat)
        .expect("второй кот");
    let e = sim.entity_of(&other);
    (sim.world.entity_mut(e))
        .remove::<Path>()
        .insert(Position { x: AT.0, y: AT.1 });
    sim.set_vigor(&other, 36_000, 36_000);
    sim.set_vigor(&cat, 14_000, 36_000);
    sim.seat(&cat);
    sim.tick_n(20);
    let at = sim.world.get::<Position>(e).expect("место");
    assert_ne!((at.x, at.y), AT, "отошёл");

    sim.set_vigor(&other, 14_000, 36_000);
    for _ in 0..30 {
        sim.tick();
        let mut q = sim.world.query::<&Acting>();
        assert!(q.iter(&sim.world).count() <= 1, "на циновке двое");
    }
}

/// Действие переживает загрузку.
#[test]
fn an_action_survives_a_save() {
    let (mut sim, cat) = world();
    sim.set_vigor(&cat, 14_000, 36_000);
    sim.seat(&cat);
    let json = sim.save().expect("снимок");
    let mut sim = Sim::load_from(&with("meditation"), &json).expect("загрузка");
    // Иначе кота тут же уводит сюжетный осмотр входа (§12.435).
    sim.open_rules();
    let before = sim.vigor(&cat).0;
    sim.tick();
    assert_eq!(sim.vigor(&cat).0, before + 240);
}

/// Противоречие в записи — ошибка загрузки, а не кот, который бегает туда-сюда.
#[test]
fn a_broken_action_does_not_load() {
    let good = with("meditation");
    let check = |from: &str, to: &str| {
        assert_eq!(good.matches(from).count(), 1, "{from}");
        Ruleset::read(&good.replacen(from, to, 1)).map(|_| ())
    };
    assert_eq!(check("start: 15000", "start: 16000"), Ok(()));
    for (from, to, want) in [
        ("  tile: mat", "  tile: rug", "«rug»"),
        ("  tile: mat", "  tile: rack", "onto"),
        ("start: 15000", "start: 34000", "energy"),
        ("stop: 26000", "stop: 30000", "health"),
        ("stop: 26000", "stop: 24010", "до раны"),
        ("tick: 240", "tick: -240", "ничего не восполняет"),
        ("tick: -40", "tick: 0", "нулём"),
        ("scale: health", "scale: helth", "«helth»"),
        ("onto: true", "ont: true", "ont"),
    ] {
        let err = check(from, to).expect_err(to);
        assert!(err.contains(want), "{to}: ждали «{want}», а сказано: {err}");
    }
}
