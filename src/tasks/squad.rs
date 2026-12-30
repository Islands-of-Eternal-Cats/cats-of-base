//! В отряде: сбор и вылазка. Всё поведение — в `missions`.

use bevy_ecs::prelude::*;

use super::{Task, saved_link};

/// Кот в отряде (ссылка на сущность-миссию).
/// В списке занятий стоит отдельно (§12.591): боец на сборе ещё одевается.
#[derive(Component)]
pub(crate) struct Squad(pub(crate) Entity);

impl Task for Squad {
    const WORD: &'static str = "squad";
    saved_link!();

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Squad(e)
    }
}
