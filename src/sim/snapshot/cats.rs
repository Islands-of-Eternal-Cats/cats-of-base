//! Коты в снимке: `EntitySnap` и всё, из чего он собирается.

use super::{bits, work_cell};
use crate::components::*;
use crate::gear::OutfitPlan;
use crate::map::BaseMap;
use crate::missions::{guide_cut, guide_of};
use crate::movement::{Busy, is_stuck};
use crate::path::Reach;
use crate::sim::Sim;
use crate::skills::{SKILL_RAID, level_cap_of, level_of};
use crate::slots::Owners;
use crate::snapshot::{EntitySnap, SkillSnap, TallySnap};
use crate::study::{Tutor, desk_cap, desk_gate, lectern_of, tutor_cap};
use bevy_ecs::prelude::*;
use std::collections::HashMap;

/// Чего о коте не сказать по нему самому: считается по всей базе разом и до
/// обхода — нужны свой запрос или метод фасада, а в обходе живут заёмы ресурсов.
struct CatFacts {
    /// Площадки: `Busy` знает, что кот занят чертежом, но не тем, во что тот
    /// обернётся, — а «строит» и «разбирает» игрок читает по-разному (§12.41).
    /// Там же клетка: кот работает с соседней (инвариант 4), и вид без неё не
    /// знает, куда кивает строитель и где сыпать искры.
    sites: HashMap<Entity, (i32, i32, bool)>,
    /// Кому что достанется из приписанного (§12.293): «нет на базе» и «станет»
    /// считаются по раздаче запаса, а не по «есть ли хоть одна куча» — иначе две
    /// штуки обещались бы четверым.
    plan: OutfitPlan,
    /// Рюкзаки (§12.499): чей, приписка, содержимое и что не добрать.
    kits: Vec<(
        String,
        Vec<(i32, i32)>,
        Vec<(usize, i32)>,
        Vec<(usize, i32)>,
    )>,
    /// Занятые парты: `Study::spot` держит и ту клетку, к которой ученик ещё
    /// только идёт (§12.20).
    desks_taken: Vec<(i32, i32)>,
    lessons: Vec<((i32, i32), usize)>,
    /// Разметка по объектам: ею же ворота обучения отсекают недостроенные парты
    /// (§12.282).
    owners: Owners,
    tutor_waits: HashMap<Entity, Tutor>,
    /// Кто сидит за партой без учителя и у доски без ученика.
    waiting: Vec<Entity>,
    lonely: Vec<Entity>,
    worn_left: Vec<(Entity, usize, i32)>,
}

/// Правила и мир, по которым считаются числа кота, — одним заёмом.
struct CatRules<'w> {
    map: &'w BaseMap,
    tiles: &'w TileRules,
    skills: &'w SkillRules,
    stats: &'w StatRules,
    items: &'w ItemRules,
    techs: &'w Techs,
    seen: &'w Seen,
}

impl<'w> CatRules<'w> {
    fn of(world: &'w World) -> Self {
        CatRules {
            map: world.resource(),
            tiles: world.resource(),
            skills: world.resource(),
            stats: world.resource(),
            items: world.resource(),
            techs: world.resource(),
            seen: world.resource(),
        }
    }
}

