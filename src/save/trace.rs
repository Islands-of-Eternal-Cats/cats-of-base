//! Отладочный журнал команд (§12.45).

use bevy_ecs::prelude::*;

use crate::components::*;

/// Потолок отладочного журнала. Команд игрока за партию — сотни, а не сотни
/// тысяч, но журнал единственное, что росло бы неограниченно, поэтому предел
/// есть: старое вытесняется, «как игрок дошёл» остаётся про последнее.
pub(crate) const TRACE_MAX: usize = 5000;

/// Записать команду игрока в отладочный журнал (§12.45).
///
/// Зовётся из фасада, и только оттуда: команда игрока — это вызов фасада, а
/// второе место записи означало бы журнал, расходящийся с тем, что игрок делал.
pub(crate) fn note(world: &mut World, cmd: impl Into<String>) {
    let tick = world.resource::<SimTime>().tick;
    let mut trace = world.resource_mut::<Trace>();
    if trace.0.len() >= TRACE_MAX {
        trace.0.pop_front();
    }
    trace.0.push_back(TraceEntry {
        tick,
        cmd: cmd.into(),
    });
}
