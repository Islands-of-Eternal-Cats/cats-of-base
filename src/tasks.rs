//! Чем кот бывает занят: по файлу на занятие и один список (§12.591, §12.635, §12.636).
//!
//! Новое занятие — файл в `tasks/` с компонентом и его [`Task`], строка в `task_table!`
//! и место его систем в `schedule`. Фильтры раздатчиков, слово карточки, расход
//! бодрости, запись в файл и сторожа выходят отсюда сами.
//!
//! Системы крупных занятий живут в своих модулях (`hauling`, `study`, `missions`…):
//! шапка файла говорит, где.

use bevy_ecs::prelude::*;
use bevy_ecs::query::QueryData;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::components::{Away, Order, Path};

mod assignment;
mod crafting;
mod duty;
mod eating;
mod equipping;
mod haul;
mod healing;
mod refilling;
mod researching;
mod rest;
mod squad;
mod study;
mod treating;

pub(crate) use assignment::*;
pub(crate) use crafting::*;
pub(crate) use duty::*;
pub(crate) use eating::*;
pub(crate) use equipping::*;
pub(crate) use haul::*;
pub(crate) use healing::*;
pub(crate) use refilling::*;
pub(crate) use researching::*;
pub(crate) use rest::*;
pub(crate) use squad::*;
pub(crate) use study::*;
pub(crate) use treating::*;

/// Ссылка в файл: сущность — в её номер в списке снимка.
pub(crate) type ToNumber<'a> = &'a dyn Fn(Entity) -> Option<u32>;
/// И обратно.
pub(crate) type ToEntity<'a> = &'a dyn Fn(u32) -> Option<Entity>;

/// Занятие кота — всё, что о нём знают остальные.
pub(crate) trait Task: Component + Sized {
    /// Слово занятия: `job` в снимке.
    const WORD: &'static str;

