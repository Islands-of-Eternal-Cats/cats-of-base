//! Лечит раненого. Раздача и работа — в `health`.

use bevy_ecs::prelude::*;

use super::{Task, saved_link};

/// Кот лечит раненого (ссылка на пациента).
#[derive(Component)]
pub(crate) struct Treating(pub(crate) Entity);

impl Task for Treating {
    const WORD: &'static str = "treat";
    const LABEL: Option<[&str; 2]> = Some(["идёт к раненому", "лечит раненого"]);
    saved_link!();

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Treating(e)
    }
}
