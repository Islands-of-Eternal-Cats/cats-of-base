//! Карта и ресурсы состояния: всё, что меняется по ходу партии мимо сущностей.
//!
//! Снимает их один литерал `StateDto`, поэтому забыть поле на сохранении нельзя;
//! восстановление разложено по темам, и полноту держит
//! `every_field_survives_the_round_trip` (§12.624).

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;

use super::file::*;

pub(super) fn map_dto(map: &BaseMap) -> MapDto {
    MapDto {
        width: map.width,
        height: map.height,
        cells: map.cells.clone(),
        version: map.version,
        ever: map.ever.clone(),
    }
}

pub(super) fn restore_map(world: &mut World, file: &MapDto) {
    let mut map = world.resource_mut::<BaseMap>();
    map.width = file.width;
    map.height = file.height;
    map.cells = file.cells.clone();
    map.ever = file.ever.clone();
    // Завал в снимок не идёт — его пересчитает первый же тик из куч.
    map.set_drag([]);
    // Клетки подменены мимо `set` — обходы прежней карты забываем сами.
    map.walks.forget();
    // Снимок до §12.220 журнала не вёз: собираем его по самой карте —
    // всё, что стоит сейчас, стояло хоть раз.
    for &tile in &file.cells {
        map.note_erected(tile);
    }
    // Версия карты — единственный сигнал «карта изменилась» (инвариант 3).
    // Ставим её заведомо новой, а не из файла: рендер по ту сторону
    // протокола помнит версию **прошлого** мира, и совпадение номеров
    // означало бы, что карту ему не пришлют вовсе.
    map.version = file.version + 1;
}

pub(super) fn state_dto(world: &World) -> StateDto {
    StateDto {
        tick: world.resource::<SimTime>().tick,
        auto_tidy: world.resource::<AutoTidy>().0,
        tidy_turn: world.resource::<TidyTurn>().0,
        auto_rest: world.resource::<AutoRest>().0,
        stocking: world.resource::<Stocking>().0.clone(),
        auto_raids: world.resource::<AutoRaids>().0.clone(),
        floors: world.resource::<StandingFloors>().0.clone(),
        teams: world
            .resource::<Teams>()
            .list
            .iter()
            .map(|t| (t.serial, t.name.clone(), t.alias))
            .collect(),
        teams_issued: world.resource::<Teams>().issued,
        bins: world.resource::<Bins>().0.clone(),
        blights: world
            .resource::<Blights>()
            .cells
            .iter()
            .map(|(&at, b)| (at, b.def, b.stage, b.age, b.root))
            .collect(),
        wards: world
            .resource::<Blights>()
            .wards
            .iter()
            .map(|(&at, &w)| (at, w))
            .collect(),
        seed: world.resource::<Seed>().0,
        places: world.resource::<MapPlaces>().clone(),
        selling: world
            .resource::<Selling>()
            .0
            .iter()
            .map(|&(item, dest, keep)| {
                let side = match dest {
                    Surplus::Sell(faction) => Some(faction),
                    Surplus::Salvage => None,
                };
                (item, side, keep)
            })
            .collect(),
        favorites: world.resource::<Favorites>().0.clone(),
        hidden: world.resource::<Hidden>().0.clone(),
        tickers: world.resource::<Tickers>().0.clone(),
        fame: world.resource::<Fame>().0,
        money: world.resource::<Money>().0,
        standing: world.resource::<Standing>().0.clone(),
        techs: world.resource::<Techs>().0.clone(),
        seen: world.resource::<Seen>().0.clone(),
        raids_met: world.resource::<RaidsMet>().0.clone(),
        sites_met: world.resource::<SitesMet>().0.clone(),
        recruits_met: world.resource::<RecruitsMet>().0.clone(),
        mastery: world.resource::<Mastery>().0.clone(),
        reached: world.resource::<Reached>().0.clone(),
        rubble_met: world.resource::<RubbleMet>().0,
        mode: *world.resource::<GameMode>(),
        prologue_end: world.resource::<PrologueEnd>().0,
        chronicle: world
            .resource::<Chronicle>()
            .0
            .iter()
            .map(|h| (h.def, h.ready))
            .collect(),
        goals: world
            .resource::<Goals>()
            .0
            .iter()
            .map(|t| (t.def, t.at, t.parts.clone()))
            .collect(),
        goal_holds: world.resource::<GoalHolds>().0.clone(),
        raids: world.resource::<Raids>().0.clone(),
        raid_tally: world.resource::<RaidTally>().0.clone(),
        reserves: world.resource::<Reserves>().0.clone(),
        crafted: world.resource::<Crafted>().0.clone(),
        earned: world.resource::<Earned>().0,
        news_open: world.resource::<News>().open.clone(),
        news: world
            .resource::<News>()
            .feed
            .iter()
            .map(|n| (n.kind.index(), n.def, n.opened, n.at))
            .collect(),
        news_started: world.resource::<News>().started,
    }
}

