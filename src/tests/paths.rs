//! Пути: BFS по построенному полу.

use super::sim_from;
use crate::components::TileRules;
use crate::map::BaseMap;
use crate::path::{Reach, find_path};
use crate::sim::Sim;

#[test]
fn path_crosses_connected_floor() {
    let sim = sim_from(&["#####", "#...#", "#####"]);
    let rules = sim.world.resource::<crate::components::TileRules>();
    let map = sim.world.resource::<BaseMap>();
    let path = find_path(map, rules, (1, 1), (3, 1)).expect("путь должен быть");
    // Маршрут развёрнут: последний элемент — следующий шаг, первый — цель.
    assert_eq!(path.first(), Some(&(3, 1)));
    assert_eq!(path.last(), Some(&(2, 1)));
}

#[test]
fn no_path_across_gap() {
    let sim = sim_from(&["#####", "#.#.#", "#####"]);
    let rules = sim.world.resource::<crate::components::TileRules>();
    let map = sim.world.resource::<BaseMap>();
    assert!(find_path(map, rules, (1, 1), (3, 1)).is_none());
}

/// Свойство, на котором держится выход из ямы: старт может быть непроходим.
/// Кот на снесённой клетке всё ещё умеет проложить маршрут наружу.
#[test]
fn path_starts_from_unwalkable_tile() {
    let sim = sim_from(&["#####", "#...#", "#####"]);
    let mut sim = sim;
    sim.force_tile(1, 1, -1);
    let rules = sim.world.resource::<crate::components::TileRules>();
    let map = sim.world.resource::<BaseMap>();
    assert!(!map.walkable(rules, 1, 1));
    assert!(find_path(map, rules, (1, 1), (3, 1)).is_some());
}

fn walk(sim: &Sim, from: (i32, i32)) -> Reach {
    let map = sim.world.resource::<BaseMap>();
    Reach::all(map, sim.world.resource::<TileRules>(), from)
}

/// Пока карта прежняя, обход из клетки считается один раз (§12.607) — и тик,
/// в котором кучи не двигались, его не сбрасывает.
#[test]
fn a_walk_is_kept_while_the_map_stands_still() {
    let mut sim = sim_from(&["#####", "#...#", "#####"]);
    sim.put_item(2, 1, 0, 40);
    sim.tick_n(2);
    let first = walk(&sim, (1, 1));
    assert!(first.same_walk(&walk(&sim, (1, 1))));
    sim.tick_n(3);
    assert!(first.same_walk(&walk(&sim, (1, 1))), "кучи лежат");
}

/// Снесённый и поставленный тайл виден обходу сразу, без тика.
#[test]
fn a_changed_tile_forgets_the_walks() {
    let mut sim = sim_from(&["#####", "#...#", "#####"]);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), Some(4));
    sim.world.resource_mut::<BaseMap>().set(2, 1, -1);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), None);
    sim.world.resource_mut::<BaseMap>().set(2, 1, 0);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), Some(4));
}

/// Завал версию карты не двигает, но цену пути меняет — и обходы вместе с ней.
#[test]
fn a_changed_clutter_forgets_the_walks() {
    let mut sim = sim_from(&["#####", "#...#", "#####"]);
    let version = sim.world.resource::<BaseMap>().version;
    let clean = walk(&sim, (1, 1)).dist_at(3, 1).expect("дойти можно");
    sim.world.resource_mut::<BaseMap>().set_drag([((2, 1), 3)]);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), Some(clean + 3));
    sim.world.resource_mut::<BaseMap>().set_drag([]);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), Some(clean));
    assert_eq!(sim.world.resource::<BaseMap>().version, version);
}

/// Загрузка подменяет клетки мимо `set`: обход прежней карты её не переживает.
#[test]
fn a_loaded_map_forgets_the_walks() {
    let mut sim = sim_from(&["#####", "#...#", "#####"]);
    sim.tick_n(1);
    let file = crate::save::capture(&sim.world, 0);
    sim.world.resource_mut::<BaseMap>().set(2, 1, -1);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), None);
    crate::save::restore(&mut sim.world, &file);
    assert_eq!(walk(&sim, (1, 1)).dist_at(3, 1), Some(4));
}
