//! Строит или разбирает. Раздача и работа — в `jobs`.

use bevy_ecs::prelude::*;

use super::{Task, saved_link};
use crate::components::Blueprint;

/// Кот назначен на джоб постройки (ссылка на сущность-чертёж).
#[derive(Component)]
pub(crate) struct Assignment(pub(crate) Entity);

impl Task for Assignment {
    const WORD: &'static str = "build";
    const LABEL: Option<[&str; 2]> = Some(["идёт на площадку", "строит"]);
    saved_link!();

    fn quit(self, world: &mut World, _cat: Entity) {
        if let Some(mut site) = world.get_mut::<Blueprint>(self.0) {
            site.assignee = None;
        }
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Assignment(e)
    }
}