    /// Фраза карточки: «идёт» и «делает». `None` — одной фразы мало, и её собирает
    /// `jobLabel` вида.
    const LABEL: Option<[&'static str; 2]> = None;

    /// Что едет в файл. Ссылки на сущности — номерами.
    type Dto: Serialize + DeserializeOwned;

    /// `None` — ссылка в никуда: кот загрузится свободным.
    fn save(&self, at: ToNumber) -> Option<Self::Dto>;
    fn load(dto: &Self::Dto, at: ToEntity) -> Option<Self>;

    /// Занятие отобрали: отпустить работу, если она помнит исполнителя. Забытая
    /// площадка навсегда осталась бы за спящим.
    fn quit(self, _world: &mut World, _cat: Entity) {}

    /// Образец для сторожей: каждое поле — своё, не пустое. `e` — для ссылок.
    #[cfg(test)]
    fn sample(e: Entity) -> Self;
}

/// Занятие без ссылок едет в файл как есть.
macro_rules! saved_whole {
    () => {
        type Dto = Self;

        fn save(&self, _: super::ToNumber) -> Option<Self> {
            Some(self.clone())
        }

        fn load(dto: &Self, _: super::ToEntity) -> Option<Self> {
            Some(dto.clone())
        }
    };
}
use saved_whole;

/// Занятие, которое целиком и есть ссылка на свою работу.
macro_rules! saved_link {
    () => {
        type Dto = u32;

        fn save(&self, at: super::ToNumber) -> Option<u32> {
            at(self.0)
        }

        fn load(dto: &u32, at: super::ToEntity) -> Option<Self> {
            at(*dto).map(Self)
        }
    };
}
use saved_link;

macro_rules! task_table {
    (
        lying { $($pose:ident: $lie:ident,)+ }
        errand { $($trip:ident: $err:ident,)+ }
        squad { $squad:ident: $team:ident, }
        work { $($job:ident: $work:ident,)+ }
    ) => {
        /// Не лежит: ни сна, ни лечения.
        pub(crate) type Upright = ($(Without<$lie>,)+);

        /// Не отлучился по своей нужде: ни еды, ни своей шкалы, ни снаряжения.
        pub(crate) type NoErrand = ($(Without<$err>,)+);

        /// Ни одного дела **на базе**. Отряд сюда не входит: боец на сборе
        /// ещё вправе одеться (§12.34), и в своей клетке он стоит законно.
        pub(crate) type NoWork = (Upright, NoErrand, $(Without<$work>,)+);

        /// Занят хоть чем-то: дополнение к [`NoTask`].
        pub(crate) type Tasked =
            Or<($(With<$lie>,)+ $(With<$err>,)+ $(With<$work>,)+ With<$team>)>;

        /// Отобрать у кота дело — то, что отбирают сон, рана и приказ
        /// (`needs::release_work`).
        pub(crate) fn quit_tasks(world: &mut World, cat: Entity) {
            $(if let Some(task) = world.entity_mut(cat).take::<$err>() {
                task.quit(world, cat);
            })+
            $(if let Some(task) = world.entity_mut(cat).take::<$work>() {
                task.quit(world, cat);
            })+
        }

        /// Отлучился ли кот по своей нужде — тем, кому нельзя взять весь [`Doing`].
        #[derive(QueryData)]
        pub(crate) struct Errand {
            $($trip: Has<$err>,)+
        }

        impl ErrandItem<'_, '_> {
            pub(crate) fn any(&self) -> bool {
                $(self.$trip)||+
            }
        }

        /// Всё, чем кот занят, одним запросом (§12.595): из него `Busy::of`
        /// собирает подпись карточки, расход бодрости и «застрял».
        #[derive(QueryData)]
        pub(crate) struct Doing {
            pub(crate) order: Option<&'static Order>,
            pub(crate) path: Option<&'static Path>,
            $(pub(crate) $pose: Option<&'static $lie>,)+
            $(pub(crate) $trip: Option<&'static $err>,)+
            pub(crate) $squad: Option<&'static $team>,
            $(pub(crate) $job: Option<&'static $work>,)+
            pub(crate) away: Option<&'static Away>,
        }

        impl DoingItem<'_, '_> {
            /// Слово занятия; `None` — ни одной задачи, тот же ответ, что у фильтра
            /// [`NoTask`].
            pub(crate) fn word(&self) -> Option<&'static str> {
                $(if self.$pose.is_some() { return Some($lie::WORD); })+
                $(if self.$trip.is_some() { return Some($err::WORD); })+
                if self.$squad.is_some() { return Some($team::WORD); }
                $(if self.$job.is_some() { return Some($work::WORD); })+
                None
            }
        }

        task_table!(@each $($lie)+ $($err)+ $team $($work)+);
    };
    (@each $($task:ident)+) => {
        /// Занятие в файле: вариант на компонент.
        #[derive(Serialize, Deserialize)]
        pub(crate) enum TaskDto {
            $($task(<$task as Task>::Dto),)+
        }

        /// Всё, чем занят кот, — в файл, по порядку таблицы.
        pub(crate) fn tasks_dto(e: &EntityRef, at: ToNumber) -> Vec<TaskDto> {
            [$(e.get::<$task>().and_then(|t| t.save(at)).map(TaskDto::$task),)+]
                .into_iter()
                .flatten()
                .collect()
        }

        /// Вернуть коту занятие из файла.
        pub(crate) fn restore_task(e: &mut EntityWorldMut, dto: &TaskDto, at: ToEntity) {
            match dto {
                $(TaskDto::$task(dto) => {
                    if let Some(task) = <$task as Task>::load(dto, at) {
                        e.insert(task);
                    }
                })+
            }
        }

        /// Фразы занятий — виду, один раз в `meta`.
        pub(crate) fn task_labels() -> Vec<TaskLabel> {
            [$(($task::WORD, $task::LABEL),)+]
                .into_iter()
                .filter_map(|(word, label)| {
                    label.map(|[going, doing]| TaskLabel { word, going, doing })
                })
                .collect()
        }

        /// Все занятия — сторожам.
        #[cfg(test)]
        pub(crate) const TASKS: &[TaskProbe] = &[$(TaskProbe {
            name: stringify!($task),
            word: $task::WORD,
            labelled: $task::LABEL.is_some(),
            dto: std::any::type_name::<<$task as Task>::Dto>,
            give: |world, cat| {
                world.entity_mut(cat).insert($task::sample(cat));
            },
        },)+];
    };
}

// Порядок — старшинство слова, когда занятий два: боец на сборе идёт поесть, и показать
// надо еду, а не отряд (§12.34). Группа говорит, как к занятому относятся:
//
// - `lying` — лежит. С места не снимают ни сон, ни рана: эти двое сами и есть причина;
// - `errand` — отлучился по своей нужде, и скоро вернётся. Сбор отряда, радист и ученик
//   его ждут, а не срывают;
// - `squad` — в отряде. Стоит отдельно: дело бойцу на сборе ещё дают (§12.34);
// - `work` — работа. Её отбирают и приказ, и рана, и отряд.
task_table! {
    lying {
        healing: Healing,
        rest: Rest,
    }
    errand {
        eating: Eating,
        refilling: Refilling,
        equipping: Equipping,
    }
    squad {
        squad: Squad,
    }
    work {
        treating: Treating,
        haul: Haul,
        researching: Researching,
        crafting: Crafting,
        study: Study,
        duty: OnDuty,
        assignment: Assignment,
    }
}

/// Фраза занятия для карточки кота.
#[derive(Serialize)]
pub(crate) struct TaskLabel {
    word: &'static str,
    going: &'static str,
    doing: &'static str,
}

/// Занятие глазами сторожей.
#[cfg(test)]
pub(crate) struct TaskProbe {
    pub(crate) name: &'static str,
    pub(crate) word: &'static str,
    pub(crate) labelled: bool,
    /// Полное имя типа, который едет в файл.
    pub(crate) dto: fn() -> &'static str,
    /// Дать коту образец занятия.
    pub(crate) give: fn(&mut World, Entity),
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
