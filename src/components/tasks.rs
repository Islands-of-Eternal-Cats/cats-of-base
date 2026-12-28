//! Чем кот бывает занят — **один список на все фильтры** (§12.591).
//!
//! Раньше каждый раздатчик перечислял задачи сам, и забытая в одном месте
//! строка ничего не роняла, а тихо перехватывала кота. Новая задача
//! дописывается в `tasks!` — и её видят все.

use super::{
    Assignment, Away, Crafting, Eating, Equipping, Haul, Healing, OnDuty, Path, Researching, Rest,
    Squad, Study, Treating,
};
use bevy_ecs::prelude::{Or, With, Without};

macro_rules! tasks {
    ($($task:ident),+ $(,)?) => {
        /// Ни одного дела **на базе**. Отряд сюда не входит: боец на сборе
        /// ещё вправе одеться (§12.34), и в своей клетке он стоит законно.
        pub(crate) type NoWork = ($(Without<$task>,)+);

        /// Занят хоть чем-то: дополнение к [`NoTask`].
        pub(crate) type Tasked = Or<($(With<$task>,)+ With<Squad>)>;

        /// Все задачи поимённо — сторожу в `tests/tasks.rs`.
        #[cfg(test)]
        pub(crate) const TASKS: &[&str] = &[$(stringify!($task),)+ stringify!(Squad)];
    };
}

tasks!(
    Assignment,
    Haul,
    Rest,
    Study,
    Researching,
    Crafting,
    Equipping,
    Eating,
    Healing,
    Treating,
    OnDuty,
);

/// Ни одной задачи: ни дела на базе, ни отряда.
pub(crate) type NoTask = (NoWork, Without<Squad>);

/// **Кот свободен** — то, с чего начинает любой раздатчик: задачи нет, он на
/// базе и никуда не идёт. `Away` отдельно от `Squad`: пленного нет на базе, а
/// отряда за ним больше нет (§12.40).
///
/// Приписки (`Enlisted`, `Posted`, `Enrolled`…) сюда не входят: это
/// конфигурация, а не занятость.
pub(crate) type Free = (NoTask, Without<Away>, Without<Path>);
