//! Сохранение партии: полный снимок мира (§12.45).
//!
//! Сохраняется **то, что изменилось с начала партии**; правила не сохраняются,
//! потому что они и есть рулсет — их целиком пересобирает `Sim::new`. Отсюда
//! ровно две части снимка: тайловая карта плюс ресурсы состояния, и компоненты
//! на сущностях.
//!
//! Формат привязан к рулсету **отпечатком** (`fingerprint`): индексы палитр
//! (тайлы, предметы, навыки, фракции, миссии, рецепты, темы) лежат в снимке
//! числами, а имена — только в YAML, поэтому правка рулсета молча меняет смысл
//! старого снимка. Несовпадение = отказ грузить, а не «поехавший» мир.
//!
//! Систем модуль не заводит: сохранение не происходит каждый тик, у него нет
//! ни сущности-владельца, ни расписания — только данные и арифметика в момент
//! события. Это то же исключение из «фича = данные + система», что у
//! шкал-ворот (§12.43).
//!
//! # Чем держится полнота
//!
//! Главный риск формата: новый компонент не попадёт в снимок, и мир после
//! загрузки будет тихо другим. Это природа пропущенного `Without<…>`
//! (инвариант 7), но там хотя бы ломается поведение, а тут не ломается ничего.
//! Поэтому у снимка есть сторож — `every_component_is_either_saved_or_skipped`:
//! он сверяет реестр `bevy_ecs` (компоненты и ресурсы лежат в нём вместе) с
//! двумя списками ниже. Тип, не попавший ни в один, роняет тест.
//!
//! Списки — единственное место, где перечислено «что вообще есть в мире»;
//! обновлять их вместе с `components.rs`, а не вместо.
//!
//! Код — по темам, в `save/`:
//!   * `file` — записи, из которых состоит файл;
//!   * `state` — карта и ресурсы состояния, туда и обратно;
//!   * `entities` — сущность набором компонентов;
//!   * `objects` · `trips` — вложенные записи: объекты мира · вылазка;
//!   * `trace` — отладочный журнал команд;
//!   * `roster` — что едет в снимок, а что нет (для сторожа).

use std::collections::HashMap;

use bevy_ecs::prelude::*;
use bevy_ecs::resource::IsResource;

use crate::components::*;
use crate::map::BaseMap;

mod entities;
mod file;
mod objects;
#[cfg(test)]
mod roster;
mod state;
mod trace;
mod trips;

pub(crate) use file::SaveFile;
#[cfg(test)]
pub(crate) use roster::*;
pub(crate) use trace::note;

use entities::{entity_dto, restore_entity};
use file::TraceDto;
use state::{map_dto, restore_map, restore_state, state_dto};

/// Версия формата снимка. Растёт, когда старый файл перестаёт читаться новым
/// кодом; несовпадение — отказ грузить, а не попытка догадаться.
///
/// # ⚠️ Поднимать руками, напомнит сторож
///
/// **Меняешь любой DTO в `file` — подними число.** Разбор снисходителен: у
/// `EntityDto` на каждом поле `#[serde(default)]` (у кота нет чертежа, у кучи
/// нет бодрости), а лишние поля serde игнорирует. Значит **снимок с
/// разъехавшейся схемой загрузился бы молча**: переименуй `energy` — и коты
/// приедут без бодрости вовсе, то есть не устанут никогда.
///
/// Держит это `the_save_shape_matches_its_format` (§12.604): отпечаток формы
/// записан в `SHAPE`, и правка DTO без правки `SHAPE` роняет тест.
pub(crate) const FORMAT: u32 = 75;

/// Форма снимка, снятая с исходников: `FORMAT` и отпечаток всех типов, которые
/// он тянет за собой. Новое число называет сам упавший сторож.
#[cfg(test)]
pub(crate) const SHAPE: (u32, u64) = (75, 0x5e52_62fc_1129_ea33);