/// Состояние партии из снимка. Записи сущностей нужны шкале «что база видела».
pub(super) fn restore_state(world: &mut World, file: &SaveFile) {
    let s = &file.state;
    restore_choices(world, s);
    restore_outer(world, s);
    restore_scales(world, s);
    restore_seen(world, file);
    restore_logs(world, s);
    restore_news(world, s);
}

/// Часы, правила и закладки игрока, отряды.
fn restore_choices(world: &mut World, s: &StateDto) {
    world.resource_mut::<SimTime>().tick = s.tick;
    world.resource_mut::<AutoTidy>().0 = s.auto_tidy;
    world.resource_mut::<TidyTurn>().0 = s.tidy_turn;
    world.resource_mut::<AutoRest>().0 = s.auto_rest;
    world.resource_mut::<Stocking>().0 = s.stocking.clone();
    world.resource_mut::<AutoRaids>().0 = s.auto_raids.clone();
    world.resource_mut::<StandingFloors>().0 = s.floors.clone();
    world.resource_mut::<Bins>().0 = s.bins.clone();
    {
        let mut teams = world.resource_mut::<Teams>();
        teams.issued = s.teams_issued;
        teams.list = s
            .teams
            .iter()
            .map(|(serial, name, alias)| Team {
                serial: *serial,
                name: name.clone(),
                alias: *alias,
            })
            .collect();
    }
    world.resource_mut::<Selling>().0 = s
        .selling
        .iter()
        .map(|&(item, side, keep)| {
            let dest = side.map_or(Surplus::Salvage, Surplus::Sell);
            (item, dest, keep)
        })
        .collect();
    world.resource_mut::<Favorites>().0 = s.favorites.clone();
    world.resource_mut::<Hidden>().0 = s.hidden.clone();
    world.resource_mut::<Tickers>().0 = s.tickers.clone();
}

/// Карта штаба: очаги, логова, жилы и сид, которым она живёт.
fn restore_outer(world: &mut World, s: &StateDto) {
    // Очаги — состояние партии целиком (§12.495): стартовый посев рулсета
    // снимок заменяет, а не дополняет.
    {
        let mut blights = world.resource_mut::<Blights>();
        blights.cells = s
            .blights
            .iter()
            .map(|&(at, def, stage, age, root)| {
                (
                    at,
                    Blight {
                        def,
                        stage,
                        age,
                        root,
                    },
                )
            })
            .collect();
        blights.wards = s.wards.iter().copied().collect();
    }
    *world.resource_mut::<Seed>() = Seed(s.seed);
    *world.resource_mut::<MapPlaces>() = s.places.clone();
}

/// Шкалы: деньги, известность, технологии и всё, что открылось навсегда.
fn restore_scales(world: &mut World, s: &StateDto) {
    world.resource_mut::<Fame>().0 = s.fame;
    world.resource_mut::<Money>().0 = s.money;
    world.resource_mut::<Standing>().0 = s.standing.clone();
    world.resource_mut::<Techs>().0 = s.techs.clone();
    {
        let mut mastery = world.resource_mut::<Mastery>();
        for (skill, &level) in s.mastery.iter().enumerate() {
            mastery.raise(skill, level);
        }
    }
    world.resource_mut::<RubbleMet>().0 = s.rubble_met;
    *world.resource_mut::<GameMode>() = s.mode;
    world.resource_mut::<PrologueEnd>().0 = s.prologue_end;
    {
        let mut reached = world.resource_mut::<Reached>();
        for (tile, &r) in s.reached.iter().enumerate() {
            if r {
                reached.mark(tile as i16);
            }
        }
    }
    {
        let mut met = world.resource_mut::<RaidsMet>();
        for (def, &m) in s.raids_met.iter().enumerate() {
            if m {
                met.mark(def);
            }
        }
    }
    {
        let mut met = world.resource_mut::<SitesMet>();
        for (site, &m) in s.sites_met.iter().enumerate() {
            if m {
                met.mark(site);
            }
        }
    }
    {
        let mut met = world.resource_mut::<RecruitsMet>();
        for (def, &m) in s.recruits_met.iter().enumerate() {
            if m {
                met.mark(def);
            }
        }
    }
}

