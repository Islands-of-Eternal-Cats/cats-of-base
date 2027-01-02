//! Сбор: рассадка за столом, ожидание у шлюза и уход.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::hex::Hex;
use crate::map::BaseMap;
use crate::path::find_path;
use crate::slots::{Rooms, seats_at};

use super::crew::{Crew, crew_traits, order_crew};
use super::field::take_order;
use super::haul::toilers;
use super::route::{aimed, field_road, field_way, hex_len};
use super::run::{Air, CrewQuery, DutyQuery, Member, RaidBooks, RaidRules};
use super::seats::{nearest_exit, seat_of, seat_order};
use super::stamina::{rest_due, stint_of};
use super::time::{duration, field_work, travel};

/// Ключи вылазок, которые ещё собираются (`Mission::key`): их дежурного парта не
/// берёт (§12.286). Одно выражение на обе рассадки — по приписке и в простое.
pub(crate) fn gathering_keys(missions: &Query<&Mission>) -> Vec<(i32, i32)> {
    missions
        .iter()
        .filter(|m| !m.gone)
        .map(|m| m.key())
        .collect()
}

/// Держит выбранный игроком отряд идущим к месту брифинга, а собравшийся — к шлюзу.
///
/// Состав здесь не трогается: его назначил `Sim::launch` в момент заявки, и
/// заменить выбывшего некем — это выбор игрока, а не раздача работы (§12.23).
/// Система нужна ровно для того, чтобы маршрут переживал изменения карты:
/// шлюз снесли, кота выбросило из ямы, боец проснулся после истощения.
/// Тот же случай, что `retry_orders` у приказа игрока.
///
/// **Сбор идёт в два шага** (§12.279). Сначала каждый садится на своё место
/// за столом (`seat_of`); когда сели **все** — спящий и раненый держат сбор,
/// как держали его у гаража (§12.191), — выбирается ближайший к столу шлюз, и
/// отряд идёт к нему. Уходит он, когда все стоят на шлюзе (`run_missions`).
pub(crate) fn gather_squad(
    rooms: Rooms,
    mut commands: Commands,
    mut missions: Query<(Entity, &mut Mission)>,
    // Весь состав, спящие и раненые включительно: по нему считается место за
    // столом (номер по `id`) и то, сели ли **все**.
    members: Query<(Entity, &Squad, &UnitId)>,
    crew: Query<
        (
            Entity,
            &Squad,
            &UnitId,
            &Position,
            Option<&Path>,
            Option<&Away>,
        ),
        // Спящего не трогаем: маршрут разбудил бы его, а истощение — не повод
        // гнать кота дальше. Проснётся — эта же система его и подберёт. Идущего
        // за снаряжением — тем более: одетым он уйдёт сильнее (§12.29, §12.34).
        // Раненого — тоже: в отряд его не берут вовсе, а если ранило уже
        // назначенного, отряд ждёт, пока тот встанет (§12.23, §12.37).
        // Идущего поесть перед вылазкой (§12.370) — тоже: сытость ему нужна
        // на весь срок, а отряд его подождёт.
        (Upright, NoErrand),
    >,
) {
    let (map, tiles) = (&*rooms.map, &*rooms.tiles);
    if missions.is_empty() {
        return;
    }
    let owners = rooms.owners();

    for (mission_e, mut mission) in &mut missions {
        // Номера за столом — по `id` всего состава, а не тех, кто сейчас на
        // ногах: иначе заснувший пересаживал бы соседей.
        let mut ids: Vec<&str> = members
            .iter()
            .filter(|(_, s, _)| s.0 == mission_e)
            .map(|(.., id)| id.0.as_str())
            .collect();
        ids.sort_unstable();
        // Роспуск: отпускаем **весь** состав. Спящего и раненого в `squad` ниже нет, и без
        // этого они навсегда остались бы в снятой вылазке (§12.713); их дорога — до лежанки
        // или еды, её не трогаем.
        let dissolve = |commands: &mut Commands, up: &[(Entity, usize, (i32, i32), bool)]| {
            for (cat_e, ..) in members.iter().filter(|(_, s, _)| s.0 == mission_e) {
                commands.entity(cat_e).remove::<Squad>();
            }
            for &(cat_e, ..) in up {
                commands.entity(cat_e).remove::<(Path, Stride)>();
            }
            commands.entity(mission_e).despawn();
        };
        // Кто в отряде и где он. Пустой маршрут считается пройденным:
        // `move_units` снимет его только следующим тиком.
        let mut left_base = false;
        let squad: Vec<(Entity, usize, (i32, i32), bool)> = crew
            .iter()
            .filter(|(_, s, ..)| s.0 == mission_e)
            .inspect(|(.., away)| left_base |= away.is_some())
            .map(|(e, _, id, p, path, _)| {
                let walking = path.is_some_and(|p| !p.steps.is_empty());
                let rank = ids.iter().position(|&i| i == id.0).unwrap_or(0);
                (e, rank, (p.x, p.y), walking)
            })
            .collect();
        // Отряд ушёл — дверь больше не пересматривается: вернутся коты туда,
        // откуда ушли, даже если шлюз успели снести.
        if left_base {
            continue;
        }

        // **Заказ без отряда** (§12.349) стола не знает: дверь выбрана на заявке, и кот
        // идёт прямо к ней. Снесли её — берётся ближайшая к ней; нет ни одной —
        // заявка снимается, коты возвращаются к делам.
        if mission.solo {
            let at = mission.exit.unwrap_or(mission.node);
            if !tiles.is_gate(map.tile_at(at.0, at.1)) {
                mission.exit = nearest_exit(map, tiles, at);
            }
            let Some(exit) = mission.exit else {
                dissolve(&mut commands, &squad);
                continue;
            };
            for &(cat_e, _, at, walking) in &squad {
                if walking || at == exit {
                    continue;
                }
                if let Some(steps) = find_path(map, tiles, at, exit) {
                    commands.entity(cat_e).insert(Path { steps });
                }
            }
            continue;
        }

        // **Снесённое место брифинга распускает собирающийся отряд** (§12.152,
        // §12.279). Правило то же, по которому снесённый станок уносит свой
        // заказ (§12.96): вылазка живёт в объекте, а объекта больше нет.
        let node = mission.node;
        let seats = seat_order(seats_at(map, tiles, &owners, node, TileRules::is_muster));
        if !tiles.is_muster(map.tile_at(node.0, node.1)) || seats.is_empty() {
            dissolve(&mut commands, &squad);
            continue;
        }

        // Шлюз снесли по дороге — дверь не приписана к отряду, значит берётся
        // следующая ближайшая; нет ни одной — отряд возвращается за стол.
        if let Some(exit) = mission.exit
            && !tiles.is_gate(map.tile_at(exit.0, exit.1))
        {
            mission.exit = nearest_exit(map, tiles, node);
        }

        // Все сели — брифинг, а за ним дверь (§12.280). «Все» — это весь
        // состав: спящий в `squad` не попал, и пока он спит, `ids` длиннее.
        // Встал кто-то посреди брифинга — счёт с нуля. Дежурный за столом не сидит
        // (§12.519): он идёт прямо к рации (`assign_relay`).
        if mission.exit.is_none() {
            let seated = squad
                .iter()
                .filter(|&&(_, rank, at, walking)| !walking && seat_of(&seats, rank) == Some(at))
                .count();
            if seated == ids.len() && seated > 0 {
                if mission.brief >= tiles.brief_of(map.tile_at(node.0, node.1)) {
                    mission.exit = nearest_exit(map, tiles, node);
                } else {
                    mission.brief += 1;
                }
            } else {
                mission.brief = 0;
            }
        }

        for &(cat_e, rank, at, walking) in &squad {
            let Some(goal) = mission.exit.or_else(|| seat_of(&seats, rank)) else {
                continue;
            };
            if walking || at == goal {
                continue;
            }
            if let Some(steps) = find_path(map, tiles, at, goal) {
                commands.entity(cat_e).insert(Path { steps });
            }
        }
    }
}

