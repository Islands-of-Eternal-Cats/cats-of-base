//! Исследует тему. Раздача и работа — в `research`.

use bevy_ecs::prelude::*;

use super::{Task, saved_link};
use crate::components::Research;

/// Кот занят темой (ссылка на сущность-тему).
#[derive(Component)]
pub(crate) struct Researching(pub(crate) Entity);

impl Task for Researching {
    const WORD: &'static str = "research";
    const LABEL: Option<[&str; 2]> = Some(["идёт в лабораторию", "исследует"]);
    saved_link!();

    fn quit(self, world: &mut World, cat: Entity) {
        if let Some(mut topic) = world.get_mut::<Research>(self.0) {
            // Только себя: ячейка лаборатории принадлежит теме (§12.132), а места
            // заняты другими учёными (§12.163).
            topic.assignees.retain(|&e| e != cat);
        }
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Researching(e)
    }
}
