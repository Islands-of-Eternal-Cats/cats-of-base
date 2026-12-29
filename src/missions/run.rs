//! Система вылазок: связь, полевой шаг, конец работы и возвращение.

use bevy_ecs::prelude::*;
use bevy_ecs::system::SystemParam;

use crate::components::*;
use crate::hauling::spill;
use crate::map::BaseMap;
use crate::relay::{duty_gain, road_boost};
use crate::sites::spot_danger;
use crate::skills::{SKILL_RAID, SKILL_RELAY, level_of};

use super::field::{FieldCtx, FieldStep, drop_order, field_step};
use super::gathering::muster;
use super::loot::{Claims, Earned, claims, collect, frozen, order_fame};
use super::route::{field_way, hex_len};
use super::verdict::{Outcome, crew_danger, crew_force, guide_of, outcome, sway};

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
    /// Ступени логов (§12.552): по ним заказ берёт сложность и добычу.
    pub(crate) lairs: Res<'w, LairRules>,
    /// Когда ждать следующую жилу (§12.620).
    pub(crate) veins: Res<'w, VeinRules>,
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
}

/// Есть ли на базе силы прийти за пленным — считается **до** того, как его
/// оставят (§12.40).
///
/// Плен обратим по определению: он стоит котовремени, а не кота (§12.37). Но
/// обратимость держится не на обещании, а на этой проверке: если базе некем
/// снарядить самый маленький спасательный отряд, отряд тащит раненого сам, и
/// плена не случается вовсе. Иначе провал на трёх котах запирал бы игру
/// насмерть — та самая необратимость, которой §12.10 избегает.
///
/// Считаются вылазки, доступные **прямо сейчас**: известность только растёт
/// (§12.24), но ждать её, сидя в плену, кот будет столько же, сколько никогда.
///
/// Фракционных ворот здесь нет **намеренно** (§12.43), и это не экономия. Вся
/// обратимость плена держится на том, что известность монотонна: до порога
/// база рано или поздно дорастёт, и проверка честна. Репутация умеет падать —
/// значит база, рассорившаяся со всеми, теряла бы кота навсегда. Это смерть
/// через чёрный ход, которой в игре нет (§12.37), поэтому вылазка за своим не
/// закрыта ни репутацией, ни `needs` у самого правила.
fn rescue_is_possible(rules: &MissionRules, fame: i32, on_base: usize) -> bool {
    rules
        .0
        .iter()
        .any(|r| r.rescue && r.requires <= fame && r.squad <= on_base)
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
    pub(super) lairs: ResMut<'w, Lairs>,
    /// Жилы (§12.620).
    pub(super) veins: ResMut<'w, Veins>,
}

