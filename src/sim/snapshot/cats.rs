//! Коты в снимке: `EntitySnap` и всё, из чего он собирается.

use super::{bits, work_cell};
use crate::components::*;
use crate::gear::OutfitPlan;
use crate::map::BaseMap;
use crate::missions::{guide_cut, guide_of};
use crate::movement::{Busy, is_stuck};
use crate::path::Reach;
use crate::sim::Sim;
use crate::skills::{
    SKILL_RAID, Tutor, desk_cap, desk_gate, lectern_of, level_cap_of, level_of, tutor_cap,
};
use crate::slots::Owners;
use crate::snapshot::{EntitySnap, SkillSnap, TallySnap};
use bevy_ecs::prelude::*;
use std::collections::HashMap;

/// Что известно о котах сбоку от основного запроса: тот упёрся в предел арности
/// `QueryData`, поэтому остальное собрано списками по `id`.
struct CatFacts {
    sites: HashMap<Entity, (i32, i32, bool)>,
    crews: Vec<(String, (i32, i32))>,
    roles: Vec<(String, Spec, &'static str, Vec<&'static str>)>,
    on_call: Vec<String>,
    strides: Vec<(String, ((i32, i32), u8, u8))>,
    outfits: Vec<(String, Vec<usize>)>,
    plan: OutfitPlan,
    kits: Vec<(
        String,
        Vec<(i32, i32)>,
        Vec<(usize, i32)>,
        Vec<(usize, i32)>,
    )>,
    pack_slots: usize,
    enrolled: Vec<(String, usize)>,
    tutor_waits: Vec<(String, Tutor)>,
    self_studies: Vec<(String, Vec<usize>)>,
    desks_taken: Vec<(i32, i32)>,
    lessons: Vec<((i32, i32), usize)>,
    owners: Owners,
    waiting: Vec<String>,
    lonely: Vec<String>,
    trainings: Vec<(String, Trained)>,
    worn_left: Vec<(String, usize, i32)>,
    records: Vec<(String, Record)>,
}

