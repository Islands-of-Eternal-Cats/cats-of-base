//! Сбор: рассадка за столом, ожидание у шлюза и уход.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::hex::Hex;
use crate::map::BaseMap;
use crate::path::find_path;
use crate::slots::{owners_of, seats_at};

use super::crew::{Crew, crew_traits, order_crew};
use super::field::take_order;
use super::route::{aimed, field_road, field_way, hex_len};
use super::run::{CrewQuery, DutyQuery, RaidBooks, RaidRules};
use super::seats::{nearest_exit, seat_of, seat_order};
use super::stamina::rest_due;
use super::time::{duration, field_work, travel};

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
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    structures: Res<StructureRules>,
    placed: Query<&Structure>,
    mut commands: Commands,
    mut missions: Query<(Entity, &mut Mission)>,
    // Весь состав, спящие и раненые включительно: по нему считается место за
    // столом (номер по `id`) и то, сели ли **все**.
    members: Query<(&Squad, &UnitId)>,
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
        (
            Without<Rest>,
            Without<Equipping>,
            Without<Healing>,
            Without<Eating>,
        ),
    >,
    // Радисты (§12.286): за стол брифинга садится и приписанный к отряду
    // радист. Одолженный дежурный (`lent`) — нет (§12.519): он не член отряда,
    // идёт сразу к рации (`assign_relay`), и брифинг его не ждёт. Все, кто на базе, — по ним считается «сели ли все».
    operators: Query<(&Posted, &UnitId), Without<Away>>,
    // Уже сидящие (или идущие) на своём стуле — их стул держит `OnDuty`.
    seated_ops: Query<(Entity, &Posted, &UnitId, &Position, &OnDuty, Option<&Path>)>,
    // Свободные — те же фильтры, что у `assign_relay`. С дела радиста снимает
    // сама заявка (`launch_at`), как бойца: ждать, пока он освободится сам,
    // значило ждать вечно — стройка и подвоз идут сплошняком.
    free_ops: Query<(Entity, &Posted, &UnitId, &Position), Free>,
) {
    if missions.is_empty() {
        return;
    }
    let map = &*map;
    let owners = owners_of(map, &structures, &placed);

    for (mission_e, mut mission) in &mut missions {
        // Номера за столом — по `id` всего состава, а не тех, кто сейчас на
        // ногах: иначе заснувший пересаживал бы соседей.
        let mut ids: Vec<&str> = members
            .iter()
            .filter(|(s, _)| s.0 == mission_e)
            .map(|(_, id)| id.0.as_str())
            .collect();
        ids.sort_unstable();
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
                mission.exit = nearest_exit(map, &tiles, at);
            }
            let Some(exit) = mission.exit else {
                for &(cat_e, ..) in &squad {
                    commands.entity(cat_e).remove::<(Squad, Path, Stride)>();
                }
                commands.entity(mission_e).despawn();
                continue;
            };
            for &(cat_e, _, at, walking) in &squad {
                if walking || at == exit {
                    continue;
                }
                if let Some(steps) = find_path(map, &tiles, at, exit) {
                    commands.entity(cat_e).insert(Path { steps });
                }
            }
            continue;
        }

        // **Снесённое место брифинга распускает собирающийся отряд** (§12.152,
        // §12.279). Правило то же, по которому снесённый станок уносит свой
        // заказ (§12.96): вылазка живёт в объекте, а объекта больше нет.
        let node = mission.node;
        // Радист вылазки приписан к её ключу (§12.469): к ведущему отряду, а у
        // вылазки без отрядов — к столу.
        let key = mission.key();
        let seats = seat_order(seats_at(map, &tiles, &owners, node, TileRules::is_muster));
        if !tiles.is_muster(map.tile_at(node.0, node.1)) || seats.is_empty() {
            for &(cat_e, ..) in &squad {
                commands.entity(cat_e).remove::<(Squad, Path, Stride)>();
            }
            commands.entity(mission_e).despawn();
            continue;
        }

        // Шлюз снесли по дороге — дверь не приписана к отряду, значит берётся
        // следующая ближайшая; нет ни одной — отряд возвращается за стол.
        if let Some(exit) = mission.exit
            && !tiles.is_gate(map.tile_at(exit.0, exit.1))
        {
            mission.exit = nearest_exit(map, &tiles, node);
        }

        // Все сели — брифинг, а за ним дверь (§12.280). «Все» — это весь
        // состав: спящий в `squad` не попал, и пока он спит, `ids` длиннее.
        // Встал кто-то посреди брифинга — счёт с нуля.
        // Радисты отряда садятся **после** бойцов (§12.286): их номера за
        // столом продолжают состав, по `id`.
        let mut ops: Vec<&str> = operators
            .iter()
            .filter(|(p, _)| p.spot == key && !p.lent)
            .map(|(_, id)| id.0.as_str())
            .collect();
        ops.sort_unstable();
        let op_seat = |id: &str| {
            let j = ops.iter().position(|&o| o == id).unwrap_or(0);
            seat_of(&seats, ids.len() + j)
        };

        if mission.exit.is_none() {
            let seated = squad
                .iter()
                .filter(|&&(_, rank, at, walking)| !walking && seat_of(&seats, rank) == Some(at))
                .count();
            let ops_seated = seated_ops
                .iter()
                .filter(|(_, p, id, at, duty, path)| {
                    p.spot == key
                        && !p.lent
                        && Some(duty.spot) == op_seat(id.0.as_str())
                        && (at.x, at.y) == duty.spot
                        && path.is_none_or(|p| p.steps.is_empty())
                })
                .count();
            // Радиста, пришедшего к столу, сажаем на его стул: `OnDuty` на
            // стуле — та же занятость, что у рации, и раздатчики его не тронут.
            for (cat_e, p, id, at) in &free_ops {
                if p.spot != key || p.lent {
                    continue;
                }
                let Some(seat) = op_seat(id.0.as_str()) else {
                    continue;
                };
                let steps = find_path(map, &tiles, (at.x, at.y), seat).unwrap_or_default();
                commands
                    .entity(cat_e)
                    .insert((OnDuty { spot: seat }, Path { steps }));
            }
            // Сидящего не на своём стуле — пересаживаем. Номер стула радиста
            // продолжает состав, и состав, выросший при сидящем радисте
            // (отозвали и тут же отправили снова, с новым бойцом), сдвигает
            // его стул: `OnDuty` держит прежний, `free_ops` его не видит, и
            // брифинг ждал бы, пока радист не свалится без сил.
            for (cat_e, p, id, at, duty, _) in &seated_ops {
                if p.spot != key || p.lent {
                    continue;
                }
                let Some(seat) = op_seat(id.0.as_str()) else {
                    continue;
                };
                if duty.spot == seat {
                    continue;
                }
                let steps = find_path(map, &tiles, (at.x, at.y), seat).unwrap_or_default();
                commands
                    .entity(cat_e)
                    .insert((OnDuty { spot: seat }, Path { steps }));
            }
            if seated == ids.len() && ops_seated == ops.len() && seated > 0 {
                if mission.brief >= tiles.brief_of(map.tile_at(node.0, node.1)) {
                    mission.exit = nearest_exit(map, &tiles, node);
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
            if let Some(steps) = find_path(map, &tiles, at, goal) {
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

/// Отряд ещё на базе: ждёт сбора у шлюза и уходит, когда готов.
///
/// Зовёт `run_missions` каждый тик, пока наружу не вышел никто. По дороге пишет
/// прогноз срока (`Mission::due`) и кому сперва выспаться (`Mission::rest`).
pub(super) fn muster(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    books: &RaidBooks,
    (map, tiles): (&BaseMap, &TileRules),
    crew: &CrewQuery,
    roster: &Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    // Дежурные, сила связи по столам и сколько на базе раций с толком.
    (duty, duty_at, radios): (&DutyQuery, &[((i32, i32), i32)], usize),
    (mission_e, mission): (Entity, &mut Mission),
    rule_of: Option<&MissionRule>,
    squad: &[(Entity, (i32, i32), bool, bool, i32, i32)],
    hands: &[Entity],
) {
    let RaidRules {
        stats: stat_rules,
        items,
        perks: perk_rules,
        health: hurts,
        abilities: ability_rules,
        sites: site_rules,
        field: field_rules,
        needs,
        food,
        ..
    } = raid_rules;
    let RaidBooks { raids, blights, .. } = books;
    let exit = mission.exit;
    let gate = exit.unwrap_or(mission.node);
    // Уходим, когда все, кого взяли, стоят на шлюзе: пустой отряд здесь —
    // это «ещё идут», а не «недобрали».
    //
    // **Кого взяли, решено в момент клика** (§12.70): спящего, раненого и не
    // вернувшегося `launch_at` в отряд не записал вовсе, и ждать их некому.
    // Ждут ровно тех, кто уже в `Squad`, — они идут ногами, и это видимая
    // игроку беготня, а не простой.
    // Минимум вилки здесь больше не спрашивается (§12.113): недокомплект
    // разрешён и уже оплачен — долей добычи и сроком. Ждать некого, если
    // все, кого взяли, дошли.
    // Приписанный к отряду радист (§12.278, §12.285) держит сбор, пока не
    // сел: отряд без связи, которую игрок назначил, не уходит. Пленного не
    // ждём — его не дождаться, — и не ждём, когда рации нет свободной.

    // Дорога зачистки — до выбранного гекса (§12.508): срок замёрзнет по ней.
    let order = rule_of.map(|rule| aimed(rule, site_rules, field_rules, mission.spot));
    let order = order.as_deref();
    // С чем уходят и ждут ли радиста.
    let (leave, operator_waits) = if let Some(rule) = order {
        let node = mission.key();
        let seated_elsewhere = duty
            .iter()
            .filter(|(_, d, _, p)| {
                p.is_none_or(|p| p.spot != node)
                    && tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1))
            })
            .count();
        let operator_waits = roster
            .iter()
            .any(|(post, away)| !away && post.is_some_and(|p| p.spot == node))
            && !duty_at.iter().any(|(spot, _)| *spot == node)
            && radios > seated_elsewhere;
        // Прогноз срока для сытости (§12.370): тем же `duration` и теми же
        // тропами и приборами, что замёрзнут на уходе, — по нынешнему составу.
        // Срез связью сюда не входит: прогноз про запас, и пусть он будет с
        // запасом.
        let traits_of = |cats: &dyn Fn(Entity) -> bool| {
            crew_traits(
                items,
                perk_rules,
                crew.iter()
                    .filter(|(e, s, ..)| s.0 == mission_e && cats(*e))
                    .map(|(.., gear, _, _, _, (perks, ..))| (perks, gear)),
            )
        };
        let traits = order_crew(traits_of(&|e| hands.contains(&e)), traits_of(&|_| true));
        let traits = traits.fielded(rule.abilities, ability_rules.active(raids));
        mission.due = if squad.is_empty() {
            0
        } else {
            duration(rule, hands.len(), traits)
        };
        // Кому сперва выспаться (§12.514): дорога туда и обратно этим составом
        // (с тропами) и плата заказа — тем же `field_gap`, что у полевого отряда.
        mission.rest = rest_due(
            needs,
            food,
            items,
            stat_rules,
            hurts,
            crew,
            squad,
            travel(rule, traits),
            (rule.toll, field_work(rule, hands.len(), traits), hands),
        );
        (Leave::Order(rule, traits), operator_waits)
    } else {
        // Выход наружу без заказа (§12.498): отряд ждёт только сбора у шлюза —
        // ни брифинга по заказу, ни прогноза срока, ни радиста. Ушёл — стоит на
        // гексе базы или идёт к названному гексу.
        mission.due = 0;
        // Кому сперва выспаться (§12.514): дорога до названного гекса и
        // обратно — тем же шагом с тропами, каким отряд пойдёт.
        let len = hex_len(
            field_rules.step(),
            crew_traits(
                items,
                perk_rules,
                crew.iter()
                    .filter(|(_, s, ..)| s.0 == mission_e)
                    .map(|(.., gear, _, _, _, (perks, ..))| (perks, gear)),
            )
            .road_cut,
        );
        let to = mission.field.route.last().copied().unwrap_or(site_rules.1);
        let walk = 2 * field_road(&site_rules.2, len, site_rules.1, to);
        mission.rest = rest_due(
            needs,
            food,
            items,
            stat_rules,
            hurts,
            crew,
            squad,
            walk,
            (0, 0, &[]),
        );
        (Leave::Walk { len, to }, false)
    };
    // Заросший вход (§12.497) держит сбор: наружу не выйти, пока его не
    // расчистили, — кроме самой расчистки. Отряд ждёт у шлюза, как ждёт
    // спящего.
    let ready = exit.is_some()
        && mission.rest.is_empty()
        && (order.is_some_and(|rule| rule.home)
            || !crate::sites::home_overgrown(site_rules, blights))
        && !operator_waits
        && !squad.is_empty()
        && squad
            .iter()
            .all(|&(_, at, walking, ..)| at == gate && !walking);
    if !ready {
        return;
    }
    let start = Field {
        at: site_rules.1,
        // Приказ «выполни и вернись» (§12.530) — только у заказа.
        back: order.is_some(),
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
            site_rules,
            field_rules,
            traits,
            hands.len(),
        ),
        Leave::Walk { len, to } => {
            mission.field = field_way(&site_rules.2, len, &start, to, 0).0;
        }
    }
    mission.gone = true;
    for &(cat_e, ..) in squad {
        commands.entity(cat_e).insert(Away);
    }
}
