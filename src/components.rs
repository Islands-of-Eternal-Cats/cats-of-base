//! Компоненты ECS и ресурсы мира — по темам, в `components/`.
//!
//! Данные без поведения: логика живёт в системах (`schedule`, `jobs`,
//! `movement`, `hauling`). Новая фича = новые компоненты здесь + отдельная
//! система там.
//!
//! Наружу всё отдаётся отсюда: соседям тема не важна, они берут
//! `crate::components::*`.

mod build;
mod cats;
mod craft;
mod gear;
mod goods;
mod market;
mod outer;
mod pace;
mod raids;
mod recruits;
mod science;
mod skills;
mod story;

pub(crate) use build::*;
pub(crate) use cats::*;
pub(crate) use craft::*;
pub(crate) use gear::*;
pub(crate) use goods::*;
pub(crate) use market::*;
pub(crate) use outer::*;
pub(crate) use pace::*;
pub(crate) use raids::*;
pub(crate) use recruits::*;
pub(crate) use science::*;
pub(crate) use skills::*;
pub(crate) use story::*;

// Занятия кота живут по файлу на каждое (§12.636), а берут их отсюда же.
pub(crate) use crate::tasks::*;