/// С чем собравшийся отряд выходит наружу.
enum Leave<'a> {
    /// Выполнить заказ этим составом.
    Order(&'a MissionRule, Crew),
    /// Без заказа (§12.498): дойти до гекса `to` шагом `len`.
    Walk { len: i32, to: Hex },
}

/// Собирающийся отряд: вылазка, весь состав и те, кто работает на заказе (§12.522).
pub(super) struct Party<'a> {
    pub(super) mission: Entity,
    pub(super) squad: &'a [Member],
    pub(super) hands: &'a [Entity],
    /// Заказ целиком, до `hauled`: по нему считают, на сколько хватит бодрости (§12.682).
    pub(super) whole: Option<&'a MissionRule>,
}

/// Отряд ещё на базе: ждёт сбора у шлюза и уходит, когда готов.
///
/// Зовёт `run_missions` каждый тик, пока наружу не вышел никто. Порядок этапов
/// (§12.649): прогноз (`plan_order` или `plan_walk`), ждут ли радиста
/// (`operator_waits`), все ли готовы — и уход (`depart`).
///
/// **Кого взяли, решено в момент клика** (§12.70): спящего, раненого и не
/// вернувшегося `launch_at` в отряд не записал вовсе, и ждать их некому. Ждут
/// ровно тех, кто уже в `Squad`, — они идут ногами, и это видимая игроку
/// беготня, а не простой. Минимум вилки здесь больше не спрашивается (§12.113):
/// недокомплект разрешён и уже оплачен — долей добычи и сроком.
pub(super) fn muster(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    books: &RaidBooks,
    (map, tiles): (&BaseMap, &TileRules),
    crew: &CrewQuery,
    roster: &Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    (duty, air): (&DutyQuery, &Air),
    mission: &mut Mission,
    rule_of: Option<&MissionRule>,
    party: &Party,
) {
    let site_rules = &raid_rules.sites;
    // Дорога зачистки — до выбранного гекса (§12.508): срок замёрзнет по ней.
    let order = rule_of.map(|rule| aimed(rule, site_rules, &raid_rules.field, mission.spot));
    let order = order.as_deref();
    let leave = match order {
        Some(rule) => plan_order(raid_rules, books, crew, mission, rule, party),
        None => plan_walk(raid_rules, crew, mission, party),
    };
    // Заросший вход (§12.497) держит сбор: наружу не выйти, пока его не
    // расчистили, — кроме самой расчистки. Отряд ждёт у шлюза, как ждёт
    // спящего.
    let shut = !order.is_some_and(|rule| rule.entrance())
        && crate::sites::home_overgrown(site_rules, &books.blights);
    // Без заказа отряд радиста не ждёт (§12.498).
    let waits = order.is_some() && operator_waits((map, tiles), roster, duty, air, mission.key());
    let ready = mission.rest.is_empty()
        && !shut
        && !waits
        && !party.squad.is_empty()
        && mission
            .exit
            .is_some_and(|gate| party.squad.iter().all(|m| m.at == gate && !m.walking));
    if ready {
        depart(commands, raid_rules, mission, leave, party);
    }
}

