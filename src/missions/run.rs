//! Система вылазок: очередь, связь, полевой шаг и возвращение.

use bevy_ecs::prelude::*;
use bevy_ecs::system::SystemParam;

use crate::components::*;
use crate::hauling::spill;
use crate::map::BaseMap;
use crate::relay::{duty_gain, road_boost};
use crate::sites::spot_danger;
use crate::skills::{SKILL_RAID, SKILL_RELAY, level_of};

use super::field::{FieldCtx, FieldStep, field_step};
use super::gathering::{Party, muster};
use super::haul::{Passage, fit_work, hauled, on_shift, toilers};
use super::loot::{Claims, Earned, claims, frozen};
use super::route::{field_ticks, hex_len};
use super::settle::{Roll, settle_work};
use super::stamina::stint_of;
use super::verdict::{Outcome, crew_danger, crew_force, guide_of, outcome};

/// Правила, по которым считается исход вылазки, — одним параметром.
///
/// Свёрнуты не для красоты: у `run_missions` их четыре, и порознь система
/// упирается в предел числа параметров bevy. Тот же приём, что сборка цепочки
/// тремя группами в `schedule.rs`, и по той же причине.
/// Отряд в запросе `run_missions` — и для полевого шага (§12.498).
pub(crate) type CrewQuery<'w, 's> = Query<
    'w,
    's,
    (
        Entity,
        &'static Squad,
        &'static UnitId,
        &'static Position,
        Option<&'static Path>,
        Option<&'static Away>,
        Option<&'static Skills>,
        Option<&'static mut Energy>,
        Option<&'static Gear>,
        Option<&'static mut Health>,
        // Врождённое: им отряд режет опасность заказа (§12.70). Читается только
        // здесь и в прогнозе для панели — двумя вызывающими одного выражения,
        // как и сила (инвариант 14).
        Option<&'static Stats>,
        // Личное дело: вылазка — единственное место, где в него пишутся три
        // поля из пяти. ⚠️ **Только `Option`**: коты из ASCII-схем собираются
        // мимо `spawn_cat` и дела не имеют, а неоптиональный `&mut Record`
        // молча выкинул бы их из запроса — то есть сломал бы вылазки целиком.
        Option<&'static mut Record>,
        // Перки: «Знание троп» укорачивает дорогу всему отряду (§12.256).
        // Рядом — сытость: по ней полевой отряд считает запас хода (§12.498);
        // парой, потому что запрос упёрся в предел арности.
        // И рюкзак (§12.499): паёк и аптечка тратятся в поле по порогам, а
        // сытость поэтому пишется.
        (
            Option<&'static Perks>,
            Option<&'static mut Fed>,
            Option<&'static mut Pack>,
            // Лапы и приписка припасов (§12.650, §12.665): сколько отряд унесёт.
            (Option<&'static Carry>, Option<&'static Kit>),
        ),
    ),
>;

#[derive(SystemParam)]
pub(crate) struct RaidRules<'w> {
    pub(crate) missions: Res<'w, MissionRules>,
    pub(crate) skills: Res<'w, SkillRules>,
    pub(crate) stats: Res<'w, StatRules>,
    pub(crate) items: Res<'w, ItemRules>,
    /// Числа перков (§12.256): «Знание троп» укорачивает дорогу отряда.
    pub(crate) perks: Res<'w, PerkRules>,
    /// Порог ранения: по нему личное дело считает **переход**, а не урон.
    /// Лежит здесь, а не шестнадцатым параметром системы, по той же причине,
    /// по которой свёрнуты остальные четыре.
    pub(crate) health: Res<'w, HealthRules>,
    /// Породы очагов: по ним считается надбавка за ступень (§12.198). Здесь же
    /// и по той же причине — система и без них у предела параметров.
    pub(crate) blights: Res<'w, BlightRules>,
    pub(crate) places: Res<'w, PlaceRules>,
    /// Какой вылазкой база осваивает возможность отряда (§12.261).
    pub(crate) abilities: Res<'w, AbilityRules>,
    /// Карта штаба: гекс базы, на котором заросший вход надбавки не даёт
    /// (§12.497).
    pub(crate) sites: Res<'w, SiteRules>,
    /// Полевой отряд (§12.498): шаг по гексу, ставки бодрости и голод — по
    /// ним идёт плата снаружи и считается запас хода.
    pub(crate) field: Res<'w, FieldRules>,
    pub(crate) needs: Res<'w, NeedRules>,
    pub(crate) food: Res<'w, FoodRules>,
    pub(crate) pace: Res<'w, PaceRules>,
}

