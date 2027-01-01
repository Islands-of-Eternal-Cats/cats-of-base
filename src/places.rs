//! Места на карте штаба (§12.631): логова рейдеров, жилы и всё, что ляжет рядом.
//!
//! **Вид места — запись `places:` рулсета**, а не модуль: чем он отличается, говорят
//! поля `PlaceKind`, и ветки по имени вида здесь не бывает. Общего у всех:
//!   * место — **точка**: один гекс, участков оно не закрывает;
//!   * **ступени** (`PlaceRank`) несут опасность и всё, чем платят;
//!   * часы вида идут с открытия его заказа и замирают под очагом.
//!
//! Прочее вид включает сам: растёт (`grows`), высылает новые (`sends`), прячется
//! (`hidden`), не подпускает (`guarded`), появляется само (`keeps`). Где ляжет новое,
//! решают стоянки (`spots`) — туда, где отрядов дольше не было, — или, без них, сид
//! партии по кольцам ступеней (`ring`, §12.619).
//!
//! Очаги сюда не входят (`sites`): они растут областью и закрывают чужое.

use std::borrow::Cow;

use bevy_ecs::prelude::*;

use crate::chance::pick;
use crate::components::*;
use crate::hex::{Hex, board, hex_distance};
use crate::map::BaseMap;
use crate::ruleset::PartialEnd;

/// Заказ глазами ступени места: опасность, добыча, известность и доверие — её,
/// остальное — своё. Одно выражение на исход, прогноз и снимок (инвариант 14).
/// Цели нет или ступень неизвестна — заказ как есть.
pub(crate) fn ranked<'a>(
    rule: &'a MissionRule,
    rules: &PlaceRules,
    rank: Option<i32>,
) -> Cow<'a, MissionRule> {
    let ranks = (rule.place())
        .and_then(|kind| rules.0.get(kind))
        .map_or(&[][..], |k| &k.ranks);
    let found = rank.and_then(|r| ranks.get(usize::try_from(r - 1).ok()?));
    match found {
        Some(rank) => {
            let mut out = rule.clone();
            out.danger = rank.danger;
            out.loot = rank.loot.clone();
            out.fame = rank.fame;
            out.standing = rank.standing;
            Cow::Owned(out)
        }
        None => Cow::Borrowed(rule),
    }
}

/// Ступень места на гексе-цели этого заказа, от единицы.
pub(crate) fn rank_of(rule: &MissionRule, places: &MapPlaces, spot: Option<Hex>) -> Option<i32> {
    let place = places.at(spot?)?;
    (rule.place() == Some(place.kind)).then_some(place.rank)
}

/// Ступень места, к которому идёт отряд: до конца работы — нынешняя, дальше —
/// замороженная в `Mission::rank`. Одно выражение на ход вылазки и снимок.
pub(crate) fn mission_rank(m: &Mission, rule: Option<&MissionRule>, places: &MapPlaces) -> i32 {
    match m.verdict {
        Some(_) => m.rank,
        None => rule
            .and_then(|r| rank_of(r, places, m.spot))
            .unwrap_or(m.rank),
    }
}

/// Можно ли взять это место: раскрыто и гекс не накрыт очагом.
fn is_open(place: &MapPlace, blights: &Blights) -> bool {
    place.known && blights.at(place.at).is_none()
}

/// Стоит ли на гексе место этого вида, которое можно взять.
pub(crate) fn place_is_open(places: &MapPlaces, blights: &Blights, kind: usize, at: Hex) -> bool {
    (places.at(at)).is_some_and(|p| p.kind == kind && is_open(p, blights))
}

/// Места вида, куда можно пойти, — от слабого к сильному, при равной ступени по
/// гексам. Первым берёт правило автовылазки: у сильного отряду не за что взяться.
pub(crate) fn open_places(places: &MapPlaces, blights: &Blights, kind: usize) -> Vec<Hex> {
    let mut found: Vec<(i32, Hex)> = (places.of(kind))
        .filter(|p| is_open(p, blights))
        .map(|p| (p.rank, p.at))
        .collect();
    found.sort_unstable();
    found.into_iter().map(|(_, at)| at).collect()
}

