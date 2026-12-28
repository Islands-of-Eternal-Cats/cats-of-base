//! Что едет виду: палитры (`map_meta`), карта и снимок каждого кадра.

use super::Sim;
use crate::components::*;
use crate::hex::{Hex, spot_code};
use crate::jobs::{BUILD_WORK, site_clutter};
use crate::lairs::lair_step_in;
use crate::map::BaseMap;
use crate::missions::{
    Crew, crew_danger, crew_force, crew_traits, duration, faction_is_met, field_phase, guide_cut,
    guide_of, guide_value, hex_len, node_count, outcome, squad_label, trip_left, way,
};
use crate::movement::{Busy, is_stuck};
use crate::needs::class_load;
use crate::path::Reach;
use crate::relay::road_boost;
use crate::sites::{Step, site_step, spot_danger};
use crate::skills::{
    SKILL_RAID, Tutor, class_sizes, desk_cap, desk_gate, lectern_of, level_cap_of, level_of,
    tutor_cap,
};
use crate::slots::seats_at;
use crate::snapshot::{
    AutoGateName, BaseMapDto, BinSnap, BlueprintSnap, CellSnap, ClassSnap, CraftSnap, DealSnap,
    EntitySnap, FieldSnap, LairSnap, MapMeta, MissionSnap, NeedSnap, NewsSnap, NodeSnap, NoteSnap,
    PriceSnap, RaidSnap, RecipeSnap, RecruitSnap, ResearchSnap, SaleSnap, SiteSnap, SkillSnap,
    Snapshot, StackSnap, TallySnap, TickerSnap, TopicSnap,
};
use crate::timeline::{ready_for, revealed};
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Размеры и палитра тайлов — отдаём один раз для настройки рендера.
    pub fn map_meta(&self) -> Result<JsValue, JsValue> {
        let meta = MapMeta {
            width: self.width,
            height: self.height,
            day: self.day,
            news: self.news,
            squad_name_max: crate::missions::SQUAD_NAME_MAX,
            palette: self.palette.clone(),
            structures: self.structures.clone(),
            sites: self.sites.clone(),
            outskirts: self.outskirts.clone(),
            blights: self.blights.clone(),
            lairs: self.lairs.clone(),
            abilities: self.abilities.clone(),
            items: self.items.clone(),
            skills: self.skills.clone(),
            stats: self.stats.clone(),
            // Какой параметр ведёт отряд — знание ядра, и наружу оно уходит
            // номером (§12.71): панель называет реакцию по имени и показывает
            // её значение, а искать `reflex` строкой в JS — второй экземпляр
            // правила.
            guide_stat: self
                .world
                .resource::<StatRules>()
                .index_of(crate::missions::STAT_GUIDE)
                .map_or(-1, |i| i as i32),
            // Тем же номером и по той же причине едет домен силы в поле.
            raid_skill: self
                .world
                .resource::<SkillRules>()
                .index_of(crate::skills::SKILL_RAID)
                .map_or(-1, |i| i as i32),
            // Ярлыки тем-ворот (§12.93): вид обязан назвать отказ по имени темы,
            // а не «нужна какая-то наука». Ищем тему по `id` из рулсета — имён
            // технологий в ядре нет, они контент.
            roles: self
                .offered_roles()
                .into_iter()
                .map(|r| crate::snapshot::RoleDef {
                    id: r.key(),
                    skill: r
                        .skill()
                        .and_then(|k| self.world.resource::<SkillRules>().index_of(k))
                        .map_or(-1, |i| i as i32),
                })
                .collect(),
            auto_gates: {
                // Порядок — из `AutoRules::gates`, и он же `def` новости о
                // правиле (§12.202): второй список из трёх строк в JS увёл бы
                // клик по новости не в ту дверь.
                let gates = self.world.resource::<AutoRules>().gates();
                let name = |id: &str| {
                    if id.is_empty() {
                        return String::new();
                    }
                    self.research
                        .iter()
                        .find(|t| t.id == id)
                        .map_or_else(|| id.to_string(), |t| t.label.clone())
                };
                gates
                    .iter()
                    .map(|&(kind, gate)| AutoGateName {
                        kind,
                        tech: name(gate),
                    })
                    .collect()
            },
            perks: self.perks.clone(),
            factions: self.factions.clone(),
            missions: self.missions.clone(),
            recruits: self.recruits.clone(),
            research: self.research.clone(),
            recipes: self.recipes.clone(),
            goals: self.goals.clone(),
        };
        serde_wasm_bindgen::to_value(&meta).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Счётчик изменений карты (воркер шлёт base_map, когда он вырос).
    pub fn map_version(&self) -> f64 {
        self.world.resource::<BaseMap>().version as f64
    }

    /// Текущее состояние тайлов базы.
    pub fn base_map(&self) -> Result<JsValue, JsValue> {
        let map = self.world.resource::<BaseMap>();
        let dto = BaseMapDto {
            width: map.width,
            height: map.height,
            cells: &map.cells,
        };
        serde_wasm_bindgen::to_value(&dto).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Рендерабельные сущности + чертежи (для PixiJS).
    pub fn snapshot(&mut self) -> Result<JsValue, JsValue> {
        let tick = self.world.resource::<SimTime>().tick;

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

        // Палитра параметров живёт рядом с палитрой тайлов, а не в мире: у кота
        // лежат только значения, и длину списка задаёт рулсет (§12.42).
        let stat_count = self.stats.len();
        let mut entities = Vec::new();
        {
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
            // Зачисление в отряд узла спрашивается отдельным запросом, а не
            // шестнадцатым полем в кортеже: тот уже упёрся в предел арности
            // `QueryData` и потому собран вложенным.
            let crews: Vec<(String, (i32, i32))> = {
                let mut q = self.world.query::<(&UnitId, &Enlisted)>();
                q.iter(&self.world)
                    .map(|(id, e)| (id.0.clone(), e.spot))
                    .collect()
            };
            // Специализация (§12.475) и её ворота — теми же `role_of` и
            // `role_gate`, что у команды; ворота по порядку `meta.roles`.
            let roles: Vec<(String, Spec, &'static str, Vec<&'static str>)> = {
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
            };
            // Дежурные связисты (§12.468) — тем же выражением, что и зов.
            let on_call: Vec<String> = {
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
            };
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
            // Кого ждёт приписанный ученик (§12.344): учителю не прийти — тег
            // причины и имя. Тем же `tutor_for`, каким решают рассадка и
            // `teach`. Только для доменов, чьи парты учат с учителем: парта
            // без кафедры учит сама.
            let tutor_waits: Vec<(String, Tutor)> = {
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
            };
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
            // Кто сидит за партой без учителя (§12.258): причина простоя
            // словом (§12.53) — игрок приписал ученика сам и обязан видеть,
            // почему тот сидит без дела. Тем же `lectern_of` и тем же `tutor_cap`,
            // какими решает `study`.
            // Разметка по объектам: ею же ворота обучения отсекают
            // недостроенные парты (§12.282).
            let owners = self.owners();
            let (waiting, lonely): (Vec<String>, Vec<String>) = {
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
                        lectern_of(map, tiles, &owners, *spot).is_some_and(|at| {
                            !all.iter().any(|(_, t_spot, _, t, t_here, t_xp)| {
                                *t && *t_here
                                    && *t_spot == at
                                    && tutor_cap(rules, *skill, *t_xp) > *xp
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
                            !*t && *here && lectern_of(map, tiles, &owners, *spot) == Some(*t_spot)
                        })
                    })
                    .map(|(id, ..)| id.clone())
                    .collect();
                (waiting, lonely)
            };
            // След последнего начисления опыта (§12.17) — тем же боковым
            // запросом и по той же причине арности.
            let trainings: Vec<(String, Trained)> = {
                let mut q = self.world.query::<(&UnitId, &Trained)>();
                q.iter(&self.world)
                    .map(|(id, t)| (id.0.clone(), *t))
                    .collect()
            };
            // Прочность надетого (§12.317) живёт на самих вещах: кот, предмет,
            // сколько выходов осталось.
            let worn_left: Vec<(String, usize, i32)> = {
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
            };
            // Личное дело (§12.N) — тем же боковым запросом и по той же
            // причине арности.
            let records: Vec<(String, Record)> = {
                let mut q = self.world.query::<(&UnitId, &Record)>();
                q.iter(&self.world)
                    .map(|(id, r)| (id.0.clone(), r.clone()))
                    .collect()
            };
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
                        "build"
                            if assignment.is_some_and(|a| sites.get(&a.0).is_some_and(|s| s.2)) =>
                        {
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
        }

        let mut blueprints = Vec::new();
        {
            // Заваленные площадки (§12.237) — тем же выражением, каким
            // `assign_jobs` решает, ждать ли стройке уборки.
            let mut piles = self.world.query::<(&Position, &Stack)>();
            let piled: Vec<((i32, i32), usize, i32)> = piles
                .iter(&self.world)
                .map(|(p, s)| ((p.x, p.y), s.item, s.count))
                .collect();
            let cluttered = site_clutter(
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
                self.world.resource::<Bins>(),
                self.tidies(),
                &piled,
            );
            let mut q = self.world.query::<&Blueprint>();
            let rules = self.world.resource::<TileRules>();
            for bp in q.iter(&self.world) {
                blueprints.push(BlueprintSnap {
                    x: bp.x,
                    y: bp.y,
                    tile: bp.tile,
                    clutter: if bp.tile >= 0 {
                        cluttered
                            .iter()
                            .find(|&&(c, _)| c == (bp.x, bp.y))
                            .map_or(0, |&(_, n)| n)
                    } else {
                        0
                    },
                    progress: bp.progress,
                    total: BUILD_WORK,
                    // Полоска подвоза показывает набор целиком: сколько всего
                    // штук нужно и сколько уже лежит на площадке.
                    need: rules
                        .site_cost(
                            self.world.resource::<BaseMap>().tile_at(bp.x, bp.y),
                            bp.tile,
                        )
                        .iter()
                        .map(|&(_, n)| n)
                        .sum(),
                    delivered: bp.delivered.iter().map(|&(_, n)| n).sum(),
                    // А панель клетки называет недостачу поимённо: цена
                    // упорядочена по имени предмета (инвариант 12), значит и
                    // список детерминирован.
                    missing: rules
                        .site_cost(
                            self.world.resource::<BaseMap>().tile_at(bp.x, bp.y),
                            bp.tile,
                        )
                        .iter()
                        .filter_map(|&(item, n)| {
                            let got = bp
                                .delivered
                                .iter()
                                .find(|&&(i, _)| i == item)
                                .map(|&(_, c)| c)
                                .unwrap_or(0);
                            (n - got > 0).then_some(NeedSnap {
                                item,
                                left: n - got,
                            })
                        })
                        .collect(),
                });
            }
        }

        let mut stacks = Vec::new();
        {
            // Состояние вещей пола (§12.317): клетка и предмет — ключ кучи.
            // Списки от свежей штуки к потраченной; у ресурса они пусты.
            let mut floor: std::collections::BTreeMap<((i32, i32), usize), (Vec<i32>, Vec<i32>)> =
                std::collections::BTreeMap::new();
            {
                let mut q = self
                    .world
                    .query::<(&Thing, &Place, Option<&Wear>, Option<&Charges>)>();
                for (t, p, w, c) in q.iter(&self.world) {
                    if let Place::Floor(x, y) = *p {
                        let slot = floor.entry(((x, y), t.item)).or_default();
                        slot.0.extend(w.map(|w| w.0));
                        slot.1.extend(c.map(|c| c.0));
                    }
                }
            }
            for (wears, charges) in floor.values_mut() {
                wears.sort_unstable_by(|a, b| b.cmp(a));
                charges.sort_unstable_by(|a, b| b.cmp(a));
            }
            let mut q = self.world.query::<(&Position, &Stack, Option<&ToStore>)>();
            for (p, s, mark) in q.iter(&self.world) {
                stacks.push(StackSnap {
                    x: p.x,
                    y: p.y,
                    item: s.item,
                    count: s.count,
                    marked: mark.is_some(),
                    wears: floor
                        .get(&((p.x, p.y), s.item))
                        .map(|f| f.0.clone())
                        .unwrap_or_default(),
                    charges: floor
                        .get(&((p.x, p.y), s.item))
                        .map(|f| f.1.clone())
                        .unwrap_or_default(),
                });
            }
        }

        // Имущество базы по типам, разложенное на «чем можно платить» и «что
        // ещё надо убрать» (§12.53). Одним числом это врало бы: платит склад,
        // а игрок читал бы сумму всего, что валяется по базе, и не понимал,
        // почему найм отклонён.
        let stock = self.stock();

        // Полевой отряд (§12.498) — до основного блока: ворота считают
        // методы фасада, а там живые заёмы ресурсов.
        let fields: Vec<(Entity, Option<FieldSnap>, String)> = {
            let mut q = self.world.query_filtered::<Entity, With<Mission>>();
            let all: Vec<Entity> = q.iter(&self.world).collect();
            all.into_iter().map(|e| self.field_snap(e)).collect()
        };
        let mut missions = Vec::new();
        {
            let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
            let mut crew = self.world.query::<(
                &UnitId,
                &Squad,
                Option<&Away>,
                Option<&Skills>,
                Option<&Gear>,
                Option<&Rest>,
                Option<&Stats>,
                Option<&Perks>,
            )>();
            let skill_rules = self.world.resource::<SkillRules>();
            let stat_rules = self.world.resource::<StatRules>();
            let items = self.world.resource::<ItemRules>();
            let perk_rules = self.world.resource::<PerkRules>();
            // Надбавка за очаг по каждому участку — снятая **числами**, а не
            // ссылкой: дальше идут `world.query`, а живой заём ресурса не даёт
            // взять мир мутабельно. Тем же выражением, что и на возвращении.
            let spot_extra: Vec<(Hex, i32)> = {
                let brules = self.world.resource::<BlightRules>();
                let sites = self.world.resource::<SiteRules>();
                let blights = self.world.resource::<Blights>();
                blights
                    .cells
                    .keys()
                    .map(|&at| (at, spot_danger(brules, sites, blights, Some(at))))
                    .collect()
            };
            let home = self.world.resource::<SiteRules>().1;
            // Вклад кота в силу отряда считается ровно как в `run_missions`:
            // сам он стоит единицу, уровень «Вылазки» — сверху, надетое — ещё
            // сверху. Прогноз и результат обязаны быть одним выражением (§12.23).
            let mut members: Vec<(Entity, String, bool, i32, bool, i32, i32, Crew)> = crew
                .iter(&self.world)
                .map(|(id, squad, away, skills, gear, rest, stats, perks)| {
                    let force = 1
                        + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                        + items.force_of_gear(gear);
                    (
                        squad.0,
                        id.0.clone(),
                        away.is_some(),
                        force,
                        rest.is_some(),
                        guide_of(stat_rules, stats),
                        guide_value(stat_rules, stats),
                        // Тропы и прибор — тем же `crew_traits`, что на уходе
                        // (§12.256); у отряда они складываются «или».
                        crew_traits(items, perk_rules, [(perks, gear)]),
                    )
                })
                .collect();
            // Порядок состава — по `id`: обход ECS меняется, когда кот получает
            // или теряет компонент, и имена отряда переставлялись бы в подписи.
            members.sort_unstable_by(|a, b| a.1.cmp(&b.1));
            // Кто прямо сейчас держит связь: дошедший дежурный, без маршрута
            // (§12.60). Ровно тот же признак, по которому копит `run_missions`.
            // С §12.285 ключ — стол отряда из приписки, а не клетка рации; стул
            // за столом брифинга (§12.286) эфиром не считается.
            let manned = self.links();
            let active = self.abilities_active();
            let mut q = self.world.query::<(Entity, &Mission)>();
            let rules = self.world.resource::<MissionRules>();
            let sites = self.world.resource::<SiteRules>();
            let field_rules = self.world.resource::<FieldRules>();
            let lair_rules = self.world.resource::<LairRules>();
            let lairs = self.world.resource::<Lairs>();
            for (e, m) in q.iter(&self.world) {
                // Ступень логова — та же, по какой посчитает `run_missions`.
                let ranked = rules.0.get(m.def).map(|r| {
                    let rank = crate::lairs::mission_rank(m, lairs);
                    crate::lairs::ranked(r, lair_rules, Some(rank))
                });
                // Дорога зачистки — до её гекса (§12.508), как на уходе.
                let aimed_rule = ranked
                    .as_deref()
                    .map(|r| crate::missions::aimed(r, sites, field_rules, m.spot));
                let rule = aimed_rule.as_deref();
                let mine = || members.iter().filter(move |&&(owner, ..)| owner == e);
                // Опасность, какой её встретит **этот** отряд: проводник режет
                // её тем же выражением, что и на возвращении (§12.70,
                // инвариант 14). Наружу едет уже урезанная — игрок должен
                // видеть то, с чем коты столкнутся, а исходную рядом показывает
                // панель по `danger_base`.
                // Надбавка за очаг: цель у идущей вылазки заморожена
                // (§12.198), а ступень берётся свежая — отряд встретит то, что
                // выросло, пока он шёл.
                let extra = m
                    .spot
                    .and_then(|c| spot_extra.iter().find(|(at, _)| *at == c))
                    .map_or(0, |&(_, e)| e);
                let base = rule.map_or(0, |r| r.danger + extra);
                // Исход — по работникам (§12.522), тропы — по всему отряду.
                let hands = || mine().filter(|(_, id, ..)| m.works(id));
                let guide = hands().map(|&(.., g, _, _)| g).max().unwrap_or(0);
                // Тропы и прибор отряда (§12.256). Перки не меняются, а вот
                // прибор провал ломает на конце работы — поэтому у ушедшего
                // признак сбора берётся замороженный, как и дорога.
                let road_cut = mine().map(|(.., c)| c.road_cut).max().unwrap_or(0);
                let joined = hands().fold(Crew::default(), |a, &(.., c)| Crew {
                    road_cut,
                    work_toll: a.work_toll.max(c.work_toll),
                    abilities: a.abilities | c.abilities,
                    toll_grants: a.toll_grants | c.toll_grants,
                    collectors: a.collectors + c.collectors,
                    paws: a.paws + c.paws,
                    sweep: a.sweep || c.sweep,
                });
                let traits = match m.gone {
                    false => joined.fielded(rule.map_or(0, |r| r.abilities), active),
                    true => Crew {
                        road_cut,
                        work_toll: m.toll,
                        abilities: m.abilities,
                        toll_grants: 0,
                        collectors: m.gather,
                        paws: 100,
                        sweep: false,
                    },
                };
                let paws = mine().count();
                let danger = rule.map_or(0, |r| crew_danger(r, extra, guide, paws));
                // Связь входит в **ту же** силу, что и отряд, и считается тем же
                // выражением, что на возвращении (§12.60, инвариант 14). Число
                // это «что будет, если связь оборвётся прямо сейчас»: она копится
                // за тик, поэтому прогноз честно растёт вместе с ней.
                // Полный срок до ухода ещё не посчитан (`span` = 0): прогноз
                // берёт его по тому составу, который сейчас в отряде, — тем же
                // выражением, каким срок замёрзнет на уходе (§12.70).
                let span = match m.span {
                    0 => rule.map_or(0, |r| duration(r, hands().count(), traits)),
                    frozen => frozen,
                };
                let len = hex_len(field_rules.step(), m.cut);
                // С §12.277 связь в силу не входит: она режет дорогу, и
                // в снимок едет числом уже срезанных тиков (`comms`).
                let comms = m.saved;
                let raw = hands().map(|&(.., force, _, _, _, _)| force);
                let force: i32 = match rule {
                    Some(r) => crew_force(r, raw),
                    None => raw.sum(),
                };
                let mut out = outcome(danger, force);
                // Отработавший отряд несёт домой уже посчитанный исход
                // (§12.244): прогноз тут больше не прогноз, а факт, и очаг,
                // выросший за дорогу назад, его не двигает.
                if let Some(v) = m.verdict {
                    out.share = v.share;
                    out.failed = v.failed;
                }
                let (field, field_why) = fields
                    .iter()
                    .find(|(f, ..)| *f == e)
                    .map(|(_, f, why)| (f.clone(), why.clone()))
                    .unwrap_or_default();
                missions.push(MissionSnap {
                    field,
                    field_why,
                    def: i32::try_from(m.def).unwrap_or(-1),
                    // Ключ вылазки (§12.469): ведущий отряд, а без отрядов — стол.
                    // По нему вид узнаёт вылазку отряда и радиста на брифинге.
                    x: m.key().0,
                    y: m.key().1,
                    left: trip_left(m, len, home),
                    total: span,
                    squad: mine().map(|(_, id, ..)| id.clone()).collect(),
                    workers: hands().map(|(_, id, ..)| id.clone()).collect(),
                    size: rule.map_or(0, |r| r.squad),
                    away: mine().any(|&(_, _, away, ..)| away),
                    march: m.exit.is_some() && !mine().any(|&(_, _, away, ..)| away),
                    briefing: m.exit.is_none() && m.brief > 0,
                    // Куда ушли (§12.199): цель заморожена в заявке, и по ней
                    // карта в штабе метит участок. `-1` — заказ без места.
                    site: m.site.map_or(-1, |s| s as i32),
                    spot: m.spot.map_or(-1, spot_code),
                    spot_route: m
                        .spot
                        .map(|c| crate::hex::hex_line(home, c))
                        .unwrap_or_default(),
                    // Стадия — только у ушедшего отряда: пока он собирается у
                    // шлюза, никакой дороги ещё нет, а «идут к месту» под
                    // стоящей на базе бригадой читается как поломка — ровно та
                    // же, из-за которой рядом живёт `resting`.
                    // Одно выражение на все вылазки — по делу отряда (§12.529, §12.530).
                    phase: match m.gone {
                        true => field_phase(&m.field).map_or("", |p| p.tag()),
                        false => "",
                    },
                    // Где отряд на карте (§12.292): доля пути от базы к месту.
                    way: match m.gone {
                        true => way(m, len, home),
                        false => 0,
                    },
                    // Докуда сделана работа (§12.397).
                    work: match m.gone {
                        true => crate::missions::field_done(m),
                        false => 0,
                    },
                    // Ждать отряд может только на базе: за шлюзом не спят.
                    resting: mine().any(|&(.., resting, _, _, _)| resting),
                    strength: out.strength,
                    danger,
                    danger_base: base,
                    // Проводник — кот с лучшей ступенью; ничью решает `id`,
                    // потому что порядок обхода ECS недетерминирован (§11).
                    // Ничью решает сырая реакция, потом `id` — то же правило,
                    // что у `node_guide` (§12.70).
                    guide: hands()
                        .filter(|&&(.., g, _, _)| g > 0 && g == guide)
                        .map(|(_, id, .., raw, _)| (-raw, id.clone()))
                        .min()
                        .map(|(_, id)| id)
                        .unwrap_or_default(),
                    share: out.share,
                    failed: out.failed,
                    patron: rule.and_then(|r| r.patron).map_or(-1, |f| f as i32),
                    against: rule.and_then(|r| r.against).map_or(-1, |f| f as i32),
                    // Той же долей, что и добыча: прогноз и результат — одно
                    // выражение, иначе игрок увидит одно, а получит другое.
                    standing: rule.map_or(0, |r| r.standing) * out.share / 100,
                    // Вылазка за своим возвращает не добычу, а кота, и панель
                    // обязана говорить об этом иначе: «добыча 50 %» под именем
                    // спасательной вылазки читается как «половина кота» (§12.40).
                    rescue: rule.is_some_and(|r| r.rescue),
                    solo: m.solo && m.crew.is_none(),
                    joined: m.joined.clone(),
                    comms,
                    manned: manned.iter().any(|(key, ..)| *key == m.key()),
                    operator: manned
                        .iter()
                        .find(|(key, ..)| *key == m.key())
                        .map(|(_, id, _)| id.clone())
                        .unwrap_or_default(),
                    boost: road_boost(
                        manned
                            .iter()
                            .filter(|(key, ..)| *key == m.key())
                            .map(|(.., gain)| gain)
                            .sum(),
                    ),
                    trails: traits.road_cut,
                    samples: traits.work_toll,
                    gather: rule.map_or(100, |r| crate::missions::gather(traits, r.squad_max)),
                    // Отработали — место уже убыло, и итог это выплаченное.
                    fame: rule.map_or(0, |r| match m.verdict {
                        Some(_) => m.fame,
                        None => {
                            let items = self.world.resource::<ItemRules>();
                            let portion = self.mission_portion(m, r);
                            crate::missions::order_fame(items, traits, r, &portion) * out.share
                                / 100
                        }
                    }),
                    fame_paid: m.fame,
                    loot: rule.map_or_else(Vec::new, |r| {
                        let items = self.world.resource::<ItemRules>();
                        // Отработали — порция уже взята с места (§12.546), и
                        // добыча это сама ноша: доля в ней сосчитана.
                        if m.verdict.is_some() {
                            return m.field.carried.clone();
                        }
                        self.mission_portion(m, r)
                            .into_iter()
                            .map(|(i, n)| {
                                (
                                    i,
                                    crate::missions::loot_count(items, traits, i, n, r.squad_max),
                                )
                            })
                            .collect()
                    }),
                });
            }
        }

        let raids: Vec<RaidSnap> = {
            let count = self.world.resource::<MissionRules>().0.len();
            (0..count).map(|def| self.raid_gates(def)).collect()
        };

        // Карта внешнего мира (§12.198). Прогноз считает ядро — тем же
        // `next_step`, каким шагает система роста: посчитай его вид, и карта
        // однажды пообещает одно, а очаг сядет в другое место (инвариант 14).
        let sites: Vec<SiteSnap> = {
            let rules = self.world.resource::<SiteRules>();
            let brules = self.world.resource::<BlightRules>();
            let blights = self.world.resource::<Blights>();
            let met = self.world.resource::<SitesMet>();
            rules
                .0
                .iter()
                .enumerate()
                .map(|(i, r)| {
                    let blight = blights.at(r.at);
                    let step = site_step(brules, rules, blights, i);
                    SiteSnap {
                        met: met.met(i),
                        code: spot_code(r.at),
                        blight: blight.map(|b| b.def),
                        stage: blight.map_or(0, |b| b.stage),
                        top: blight.map_or(0, |b| brules.top_stage(b.def)),
                        root: blight.is_some_and(|b| b.is_root(r.at)),
                        step: match step.as_ref().map(|(s, _)| s) {
                            Some(Step::Grow(_)) => "grow".into(),
                            Some(Step::Spread { hits, .. }) if hits.is_empty() => "creep".into(),
                            Some(Step::Spread { .. }) => "spread".into(),
                            Some(Step::Held) => "held".into(),
                            None => String::new(),
                        },
                        step_in: step.as_ref().map_or(0, |(_, t)| *t),
                        step_path: match &step {
                            Some((Step::Spread { from, to, .. }, _)) => vec![*from, *to],
                            _ => Vec::new(),
                        },
                        step_to: match step {
                            Some((Step::Spread { hits, .. }, _)) => hits,
                            _ => Vec::new(),
                        },
                        ward: blights.ward_at(r.at),
                    }
                })
                .collect()
        };
        // Заражённые гексы подробно (§12.495): что ни красное, то цель.
        let blight_cells: Vec<CellSnap> = {
            let blights = self.world.resource::<Blights>();
            let home = self.world.resource::<SiteRules>().1;
            let roots: Vec<(Hex, Vec<Hex>)> = blights
                .roots()
                .into_iter()
                .map(|r| (r, crate::sites::rooted(blights, r)))
                .collect();
            blights
                .cells
                .iter()
                .filter(|(at, _)| **at != home)
                .map(|(&at, b)| CellSnap {
                    at,
                    code: spot_code(at),
                    blight: b.def,
                    stage: b.stage,
                    root: b.is_root(at),
                    from: b.root,
                    cut: !roots
                        .iter()
                        .any(|(r, part)| *r == b.root && part.contains(&at)),
                })
                .collect()
        };

        // Логова (§12.552): о нераскрытом — только место и как давно видели.
        let (lairs, lair_lull) = {
            let rules = self.world.resource::<LairRules>();
            let lairs = self.world.resource::<Lairs>();
            let blights = self.world.resource::<Blights>();
            let snaps: Vec<LairSnap> = lairs
                .cells
                .iter()
                .map(|l| {
                    let step = lair_step_in(rules, lairs, blights, l).filter(|_| l.known);
                    LairSnap {
                        at: l.at,
                        code: spot_code(l.at),
                        known: l.known,
                        by: match l.by {
                            None => "",
                            Some(Found::Squad) => "squad",
                            Some(Found::Patron) => "patron",
                            Some(Found::Grown) => "grown",
                        },
                        rank: if l.known { l.rank } else { 0 },
                        seen: tick.saturating_sub(l.since),
                        held: blights.at(l.at).is_some(),
                        step: match step {
                            None => "",
                            Some(_) if l.rank < rules.top() => "grow",
                            Some(_) => "send",
                        },
                        step_in: step.unwrap_or(0),
                        route: crate::hex::hex_line(self.world.resource::<SiteRules>().1, l.at),
                    }
                })
                .collect();
            (snaps, lairs.lull)
        };

        let fame = self.world.resource::<Fame>().0;
        // Репутация уходит наружу целиком, в порядке палитры: чего не видно,
        // того для игрока нет, а решение о стороне обязано быть читаемым.
        let standing: Vec<i32> = (0..self.factions.len())
            .map(|f| self.world.resource::<Standing>().value_of(f))
            .collect();
        // Знакомство с фракцией (§12.214) — **из журнала вылазок**, а не из
        // самой репутации: та знаковая и умеет вернуться в ноль, а знакомство
        // закрываться не умеет (тот же довод, что у `Seen`, §12.131). Журнал
        // пишется там же, где двигается репутация (§12.43), значит это одно и
        // то же событие, и второго флага заводить не на чем.
        let factions_met: Vec<bool> = {
            let done = self.world.resource::<Raids>();
            let begun = self.world.resource::<Reserves>();
            let rules = self.world.resource::<MissionRules>();
            (0..self.factions.len())
                .map(|f| faction_is_met(rules, done, begun, f))
                .collect()
        };
        let money = self.world.resource::<Money>().0;
        // Счёт заведён — значит продажа хоть раз состоялась (§12.44, §12.214).
        // Меряем журналом, а не самим счётом: потративший всё не должен
        // возвращаться к «котоденег в этой игре не бывает».
        let money_seen = self.world.resource::<Earned>().0 > 0;
        let abilities_on = {
            let on = self.abilities_active();
            (0..self.abilities.len().min(64))
                .filter(|&i| on & (1 << i) != 0)
                .collect()
        };
        let deals: Vec<DealSnap> = {
            let mut q = self.world.query::<&Deal>();
            let mut out: Vec<DealSnap> = q
                .iter(&self.world)
                .map(|d| DealSnap {
                    faction: d.faction,
                    item: d.item,
                    count: d.count,
                    unit: d.unit,
                    buying: d.buying,
                    left: d.left,
                    delivered: d.delivered,
                    x: d.cell.0,
                    y: d.cell.1,
                })
                .collect();
            // По клетке, а не по обходу ECS: тот порядок зависит от истории
            // вставок, и закрывшаяся сделка переставляла соседние карточки под
            // курсором игрока. Правило то же, по которому сортируются кучи и
            // места в раздатчиках (инвариант 9), — «места по клетке», row-major.
            out.sort_by_key(|d| (d.y, d.x));
            out
        };
        // Наборы ящиков едут как есть: ресурс уже отсортирован по клетке, и
        // второй порядок наружу заводить не на чем (§12.195).
        let bins: Vec<BinSnap> = self
            .world
            .resource::<Bins>()
            .0
            .iter()
            .map(|(x, y, items)| BinSnap {
                x: *x,
                y: *y,
                accepts: items.clone(),
            })
            .collect();
        // Классы у мест учителя (§12.287): парты того же объекта, кто учит,
        // сколько сидит и во что это встаёт учителю. Тем же `class_sizes` и
        // `class_load`, какими считает `tire`, — иначе «устаёт ×2» в панели
        // разошлось бы с тем, что учитель тратит на деле.
        let classes: Vec<ClassSnap> = {
            let owners = self.owners();
            let mut q = self
                .world
                .query::<(&UnitId, &Position, &Study, Option<&Path>)>();
            let studies: Vec<(String, (i32, i32), bool, bool)> = q
                .iter(&self.world)
                .map(|(id, p, s, path)| {
                    let here = path.is_none() && (p.x, p.y) == s.spot;
                    (id.0.clone(), s.spot, s.teacher, here)
                })
                .collect();
            let seated: Vec<(i32, i32)> = studies
                .iter()
                .filter(|(_, _, teacher, here)| !teacher && *here)
                .map(|(_, spot, ..)| *spot)
                .collect();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let needs = self.world.resource::<NeedRules>();
            let sizes = class_sizes(map, tiles, &owners, &seated);
            let mut out = Vec::new();
            for y in 0..map.height {
                for x in 0..map.width {
                    if !tiles.is_lectern(map.tile_at(x, y)) {
                        continue;
                    }
                    let pupils = sizes
                        .iter()
                        .find(|(at, _)| *at == (x, y))
                        .map_or(0, |&(_, n)| n);
                    let teacher = studies
                        .iter()
                        .find(|(_, spot, teacher, here)| *teacher && *here && *spot == (x, y))
                        .map(|(id, ..)| id.clone());
                    out.push(ClassSnap {
                        x,
                        y,
                        seats: seats_at(map, tiles, &owners, (x, y), TileRules::is_desk),
                        load: if teacher.is_some() {
                            class_load(needs, pupils)
                        } else {
                            100
                        },
                        teacher,
                        pupils,
                    });
                }
            }
            out
        };
        // Курсы считаются тем же `quote`, которым посчитается заказ, — двух
        // арифметик цены быть не должно (§12.44).
        let prices: Vec<PriceSnap> = {
            let tick = self.world.resource::<SimTime>().tick;
            let factions = self.world.resource::<FactionRules>();
            let standing = self.world.resource::<Standing>();
            let fame = self.world.resource::<Fame>();
            let mut out = Vec::new();
            for (f, rule) in factions.0.iter().enumerate() {
                let ahead = crate::trade::phase_left(rule, tick);
                for (item, _) in &rule.prices {
                    let at = |t: u64, buying: bool| {
                        crate::trade::quote(factions, standing, f, *item, t, buying).unwrap_or(0)
                    };
                    let next_tick = tick + ahead.unwrap_or(0);
                    // Прошлая фаза — **шагом вперёд, а не назад** (§12.100):
                    // назад тик уходит в минус на первых сутках партии, а
                    // расписание кольцевое, и «на длину цикла минус одна фаза
                    // вперёд» — это тот же индекс, что «на одну назад».
                    // Длина цикла своя у каждого предмета: `quote` берёт её из
                    // его же списка фаз.
                    let phases = rule
                        .price_of(*item)
                        .map_or(1, |line| line.phases.len().max(1));
                    // Ворота считает то же выражение, что и фасад: разойдись
                    // они, витрина показала бы живой кнопку, которую
                    // `Sim::trade` отклонит (инвариант 14).
                    let gates = crate::trade::offer_gates(factions, fame, standing, f, *item);
                    let prev_tick = tick + rule.period * (phases as u64 - 1);
                    out.push(PriceSnap {
                        faction: f,
                        item: *item,
                        buy: at(tick, true),
                        sell: at(tick, false),
                        next_buy: at(next_tick, true),
                        next_sell: at(next_tick, false),
                        next_in: ahead.unwrap_or(0),
                        prev_buy: at(prev_tick, true),
                        prev_sell: at(prev_tick, false),
                        unlocked: gates.as_ref().is_none_or(|g| g.unlocked),
                        welcome: gates.as_ref().is_none_or(|g| g.welcome),
                    });
                }
            }
            out
        };
        // Правила автопродажи: по одному на предмет, и покупатель — поле
        // правила (§12.88). Отдельным списком, а не полем в строке курса: строк
        // у предмета столько, сколько сторон им торгует, а правило одно.
        let sales: Vec<SaleSnap> = self
            .world
            .resource::<Selling>()
            .0
            .iter()
            .map(|&(item, dest, keep)| SaleSnap {
                item,
                // Адресат правила: сторона или разбор (§12.115). Наружу едет
                // тем же способом, каким лежит в снимке партии, — `None` и есть
                // «в мастерскую», а не «покупатель неизвестен».
                faction: match dest {
                    Surplus::Sell(faction) => Some(faction),
                    Surplus::Salvage => None,
                },
                keep,
            })
            .collect();
        // Закладки игрока (§12.100). Порядок держит ядро — оба списка
        // отсортированы по предмету, — потому что от него зависит порядок строк
        // на экране, а обход ECS недетерминирован (§11).
        let favorites: Vec<usize> = self.world.resource::<Favorites>().0.clone();
        let hidden: Vec<usize> = self.world.resource::<Hidden>().0.clone();
        let tickers: Vec<TickerSnap> = self
            .world
            .resource::<Tickers>()
            .0
            .iter()
            .map(|&(item, faction)| TickerSnap { item, faction })
            .collect();
        // Постов **сколько есть**, а свободен ли хоть один — считает ядро
        // (§12.26): «сделок меньше, чем постов» второй раз в JS однажды
        // разойдётся с `trade`, и игрок увидит кнопку, которую фасад отклонит.
        let posts = self.trade_posts() as i32;
        // Свободна ли ячейка — считает ядро тем же выражением, которым это
        // решит `trade` (§12.68): «сделок меньше, чем постов» в JS разошлось бы
        // с фасадом на первой же неубранной куче, и игрок увидел бы живую
        // кнопку, которую фасад отклоняет молча.
        let post_free = self.free_post_cell().is_some();
        // Открыта ли автоматика (§12.93) — тем же выражением, которым это решают
        // сами команды: три почти одинаковых поля напрашиваются на путаницу,
        // поэтому считает их одно место, общее со тестами (как `raid_gates`).
        let auto_open = self.auto_gates_open();
        // Предел одной сделки — контейнер той ячейки, которую займёт заявка
        // (§12.90). Считает ядро тем же выражением, что и `trade`: разойдись
        // они, и Shift на кнопке обещал бы объём, который фасад отклоняет.
        let post_lot = self.post_lot();
        // У раций наружу едет только счёт: с §12.152 они не держат ни слота, ни
        // состава, и поузловых ворот у них не осталось.
        let relays = self.relay_cells().len() as i32;
        // Отряды и двери (§12.279): места брифинга держат слоты, шлюзы — выход.
        // Без любого из двух вылазки нет, и причину обязано назвать ядро (§12.53).
        let musters = {
            let owners = self.owners();
            node_count(
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
                &owners,
            ) as i32
        };
        let exits = self.exit_cells_of().len() as i32;
        let exit_open = self.exit_open();
        let home_met = self.home_met();
        let ruins_mute = self.ruins_mute();
        let cells_far = self.cells_far();
        // Отряды поимённо: с §12.152 у каждого гаража свой состав, и панель
        // обязана называть его словом — иначе кнопка вылазки берёт отряд ниоткуда.
        let nodes: Vec<NodeSnap> = {
            let plan = self.outfit_plan();
            let keys = self.squad_keys();
            let labels = self.squad_labels();
            keys.into_iter()
                .zip(labels)
                .map(|((x, y), name)| {
                    let named = name != squad_label(y as usize, "");
                    self.node_snap(x, y, name, named, &plan)
                })
                .collect()
        };
        let tables = self.node_count();
        let tables_busy = self.tables_busy();
        // «Пошарить рядом» и «Окрестности» (§12.349).
        let nearby = self.nearby_snaps();
        let free_ids = self.free_cats();
        let outskirts = self.outskirts_snap();
        let combo = self.combo_snap();
        let rules_out = self.rule_snaps();
        let go = self.go_snap();
        let mut recruits = Vec::new();
        {
            let rules = self.world.resource::<RecruitRules>().0.clone();
            let hired: Vec<String> = {
                let mut q = self.world.query::<&UnitId>();
                q.iter(&self.world).map(|u| u.0.clone()).collect()
            };
            for (def, rule) in rules.iter().enumerate() {
                // Тем же `on_base`, что стоит в шапке, — второй арифметики
                // «сколько у базы есть» не заводим.
                let short: Vec<NeedSnap> = rule
                    .cost
                    .iter()
                    .filter_map(|&(item, need)| {
                        let have = stock.get(item).map_or(0, |s| s.on_base);
                        (have < need).then_some(NeedSnap {
                            item,
                            left: need - have,
                        })
                    })
                    .collect();
                recruits.push(RecruitSnap {
                    hired: hired.contains(&rule.id),
                    unlocked: fame >= rule.requires,
                    welcome: self.world.resource::<Standing>().covers(&rule.needs),
                    met: self.world.resource::<RecruitsMet>().met(def),
                    affordable: self.storage_covers(&rule.cost),
                    tidy: short.is_empty(),
                    short,
                });
            }
        }

        // Есть ли **сейчас на базе** кот с допуском каждой темы (§12.135).
        // Считается до обхода тем, потому что запрос по миру, а не по теме.
        let home_science: Vec<usize> = {
            let rules = self.world.resource::<ResearchRules>().0.clone();
            rules
                .iter()
                .enumerate()
                .filter(|(_, r)| self.has_scientist_home(r.level))
                .map(|(def, _)| def)
                .collect()
        };
        let mut research = Vec::new();
        {
            let owners = self.owners();
            let mut q = self.world.query::<&Research>();
            let names: Vec<(Entity, String)> = {
                let mut cats = self.world.query::<(Entity, &UnitId)>();
                cats.iter(&self.world)
                    .map(|(e, u)| (e, u.0.clone()))
                    .collect()
            };
            let rules = self.world.resource::<ResearchRules>();
            for topic in q.iter(&self.world) {
                let need = topic_missing(rules, topic);
                research.push(ResearchSnap {
                    def: topic.def,
                    progress: topic.progress,
                    total: rules.0.get(topic.def).map_or(0, |r| r.work),
                    // Кто над темой работает — **первый по списку**, и рядом
                    // сколько их всего (§12.163): в строку панели помещается
                    // имя, а «сколько мест занято» это другой вопрос.
                    unit: topic
                        .assignees
                        .first()
                        .and_then(|&e| names.iter().find(|&&(cat, _)| cat == e))
                        .map(|(_, id)| id.clone())
                        .unwrap_or_default(),
                    crew: topic.assignees.len() as i32,
                    seats: seats_at(
                        self.world.resource::<BaseMap>(),
                        self.world.resource::<TileRules>(),
                        &owners,
                        topic.cell,
                        TileRules::is_lab,
                    )
                    .len() as i32,
                    x: topic.cell.0,
                    y: topic.cell.1,
                    home: home_science.contains(&topic.def),
                    owed: need
                        .into_iter()
                        .map(|(item, left)| NeedSnap { item, left })
                        .collect(),
                });
            }
        }
        // Порядок — **по клетке** (§12.132): обход ECS зависит от истории
        // вставок (§11), и до §12.132 это скрывала единственность темы. Без
        // сортировки карточки тем переставлялись бы под курсором.
        research.sort_by_key(|r| (r.y, r.x));

        let techs = self.world.resource::<Techs>().0.clone();
        // Ворота палитры считает ядро и везёт готовым ответом (§12.210): трое
        // ворот у тайла, и второй их экземпляр в JS однажды покажет кнопку,
        // которую фасад отклонит.
        let tiles_open: Vec<bool> = (0..self.world.resource::<TileRules>().0.len())
            .map(|def| self.tile_is_open(def))
            .collect();
        // Видимость снаряжения и доменов (§12.268, §12.196) — отдельно от тегов
        // отказа: те отвечают «почему нельзя», эти — «есть ли это у игрока».
        let gear_open: Vec<bool> = {
            let items = self.world.resource::<ItemRules>();
            let techs = self.world.resource::<Techs>();
            let seen = self.world.resource::<Seen>();
            (0..items.0.len())
                .map(|i| crate::gear::outfit_known(items, techs, seen, i))
                .collect()
        };
        let skills_open: Vec<bool> = {
            let rules = self.world.resource::<SkillRules>();
            let tiles = self.world.resource::<TileRules>();
            let map = self.world.resource::<BaseMap>();
            (0..rules.0.len())
                .map(|k| {
                    rules.taught_cap(k) > 0
                        && (0..tiles.0.len()).any(|t| {
                            tiles.teaches(t as i16, k)
                                && (tiles_open[t] || map.was_erected(t as i16))
                        })
                })
                .collect()
        };
        // Журнал застройки (§12.220) наружу: дверь «Наука» и статья о науке ждут
        // первой достроенной лаборатории — монотонно, снос её не прячет.
        let tiles_built: Vec<bool> = {
            let map = self.world.resource::<BaseMap>();
            (0..self.world.resource::<TileRules>().0.len())
                .map(|def| map.was_erected(def as i16))
                .collect()
        };
        let structures_open: Vec<bool> = (0..self.world.resource::<StructureRules>().0.len())
            .map(|def| self.structure_is_open(def))
            .collect();
        let has_lab = self.has_lab();
        // Свободная ячейка — **тем же выражением, что и заявка** (§12.132):
        // «есть лаборатория» и «есть свободная» это два разных отказа, и
        // второй экземпляр этой арифметики в JS однажды показал бы живую
        // кнопку, которую фасад отклоняет (инвариант 14).
        let lab_free = self.free_lab_cell().is_some();
        let running: Vec<usize> = {
            let mut q = self.world.query::<&Research>();
            q.iter(&self.world).map(|t| t.def).collect()
        };
        let mut topics = Vec::new();
        {
            let rules = self.world.resource::<ResearchRules>().0.clone();
            for (def, rule) in rules.iter().enumerate() {
                let known = self.world.resource::<Techs>().knows(&rule.id);
                let unlocked = self.world.resource::<Techs>().covers(&rule.requires);
                // Образец — ворота по **шкале `Seen`** (§12.131, §12.133), а не
                // по складу: тема открыта и ждёт, пока его привезут.
                let sighted = {
                    let seen = self.world.resource::<Seen>();
                    rule.specimen.iter().all(|&(item, _)| seen.saw(item))
                };
                topics.push(TopicSnap {
                    known,
                    unlocked,
                    affordable: self.storage_covers(&rule.cost),
                    staffed: self.has_scientist(rule.level),
                    lab: has_lab,
                    lab_free,
                    busy: running.contains(&def),
                    sighted,
                    mastered: self.topic_mastered(def),
                    // Тем же выражением, что и `affordable` (§12.139): образец
                    // берут со складской кучи, значит спрашивать надо склад.
                    stocked: self.storage_covers(&rule.specimen),
                    specimen: rule.specimen.iter().map(|&(item, _)| item).collect(),
                    bring: if known || !unlocked || sighted {
                        None
                    } else {
                        self.raid_bringing(&rule.specimen)
                    },
                });
            }
        }

        let mut crafting = Vec::new();
        {
            let mut q = self.world.query::<&Craft>();
            let names: Vec<(Entity, String)> = {
                let mut cats = self.world.query::<(Entity, &UnitId)>();
                cats.iter(&self.world)
                    .map(|(e, u)| (e, u.0.clone()))
                    .collect()
            };
            let rules = self.world.resource::<CraftRules>();
            for order in q.iter(&self.world) {
                crafting.push(CraftSnap {
                    def: order.def,
                    left: order.left,
                    progress: order.progress,
                    total: rules.0.get(order.def).map_or(0, |r| r.work),
                    supplied: craft_supplied(rules, order),
                    delivered: order.delivered.iter().map(|&(_, n)| n).sum(),
                    need: rules.0.get(order.def).map_or(0, |r| {
                        r.cost.iter().map(|&(_, per)| per * order.left.max(0)).sum()
                    }) + order.delivered.iter().map(|&(_, n)| n).sum::<i32>(),
                    // Та же недостача, но по типам (§12.128): её читает число
                    // «расписано» в строке склада, и считается она тем же
                    // выражением, каким подвоз решает, что нести.
                    owed: craft_missing(rules, order)
                        .into_iter()
                        .map(|(item, left)| NeedSnap { item, left })
                        .collect(),
                    // Ячейка, в которой стоит заказ. С §12.96 она у него есть
                    // всегда — заказ рождается в станке, а не ищет его, — и
                    // заглушки `-1` больше нет. Едет наружу по той же причине,
                    // что и шлюз миссии: мастерских несколько, и панель клетки
                    // обязана отличать занятую от свободной, а с §12.96 ещё и
                    // держит единственную кнопку «Отменить» (§12.95).
                    x: order.cell.0,
                    y: order.cell.1,
                    auto: order.auto,
                    unit: order
                        .assignee
                        .and_then(|e| names.iter().find(|&&(cat, _)| cat == e))
                        .map(|(_, id)| id.clone())
                        .unwrap_or_default(),
                });
            }
        }
        // Порядок обхода сущностей ECS зависит от истории вставок и
        // недетерминирован (§11): без сортировки список заказов в панели
        // перетасовывался бы сам собой, а у мира из снимка порядок был бы свой.
        // Ключ — **клетка**, как у сделок (§12.81): рецепт заказы больше не
        // различает (§12.96), а закрывшийся сосед переставлял бы строки под
        // курсором игрока.
        crafting.sort_by_key(|c| (c.y, c.x));

        let shops = self.shops();
        // Есть ли на базе хоть одна клетка с ёмкостью (§12.215). Считаем по
        // карте, как `shops` и `posts`: «склада нет» и «склад пуст» — разные
        // ответы, и путать их нельзя.
        let stores = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            map.cells
                .iter()
                .filter(|&&t| tiles.capacity_of(t) > 0)
                .count() as i32
        };
        let shop_spare = self.spare_shop_cell().is_some();
        // Для слова «ждёт: …» у порога (§12.239) — те же числа, какими решает
        // `plan_craft`: добро базы с лапами за вычетом обещанного покупателю
        // (есть ли недостача) и `craft_free` (есть ли чем её оплатить).
        let free = self.craft_free_now();
        let have = {
            let mut piles = self.world.query::<&Stack>();
            let mut loads = self.world.query::<&Carrying>();
            crate::hauling::on_base_counts(piles.iter(&self.world), loads.iter(&self.world))
        };
        let owed = self.owed_for_sale();
        let ordered: Vec<(usize, i32)> = {
            let mut q = self.world.query::<&Craft>();
            q.iter(&self.world).map(|o| (o.def, o.left)).collect()
        };
        let mut recipes = Vec::new();
        {
            let rules = self.world.resource::<CraftRules>().0.clone();
            let running: Vec<usize> = crafting.iter().map(|c| c.def).collect();
            for (def, rule) in rules.iter().enumerate() {
                let min = self.world.resource::<Stocking>().min_of(def);
                let waits = if min > 0 {
                    let want = crate::crafting::pieces_needed(rule, &have, &owed, min);
                    let placed: i32 = ordered
                        .iter()
                        .filter(|&&(d, _)| d == def)
                        .map(|&(_, n)| n)
                        .sum();
                    if want > placed && crate::crafting::pieces_affordable(&free, &rule.cost) == 0 {
                        crate::crafting::lacking(&free, &rule.cost)
                    } else {
                        Vec::new()
                    }
                } else {
                    Vec::new()
                };
                recipes.push(RecipeSnap {
                    waits,
                    unlocked: self.world.resource::<Techs>().covers(&rule.requires),
                    // Есть ли куда поставить заказ: станок, свободный или
                    // отбираемый у правила (§12.97), **или** уже размеченный
                    // заказ на этот рецепт — тогда заявка добавит штук и станка
                    // не займёт (§12.55). Считает это `spare_shop_cell`, то же
                    // выражение, которым отвечает `start_craft`.
                    shop: shop_spare || running.contains(&def),
                    // Разбор ждать не умеет (§12.114d): сколько трофеев есть,
                    // столько и разберут. Второго экземпляра этой арифметики в
                    // виде быть не должно — он показал бы живой кнопку,
                    // которую фасад отклонит.
                    // Считается **у любого рецепта** (§12.129): ворота теперь
                    // общие, и кнопка «Произвести» гасится тем же числом, каким
                    // режется заявка.
                    room: self.craft_room(&rule.cost),
                });
            }
        }

        // Пороги автопроизводства — длиной ровно в палитру рецептов: ресурс
        // растёт под тот рецепт, которому порог задали, и короче палитры, пока
        // остальные нули (§12.65).
        let stocking = {
            let rule = self.world.resource::<Stocking>();
            (0..self.recipes.len()).map(|d| rule.min_of(d)).collect()
        };

        // Записка. Что игрок знает о будущем — решает ядро: до `reveal` детали
        // в снапшот просто не кладутся (§4.6, §12.28).
        let mut notes = Vec::new();
        {
            let rules = self.world.resource::<TimelineRules>().0.clone();
            for (def, rule) in rules.iter().enumerate() {
                let happened = self.world.resource::<Chronicle>().happened(def);
                let open = revealed(rule, tick);
                let ready = open && ready_for(rule, self.world.resource::<Techs>());
                notes.push(NoteSnap {
                    def,
                    label: self.timeline[def].label.clone(),
                    at: rule.at,
                    left: rule.at as i64 - tick as i64,
                    hint: self.timeline[def].hint.clone(),
                    revealed: open,
                    detail: if open {
                        self.timeline[def].detail.clone()
                    } else {
                        String::new()
                    },
                    requires: if open {
                        rule.requires.clone()
                    } else {
                        Vec::new()
                    },
                    ready,
                    done: happened.is_some(),
                    succeeded: happened.is_some_and(|h| h.ready),
                });
            }
        }

        let goals_required = self.world.resource::<GoalRules>().required();
        let mode = match *self.world.resource::<GameMode>() {
            GameMode::Challenge => "challenge",
            GameMode::Free => "free",
        };
        // Лента едет целиком: она ограничена `NEWS_MAX`, а какая новость ещё
        // свежая — решает вид по `tick` и `news` из `meta` (§12.120).
        let news: Vec<NewsSnap> = self
            .world
            .resource::<News>()
            .feed
            .iter()
            .map(|n| NewsSnap {
                kind: match n.kind {
                    NewsKind::Raid => "raid",
                    NewsKind::Recruit => "recruit",
                    NewsKind::Topic => "topic",
                    NewsKind::Recipe => "recipe",
                    NewsKind::Tile => "tile",
                    NewsKind::Item => "item",
                    NewsKind::Rule => "rule",
                    NewsKind::Lair => "lair",
                    NewsKind::LairFound => "lair_found",
                },
                def: n.def,
                opened: n.opened,
                at: n.at,
            })
            .collect();
        let goals = self.goals();

        serde_wasm_bindgen::to_value(&Snapshot {
            tick,
            entities,
            blueprints,
            stacks,
            stock,
            missions,
            raids,
            relays,
            radio_ready: self.useful_radio(),
            musters,
            exits,
            exit_open,
            home_met,
            prologue_end: self.prologue_end(),
            rubble_met: self.rubble_met(),
            ruins_mute,
            cells_far,
            watch: self.watch(),
            nodes,
            tables,
            tables_busy,
            nearby,
            free: free_ids,
            outskirts,
            combo,
            rules: rules_out,
            go,
            sites,
            blight_area: crate::sites::blight_area(self.world.resource::<Blights>()),
            blight_cells,
            lairs,
            lair_lull,
            fame,
            standing,
            factions_met,
            money,
            money_seen,
            abilities_on,
            deals,
            bins,
            classes,
            prices,
            sales,
            favorites,
            hidden,
            tickers,
            posts,
            post_free,
            post_lot,
            shops: shops as i32,
            stores,
            auto_sales: auto_open.0,
            auto_crafting: auto_open.1,
            auto_raids: auto_open.2,
            auto_study: auto_open.3,
            auto_tidy_open: auto_open.4,
            auto_tidy: self.world.resource::<AutoTidy>().0,
            recruits,
            research,
            topics,
            crafting,
            recipes,
            stocking,
            techs,
            gear_open,
            skills_open,
            tiles_open,
            tiles_built,
            structures_open,
            notes,
            goals,
            goals_required,
            mode,
            news,
        })
        .map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

/// Клетка площадки под работой кота для снимка (`EntitySnap::work_*`):
/// `(-1, -1)`, пока кот не дошёл или работы у него нет.
pub(crate) fn work_cell(
    assignment: Option<&Assignment>,
    sites: &std::collections::HashMap<Entity, (i32, i32, bool)>,
    moving: bool,
) -> (i32, i32) {
    match assignment.and_then(|a| sites.get(&a.0)) {
        Some(&(x, y, _)) if !moving => (x, y),
        _ => (-1, -1),
    }
}

/// Индексы поднятых битов маски — возможности отряда наружу (§12.260).
pub(super) fn bits(mask: u64) -> Vec<usize> {
    (0..64).filter(|&i| mask & (1 << i) != 0).collect()
}
