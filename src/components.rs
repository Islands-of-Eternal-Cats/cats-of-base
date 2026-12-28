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
mod raids;
mod recruits;
mod science;
mod skills;
mod story;
mod tasks;

pub(crate) use build::*;
pub(crate) use cats::*;
pub(crate) use craft::*;
pub(crate) use gear::*;
pub(crate) use goods::*;
pub(crate) use market::*;
pub(crate) use outer::*;
pub(crate) use raids::*;
pub(crate) use recruits::*;
pub(crate) use science::*;
pub(crate) use skills::*;
pub(crate) use story::*;
pub(crate) use tasks::*;