/// Где ляжет следующее место вида и какой ступени; `None` — негде.
pub(crate) fn next_place(
    seed: Seed,
    rules: &PlaceRules,
    kind: usize,
    places: &MapPlaces,
    sites: &SiteRules,
    blights: &Blights,
) -> Option<(Hex, i32)> {
    let rule = rules.0.get(kind)?;
    if rule.spots.is_empty() {
        by_seed(seed, rules, kind, places, sites, blights)
    } else {
        long_unseen(rule, kind, places, blights).map(|at| (at, 1))
    }
}

/// Стоянка, у которой отрядов дольше всего не было; при равенстве — первая по
/// списку. Занятая и заражённая не годятся. Свободных нет — новое садится поверх
/// брошенного остатка (`leaves`): иначе невывезенный лом остановил бы вид навсегда.
fn long_unseen(
    rule: &PlaceKind,
    kind: usize,
    places: &MapPlaces,
    blights: &Blights,
) -> Option<Hex> {
    let visits = places.clock(kind).map_or(&[][..], |c| &c.visits);
    (rule.spots.iter().enumerate())
        .filter(|&(_, &at)| {
            let free = places.at(at).is_none_or(|p| rule.leaves == Some(p.kind));
            free && blights.at(at).is_none()
        })
        .min_by_key(|&(i, &at)| {
            let seen = visits.get(i).copied().unwrap_or(0);
            (places.at(at).is_some(), seen, i)
        })
        .map(|(_, &at)| at)
}

/// Гекс и ступень от сида партии (§12.619). Первая за партию — первой ступени,
/// дальше жребий по весу; двух одной ступени разом не бывает. Гекс — в кольце
/// ступени, мимо дорог и заражения и не вплотную к тому, что на карте уже есть.
fn by_seed(
    seed: Seed,
    rules: &PlaceRules,
    kind: usize,
    places: &MapPlaces,
    sites: &SiteRules,
    blights: &Blights,
) -> Option<(Hex, i32)> {
    let rule = &rules.0[kind];
    let n = places.clock(kind).map_or(0, |c| c.born);
    // Назначение броска — по имени вида: чужой новый вид этих мест не сдвинет.
    let cast = |what: &str, sides| pick(seed, &format!("{what}: {}", rule.id), n, sides);
    let free: Vec<(i32, &PlaceRank)> = (1..)
        .zip(&rule.ranks)
        .filter(|&(rank, _)| places.of(kind).all(|p| p.rank != rank))
        .collect();
    let (rank, own) = if n == 0 {
        *free.first()?
    } else {
        let total: u64 = free.iter().map(|(_, r)| r.weight).sum();
        if total == 0 {
            return None;
        }
        let mut left = cast("ступень", total);
        *free.iter().find(|(_, r)| {
            let hit = left < r.weight;
            left = left.saturating_sub(r.weight);
            hit
        })?
    };
    let [near, far] = own.ring;
    let taken: Vec<Hex> = (sites.0.iter().map(|s| s.at))
        .chain(rules.0.iter().flat_map(|k| k.spots.iter().copied()))
        .chain(places.cells.iter().map(|p| p.at))
        .collect();
    let spots: Vec<Hex> = board(sites.1)
        .into_iter()
        .filter(|&h| {
            (near.max(1)..=far).contains(&hex_distance(sites.1, h))
                && sites.0.iter().all(|s| !s.road.contains(&h))
                && blights.at(h).is_none()
                && taken.iter().all(|&at| hex_distance(at, h) > 1)
        })
        .collect();
    if spots.is_empty() {
        return None;
    }
    let at = spots[cast("место", spots.len() as u64) as usize];
    Some((at, rank))
}

