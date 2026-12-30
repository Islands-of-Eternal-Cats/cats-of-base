//! Спит или идёт спать. Раздача, сон и пороги — в `needs`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, saved_whole};
use crate::movement::JOB_REST;

/// Кот отдыхает. Фаза отдельно не хранится, её задаёт наличие маршрута: с
/// `Path` кот идёт к лежанке, без — уже спит (так же устроен `Haul`, §12.15).
///
/// Свободным спящий не считается: `Free` собран из `task_table!` (§12.635).
#[derive(Component, Clone, Serialize, Deserialize)]
pub(crate) struct Rest {
    /// Занятая лежанка: клетка, к которой кот идёт или на которой уже спит.
    /// `None` — кот свалился от истощения где стоял, места он не занимает
    /// (кроме случая, когда упал прямо на лежанку — это видно по позиции).
    ///
    /// Занятость лежанки живёт здесь, а не отдельным claim: она снимается
    /// вместе с задачей — просыпанием, приказом игрока, чем угодно (§12.20).
    pub(crate) spot: Option<(i32, i32)>,
}

impl Task for Rest {
    const WORD: &'static str = JOB_REST;
    saved_whole!();

    #[cfg(test)]
    fn sample(_: Entity) -> Self {
        Rest { spot: Some((0, 1)) }
    }
}