/// Приборы и тропы тех из отряда, кого назовёт `who`.
fn traits_among(
    raid_rules: &RaidRules,
    crew: &CrewQuery,
    mission_e: Entity,
    who: impl Fn(Entity) -> bool,
) -> Crew {
    crew_traits(
        &raid_rules.items,
        &raid_rules.perks,
        crew.iter()
            .filter(|(e, s, ..)| s.0 == mission_e && who(*e))
            .map(
                |(_, _, _, _, _, away, _, _, gear, .., (perks, _, pack, (carry, kit)))| {
                    (perks, (carry, gear, kit, pack, away.is_some()).into())
                },
            ),
    )
}

/// Прогноз уходящих на заказ: срок (`Mission::due`) и кому сперва выспаться
/// (`Mission::rest`).
fn plan_order<'a>(
    raid_rules: &RaidRules,
    books: &RaidBooks,
    crew: &CrewQuery,
    mission: &mut Mission,
    rule: &'a MissionRule,
    party: &Party,
) -> Leave<'a> {
    let hands = party.hands;
    let traits = order_crew(
        traits_among(raid_rules, crew, party.mission, |e| hands.contains(&e)),
        traits_among(raid_rules, crew, party.mission, |_| true),
    )
    .fielded(rule.abilities, raid_rules.abilities.active(&books.raids));
    let cats: Vec<Entity> = party.squad.iter().map(|m| m.cat).collect();
    let walk = travel(rule, traits);
    let traits = Crew {
        stint: party
            .whole
            .and_then(|whole| stint_of(raid_rules, crew, traits, whole, &cats, walk, None)),
        ..traits
    };
    // Приборы и ноша — уже сейчас: по ним делят остаток места (§12.650).
    super::field::freeze(mission, traits, rule.squad_max);
    // Прогноз срока для сытости (§12.370): тем же `duration` и теми же
    // тропами и приборами, что замёрзнут на уходе, — по нынешнему составу.
    // Срез связью сюда не входит: прогноз про запас, и пусть он будет с
    // запасом.
    mission.due = if party.squad.is_empty() {
        0
    } else {
        duration(rule, hands.len(), traits)
    };
    // Кому сперва выспаться (§12.514): дорога туда и обратно этим составом
    // (с тропами) и плата заказа — тем же `field_gap`, что у полевого отряда.
    let busy = toilers(Some(rule), &cats, hands);
    mission.rest = rest_due(
        raid_rules,
        crew,
        party.squad,
        walk,
        (rule.toll, field_work(rule, hands.len(), traits), busy),
    );
    Leave::Order(rule, traits)
}

