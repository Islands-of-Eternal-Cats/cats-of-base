//! Объекты мира в снимке и обратно: ходка, площадка, штамп, тема, заказ, сделка,
//! вещь. Пара «снять» и «восстановить» стоит рядом, чтобы поле дописывали в обе.
//!
//! `at` переводит ссылку: сущность в её номер в списке снимка или номер обратно.

use bevy_ecs::prelude::*;

use crate::components::*;

use super::file::*;

pub(super) fn blueprint_dto(
    b: &Blueprint,
    at: impl Fn(Entity) -> Option<u32> + Copy,
) -> BlueprintDto {
    BlueprintDto {
        x: b.x,
        y: b.y,
        tile: b.tile,
        progress: b.progress,
        assignee: b.assignee.and_then(at),
        delivered: b.delivered.clone(),
    }
}

pub(super) fn blueprint_of(
    b: &BlueprintDto,
    at: impl Fn(u32) -> Option<Entity> + Copy,
) -> Blueprint {
    Blueprint {
        x: b.x,
        y: b.y,
        tile: b.tile,
        progress: b.progress,
        assignee: b.assignee.and_then(at),
        delivered: b.delivered.clone(),
    }
}

pub(super) fn structure_dto(s: &Structure) -> StructureDto {
    StructureDto {
        def: s.def,
        anchor: s.anchor,
        rot: s.rot,
        serial: s.serial,
        name: s.name.clone(),
    }
}

pub(super) fn structure_of(s: &StructureDto) -> Structure {
    Structure {
        def: s.def,
        anchor: s.anchor,
        rot: s.rot,
        serial: s.serial,
        name: s.name.clone(),
    }
}

pub(super) fn research_dto(r: &Research, at: impl Fn(Entity) -> Option<u32> + Copy) -> ResearchDto {
    ResearchDto {
        def: r.def,
        progress: r.progress,
        assignees: r.assignees.iter().filter_map(|&e| at(e)).collect(),
        cell: r.cell,
        delivered: r.delivered.clone(),
    }
}

pub(super) fn research_of(r: &ResearchDto, at: impl Fn(u32) -> Option<Entity> + Copy) -> Research {
    Research {
        def: r.def,
        progress: r.progress,
        assignees: r.assignees.iter().filter_map(|&n| at(n)).collect(),
        cell: r.cell,
        delivered: r.delivered.clone(),
    }
}

pub(super) fn craft_dto(c: &Craft, at: impl Fn(Entity) -> Option<u32> + Copy) -> CraftDto {
    CraftDto {
        def: c.def,
        left: c.left,
        progress: c.progress,
        delivered: c.delivered.clone(),
        assignee: c.assignee.and_then(at),
        cell: c.cell,
        auto: c.auto,
    }
}

pub(super) fn craft_of(c: &CraftDto, at: impl Fn(u32) -> Option<Entity> + Copy) -> Craft {
    Craft {
        def: c.def,
        left: c.left,
        progress: c.progress,
        delivered: c.delivered.clone(),
        assignee: c.assignee.and_then(at),
        cell: c.cell,
        auto: c.auto,
    }
}

pub(super) fn deal_dto(d: &Deal) -> DealDto {
    DealDto {
        faction: d.faction,
        item: d.item,
        count: d.count,
        unit: d.unit,
        buying: d.buying,
        left: d.left,
        delivered: d.delivered,
        cell: d.cell,
    }
}

pub(super) fn deal_of(d: &DealDto) -> Deal {
    Deal {
        faction: d.faction,
        item: d.item,
        count: d.count,
        unit: d.unit,
        buying: d.buying,
        left: d.left,
        delivered: d.delivered,
        cell: d.cell,
    }
}

pub(super) fn thing_dto(
    e: &EntityRef,
    at: impl Fn(Entity) -> Option<u32> + Copy,
) -> Option<ThingDto> {
    match (e.get::<Thing>(), e.get::<Place>()) {
        (Some(t), Some(p)) => {
            let place = match *p {
                Place::Floor(x, y) => Some(PlaceDto::Floor(x, y)),
                Place::Paws(c) => at(c).map(PlaceDto::Paws),
                Place::Worn(c) => at(c).map(PlaceDto::Worn),
                Place::Held(c) => at(c).map(PlaceDto::Held),
                Place::Packed(c) => at(c).map(PlaceDto::Packed),
            };
            place.map(|place| ThingDto {
                item: t.item,
                place,
                wear: e.get::<Wear>().map(|w| w.0),
                charges: e.get::<Charges>().map(|c| c.0),
            })
        }
        _ => None,
    }
}

pub(super) fn restore_thing(
    e: &mut EntityWorldMut,
    t: &ThingDto,
    at: impl Fn(u32) -> Option<Entity>,
) {
    let place = match t.place {
        PlaceDto::Floor(x, y) => Some(Place::Floor(x, y)),
        PlaceDto::Paws(n) => at(n).map(Place::Paws),
        PlaceDto::Worn(n) => at(n).map(Place::Worn),
        PlaceDto::Held(n) => at(n).map(Place::Held),
        PlaceDto::Packed(n) => at(n).map(Place::Packed),
    };
    // Место, которого в снимке нет, — вещь уходит: сверка после загрузки
    // родит на нужном месте свежую.
    if let Some(place) = place {
        e.insert((Thing { item: t.item }, place));
        if let Some(w) = t.wear {
            e.insert(Wear(w));
        }
        if let Some(c) = t.charges {
            e.insert(Charges(c));
        }
    }
}
