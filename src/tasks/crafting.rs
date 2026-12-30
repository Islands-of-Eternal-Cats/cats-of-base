//! Работает над заказом. Раздача и работа — в `crafting`.

use bevy_ecs::prelude::*;

use super::{Task, saved_link};
use crate::components::Craft;

/// Кот занят заказом (ссылка на сущность-заказ).
#[derive(Component)]
pub(crate) struct Crafting(pub(crate) Entity);

impl Task for Crafting {
    const WORD: &'static str = "craft";
    const LABEL: Option<[&str; 2]> = Some(["идёт в мастерскую", "работает в мастерской"]);
    saved_link!();

    fn quit(self, world: &mut World, _cat: Entity) {
        if let Some(mut order) = world.get_mut::<Craft>(self.0) {
            // Только исполнителя: ячейка станка принадлежит заказу (§12.96). Снятая
            // здесь, она стоила бы ему станка и оплаченной штуки (§12.30).
            order.assignee = None;
        }
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Crafting(e)
    }
}
