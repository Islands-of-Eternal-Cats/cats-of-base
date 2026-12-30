//! Чем кот бывает занят — **один список на все фильтры** (§12.591).
//!
//! Раньше каждый раздатчик перечислял задачи сам, и забытая в одном месте
//! строка ничего не роняла, а тихо перехватывала кота. Новая задача
//! дописывается в `tasks!` — и её видят все.

use super::{
    Assignment, Away, Crafting, Eating, Equipping, Haul, Healing, OnDuty, Order, Path, Refilling,
    Researching, Rest, Squad, Study, Treating,
};
use bevy_ecs::prelude::{Or, With, Without};
use bevy_ecs::query::QueryData;

macro_rules! tasks {
    (
        work { $($job:ident: $work:ident),+ $(,)? }
        lying { $($pose:ident: $lie:ident),+ $(,)? }
    ) => {
        /// Ни одного дела **на базе**. Отряд сюда не входит: боец на сборе
        /// ещё вправе одеться (§12.34), и в своей клетке он стоит законно.
        pub(crate) type NoWork = ($(Without<$work>,)+ $(Without<$lie>,)+);

        /// Занят хоть чем-то: дополнение к [`NoTask`].
        pub(crate) type Tasked = Or<($(With<$work>,)+ $(With<$lie>,)+ With<Squad>)>;

        /// Работа — то, что у кота отбирают сон, рана и приказ
        /// (`needs::release_work`).
        pub(crate) type Work = ($($work,)+);

        /// Всё, чем кот занят, одним запросом (§12.595): из него `Busy::of`
        /// собирает подпись карточки, расход бодрости и «застрял».
        #[derive(QueryData)]
        pub(crate) struct Doing {
            pub(crate) order: Option<&'static Order>,
            pub(crate) path: Option<&'static Path>,
            $(pub(crate) $job: Option<&'static $work>,)+
            $(pub(crate) $pose: Option<&'static $lie>,)+
            pub(crate) squad: Option<&'static Squad>,
            pub(crate) away: Option<&'static Away>,
        }

        impl DoingItem<'_, '_> {
            /// Ни одной задачи — тот же ответ, что у фильтра [`NoTask`].
            pub(crate) fn idle(&self) -> bool {
                $(self.$job.is_none() &&)+ $(self.$pose.is_none() &&)+ self.squad.is_none()
            }
        }

        /// Все задачи поимённо — сторожу в `tests/tasks.rs`.
        #[cfg(test)]
        pub(crate) const TASKS: &[&str] =
            &[$(stringify!($work),)+ $(stringify!($lie),)+ stringify!(Squad)];
    };
}

tasks! {
    work {
        assignment: Assignment,
        haul: Haul,
        study: Study,
        researching: Researching,
        crafting: Crafting,
        equipping: Equipping,
        eating: Eating,
        refilling: Refilling,
        treating: Treating,
        duty: OnDuty,
    }
    // Лежащего с места не снимают ни сон, ни рана: эти двое сами и есть причина.
    lying {
        rest: Rest,
        healing: Healing,
    }
}

/// Ни одной задачи: ни дела на базе, ни отряда.
pub(crate) type NoTask = (NoWork, Without<Squad>);

/// **Кот свободен** — то, с чего начинает любой раздатчик: задачи нет, он на
/// базе и никуда не идёт. `Away` отдельно от `Squad`: пленного нет на базе, а
/// отряда за ним больше нет (§12.40).
///
/// Приписки (`Enlisted`, `Posted`, `Enrolled`…) сюда не входят: это
/// конфигурация, а не занятость.
pub(crate) type Free = (NoTask, Without<Away>, Without<Path>);
