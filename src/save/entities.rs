//! Сущности: каждая едет набором своих компонентов.
//!
//! ⚠️ Снимает её один литерал `EntityDto`, без `..Default::default()`: новое поле
//! не соберётся, пока его не заполнят. У восстановления такой защиты нет — его
//! держит `every_field_survives_the_round_trip` (§12.624).
//!
//! `at` переводит ссылку: сущность в её номер в списке снимка или номер обратно.

use bevy_ecs::prelude::*;

use crate::components::*;

use super::file::*;
use super::objects::*;
use super::trips::*;

pub(super) fn entity_dto(e: EntityRef, at: impl Fn(Entity) -> Option<u32> + Copy) -> EntityDto {
    EntityDto {
        pos: e.get::<Position>().map(|p| (p.x, p.y)),
        sprite: e.get::<Renderable>().map(|r| r.sprite.clone()),
        unit: e.get::<UnitId>().map(|u| u.0.clone()),
        path: e.get::<Path>().map(|p| p.steps.clone()),
        stride: e.get::<Stride>().map(|s| (s.to, s.left, s.span)),
        carry: e.get::<Carry>().map(|c| c.0),
        energy: e.get::<Energy>().map(|c| c.0),
        fed: e.get::<Fed>().map(|c| c.0),
        health: e.get::<Health>().map(|c| c.0),
        meters: e.get::<Meters>().map(|m| m.0.clone()),
        refilling: e.get::<Refilling>().map(|r| (r.meter, r.spot)),
        skills: e.get::<Skills>().map(|s| s.xp.clone()),
        stats: e.get::<Stats>().map(|s| s.0.clone()),
        perks: e.get::<Perks>().map(|p| p.0.clone()),
        gear: e.get::<Gear>().map(|g| g.0.clone()),
        outfit: e.get::<Outfit>().map(|o| o.0.clone()),
        kit: e.get::<Kit>().map(|k| k.0.clone()),
        pack: e.get::<Pack>().map(|p| p.0.clone()),
        carrying: e.get::<Carrying>().map(|c| (c.item, c.count)),

        order: e.get::<Order>().map(|o| (o.x, o.y, o.tried_version)),
        assignment: e.get::<Assignment>().and_then(|a| at(a.0)),
        haul: e.get::<Haul>().map(|h| haul_dto(h, at)),
        aim: e
            .get::<Haul>()
            .and_then(|h| h.aim)
            .and_then(|a| at(a.pile).map(|pile| AimDto { pile, item: a.item })),
        rest: e.get::<Rest>().map(|r| RestDto { spot: r.spot }),
        study: e.get::<Study>().map(|s| StudyDto {
            skill: s.skill,
            spot: s.spot,
            teacher: s.teacher,
            auto: s.auto,
        }),
        researching: e.get::<Researching>().and_then(|r| at(r.0)),
        crafting: e.get::<Crafting>().and_then(|c| at(c.0)),
        equipping: e
            .get::<Equipping>()
            .map(|q| (q.item, at(q.pile).unwrap_or(u32::MAX))),
        equipping_pack: e.get::<Equipping>().map_or(0, |q| q.pack),
        eating: e
            .get::<Eating>()
            .map(|q| (q.item, at(q.pile).unwrap_or(u32::MAX))),
        healing: e.get::<Healing>().map(|h| HealingDto {
            spot: h.spot,
            medic: h.medic.and_then(at),
            kit: h.kit,
        }),
        treating: e.get::<Treating>().and_then(|t| at(t.0)),
        squad: e.get::<Squad>().and_then(|s| at(s.0)),
        on_duty: e.get::<OnDuty>().map(|d| d.spot),
        posted: e.get::<Posted>().map(|p| p.spot),
        lent: e.get::<Posted>().is_some_and(|p| p.lent),
        picked: e.get::<Posted>().is_some_and(|p| p.picked),
        role: e.get::<Role>().map(|r| r.0.key().to_string()),
        off_call: false,
        enlisted: e.get::<Enlisted>().map(|c| c.spot),
        enrolled: e.get::<Enrolled>().map(|c| c.skill),
        self_study: e.get::<SelfStudy>().map(|s| s.0.clone()),
        trained: e.get::<Trained>().map(|t| (t.skill, t.at)),
        record: e.get::<Record>().map(|r| RecordDto {
            joined: r.joined,
            raids: r.raids.clone(),
            wounds: r.wounds,
            captures: r.captures,
            schooled: r.schooled.clone(),
        }),

        away: e.contains::<Away>(),
        captive: e.contains::<Captive>(),
        held_at: e.get::<Captive>().and_then(|c| c.site),

        blueprint: e.get::<Blueprint>().map(|b| blueprint_dto(b, at)),
        structure: e.get::<Structure>().map(structure_dto),
        stack: e.get::<Stack>().map(|s| (s.item, s.count)),
        to_store: e.contains::<ToStore>(),
        research: e.get::<Research>().map(|r| research_dto(r, at)),
        craft: e.get::<Craft>().map(|c| craft_dto(c, at)),
        deal: e.get::<Deal>().map(deal_dto),
        mission: e.get::<Mission>().map(mission_dto),
        thing: thing_dto(&e, at),
    }
}

