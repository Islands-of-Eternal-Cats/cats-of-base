//! Цепочка целей (§12.676): группа берёт следующее дело прямо в поле.

use super::lairs::{CAMPS, cats, lair_world};
use super::*;
use crate::hex::spot_code;

/// Мир с логовами, которые сами не растут и не прибавляются.
fn still_world() -> (Sim, usize) {
    let (mut sim, m) = lair_world();
    sim.lair_rules().grows = 0;
    sim.lair_rules().keeps = 0;
    (sim, m)
}

impl Sim {
    fn on_duty_for(&mut self, units: &[&str], def: usize) -> (i32, i32) {
        let team = self.new_squad_of(cats(units));
        assert!(self.set_duty(def, team[0], team[1], true));
        (team[0], team[1])
    }

    fn until_outside(&mut self) -> Entity {
        for _ in 0..200 {
            self.tick();
            if self.field_now().is_some() {
                return self.only_mission();
            }
        }
        panic!("группа не выехала");
    }

    /// Дождаться конца этого выезда.
    fn until_trip_ends(&mut self, trip: Entity) {
        for _ in 0..900 {
            if self.world.get::<Mission>(trip).is_none() {
                return;
            }
            self.tick();
        }
        panic!("выезд не кончился");
    }
}

/// Взяла одно логово — и сразу к следующему, а домой уже после обоих.
#[test]
fn a_group_takes_the_next_target_without_coming_home() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, true);
    sim.put_lair(CAMPS[2], 1, true);
    sim.on_duty_for(&["a", "b"], m);
    let trip = sim.until_outside();
    sim.until_trip_ends(trip);
    assert!(sim.lairs_now().is_empty(), "оба за один выезд");
    assert!(!sim.is_away("a") && !sim.is_away("b"));
}

/// Не по силам — не берёт и в поле: возвращается с тем, что есть.
#[test]
fn a_hard_target_is_left_for_the_player() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, true);
    sim.put_lair(CAMPS[2], 3, true);
    sim.on_duty_for(&["a", "b"], m);
    let trip = sim.until_outside();
    sim.until_trip_ends(trip);
    assert_eq!(sim.lairs_now(), [(CAMPS[2], 3)]);
}

/// Постоянное место в поле не берут: оно держало бы группу снаружи до упаду.
#[test]
fn a_standing_order_waits_for_the_next_trip() {
    let (mut sim, m) = still_world();
    let dump = sim.set_mission(1, 10, &[(0, 1)]);
    sim.put_lair(CAMPS[0], 1, true);
    let (x, y) = sim.on_duty_for(&["a", "b"], m);
    assert!(sim.set_duty(dump, x, y, true));
    let trip = sim.until_outside();
    while sim.world.get::<Mission>(trip).is_some() {
        assert!(sim.world.get::<Mission>(trip).expect("жива").def != dump);
        sim.tick();
    }
    assert!(sim.lairs_now().is_empty());
    let next = sim.until_outside();
    assert_eq!(sim.world.get::<Mission>(next).expect("жива").def, dump);
}

/// Раскрыла логово — и тут же взяла, если оно у неё в обязанностях.
#[test]
fn a_scouting_group_takes_what_it_found() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, false);
    sim.tick();
    let (x, y) = sim.scouts(&["a", "b"]);
    assert!(sim.set_duty(m, x, y, true));
    let trip = sim.until_outside();
    sim.until_trip_ends(trip);
    assert!(sim.lairs_now().is_empty(), "одним выездом");
}

/// Меньше половины ноши — домой: ради горсти крюк не делают.
#[test]
fn a_loaded_group_goes_home() {
    for (paws, left) in [(1, 1), (10, 0)] {
        let (mut sim, m) = still_world();
        sim.world.resource_mut::<MissionRules>().0[m].packs = vec![0];
        sim.put_lair(CAMPS[0], 1, true);
        sim.put_lair(CAMPS[2], 1, true);
        for cat in ["a", "b"] {
            sim.set_carry(cat, paws);
        }
        sim.on_duty_for(&["a", "b"], m);
        let trip = sim.until_outside();
        sim.until_trip_ends(trip);
        assert_eq!(sim.lairs_now().len(), left, "по {paws} на кота");
    }
}

/// Группе снаружи можно приказать, и, исполнив, она возвращается к своим делам.
#[test]
fn a_group_outside_obeys_and_returns_to_its_duties() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, true);
    let (x, y) = sim.on_duty_for(&["a", "b"], m);
    let trip = sim.until_outside();
    assert!(sim.field_go(x, y, spot_code([0, 2])), "свернули по приказу");
    let mut stood = false;
    for _ in 0..200 {
        sim.tick();
        stood |= sim.field_now().is_some_and(|f| f.at == [0, 2]);
        if sim.lairs_now().is_empty() {
            break;
        }
    }
    assert!(stood && sim.lairs_now().is_empty(), "дошли и взяли своё");
    sim.until_trip_ends(trip);
}

/// Группа ещё собирается по своим делам — приказ игрока перебивает и это (§12.686):
/// сходит, куда послали, и вернётся к обязанностям.
#[test]
fn a_gathering_group_takes_the_order_first() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, true);
    let (x, y) = sim.on_duty_for(&["a", "b"], m);
    sim.tick();
    assert_eq!(sim.raid_count(), 1);
    assert!(sim.field_go(x, y, spot_code([0, 2])));
    assert_eq!(sim.raid_count(), 1, "заявка сменилась, а не прибавилась");
    let mut stood = false;
    for _ in 0..400 {
        sim.tick();
        stood |= sim.field_now().is_some_and(|f| f.at == [0, 2]);
        if sim.lairs_now().is_empty() {
            break;
        }
    }
    assert!(
        stood && sim.lairs_now().is_empty(),
        "сперва приказ, потом своё"
    );
}

/// Обязанности сняли в пути — начатое доводят и едут домой, а не стоят в поле.
#[test]
fn a_group_relieved_on_the_way_comes_home() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, true);
    sim.put_lair(CAMPS[2], 1, true);
    let (x, y) = sim.on_duty_for(&["a", "b"], m);
    let trip = sim.until_outside();
    assert!(sim.drop_duties(x, y));
    sim.until_trip_ends(trip);
    assert_eq!(sim.lairs_now().len(), 1, "второго без обязанности не берут");
    sim.tick_n(5);
    assert_eq!(sim.raid_count(), 0);
}

/// Цель исчезла, пока шли, — группа сворачивает к другой.
#[test]
fn a_group_turns_to_another_target_when_its_own_is_gone() {
    let (mut sim, m) = still_world();
    sim.put_lair(CAMPS[0], 1, true);
    sim.on_duty_for(&["a", "b"], m);
    let trip = sim.until_outside();
    let mut places = sim.world.resource_mut::<MapPlaces>();
    places.cells.clear();
    sim.put_lair(CAMPS[2], 1, true);
    sim.until_trip_ends(trip);
    assert!(sim.lairs_now().is_empty(), "взяли другое тем же выездом");
}