/// Дежурные, дошедшие до рации (§12.60).
pub(super) type DutyQuery<'w, 's> = Query<
    'w,
    's,
    (
        Entity,
        &'static OnDuty,
        Option<&'static Skills>,
        Option<&'static Posted>,
    ),
    Without<Path>,
>;

/// Что вылазка двигает у базы — одним параметром: у системы предел арности.
#[derive(SystemParam)]
pub(crate) struct RaidBooks<'w> {
    pub(super) fame: ResMut<'w, Fame>,
    pub(super) standing: ResMut<'w, Standing>,
    /// Журнал совершённого (§12.58) и номер выполнения (§12.349).
    pub(super) raids: ResMut<'w, Raids>,
    pub(super) tally: ResMut<'w, RaidTally>,
    /// Запасы мест (§12.546).
    pub(super) reserves: ResMut<'w, Reserves>,
    /// Обе угрозы карты и то, что на ней растёт.
    pub(super) blights: ResMut<'w, Blights>,
    /// Места (§12.631): сняли — с карты ушло.
    pub(super) places: ResMut<'w, MapPlaces>,
}

/// Отправляет собравшийся отряд, крутит таймер и возвращает котов с добычей.
///
/// Стоит после `move_units`: кот, шагнувший на шлюз в этом тике, засчитывается
/// сразу, — и до `settle_stacks`, чтобы добыча, вывалившаяся в свежую яму,
/// съехала на пол тем же тиком (§12.15).
///
/// **Провал может оставить кота в плену** (§12.40), а вылазка с `free` —
/// привести пленных обратно. И то, и другое — работа с составом отряда, а не с
/// добычей, поэтому живёт здесь же: другого места, где известно, чем кончилась
/// вылазка, нет.
///
/// Вылазки идут **по столу** (`turn_order`): двое, кончившие дело в один тик, делят
/// между собой, кого база ещё может потерять, и решать это порядком ECS нельзя.
pub(crate) fn run_missions(
    raid_rules: RaidRules,
    factions: Res<FactionRules>,
    mut books: RaidBooks,
    mut commands: Commands,
    mut missions: Query<(Entity, &mut Mission)>,
    mut crew: CrewQuery,
    // Весь личный состав базы: по нему считается, есть ли кому прийти за
    // пленным. **Ушедшие сюда входят** (§12.59): кот в поле — твой кот, он
    // вернётся и сходит за товарищем, — тот же довод, что у `WorldFacts::cats`
    // в целях. Фильтр `Without<Away>` стоял здесь, пока вылазка была одна; с
    // несколькими узлами связи он превращался в бесплатную страховку — «отправь
    // второй отряд, и первый никого не потеряет», — потому что второй отряд не
    // попадал в счёт и проверка занижала силы базы.
    // Весь личный состав — и для счёта котов, и для приписки дежурного (§12.278):
    // отряд ждёт обещанного ему.
    roster: Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    // Пленные — те, за кем идёт вылазка с `free`. Только сущности: позицию
    // им ставит `Commands`, иначе этот запрос конфликтовал бы с `crew` за
    // `Position` и bevy уронил бы систему на старте.
    captives: Query<Entity, With<Captive>>,
    // Дежурные на узлах связи (§12.60). Только те, кто **дошёл**: идущий к рации
    // ещё не держит связь, и засчитывать ему дорогу значило бы платить за
    // намерение. Позиция сюда не нужна — `assign_relay` ведёт кота маршрутом, и
    // «дошёл» это снятый `Path`.
    duty: DutyQuery,
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    mut stacks: Query<(Entity, &Position, &mut Stack)>,
    // Надетые вещи с прочностью (§12.317): износ снимается с них самих.
    mut worn_things: Query<(&Thing, &Place, &mut Wear)>,
) {
    let RaidRules {
        missions: rules,
        skills: skill_rules,
        places: place_rules,
        ..
    } = &raid_rules;
    let air = Air::of(&duty, &map, &tiles, skill_rules);
    tire_the_waiting(&mut missions, &raid_rules, &crew, &books.places);
    let shared = shared_claims(&missions, &raid_rules, place_rules, &books);
    let mut passage = Passage::of(missions.iter().map(|(e, m)| {
        let works = crew
            .iter()
            .filter(|(_, s, id, ..)| s.0 == e && m.works(&id.0));
        (m, works.count())
    }));
    let mut base = Roll {
        cats: roster
            .iter()
            .count()
            .saturating_sub(captives.iter().count()),
        lost: 0,
    };
    // Есть ли кому платить опытом: домен «Связь» растёт от дежурства, но только
    // пока в поле кто-то есть — пустой эфир это не работа (§12.17, §12.60).
    let mut anyone_away = false;
    for mission_e in turn_order(&missions, &crew) {
        let Ok((_, mut mission)) = missions.get_mut(mission_e) else {
            continue;
        };
        // Логово растёт, пока отряд идёт (§12.552): заказ берём по ступени.
        mission.rank =
            crate::places::mission_rank(&mission, rules.0.get(mission.def), &books.places);
        // У полевого отряда заказа может не быть вовсе (§12.498): он стоит,
        // идёт к гексу или домой. Обычной вылазке без заказа делать нечего.
        let ranked = rules
            .0
            .get(mission.def)
            .map(|r| crate::places::ranked(r, place_rules, Some(mission.rank)));
        let squad = squad_of(&crew, &raid_rules, mission_e);
        // Кто из отряда работает на заказе (§12.522): по ним исход, плата,
        // раны и износ. Прочие ждут рядом, а на месте с запасом сменяют их (§12.667).
        let hands: Vec<Entity> = crew
            .iter()
            .filter(|(_, s, id, ..)| s.0 == mission_e && mission.works(&id.0))
            .map(|(e, ..)| e)
            .collect();
        // Место с запасом — по ноше отряда (§12.650): своя порция, своя работа и плата.
        let portion = ranked
            .as_deref()
            .map_or_else(Vec::new, |rule| portion_of(&shared, &books, &mission, rule));
        let hauled = ranked.as_deref().map(|rule| {
            hauled(
                &raid_rules.items,
                frozen(&mission),
                squad.len(),
                rule,
                &portion,
            )
        });
        let rule_of = hauled.as_deref();
        if rule_of.is_none() && mission.def != NO_ORDER {
            continue;
        }

        if !squad.iter().any(|m| m.away) {
            muster(
                &mut commands,
                &raid_rules,
                &books,
                (&map, &tiles),
                &crew,
                &roster,
                (&duty, &air),
                &mut mission,
                rule_of,
                &Party {
                    mission: mission_e,
                    squad: &squad,
                    hands: &hands,
                    whole: ranked.as_deref(),
                },
            );
            continue;
        }

        // Отряд в поле. База о нём ничего не знает: ни обычной усталости, ни
        // маршрутов — вылазка считается, а не симулируется (§12.22). Исход
        // встаёт на конце работы (§12.244), плата заказа копится до него по
        // тикам (§12.369); домой отряд несёт только долю добычи.
        anyone_away = true;
        let out =
            rule_of.map(|rule| outcome_now(&raid_rules, &books, &mission, rule, &squad, &hands));
        let cats: Vec<Entity> = squad.iter().map(|m| m.cat).collect();
        train_raiders(
            &mut commands,
            skill_rules,
            &mission,
            toilers(rule_of, &cats, &hands),
            hands.len(),
        );
        let boost = air.boost_of(&raid_rules.pace, mission.key());
        let (pitch, key) = (mission.pitch(), mission.key());
        let open = passage.open(pitch, key, rule_of, hands.len());
        let waited = !mission.field.working();
        if let Some(rule) = rule_of {
            let mut field = std::mem::take(&mut mission.field);
            fit_work(&mut mission, &mut field, rule, hands.len());
            mission.field = field;
        }
        let step = step_outside(
            &raid_rules,
            &factions,
            &mut books,
            &mut crew,
            &mut mission,
            (rule_of, out),
            (&cats, &hands),
            &portion,
            (boost, open),
        );
        if let FieldStep::Go(field) = &step
            && waited
            && field.working()
        {
            passage.enter(pitch, key, hands.len());
        }
        match step {
            FieldStep::Go(field) => mission.field = field,
            FieldStep::Settle(field) => {
                mission.field = field;
                let (Some(rule), Some(out)) = (rule_of, out) else {
                    continue;
                };
                settle_work(
                    &mut commands,
                    &raid_rules,
                    &factions,
                    &mut books,
                    &mut crew,
                    &mut worn_things,
                    &mut base,
                    (mission_e, &mut mission),
                    (rule, out),
                    &hands,
                    &cats,
                    &portion,
                );
            }
            FieldStep::Home(field) => {
                homecoming(
                    &mut commands,
                    &mut stacks,
                    &mut books.blights,
                    &raid_rules.blights,
                    &raid_rules.sites,
                    &captives,
                    &cats,
                    // Дверь, через которую ушли, — через неё и вернулись (§12.279).
                    mission.exit.unwrap_or(mission.node),
                    &field.carried,
                    field.rescued,
                );
                commands.entity(mission_e).despawn();
            }
        }
    }

    if anyone_away {
        train_duty(&mut commands, skill_rules, &duty, (&map, &tiles));
    }
}