/// Разложить запись по компонентам. Порядок вставки задаёт архетип, а с ним и
/// обход ECS: переставлять его незачем.
pub(super) fn restore_entity(
    e: &mut EntityWorldMut,
    dto: &EntityDto,
    at: impl Fn(u32) -> Option<Entity> + Copy,
) {
    restore_body(e, dto);
    restore_tasks(e, dto, at);
    restore_object(e, dto, at);
}

/// Тело кота: где он, каков и что на нём.
fn restore_body(e: &mut EntityWorldMut, dto: &EntityDto) {
    if let Some((x, y)) = dto.pos {
        e.insert(Position { x, y });
    }
    if let Some(sprite) = &dto.sprite {
        e.insert(Renderable {
            sprite: sprite.clone(),
        });
    }
    if let Some(unit) = &dto.unit {
        e.insert(UnitId(unit.clone()));
    }
    if let Some(steps) = &dto.path {
        e.insert(Path {
            steps: steps.clone(),
        });
    }
    if let Some((to, left, span)) = dto.stride {
        e.insert(Stride { to, left, span });
    }
    if let Some(c) = dto.carry {
        e.insert(Carry(c));
    }
    if let Some(c) = dto.energy {
        e.insert(Energy(c));
    }
    if let Some(c) = dto.fed {
        e.insert(Fed(c));
    }
    if let Some(c) = dto.health {
        e.insert(Health(c));
    }
    if let Some(m) = &dto.meters {
        e.insert(Meters(m.clone()));
    }
    if let Some((meter, spot)) = dto.refilling {
        e.insert(Refilling { meter, spot });
    }
    if let Some(xp) = &dto.skills {
        e.insert(Skills { xp: xp.clone() });
    }
    if let Some(v) = &dto.stats {
        e.insert(Stats(v.clone()));
    }
    if let Some(v) = &dto.perks {
        e.insert(Perks(v.clone()));
    }
    if let Some(v) = &dto.gear {
        e.insert(Gear(v.clone()));
    }
    if let Some(v) = &dto.outfit {
        e.insert(Outfit(v.clone()));
    }
    if let Some(v) = &dto.kit {
        e.insert(Kit(v.clone()));
    }
    if let Some(v) = &dto.pack {
        e.insert(Pack(v.clone()));
    }
    if let Some((item, count)) = dto.carrying {
        e.insert(Carrying { item, count });
    }
}

