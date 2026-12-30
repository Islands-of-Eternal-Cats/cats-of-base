//! Свои шкалы кота (§12.634): мана, пси-энергия — всё, что рулсет назовёт в `meters:`.
//!
//! Ветки по имени шкалы здесь нет и быть не должно. Что шкала умеет, говорит запись:
//! как меняется от занятия кота (`tick`), с какого уровня он идёт её восполнять (`low`)
//! и чего стоит пустая (`starve`). Восполняет её тайл (`fills`), тратит заказ (`spends`).
//!
//! Бодрость, сытость и здоровье записью не описаны: у них свои повадки — сон на лежанке, еда
//! из кучи, койка и медик, — и общих полей на это не хватает.
//!
//! **За пределами базы шкала стоит** (как усталость, §12.22): снаружи её двигает только
//! `spends` заказа, и потому ворота перед выходом считают то же, что потом спишет `pay`.
//!
//! Поход к месту, где шкалы двигают нарочно, — в `tasks/acting.rs` (§12.640): там и здесь
//! бодрость, сытость и здоровье равны своим шкалам (`Scale`).

use bevy_ecs::prelude::*;
use bevy_ecs::query::QueryData;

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

/// Уровни всех шкал кота одним запросом: бодрость, сытость, здоровье и свои (§12.640).
/// Какой шкалы у кота нет, той нет и в ответе.
#[derive(QueryData)]
#[query_data(mutable)]
pub(crate) struct Levels {
    energy: Option<&'static mut Energy>,
    fed: Option<&'static mut Fed>,
    health: Option<&'static mut Health>,
    meters: Option<&'static mut Meters>,
}

impl LevelsReadOnlyItem<'_, '_> {
    pub(crate) fn of(&self, scale: Scale) -> Option<i32> {
        match scale {
            Scale::Energy => self.energy.map(|x| x.0),
            Scale::Food => self.fed.map(|x| x.0),
            Scale::Health => self.health.map(|x| x.0),
            Scale::Meter(i) => self.meters.and_then(|x| x.0.get(i)).copied(),
        }
    }
}

impl LevelsItem<'_, '_> {
    pub(crate) fn of(&self, scale: Scale) -> Option<i32> {
        match scale {
            Scale::Energy => self.energy.as_ref().map(|x| x.0),
            Scale::Food => self.fed.as_ref().map(|x| x.0),
            Scale::Health => self.health.as_ref().map(|x| x.0),
            Scale::Meter(i) => self.meters.as_ref().and_then(|x| x.0.get(i)).copied(),
        }
    }

    pub(crate) fn shift(&mut self, scale: Scale, step: i32, max: i32) {
        let level = match scale {
            Scale::Energy => self.energy.as_mut().map(|x| &mut x.0),
            Scale::Food => self.fed.as_mut().map(|x| &mut x.0),
            Scale::Health => self.health.as_mut().map(|x| &mut x.0),
            Scale::Meter(i) => self.meters.as_mut().and_then(|x| x.0.get_mut(i)),
        };
        if let Some(level) = level {
            *level = (*level + step).clamp(0, max);
        }
    }
}

/// Двигает ли эту шкалу действие, которым кот занят **на месте**: тогда занятие её не
/// трогает — ни расход бодрости, ни `tick` шкалы.
pub(crate) fn held_by_action(rules: &ActionRules, doing: &DoingItem, scale: Scale) -> bool {
    doing.path.is_none()
        && (doing.acting.and_then(|a| rules.0.get(a.action)))
            .is_some_and(|rule| rule.steps.iter().any(|s| s.scale == scale))
}

/// Шкалы меняются от того, чем кот занят, — тем же разбором, каким тратится бодрость
/// (`Toil`, §12.99): `tick` своих шкал и `drifts:` любых (§12.640). Здоровье лежащего
/// раненым ведёт `heal`.
pub(crate) fn tick_scales(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<DriftRules>,
    actions: Res<ActionRules>,
    mut cats: Query<(&Position, Levels, Doing), (With<UnitId>, Without<Away>)>,
) {
    if rules.0.is_empty() {
        return;
    }
    for (pos, mut levels, doing) in &mut cats {
        let bed = tiles.rest_of(map.tile_at(pos.x, pos.y)) > 0;
        let toil = Toil::of(&Busy::of(&doing, bed));
        for drift in &rules.0 {
            let step = match toil {
                Toil::Working => drift.tick.work,
                Toil::Walking => drift.tick.walk,
                Toil::Idle => drift.tick.idle,
                Toil::Lying => drift.tick.sleep,
            };
            let healing = drift.scale == Scale::Health && doing.healing.is_some();
            if step != 0 && !healing && !held_by_action(&actions, &doing, drift.scale) {
                levels.shift(drift.scale, step, drift.max);
            }
        }
    }
}