impl Sim {
    /// Все коты: где, чем заняты, каковы и что им можно.
    pub(super) fn cat_snaps(&mut self, tick: u64) -> Vec<EntitySnap> {
        // Всё, кроме занятости, берётся с самого кота: порознь в кортеж столько
        // полей не влезает — у `QueryData` предел арности.
        let mut q = self
            .world
            .query::<(EntityRef, &UnitId, &Renderable, &Position, Doing)>();
        let facts = self.cat_facts();
        // Палитра параметров живёт рядом с палитрой тайлов, а не в мире: у кота
        // лежат только значения, и длину списка задаёт рулсет (§12.42).
        let stat_count = self.stats.len();
        let offered = self.offered_roles();
        let ctx = CatRules::of(&self.world);
        let CatRules {
            map, tiles, items, ..
        } = ctx;
        let needs = self.world.resource::<NeedRules>();
        let food = self.world.resource::<FoodRules>();
        let hurts = self.world.resource::<HealthRules>();
        let pack_slots = self.world.resource::<FieldRules>().pack;
        // Каков этот кот **в поле** (§12.71). Раньше это знал только узел, и
        // только про уже зачисленных, — про кота,
        // которого игрок ещё не взял, окно не знало ничего, и состав
        // подбирался перебором. Считается здесь, потому что это свойство
        // кота, а не узла: то же число объясняет карточку кота на карте.
        let raid = ctx.skills.index_of(SKILL_RAID);
        // Рации базы — на вклад кандидата в радисты (§12.357): по лучшей,
        // как `operator_boost_at` у ещё не севшего.
        let radios: Vec<(i32, i32)> = crate::relay::relay_cells(map, tiles).collect();
        let mut entities = Vec::new();
        for (cat, id, r, p, tasks) in q.iter(&self.world) {
            let cat_e = cat.id();
            let load = cat.get::<Carrying>();
            let skills = cat.get::<Skills>();
            let stats = cat.get::<Stats>();
            let gear = cat.get::<Gear>();
            let captive = cat.get::<Captive>();
            let post = cat.get::<Posted>();
            let crew = cat.get::<Enlisted>();
            let record = cat.get::<Record>();
            // Шаг, который кот делает прямо сейчас (§12.140).
            let stride = cat.get::<Stride>();
            // След последнего начисления опыта (§12.17).
            let trained = cat.get::<Trained>();
            let kit = facts.kits.iter().find(|k| k.0 == id.0);
            let tutor = facts.tutor_waits.get(&cat_e);
            // Приписка снаряжения (§12.268).
            let outfit = cat.get::<Outfit>().map_or(&[][..], |o| &o.0);
            // Место для сна под лапами — то, из чего `Busy::of` соберёт
            // «дремлет», если задач у кота не нашлось (§12.52). Считается
            // здесь, потому что карта и правила тайлов в `Busy` не ходят.
            //
            // Полную бодрость сюда **не подмешиваем**, хотя `doze` на ней и
            // останавливается: кот на потолке теряет очко в `tire` и
            // добирает его обратно следующим тиком, так что подпись мигала
            // бы «дремлет / без дела» каждый кадр.
            let bed = tiles.rest_of(map.tile_at(p.x, p.y)) > 0;
            // Слагаемые силы в поле (§12.71): считаются здесь, чтобы сама
            // сила ниже сложилась **из них**, а не рядом с ними.
            let raid_skill = raid.map_or(0, |s| level_of(ctx.skills, skills, s));
            let gear_force = items.force_of_gear(gear);
            let busy = Busy::of(&tasks, bed);
            let DoingItem {
                order,
                assignment,
                study,
                duty,
                away,
                ..
            } = tasks;
            let work = work_cell(assignment, &facts.sites, busy.moving);
            let guide_step = guide_of(ctx.stats, stats);
            entities.push(EntitySnap {
                id: id.0.clone(),
                sprite: r.sprite.clone(),
                x: p.x,
                y: p.y,
                stuck: is_stuck(map, tiles, p, busy),
                away: away.is_some(),
                // Пленный тоже `away` — на карте его нет. Но пропавший кот
                // обязан быть объясним: «ушёл на вылазку» видно в панели
                // миссии, а «остался там» — только здесь (§12.40).
                captive: captive.is_some(),
                held_at: captive.and_then(|c| c.site).map_or(-1, |s| s as i32),
                // Куда уже послан (§12.86): панель клетки этим отличает
                // «пойдут» от «уже идёт».
                order_x: order.map_or(-1, |o| o.x),
                order_y: order.map_or(-1, |o| o.y),
                post_x: post.filter(|p| !p.picked).map_or(-1, |p| p.spot.0),
                post_y: post.filter(|p| !p.picked).map_or(-1, |p| p.spot.1),
                post_lent: post.is_some_and(|p| p.lent && !p.picked),
                pick_x: post.filter(|p| p.picked).map_or(-1, |p| p.spot.0),
                pick_y: post.filter(|p| p.picked).map_or(-1, |p| p.spot.1),
                // Дежурный связист (§12.468) — тем же выражением, что и зов.
                on_call: self.on_call(cat_e),
                // Специализация (§12.475) и её ворота — теми же `role_of` и
                // `role_gate`, что у команды; ворота по порядку `meta.roles`.
                role: self.role_of(cat_e).key(),
                role_lock: self.role_gate(cat_e, Spec::Free),
                role_gates: offered.iter().map(|&r| self.role_gate(cat_e, r)).collect(),
                // В каком отряде числится (§12.61). Отдельно от дежурства:
                // это разные решения игрока об одном и том же узле — «идёт
                // отсюда» и «сидит здесь».
                crew_x: crew.map_or(-1, |c| c.spot.0),
                crew_y: crew.map_or(-1, |c| c.spot.1),
                energy: cat.get::<Energy>().map_or(0, |e| e.0),
                energy_max: needs.max,
                energy_tired: needs.tired,
                energy_critical: needs.critical,
                fed: cat.get::<Fed>().map_or(0, |f| f.0),
                fed_max: food.max,
                // Порог голода уходит наружу вместе со шкалой: без него
                // панель не отличит «наелся минуту назад» от «уже идёт
                // есть», а второй экземпляр числа в JS однажды разойдётся
                // с рулсетом (§12.26 — считает ядро, а не интерфейс).
                fed_hungry: food.hungry,
                health: cat.get::<Health>().map_or(0, |h| h.0),
                health_max: hurts.max,
                health_hurt: hurts.hurt,
                meters: cat.get::<Meters>().map(|m| m.0.clone()).unwrap_or_default(),
                refill: cat.get::<Refilling>().map(|r| r.meter),
                job: job_of(cat_e, busy, assignment, duty, &facts, &ctx),
                // Клетка, над которой кот работает прямо сейчас: только
                // дошедший, идущий ещё не стучит.
                work_x: work.0,
                work_y: work.1,
                moving: busy.moving,
                // Стоящий кот «идёт» в свою же клетку: нулевой `step_span`
                // и есть признак, что рисовать нечего.
                to_x: stride.map_or(p.x, |s| s.to.0),
                to_y: stride.map_or(p.y, |s| s.to.1),
                step_left: stride.map_or(0, |s| s.left),
                step_span: stride.map_or(0, |s| s.span),
                step_drag: stride.map_or(0, |s| crate::movement::step_drag(s.span)),
                carrying: load.map_or(0, |c| c.count),
                carrying_item: load.map_or(-1, |c| c.item as i32),
                carry_max: cat.get::<Carry>().map_or(0, |c| c.0),
                skills: skill_snaps(cat, p, study, away.is_some(), &facts, &ctx),
                perks: cat.get::<Perks>().map(|p| p.0.clone()).unwrap_or_default(),
                // Врождённое: полоска опыта, упёршаяся в предел, объясняется
                // только здесь — без этой строки игрок читает застрявший
                // навык как поломку, а не как свойство кота (§12.42).
                stats: (0..stat_count)
                    .map(|i| stats.map_or(0, |s| s.value_of(i)))
                    .collect(),
                // Надетое видно в панели кота: снаряжение молча прибавляет
                // отряду силы, и без этого игрок не свяжет пропавший со
                // склада комбинезон с выросшим прогнозом вылазки (§12.29).
                gear: gear.map(|g| g.items().collect()).unwrap_or_default(),
                gear_left: gear.map_or_else(Vec::new, |g| gear_left(cat_e, g, &facts)),
                // Приписка и ворота на каждую вещь палитры (§12.268): тег
                // считает `gear::outfit_gate`, то же выражение, что у фасада.
                outfit: outfit.to_vec(),
                outfit_gates: (0..items.0.len())
                    .map(|i| {
                        let on = !outfit.contains(&i);
                        crate::gear::outfit_gate(
                            items,
                            ctx.techs,
                            ctx.seen,
                            ctx.skills,
                            i,
                            on,
                            away.is_some(),
                            gear,
                            skills,
                        )
                        .to_string()
                    })
                    .collect(),
                outfit_short: facts.plan.short_of(&id.0).to_vec(),
                kit: kit.map_or_else(|| vec![(-1, 0); pack_slots], |k| k.1.clone()),
                pack: kit.map(|k| k.2.clone()).unwrap_or_default(),
                kit_short: kit.map(|k| k.3.clone()).unwrap_or_default(),
                kit_gates: (0..items.0.len())
                    .map(|i| {
                        crate::gear::kit_gate(items, ctx.techs, ctx.seen, i, true, away.is_some())
                            .to_string()
                    })
                    .collect(),
                // Приписка, а не задача: `study` в `job` уже есть, но он
                // молчит про кота, которого увёл сон (§12.84).
                study: cat.get::<Enrolled>().map_or(-1, |e| e.skill as i32),
                lesson: study.map_or(-1, |s| s.skill as i32),
                tutor_wait: match tutor {
                    Some(Tutor::Nobody) => "none",
                    Some(Tutor::Gone(_, gone)) => gone.tag(),
                    _ => "",
                },
                tutor_name: match tutor {
                    Some(Tutor::Gone(name, _)) => name.clone(),
                    _ => String::new(),
                },
                // Какой домен растёт и растёт ли сейчас (§12.17): панель
                // кота показывает один навык, и выбирает его ядро.
                training: trained.map_or(-1, |t| t.skill as i32),
                training_now: trained.is_some_and(|t| t.at == tick),
                // Личное дело (§12.N). Дела может не быть вовсе — так живут
                // коты из ASCII-схем, собранные мимо `spawn_cat`.
                joined: record.map_or(0, |r| r.joined),
                raids_done: record
                    .map(|r| {
                        r.raids
                            .iter()
                            .map(|&(def, count)| TallySnap { def, count })
                            .collect()
                    })
                    .unwrap_or_default(),
                wounds: record.map_or(0, |r| r.wounds),
                captures: record.map_or(0, |r| r.captures),
                schooled: record.map(|r| r.schooled.clone()).unwrap_or_default(),
                // Тем же выражением, каким сила отряда сложится на уходе
                // (§12.23, инвариант 14): сам кот стоит единицу, уровень
                // «Вылазки» — сверху, надетое — ещё сверху. Складывать их
                // в JS значило бы завести второй экземпляр правила силы,
                // поэтому наружу едет **и** сумма, и слагаемые, а сумма
                // считается из них же: «+4 силы» само по себе не говорит,
                // опытный это боец или одетый новичок, а разойтись с
                // подписью она теперь не может.
                raid_force: raid_skill + gear_force + 1,
                raid_force_next: raid_skill
                    + crate::gear::planned_force(items, gear, facts.plan.coming_of(&id.0))
                    + 1,
                raid_skill,
                gear_force,
                abilities: bits(items.grants_of_gear(gear)),
                // Проводник: ступень — чтобы сравнить кандидата с нынешним
                // ведущим (считается по лучшему, а не по сумме), процент —
                // чтобы панель называла следствие реакции, а не её шкалу
                // (§12.71). Какая из ступеней делает проводника, знает ядро:
                // искать `reflex` по имени в JS — второй экземпляр правила.
                guide_step,
                guide_cut: guide_cut(guide_step),
                may_relay: crate::relay::may_operate(ctx.skills, skills),
                relay_boost: crate::relay::road_boost(
                    radios
                        .iter()
                        .map(|&r| crate::relay::duty_gain(tiles, map, ctx.skills, skills, r))
                        .max()
                        .unwrap_or(0),
                ),
            });
        }
        entities
    }