/// Очередь вылазок на тик: по столу — он слот вылазки (§12.469). Вылазки без
/// стола («Пошарить рядом») могут делить клетку, их различает первый по `id` кот:
/// обход ECS зависит от истории вставок (§11).
fn turn_order(missions: &Query<(Entity, &mut Mission)>, crew: &CrewQuery) -> Vec<Entity> {
    let mut queue: Vec<((i32, i32), Option<&str>, Entity)> = missions
        .iter()
        .map(|(e, m)| {
            let first = crew
                .iter()
                .filter(|(_, s, ..)| s.0 == e)
                .map(|(_, _, id, ..)| id.0.as_str())
                .min();
            ((m.node.1, m.node.0), first, e)
        })
        .collect();
    queue.sort_unstable_by_key(|&(table, first, _)| (table, first));
    queue.into_iter().map(|(.., e)| e).collect()
}

/// Кот отряда глазами вылазки.
pub(super) struct Member {
    pub(super) cat: Entity,
    pub(super) at: (i32, i32),
    pub(super) walking: bool,
    pub(super) away: bool,
    /// Вклад кота в силу отряда: сам он стоит единицу, навык —
    /// сверху, надетое — ещё сверху. Нулевой навык поэтому не значит
    /// «бесполезен», а снаряжение — второе слагаемое, которое растёт
    /// не от навыка и не упирается в его потолок (§12.29).
    force: i32,
    /// Ступень проводника (§12.70).
    guide: i32,
}

