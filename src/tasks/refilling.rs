//! Восполняет свою шкалу (§12.634). Сами шкалы — в `meters`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, saved_whole};
use crate::components::*;
use crate::jobs::{held_cells, work_spot, worked_cells};
use crate::map::BaseMap;
use crate::path::Reach;

/// Кот восполняет свою шкалу у тайла с `fills` (§12.634) — или идёт к нему.
#[derive(Component, Clone, Serialize, Deserialize)]
pub(crate) struct Refilling {
    /// Индекс палитры `meters:`.
    pub(crate) meter: usize,
    /// Клетка, которая восполняет: она занята этим котом. Стоит он рядом с ней.
    pub(crate) spot: (i32, i32),
}

impl Task for Refilling {
    const WORD: &'static str = "refill";
    saved_whole!();

    #[cfg(test)]
    fn sample(_: Entity) -> Self {
        Refilling {
            meter: 1,
            spot: (5, 4),
        }
    }
}

/// Отправляет свободных котов восполнить просевшую шкалу.
///
/// Стоит сразу за сном: это тоже потребность, и она впереди работ. Начатого дела не
/// срывает. Место на одного: занято то, к которому уже идут. Коты — по `id`, места — по
/// клетке (§11).
pub(crate) fn assign_refill(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<MeterRules>,
    mut commands: Commands,
    cats: Query<(Entity, &UnitId, &Position, &Meters), Free>,
    going: Query<&Refilling>,
    everyone: Query<(&Position, Option<&Path>), (With<UnitId>, Without<Away>)>,
) {
    let mut low: Vec<(&str, Entity, (i32, i32), usize)> = (cats.iter())
        .flat_map(|(cat_e, id, pos, meters)| {
            (rules.0.iter().zip(&meters.0).enumerate())
                .filter(|(_, (rule, level))| **level < rule.low)
                .map(move |(i, _)| (id.0.as_str(), cat_e, (pos.x, pos.y), i))
        })
        .collect();
    if low.is_empty() {
        return;
    }
    low.sort_unstable_by_key(|&(id, _, _, meter)| (id, meter));

    let mut taken: Vec<(i32, i32)> = going.iter().map(|r| r.spot).collect();
    let mut held = held_cells(everyone.iter());
    let mut sent: Option<Entity> = None;
    for (_, cat_e, from, meter) in low {
        if sent == Some(cat_e) {
            continue; // уже идёт за другой шкалой
        }
        let mut free = (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|&(x, y)| tiles.fill_of(map.tile_at(x, y), meter) > 0)
            .filter(|cell| !taken.contains(cell))
            .peekable();
        if free.peek().is_none() {
            continue; // восполнить негде — кот работает дальше
        }
        let reach = Reach::all(&map, &tiles, from);
        let found = free
            .filter_map(|cell| {
                let (at, d) = work_spot(&map, &tiles, &reach, cell, &held)?;
                Some((d, cell, at))
            })
            .min_by_key(|&(d, cell, _)| (d, cell.1, cell.0));
        let Some((_, spot, at)) = found else {
            continue;
        };
        taken.push(spot);
        held.push(at);
        sent = Some(cat_e);
        commands.entity(cat_e).insert((
            Refilling { meter, spot },
            Path {
                steps: reach.path_to(at.0, at.1).unwrap_or_default(),
            },
        ));
    }
}

/// Дошедший стоит у места, пока шкала не полна. Место снесли или кота с него согнали —
/// задача снимается, и раздатчик найдёт другое.
pub(crate) fn work_refill(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<MeterRules>,
    mut commands: Commands,
    mut cats: Query<(Entity, &Position, &Refilling, &mut Meters), Without<Path>>,
) {
    for (cat_e, pos, job, mut meters) in &mut cats {
        let rate = tiles.fill_of(map.tile_at(job.spot.0, job.spot.1), job.meter);
        let max = rules.0.get(job.meter).map_or(0, |r| r.max);
        let near = worked_cells(&map, &tiles, (pos.x, pos.y)).contains(&job.spot);
        let level = meters.0.get_mut(job.meter).filter(|_| near && rate > 0);
        let full = level.is_none_or(|level| {
            *level = (*level + rate).min(max);
            *level >= max
        });
        if full {
            commands.entity(cat_e).remove::<Refilling>();
        }
    }
}
