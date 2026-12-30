//! Объекты мира в снимке и обратно: ходка, площадка, штамп, тема, заказ, сделка,
//! вещь. Пара «снять» и «восстановить» стоит рядом, чтобы поле дописывали в обе.
//!
//! `at` переводит ссылку: сущность в её номер в списке снимка или номер обратно.

use bevy_ecs::prelude::*;

use crate::components::*;

use super::file::*;

pub(super) fn haul_dto(h: &Haul, at: impl Fn(Entity) -> Option<u32> + Copy) -> HaulDto {
    match h.to {
        HaulTo::Site(t) => HaulDto::Site(at(t).unwrap_or(u32::MAX)),
        HaulTo::Sale(t) => HaulDto::Sale(at(t).unwrap_or(u32::MAX)),
        HaulTo::Shop(t) => HaulDto::Shop(at(t).unwrap_or(u32::MAX)),
        HaulTo::Lab(t) => HaulDto::Lab(at(t).unwrap_or(u32::MAX)),
        HaulTo::Store(t) => HaulDto::Store(t.and_then(at)),
        HaulTo::Hand(t, wait) => HaulDto::Hand(t.and_then(at), wait),
        HaulTo::Put(x, y) => HaulDto::Put(x, y),
    }
}

/// Ходка: к кому и за какой кучей. Адресата в снимке нет — нет и ходки.
pub(super) fn haul_of(dto: &EntityDto, at: impl Fn(u32) -> Option<Entity> + Copy) -> Option<Haul> {
    let to = match *dto.haul.as_ref()? {
        HaulDto::Site(n) => at(n).map(HaulTo::Site),
        HaulDto::Sale(n) => at(n).map(HaulTo::Sale),
        HaulDto::Shop(n) => at(n).map(HaulTo::Shop),
        HaulDto::Lab(n) => at(n).map(HaulTo::Lab),
        HaulDto::Store(n) => Some(HaulTo::Store(n.and_then(at))),
        HaulDto::Hand(n, wait) => Some(HaulTo::Hand(n.and_then(at), wait)),
        HaulDto::Put(x, y) => Some(HaulTo::Put(x, y)),
    }?;
    // Наводка без кучи — не беда: кот дойдёт и возьмёт что под ногами,
    // а раздатчик пересчитает обещания (§12.49).
    let aim = dto
        .aim
        .as_ref()
        .and_then(|a| at(a.pile).map(|pile| Aim { pile, item: a.item }));
    Some(Haul { to, aim })
}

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