/// Отряд вылазки поимённо, по `id`: на этом порядке стоит очередь смен (`on_shift`), а
/// обход ECS меняется от тика к тику.
fn squad_of(crew: &CrewQuery, raid_rules: &RaidRules, mission_e: Entity) -> Vec<Member> {
    let RaidRules {
        skills: skill_rules,
        stats: stat_rules,
        items,
        ..
    } = raid_rules;
    let raid = skill_rules.index_of(SKILL_RAID);
    let mut squad: Vec<(&str, Member)> = crew
        .iter()
        .filter(|(_, s, ..)| s.0 == mission_e)
        .map(
            |(cat, _, id, p, path, away, skills, _, gear, _, stats, ..)| {
                (
                    id.0.as_str(),
                    Member {
                        cat,
                        at: (p.x, p.y),
                        walking: path.is_some_and(|p| !p.steps.is_empty()),
                        away: away.is_some(),
                        force: 1
                            + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                            + items.force_of_gear(gear),
                        guide: guide_of(stat_rules, stats),
                    },
                )
            },
        )
        .collect();
    squad.sort_unstable_by_key(|m| m.0);
    squad.into_iter().map(|m| m.1).collect()
}

/// Эфир базы в этом тике.
///
/// **Связь именная** (§12.278, отменяет §12.152 в этой части): дежурный
/// ведёт **свой** отряд — тот, к столу которого приписан (§12.285), — с
/// любой рации, где сидит, поэтому крутой радист и новичок ускоряют свои
/// отряды по-разному. Вклады считаются **один раз за тик**, до цикла по
/// миссиям; ключ — стол отряда, а сила — рация под лапами.
pub(super) struct Air {
    gains: Vec<((i32, i32), i32)>,
    /// Сколько раций с толком от дежурства есть на базе (§12.285): радист ждёт
    /// свободную, а если сесть ему некуда вовсе — отряд его не ждёт, иначе
    /// снесённая рация заперла бы вылазку навсегда.
    pub(super) radios: usize,
}

