//! Свои шкалы кота (§12.634): мана, пси-энергия — всё, что рулсет назовёт в `meters:`.
//!
//! Ветки по имени шкалы здесь нет и быть не должно. Что шкала умеет, говорит запись:
//! как меняется от занятия кота (`tick`), с какого уровня он идёт её восполнять (`low`)
//! и чего стоит пустая (`starve`). Восполняет её тайл (`fills`), тратит заказ (`spends`).
//!
//! Бодрость, сытость и здоровье сюда не входят: у них свои повадки — сон на лежанке, еда
//! из кучи, койка и медик, — и общими полями они не описываются.
//!
//! **За пределами базы шкала стоит** (как усталость, §12.22): снаружи её двигает только
//! `spends` заказа, и потому ворота перед выходом считают то же, что потом спишет `pay`.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::{held_cells, work_spot, worked_cells};
use crate::map::BaseMap;
use crate::movement::Busy;
use crate::needs::Toil;
use crate::path::Reach;

/// Во сколько раз быстрее горит бодрость из-за пустых шкал. Ноль в `starve` — даром.
pub(crate) fn burn(rules: &MeterRules, meters: Option<&Meters>) -> i32 {
    let levels = meters.map_or(&[][..], |m| &m.0);
    (rules.0.iter().zip(levels))
        .filter(|(_, level)| **level <= 0)
        .map(|(rule, _)| rule.starve.max(1))
        .product()
}

/// Чего коту не хватит на плату заказа: шкала и недостача в её очках. Одно выражение на
/// заявку, приказ отряду снаружи и карточку.
pub(crate) fn short_of(meters: Option<&Meters>, spends: &[(usize, i32)]) -> Option<(usize, i32)> {
    let level = |i: usize| meters.and_then(|m| m.0.get(i)).copied().unwrap_or(0);
    (spends.iter())
        .map(|&(i, cost)| (i, cost - level(i)))
        .find(|&(_, short)| short > 0)
}

/// Списать плату заказа с работавших — на конце работы, чем бы она ни кончилась.
pub(crate) fn pay(world: &mut World, hands: &[Entity], spends: &[(usize, i32)]) {
    for &cat in hands {
        let Some(mut meters) = world.get_mut::<Meters>(cat) else {
            continue;
        };
        for &(i, cost) in spends {
            if let Some(level) = meters.0.get_mut(i) {
                *level = (*level - cost).max(0);
            }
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

/// Шкалы меняются от того, чем кот занят, — тем же разбором, каким тратится бодрость
/// (`Toil`, §12.99). Ту, что кот сейчас восполняет, занятие не трогает.
pub(crate) fn tick_meters(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<MeterRules>,
    mut cats: Query<(&Position, &mut Meters, Doing), (With<UnitId>, Without<Away>)>,
) {
    for (pos, mut meters, doing) in &mut cats {
        let bed = tiles.rest_of(map.tile_at(pos.x, pos.y)) > 0;
        let toil = Toil::of(&Busy::of(&doing, bed));
        let filling = doing.refilling.map(|r| r.meter);
        for (i, (rule, level)) in rules.0.iter().zip(&mut meters.0).enumerate() {
            let step = match toil {
                Toil::Working => rule.tick.work,
                Toil::Walking => rule.tick.walk,
                Toil::Idle => rule.tick.idle,
                Toil::Lying => rule.tick.sleep,
            };
            if step != 0 && filling != Some(i) {
                *level = (*level + step).clamp(0, rule.max);
            }
        }
    }
}