/// Через сколько тиков место вырастет или вышлет новое; `None` — часы стоят.
/// Одно выражение на рост и подпись в штабе.
pub(crate) fn place_step_in(
    rules: &PlaceRules,
    places: &MapPlaces,
    blights: &Blights,
    place: &MapPlace,
) -> Option<u64> {
    let rule = rules.0.get(place.kind)?;
    let clock = places.clock(place.kind)?;
    if !clock.awake || blights.at(place.at).is_some() {
        return None;
    }
    if place.rank < rule.top() {
        return (rule.grows > 0).then(|| rule.grows.saturating_sub(place.age));
    }
    let room = places.of(place.kind).count() < rule.max
        && long_unseen(rule, place.kind, places, blights).is_some();
    (rule.sends > 0 && room).then(|| rule.sends.saturating_sub(place.age).max(clock.lull))
}

/// Прожитый тик карты: виды идут по порядку рулсета, поэтому лёгшее раньше
/// позднему месту не уступает.
///
/// Стоит **после** `run_missions` и роста очагов: взятое в этот тик уже снято, а на
/// севший очаг ничего не ляжет.
pub(crate) fn grow_places(
    rules: Res<PlaceRules>,
    orders: Res<MissionRules>,
    seed: Res<Seed>,
    time: Res<SimTime>,
    fame: Res<Fame>,
    techs: Res<Techs>,
    map: Res<BaseMap>,
    raids: Res<Raids>,
    standing: Res<Standing>,
    sites: Res<SiteRules>,
    blights: Res<Blights>,
    missions: Query<&Mission>,
    mut places: ResMut<MapPlaces>,
) {
    let scouts: Vec<Hex> = (missions.iter())
        .filter(|m| m.gone)
        .map(|m| m.field.at)
        .collect();
    let near = |at: Hex| scouts.iter().any(|&s| hex_distance(s, at) <= 1);
    for (kind, rule) in rules.0.iter().enumerate() {
        let Some(order) = rule.order.and_then(|def| orders.0.get(def)) else {
            continue;
        };
        let clock = places.clock_mut(kind);
        clock.visits.resize(rule.spots.len(), 0);
        for (i, &at) in rule.spots.iter().enumerate() {
            if near(at) {
                clock.visits[i] = time.tick;
            }
        }
        // Часы пускает открывшийся заказ и дальше не останавливает.
        clock.awake = clock.awake || order.unlocked(fame.0, &techs, &map, &raids);
        if !clock.awake {
            continue;
        }
        let quiet = clock.lull > 0;
        clock.lull = clock.lull.saturating_sub(1);

        // Кого рвут прямо сейчас, тот не растёт.
        let busy = |at: Hex| {
            (missions.iter()).any(|m| {
                let hunts = orders.0.get(m.def).is_some_and(|r| r.place() == Some(kind));
                hunts && m.spot == Some(at) && m.field.working()
            })
        };
        let settle = |places: &mut MapPlaces| {
            let next = next_place(*seed, &rules, kind, places, &sites, &blights);
            if let Some((at, rank)) = next {
                // Занят гекс бывает только брошенным остатком (`long_unseen`).
                places.cells.retain(|p| p.at != at);
                places.settle(kind, at, rank, time.tick, !rule.hidden);
                places.clock_mut(kind).born += 1;
            }
            next.is_some()
        };
        let cells: Vec<Hex> = places.of(kind).map(|p| p.at).collect();
        for at in cells {
            if blights.at(at).is_some() || busy(at) {
                continue;
            }
            let Some(place) = places.at_mut(at) else {
                continue;
            };
            if place.rank < rule.top() {
                if rule.grows > 0 {
                    place.age += 1;
                    if place.age >= rule.grows {
                        place.age = 0;
                        place.rank += 1;
                    }
                }
                continue;
            }
            if rule.sends == 0 {
                continue;
            }
            // Срок копится и в затишье, и на полной карте, но высылает место одно.
            place.age = (place.age + 1).min(rule.sends);
            let due = place.age >= rule.sends;
            if due
                && !quiet
                && places.of(kind).count() < rule.max
                && settle(&mut places)
                && let Some(place) = places.at_mut(at)
            {
                place.age = 0;
            }
        }
        // Само появляется, пока на карте меньше обещанного.
        if !quiet && places.of(kind).count() < rule.floor() && settle(&mut places) {
            let more = places.of(kind).count() < rule.floor();
            if more {
                places.clock_mut(kind).lull = rule.lull;
            }
        }

        let tipped =
            rule.tips > 0 && (order.patron).is_some_and(|f| standing.value_of(f) >= rule.tips);
        for place in places.cells.iter_mut() {
            if place.kind != kind || place.known {
                continue;
            }
            place.by = if near(place.at) {
                Some(Found::Squad)
            } else if rule.grows > 0 && place.rank >= rule.top() {
                // Кто не растёт, тот и не дорос: прячется на любой ступени (§12.693).
                Some(Found::Grown)
            } else {
                tipped.then_some(Found::Patron)
            };
            place.known = place.by.is_some();
        }
    }
}