impl Air {
    fn of(duty: &DutyQuery, map: &BaseMap, tiles: &TileRules, skill_rules: &SkillRules) -> Self {
        let gains = duty
            .iter()
            // Стул за столом брифинга (§12.286) — тоже `OnDuty`, но не эфир.
            .filter(|(_, on_duty, ..)| {
                tiles.is_relay_node(map.tile_at(on_duty.spot.0, on_duty.spot.1))
            })
            .filter_map(|(_, on_duty, skills, post)| {
                let gain = duty_gain(tiles, map, skill_rules, skills, on_duty.spot);
                post.map(|p| (p.spot, gain))
            })
            .collect();
        let radios = crate::relay::relay_cells(map, tiles)
            .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
            .count();
        Air { gains, radios }
    }

    /// Сел ли дежурный вылазки к рации.
    pub(super) fn holds(&self, key: (i32, i32)) -> bool {
        self.gains.iter().any(|&(spot, _)| spot == key)
    }

    /// На сколько связь сокращает этой вылазке дорогу.
    ///
    /// Связь копится **за каждый тик**, пока на базе сидит дежурный (§12.60,
    /// §12.152). Одним замером её мерить нельзя: на уходе хватило бы посадить
    /// кота на тик, а на возвращении бонус повис бы на том, кто случайно оказался
    /// у рации в последний тик, — это уже не решение игрока, а расписание.
    fn boost_of(&self, pace: &PaceRules, key: (i32, i32)) -> i32 {
        let gain = self.gains.iter().filter(|&&(spot, _)| spot == key);
        road_boost(pace, gain.map(|&(_, g)| g).sum())
    }
}

/// Ждущие у прохода тратят силы на месте, поэтому возьмут меньше, чем собирались
/// (§12.682), — но не уйдут пустыми, пока хватает хоть на штуку. До раздачи долей: что они
/// уже не унесут, достанется другим.
fn tire_the_waiting(
    missions: &mut Query<(Entity, &mut Mission)>,
    raid_rules: &RaidRules,
    crew: &CrewQuery,
    places: &MapPlaces,
) {
    for (e, mut m) in missions.iter_mut().filter(|(_, m)| m.field.waiting()) {
        let Some(had) = m.stint else { continue };
        let Some(rule) = raid_rules.missions.0.get(m.def) else {
            continue;
        };
        let rank = crate::places::mission_rank(&m, Some(rule), places);
        let whole = crate::places::ranked(rule, &raid_rules.places, Some(rank));
        let cats: Vec<Entity> = crew
            .iter()
            .filter(|(_, s, ..)| s.0 == e)
            .map(|(cat, ..)| cat)
            .collect();
        let sites = &raid_rules.sites;
        let pace = hex_len(raid_rules.field.step(), m.cut);
        let back = field_ticks(&sites.2, pace, &m.field, sites.1, 0);
        // Этот тик они тоже простоят.
        let now = stint_of(raid_rules, crew, frozen(&m), &whole, &cats, back, Some(1));
        m.stint = now.map(|n| n.min(had));
    }
}