    /// Собрать `CatFacts` — до основного обхода.
    fn cat_facts(&mut self) -> CatFacts {
        let sites = {
            let mut q = self.world.query::<(Entity, &Blueprint)>();
            q.iter(&self.world)
                .map(|(e, bp)| (e, (bp.x, bp.y, bp.tile < 0)))
                .collect()
        };
        let desks_taken = {
            let mut q = self.world.query::<&Study>();
            q.iter(&self.world)
                .filter(|s| !s.teacher)
                .map(|s| s.spot)
                .collect()
        };
        let owners = self.owners();
        let (waiting, lonely) = self.class_waits(&owners);
        CatFacts {
            sites,
            plan: self.outfit_plan(),
            kits: self.kit_plan(),
            desks_taken,
            lessons: self.lessons(),
            tutor_waits: self.tutor_waits(&owners),
            owners,
            waiting,
            lonely,
            worn_left: self.worn_left(),
        }
    }

    /// Кого ждёт приписанный ученик (§12.344): учителю не прийти — тег
    /// причины и имя. Тем же `tutor_for`, каким решают рассадка и
    /// `teach`. Только для доменов, чьи парты учат с учителем: парта
    /// без кафедры учит сама.
    fn tutor_waits(&mut self, owners: &Owners) -> HashMap<Entity, Tutor> {
        let list: Vec<(Entity, usize, Option<(i32, i32)>)> = {
            let mut q = self
                .world
                .query_filtered::<(Entity, &Enrolled, Option<&Study>), With<UnitId>>();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            q.iter(&self.world)
                .filter(|(_, en, _)| {
                    crate::study::desk_cells(map, tiles, owners, en.skill)
                        .any(|d| lectern_of(map, tiles, owners, d).is_some())
                })
                .map(|(e, en, st)| {
                    let lectern = st
                        .filter(|s| !s.teacher)
                        .and_then(|s| lectern_of(map, tiles, owners, s.spot));
                    (e, en.skill, lectern)
                })
                .collect()
        };
        list.into_iter()
            .map(|(e, skill, lectern)| (e, self.tutor_of(e, skill, lectern)))
            .collect()
    }