impl Sim {
    /// Все коты: где, чем заняты, каковы и что им можно.
    pub(super) fn cat_snaps(&mut self, tick: u64) -> Vec<EntitySnap> {
        // Палитра параметров живёт рядом с палитрой тайлов, а не в мире: у кота
        // лежат только значения, и длину списка задаёт рулсет (§12.42).
        let stat_count = self.stats.len();
        let mut entities = Vec::new();
        // Задачи кота собраны вложенным кортежем: их ровно столько, сколько
        // берёт `Busy::of`, и растут они вместе — а плоский запрос упёрся бы
        // в предел арности `QueryData`.
        let mut q = self.world.query::<(
            &UnitId,
            &Renderable,
            &Position,
            Option<&Carrying>,
            Option<&Carry>,
            Option<&Skills>,
            Option<&Stats>,
            Option<&Perks>,
            Option<&Energy>,
            Option<&Fed>,
            Option<&Gear>,
            Option<&Health>,
            Option<&Captive>,
            Option<&Posted>,
            (
                Option<&Order>,
                Option<&Path>,
                Option<&Assignment>,
                Option<&Haul>,
                Option<&Rest>,
                Option<&Study>,
                Option<&Researching>,
                Option<&Crafting>,
                Option<&Equipping>,
                Option<&Eating>,
                Option<&Healing>,
                Option<&Treating>,
                Option<&Squad>,
                Option<&OnDuty>,
                Option<&Away>,
            ),
        )>();
        let CatFacts {
            sites,
            crews,
            roles,
            on_call,
            strides,
            outfits,
            plan,
            kits,
            pack_slots,
            enrolled,
            tutor_waits,
            self_studies,
            desks_taken,
            lessons,
            owners,
            waiting,
            lonely,
            trainings,
            worn_left,
            records,
        } = self.cat_facts();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<SkillRules>();
        let tiles = self.world.resource::<TileRules>();
        let needs = self.world.resource::<NeedRules>();
        let food = self.world.resource::<FoodRules>();
        let hurts = self.world.resource::<HealthRules>();
        // Каков этот кот **в поле** (§12.71). Раньше это знал только узел, и
        // только про уже зачисленных (`NodeSnap::forces`), — про кота,
        // которого игрок ещё не взял, окно не знало ничего, и состав
        // подбирался перебором. Считается здесь, потому что это свойство
        // кота, а не узла: то же число объясняет карточку кота на карте.
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        let seen = self.world.resource::<Seen>();
        let stat_rules = self.world.resource::<StatRules>();
        // Рации базы — на вклад кандидата в радисты (§12.357): по лучшей,
        // как `operator_boost_at` у ещё не севшего.
        let radios: Vec<(i32, i32)> = crate::relay::relay_cells(map, tiles).collect();
        for (
            id,
            r,
            p,
            load,
            carry,
            skills,
            stats,
            perks,
            energy,
            fed,
            gear,
            health,
            captive,
            post,
            tasks,
        ) in q.iter(&self.world)
        {
            let (
                order,
                path,
                assignment,
                haul,
                rest,
                study,
                researching,
                crafting,
                equipping,
                eating,
                healing,
                treating,
                squad,
                duty,
                away,
            ) = tasks;
            let outfit: Vec<usize> = outfits
                .iter()
                .find(|(who, _)| who == &id.0)
                .map(|(_, o)| o.clone())
                .unwrap_or_default();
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
            let raid_skill = raid.map_or(0, |s| level_of(rules, skills, s));
            let gear_force = items.force_of_gear(gear);
            let busy = Busy::of(
                order,
                path,
                assignment,
                haul,
                rest,
                study,
                researching,
                crafting,
                equipping,
                eating,
                healing,
                treating,
                squad,
                duty,
                away,
                bed,
            );
            // Шаг ищется по `id` тем же перебором, что и отряд ниже: котов
            // на базе десяток, и словарь ради этого не заводится.
            let stride = strides
                .iter()
                .find(|(who, _)| *who == id.0)
                .map(|(_, s)| *s);
            let trained = trainings
                .iter()
                .find(|(who, _)| *who == id.0)
                .map(|(_, t)| *t);
            let record = records.iter().find(|(who, _)| *who == id.0).map(|(_, r)| r);
            // Обход карты от кота — **один на кота, а не на домен**: ворота
            // обучения спрашиваются по всей палитре навыков, а `Reach::all`
            // это два вектора на всю карту.
            let reach = Reach::all(map, tiles, (p.x, p.y));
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
                on_call: on_call.contains(&id.0),
                role: roles
                    .iter()
                    .find(|(who, ..)| *who == id.0)
                    .map_or("", |(_, r, ..)| r.key()),
                role_lock: roles
                    .iter()
                    .find(|(who, ..)| *who == id.0)
                    .map_or("", |(.., lock, _)| lock),
                role_gates: roles
                    .iter()
                    .find(|(who, ..)| *who == id.0)
                    .map(|(.., g)| g.clone())
                    .unwrap_or_default(),
                // В каком отряде числится (§12.61). Отдельно от дежурства:
                // это разные решения игрока об одном и том же узле — «идёт
                // отсюда» и «сидит здесь».
                crew_x: crews
                    .iter()
                    .find(|(who, _)| *who == id.0)
                    .map_or(-1, |(_, s)| s.0),
                crew_y: crews
                    .iter()
                    .find(|(who, _)| *who == id.0)
                    .map_or(-1, |(_, s)| s.1),
                energy: energy.map_or(0, |e| e.0),
                energy_max: needs.max,
                energy_tired: needs.tired,
                energy_critical: needs.critical,
                fed: fed.map_or(0, |f| f.0),
                fed_max: food.max,
                // Порог голода уходит наружу вместе со шкалой: без него
                // панель не отличит «наелся минуту назад» от «уже идёт
                // есть», а второй экземпляр числа в JS однажды разойдётся
                // с рулсетом (§12.26 — считает ядро, а не интерфейс).
                fed_hungry: food.hungry,
                health: health.map_or(0, |h| h.0),
                health_max: hurts.max,
                health_hurt: hurts.hurt,
                // Чем занят — разобрано в `Busy` вместе с самой занятостью
                // (§12.41); здесь чертёж только уточняется до сноса.
                job: match busy.job {
                    "study" if !busy.moving && waiting.contains(&id.0) => "wait_teacher",
                    "teach" if !busy.moving && lonely.contains(&id.0) => "wait_pupil",
                    // Радист за столом брифинга (§12.286): `OnDuty` на стуле,
                    // а не у рации, — он слушает, а не держит связь.
                    "relay"
                        if duty.is_some_and(|d| {
                            !tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1))
                        }) =>
                    {
                        "brief"
                    }
                    "build" if assignment.is_some_and(|a| sites.get(&a.0).is_some_and(|s| s.2)) => {
                        "demolish"
                    }
                    job => job,
                },
                // Клетка, над которой кот работает прямо сейчас: только
                // дошедший, идущий ещё не стучит.
                work_x: work_cell(assignment, &sites, busy.moving).0,
                work_y: work_cell(assignment, &sites, busy.moving).1,
                moving: busy.moving,
                // Стоящий кот «идёт» в свою же клетку: нулевой `step_span`
                // и есть признак, что рисовать нечего.
                to_x: stride.map_or(p.x, |(to, _, _)| to.0),
                to_y: stride.map_or(p.y, |(to, _, _)| to.1),
                step_left: stride.map_or(0, |(_, left, _)| left),
                step_span: stride.map_or(0, |(_, _, span)| span),
                step_drag: stride.map_or(0, |(_, _, span)| crate::movement::step_drag(span)),
                carrying: load.map_or(0, |c| c.count),
                carrying_item: load.map_or(-1, |c| c.item as i32),
                carry_max: carry.map_or(0, |c| c.0),
                skills: (0..rules.0.len())
                    .map(|i| {
                        let xp = skills.map_or(0, |s| s.xp_of(i));
                        // Своя парта не занята — тем же правилом, что в
                        // `desk_gate_of` (инвариант 14).
                        let own = study.filter(|s| !s.teacher).map(|s| s.spot);
                        let taken: Vec<(i32, i32)> = desks_taken
                            .iter()
                            .copied()
                            .filter(|&c| Some(c) != own)
                            .collect();
                        SkillSnap {
                            level: rules.level(i, xp),
                            xp,
                            next: rules.next_threshold(i, xp),
                            cap: level_cap_of(rules, stats, i),
                            desk: desk_cap(rules, stats, i),
                            teach: desk_gate(
                                map,
                                tiles,
                                &owners,
                                rules,
                                &reach,
                                skills,
                                stats,
                                i,
                                away.is_some(),
                                &taken,
                                &lessons,
                            )
                            .tag(),
                            self_study: self_studies
                                .iter()
                                .any(|(who, own)| who == &id.0 && own.contains(&i)),
                        }
                    })
                    .collect(),
                perks: perks.map(|p| p.0.clone()).unwrap_or_default(),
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
                // Сколько выходов осталось каждой надетой вещи (§12.268),
                // той же длины, что `gear`; ноль — не изнашивается.
                gear_left: gear
                    .map(|g| {
                        g.items()
                            .map(|item| {
                                worn_left
                                    .iter()
                                    .find(|(who, i, _)| *who == id.0 && *i == item)
                                    .map_or(0, |&(.., left)| left)
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
                // Приписка и ворота на каждую вещь палитры (§12.268): тег
                // считает `gear::outfit_gate`, то же выражение, что у фасада.
                outfit: outfit.clone(),
                outfit_gates: (0..items.0.len())
                    .map(|i| {
                        let on = !outfit.contains(&i);
                        crate::gear::outfit_gate(
                            items,
                            techs,
                            seen,
                            rules,
                            i,
                            on,
                            away.is_some(),
                            gear,
                            skills,
                        )
                        .to_string()
                    })
                    .collect(),
                outfit_short: plan.short_of(&id.0).to_vec(),
                kit: kits
                    .iter()
                    .find(|k| k.0 == id.0)
                    .map(|k| k.1.clone())
                    .unwrap_or_else(|| vec![(-1, 0); pack_slots]),
                pack: kits
                    .iter()
                    .find(|k| k.0 == id.0)
                    .map(|k| k.2.clone())
                    .unwrap_or_default(),
                kit_short: kits
                    .iter()
                    .find(|k| k.0 == id.0)
                    .map(|k| k.3.clone())
                    .unwrap_or_default(),
                kit_gates: (0..items.0.len())
                    .map(|i| {
                        crate::gear::kit_gate(items, techs, seen, i, true, away.is_some())
                            .to_string()
                    })
                    .collect(),
                // Приписка, а не задача: `study` в `job` уже есть, но он
                // молчит про кота, которого увёл сон (§12.84).
                study: enrolled
                    .iter()
                    .find(|(who, _)| who == &id.0)
                    .map_or(-1, |(_, skill)| *skill as i32),
                lesson: study.map_or(-1, |s| s.skill as i32),
                tutor_wait: match tutor_waits.iter().find(|(who, _)| who == &id.0) {
                    Some((_, Tutor::Nobody)) => "none",
                    Some((_, Tutor::Gone(_, gone))) => gone.tag(),
                    _ => "",
                },
                tutor_name: match tutor_waits.iter().find(|(who, _)| who == &id.0) {
                    Some((_, Tutor::Gone(name, _))) => name.clone(),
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
                    + crate::gear::planned_force(items, gear, plan.coming_of(&id.0))
                    + 1,
                raid_skill,
                gear_force,
                abilities: bits(items.grants_of_gear(gear)),
                // Проводник: ступень — чтобы сравнить кандидата с нынешним
                // ведущим (считается по лучшему, а не по сумме), процент —
                // чтобы панель называла следствие реакции, а не её шкалу
                // (§12.71). Какая из ступеней делает проводника, знает ядро:
                // искать `reflex` по имени в JS — второй экземпляр правила.
                guide_step: guide_of(stat_rules, stats),
                guide_cut: guide_cut(guide_of(stat_rules, stats)),
                may_relay: crate::relay::may_operate(rules, skills),
                relay_boost: crate::relay::road_boost(
                    radios
                        .iter()
                        .map(|&r| crate::relay::duty_gain(tiles, map, rules, skills, r))
                        .max()
                        .unwrap_or(0),
                ),
            });
        }
        entities
    }

    /// Собрать `CatFacts` — до основного обхода: каждому списку нужен свой запрос
    /// или метод фасада, а в обходе живут заёмы ресурсов.
    fn cat_facts(&mut self) -> CatFacts {
        // Площадки сноса: `Busy` знает, что кот занят чертежом, но не тем, во что
        // тот обернётся, — а «строит» и «разбирает» игрок читает по-разному
        // (§12.41). Собирается до котов, потому что чертёж читают по `Assignment`.
        // Там же — клетка площадки: кот работает с соседней (инвариант 4), и
        // вид без неё не знает, куда кивает строитель и где сыпать искры.
        let sites: std::collections::HashMap<Entity, (i32, i32, bool)> = {
            let mut q = self.world.query::<(Entity, &Blueprint)>();
            q.iter(&self.world)
                .map(|(e, bp)| (e, (bp.x, bp.y, bp.tile < 0)))
                .collect()
        };
        // Зачисление в отряд узла спрашивается отдельным запросом, а не
        // шестнадцатым полем в кортеже: тот уже упёрся в предел арности
        // `QueryData` и потому собран вложенным.
        let crews: Vec<(String, (i32, i32))> = {
            let mut q = self.world.query::<(&UnitId, &Enlisted)>();
            q.iter(&self.world)
                .map(|(id, e)| (id.0.clone(), e.spot))
                .collect()
        };
        let roles = self.cat_roles();
        let on_call = self.cats_on_call();
        // Шаг, который кот делает прямо сейчас (§12.140), — тем же отдельным
        // запросом и по той же причине: кортеж выше уже упёрся в предел
        // арности `QueryData`.
        let strides: Vec<(String, ((i32, i32), u8, u8))> = {
            let mut q = self.world.query::<(&UnitId, &Stride)>();
            q.iter(&self.world)
                .map(|(id, s)| (id.0.clone(), (s.to, s.left, s.span)))
                .collect()
        };
        // Приписка снаряжения (§12.268) — тем же отдельным запросом и по той
        // же причине, что и зачисление в отряд.
        let outfits: Vec<(String, Vec<usize>)> = {
            let mut q = self.world.query::<(&UnitId, &Outfit)>();
            q.iter(&self.world)
                .map(|(id, o)| (id.0.clone(), o.0.clone()))
                .collect()
        };
        // Кому что достанется из приписанного (§12.293): «нет на базе» и
        // «станет» считаются по раздаче запаса, а не по «есть ли хоть одна
        // куча» — иначе две штуки обещались бы четверым.
        let plan = self.outfit_plan();
        // Рюкзаки (§12.499): приписка, содержимое и что не добрать.
        let kits = self.kit_plan();
        let pack_slots = self.world.resource::<FieldRules>().pack;
        // Приписка к парте (§12.84) — тем же отдельным запросом и по той же
        // причине, что и зачисление в отряд.
        let enrolled: Vec<(String, usize)> = {
            let mut q = self.world.query::<(&UnitId, &Enrolled)>();
            q.iter(&self.world)
                .map(|(id, e)| (id.0.clone(), e.skill))
                .collect()
        };
        let tutor_waits = self.tutor_waits();
        // Галочки «учиться в простое» (§12.314) — тем же боковым запросом.
        let self_studies: Vec<(String, Vec<usize>)> = {
            let mut q = self.world.query::<(&UnitId, &SelfStudy)>();
            q.iter(&self.world)
                .map(|(id, s)| (id.0.clone(), s.0.clone()))
                .collect()
        };
        // Занятые парты — тем же боковым запросом: ворота обучения
        // спрашивают их у каждого кота, а `Study::spot` держит и ту клетку,
        // к которой ученик ещё только идёт (§12.20).
        let desks_taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Study>();
            q.iter(&self.world)
                .filter(|s| !s.teacher)
                .map(|s| s.spot)
                .collect()
        };
        let lessons = self.lessons();
        // Разметка по объектам: ею же ворота обучения отсекают
        // недостроенные парты (§12.282).
        let owners = self.owners();
        let (waiting, lonely) = self.class_waits(&owners);
        // След последнего начисления опыта (§12.17) — тем же боковым
        // запросом и по той же причине арности.
        let trainings: Vec<(String, Trained)> = {
            let mut q = self.world.query::<(&UnitId, &Trained)>();
            q.iter(&self.world)
                .map(|(id, t)| (id.0.clone(), *t))
                .collect()
        };
        let worn_left = self.worn_left();
        // Личное дело (§12.N) — тем же боковым запросом и по той же
        // причине арности.
        let records: Vec<(String, Record)> = {
            let mut q = self.world.query::<(&UnitId, &Record)>();
            q.iter(&self.world)
                .map(|(id, r)| (id.0.clone(), r.clone()))
                .collect()
        };
        CatFacts {
            sites,
            crews,
            roles,
            on_call,
            strides,
            outfits,
            plan,
            kits,
            pack_slots,
            enrolled,
            tutor_waits,
            self_studies,
            desks_taken,
            lessons,
            owners,
            waiting,
            lonely,
            trainings,
            worn_left,
            records,
        }
    }

