//! Действие на месте (§12.640): кот сам идёт к тайлу, стоит у него и двигает свои шкалы.
//! Алтарь, циновка, всякий тайл с `fills`. Чем действия отличаются, говорят записи
//! `actions:`, ветки по имени здесь нет. Шкалы — в `meters`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, saved_whole};
use crate::components::*;
use crate::jobs::{held_cells, work_spot, worked_cells};
use crate::map::BaseMap;
use crate::meters::Levels;
use crate::path::Reach;

/// Кот занят действием — или идёт к его месту.
#[derive(Component, Clone, Serialize, Deserialize)]
pub(crate) struct Acting {
    /// Индекс палитры `ActionRules`.
    pub(crate) action: usize,
    /// Клетка места: она занята этим котом.
    pub(crate) spot: (i32, i32),
}

impl Task for Acting {
    const WORD: &'static str = "act";
    saved_whole!();

    #[cfg(test)]
    fn sample(_: Entity) -> Self {
        Acting {
            action: 1,
            spot: (5, 4),
        }
    }
}

/// Отправляет свободных котов к месту действия, когда того просят их шкалы.
///
/// Стоит сразу за сном: это тоже потребность, и она впереди работ. Начатого дела не
/// срывает. Место на одного: занято то, к которому уже идут. Коты — по `id`, из
/// подходящих мест берут ближайшее, ничью решают действие и клетка (§11).
pub(crate) fn assign_action(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<ActionRules>,
    mut commands: Commands,
    cats: Query<(Entity, &UnitId, &Position, Levels), Free>,
    going: Query<&Acting>,
    everyone: Query<(&Position, Option<&Path>), (With<UnitId>, Without<Away>)>,
) {
    if rules.0.is_empty() {
        return;
    }
    let mut keen: Vec<(&str, Entity, (i32, i32), Vec<usize>)> = (cats.iter())
        .map(|(cat_e, id, pos, levels)| {
            let wants = (rules.0.iter().enumerate())
                .filter(|(_, rule)| rule.starts(|scale| levels.of(scale)))
                .map(|(i, _)| i)
                .collect();
            (id.0.as_str(), cat_e, (pos.x, pos.y), wants)
        })
        .filter(|(.., wants): &(_, _, _, Vec<usize>)| !wants.is_empty())
        .collect();
    if keen.is_empty() {
        return;
    }
    keen.sort_unstable_by_key(|&(id, ..)| id);

    let mut taken: Vec<(i32, i32)> = going.iter().map(|a| a.spot).collect();
    let mut held = held_cells(everyone.iter());
    for (_, cat_e, from, wants) in keen {
        let mut free = (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|cell| !taken.contains(cell))
            .flat_map(|cell| wants.iter().map(move |&action| (action, cell)))
            .filter(|&(action, (x, y))| rules.0[action].tile == map.tile_at(x, y))
            .peekable();
        if free.peek().is_none() {
            continue; // негде — кот работает дальше
        }
        let reach = Reach::all(&map, &tiles, from);
        let found = free
            .filter_map(|(action, cell)| {
                // На само место идут и под стоящего там бездельника: его отодвинет
                // `spread_units`, как с лежанки.
                let (at, d) = match rules.0[action].onto {
                    true => (cell, reach.dist_at(cell.0, cell.1)?),
                    false => work_spot(&map, &tiles, &reach, cell, &held)?,
                };
                Some((d, action, cell, at))
            })
            .min_by_key(|&(d, action, cell, _)| (d, action, cell.1, cell.0));
        let Some((_, action, spot, at)) = found else {
            continue;
        };
        taken.push(spot);
        held.push(at);
        commands.entity(cat_e).insert((
            Acting { action, spot },
            Path {
                steps: reach.path_to(at.0, at.1).unwrap_or_default(),
            },
        ));
    }
}

/// Дошедший двигает свои шкалы, пока не пора вставать. Место снесли или кота с него
/// согнали — задача снимается, и раздатчик найдёт другое.
pub(crate) fn work_action(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<ActionRules>,
    mut commands: Commands,
    mut cats: Query<(Entity, &Position, &Acting, Levels), Without<Path>>,
) {
    for (cat_e, pos, job, mut levels) in &mut cats {
        let at = (pos.x, pos.y);
        let rule = (rules.0.get(job.action))
            .filter(|rule| rule.tile == map.tile_at(job.spot.0, job.spot.1))
            .filter(|rule| match rule.onto {
                true => at == job.spot,
                false => worked_cells(&map, &tiles, at).contains(&job.spot),
            });
        let done = rule.is_none_or(|rule| {
            for step in &rule.steps {
                levels.shift(step.scale, step.tick, step.max);
            }
            rule.ends(|scale| levels.of(scale))
        });
        if done {
            commands.entity(cat_e).remove::<Acting>();
        }
    }
}