/// Отправляет собравшийся отряд, крутит таймер и возвращает котов с добычей.
///
/// Стоит после `move_units`: кот, шагнувший на шлюз в этом тике, засчитывается
/// сразу, — и до `settle_stacks`, чтобы добыча, вывалившаяся в свежую яму,
/// съехала на пол тем же тиком (§12.15).
///
/// **Провал может оставить кота в плену** (§12.40), а вылазка с `rescue` —
/// привести пленных обратно. И то, и другое — работа с составом отряда, а не с
/// добычей, поэтому живёт здесь же: другого места, где известно, чем кончилась
/// вылазка, нет.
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
    // Весь личный состав — и для счёта котов, и для приписки радиста (§12.278):
    // отряд ждёт своего радиста, если тот приписан и сейчас на базе.
    roster: Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    // Пленные — те, за кем идёт вылазка с `rescue`. Только сущности: позицию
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
        stats: stat_rules,
        items,
        perks: perk_rules,
        health: hurts,
        blights: blight_rules,
        lairs: lair_rules,
        sites: site_rules,
        field: field_rules,
        needs,
        food,
        ..
    } = &raid_rules;
    let raid = skill_rules.index_of(SKILL_RAID);
    let comms = skill_rules.index_of(SKILL_RELAY);
    // Пленные, взятые **в этом же тике**: `Captive` вешает `Commands`, то есть
    // запрос `captives` увидит их только следующим тиком, а вернуться разом
    // может не один отряд (§12.59). Без этого счётчика два провала подряд
    // оставили бы двоих там, где база тянет только одного.
    let mut lost_this_tick = 0usize;
    // **Связь именная** (§12.278, отменяет §12.152 в этой части): дежурный
    // ведёт **свой** отряд — тот, к столу которого приписан (§12.285), — с
    // любой рации, где сидит, поэтому крутой радист и новичок ускоряют свои
    // отряды по-разному. Вклады считаются **один раз за тик**, до цикла по
    // миссиям; ключ — стол отряда, а сила — рация под лапами.
    let duty_at: Vec<((i32, i32), i32)> = duty
        .iter()
        // Стул за столом брифинга (§12.286) — тоже `OnDuty`, но не эфир.
        .filter(|(_, on_duty, ..)| tiles.is_relay_node(map.tile_at(on_duty.spot.0, on_duty.spot.1)))
        .filter_map(|(_, on_duty, skills, post)| {
            let gain = duty_gain(&tiles, &map, skill_rules, skills, on_duty.spot);
            post.map(|p| (p.spot, gain))
        })
        .collect();
    // Сколько раций с толком от дежурства есть на базе (§12.285): радист ждёт
    // свободную, а если сесть ему некуда вовсе — отряд его не ждёт, иначе
    // снесённая рация заперла бы вылазку навсегда.
    let radios = crate::relay::relay_cells(&map, &tiles)
        .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
        .count();
    // Есть ли кому платить опытом: домен «Связь» растёт от дежурства, но только
    // пока в поле кто-то есть — пустой эфир это не работа (§12.17, §12.60).
    let mut anyone_away = false;
    // Кому сколько обещано там, где место разбирают вместе (§12.564): до цикла,
    // чтобы порядок обхода вылазок ничего не решал (§11).
    let shared: Vec<(usize, Claims)> = {
        let mut defs: Vec<usize> = missions
            .iter()
            .filter(|(_, m)| !m.done() && rules.0.get(m.def).is_some_and(|r| r.reserve > 0))
            .map(|(_, m)| m.def)
            .collect();
        defs.sort_unstable();
        defs.dedup();
        defs.into_iter()
            .map(|def| {
                let all = missions.iter().map(|(_, m)| m);
                let pace = field_rules.step();
                let turn = books.tally.of(def);
                (
                    def,
                    claims(
                        def,
                        &rules.0[def],
                        turn,
                        &books.reserves,
                        items,
                        pace,
                        site_rules,
                        all,
                    ),
                )
            })
            .collect()
    };
    for (mission_e, mut mission) in &mut missions {
        // Логово растёт, пока отряд идёт (§12.552): заказ берём по ступени.
        mission.rank = crate::lairs::mission_rank(
            &mission,
            rules.0.get(mission.def),
            &books.lairs,
            &books.veins,
        );
        // У полевого отряда заказа может не быть вовсе (§12.498): он стоит,
        // идёт к гексу или домой. Обычной вылазке без заказа делать нечего.
        let ranked = rules
            .0
            .get(mission.def)
            .map(|r| crate::lairs::ranked(r, lair_rules, Some(mission.rank)));
        let rule_of = ranked.as_deref();
        if rule_of.is_none() && mission.def != NO_ORDER {
            continue;
        }
        // Дверь, через которую ушли и куда вернутся (§12.279). Пока отряд
        // рассаживается, её нет, и уходить ему некуда.
        let gate = mission.exit.unwrap_or(mission.node);

        let squad: Vec<(Entity, (i32, i32), bool, bool, i32, i32)> = crew
            .iter()
            .filter(|(_, s, ..)| s.0 == mission_e)
            .map(|(e, _, _, p, path, away, skills, _, gear, _, stats, ..)| {
                let walking = path.is_some_and(|p| !p.steps.is_empty());
                // Вклад кота в силу отряда: сам он стоит единицу, навык —
                // сверху, надетое — ещё сверху. Нулевой навык поэтому не значит
                // «бесполезен», а снаряжение — второе слагаемое, которое растёт
                // не от навыка и не упирается в его потолок (§12.29).
                let force = 1
                    + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                    + items.force_of_gear(gear);
                (
                    e,
                    (p.x, p.y),
                    walking,
                    away.is_some(),
                    force,
                    guide_of(stat_rules, stats),
                )
            })
            .collect();

        // Кто из отряда работает на заказе (§12.522): по ним исход, плата,
        // раны, износ и опыт. Прочие идут вместе и ждут рядом.
        let hands: Vec<Entity> = crew
            .iter()
            .filter(|(_, s, id, ..)| s.0 == mission_e && mission.works(&id.0))
            .map(|(e, ..)| e)
            .collect();

        // Отряд в поле. База о нём ничего не знает: ни обычной усталости, ни
        // маршрутов — вылазка считается, а не симулируется (§12.22). Исход
        // встаёт на конце работы (§12.244), плата заказа копится до него по
        // тикам (§12.369); домой отряд несёт только долю добычи.
        if squad.iter().any(|&(.., away, _, _)| away) {
            // Опыт капает за тик в поле, как и на любой другой работе (§12.17):
            // начисляет его `train_skills` в конце цепочки, здесь только маркер.
            // Растит её заказ — с выхода до конца, вместе с дорогой (§12.530);
            // стоять снаружи без заказа — не работа, иначе стояние у порога
            // стало бы партой без потолка (§12.498).
            let toiling = mission.def != NO_ORDER && !mission.field.camp;
            if let Some(skill) = raid
                && toiling
            {
                for &cat_e in &hands {
                    commands.entity(cat_e).insert(Worked(skill));
                }
            }
            // Связь копится **за каждый тик**, пока где-то на базе сидит
            // дежурный (§12.60, §12.152). Одним замером её мерить нельзя: на
            // уходе хватило бы посадить кота на тик, а на возвращении бонус
            // повис бы на том, кто случайно оказался у рации в последний тик, —
            // это уже не решение игрока, а расписание.
            // Отряд, который уже отработал, только идёт домой (§12.244): эфир
            // ему больше ничего не даёт, и связь за эти тики не копится —
            // иначе дежурство после дела поднимало бы уже посчитанный исход.
            anyone_away = true;

            // Исход по составу **сейчас** — тем же выражением, что и прогноз в
            // штабе (инвариант 14). До конца работы это прогноз, по которому
            // копятся раны; на конце работы — сам исход. Опасность — та, какую
            // встретил этот отряд: проводник режет её делением (§12.70), а
            // разведка умножает на число лап (§12.113). Надбавка за очаг там,
            // куда ходили (§12.198): цель заморожена в момент заявки, а ступень
            // берётся **сейчас** — в этом и цена промедления.
            let working = || squad.iter().filter(|(e, ..)| hands.contains(e));
            let guide = working().map(|&(.., g)| g).max().unwrap_or(0);
            let extra = spot_danger(blight_rules, site_rules, &books.blights, mission.spot);
            let out = rule_of.map(|rule| {
                let force: i32 = crew_force(rule, working().map(|&(.., f, _)| f));
                outcome(crew_danger(rule, extra, guide, squad.len()), force)
            });

            // Отряд снаружи живёт шагами (§12.498, §12.530) — любой: вылазка с
            // базы это тот же отряд с приказом «выполни и вернись».
            let field = std::mem::take(&mut mission.field);
            let cats: Vec<Entity> = squad.iter().map(|&(e, ..)| e).collect();
            let node = mission.key();
            let boost = road_boost(
                duty_at
                    .iter()
                    .filter(|(spot, _)| *spot == node)
                    .map(|(_, g)| g)
                    .sum(),
            );
            let portion = rule_of.map_or_else(Vec::new, |rule| {
                let mine = shared.iter().find(|s| s.0 == mission.def);
                match mine.and_then(|s| s.1.of(mission.key())) {
                    Some(portion) => portion.clone(),
                    None => books.reserves.portion(
                        mission.def,
                        rule,
                        books.tally.of(mission.def),
                        &mission.got,
                    ),
                }
            });
            let mut quit = None;
            let mut earned = Earned::default();
            let def = mission.def;
            let step = field_step(
                FieldCtx {
                    rules: field_rules,
                    needs,
                    food,
                    hurts,
                    stats: stat_rules,
                    items,
                    perks: perk_rules,
                    blights: &books.blights,
                    lairs: &books.lairs,
                    veins: &books.veins,
                    portion: &portion,
                    sites: site_rules,
                    boost,
                },
                field,
                &mut mission,
                rule_of,
                out,
                &cats,
                &hands,
                &mut crew,
                &mut quit,
                &mut earned,
            );
            books.fame.0 += earned.fame;
            if !earned.loot.is_empty() {
                books.reserves.take(def, &earned.loot);
            }
            if let (Some(quit), Some(rule)) = (quit, rule_of) {
                quit.settle(rule, &mut books.reserves, &mut books.standing, &factions);
            }
            match step {
                FieldStep::Go(field) => {
                    mission.field = field;
                    continue;
                }
                FieldStep::Settle(field) => mission.field = field,
                FieldStep::Home(field) => {
                    homecoming(
                        &mut commands,
                        &mut stacks,
                        &mut books.blights,
                        blight_rules,
                        site_rules,
                        &captives,
                        &cats,
                        gate,
                        &field.carried,
                        field.rescued,
                    );
                    commands.entity(mission_e).despawn();
                    continue;
                }
            }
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
                &roster,
                &captives,
                &mut lost_this_tick,
                (mission_e, &mut mission),
                (rule, out),
                &hands,
                squad.len(),
                &portion,
            );
            continue;
        }

        muster(
            &mut commands,
            &raid_rules,
            &books,
            (&map, &tiles),
            &crew,
            &roster,
            (&duty, &duty_at, radios),
            (mission_e, &mut mission),
            rule_of,
            &squad,
            &hands,
        );
    }

    // Опыт дежурным — **один раз за тик**, за циклом: внутри него он
    // начислялся бы по разу на вылазку. Сидит у рации только тот, чей отряд в
    // поле (`assign_relay`, §12.278), так что пустой эфир работой не считается
    // и здесь (§12.17).
    if anyone_away && let Some(skill) = comms {
        for (cat_e, d, ..) in &duty {
            if !tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)) {
                continue;
            }
            commands.entity(cat_e).insert(Worked(skill));
        }
    }
}