/// Где встать, идя на гекс `to` путём `way`: у места, которое не подпускает
/// (`guarded`), — на последнем гексе перед ним (§12.554). До открытия заказа карта о
/// таком месте молчит, и остановка его не выдаёт.
pub(crate) fn stand_off(rules: &PlaceRules, places: &MapPlaces, way: &[Hex], to: Hex) -> Hex {
    let guarded = places.at(to).is_some_and(|p| {
        rules.0.get(p.kind).is_some_and(|k| k.guarded)
            && places.clock(p.kind).is_some_and(|c| c.awake)
    });
    if !guarded {
        return to;
    }
    way.iter().rev().find(|&&h| h != to).copied().unwrap_or(to)
}

/// Место с запасом, с которого вынесли всё, уходит с карты (§12.651). Кто вынес, здесь
/// неважно: стоит и выгребенное не базой.
pub(crate) fn sweep_places(
    rules: &PlaceRules,
    missions: &MissionRules,
    places: &mut MapPlaces,
    items: &ItemRules,
) {
    let bare: Vec<Hex> = (places.cells.iter())
        .filter(|p| {
            let order = rules.0.get(p.kind).and_then(|k| k.order);
            order.and_then(|o| missions.0.get(o)).is_some_and(|rule| {
                let rule = ranked(rule, rules, Some(p.rank));
                rule.reserve > 0 && Stock(p.dug.left(&rule)).empty(&rule, items)
            })
        })
        .map(|p| p.at)
        .collect();
    for at in bare {
        lift(rules, places, at);
    }
}

/// Отработанный без провала заказ: место снято с карты, а неполная доля у вида с
/// `partial: rank` лишь сбивает ступень. Снято сильнейшее или стало меньше
/// обещанного — затишье. У вида с `leaves` на гексе ложится остаток (§12.662): что из
/// него унесли, запишет конец работы, а пустой в тот же тик уберёт `sweep_places`.
pub(crate) fn strike(rules: &PlaceRules, places: &mut MapPlaces, at: Hex, share: i32) {
    let Some(place) = places.at_mut(at) else {
        return;
    };
    let Some(rule) = rules.0.get(place.kind) else {
        return;
    };
    if share < 100 && rule.partial == PartialEnd::Rank {
        place.rank = (place.rank - 1).max(1);
        place.age = 0;
        return;
    }
    let (rank, since, leaves) = (place.rank, place.since, rule.leaves);
    lift(rules, places, at);
    if let Some(wreck) = leaves {
        places.settle(wreck, at, rank, since, true);
    }
}

/// Снять место с карты.
fn lift(rules: &PlaceRules, places: &mut MapPlaces, at: Hex) {
    let Some(&MapPlace { kind, rank, .. }) = places.at(at) else {
        return;
    };
    let Some(rule) = rules.0.get(kind) else {
        return;
    };
    let strongest = rank >= rule.top();
    places.cells.retain(|p| p.at != at);
    if strongest || places.of(kind).count() < rule.floor() {
        places.clock_mut(kind).lull = rule.lull;
    }
}