    /// Специализация (§12.475) и её ворота — теми же `role_of` и
    /// `role_gate`, что у команды; ворота по порядку `meta.roles`.
    fn cat_roles(&mut self) -> Vec<(String, Spec, &'static str, Vec<&'static str>)> {
        let cats: Vec<(Entity, String)> = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .map(|(e, id)| (e, id.0.clone()))
                .collect()
        };
        let offered = self.offered_roles();
        cats.into_iter()
            .map(|(e, id)| {
                let gates = offered.iter().map(|&r| self.role_gate(e, r)).collect();
                (id, self.role_of(e), self.role_gate(e, Spec::Free), gates)
            })
            .collect()
    }

    /// Дежурные связисты (§12.468) — тем же выражением, что и зов.
    fn cats_on_call(&mut self) -> Vec<String> {
        let cats: Vec<(Entity, String)> = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .map(|(e, id)| (e, id.0.clone()))
                .collect()
        };
        cats.into_iter()
            .filter(|&(e, _)| self.on_call(e))
            .map(|(_, id)| id)
            .collect()
    }

    /// Кого ждёт приписанный ученик (§12.344): учителю не прийти — тег
    /// причины и имя. Тем же `tutor_for`, каким решают рассадка и
    /// `teach`. Только для доменов, чьи парты учат с учителем: парта
    /// без кафедры учит сама.
    fn tutor_waits(&mut self) -> Vec<(String, Tutor)> {
        let owners = self.owners();
        let list: Vec<(String, Entity, usize, Option<(i32, i32)>)> = {
            let mut q = self
                .world
                .query::<(Entity, &UnitId, &Enrolled, Option<&Study>)>();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            q.iter(&self.world)
                .filter(|(.., en, _)| {
                    crate::skills::desk_cells(map, tiles, &owners, en.skill)
                        .any(|d| lectern_of(map, tiles, &owners, d).is_some())
                })
                .map(|(e, id, en, st)| {
                    let lectern = st
                        .filter(|s| !s.teacher)
                        .and_then(|s| lectern_of(map, tiles, &owners, s.spot));
                    (id.0.clone(), e, en.skill, lectern)
                })
                .collect()
        };
        list.into_iter()
            .map(|(id, e, skill, lectern)| (id, self.tutor_of(e, skill, lectern)))
            .collect()
    }

    /// Прочность надетого (§12.317) живёт на самих вещах: кот, предмет,
    /// сколько выходов осталось.
    fn worn_left(&mut self) -> Vec<(String, usize, i32)> {
        let mut q = self.world.query::<(&Thing, &Place, &Wear)>();
        q.iter(&self.world)
            .filter_map(|(t, p, w)| match *p {
                Place::Worn(cat) => self
                    .world
                    .get::<UnitId>(cat)
                    .map(|id| (id.0.clone(), t.item, w.0)),
                _ => None,
            })
            .collect()
    }

    /// Кто сидит за партой без учителя (§12.258): причина простоя
    /// словом (§12.53) — игрок приписал ученика сам и обязан видеть,
    /// почему тот сидит без дела. Тем же `lectern_of` и тем же `tutor_cap`,
    /// какими решает `study`.
    fn class_waits(&mut self, owners: &Owners) -> (Vec<String>, Vec<String>) {
        let mut q = self
            .world
            .query::<(&UnitId, &Position, &Study, Option<&Path>, Option<&Skills>)>();
        let all: Vec<_> = q
            .iter(&self.world)
            .map(|(id, p, s, path, k)| {
                let here = path.is_none() && (p.x, p.y) == s.spot;
                let xp = k.map_or(0, |k| k.xp_of(s.skill));
                (id.0.clone(), s.spot, s.skill, s.teacher, here, xp)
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
            .map(|(id, ..)| id.clone())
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
            .map(|(id, ..)| id.clone())
            .collect();
        (waiting, lonely)
    }
}