    /// Прочность надетого (§12.317) живёт на самих вещах: кот, предмет,
    /// сколько выходов осталось.
    fn worn_left(&mut self) -> Vec<(Entity, usize, i32)> {
        let mut q = self.world.query::<(&Thing, &Place, &Wear)>();
        q.iter(&self.world)
            .filter_map(|(t, p, w)| match *p {
                Place::Worn(cat) => Some((cat, t.item, w.0)),
                _ => None,
            })
            .collect()
    }

    /// Кто сидит за партой без учителя (§12.258): причина простоя
    /// словом (§12.53) — игрок приписал ученика сам и обязан видеть,
    /// почему тот сидит без дела. Тем же `lectern_of` и тем же `tutor_cap`,
    /// какими решает `study`.
    fn class_waits(&mut self, owners: &Owners) -> (Vec<Entity>, Vec<Entity>) {
        let mut q = self
            .world
            .query_filtered::<(Entity, &Position, &Study, Option<&Path>, Option<&Skills>), With<UnitId>>();
        let all: Vec<_> = q
            .iter(&self.world)
            .map(|(e, p, s, path, k)| {
                let here = path.is_none() && (p.x, p.y) == s.spot;
                let xp = k.map_or(0, |k| k.xp_of(s.skill));
                (e, s.spot, s.skill, s.teacher, here, xp)
            })
            .collect();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let rules = self.world.resource::<SkillRules>();
        let waiting = all
            .iter()
            .filter(|(_, _, _, teacher, here, _)| !teacher && *here)
            .filter(|(_, spot, skill, _, _, xp)| {
                lectern_of(map, tiles, owners, *spot).is_some_and(|at| {
                    !all.iter().any(|(_, t_spot, _, t, t_here, t_xp)| {
                        *t && *t_here && *t_spot == at && tutor_cap(rules, *skill, *t_xp) > *xp
                    })
                })
            })
            .map(|&(e, ..)| e)
            .collect();
        // Учитель на месте, а ученика за партой нет — ещё идёт, ушёл
        // поесть или спит (§12.258). Учить некого, и «учит» про него
        // было бы враньём: вид по этому слову качает кота у доски.
        let lonely = all
            .iter()
            .filter(|(_, _, _, teacher, here, _)| *teacher && *here)
            .filter(|(_, t_spot, ..)| {
                !all.iter().any(|(_, spot, _, t, here, _)| {
                    !*t && *here && lectern_of(map, tiles, owners, *spot) == Some(*t_spot)
                })
            })
            .map(|&(e, ..)| e)
            .collect();
        (waiting, lonely)
    }
}

