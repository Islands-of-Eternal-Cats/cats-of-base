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
use crate::snapshot::{
    EnergySnap, EntitySnap, FedSnap, HealthSnap, LearnSnap, LoadSnap, OutfitSnap, PackSnap,
    RaiderSnap, RecordSnap, SkillSnap, StepSnap, TallySnap,
};
use crate::study::{Teacher, Tutor, desk_cap, desk_gate, lectern_of};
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
    /// Припасы (§12.499): чьи, приписка, содержимое и что не добрать.
    kits: Vec<crate::sim::gear::KitLine>,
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
    /// Добыча вылазок по котам и то, что ни у кого не влезло (§12.660).
    hauls: HashMap<Entity, crate::missions::Portion>,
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
    needs: &'w NeedRules,
    food: &'w FoodRules,
    hurts: &'w HealthRules,
    field: &'w FieldRules,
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
            needs: world.resource(),
            food: world.resource(),
            hurts: world.resource(),
            field: world.resource(),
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
        let CatRules { map, tiles, .. } = ctx;
        let mut entities = Vec::new();
        for (cat, id, r, p, tasks) in q.iter(&self.world) {
            let cat_e = cat.id();
            let stats = cat.get::<Stats>();
            let captive = cat.get::<Captive>();
            let post = cat.get::<Posted>();
            // Место для сна под лапами — то, из чего `Busy::of` соберёт
            // «дремлет», если задач у кота не нашлось (§12.52). Считается
            // здесь, потому что карта и правила тайлов в `Busy` не ходят.
            //
            // Полную бодрость сюда **не подмешиваем**, хотя `doze` на ней и
            // останавливается: кот на потолке теряет очко в `tire` и
            // добирает его обратно следующим тиком, так что подпись мигала
            // бы «дремлет / без дела» каждый кадр.
            let bed = tiles.rest_of(map.tile_at(p.x, p.y)) > 0;
            let busy = Busy::of(&tasks, bed);
            let DoingItem {
                order,
                assignment,
                study,
                away,
                ..
            } = tasks;
            let away = away.is_some();
            entities.push(EntitySnap {
                id: id.0.clone(),
                sprite: r.sprite.clone(),
                x: p.x,
                y: p.y,
                stuck: is_stuck(map, tiles, p, busy),
                job: job_of(cat_e, busy, assignment, &facts),
                act: cat.get::<Acting>().map(|a| a.action),
                moving: busy.moving,
                away,
                // Пленный тоже `away` — на карте его нет. Но пропавший кот
                // обязан быть объясним: «ушёл на вылазку» видно в панели
                // миссии, а «остался там» — только здесь (§12.40).
                captive: captive.is_some(),
                held_at: captive.and_then(|c| c.site).map_or(-1, |s| s as i32),
                skills: skill_snaps(cat, p, study, away, &facts, &ctx),
                perks: cat.get::<Perks>().map(|p| p.0.clone()).unwrap_or_default(),
                // Врождённое: полоска опыта, упёршаяся в предел, объясняется
                // только здесь — без этой строки игрок читает застрявший
                // навык как поломку, а не как свойство кота (§12.42).
                stats: (0..stat_count)
                    .map(|i| stats.map_or(0, |s| s.value_of(i)))
                    .collect(),
                meters: cat.get::<Meters>().map(|m| m.0.clone()).unwrap_or_default(),
                // Специализация (§12.475) и её ворота — теми же `role_of` и
                // `role_gate`, что у команды; ворота по порядку `meta.roles`.
                role: self.role_of(cat_e).key(),
                role_lock: self.role_gate(cat_e, Spec::Free),
                role_gates: offered.iter().map(|&r| self.role_gate(cat_e, r)).collect(),
                // Дежурный связист (§12.468) — тем же выражением, что и зов.
                on_call: self.on_call(cat_e),
                // Клетка, над которой кот работает прямо сейчас: только
                // дошедший, идущий ещё не стучит.
                work: work_cell(assignment, &facts.sites, busy.moving).into(),
                // Куда уже послан (§12.86): панель клетки этим отличает
                // «пойдут» от «уже идёт».
                order: order.map(|o| (o.x, o.y)).into(),
                post: post.filter(|p| !p.picked).map(|p| p.spot).into(),
                pick: post.filter(|p| p.picked).map(|p| p.spot).into(),
                // В каком отряде числится (§12.61). Отдельно от дежурства:
                // это разные решения игрока об одном и том же узле — «идёт
                // отсюда» и «сидит здесь».
                crew: cat.get::<Enlisted>().map(|c| c.spot).into(),
                load: load_snap(cat, &facts, &ctx),
                learn: learn_snap(cat, study, facts.tutor_waits.get(&cat_e), tick),
                record: record_snap(cat),
                outfit: outfit_snap(cat, &id.0, away, &facts, &ctx),
                pack: pack_snap(cat, &id.0, away, &facts, &ctx),
                raid: raider_snap(cat, &id.0, &facts, &ctx),
                energy: EnergySnap {
                    now: cat.get::<Energy>().map_or(0, |e| e.0),
                    max: ctx.needs.max,
                    tired: ctx.needs.tired,
                    critical: ctx.needs.critical,
                },
                fed: FedSnap {
                    now: cat.get::<Fed>().map_or(0, |f| f.0),
                    max: ctx.food.max,
                    hungry: ctx.food.hungry,
                },
                health: HealthSnap {
                    now: cat.get::<Health>().map_or(0, |h| h.0),
                    max: ctx.hurts.max,
                    hurt: ctx.hurts.hurt,
                },
                step: step_snap(self.world.resource::<BaseMap>(), cat, p),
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
            hauls: self.trip_hauls(),
        }
    }

    /// Кто что несёт с вылазки (§12.660). Ноша отряда общая (`Field::carried`), по котам
    /// её раскладывает `missions::share_out`; порядок котов — по `id`.
    pub(crate) fn trip_hauls(&mut self) -> HashMap<Entity, crate::missions::Portion> {
        let mut q = self
            .world
            .query_filtered::<(Entity, &UnitId, &Squad, Bears), With<Away>>();
        let items = self.world.resource::<ItemRules>();
        let mut trips: HashMap<Entity, Vec<(&str, Entity, Option<i32>)>> = HashMap::new();
        for (cat, id, squad, who) in q.iter(&self.world) {
            trips
                .entry(squad.0)
                .or_default()
                .push((&id.0, cat, items.load_of(who)));
        }
        let mut out = HashMap::new();
        for (trip, mut cats) in trips {
            let Some(m) = self.world.get::<Mission>(trip) else {
                continue;
            };
            cats.sort_unstable_by_key(|c| c.0);
            let loads: Vec<Option<i32>> = cats.iter().map(|c| c.2).collect();
            let shares = crate::missions::share_out(&m.field.carried, &loads);
            out.extend(cats.iter().map(|c| c.1).zip(shares));
        }
        out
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
    /// почему тот сидит без дела. Тем же `lectern_of` и тем же `Teacher::teaches`,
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
                    !all.iter().any(|&(_, lectern, t_skill, t, t_here, t_xp)| {
                        let teacher = Teacher {
                            lectern,
                            skill: t_skill,
                            xp: t_xp,
                        };
                        t && t_here && teacher.teaches(rules, at, *skill, *xp)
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
    facts: &CatFacts,
) -> &'static str {
    let razed = |a: &Assignment| facts.sites.get(&a.0).is_some_and(|s| s.2);
    match busy.job {
        "study" if !busy.moving && facts.waiting.contains(&cat) => "wait_teacher",
        "teach" if !busy.moving && facts.lonely.contains(&cat) => "wait_pupil",
        "build" if assignment.is_some_and(razed) => "demolish",
        job => job,
    }
}

/// Что в лапах и карманах и сколько влезет (§12.660).
fn load_snap(cat: EntityRef, facts: &CatFacts, ctx: &CatRules) -> LoadSnap {
    let load = cat.get::<Carrying>();
    let carry = cat.get::<Carry>();
    let paws = carry.map_or(0, |c| c.0);
    let trip = facts.hauls.get(&cat.id());
    let mine = match (trip, load) {
        (Some(t), _) => t.mine.clone(),
        (None, Some(c)) => vec![(c.item, c.count)],
        (None, None) => Vec::new(),
    };
    let who = Bearer {
        carry,
        gear: cat.get(),
        kit: cat.get(),
        pack: cat.get(),
        away: cat.contains::<Away>(),
    };
    let pockets = ctx.items.pockets_by_item(who);
    let mut places = crate::missions::stow(&mine, paws, &pockets).into_iter();
    let held = places.next().unwrap_or_default();
    let stuffed = pockets
        .iter()
        .zip(places)
        .map(|(&(item, max), load)| (item, max, load))
        .collect();
    LoadSnap {
        count: load.map_or(0, |c| c.count),
        item: load.map_or(-1, |c| c.item as i32),
        max: (ctx.items.load_of(who)).unwrap_or(0),
        paws,
        held,
        stuffed,
        spare: trip.map(|t| t.spare.clone()).unwrap_or_default(),
    }
}

/// Учёба кота: приписка, урок, ожидание учителя и растущий домен.
fn learn_snap(
    cat: EntityRef,
    study: Option<&Study>,
    tutor: Option<&Tutor>,
    tick: u64,
) -> LearnSnap {
    // След последнего начисления опыта (§12.17).
    let trained = cat.get::<Trained>();
    LearnSnap {
        // Приписка, а не задача: `study` в `job` уже есть, но он
        // молчит про кота, которого увёл сон (§12.84).
        enrolled: cat.get::<Enrolled>().map_or(-1, |e| e.skill as i32),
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
    }
}

/// Личное дело (§12.N). Дела может не быть вовсе — так живут коты из
/// ASCII-схем, собранные мимо `spawn_cat`.
fn record_snap(cat: EntityRef) -> RecordSnap {
    let record = cat.get::<Record>();
    RecordSnap {
        joined: record.map_or(0, |r| r.joined),
        raids: record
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
    }
}

/// Снаряжение (§12.268): надетое, приписка и ворота на каждую вещь палитры —
/// тег считает `gear::outfit_gate`, то же выражение, что у фасада.
///
/// Надетое видно в панели кота: снаряжение молча прибавляет отряду силы, и без
/// этого игрок не свяжет пропавший со склада комбинезон с выросшим прогнозом
/// вылазки (§12.29).
fn outfit_snap(
    cat: EntityRef,
    id: &str,
    away: bool,
    facts: &CatFacts,
    ctx: &CatRules,
) -> OutfitSnap {
    let gear = cat.get::<Gear>();
    let want = cat.get::<Outfit>().map_or(&[][..], |o| &o.0);
    let belt = belt_snap(cat, ctx);
    OutfitSnap {
        worn: gear.map(|g| g.items().collect()).unwrap_or_default(),
        left: gear.map_or_else(Vec::new, |g| gear_left(cat.id(), g, facts)),
        want: want.to_vec(),
        gates: (0..ctx.items.0.len())
            .map(|i| {
                crate::gear::outfit_gate(
                    ctx.items,
                    ctx.techs,
                    ctx.seen,
                    ctx.skills,
                    i,
                    !want.contains(&i),
                    away,
                    gear,
                    cat.get::<Skills>(),
                    &belt,
                )
                .to_string()
            })
            .collect(),
        short: facts.plan.short_of(id).to_vec(),
    }
}

/// Пояс кота (§12.660) — тем же `gear::Belt`, что у ворот фасада.
fn belt_snap(cat: EntityRef, ctx: &CatRules) -> crate::gear::Belt {
    crate::gear::Belt::of(
        ctx.items,
        ctx.field.pack,
        cat.get::<Gear>(),
        cat.get::<Outfit>(),
        cat.get::<Kit>(),
    )
}

/// Пояс и рюкзак (§12.499, §12.660, §12.665): припасы, прибор, недобор и ворота.
fn pack_snap(cat: EntityRef, id: &str, away: bool, facts: &CatFacts, ctx: &CatRules) -> PackSnap {
    let kit = facts.kits.iter().find(|k| k.id == id);
    let belt = belt_snap(cat, ctx);
    let gates = |bag: bool| {
        (0..ctx.items.0.len())
            .map(|i| {
                crate::gear::kit_gate(ctx.items, ctx.techs, ctx.seen, i, true, away, bag)
                    .to_string()
            })
            .collect()
    };
    PackSnap {
        tools: (0..ctx.field.pack)
            .map(|k| belt.tool_at(k).map_or(-1, |i| i as i32))
            .collect(),
        want: kit.map(|k| k.belt.clone()).unwrap_or_default(),
        bag: kit.map(|k| k.bag.clone()).unwrap_or_default(),
        has: kit.map(|k| k.has.clone()).unwrap_or_default(),
        short: kit.map(|k| k.short.clone()).unwrap_or_default(),
        gates: gates(false),
        bag_gates: gates(true),
    }
}

/// Каков кот **в поле** (§12.71) — свойство кота, а не узла: то же число
/// объясняет карточку кота на карте и подбор состава.
///
/// Сумма — тем же выражением, каким сила отряда сложится на уходе (§12.23,
/// инвариант 14): сам кот стоит единицу, уровень «Вылазки» и надетое — сверху.
/// Наружу едут **и** сумма, и слагаемые, а сумма считается из них же: «+4 силы»
/// не говорит, опытный это боец или одетый новичок.
fn raider_snap(cat: EntityRef, id: &str, facts: &CatFacts, ctx: &CatRules) -> RaiderSnap {
    let gear = cat.get::<Gear>();
    let skill = ctx
        .skills
        .index_of(SKILL_RAID)
        .map_or(0, |s| level_of(ctx.skills, cat.get::<Skills>(), s));
    let worn = ctx.items.force_of_gear(gear);
    // Проводник (§12.71): ступень — чтобы сравнить кандидата с нынешним ведущим,
    // процент — чтобы панель называла следствие реакции, а не её шкалу.
    let guide_step = guide_of(ctx.stats, cat.get::<Stats>());
    RaiderSnap {
        force: skill + worn + 1,
        skill,
        gear: worn,
        next: skill + crate::gear::planned_force(ctx.items, gear, facts.plan.coming_of(id)) + 1,
        abilities: bits(ctx.items.grants_of_gear(gear)),
        guide_step,
        guide_cut: guide_cut(guide_step),
    }
}

/// Шаг (§12.140). Стоящий кот «идёт» в свою же клетку: нулевой `span` и есть
/// признак, что рисовать нечего.
fn step_snap(map: &BaseMap, cat: EntityRef, at: &Position) -> StepSnap {
    let stride = cat.get::<Stride>();
    StepSnap {
        x: stride.map_or(at.x, |s| s.to.0),
        y: stride.map_or(at.y, |s| s.to.1),
        left: stride.map_or(0, |s| s.left),
        span: stride.map_or(0, |s| s.span),
        drag: stride.map_or(0, |s| crate::movement::step_drag(map, s.span)),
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