/// Прогноз выхода без заказа (§12.498): ни брифинга, ни срока — отряд ждёт
/// только сбора у шлюза. Ушёл — стоит на гексе базы или идёт к названному гексу.
fn plan_walk<'a>(
    raid_rules: &RaidRules,
    crew: &CrewQuery,
    mission: &mut Mission,
    party: &Party,
) -> Leave<'a> {
    let sites = &raid_rules.sites;
    mission.due = 0;
    // Кому сперва выспаться (§12.514): дорога до названного гекса и
    // обратно — тем же шагом с тропами, каким отряд пойдёт.
    let cut = traits_among(raid_rules, crew, party.mission, |_| true).road_cut;
    let len = hex_len(raid_rules.field.step(), cut);
    let to = mission.field.route.last().copied().unwrap_or(sites.1);
    let walk = 2 * field_road(&sites.2, len, sites.1, to);
    mission.rest = rest_due(raid_rules, crew, party.squad, walk, (0, 0, &[]));
    Leave::Walk { len, to }
}

/// Держит ли уход обещанный дежурный (§12.278, §12.468): связь отряду обещали,
/// а он ещё не сел. Не ждём, когда свободной рации нет.
fn operator_waits(
    (map, tiles): (&BaseMap, &TileRules),
    roster: &Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    duty: &DutyQuery,
    air: &Air,
    key: (i32, i32),
) -> bool {
    let seated_elsewhere = duty
        .iter()
        .filter(|(_, d, _, p)| {
            p.is_none_or(|p| p.spot != key) && tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1))
        })
        .count();
    let promised = roster
        .iter()
        .any(|(post, away)| !away && post.is_some_and(|p| p.spot == key));
    promised && !air.holds(key) && air.radios > seated_elsewhere
}

/// Отряд выходит за шлюз: на заказ или к названному гексу.
fn depart(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    mission: &mut Mission,
    leave: Leave,
    party: &Party,
) {
    let sites = &raid_rules.sites;
    let start = Field {
        at: sites.1,
        // Приказ «выполни и вернись» (§12.530) — только у заказа.
        back: matches!(leave, Leave::Order(..)),
        ..Field::default()
    };
    match leave {
        // От гекса базы к месту заказа тем же `take_order`, что и приказ
        // снаружи. Приборы, работа и срок замерзают здесь же (§12.70, §12.256,
        // §12.261).
        Leave::Order(rule, traits) => take_order(
            mission,
            &start,
            rule,
            sites,
            &raid_rules.field,
            traits,
            party.hands.len(),
        ),
        Leave::Walk { len, to } => {
            mission.field = field_way(&sites.2, len, &start, to, 0).0;
        }
    }
    mission.gone = true;
    for m in party.squad {
        commands.entity(m.cat).insert(Away);
    }
}