/// Кому сколько обещано там, где место разбирают вместе (§12.564): до цикла,
/// чтобы порядок обхода вылазок ничего не решал (§11).
fn shared_claims(
    missions: &Query<(Entity, &mut Mission)>,
    raid_rules: &RaidRules,
    place_rules: &PlaceRules,
    books: &RaidBooks,
) -> Vec<(Pitch, Claims)> {
    let rules = &raid_rules.missions;
    let mut pitches: Vec<Pitch> = missions
        .iter()
        .filter(|(_, m)| !m.done() && rules.0.get(m.def).is_some_and(|r| r.reserve > 0))
        .map(|(_, m)| m.pitch())
        .collect();
    pitches.sort_unstable();
    pitches.dedup();
    pitches
        .into_iter()
        .map(|at @ (def, spot)| {
            let rule = &rules.0[def];
            let rank = crate::places::rank_of(rule, &books.places, spot);
            let rule = crate::places::ranked(rule, place_rules, rank);
            let claims = claims(
                at,
                &rule,
                books.tally.of(def),
                Stock::of(&books.reserves, &books.places, def, &rule, spot),
                &raid_rules.items,
                raid_rules.field.step(),
                &raid_rules.sites,
                missions.iter().map(|(_, m)| m),
            );
            (at, claims)
        })
        .collect()
}

/// Что лежит на месте для этой вылазки: обещанная доля, а где место не делят —
/// весь остаток.
fn portion_of(
    shared: &[(Pitch, Claims)],
    books: &RaidBooks,
    mission: &Mission,
    rule: &MissionRule,
) -> Vec<(usize, i32)> {
    let mine = shared.iter().find(|s| s.0 == mission.pitch());
    match mine.and_then(|s| s.1.of(mission.key())) {
        Some(portion) => portion.clone(),
        None => {
            let (def, spot) = mission.pitch();
            Stock::of(&books.reserves, &books.places, def, rule, spot).portion(
                rule,
                books.tally.of(def),
                &mission.got,
            )
        }
    }
}

/// Опыт капает за тик в поле, как и на любой другой работе (§12.17):
/// начисляет его `train_skills` в конце цепочки, здесь только маркер.
/// Растит её заказ — с выхода до конца, вместе с дорогой (§12.530);
/// стоять снаружи без заказа — не работа, иначе стояние у порога
/// стало бы партой без потолка (§12.498).
fn train_raiders(
    commands: &mut Commands,
    skill_rules: &SkillRules,
    mission: &Mission,
    // Кто трудится и сколько их работает разом (§12.667).
    cats: &[Entity],
    room: usize,
) {
    if mission.def == NO_ORDER || mission.field.camp || mission.field.waiting() {
        return;
    }
    if let Some(skill) = skill_rules.index_of(SKILL_RAID) {
        // Дорогой идут все, а в проходе — смена.
        let room = match mission.field.working() {
            true => room,
            false => cats.len(),
        };
        for cat_e in on_shift(cats, room, mission.field.work) {
            commands.entity(cat_e).insert(Worked(skill));
        }
    }
}

/// Опыт дежурным — **один раз за тик**, за циклом: внутри него он
/// начислялся бы по разу на вылазку. Сидит у рации только тот, чей отряд в
/// поле (`assign_relay`, §12.278), так что пустой эфир работой не считается
/// и здесь (§12.17).
fn train_duty(
    commands: &mut Commands,
    skill_rules: &SkillRules,
    duty: &DutyQuery,
    (map, tiles): (&BaseMap, &TileRules),
) {
    let Some(skill) = skill_rules.index_of(SKILL_RELAY) else {
        return;
    };
    for (cat_e, d, ..) in duty {
        if tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)) {
            commands.entity(cat_e).insert(Worked(skill));
        }
    }
}