/// Приказ, задачи, приписки и состояния кота.
fn restore_tasks(
    e: &mut EntityWorldMut,
    dto: &EntityDto,
    at: impl Fn(u32) -> Option<Entity> + Copy,
) {
    if let Some((x, y, tried_version)) = dto.order {
        e.insert(Order {
            x,
            y,
            tried_version,
        });
    }
    if let Some(n) = dto.assignment.and_then(at) {
        e.insert(Assignment(n));
    }
    if let Some(haul) = haul_of(dto, at) {
        e.insert(haul);
    }
    if let Some(r) = &dto.rest {
        e.insert(Rest { spot: r.spot });
    }
    if let Some(s) = &dto.study {
        e.insert(Study {
            skill: s.skill,
            spot: s.spot,
            teacher: s.teacher,
            auto: s.auto,
        });
    }
    if let Some(n) = dto.researching.and_then(at) {
        e.insert(Researching(n));
    }
    if let Some(n) = dto.crafting.and_then(at) {
        e.insert(Crafting(n));
    }
    if let Some((item, pile)) = dto.equipping
        && let Some(pile) = at(pile)
    {
        e.insert(Equipping {
            item,
            pile,
            pack: dto.equipping_pack,
        });
    }
    if let Some((item, pile)) = dto.eating
        && let Some(pile) = at(pile)
    {
        e.insert(Eating { item, pile });
    }
    if let Some(h) = &dto.healing {
        e.insert(Healing {
            spot: h.spot,
            medic: h.medic.and_then(at),
            kit: h.kit,
        });
    }
    if let Some(n) = dto.treating.and_then(at) {
        e.insert(Treating(n));
    }
    if let Some(n) = dto.squad.and_then(at) {
        e.insert(Squad(n));
    }
    if let Some(spot) = dto.on_duty {
        e.insert(OnDuty { spot });
    }
    if let Some(spot) = dto.posted {
        e.insert(Posted {
            spot,
            lent: dto.lent,
            picked: dto.picked,
        });
    }
    if let Some(spec) = dto.role.as_deref().and_then(Spec::from_key) {
        e.insert(Role(spec));
    } else if dto.off_call {
        e.insert(Role(Spec::Free));
    }
    if let Some(skill) = dto.enrolled {
        e.insert(Enrolled { skill });
    }
    if let Some(v) = &dto.self_study {
        e.insert(SelfStudy(v.clone()));
    }
    if let Some((skill, at)) = dto.trained {
        e.insert(Trained { skill, at });
    }
    if let Some(r) = &dto.record {
        e.insert(Record {
            joined: r.joined,
            raids: r.raids.clone(),
            wounds: r.wounds,
            captures: r.captures,
            schooled: r.schooled.clone(),
        });
    }
    if let Some(spot) = dto.enlisted {
        e.insert(Enlisted { spot });
    }

    if dto.away {
        e.insert(Away);
    }
    if dto.captive {
        e.insert(Captive { site: dto.held_at });
    }
}

/// Объекты мира: разметка, кучи, вещи, темы, заказы, сделки и вылазки.
fn restore_object(
    e: &mut EntityWorldMut,
    dto: &EntityDto,
    at: impl Fn(u32) -> Option<Entity> + Copy,
) {
    if let Some(b) = &dto.blueprint {
        e.insert(blueprint_of(b, at));
    }
    if let Some(s) = &dto.structure {
        e.insert(structure_of(s));
    }
    if let Some((item, count)) = dto.stack {
        e.insert(Stack { item, count });
    }
    if let Some(t) = &dto.thing {
        restore_thing(e, t, at);
    }
    if dto.to_store {
        e.insert(ToStore);
    }
    if let Some(r) = &dto.research {
        e.insert(research_of(r, at));
    }
    if let Some(c) = &dto.craft {
        e.insert(craft_of(c, at));
    }
    if let Some(d) = &dto.deal {
        e.insert(deal_of(d));
    }
    if let Some(m) = &dto.mission {
        e.insert(mission_of(m));
    }
}