/// Метка сборки ядра (§12.467): `src:<хеш исходников> git:<коммит>[+dirty]`,
/// её считает `build.rs`. В снимок пишется ради разбора присланного сейва —
/// по ней видно, на каком коде он снят. Загрузку она **не проверяет**: снимок
/// от другой сборки того же формата и рулсета законен.
pub(crate) const BUILD: &str = env!("SP_BUILD");

/// Собрать снимок мира.
///
/// Сущности обходятся **в порядке `Entity::index()`**, а не в порядке архетипов:
/// обход ECS зависит от истории вставок, а файл обязан получаться один и тот же
/// (§11). Этот же порядок задаёт номера ссылок и порядок пересоздания при
/// загрузке. Сущности ресурсов (`IsResource`, bevy_ecs 0.19) в обход не идут:
/// ресурсы едут в снимке своими полями, а номера остаются плотными, как прежде.
pub(crate) fn capture(world: &World, ruleset: u64) -> SaveFile {
    let mut ids: Vec<Entity> = world
        .try_query_filtered::<Entity, Without<IsResource>>()
        .expect("`IsResource` регистрирует сам `World`")
        .iter(world)
        .collect();
    ids.sort_by_key(|e| e.index());
    let number: HashMap<Entity, u32> = ids
        .iter()
        .enumerate()
        .map(|(i, &e)| (e, i as u32))
        .collect();
    let at = |e: Entity| number.get(&e).copied();

    SaveFile {
        version: FORMAT,
        ruleset,
        build: BUILD.to_string(),
        addons: Vec::new(),
        map: map_dto(world.resource::<BaseMap>()),
        state: state_dto(world),
        entities: ids
            .iter()
            .map(|&id| entity_dto(world.entity(id), at))
            .collect(),
        trace: world
            .resource::<Trace>()
            .0
            .iter()
            .map(|e| TraceDto {
                tick: e.tick,
                cmd: e.cmd.clone(),
            })
            .collect(),
    }
}

/// Разложить снимок в мир, собранный `Sim::new` из того же рулсета.
///
/// Стартовая застройка и стартовые коты к этому моменту уже есть — их сносим:
/// снимок описывает мир целиком, а не поверх чего-то.
///
/// Загрузка в два прохода. Сначала сущности создаются пустыми, чтобы номер из
/// файла получил свой `Entity`; только потом вставляются компоненты, потому что
/// ссылаться они могут на кого угодно, в том числе вперёд.
pub(crate) fn restore(world: &mut World, file: &SaveFile) {
    // С bevy_ecs 0.19 ресурсы — тоже сущности (`IsResource`). Сносить их
    // нельзя: ресурсы восстанавливаются ниже на месте, а снесённая сущность
    // ресурса роняет его хуки паникой.
    let old: Vec<Entity> = world
        .query_filtered::<Entity, Without<IsResource>>()
        .iter(world)
        .collect();
    for id in old {
        world.despawn(id);
    }

    let ids: Vec<Entity> = (0..file.entities.len())
        .map(|_| world.spawn_empty().id())
        .collect();
    let at = |n: u32| ids.get(n as usize).copied();

    restore_map(world, &file.map);
    restore_state(world, file);
    world.resource_mut::<Trace>().0 = file
        .trace
        .iter()
        .map(|t| TraceEntry {
            tick: t.tick,
            cmd: t.cmd.clone(),
        })
        .collect();

    for (dto, &id) in file.entities.iter().zip(&ids) {
        restore_entity(&mut world.entity_mut(id), dto, at);
    }
}

/// Отпечаток рулсета — FNV-1a по тексту YAML.
///
/// Своя реализация вместо зависимости: хэш обязан быть **детерминирован между
/// запусками** (§11), а `DefaultHasher` этого не обещает и от версии к версии
/// меняется. Криптостойкость здесь не нужна — отпечаток ловит правку контента,
/// а не подделку.
pub(crate) fn fingerprint(ruleset_yaml: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in ruleset_yaml.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x1000_0000_01b3);
    }
    h
}
