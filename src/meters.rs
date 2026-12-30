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
//!
//! Поход к месту, где восполняют, — в `tasks/refilling.rs`.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;
use crate::movement::Busy;
use crate::needs::Toil;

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