/// Чем занят кот: разобрано в `Busy` вместе с самой занятостью (§12.41), здесь
/// слово только уточняется.
fn job_of(
    cat: Entity,
    busy: Busy,
    assignment: Option<&Assignment>,
    duty: Option<&OnDuty>,
    facts: &CatFacts,
    ctx: &CatRules,
) -> &'static str {
    // Радист за столом брифинга (§12.286): `OnDuty` на стуле, а не у рации, —
    // он слушает, а не держит связь.
    let briefed = |d: &OnDuty| {
        let tile = ctx.map.tile_at(d.spot.0, d.spot.1);
        !ctx.tiles.is_relay_node(tile)
    };
    let razed = |a: &Assignment| facts.sites.get(&a.0).is_some_and(|s| s.2);
    match busy.job {
        "study" if !busy.moving && facts.waiting.contains(&cat) => "wait_teacher",
        "teach" if !busy.moving && facts.lonely.contains(&cat) => "wait_pupil",
        "relay" if duty.is_some_and(briefed) => "brief",
        "build" if assignment.is_some_and(razed) => "demolish",
        job => job,
    }
}

/// Навыки кота по палитре доменов: уровень, пределы и ворота обучения.
fn skill_snaps(
    cat: EntityRef,
    at: &Position,
    study: Option<&Study>,
    away: bool,
    facts: &CatFacts,
    ctx: &CatRules,
) -> Vec<SkillSnap> {
    let CatRules {
        map,
        tiles,
        skills: rules,
        ..
    } = *ctx;
    let skills = cat.get::<Skills>();
    let stats = cat.get::<Stats>();
    // Галочки «учиться в простое» (§12.314).
    let idle_study = cat.get::<SelfStudy>();
    // Обход карты от кота — **один на кота, а не на домен**: ворота обучения
    // спрашиваются по всей палитре навыков, а `Reach::all` это два вектора на всю
    // карту.
    let reach = Reach::all(map, tiles, (at.x, at.y));
    // Своя парта не занята — тем же правилом, что в `desk_gate_of` (инвариант 14).
    let own = study.filter(|s| !s.teacher).map(|s| s.spot);
    let taken: Vec<(i32, i32)> = facts
        .desks_taken
        .iter()
        .copied()
        .filter(|&c| Some(c) != own)
        .collect();
    (0..rules.0.len())
        .map(|i| {
            let xp = skills.map_or(0, |s| s.xp_of(i));
            SkillSnap {
                level: rules.level(i, xp),
                xp,
                next: rules.next_threshold(i, xp),
                cap: level_cap_of(rules, stats, i),
                desk: desk_cap(rules, stats, i),
                teach: desk_gate(
                    map,
                    tiles,
                    &facts.owners,
                    rules,
                    &reach,
                    skills,
                    stats,
                    i,
                    away,
                    &taken,
                    &facts.lessons,
                )
                .tag(),
                self_study: idle_study.is_some_and(|s| s.0.contains(&i)),
            }
        })
        .collect()
}

/// Сколько выходов осталось каждой надетой вещи (§12.268), той же длины, что
/// `gear`; ноль — не изнашивается.
fn gear_left(cat: Entity, gear: &Gear, facts: &CatFacts) -> Vec<i32> {
    gear.items()
        .map(|item| {
            facts
                .worn_left
                .iter()
                .find(|&&(who, i, _)| who == cat && i == item)
                .map_or(0, |&(.., left)| left)
        })
        .collect()
}