/// Отряд закончил дело: исход, плата за него и приказ дальше (§12.244).
///
/// Зовёт `run_missions` в тот тик, когда полевой шаг дал `FieldStep::Settle`.
/// `out` — исход этого же тика, `hands` — работавшие, `party` — весь отряд.
/// `lost_this_tick` общий на тик: пленных, взятых в нём, запрос ещё не видит.
fn settle_work(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    factions: &FactionRules,
    books: &mut RaidBooks,
    crew: &mut CrewQuery,
    worn_things: &mut Query<(&Thing, &Place, &mut Wear)>,
    roster: &Query<(Option<&Posted>, Has<Away>), With<UnitId>>,
    captives: &Query<Entity, With<Captive>>,
    lost_this_tick: &mut usize,
    (mission_e, mission): (Entity, &mut Mission),
    (rule, out): (&MissionRule, Outcome),
    hands: &[Entity],
    party: usize,
    portion: &[(usize, i32)],
) {
    let RaidRules {
        missions: rules,
        items,
        health: hurts,
        blights: blight_rules,
        lairs: lair_rules,
        veins: vein_rules,
        sites: site_rules,
        field: field_rules,
        ..
    } = raid_rules;
    let RaidBooks {
        fame,
        standing,
        raids,
        tally,
        reserves,
        blights,
        lairs,
        veins,
    } = books;
    // Конец работы (§12.244): исход считается **здесь**, а не на
    // возвращении. Очаг гаснет, известность и репутация двигаются, раны
    // и плен случаются в тот тик, когда отряд закончил дело, — иначе
    // зачищенный участок горел бы на карте всю дорогу домой.
    //
    // Сила берётся по составу **сейчас**: за дорогу и работу навык
    // вырос, и отнимать этот рост у самой вылазки было бы странно.
    // Исход — тот самый `out`, посчитанный выше этим же тиком: по нему
    // же докопилась и плата (§12.369), так что раны и бодрость к этому
    // месту уже сведены к итогу, кроме провала.

    // Кто из отряда остался там (§12.40). Выбор — **первый по `id`**, и
    // это намеренно ничего не значит: причины плена игра не называет.
    // Ни здоровье, ни навык сюда не входят — «оставили того, кому
    // досталось больше» рассказывало бы, что своих раненых бросают, а
    // это не про боевых котов. Что известно игроку — то и решает:
    // провал вылазки, дальше подробности за кадром. `id` здесь ровно
    // за детерминизмом (§11): порядок сущностей в ECS зависит от
    // истории вставок, а «кого оставили» игрок увидит и запомнит.
    //
    // Своя же вылазка за пленным пленных не оставляет никогда, иначе
    // неудачное спасение плодит второго пленника и база уходит в
    // спираль. И некому идти — тоже не оставляет: см. `rescue_is_possible`.
    //
    // **Зачистка очага — второе такое исключение** (§12.198): очаг это
    // биологическая угроза от природы, у неё нет ни воли, ни лагеря, и
    // брать в плен там некому. Провал зачистки стоит добычи и здоровья,
    // но кот возвращается всегда. Отдельного поля у правила нет и не
    // нужно: `cleanses` уже говорит, с чем отряд имел дело. Третье —
    // «Пошарить рядом» (§12.349): у порога брать в плен некому.
    //
    // Считается это **личным составом за вычетом пленных и минус один
    // за нового** (§12.59), а не «кто сейчас дома»: иначе число зависело
    // бы от того, сколько отрядов случайно в поле, и второй отряд
    // страховал бы первый от потери.
    let on_base = roster
        .iter()
        .count()
        .saturating_sub(captives.iter().count() + *lost_this_tick + 1);
    let captive = if out.failed
        && !rule.rescue
        && rule.cleanses.is_none()
        && !rule.nearby
        && rescue_is_possible(rules, fame.0, on_base)
    {
        crew.iter()
            .filter(|(e, ..)| hands.contains(e))
            .map(|(e, _, id, ..)| (id.0.as_str(), e))
            .min()
            .map(|(_, e)| e)
    } else {
        None
    };
    if captive.is_some() {
        *lost_this_tick += 1;
    }

    for &cat_e in hands {
        let taken_captive = Some(cat_e) == captive;
        // Пленный остаётся в поле: `Away` при нём, из отряда он выбыл
        // здесь же — домой идут без него, и на возвращении его уже нет
        // в составе.
        if taken_captive {
            commands
                .entity(cat_e)
                .remove::<Squad>()
                .insert(Captive { site: mission.site });
        }
        // Плата за вылазку — котовремя: та же валюта, в которой
        // измеряется и сама отправка отряда. Копилась она по тикам
        // (§12.369) и к этому тику уже взята целиком; провал забирает
        // сверх неё всё, что осталось, и коты валятся у шлюза —
        // `collapse_exhausted` подберёт их.
        //
        // Раны — той же долей, что и добыча (§12.37), и тоже уже взяты
        // копилкой: она дошла до конца работы по этому же `out`.
        if let Ok((.., energy, _, health, _, record, _)) = crew.get_mut(cat_e) {
            if out.failed
                && let Some(mut energy) = energy
            {
                energy.0 = 0;
            }
            // Личное дело помнит не урон, а **выход из строя**: сколько
            // раз вылазка довела кота до порога ранения. Царапина, после
            // которой он продолжил работать, — не то, о чём игрок
            // рассказывает про своего кота. Здоровье до вылазки — то,
            // что есть, плюс снятое ею (`harmed`).
            let crossed =
                health.is_some_and(|h| h.0 <= hurts.hurt && h.0 + mission.harmed > hurts.hurt);
            // Три поля дела из пяти — здесь, соседними строками с самими
            // событиями, как и журнал `Raids` ниже. Вылазка засчитывается
            // и провальная: «сходил» — это про кота, а не про добычу.
            if let Some(mut record) = record {
                record.note_raid(mission.def);
                if crossed {
                    record.wounds += 1;
                }
                if taken_captive {
                    record.captures += 1;
                }
            }
        }
        // Провал ломает снаряжение: до него он стоил только бодрости, а
        // она восстанавливается бесплатно — то есть заведомо провальная
        // вылазка была способом качать «Вылазку» за одно лишь время
        // (§12.29). С §12.268 успех тоже изнашивает — но по выходу, а не
        // целиком: `wear` у предмета говорит, сколько выходов вещь
        // выдержит, и та же доля `share`, что у добычи и ран, решает,
        // сколько снимет эта вылазка (`gear::wear_toll`). Потерянное
        // кот доберёт сам — по приписке (`Outfit`).
        // Личная вещь не ломается и не изнашивается (§12.256):
        // анализатор Антенны другого пути в мир не имеет, и его потеря
        // заперла бы образцы навсегда.
        if let Ok((.., Some(gear), _, _, _, _)) = crew.get(cat_e) {
            let kept: Vec<usize> = match out.failed {
                true => gear.items().filter(|&i| items.personal(i)).collect(),
                false => crate::gear::worn_after(items, gear, cat_e, worn_things, out.share),
            };
            match kept.is_empty() {
                true => commands.entity(cat_e).remove::<Gear>(),
                false => commands.entity(cat_e).insert(Gear(kept)),
            };
        }
    }
    // Известность идёт той же долей, что и добыча: слухи расходятся по
    // сделанному, а не по задуманному. Провал не приносит ничего — но и
    // не отнимает: ворота, которые закрываются, читаются как поломка
    // (§12.24).
    // Заказ по кускам почти всё уже выплатил по ходу работы (§12.547).
    let whole = order_fame(items, frozen(mission), rule, portion) * out.share / 100;
    fame.0 += (whole - mission.fame).max(0);
    mission.fame = mission.fame.max(whole);
    // Журнал совершённого (§12.58). Пишется **здесь и только здесь**:
    // это единственный момент, когда вылазка засчитана, — как деньги за
    // продажу считает только `work_hauls`. Провал в журнал не идёт:
    // «сходил и вернулся ни с чем» — не поступок, за который дают цель.
    if !out.failed && !raids.0.contains(&mission.def) {
        raids.0.push(mission.def);
    }
    // Номер выполнения (§12.349) — тем же условием, рядом с журналом.
    if !out.failed {
        tally.bump(mission.def);
    }
    // Зачистка снимает очаг **целиком на полном успехе, а на неполном
    // сбивает ступень** (§12.206). Провал не двигает ничего.
    //
    // Новой арифметики здесь нет: читается та же `out.share`, которой
    // меряются добыча, известность, раны и репутация (инвариант 14), —
    // просто у очага она читается ступенью, а не долей. Гриндом это не
    // становится ровно потому, что очаг растёт, пока раненый отлёживается:
    // отряд, сбивающий ступень медленнее, чем она возвращается, не
    // выигрывает никогда — это гонка, а не терпение. Отсюда и то, что
    // ступень сбивает **любой** неполный успех: доля уже назвала, чего
    // отряд стоит, и второй порог поверх неё был бы четвёртым числом там,
    // где хватает трёх.
    //
    // Породу сверяем **на месте**: пока отряд шёл, очаг могли зачистить
    // с соседнего гаража, а на освободившийся участок могло сесть
    // что-то другое. Снять чужой очаг «за компанию» значило бы отдать
    // игроку работу, которой он не делал.
    if let (Some(kind), Some(spot)) = (rule.cleanses, mission.spot)
        && !out.failed
        && blights.at(spot).is_some_and(|b| b.def == kind)
    {
        if out.share >= 100 {
            // Земля выжжена на круг роста этой породы (§12.323); корень
            // уносит весь очаг, край — только свой гекс (§12.495).
            let ward = blight_rules.0.get(kind).map_or(0, |b| b.grows);
            blights.scorch(spot, ward);
        } else {
            blights.knock(spot);
        }
    }
    // Логово (§12.552) — тем же чтением доли, что и очаг.
    if let Some(spot) = mission.spot
        && rule.hunts
        && !out.failed
    {
        crate::lairs::strike(lair_rules, lairs, spot, out.share);
    }
    // Жила (§12.620) вырабатывается за один раз: чего отряд не вынес, осыпалось.
    if let Some(spot) = mission.spot
        && rule.digs()
        && !out.failed
    {
        crate::veins::dig_out(vein_rules, veins, spot);
    }
    // Репутация расходится **по сделанному** — тем же выражением, что и
    // добыча с известностью (§12.43). Отсюда её главное свойство: у
    // провала доля нулевая, значит провал не двигает репутацию вовсе.
    // Сорванный налёт на Синдикат Синдикат не разозлил — базе просто
    // нечего ему предъявить, и наказания поверх наказания не выходит
    // (§12.23 уже забрал добычу, силы, снаряжение и кота).
    //
    // Заказчику вверх, пострадавшему вниз, и **ровно настолько же**:
    // это и делает нейтралитет нулевым, а не бесплатным. Две зеркальные
    // вылазки, взятые по очереди, оставляют базу там же, где нашли.
    sway(standing, factions, rule, out.share);
    // В плену остался единственный кот отряда: домой идти некому, и
    // вылазка кончилась здесь. Иначе она без состава не завершилась бы
    // никогда — держала бы стол и своего радиста (§12.515).
    if captive.is_some() && party == 1 {
        commands.entity(mission_e).despawn();
        return;
    }
    // Добычу отряд несёт с собой (§12.498). Дальше — по приказу
    // (§12.530): «выполни и вернись» ведёт домой, и заказ остаётся за
    // отрядом до возвращения (§12.59); приказ снаружи отпускает заказ,
    // и отряд ждёт следующего на месте.
    // Порция посчитана до того, как счёт выполнений вырос (§12.349), и
    // унесённое списывается с запаса места (§12.546).
    let mut field = std::mem::take(&mut mission.field);
    // Заказ по кускам всё уже собрал по ходу работы (§12.548).
    let got = collect(items, mission, portion, out.share, (1, 1));
    if rule.reserve > 0 {
        reserves.take(mission.def, &got);
    }
    for (item, n) in got {
        field.carry(item, n);
    }
    field.rescued |= rule.rescue && !out.failed;
    if field.back {
        let len = hex_len(field_rules.step(), mission.cut);
        field = field_way(&site_rules.2, len, &field, site_rules.1, 0).0;
        field.goal = Goal::Home;
        field.work = 0;
        mission.verdict = Some(Verdict {
            share: out.share,
            failed: out.failed,
        });
    } else {
        field.goal = Goal::Stand;
        drop_order(&mut field, mission);
    }
    mission.field = field;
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
    // вход выжжен на круг роста, как после «Расчистить вход». Исход вылазки
    // тут ни при чём: не пробиться домой значило бы бросить отряд снаружи.
    if let Some(b) = blights.at(site_rules.1) {
        let ward = blight_rules.0.get(b.def).map_or(0, |r| r.grows);
        blights.scorch(site_rules.1, ward);
    }
    // Добыча ложится кучей на шлюз; развозит её обычная уборка (§12.16).
    for &(item, got) in loot {
        if got > 0 {
            spill(commands, stacks, gate, item, got);
        }
    }
}