/// Исход по составу **сейчас** — тем же выражением, что и прогноз в
/// штабе (инвариант 14). До конца работы это прогноз, по которому
/// копятся раны; на конце работы — сам исход. Опасность — та, какую
/// встретил этот отряд: проводник режет её делением (§12.70), а
/// разведка умножает на число лап (§12.113). Надбавка за очаг там,
/// куда ходили (§12.198): цель заморожена в момент заявки, а ступень
/// берётся **сейчас** — в этом и цена промедления.
fn outcome_now(
    raid_rules: &RaidRules,
    books: &RaidBooks,
    mission: &Mission,
    rule: &MissionRule,
    squad: &[Member],
    hands: &[Entity],
) -> Outcome {
    let working = || squad.iter().filter(|m| hands.contains(&m.cat));
    let guide = working().map(|m| m.guide).max().unwrap_or(0);
    let extra = spot_danger(
        &raid_rules.blights,
        &raid_rules.sites,
        &books.blights,
        mission.spot,
    );
    let force = crew_force(rule, working().map(|m| m.force));
    outcome(crew_danger(rule, extra, guide, squad.len()), force)
}

/// Полевой шаг отряда и то, что он принёс базе по дороге: известность и добыча
/// кусками (§12.547, §12.548), расчёт за брошенную работу (§12.546).
///
/// Отряд снаружи живёт шагами (§12.498, §12.530) — любой: вылазка с базы это
/// тот же отряд с приказом «выполни и вернись».
fn step_outside(
    raid_rules: &RaidRules,
    factions: &FactionRules,
    books: &mut RaidBooks,
    crew: &mut CrewQuery,
    mission: &mut Mission,
    (rule, out): (Option<&MissionRule>, Option<Outcome>),
    (cats, hands): (&[Entity], &[Entity]),
    portion: &[(usize, i32)],
    (boost, open): (i32, bool),
) -> FieldStep {
    let field = std::mem::take(&mut mission.field);
    let def = mission.def;
    let mut quit = None;
    let mut earned = Earned::default();
    let step = field_step(
        FieldCtx {
            rules: &raid_rules.field,
            needs: &raid_rules.needs,
            food: &raid_rules.food,
            hurts: &raid_rules.health,
            stats: &raid_rules.stats,
            items: &raid_rules.items,
            perks: &raid_rules.perks,
            blights: &books.blights,
            places: &books.places,
            portion,
            sites: &raid_rules.sites,
            boost,
            open,
        },
        field,
        mission,
        rule,
        out,
        cats,
        hands,
        crew,
        &mut quit,
        &mut earned,
    );
    books.fame.0 += earned.fame;
    if !earned.loot.is_empty()
        && let Some(rule) = rule
        && let Some(place) = reserve_mut(
            &mut books.reserves,
            &mut books.places,
            def,
            rule,
            mission.spot,
        )
    {
        place.take(&earned.loot);
    }
    if let (Some(quit), Some(rule)) = (quit, rule) {
        quit.settle(rule, &mut books.reserves, &mut books.standing, factions);
    }
    step
}

/// Отряд вошёл в шлюз (§12.244, §12.498): пленные, которых вели, — домой,
/// отряд распущен, заросший вход прорублен (§12.497), добыча — кучей на шлюз.
fn homecoming(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    blights: &mut Blights,
    blight_rules: &BlightRules,
    site_rules: &SiteRules,
    captives: &Query<Entity, With<Captive>>,
    cats: &[Entity],
    gate: (i32, i32),
    loot: &[(usize, i32)],
    rescued: bool,
) {
    // Успешное спасение возвращает **всех**, кого нашли (§12.40).
    if rescued {
        for cat_e in captives {
            commands
                .entity(cat_e)
                .remove::<(Away, Captive)>()
                .insert(Position {
                    x: gate.0,
                    y: gate.1,
                });
        }
    }
    for &cat_e in cats {
        commands.entity(cat_e).remove::<(Away, Squad)>();
    }
    // Вход зарос, пока отряд был в поле (§12.497): домой они прорубаются —
    // вход выжжен, как после «Расчистить вход». Исход вылазки
    // тут ни при чём: не пробиться домой значило бы бросить отряд снаружи.
    blight_rules.strike(blights, site_rules.1, 100);
    // Добыча ложится кучей на шлюз; развозит её обычная уборка (§12.16).
    for &(item, got) in loot {
        if got > 0 {
            spill(commands, stacks, gate, item, got);
        }
    }
}