/// Журналы и цели.
fn restore_logs(world: &mut World, s: &StateDto) {
    world.resource_mut::<Chronicle>().0 = s
        .chronicle
        .iter()
        .map(|&(def, ready)| Happened { def, ready })
        .collect();
    world.resource_mut::<Goals>().0 = s
        .goals
        .iter()
        .map(|(def, at, parts)| Taken {
            def: *def,
            at: *at,
            parts: parts.clone(),
        })
        .collect();
    world.resource_mut::<GoalHolds>().0 = s.goal_holds.clone();
    world.resource_mut::<Raids>().0 = s.raids.clone();
    world.resource_mut::<RaidTally>().0 = s.raid_tally.clone();
    world.resource_mut::<Reserves>().0 = s.reserves.clone();
    world.resource_mut::<Crafted>().0 = s.crafted.clone();
    world.resource_mut::<Earned>().0 = s.earned;
}

/// Лента новостей и её базовая линия (§12.120).
fn restore_news(world: &mut World, s: &StateDto) {
    let mut news = world.resource_mut::<News>();
    news.open = s.news_open.clone();
    news.started = s.news_started;
    news.feed = s
        .news
        .iter()
        .filter_map(|&(kind, def, opened, at)| {
            NewsKind::from_index(kind).map(|kind| Note {
                kind,
                def,
                opened,
                at,
            })
        })
        .collect();
}

/// Поднять шкалу «что база видела» (§12.131).
///
/// Читает не только `state.seen`, но и сам снимок — кучи, лапы и надетое, — а
/// заодно закладки игрока. Причина в том, что `default` у поля снисходителен:
/// снимок формата до §12.131 везёт пустую линию, и партия, у которой в шапке
/// закреплён паёк, а на складе лежат тонны лома, встретила бы игрока пустым
/// складом. Добор по миру делает это невозможным: то, что база держит в лапах,
/// она заведомо видела.
///
/// Из `file`, а не из мира: компоненты сущностей вставляются **после** этого
/// места, и мир на момент вызова ещё пуст.
///
/// Тикер — второй источник и не менее надёжный: поставить его можно только у
/// предмета, чья строка была на экране. **Избранное источником не служит**:
/// его кладёт ещё и рулсет (`favorite:` у предмета, §12.112), то есть оно
/// стоит у новой партии раньше, чем база что-либо видела, — и добор по нему
/// объявлял после первой же загрузки «новый ресурс — Лом» на пустой базе.
fn restore_seen(world: &mut World, file: &SaveFile) {
    let s = &file.state;
    let mut seen = world.resource_mut::<Seen>();
    for (item, &saw) in s.seen.iter().enumerate() {
        if saw {
            seen.mark(item);
        }
    }
    for dto in &file.entities {
        if let Some((item, count)) = dto.stack
            && count > 0
        {
            seen.mark(item);
        }
        if let Some((item, count)) = dto.carrying
            && count > 0
        {
            seen.mark(item);
        }
        if let Some(gear) = &dto.gear {
            for &item in gear {
                seen.mark(item);
            }
        }
    }
    for &(item, _) in &s.tickers {
        seen.mark(item);
    }
    // Личная вещь ресурсом не бывает (§12.256): снимок, снятый до этого правила,
    // уже держит отметку анализатора, и без снятия она вернулась бы строкой в
    // окне «Ресурсы». Ворота только растут, но эта отметка ошибочная с рождения.
    let personal: Vec<usize> = {
        let items = world.resource::<ItemRules>();
        (0..items.0.len()).filter(|&i| items.personal(i)).collect()
    };
    let mut seen = world.resource_mut::<Seen>();
    for item in personal {
        if let Some(saw) = seen.0.get_mut(item) {
            *saw = false;
        }
    }
}
