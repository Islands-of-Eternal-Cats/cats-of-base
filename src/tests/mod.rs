//! Тесты ядра. Гоняют ту же цепочку систем (`build_schedule`), что и боевая
//! симуляция, поэтому проверяют реальные взаимодействия, а не их копию.
//!
//! Баги здесь живут во взаимодействии систем и ECS-фильтров, а не в отдельных
//! функциях, поэтому механику покрываем прогоном полной цепочки (`tick_n`),
//! а не юнит-тестом функции. Мир собирается из ASCII-схем (`sim_from`), минуя
//! YAML; общие хелперы — в этом файле, сами тесты разложены по механикам.

mod actions;
mod addons;
mod bins;
mod blights;
mod by_eye;
mod captivity;
mod chain;
mod combined;
mod crafting;
mod crowd;
mod demolition;
mod factions;
mod fame;
mod field;
mod food;
mod gear;
mod goals;
mod ground;
mod hand;
mod haul;
mod hauling;
mod health;
mod items;
mod jobs;
mod lairs;
mod layers;
mod meters;
mod missions;
mod muster;
mod nearby;
mod needs;
mod news;
mod opening;
mod orders;
mod pace;
mod pack;
mod panel;
mod paths;
mod places;
mod probe;
mod prologue;
mod record;
mod refusals;
mod relay;
mod repeat;
mod research;
mod reserve;
mod roles;
mod sampling;
mod save;
mod seen;
mod self_study;
mod sites;
mod skills;
mod stats;
mod structures;
mod study;
mod targets;
mod tasks;
mod teams;
mod tech_tree;
mod terrain;
mod things;
mod tidying;
mod timeline;
mod trade;
mod tuning;
mod tutoring;
mod veins;
mod voids;
mod watch;
mod wiki;
mod workers;

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::{BaseMap, DIRS};
use crate::movement::{Busy, is_stuck};
use std::collections::BTreeMap;

use crate::hex::Hex;
use crate::ruleset::{ItemDef, TileDef};
use crate::schedule::build_schedule;
use crate::sim::Sim;
use crate::sites::{Step, aim_of};
use crate::timeline::{ready_for, revealed};

/// Тиков на один тайл при нулевом навыке. Работа считается в очках (§12.17),
/// но тесты меряют время тиками, поэтому пересчёт держим здесь.
const BUILD_TICKS: usize = 12;

/// Строки ASCII-схемы из файла `src/test_maps/*.map` (через `include_str!`
/// на вызывающей стороне) — для схем, которые `rustfmt` иначе схлопывает
/// в одну строку и делает нечитаемыми.
fn rows_from(text: &'static str) -> Vec<&'static str> {
    text.lines().filter(|l| !l.is_empty()).collect()
}

/// Собирает `Sim` из ASCII-схемы, минуя YAML: `#` — пустота (непроходимо),
/// `.` — пол, любая другая буква — пол с котом под этим id.
///
/// Тайл схемы бесплатен и не склад (`TileRules` = нули): цена — это контент
/// рулсета, и тесты механик, не связанных с материалом, не должны о нём знать.
/// Тесты переноса задают свойства явно (`set_cost`, `set_capacity`).
///
/// Навыков в мире тоже нет (`SkillRules` пуст), и лапы у котов без предела:
/// работа идёт с базовой скоростью, а тесты навыков включают их сами
/// (`set_skill`, `set_carry`) — §12.17.
/// Боевая партия с прежним началом (§12.367): `open_base` поверх
/// `Sim::new`. Тесты механик, писанные под старое начало, собирают мир так.
fn opened(mut sim: Sim) -> Sim {
    sim.open_base();
    sim
}

fn sim_from(rows: &[&str]) -> Sim {
    let height = rows.len() as i32;
    let width = rows[0].len() as i32;
    let mut map = BaseMap::empty(width, height);
    let mut world = World::new();

    for (y, row) in rows.iter().enumerate() {
        assert_eq!(row.len() as i32, width, "строки схемы разной длины");
        for (x, ch) in row.chars().enumerate() {
            let (x, y) = (x as i32, y as i32);
            if ch == '#' {
                continue;
            }
            map.set(x, y, 0);
            if ch != '.' {
                // Дело схемному коту заводится пустым, с `joined: 0`: он
                // собирается мимо `spawn_cat`, а вылазки и учёба пишут в дело
                // через `Option`, и без записи промах был бы молчаливым.
                world.spawn((
                    UnitId(ch.to_string()),
                    Renderable {
                        sprite: "cat".to_string(),
                    },
                    Position { x, y },
                    Record::default(),
                ));
            }
        }
    }

    world.insert_resource(map);
    world.insert_resource(SimTime { tick: 0 });
    world.insert_resource(TileRules(vec![TileRule::default()]));
    world.insert_resource(AutoTidy(true));
    world.insert_resource(TidyTurn::default());
    world.insert_resource(AutoRest(true));
    world.insert_resource(Trace::default());
    world.insert_resource(SkillRules::default());
    // Ступеней у параметров нет: проводника в синтетической схеме не бывает, и
    // опасность вылазки никем не режется (§12.70) — ровно как без навыков
    // работа идёт с базовой скоростью. Включает их `set_stat_steps`.
    world.insert_resource(StatRules::default());
    world.insert_resource(NeedRules::default());
    world.insert_resource(PaceRules::default());
    world.insert_resource(FoodRules::default());
    world.insert_resource(MeterRules::default());
    world.insert_resource(ActionRules::default());
    world.insert_resource(DriftRules::default());
    world.insert_resource(HealthRules::default());
    world.insert_resource(MissionRules::default());
    world.insert_resource(RecruitRules::default());
    world.insert_resource(ResearchRules::default());
    world.insert_resource(CraftRules::default());
    // Порогов автопроизводства в схеме нет: правило — решение игрока, и в чужих
    // тестах `plan_craft` не заводит ничего (§12.65). Включает `set_stock`.
    world.insert_resource(Stocking::default());
    // Автовылазок тоже нет: узел ходит сам только по правилу игрока (§12.67).
    // Включает `set_duty`.
    world.insert_resource(AutoRaids::default());
    world.insert_resource(StandingFloors::default());
    world.insert_resource(Teams::default());
    // Наборов у ящиков нет: пустой список — это «все клетки принимают всё»
    // (§12.195), то есть поведение до ящиков. Набор заводит `set_bin`.
    world.insert_resource(Bins::default());
    // Ворот у автоматики в схеме нет (§12.93): `AutoRules` пуст, значит все три
    // правила доступны сразу. Так и должно быть — рулсета синтетический мир не
    // знает, а имена технологий живут только в нём.
    world.insert_resource(AutoRules::default());
    // И автопродажи: рынка в схеме нет вовсе, а правило — решение игрока
    // (§12.87). Включает `set_sale`, и только вместе с `set_prices`.
    world.insert_resource(Selling::default());
    // Закладок склада тоже нет (§12.100): ни избранного, ни тикеров — окно
    // «Склад» и лента на главном экране пусты, пока игрок сам ничего не
    // закрепил. Заводят их `set_favorite` и `set_ticker`.
    world.insert_resource(Favorites::default());
    world.insert_resource(Tickers::default());
    world.insert_resource(Hidden::default());
    // Шкала «что база видела» (§12.131) заводится всегда и пустой, как лента
    // новостей: это не контент, а память мира о случившемся, и наблюдатель
    // пишет в неё независимо от того, смотрит ли на неё хоть один экран.
    // Пустая она ровно один тик — `note_seen` отметит всё, что схема положила.
    world.insert_resource(Seen::default());
    world.insert_resource(RaidsMet::default());
    world.insert_resource(SitesMet::default());
    world.insert_resource(RecruitsMet::default());
    world.insert_resource(Mastery::default());
    world.insert_resource(Reached::default());
    world.insert_resource(RubbleMet::default());
    world.insert_resource(GameMode::default());
    world.insert_resource(PrologueRules::default());
    world.insert_resource(PrologueEnd::default());
    world.insert_resource(PerkRules::default());
    world.insert_resource(AbilityRules::default());
    // Лента новостей (§12.120) заводится всегда, как три журнала целей: она не
    // контент, а память мира о случившемся, и наблюдатель пишет в неё независимо
    // от того, смотрит ли на неё хоть один экран.
    world.insert_resource(News::default());
    world.insert_resource(Techs::default());
    world.insert_resource(TimelineRules::default());
    world.insert_resource(Chronicle::default());
    // Карты внешнего мира у схемы нет: участки и очаги — контент рулсета
    // (§12.198), ровно как фракции и рынок. Пустые `SiteRules` значат «заказы
    // живут списком», пустые `Blights` — «расти негде», и это поведение до
    // §12.198, на котором стоят все чужие тесты. Заводят карту `set_site` и
    // `set_blight`.
    world.insert_resource(SiteRules::default());
    world.insert_resource(FieldRules::default());
    world.insert_resource(BlightRules::default());
    world.insert_resource(Blights::default());
    // Мест тоже нет (§12.631); сид у схемы нулевой.
    world.insert_resource(PlaceRules::default());
    world.insert_resource(MapPlaces::default());
    world.insert_resource(Seed::default());
    world.insert_resource(Fame::default());
    // Фракций в схеме нет, как нет вылазок, навыков и голода: репутация — это
    // контент рулсета, и тесты чужих механик о ней не знают (§12.43). Заводит
    // её `set_faction`.
    world.insert_resource(FactionRules::default());
    world.insert_resource(Standing::default());
    // Денег у базы нет и торговать не с кем: внешний рынок — тоже контент
    // рулсета (§12.44). Заводят его `set_trade_post` и `set_prices`.
    world.insert_resource(Money::default());
    // Целей у схемы нет, как нет вылазок и рынка: цель — контент рулсета
    // (§12.58). Заводят её `set_goal` и `set_hidden_goal`. Три журнала при этом
    // заводятся пустыми всегда: они не контент, а память мира о совершённом, и
    // писать в них системы обязаны независимо от того, смотрит ли на них цель.
    world.insert_resource(GoalRules::default());
    world.insert_resource(Goals::default());
    world.insert_resource(GoalHolds::default());
    world.insert_resource(Raids::default());
    world.insert_resource(RaidTally::default());
    world.insert_resource(Reserves::default());
    world.insert_resource(Crafted::default());
    world.insert_resource(Earned::default());
    world.insert_resource(ItemRules::default());
    world.insert_resource(UnitRules::default());
    world.insert_resource(StructureRules::default());
    Sim {
        world,
        schedule: build_schedule(),
        palette: vec![TileDef {
            id: "floor".to_string(),
            label: "Пол".to_string(),
            color: "#000000".to_string(),
            cost: BTreeMap::new(),
            capacity: 0,
            // Ярусов хранения у схемы нет (§12.195): приоритет у всех клеток
            // нулевой, значит уборка ведёт себя ровно как до ящиков — везёт в
            // ближайшее свободное место. Ящик заводит `set_priority`.
            priority: 0,
            rest: 0,
            wake: 0,
            heal: 0,
            fills: Default::default(),
            gate: false,
            muster: false,
            brief: 0,
            teaches: Vec::new(),
            lab: false,
            shop: false,
            solid: false,
            // Слоёв у схемы нет (§12.237): основания в палитре нет, и любой
            // тайл встаёт куда угодно, как до слоёв. Включает `set_base`.
            base: false,
            trade: false,
            // Ворот по находке и по постройке у схемы тоже нет (§12.210):
            // палитра из одного пола открыта с нулевого тика.
            sighted: Vec::new(),
            mastered: Default::default(),
            lectern: false,
            after: String::new(),
            raided: String::new(),
            // Улучшений у схемы нет (§12.238): всё стоит на основании, если
            // оно есть. Включает `set_on`.
            on: String::new(),
            holds: BTreeMap::new(),
            keeps: Vec::new(),
            veiled: false,
            // Контейнера у схемы нет: ноль — без предела (§12.90), сделки в
            // синтетических мирах любого размера. Включает `set_lot`.
            lot: 0,
            relay: false,
            comms: 0,
            tech: String::new(),
            // Зонирования у схемы нет тоже (§12.157): все четыре свойства
            // нули, комнаты кладутся вплотную. Включают `set_quiet` и родня.
            quiet: false,
            noisy: false,
            clean: false,
            dirty: false,
            surface: false,
            // Внутренних тайлов у схемы нет (§12.163): штампов в ней тоже нет,
            // и прятать из палитры нечего.
            internal: false,
            // Руин и ворот «дошли» у схемы нет (§12.376).
            reached: String::new(),
            examine: String::new(),
            repair: String::new(),
            repair_cost: BTreeMap::new(),
            skill: String::new(),
            fixed: false,
            clearable: false,
        }],
        // Штампов у схемы нет (§12.160): объекты ставит только `set_structure`,
        // как рынок включает `set_market`, а вылазки — `set_gate`.
        structures: Vec::new(),
        items: Vec::new(),
        skills: Vec::new(),
        stats: Vec::new(),
        perks: Vec::new(),
        factions: Vec::new(),
        missions: Vec::new(),
        abilities: Vec::new(),
        // Палитры карты пусты, как и всё остальное: у схемы `sim_from` карты
        // внешнего мира нет (§12.198), её заводят `set_site` и `set_blight_kind`.
        sites: Vec::new(),
        // Карты у схемы нет (§12.292): ни базы на ней, ни масштаба.
        outskirts: Default::default(),
        blights: Vec::new(),
        meters: Vec::new(),
        actions: Vec::new(),
        places: Vec::new(),
        recruits: Vec::new(),
        research: Vec::new(),
        recipes: Vec::new(),
        timeline: Vec::new(),
        goals: Vec::new(),
        width,
        height,
        // Календаря в схеме нет: сутки — контент рулсета (§12.46), а тесты
        // механик о нём не знают. Ноль читается как «календаря нет».
        day: 0,
        // Срок жизни тикера — тоже подача (§12.120), и в схеме его нет. Ноль
        // читается как «новости сами не гаснут»: лента при этом работает, а
        // гасить в тестах нечего — снапшот на хосте не собрать.
        news: 0,
        // Схема собрана мимо YAML, рулсета за ней нет — отпечатывать нечего.
        // Тесты сохранения работают на боевом `core.yaml`, где он настоящий.
        ruleset: 0,
        addons: Vec::new(),
        worker_pick: std::collections::BTreeMap::new(),
        loot_pick: std::collections::BTreeMap::new(),
        nearby_pick: Vec::new(),
        stay_pick: Vec::new(),
        crew_view: None,
        crew_key: None,
        squad_pick: Vec::new(),
        go_aim: None,
    }
}

impl Sim {
    fn tick_n(&mut self, n: usize) {
        for _ in 0..n {
            self.tick();
        }
    }

    fn pos_of(&mut self, unit: &str) -> (i32, i32) {
        let mut q = self.world.query::<(&UnitId, &Position)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .map(|(_, p)| (p.x, p.y))
            .expect("кот не найден")
    }

    fn stuck_of(&mut self, unit: &str) -> bool {
        let mut q = self.world.query::<(&UnitId, &Position, Doing)>();
        let rules = self.world.resource::<TileRules>();
        let map = self.world.resource::<BaseMap>();
        q.iter(&self.world)
            .find(|(id, ..)| id.0 == unit)
            .map(|(_, p, tasks)| {
                // Дремота на `stuck` не влияет: она только подписывает занятие
                // и задачей не является (§12.52).
                is_stuck(map, rules, p, Busy::of(&tasks, false))
            })
            .expect("кот не найден")
    }

    /// Чем кот занят и в пути ли он — ровно то, что уходит в панель (§12.41).
    fn job_of(&mut self, unit: &str) -> (&'static str, bool) {
        let mut q = self.world.query::<(&UnitId, &Position, Doing)>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        q.iter(&self.world)
            .find(|(id, ..)| id.0 == unit)
            .map(|(_, p, tasks)| {
                // Дремота считается ровно так же, как в снапшоте: место для сна
                // под лапами (§12.52).
                let bed = tiles.rest_of(map.tile_at(p.x, p.y)) > 0;
                let busy = Busy::of(&tasks, bed);
                (busy.job, busy.moving)
            })
            .expect("кот не найден")
    }

    /// `tried_version` приказа, если приказ ещё висит.
    /// Отметка провалившейся попытки: `None` — приказа нет либо последняя
    /// попытка удалась (маршрут проложен).
    fn order_tried_version(&mut self, unit: &str) -> Option<u64> {
        let mut q = self.world.query::<(&UnitId, Option<&Order>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .and_then(|(_, o)| o.and_then(|o| o.tried_version))
    }

    /// Клетка площадки, над которой кот работает, ровно как её видит снимок
    /// (`EntitySnap::work`); `(-1, -1)` — не работает или ещё идёт.
    fn work_cell_of(&mut self, unit: &str) -> (i32, i32) {
        let sites: std::collections::HashMap<Entity, (i32, i32, bool)> = {
            let mut q = self.world.query::<(Entity, &Blueprint)>();
            q.iter(&self.world)
                .map(|(e, bp)| (e, (bp.x, bp.y, bp.tile < 0)))
                .collect()
        };
        let mut q = self
            .world
            .query::<(&UnitId, Option<&Assignment>, Option<&Path>)>();
        let (_, a, p) = q.iter(&self.world).find(|(id, _, _)| id.0 == unit).unwrap();
        crate::sim::work_cell(a, &sites, p.is_some())
    }

    fn has_assignment(&mut self, unit: &str) -> bool {
        let mut q = self.world.query::<(&UnitId, Option<&Assignment>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .map(|(_, a)| a.is_some())
            .unwrap_or(false)
    }

    /// Шаг, который кот делает прямо сейчас (§12.140): куда идёт, сколько
    /// тиков осталось, сколько занимает шаг целиком. `None` — кот стоит.
    ///
    /// Не то же, что `has_path`: маршрут есть и у кота, который в этот тик
    /// только получил его и ещё не тронулся.
    fn stride_of(&mut self, unit: &str) -> Option<((i32, i32), u8, u8)> {
        let mut q = self.world.query::<(&UnitId, Option<&Stride>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .and_then(|(_, s)| s.map(|s| (s.to, s.left, s.span)))
    }

    fn has_path(&mut self, unit: &str) -> bool {
        let mut q = self.world.query::<(&UnitId, Option<&Path>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .map(|(_, p)| p.is_some())
            .unwrap_or(false)
    }

    fn tile(&self, x: i32, y: i32) -> i16 {
        self.world.resource::<BaseMap>().tile_at(x, y)
    }

    fn map_ver(&self) -> u64 {
        self.world.resource::<BaseMap>().version
    }

    /// Изменить тайл в обход чертежей — для проверки реакции на смену карты.
    fn force_tile(&mut self, x: i32, y: i32, tile: i16) {
        self.world.resource_mut::<BaseMap>().set(x, y, tile);
    }

    /// Назначить цену тайлу палитры в предмете 0 — включает материал в тесте.
    /// Тесты, которым нужны разные типы, зовут `set_cost_items`.
    fn set_cost(&mut self, tile: i16, cost: i32) {
        self.set_cost_items(tile, &[(0, cost)]);
    }

    /// Цена набором: `(предмет, сколько)`. Нулевые позиции отбрасываются, как и
    /// в рулсете, где отсутствие записи значит «не нужен».
    fn set_cost_items(&mut self, tile: i16, cost: &[(usize, i32)]) {
        let cost: Vec<(usize, i32)> = cost.iter().copied().filter(|&(_, n)| n > 0).collect();
        self.tile_rule(tile, |r| r.cost = cost);
    }

    /// Сделать тайл складом с такой ёмкостью (0 = обычный пол).
    fn set_capacity(&mut self, tile: i16, capacity: i32) {
        self.tile_rule(tile, |r| r.capacity = capacity);
    }

    /// Ярус хранения тайла (§12.195). Ноль — обычный склад; выше — ящик, к
    /// которому коты подтаскивают со складов ниже.
    fn set_priority(&mut self, tile: i16, priority: i32) {
        self.tile_rule(tile, |r| r.priority = priority);
    }

    /// Все хранилища палитры парами `(ярус, ёмкость)` — для контентных проверок
    /// (§12.195): ярус и ёмкость обязаны идти в противоход, иначе близость
    /// перестаёт стоить плотности и нижний ярус становится мёртвым контентом.
    fn storage_tiers(&self) -> Vec<(i32, i32)> {
        let rules = self.world.resource::<TileRules>();
        (0..rules.0.len())
            .map(|i| i as i16)
            .filter(|&t| rules.capacity_of(t) > 0)
            .map(|t| (rules.priority_of(t), rules.capacity_of(t)))
            .collect()
    }

    /// Что велено держать в клетке; пусто — принимает всё (§12.195).
    fn bin_of(&self, x: i32, y: i32) -> Vec<usize> {
        self.world
            .resource::<Bins>()
            .of(x, y)
            .map_or_else(Vec::new, <[usize]>::to_vec)
    }

    /// Индексы заставленных тайлов палитры — для контентных проверок (§12.35).
    fn solid_tiles(&self) -> Vec<i16> {
        let rules = self.world.resource::<TileRules>();
        (0..rules.0.len())
            .map(|i| i as i16)
            .filter(|&t| rules.is_solid(t))
            .collect()
    }

    /// Сколько ячеек лаборатории стоит на карте — для контентных проверок
    /// (§12.132): ячейка это слот темы, и комната, вымощенная ею целиком,
    /// молча выключает счётность (§12.55).
    fn lab_cells(&self) -> usize {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|&(x, y)| rules.is_lab(map.tile_at(x, y)))
            .count()
    }

    /// Полки, у которых нет подхода: построенная клетка со `solid`, вокруг
    /// которой стоять негде (§12.111). Читается ровно как само правило, и
    /// поэтому годится и сквозным тестам, и сторожу на боевом рулсете.
    fn solid_without_aisle(&self) -> Vec<(i32, i32)> {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let standable = |x: i32, y: i32| {
            let t = map.tile_at(x, y);
            t >= 0 && !rules.is_solid(t)
        };
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|&(x, y)| rules.is_solid(map.tile_at(x, y)))
            .filter(|&(x, y)| !DIRS.iter().any(|&(dx, dy)| standable(x + dx, y + dy)))
            .collect()
    }

    /// Пары соседей на карте, которые не уживаются (§12.157). Читается ровно
    /// как само правило, поэтому годится и сквозному тесту, и сторожу на
    /// боевом рулсете. Считается по **карте**, а не по плану: вопрос в том,
    /// законна ли уже стоящая база.
    fn zoning_clashes(&self) -> Vec<((i32, i32), (i32, i32))> {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let hostile = |a: i16, b: i16| {
            let pair = |x: fn(&TileRules, i16) -> bool, y: fn(&TileRules, i16) -> bool| {
                (x(rules, a) && y(rules, b)) || (y(rules, a) && x(rules, b))
            };
            pair(TileRules::is_quiet, TileRules::is_noisy)
                || pair(TileRules::is_clean, TileRules::is_dirty)
        };
        // Только вправо и вниз, углы включительно: пара считается один раз.
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .flat_map(|(x, y)| {
                [
                    ((x, y), (x + 1, y)),
                    ((x, y), (x, y + 1)),
                    ((x, y), (x + 1, y + 1)),
                    ((x, y), (x + 1, y - 1)),
                ]
            })
            .filter(|&(a, b)| hostile(map.tile_at(a.0, a.1), map.tile_at(b.0, b.1)))
            .collect()
    }

    /// Клетки с ролью, до которых коту не дойти: `role` отбирает интересные
    /// тайлы, старт — позиция первого кота (§12.142).
    ///
    /// Меряет ровно то, что после §12.142 стало возможным сломать контентом:
    /// стеллаж стал стеной, и коридор, выложенный полками, режет базу надвое.
    /// «Дойти» значит «встать на клетку или на соседнюю с ней» — тем же
    /// выражением, каким кот сдаёт груз на полку.
    fn unreachable_cells(&mut self, role: impl Fn(&TileRules, i16) -> bool) -> Vec<(i32, i32)> {
        let mut q = self.world.query_filtered::<&Position, With<UnitId>>();
        let from = q
            .iter(&self.world)
            .map(|p| (p.x, p.y))
            .min()
            .expect("на базе есть хоть один кот");
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let reach = crate::path::Reach::all(map, rules, from);
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|&(x, y)| role(rules, map.tile_at(x, y)))
            .filter(|&(x, y)| crate::jobs::work_spot(map, rules, &reach, (x, y), &[]).is_none())
            .collect()
    }

    /// Что обещано на клетке чертежом; `None` — чертежа нет.
    fn planned_tile(&mut self, x: i32, y: i32) -> Option<i16> {
        let mut q = self.world.query::<&Blueprint>();
        q.iter(&self.world)
            .find(|bp| bp.x == x && bp.y == y)
            .map(|bp| bp.tile)
    }

    /// Завести штамп (§12.160): сетка тайлов по строкам, `None` — клетку не
    /// трогаем. В `sim_from` штампов нет вовсе (`StructureRules` пуст) — как
    /// нет навыков, вылазок и рынка.
    fn set_structure(&mut self, cells: Vec<Vec<Option<i16>>>) -> usize {
        let mut rules = self.world.resource_mut::<StructureRules>();
        rules.0.push(StructureRule {
            cells,
            slots: Vec::new(),
            tech: String::new(),
            internal: false,
            grows: Vec::new(),
        });
        rules.0.len() - 1
    }

    /// Поставить штамп **готовым**, мимо стройки: тайлы сразу на карте, объект
    /// сразу в мире. Тот же путь, каким рулсет ставит стартовый стол (§12.279).
    fn force_structure(&mut self, def: usize, x: i32, y: i32) {
        let cells = self.world.resource::<StructureRules>().0[def].stamp((x, y), 0);
        for ((cx, cy), tile) in cells {
            self.force_tile(cx, cy, tile);
        }
        let serial = self.next_serial();
        self.world.spawn(Structure {
            def,
            anchor: (x, y),
            rot: 0,
            serial,
            name: String::new(),
        });
    }

    /// Дать штампу свободные слоты (§12.283): `(col, row)` клеток сетки, которые
    /// он не строит, а держит свободными. В `set_structure` их нет.
    fn set_structure_slots(&mut self, def: usize, slots: &[(i32, i32)]) {
        self.world.resource_mut::<StructureRules>().0[def].slots = slots.to_vec();
    }

    /// Закрыть штамп технологией (§12.160). Ворота свои, сверх ворот тайлов.
    fn set_structure_tech(&mut self, def: usize, tech: &str) {
        self.world.resource_mut::<StructureRules>().0[def].tech = tech.to_string();
    }

    /// Стоит ли на карте объект-штамп, которому принадлежит клетка.
    fn structure_here(&mut self, x: i32, y: i32) -> bool {
        let mut q = self.world.query::<&Structure>();
        let found: Vec<(usize, (i32, i32), u8)> = q
            .iter(&self.world)
            .map(|s| (s.def, s.anchor, s.rot))
            .collect();
        let rules = self.world.resource::<StructureRules>();
        found.iter().any(|&(def, anchor, rot)| {
            rules.0[def]
                .stamp(anchor, rot)
                .iter()
                .any(|&(xy, _)| xy == (x, y))
        })
    }

    /// Разметка карты по объектам — как её видит ядро (§12.161). Считать
    /// счётность с пустой разметкой значило бы проверять не то, что в игре.
    fn owners_now(&mut self) -> crate::slots::Owners {
        let mut q = self.world.query::<&Structure>();
        let list: Vec<(usize, (i32, i32), u8, u32)> = q
            .iter(&self.world)
            .map(|s| (s.def, s.anchor, s.rot, s.serial))
            .collect();
        crate::slots::Owners::of(
            self.world.resource::<BaseMap>(),
            self.world.resource::<StructureRules>(),
            list.into_iter(),
        )
    }

    /// Сколько ячеек роли база считает слотами (§12.161): клетки одного объекта
    /// дают один слот, одиночная клетка — слот сама по себе.
    fn lab_slots(&mut self) -> usize {
        let owners = self.owners_now();
        crate::slots::slot_cells(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
            TileRules::is_lab,
        )
        .len()
    }

    fn shop_slots(&mut self) -> usize {
        let owners = self.owners_now();
        crate::slots::slot_cells(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
            TileRules::is_shop,
        )
        .len()
    }

    /// Индекс штампа в палитре объектов по его id.
    fn structure_index(&self, id: &str) -> Option<usize> {
        self.structures.iter().position(|d| d.id == id)
    }

    /// Клетки штампа, поставленного якорем сюда: `(x, y, тайл)`.
    fn stamp_of(&self, def: usize, x: i32, y: i32, rot: u8) -> Vec<(i32, i32, i16)> {
        self.world.resource::<StructureRules>().0[def]
            .stamp((x, y), rot)
            .into_iter()
            .map(|((cx, cy), t)| (cx, cy, t))
            .collect()
    }

    /// Сколько объектов-штампов стоит на базе.
    fn structures_count(&mut self) -> usize {
        let mut q = self.world.query::<&Structure>();
        q.iter(&self.world).count()
    }

    fn set_internal(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.internal = on);
    }

    /// Внутренность объекта: в палитру не идёт, ставится только штампом
    /// (§12.163).
    fn is_internal(&self, tile: i16) -> bool {
        self.world.resource::<TileRules>().is_internal(tile)
    }

    /// Ёмкость тайла палитры.
    /// Цена тайла набором `(предмет, сколько)` — так, как её читает подвоз.
    fn cost_of(&self, tile: i16) -> Vec<(usize, i32)> {
        self.world.resource::<TileRules>().cost_of(tile).to_vec()
    }

    fn capacity_of(&self, tile: i16) -> i32 {
        self.world.resource::<TileRules>().capacity_of(tile)
    }

    /// Заставить тайл доверху: пройти можно, остаться нельзя (§12.35).
    fn set_solid(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.solid = on);
    }

    /// Основание (§12.237): с ним включаются слои — пол только на пустоту,
    /// прочее только на пол, ластик снимает один слой. В `sim_from` его нет.
    fn set_base(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.base = on);
    }

    /// Улучшение (§12.238): `tile` ставится только поверх `below` и стирается
    /// обратно до него.
    fn set_on(&mut self, tile: i16, below: i16) {
        self.tile_rule(tile, |r| r.on = Some(below));
    }

    /// Зонирование (§12.157): чего тайл не терпит боком. В `sim_from` все
    /// четыре свойства нули, то есть правила нет вовсе — как нет навыков,
    /// вылазок и рынка.
    fn set_quiet(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.quiet = on);
    }

    fn set_noisy(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.noisy = on);
    }

    fn set_clean(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.clean = on);
    }

    fn set_dirty(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.dirty = on);
    }

    /// Выход на поверхность (§12.348): тайл встаёт только в верхнем ряду.
    fn set_surface(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.surface = on);
    }

    fn tile_rule(&mut self, tile: i16, edit: impl FnOnce(&mut TileRule)) {
        let mut rules = self.world.resource_mut::<TileRules>();
        let slot = tile as usize;
        if rules.0.len() <= slot {
            rules.0.resize(slot + 1, TileRule::default());
        }
        edit(&mut rules.0[slot]);
    }

    /// Всё добро мира: и в кучах, и в лапах, и уже завезённое на площадки.
    /// Величина сохраняется — на этом держатся проверки «ничего не пропало».
    fn scrap_total(&mut self) -> i32 {
        let mut piles = self.world.query::<&Stack>();
        let mut loads = self.world.query::<&Carrying>();
        let mut sites = self.world.query::<&Blueprint>();
        piles.iter(&self.world).map(|s| s.count).sum::<i32>()
            + loads.iter(&self.world).map(|c| c.count).sum::<i32>()
            + sites
                .iter(&self.world)
                .flat_map(|bp| bp.delivered.iter().map(|&(_, n)| n))
                .sum::<i32>()
    }

    /// Положить кучу предмета 0 на клетку.
    fn put_scrap(&mut self, x: i32, y: i32, count: i32) {
        self.put_item(x, y, 0, count);
    }

    fn put_item(&mut self, x: i32, y: i32, item: usize, count: i32) {
        self.world.spawn((Position { x, y }, Stack { item, count }));
    }

    /// Сколько всего добра лежит на клетке, всех типов разом.
    fn scrap_at(&mut self, x: i32, y: i32) -> i32 {
        let mut q = self.world.query::<(&Position, &Stack)>();
        q.iter(&self.world)
            .filter(|(p, _)| (p.x, p.y) == (x, y))
            .map(|(_, s)| s.count)
            .sum()
    }

    /// Сколько предмета данного типа лежит по всему миру, во всех кучах.
    /// Завести в палитре предметов `n` типов. Имущество раскладывается по
    /// палитре (§12.53), а в схеме `sim_from` она пуста — как пуст и рулсет:
    /// типы предметов это контент, и тесты чужих механик о них не знают.
    fn set_items(&mut self, n: usize) {
        while self.items.len() < n {
            let i = self.items.len();
            self.items.push(ItemDef {
                id: format!("item{i}"),
                label: String::new(),
                color: "#000000".to_string(),
                force: 0,
                pockets: 0,
                wear: 0,
                uses: 0,
                mends: 0,
                nutrition: 0,
                // Избранного в синтетическом мире нет, как нет тикеров и
                // правил сбыта (§12.112): закладку ставит рулсет или игрок.
                favorite: false,
                keepsake: false,
                // Приборов сбора и личных вещей тоже нет (§12.256): их
                // включает `set_item_traits`.
                collects: 0,
                sweeps: false,
                grants: Vec::new(),
                collected: String::new(),
                // Уникальных тоже нет (§12.416): синтетический прайс продаёт всё.
                unique: false,
                personal: false,
                // Слотов тоже нет (§12.293): вещи не спорят друг с другом —
                // слот ставит `set_slot`.
                slot: String::new(),
                // Умения на прибор тоже не нужно (§12.269).
                skills: Default::default(),
                // Ворот на надевание в синтетическом мире тоже нет (§12.114):
                // предмет надевается сразу — их ставит `set_wear_tech`.
                requires: Vec::new(),
                // Рюкзака тоже нет (§12.499): ячейки и свойства ставит
                // `set_pack_rules`.
                pack: 0,
                bulky: false,
                patch: 0,
                camp: 0,
                wake: 0,
            });
        }
    }

    /// Имущество базы по типу так, как его видит шапка: `(склад, валяется,
    /// забронировано)` — ровно то, что уходит в снапшот (§12.53).
    fn stock_of(&mut self, item: usize) -> (i32, i32, i32) {
        self.set_items(item + 1);
        let stock = self.stock();
        let s = &stock[item];
        (s.stored, s.loose, s.booked)
    }

    fn item_total(&mut self, item: usize) -> i32 {
        let mut q = self.world.query::<&Stack>();
        q.iter(&self.world)
            .filter(|s| s.item == item)
            .map(|s| s.count)
            .sum()
    }

    /// Сколько предмета данного типа лежит на клетке.
    fn item_at(&mut self, x: i32, y: i32, item: usize) -> i32 {
        let mut q = self.world.query::<(&Position, &Stack)>();
        q.iter(&self.world)
            .filter(|(p, s)| (p.x, p.y) == (x, y) && s.item == item)
            .map(|(_, s)| s.count)
            .sum()
    }

    /// Весь ли лом лежит на проходимых клетках.
    fn scrap_is_on_floor(&mut self) -> bool {
        let mut q = self.world.query::<(&Position, &Stack)>();
        let rules = self.world.resource::<TileRules>();
        let map = self.world.resource::<BaseMap>();
        q.iter(&self.world)
            .all(|(p, _)| map.walkable(rules, p.x, p.y))
    }

    /// Весь ли лом убран на склад — то есть лежит на клетках с ёмкостью.
    fn scrap_is_in_storage(&mut self) -> bool {
        let mut q = self.world.query::<(&Position, &Stack)>();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        q.iter(&self.world)
            .all(|(p, _)| rules.capacity_of(map.tile_at(p.x, p.y)) > 0)
    }

    /// Сколько кот несёт в лапах (любого типа).
    fn carrying_of(&mut self, unit: &str) -> i32 {
        let mut q = self.world.query::<(&UnitId, Option<&Carrying>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .and_then(|(_, c)| c.map(|c| c.count))
            .unwrap_or(0)
    }

    /// Положить коту груз в лапы без задачи — так его оставляет ходка, у
    /// которой пропал адресат.
    fn give_load(&mut self, unit: &str, item: usize, count: i32) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Carrying { item, count });
    }

    /// Что именно кот несёт; `None` — лапы пусты.
    /// Отправить кота с грузом в ходку (§12.293): `to` — куда он его несёт.
    fn send_load(&mut self, unit: &str, to: HaulTo) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Haul { to, aim: None });
    }

    fn carrying_item_of(&mut self, unit: &str) -> Option<usize> {
        let mut q = self.world.query::<(&UnitId, Option<&Carrying>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .and_then(|(_, c)| c.map(|c| c.item))
    }

    /// Сколько всего завезли на площадку; `None` — чертежа на клетке нет.
    fn delivered_at(&mut self, x: i32, y: i32) -> Option<i32> {
        let mut q = self.world.query::<&Blueprint>();
        q.iter(&self.world)
            .find(|bp| (bp.x, bp.y) == (x, y))
            .map(|bp| bp.delivered.iter().map(|&(_, n)| n).sum())
    }

    /// Сколько предмета данного типа завезли на площадку.
    fn delivered_item_at(&mut self, x: i32, y: i32, item: usize) -> i32 {
        let mut q = self.world.query::<&Blueprint>();
        q.iter(&self.world)
            .find(|bp| (bp.x, bp.y) == (x, y))
            .map_or(0, |bp| delivered_of(&bp.delivered, item))
    }

    /// Куда кот нацелился за грузом: клетка кучи и тип (§12.49). `None` — идёт
    /// с грузом, идёт на склад или не несёт вовсе.
    fn haul_aim_of(&mut self, unit: &str) -> Option<((i32, i32), usize)> {
        let mut q = self.world.query::<(&UnitId, &Haul)>();
        let aim = q
            .iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .and_then(|(_, h)| h.aim)?;
        let pos = self.world.get::<Position>(aim.pile)?;
        Some(((pos.x, pos.y), aim.item))
    }

    fn has_haul(&mut self, unit: &str) -> bool {
        let mut q = self.world.query::<(&UnitId, Option<&Haul>)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .map(|(_, h)| h.is_some())
            .unwrap_or(false)
    }

    fn entity_of(&mut self, unit: &str) -> Entity {
        let mut q = self.world.query::<(Entity, &UnitId)>();
        q.iter(&self.world)
            .find(|(_, id)| id.0 == unit)
            .map(|(e, _)| e)
            .expect("кот не найден")
    }

    /// Завести навык в мире теста: пороги уровней. Вернёт индекс домена.
    /// Парта такому домену не учит (`taught: 0`), как и «Стройка» в рулсете, —
    /// обучение включают отдельно (`set_taught`).
    fn set_skill(&mut self, id: &str, levels: &[i32]) -> usize {
        let mut rules = self.world.resource_mut::<SkillRules>();
        rules.0.push(SkillRule {
            id: id.to_string(),
            levels: levels.to_vec(),
            taught: 0,
            tutor: 0,
            // Предела по параметру у домена нет, пока его не задали явно:
            // тесты чужих механик о врождённом знать не должны (§12.42).
            stat: None,
            demands: Vec::new(),
        });
        rules.0.len() - 1
    }

    /// Ограничить домен врождённым параметром: каким и сколько его нужно на
    /// 2-й, 3-й, … уровень (§12.42). Первый уровень не закрыт никогда.
    fn set_demands(&mut self, skill: usize, stat: usize, demands: &[i32]) {
        let mut rules = self.world.resource_mut::<SkillRules>();
        if let Some(rule) = rules.0.get_mut(skill) {
            rule.stat = Some(stat);
            rule.demands = demands.to_vec();
        }
    }

    /// Выдать коту врождённый параметр. Палитры параметров в синтетическом мире
    /// нет — индекс задаёт сам тест, как и индекс домена.
    fn set_stat(&mut self, unit: &str, stat: usize, value: i32) {
        let cat = self.entity_of(unit);
        let mut stats = self
            .world
            .entity_mut(cat)
            .take::<Stats>()
            .unwrap_or_default();
        stats.set(stat, value);
        self.world.entity_mut(cat).insert(stats);
    }

    /// Значение врождённого параметра кота; 0 — параметра у него нет.
    fn stat_of(&mut self, unit: &str, stat: usize) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Stats>(cat).map_or(0, |s| s.value_of(stat))
    }

    /// Докуда кот вырастет в домене — предел по врождённому параметру (§12.42).
    fn level_cap_of(&mut self, unit: &str, skill: usize) -> i32 {
        let cat = self.entity_of(unit);
        let stats = self.world.get::<Stats>(cat);
        crate::skills::level_cap_of(self.world.resource::<SkillRules>(), stats, skill)
    }

    /// До какого уровня доводит домен парта; 0 — домену не учат (§12.18).
    fn set_taught(&mut self, skill: usize, taught: i32) {
        let mut rules = self.world.resource_mut::<SkillRules>();
        if let Some(rule) = rules.0.get_mut(skill) {
            rule.taught = taught;
        }
    }

    /// Сделать тайл партой: какому домену он учит.
    fn set_teaches(&mut self, tile: i16, skill: usize) {
        self.tile_rule(tile, |r| r.teaches = vec![skill]);
    }

    /// Ещё один домен той же парте (§12.290): `set_teaches` заменяет список.
    fn add_teaches(&mut self, tile: i16, skill: usize) {
        self.tile_rule(tile, |r| r.teaches.push(skill));
    }

    /// Закрыть постройку тайла технологией (пустая строка — открыт всегда).
    fn set_tile_tech(&mut self, tile: i16, tech: &str) {
        self.tile_rule(tile, |r| r.tech = tech.to_string());
    }

    /// Сделать тайл лабораторией: в ней идёт работа над темой.
    fn set_lab(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.lab = on);
    }

    /// Сделать тайл мастерской: в ней идёт работа над заказом (§12.30).
    fn set_shop(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.shop = on);
    }

    /// Завести рецепт: объём работы на штуку, цена штуки, что выходит и какие
    /// технологии нужны. Вернёт его индекс — им же зовётся `start_craft`.
    fn set_recipe(
        &mut self,
        work: i32,
        cost: &[(usize, i32)],
        gives: &[(usize, i32)],
        requires: &[&str],
    ) -> usize {
        let mut rules = self.world.resource_mut::<CraftRules>();
        // Синтетическому рецепту `id` не нужен — тесты держат его индексом,
        // который сами же и получили, — но пустым он быть не должен: по нему
        // ищет `recipe_index`, и два безымянных рецепта совпали бы.
        let id = format!("test_recipe_{}", rules.0.len());
        rules.0.push(CraftRule {
            id,
            work,
            cost: cost.to_vec(),
            gives: gives.to_vec(),
            requires: requires.iter().map(|t| t.to_string()).collect(),
            // Разбор — подача, а не механика (§12.114): синтетический рецепт
            // обычный, а признак ставит `set_salvage`.
            salvage: false,
        });
        rules.0.len() - 1
    }

    /// Рецепты боевого рулсета как «из чего → что» именами предметов: сторожу
    /// круга (§12.114) нужны не индексы, а то, что можно назвать в сообщении.
    fn recipe_flows(&self) -> Vec<(String, Vec<(String, i32)>, Vec<(String, i32)>)> {
        let flat = |set: &std::collections::BTreeMap<String, i32>| {
            set.iter().map(|(k, &v)| (k.clone(), v)).collect::<Vec<_>>()
        };
        self.recipes
            .iter()
            .map(|r| (r.id.clone(), flat(&r.cost), flat(&r.gives)))
            .collect()
    }

    /// Рецепты разбора как «из чего → что» **индексами** предметов: сторожу
    /// цепочки «рынок → мастерская → рынок» (§12.150) нужны курсы, а курс
    /// спрашивают по индексу, не по имени.
    fn salvage_flows(&self) -> Vec<(String, Vec<(usize, i32)>, Vec<(usize, i32)>)> {
        self.world
            .resource::<CraftRules>()
            .0
            .iter()
            .filter(|r| r.salvage)
            .map(|r| (r.id.clone(), r.cost.clone(), r.gives.clone()))
            .collect()
    }

    /// Первая складская клетка по обходу карты — куда положить предмет так,
    /// чтобы он числился **учтённым** (§12.53). На синтетических схемах склад
    /// ставят руками, а на боевом рулсете его координаты — контент.
    fn first_storage_cell(&mut self) -> (i32, i32) {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .find(|&(x, y)| rules.capacity_of(map.tile_at(x, y)) > 0)
            .expect("на карте есть склад")
    }

    /// Пометить рецепт разбором (§12.114): для ядра меняется ровно одно —
    /// порог на него поставить нельзя.
    fn set_salvage(&mut self, def: usize) {
        self.world.resource_mut::<CraftRules>().0[def].salvage = true;
    }

    /// Закрыть предмет технологией: база его **не понимает** (§12.114, §12.131).
    ///
    /// Зеркало `set_tile_tech`: ворота у вещи те же, что у тайла и у рецепта.
    /// Имя осталось от надевания, с которого ворота начинались, но режут они
    /// теперь всё, что берёт предмет в дело, — шаблон, еду и аптечку.
    fn set_wear_tech(&mut self, item: usize, tech: &str) {
        self.set_items(item + 1);
        let mut rules = self.world.resource_mut::<ItemRules>();
        while rules.0.len() <= item {
            rules.0.push(ItemRule::default());
        }
        rules.0[item].requires = vec![tech.to_string()];
    }

    /// Сколько штук осталось в заказе; `None` — заказа нет.
    fn craft_left(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world).next().map(|o| o.left)
    }

    /// Очки работы текущей штуки; `None` — заказа нет.
    fn craft_progress(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world).next().map(|o| o.progress)
    }

    /// Кто стоит у верстака; `None` — исполнителя нет (или нет заказа).
    fn crafter(&mut self) -> Option<String> {
        let mut q = self.world.query::<&Craft>();
        let assignee = q.iter(&self.world).next().and_then(|o| o.assignee)?;
        self.world.get::<UnitId>(assignee).map(|u| u.0.clone())
    }

    fn is_crafting(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Crafting>(cat).is_some()
    }

    /// Сколько заказов размечено. Их столько, сколько мастерских (§12.55).
    fn orders_count(&mut self) -> usize {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world).count()
    }

    /// Сколько штук осталось у заказа **в этой ячейке**; `None` — заказа нет.
    ///
    /// По клетке, а не по рецепту: с §12.96 заказов на один рецепт бывает
    /// несколько, и различает их ячейка — в одной их не бывает двух. Порядок
    /// обхода ECS при этом недетерминирован (§11), так что «первый попавшийся»
    /// не годится ни в каком виде.
    fn craft_left_at(&mut self, x: i32, y: i32) -> Option<i32> {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world)
            .find(|o| o.cell == (x, y))
            .map(|o| o.left)
    }

    /// Сколько всего штук осталось по этому рецепту — по всем его заказам.
    /// Порога и общего счёта это и касается: правило меряет базу, а не ячейку.
    fn craft_left_of(&mut self, def: usize) -> Option<i32> {
        let mut q = self.world.query::<&Craft>();
        let total: i32 = q
            .iter(&self.world)
            .filter(|o| o.def == def)
            .map(|o| o.left)
            .sum();
        (total > 0).then_some(total)
    }

    /// Ячейки, в которых стоят заказы по этому рецепту, по обходу карты.
    fn craft_cells_of(&mut self, def: usize) -> Vec<(i32, i32)> {
        let mut q = self.world.query::<&Craft>();
        let mut cells: Vec<(i32, i32)> = q
            .iter(&self.world)
            .filter(|o| o.def == def)
            .map(|o| o.cell)
            .collect();
        cells.sort_unstable_by_key(|&(x, y)| (y, x));
        cells
    }

    /// Порог автопроизводства по рецепту: сколько штук база держит (§12.65).
    fn stock_min(&self, def: usize) -> i32 {
        self.world.resource::<Stocking>().min_of(def)
    }

    /// Ведёт ли правило-порог заказы этого рецепта (§12.65); `None` — их нет.
    /// Смотрит на первый по карте: правило ведёт либо все свои, либо ни одного —
    /// ручная заявка забирает рецепт себе целиком (§12.64).
    fn craft_is_auto(&mut self, def: usize) -> Option<bool> {
        let cells = self.craft_cells_of(def);
        let first = cells.first().copied()?;
        self.craft_is_auto_at(first.0, first.1)
    }

    /// Ведёт ли заказ в этой ячейке правило-порог, а не игрок (§12.65); `None` —
    /// заказа там нет вовсе.
    fn craft_is_auto_at(&mut self, x: i32, y: i32) -> Option<bool> {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world)
            .find(|o| o.cell == (x, y))
            .map(|o| o.auto)
    }

    /// Кто стоит у верстака **в этой ячейке**; `None` — исполнителя нет.
    fn crafter_at(&mut self, x: i32, y: i32) -> Option<String> {
        let mut q = self.world.query::<&Craft>();
        let assignee = q.iter(&self.world).find(|o| o.cell == (x, y))?.assignee?;
        self.world.get::<UnitId>(assignee).map(|u| u.0.clone())
    }

    /// Сколько котов сейчас стоит у верстаков — то, ради чего §12.96 и писалась.
    fn crafters_busy(&mut self) -> usize {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world).filter(|o| o.assignee.is_some()).count()
    }

    /// Завести тему исследования: допуск по «Науке», объём работы, цена и
    /// нужные технологии. Вернёт её индекс — им же зовётся `start_research`.
    fn set_topic(
        &mut self,
        id: &str,
        level: i32,
        work: i32,
        cost: &[(usize, i32)],
        requires: &[&str],
    ) -> usize {
        let mut rules = self.world.resource_mut::<ResearchRules>();
        rules.0.push(ResearchRule {
            id: id.to_string(),
            level,
            work,
            cost: cost.to_vec(),
            // Образца и выхода у синтетической темы нет (§12.133): вскрытие —
            // контент рулсета, как еда и снаряжение. Заводит их `set_specimen`.
            specimen: Vec::new(),
            gives: Vec::new(),
            requires: requires.iter().map(|t| t.to_string()).collect(),
            mastered: Vec::new(),
        });
        rules.0.len() - 1
    }

    /// Сделать тему **вскрытием** (§12.133): что привезти в лабораторию и что
    /// из этого выйдет. Ворота у такой темы — шкала `Seen`, а не склад.
    fn set_specimen(&mut self, topic: usize, specimen: &[(usize, i32)], gives: &[(usize, i32)]) {
        let mut rules = self.world.resource_mut::<ResearchRules>();
        rules.0[topic].specimen = specimen.to_vec();
        rules.0[topic].gives = gives.to_vec();
    }

    /// Сколько образца уже завезли в лабораторию по этой теме (§12.133).
    fn topic_delivered(&mut self, item: usize) -> i32 {
        let mut q = self.world.query::<&Research>();
        q.iter(&self.world)
            .flat_map(|t| t.delivered.iter())
            .filter(|&&(i, _)| i == item)
            .map(|&(_, n)| n)
            .sum()
    }

    /// Клетка лаборатории, в которой стоит тема; `None` — темы нет (§12.132).
    fn topic_cell(&mut self) -> Option<(i32, i32)> {
        let mut q = self.world.query::<&Research>();
        q.iter(&self.world).next().map(|t| t.cell)
    }

    /// Сколько тем идёт разом (§12.132).
    fn topics_count(&mut self) -> usize {
        let mut q = self.world.query::<&Research>();
        q.iter(&self.world).count()
    }

    /// Выключить таймлайн в мире боевого рулсета.
    ///
    /// Мир по расписанию — единственное, что происходит без участия игрока
    /// (§12.28), и на длинных прогонах он меняет и запасы, и известность.
    /// Тестам чужих механик это шум, ровно как пустые `MissionRules` в
    /// синтетической схеме; сами события покрывает `tests/timeline.rs`.
    fn without_timeline(&mut self) {
        self.world.resource_mut::<TimelineRules>().0.clear();
    }

    /// Завести событие таймлайна: дата, требуемые технологии, подарок за
    /// готовность и плата за неготовность. Вернёт его индекс.
    fn set_event(
        &mut self,
        at: u64,
        requires: &[&str],
        gift: &[(usize, i32)],
        fame: i32,
        toll: i32,
    ) -> usize {
        let mut rules = self.world.resource_mut::<TimelineRules>();
        rules.0.push(EventRule {
            at,
            reveal: 0,
            requires: requires.iter().map(|t| t.to_string()).collect(),
            gift: gift.to_vec(),
            fame,
            toll,
            seeds: Vec::new(),
        });
        rules.0.len() - 1
    }

    /// За сколько тиков до срока у события проступают детали.
    fn set_reveal(&mut self, event: usize, reveal: u64) {
        let mut rules = self.world.resource_mut::<TimelineRules>();
        if let Some(rule) = rules.0.get_mut(event) {
            rule.reveal = reveal;
        }
    }

    /// Выдать технологию напрямую — как `set_fame` для известности.
    fn set_tech(&mut self, tech: &str) {
        self.world.resource_mut::<Techs>().0.push(tech.to_string());
    }

    /// Забыть всё изученное. Технологии сами не забываются (§12.18) — это нужно
    /// одному тесту: проверить, что снятие правила ворот не спрашивает (§12.93).
    fn forget_techs(&mut self) {
        self.world.resource_mut::<Techs>().0.clear();
    }

    /// Имена технологий, которыми рулсет запирает автоматику (§12.93); пустые
    /// не в счёт. Спрашивает это сторож боевого рулсета.
    fn auto_gates(&self) -> Vec<String> {
        // Из `AutoRules::gates`, а не перечнем полей: четвёртое правило
        // (§12.314) перечень пропустил бы молча, и сторожа его не видели бы.
        self.world
            .resource::<AutoRules>()
            .gates()
            .iter()
            .map(|&(_, gate)| gate.to_string())
            .filter(|g| !g.is_empty())
            .collect()
    }

    /// Тема по её `id`; `None` — такой темы в рулсете нет.
    fn topic_by_id(&self, id: &str) -> Option<ResearchRule> {
        self.world
            .resource::<ResearchRules>()
            .0
            .iter()
            .find(|t| t.id == id)
            .cloned()
    }

    /// Индекс темы по `id`; `None` — такой темы нет. Нужен сторожам на боевом
    /// контенте по тому же доводу, что и `item_index`: порядок записей в YAML —
    /// это индекс, и зашитый числом он разъедется молча.
    fn topic_index(&self, id: &str) -> Option<usize> {
        self.world
            .resource::<ResearchRules>()
            .0
            .iter()
            .position(|t| t.id == id)
    }

    /// Индекс рецепта по `id`; `None` — такого рецепта нет. Нужен по тому же
    /// доводу, что `topic_index` и `item_index`: порядок записей `recipes:` —
    /// это индекс, и зашитый числом он разъезжается молча от одной вставки в
    /// середину списка.
    fn recipe_index(&self, id: &str) -> Option<usize> {
        self.world
            .resource::<CraftRules>()
            .0
            .iter()
            .position(|r| r.id == id)
    }

    /// Выдать коту столько опыта, чтобы он вышел на `level` в этом домене.
    /// Удобнее `set_xp` там, где тесту важен допуск, а не число очков.
    fn set_skill_level(&mut self, unit: &str, skill_id: &str, level: i32) {
        let skill = self.skill_index(skill_id).expect("домен есть в палитре");
        let need = self
            .world
            .resource::<SkillRules>()
            .0
            .get(skill)
            .and_then(|r| r.levels.get((level - 1).max(0) as usize).copied())
            .unwrap_or(0);
        self.set_xp(unit, skill, need);
    }

    /// До какого уровня доводит парта этого домена (§12.18).
    fn taught_cap(&self, skill_id: &str) -> i32 {
        let rules = self.world.resource::<SkillRules>();
        rules.index_of(skill_id).map_or(0, |s| rules.taught_cap(s))
    }

    /// Ворота автоматики: имена технологий, открывающих правила (§12.93). Пустая
    /// строка — ворот нет, и в схеме `sim_from` они все такие.
    fn set_auto_gates(&mut self, sales: &str, crafting: &str, raids: &str) {
        let mut rules = self.world.resource_mut::<AutoRules>();
        rules.sales = sales.to_string();
        rules.crafting = crafting.to_string();
        rules.raids = raids.to_string();
    }

    /// Ворота учёбы в простое (§12.314) — отдельно от трёх старых, чтобы их
    /// полсотни вызовов не обрастали четвёртым пустым аргументом.
    fn set_study_gate(&mut self, tech: &str) {
        self.world.resource_mut::<AutoRules>().study = tech.to_string();
    }

    /// Ворота автоуборки (§12.401) — так же отдельно от трёх старых.
    fn set_tidy_gate(&mut self, tech: &str) {
        self.world.resource_mut::<AutoRules>().tidy = tech.to_string();
    }

    /// Убирают ли коты сами прямо сейчас — тумблер и ворота (§12.401).
    fn tidies_now(&self) -> bool {
        self.tidies()
    }

    /// Проступили ли детали события — то же, что уходит в снапшот (§12.28).
    fn note_revealed(&self, event: usize) -> bool {
        let tick = self.world.resource::<SimTime>().tick;
        self.world
            .resource::<TimelineRules>()
            .0
            .get(event)
            .is_some_and(|r| revealed(r, tick))
    }

    /// Требования события — **как их видит игрок**: до раскрытия пусто.
    fn note_requires(&self, event: usize) -> Vec<String> {
        let rules = self.world.resource::<TimelineRules>();
        match rules.0.get(event) {
            Some(rule) if self.note_revealed(event) => rule.requires.clone(),
            _ => Vec::new(),
        }
    }

    /// Успевает ли база к сроку — тоже деталь, и до раскрытия её не видно.
    fn note_ready(&self, event: usize) -> bool {
        let rules = self.world.resource::<TimelineRules>();
        match rules.0.get(event) {
            Some(rule) if self.note_revealed(event) => {
                ready_for(rule, self.world.resource::<Techs>())
            }
            _ => false,
        }
    }

    /// Случилось ли событие и была ли база к нему готова; `None` — ещё нет.
    fn happened(&self, event: usize) -> Option<bool> {
        self.world
            .resource::<Chronicle>()
            .happened(event)
            .map(|h| h.ready)
    }

    /// Изучена ли технология.
    fn knows_tech(&self, tech: &str) -> bool {
        self.world.resource::<Techs>().knows(tech)
    }

    /// Очки работы, набитые по теме; `None` — темы нет.
    fn research_progress(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Research>();
        q.iter(&self.world).next().map(|t| t.progress)
    }

    /// Кот занят темой — идёт в лабораторию или уже работает.
    fn is_researching(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Researching>(cat).is_some()
    }

    /// Кто сейчас за темой; `None` — исполнителя нет или темы нет.
    fn researcher(&mut self) -> Option<String> {
        let mut q = self.world.query::<&Research>();
        let assignee = q
            .iter(&self.world)
            .next()
            .and_then(|t| t.assignees.first().copied())?;
        self.world.get::<UnitId>(assignee).map(|u| u.0.clone())
    }

    /// Есть ли **сейчас на базе** кот с допуском идущей темы (§12.135) — то
    /// самое, чем панель отличает «некому взяться» от «все заняты».
    fn topic_has_scientist_home(&mut self) -> bool {
        let level = {
            let mut q = self.world.query::<&Research>();
            let def = q.iter(&self.world).next().map(|t| t.def);
            def.and_then(|d| self.world.resource::<ResearchRules>().0.get(d))
                .map_or(0, |r| r.level)
        };
        self.has_scientist_home(level)
    }

    /// Сколько учёных сейчас работает над темой (§12.163): мест у лаборатории
    /// столько, сколько в ней проходимых клеток роли.
    fn topic_crew(&mut self) -> usize {
        let mut q = self.world.query::<&Research>();
        q.iter(&self.world).next().map_or(0, |t| t.assignees.len())
    }

    /// Сколько тем сейчас с исполнителями (§12.132).
    fn researchers_busy(&mut self) -> usize {
        let mut q = self.world.query::<&Research>();
        q.iter(&self.world)
            .filter(|t| !t.assignees.is_empty())
            .count()
    }

    /// Кот учится — сидит за партой или идёт к ней.
    fn is_studying(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Study>(cat).is_some()
    }

    /// Кот сидит (или идёт) на месте учителя (§12.258).
    fn is_teaching(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Study>(cat).is_some_and(|s| s.teacher)
    }

    /// Чему кот учится в простое (§12.314) — отмеченные галочки, по порядку
    /// палитры.
    fn self_study_of(&mut self, unit: &str) -> Vec<usize> {
        let cat = self.entity_of(unit);
        self.world
            .get::<SelfStudy>(cat)
            .map(|s| s.0.clone())
            .unwrap_or_default()
    }

    /// Кот сидит (или идёт) за партой **по правилу**, а не по записи (§12.314);
    /// `None` — не учится вовсе, иначе домен.
    fn studies_by_rule(&mut self, unit: &str) -> Option<usize> {
        let cat = self.entity_of(unit);
        self.world
            .get::<Study>(cat)
            .filter(|s| s.auto && !s.teacher)
            .map(|s| s.skill)
    }

    /// Кот приписан к парте (§12.84): вернётся за неё, как только освободится.
    /// Не то же, что `is_studying` — тот про задачу здесь и сейчас.
    fn is_enrolled(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Enrolled>(cat).is_some()
    }

    /// К какому домену кот приписан (§12.290): у парты их несколько, и клик
    /// по ней выбирает один.
    fn enrolled_in(&mut self, unit: &str) -> Option<usize> {
        let cat = self.entity_of(unit);
        self.world.get::<Enrolled>(cat).map(|e| e.skill)
    }

    /// Домен, которому капнуло в **этом** тике; `None` — в этом тике кот не
    /// работал (§12.17). То же, что читает панель кота: `training` вместе с
    /// `training_now`.
    fn training_of(&mut self, unit: &str) -> Option<usize> {
        let tick = self.world.resource::<SimTime>().tick;
        let cat = self.entity_of(unit);
        self.world
            .get::<Trained>(cat)
            .filter(|t| t.at == tick)
            .map(|t| t.skill)
    }

    /// Личное дело кота (§12.N) — то же, что уходит в снимок.
    fn record_of(&mut self, unit: &str) -> Record {
        let cat = self.entity_of(unit);
        self.world.get::<Record>(cat).cloned().unwrap_or_default()
    }

    /// Тик, в котором кот появился на базе.
    fn joined_of(&mut self, unit: &str) -> u64 {
        self.record_of(unit).joined
    }

    /// Сколько раз ходил на какой заказ — отсортировано по заказу.
    fn raids_of(&mut self, unit: &str) -> Vec<(usize, i32)> {
        self.record_of(unit).raids
    }

    /// Сколько раз вылазка довела кота до порога ранения.
    fn wounds_of(&mut self, unit: &str) -> i32 {
        self.record_of(unit).wounds
    }

    /// Сколько раз оставался в плену.
    fn captures_of(&mut self, unit: &str) -> i32 {
        self.record_of(unit).captures
    }

    /// Домены, доученные за партой до потолка.
    fn schooled_of(&mut self, unit: &str) -> Vec<usize> {
        self.record_of(unit).schooled
    }

    /// Домен последнего начисления опыта — тот, что панель кота показывает и
    /// приглушённой строкой, когда сейчас ничего не растёт; `None` — кот не
    /// работал ещё ни разу.
    fn trained_of(&mut self, unit: &str) -> Option<usize> {
        let cat = self.entity_of(unit);
        self.world.get::<Trained>(cat).map(|t| t.skill)
    }

    /// Ворота обучения **ровно так, как их видит кнопка «Учить»** в «Личном
    /// деле»: тег из снимка, пустая строка — «можно» (§12.53).
    ///
    /// Спрашивается у фасада по той же причине, что и `raid_gates` (§12.43):
    /// снимок на хосте не собрать, а второй экземпляр ворот в тесте сторожил бы
    /// сам себя.
    fn teach_gate(&mut self, unit: &str, skill: usize) -> &'static str {
        self.desk_gate_of(unit, skill).tag()
    }

    /// Парта, которую занял ученик; `None` — кот не учится.
    fn desk_of(&mut self, unit: &str) -> Option<(i32, i32)> {
        let cat = self.entity_of(unit);
        self.world.get::<Study>(cat).map(|s| s.spot)
    }

    /// Выдать коту опыт — стартовый навык без отработки тиков.
    fn set_xp(&mut self, unit: &str, skill: usize, xp: i32) {
        let cat = self.entity_of(unit);
        let mut skills = self
            .world
            .entity_mut(cat)
            .take::<Skills>()
            .unwrap_or_default();
        skills.add_xp(skill, xp, xp);
        self.world.entity_mut(cat).insert(skills);
    }

    fn xp_of(&mut self, unit: &str, skill: usize) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Skills>(cat).map_or(0, |s| s.xp_of(skill))
    }

    fn level_of(&mut self, unit: &str, skill: usize) -> i32 {
        let xp = self.xp_of(unit, skill);
        self.world.resource::<SkillRules>().level(skill, xp)
    }

    /// Ограничить лапы кота: сколько лома он берёт за ходку.
    fn set_carry(&mut self, unit: &str, cap: i32) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Carry(cap));
    }

    /// Предел лап кота; 0 — предела нет.
    fn carry_max_of(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Carry>(cat).map_or(0, |c| c.0)
    }

    /// Индекс домена по имени — для тестов на боевом рулсете.
    fn skill_index(&self, id: &str) -> Option<usize> {
        self.world.resource::<SkillRules>().index_of(id)
    }

    /// Включить усталость: потолок бодрости, порог «пора спать» и скорость
    /// восстановления вне лежанки. Всем котам выдаётся полная бодрость.
    /// Включить усталость. Критического порога тут нет намеренно: он меняет
    /// поведение занятых котов, и тесты чужих механик о нём знать не должны —
    /// его включает `set_critical` (§12.33).
    fn set_needs(&mut self, max: i32, tired: i32, floor: i32) {
        self.world.insert_resource(NeedRules {
            max,
            // Расход — очко за тик, как было до §12.70: на такой шкале
            // выносливость никого не различает, и тесты чужих механик о ней не
            // знают. Разводит котов `set_drain` вместе с `set_stat_steps`.
            drain: 0,
            // Ставок тоже нет (§12.99): ноль значит «как `drain`», то есть одна
            // ставка на работу, ходьбу и простой, — поведение до §12.99, на
            // котором стоят все тесты чужих механик. Разводит их `set_toil`.
            walk: 0,
            idle: 0,
            tired,
            critical: 0,
            floor,
            // Потолков сна тут нет: сон везде до полной, как было до §12.52, —
            // их включают тесты дремоты через `set_wake` и `set_floor_wake`.
            floor_wake: 0,
            // Множителя класса тоже нет (§12.287): учитель тратит как за любой
            // работой. Включает `set_class`.
            class: 0,
        });
        let mut q = self.world.query_filtered::<Entity, With<UnitId>>();
        for cat in q.iter(&self.world).collect::<Vec<_>>() {
            self.world.entity_mut(cat).insert(Energy(max));
        }
    }

    /// Базовый расход бодрости за тик (§12.70): из него вычитается ступень
    /// «Выносливости». Ноль возвращает расход в единицу.
    fn set_drain(&mut self, drain: i32) {
        self.world.resource_mut::<NeedRules>().drain = drain;
    }

    /// Ставки расхода за ходьбу и за простой (§12.99). Ноль в любой из них —
    /// «как `drain`», то есть ставка одна на все состояния, как было до §12.99.
    fn set_toil(&mut self, walk: i32, idle: i32) {
        let mut needs = self.world.resource_mut::<NeedRules>();
        needs.walk = walk;
        needs.idle = idle;
    }

    /// Сколько процентов расхода учителю добавляет каждый ученик сверх первого
    /// (§12.287); ноль выключает.
    fn set_class(&mut self, percent: i32) {
        self.world.resource_mut::<NeedRules>().class = percent;
    }

    /// Порог, ниже которого кот бросает начатое и уходит спать; ноль выключает.
    fn set_critical(&mut self, value: i32) {
        self.world.resource_mut::<NeedRules>().critical = value;
    }

    /// Пороги усталости из правил: `(tired, critical)`.
    fn thresholds(&self) -> (i32, i32) {
        let needs = self.world.resource::<NeedRules>();
        (needs.tired, needs.critical)
    }

    /// Ставки расхода из правил: `(работа, ходьба, простой)` — как их видит
    /// лестница §12.99. Ноль в ходьбе или простое значит «как работа».
    fn toil_rates(&self) -> (i32, i32, i32) {
        let needs = self.world.resource::<NeedRules>();
        (needs.drain, needs.walk, needs.idle)
    }

    /// Сделать тайл лежанкой: сколько бодрости он возвращает за тик.
    fn set_rest(&mut self, tile: i16, rate: i32) {
        self.tile_rule(tile, |r| r.rest = rate);
    }

    /// Потолок сна на тайле: докуда здесь высыпаются (§12.52). Ноль — до полной.
    fn set_wake(&mut self, tile: i16, ceiling: i32) {
        self.tile_rule(tile, |r| r.wake = ceiling);
    }

    /// Потолок сна там, где лежанки нет; ноль — до полной (§12.52).
    fn set_floor_wake(&mut self, ceiling: i32) {
        self.world.resource_mut::<NeedRules>().floor_wake = ceiling;
    }

    /// Потолки сна из правил: `(пол, максимум)` — для тестов на боевом рулсете.
    fn ceilings(&self) -> (i32, i32) {
        let needs = self.world.resource::<NeedRules>();
        (needs.floor_wake, needs.max)
    }

    /// Место для сна как его видит рулсет: `(ставка, потолок)` у тайла (§12.52).
    fn bed_of(&self, tile: i16) -> (i32, i32) {
        let rules = self.world.resource::<TileRules>();
        (rules.rest_of(tile), rules.wake_of(tile))
    }

    /// Очередь палитры: у какого тайла какой предшественник-постройка
    /// (§12.210). `None` — ворот по постройке нет.
    fn tile_order(&self) -> Vec<Option<i16>> {
        let rules = self.world.resource::<TileRules>();
        (0..rules.0.len())
            .map(|t| rules.after_of(t as i16))
            .collect()
    }

    /// Знакома ли база с фракцией — **тем же выражением, каким это считает
    /// шапка** (§12.214): снимок на хосте не собрать, а второй экземпляр
    /// правила показал бы игроку не то, что проверено (инвариант 14).
    fn faction_is_met(&self, faction: usize) -> bool {
        crate::missions::faction_is_met(
            self.world.resource::<MissionRules>(),
            self.world.resource::<Raids>(),
            self.world.resource::<Reserves>(),
            faction,
        )
    }

    /// Отметить, что кот базы хоть раз дорастал до `level` в домене `skill`
    /// (§12.257) — как `sight` для предмета. Так открываются рация (§12.290)
    /// и тема «Наставничество» (§12.259).
    fn master(&mut self, skill: &str, level: i32) {
        let skill = self.skill_index(skill).expect("навык в палитре");
        self.world.resource_mut::<Mastery>().raise(skill, level);
    }

    /// Отметить предмет виденным (§12.131) — открывает ворота по находке
    /// (§12.210). Тестам чужих механик короче, чем везти образец с вылазки.
    /// Так открывается и лаборатория — анализатором Антенны (§12.434).
    fn sight(&mut self, id: &str) {
        let item = self.item_index(id).expect("предмет в палитре");
        self.world.resource_mut::<Seen>().mark(item);
    }

    /// **Прежнее начало партии** (до §12.367): коридор разобран, лежанка в
    /// жилой комнате, стартовый запас на полу северной комнаты и все трое котов
    /// на своих местах. С §12.367 боевая партия начинается одним котом у
    /// портала за завалом, а тесты механик, писанные под старое начало, о нём
    /// знать не обязаны — им мир собирается ровно прежним одним вызовом
    /// (`core_sim`). Новое начало стерегут свои тесты (`tests/opening.rs`).
    /// Правила прежнего начала (§12.367): «Пошарить рядом» был открыт с
    /// первого тика, а теперь его открывает «Осмотреть вход». Ворота снимаем с
    /// самого заказа, а не пишем журнал — журнал вылазок и цели остаются
    /// прежними. Правила в снимок не идут, поэтому загруженной партии их
    /// снимают ещё раз.
    ///
    /// С §12.372 так же сняты ворота стройки: пол, склад, шлюз и лежанка были
    /// открыты с нулевого тика, а теперь их открывает «Осмотреть вход».
    fn open_rules(&mut self) {
        // Сюжетный выход кота (§12.435) — часть нового начала: прежняя
        // застройка открыта с первого тика, и кот уходил бы на осмотр сам
        // посреди чужой механики.
        for rule in &mut self.world.resource_mut::<MissionRules>().0 {
            rule.auto = false;
        }
        if let Some(scavenge) = self.mission_index("scavenge") {
            self.world.resource_mut::<MissionRules>().0[scavenge].raided = None;
        }
        if let Some(inspect) = self.mission_index("inspect") {
            for rule in &mut self.world.resource_mut::<TileRules>().0 {
                if rule.raided == Some(inspect) {
                    rule.raided = None;
                }
            }
        }
        // Склад и лежанку с §12.424 открывает находка (`after` на себя,
        // §12.425): прежняя застройка их не содержит, а тесты механик строят
        // их сразу.
        for id in ["bed", "storage"] {
            if let Some(t) = self.tile_index(id) {
                self.world.resource_mut::<TileRules>().0[t as usize].after = None;
            }
        }
        // Шлюз на прежней застройке — без руины под ним (§12.376): ставится в
        // скалу верхнего ряда и сносится в неё, как до сломанного шлюза, и
        // строится из палитры, а не ремонтом (§12.379).
        if let Some(garage) = self.tile_index("garage") {
            let rule = &mut self.world.resource_mut::<TileRules>().0[garage as usize];
            rule.reached = None;
            rule.on = None;
            rule.internal = false;
            // И сносится (§12.417 сделал починенный шлюз неснимаемым): тесты
            // прежней застройки разбирают его ради лома.
            rule.fixed = false;
        }
        // Автоуборка за темой (§12.401): прежние тесты механик писались под
        // базу, где коты свозят кучи сами с нулевого тика.
        self.world.resource_mut::<AutoRules>().tidy.clear();
    }

    ///
    /// С §12.372 стартовая база — одна заваленная комната, поэтому прежняя
    /// застройка собирается здесь целиком: две комнаты, коридор, перемычки и
    /// шлюз в верхнем ряду (§12.208, §12.348) — ровно то, что стояло в `build:`
    /// до §12.367.
    fn open_base(&mut self) {
        let floor = self.tile_index("floor").expect("пол в палитре");
        let garage = self.tile_index("garage").expect("шлюз в палитре");
        let (w, h) = {
            let map = self.world.resource::<BaseMap>();
            (map.width, map.height)
        };
        for y in 0..h {
            for x in 0..w {
                self.force_tile(x, y, -1);
            }
        }
        for (rx, ry, rw, rh) in [
            (3, 7, 6, 2),
            (3, 2, 5, 4),
            (3, 10, 6, 5),
            (5, 6, 2, 1),
            (5, 9, 2, 1),
            (5, 1, 1, 1),
        ] {
            for y in ry..ry + rh {
                for x in rx..rx + rw {
                    self.force_tile(x, y, floor);
                }
            }
        }
        self.force_tile(5, 0, garage);
        if let Some(bed) = self.tile_index("bed") {
            for x in 3..6 {
                self.force_tile(x, 14, bed);
            }
        }
        let item = |sim: &Sim, id: &str| sim.item_index(id).expect("предмет в палитре");
        let (scrap, part, ration) = (
            item(self, "scrap"),
            item(self, "part"),
            item(self, "ration"),
        );
        self.put_item(4, 3, scrap, 20);
        self.put_item(6, 3, scrap, 20);
        self.put_item(4, 5, scrap, 20);
        self.put_item(6, 5, part, 4);
        self.put_item(5, 4, ration, 6);
        {
            let mut q = self.world.query::<(&UnitId, &mut Position)>();
            for (u, mut p) in q.iter_mut(&mut self.world) {
                if u.0 == "excellent" {
                    *p = Position { x: 3, y: 11 };
                }
            }
        }
        let found = self
            .world
            .get_resource::<FoundRules>()
            .map(|f| f.0.clone())
            .unwrap_or_default();
        for cat in found {
            if !self.has_unit(&cat.id) {
                crate::sim::spawn_cat(
                    &mut self.world,
                    &cat.id,
                    &cat.sprite,
                    cat.pos,
                    &cat.perks,
                    &[],
                    &cat.stats,
                    &cat.gear,
                    None,
                );
            }
        }
        self.open_rules();
        let _ = bevy_ecs::system::RunSystemOnce::run_system_once(
            &mut self.world,
            crate::seen::note_seen,
        );
        crate::things::reconcile_world(&mut self.world);
    }

    /// Склад на месте северной комнаты боевого рулсета.
    ///
    /// Со §12.215 стартовая застройка склада не содержит — игрок строит его
    /// сам, когда первая вылазка привозит то, что некуда положить. Тестам,
    /// которые про учёт, плату или уборку, а не про эту дорогу, склад ставится
    /// сразу — и ровно там, где лежит стартовый запас, то есть мир получается
    /// тот же, что был до §12.215.
    fn add_storage(&mut self) {
        let storage = self.tile_index("storage").expect("склад в палитре");
        for y in 2..6 {
            for x in 3..8 {
                self.force_tile(x, y, storage);
            }
        }
    }

    /// Стартовый отряд боевого рулсета, каким он был до §12.349: стол брифинга
    /// якорем в `(3, 10)` и три стартовых кота в его составе.
    ///
    /// С §12.349 стола на старте нет — партия начинается с «Пошарить рядом», а
    /// стол открывается первым выполнением. Тестам, которые про вылазки
    /// отрядом, а не про дорогу к столу, отряд ставится сразу; что стол
    /// открывается «Пошарить», стережёт `the_shipped_ruleset_opens_the_table_by_scavenging`.
    /// Возвращает якорь стола.
    /// Вывести наружу отряд на столе `at` (§12.500): первый кот — его
    /// состав, остальные приданы ему свободными.
    pub(super) fn go_out(&mut self, at: (i32, i32), ids: &[&str], code: i32) -> bool {
        let (lead, rest) = ids.split_first().expect("хоть один кот");
        assert!(self.enlist(lead, at.0, at.1), "{lead} в отряд");
        let units = rest.iter().map(|s| (*s).to_string()).collect();
        self.sortie(vec![at.0, at.1], units, code)
    }

    fn add_squad(&mut self) -> (i32, i32) {
        let def = self.structure_index("muster").expect("место брифинга");
        // Палитровый стол открывается только починенным (§12.418), и Свалку
        // с §12.421 открывает тоже он: в живой партии без него второго стола
        // не бывает, — отмечаем его в журнале застройки.
        if let Some(fixed) = self.tile_index("briefing_table") {
            self.world.resource_mut::<BaseMap>().note_erected(fixed);
        }
        self.force_structure(def, 3, 10);
        let node = self.node_cells_of()[0];
        for id in ["excellent", "sp2", "sp3"] {
            assert!(self.enlist(id, node.0, node.1), "{id} в отряд");
        }
        node
    }

    /// Класс и лаборатория в жилой комнате боевого рулсета.
    ///
    /// Со §12.208 стартовая застройка их не содержит — парту и лабораторию
    /// строит сам игрок, и это первый урок партии. Тестам, которые про науку и
    /// обучение, а не про стройку, класс ставится сразу; что он **доступен с
    /// нулевого тика**, стережёт `the_shipped_ruleset_opens_its_classroom_from_the_start`.
    fn add_classroom(&mut self) {
        let desk = self.tile_index("desk").expect("парта в палитре");
        let lab = self.tile_index("lab").expect("лаборатория в палитре");
        self.force_tile(3, 11, desk);
        self.force_tile(3, 12, lab);
        self.force_tile(4, 12, lab);
    }

    /// Индекс тайла по `id` — для тестов на боевом рулсете, где палитру задаёт
    /// контент, а не схема.
    fn tile_index(&self, id: &str) -> Option<i16> {
        self.palette
            .iter()
            .position(|t| t.id == id)
            .map(|i| i as i16)
    }

    fn set_energy(&mut self, unit: &str, value: i32) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Energy(value));
    }

    fn energy_of(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Energy>(cat).map_or(0, |e| e.0)
    }

    /// Кот занят отдыхом — спит или идёт к лежанке.
    fn is_resting(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Rest>(cat).is_some()
    }

    /// Лежанка, которую кот занял; `None` — не отдыхает или упал где стоял.
    fn rest_spot_of(&mut self, unit: &str) -> Option<(i32, i32)> {
        let cat = self.entity_of(unit);
        self.world.get::<Rest>(cat).and_then(|r| r.spot)
    }

    /// Включить голод: потолок сытости, порог «пора есть» и во сколько раз
    /// быстрее горит бодрость на пустой желудок (§12.36). Всем котам выдаётся
    /// полная сытость. Отдельно от `set_needs`: голод и усталость включаются
    /// порознь, иначе тесты усталости начали бы зависеть от наличия еды.
    fn set_food(&mut self, max: i32, hungry: i32, starve: i32) {
        self.world.insert_resource(FoodRules {
            max,
            drain: 1,
            hungry,
            starve,
        });
        let mut q = self.world.query_filtered::<Entity, With<UnitId>>();
        for cat in q.iter(&self.world).collect::<Vec<_>>() {
            self.world.entity_mut(cat).insert(Fed(max));
        }
    }

    /// Сделать предмет едой: сколько сытости даёт одна штука. В схеме `sim_from`
    /// предметы несъедобны, как тайл бесплатен, — еда это контент рулсета.
    fn set_nutrition(&mut self, item: usize, nutrition: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].nutrition = nutrition;
    }

    fn set_fed(&mut self, unit: &str, value: i32) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Fed(value));
    }

    fn fed_of(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Fed>(cat).map_or(0, |f| f.0)
    }

    /// Кот идёт к куче с едой (§12.36).
    fn is_eating(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Eating>(cat).is_some()
    }

    /// Включить ранения: потолок здоровья, порог выбывания и заживление вне
    /// лазарета (§12.37). Всем котам выдаётся полное здоровье. Отдельно от
    /// `set_needs` и `set_food`: три шкалы включаются порознь, иначе тесты
    /// усталости начали бы зависеть от наличия лазарета.
    fn set_health_rules(&mut self, max: i32, hurt: i32, mend: i32) {
        self.world.insert_resource(HealthRules { max, hurt, mend });
        let mut q = self.world.query_filtered::<Entity, With<UnitId>>();
        for cat in q.iter(&self.world).collect::<Vec<_>>() {
            self.world.entity_mut(cat).insert(Health(max));
        }
    }

    fn set_health(&mut self, unit: &str, value: i32) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Health(value));
    }

    fn health_of(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        self.world.get::<Health>(cat).map_or(0, |h| h.0)
    }

    /// Сделать тайл койкой лазарета: сколько здоровья он возвращает за тик.
    fn set_heal(&mut self, tile: i16, rate: i32) {
        self.tile_rule(tile, |r| r.heal = rate);
    }

    /// Кот выбыл — лежит или идёт в лазарет.
    fn is_healing(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Healing>(cat).is_some()
    }

    /// Койка, которую занял раненый; `None` — лёг где стоял или здоров.
    fn ward_of(&mut self, unit: &str) -> Option<(i32, i32)> {
        let cat = self.entity_of(unit);
        self.world.get::<Healing>(cat).and_then(|h| h.spot)
    }

    /// Кто лечит этого кота; `None` — медика нет или кот здоров.
    fn medic_of(&mut self, unit: &str) -> Option<String> {
        let cat = self.entity_of(unit);
        let medic = self.world.get::<Healing>(cat)?.medic?;
        self.world.get::<UnitId>(medic).map(|u| u.0.clone())
    }

    /// Кот лечит кого-то — идёт к раненому или уже стоит у койки.
    fn is_treating(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Treating>(cat).is_some()
    }

    /// Дописать миссии урон: во сколько здоровья обходится полный провал.
    fn set_mission_harm(&mut self, mission: usize, harm: i32) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.harm = harm;
        }
    }

    /// Сделать тайл шлюзом: отсюда отряд уходит на миссию и сюда возвращается.
    ///
    /// С §12.279 отряд держит место брифинга, а шлюз — только дверь. Тайл здесь
    /// становится **и тем и другим**: место брифинга из одной клетки, которое само
    /// же и дверь, — то есть ровно гараж до §12.279, и тесты вылазок не знают о
    /// рассадке. Раздельные стол и шлюз ставит `set_muster`.
    fn set_gate(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| {
            r.gate = on;
            r.muster = on;
        });
    }

    /// Сделать тайл местом сбора без двери (§12.279): здесь отряд садится, а
    /// уходит через ближайший шлюз (`set_exit`).
    fn set_muster(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.muster = on);
    }

    /// Сколько тиков отряд сидит за столом этого тайла, прежде чем встать
    /// (§12.280). В схеме ноль — встают сразу.
    fn set_brief(&mut self, tile: i16, ticks: i32) {
        self.tile_rule(tile, |r| r.brief = ticks);
    }

    /// Сделать тайл шлюзом без места брифинга (§12.279): дверь, но не отряд.
    fn set_exit(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.gate = on);
    }

    /// Сделать тайл рацией: на такой клетке дежурят, и она даёт отряду в поле
    /// прибавку к силе (§12.60).
    ///
    /// **Слота вылазки она не даёт** с §12.152 — его держит гараж (`set_gate`),
    /// — поэтому тестам, которым нужна только вылазка, рация не нужна вовсе.
    /// В схеме `sim_from` раций нет, как нет ни шлюза, ни мастерской; а сила
    /// связи у них ноль (`set_comms`), то есть дежурить незачем и раздатчик
    /// никого к ним не зовёт.
    fn set_relay(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.relay = on);
    }

    /// Сила связи у тайла — то же число, которое читает `duty_gain`.
    fn comms_of_tile(&self, tile: i16) -> i32 {
        self.world.resource::<TileRules>().comms_of(tile)
    }

    /// Сколько силы даёт полное дежурство на этом тайле (§12.60). В схеме
    /// `sim_from` это ноль, как ноль у навыков и рынка: узел даёт слот, но
    /// дежурить на нём незачем, и раздатчик к нему никого не зовёт.
    fn set_comms(&mut self, tile: i16, power: i32) {
        self.tile_rule(tile, |r| r.comms = power);
    }

    /// Выключить связь на боевом рулсете: механика в этом тесте — шум.
    ///
    /// Тот же приём, что `without_timeline` (§12.28): мир по расписанию и
    /// дежурный у рации мешают мерить чужую механику, и глушить их надо явно, а
    /// не подгонять под них контент.
    fn without_comms(&mut self) {
        let mut rules = self.world.resource_mut::<TileRules>();
        for rule in rules.0.iter_mut() {
            rule.comms = 0;
        }
    }

    /// На каком узле дежурит кот, если дежурит.
    fn duty_of(&mut self, unit: &str) -> Option<(i32, i32)> {
        let mut q = self.world.query::<(&UnitId, &OnDuty)>();
        q.iter(&self.world)
            .find(|(id, _)| id.0 == unit)
            .map(|(_, d)| d.spot)
    }

    /// Какой вылазке обещан дежурный (§12.468). Отряд, которого звали столом,
    /// отвечается этим столом (`Team::alias`) — тесты адресуют отряд столом.
    fn post_of(&mut self, unit: &str) -> Option<(i32, i32)> {
        let spot = {
            let mut q = self.world.query::<(&UnitId, &Posted)>();
            q.iter(&self.world)
                .find(|(id, _)| id.0 == unit)
                .map(|(_, p)| p.spot)
        };
        spot.map(|k| self.table_of(k))
    }

    /// Стол, которым звали отряд (`Team::alias`), а не нашли — сам ключ.
    fn table_of(&self, key: (i32, i32)) -> (i32, i32) {
        self.world
            .resource::<Teams>()
            .get(key)
            .and_then(|t| t.alias)
            .unwrap_or(key)
    }

    /// Дежурный ли кот связист (§12.468).
    /// Специализация кота ключом (§12.475): `""` · `radio` · `science`.
    fn role_key(&mut self, unit: &str) -> &'static str {
        let cat = self.entity_of(unit);
        self.role_of(cat).key()
    }

    /// Ворота специализации ровно так, как их видит слот в штабе (§12.475).
    fn role_gate_of(&mut self, unit: &str, role: &str) -> &'static str {
        let cat = self.entity_of(unit);
        self.role_gate(cat, Spec::from_key(role).expect("ключ роли"))
    }

    fn is_on_call(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.on_call(cat)
    }

    /// Обещан ли дежурный вылазке с её сбора (§12.468).
    fn is_lent(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Posted>(cat).is_some_and(|p| !p.picked)
    }

    /// Подхватил ли кот отряд уже в поле (§12.515).
    fn is_picked(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Posted>(cat).is_some_and(|p| p.picked)
    }

    /// В отряде какого узла кот числится (§12.61).
    /// Индекс заказа по `id` — для тестов на боевом рулсете.
    fn mission_index(&self, id: &str) -> Option<usize> {
        self.missions.iter().position(|m| m.id == id)
    }

    fn enlisted_at(&mut self, unit: &str) -> Option<(i32, i32)> {
        let spot = {
            let mut q = self.world.query::<(&UnitId, &Enlisted)>();
            q.iter(&self.world)
                .find(|(id, _)| id.0 == unit)
                .map(|(_, c)| c.spot)
        };
        spot.map(|k| self.table_of(k))
    }

    /// Постоянный состав отряда этого гаража — ровно то, что возьмёт
    /// `launch_node` и что увидит в панели игрок (§12.61, §12.152).
    fn roster_at(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<(&UnitId, &Enlisted)>();
        let mut crew: Vec<String> = q
            .iter(&self.world)
            .filter(|(_, c)| c.spot == (x, y))
            .map(|(id, _)| id.0.clone())
            .collect();
        crew.sort_unstable();
        crew
    }

    /// Набежавшая связь у вылазки по этому заказу (§12.60).
    fn covered_of(&mut self, def: usize) -> Option<i32> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).find(|m| m.def == def).map(|m| m.saved)
    }

    /// Сколько узлов связи построено — потолок одновременных вылазок (§12.59).
    fn relay_count(&mut self) -> usize {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|&(x, y)| rules.is_relay_node(map.tile_at(x, y)))
            .count()
    }

    /// Сколько на базе шлюзов — то же число, что уезжает в снимок (`gates`) и
    /// служит виду причиной словом (§12.53): снесли все гаражи — уйти некуда.
    fn gate_count(&mut self) -> usize {
        let owners = self.owners_now();
        crate::missions::node_count(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
        )
    }

    /// Сколько вылазок идёт прямо сейчас — занятых слотов (§12.59).
    fn raid_count(&mut self) -> usize {
        let mut q = self.world.query_filtered::<Entity, With<Mission>>();
        q.iter(&self.world).count()
    }

    /// Идёт ли вылазка по этому заказу и сколько ей осталось.
    fn raid_left(&mut self, def: usize) -> Option<i32> {
        let pace = self.field_pace();
        let mut q = self.world.query::<&Mission>();
        let sites = self.world.resource::<SiteRules>();
        q.iter(&self.world)
            .find(|m| m.def == def)
            .map(|m| left_of(m, pace, sites))
    }

    /// Ходить на заказ, пока известность не дорастёт до `fame`.
    fn raid_for_fame(&mut self, def: usize, squad: &[&str], fame: i32) {
        for _ in 0..12 {
            if self.fame() >= fame {
                return;
            }
            let squad = squad.iter().map(|s| s.to_string()).collect();
            assert!(self.launch(def, squad), "заказ открыт");
            self.tick_until_home();
        }
        panic!("известность не выросла до {fame}: {}", self.fame());
    }

    /// Тикать, пока все вылазки не вернутся.
    fn tick_until_home(&mut self) {
        for _ in 0..5000 {
            if self.raid_count() == 0 {
                return;
            }
            self.tick();
        }
        panic!("отряд не вернулся");
    }

    /// Карманы вещи (§12.650).
    fn set_pockets(&mut self, item: usize, pockets: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].pockets = pockets;
    }

    /// Сделать предмет снаряжением: сколько силы он даёт отряду (§12.29).
    /// В схеме `sim_from` предметы бессильны, как тайл бесплатен: снаряжение —
    /// контент рулсета, и тесты чужих механик о нём не знают.
    fn set_force(&mut self, item: usize, force: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].force = force;
    }

    /// Сделать предмет аптечкой: сколько заживления за тик он добавляет
    /// израсходованным (§12.47). Ноль — обычный предмет.
    fn set_mends(&mut self, item: usize, mends: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].mends = mends;
    }

    /// Свойства сбора образцов у предмета (§12.256): прибор (`collects`),
    /// личная вещь (`personal`) и добыча только с прибором (`collected`).
    fn set_item_traits(&mut self, item: usize, collects: i32, personal: bool, collected: bool) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].collects = collects;
        rules.0[item].personal = personal;
        // В схеме палитра возможностей одна — «сбор» под индексом 0 (§12.260):
        // прибор вешает его на отряд, а `collected` его требует.
        rules.0[item].grants = u64::from(collects > 0);
        rules.0[item].collected = collected.then_some(0);
    }

    /// Сила надетого, когда кот доберёт приписанное (§12.293) — тем же
    /// выражением, что снимок кладёт в `raid_force_next`.
    fn planned_force_of(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        let plan = self.outfit_plan();
        crate::gear::planned_force(
            self.world.resource::<ItemRules>(),
            self.world.get::<Gear>(cat),
            plan.coming(cat),
        )
    }

    /// Чего коту не хватит из приписанного (§12.293) — ровно как `outfit_short`
    /// в снимке.
    fn outfit_short_of(&mut self, unit: &str) -> Vec<usize> {
        self.outfit_plan().short_of(unit).to_vec()
    }

    /// Прогноз узла «сейчас» и «станет» (§12.293): сила отряда и сила по заказам —
    /// теми же выражениями, что снимок кладёт в `NodeSnap`.
    fn node_forecast(&mut self, x: i32, y: i32, planned: bool) -> (i32, Vec<i32>) {
        let plan = planned.then(|| self.outfit_plan());
        let force = self.node_forces_by(x, y, plan.as_ref()).iter().sum();
        (force, self.node_powers_by(x, y, plan.as_ref()))
    }

    /// Слот вещи на коте (§12.293): в нём одна вещь.
    fn set_slot(&mut self, item: usize, slot: &str) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].slot = slot.to_string();
    }

    /// Прибор собирает весь запас на отряд (§12.266), как анализатор Антенны.
    fn set_sweeps(&mut self, item: usize) {
        self.world.resource_mut::<ItemRules>().0[item].sweeps = true;
    }

    /// Надеть на кота вещи мимо шаблона — как личную вещь кандидата (§12.256).
    fn put_gear(&mut self, unit: &str, items: &[usize]) {
        let cat = self.entity_of(unit);
        self.world.entity_mut(cat).insert(Gear(items.to_vec()));
        // Вещи с полной прочностью родит сверка (§12.317) — сразу, а не тиком.
        crate::things::reconcile_world(&mut self.world);
    }

    /// Завести перк с вычетом дороги (§12.256): в схеме перков-чисел нет.
    fn set_perk_road(&mut self, id: &str, road: i32) {
        self.world.resource_mut::<PerkRules>().0.push(PerkRule {
            id: id.to_string(),
            road,
            ..Default::default()
        });
    }

    /// Выдать коту перки (§12.256): у кота из схемы их нет вовсе.
    fn set_perks(&mut self, unit: &str, perks: &[&str]) {
        let cat = self.entity_of(unit);
        let perks = perks.iter().map(|p| p.to_string()).collect();
        self.world.entity_mut(cat).insert(Perks(perks));
    }

    /// Дорога ушедшей вылазки, замороженная на уходе (§12.256); `None` — миссии
    /// нет.
    fn mission_travel(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world)
            .next()
            .map(|m| m.span - m.field.work_span)
    }

    /// Приписать **всем** котам мира одни и те же вещи (§12.268) — мимо ворот
    /// команды, как делал прежний общий шаблон. Коты, пришедшие позже, без
    /// приписки.
    /// Умение, без которого вещь не носят (§12.269).
    fn set_item_skill(&mut self, item: usize, skill: usize, level: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].skills = vec![(skill, level)];
    }

    /// Порог учителя в домене (§12.269): с какого уровня кот учит у парты.
    fn set_tutor(&mut self, skill: usize, level: i32) {
        let mut rules = self.world.resource_mut::<SkillRules>();
        if let Some(rule) = rules.0.get_mut(skill) {
            rule.tutor = level;
        }
    }

    fn outfit_all(&mut self, items: &[usize]) {
        let mut q = self.world.query_filtered::<Entity, With<UnitId>>();
        let cats: Vec<Entity> = q.iter(&self.world).collect();
        for cat in cats {
            self.world.entity_mut(cat).insert(Outfit(items.to_vec()));
        }
    }

    /// Приписка снаряжения (§12.268), как её видит окно «Личное дело».
    fn outfit_of(&mut self, unit: &str) -> Vec<usize> {
        let cat = self.entity_of(unit);
        self.world
            .get::<Outfit>(cat)
            .map(|o| o.0.clone())
            .unwrap_or_default()
    }

    /// Ворота приписки (§12.268) тегом — ровно как их видит кнопка.
    fn outfit_gate(&mut self, unit: &str, item: usize, on: bool) -> &'static str {
        let cat = self.entity_of(unit);
        crate::gear::outfit_gate(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<Seen>(),
            self.world.resource::<SkillRules>(),
            item,
            on,
            self.world.get::<Away>(cat).is_some(),
            self.world.get::<Gear>(cat),
            self.world.get::<Skills>(cat),
            &self.belt_of(cat),
        )
    }

    /// Сколько выходов осталось надетой вещи (§12.268); `None` — не надета.
    fn wear_left(&mut self, unit: &str, item: usize) -> Option<i32> {
        let cat = self.entity_of(unit);
        if !self.world.get::<Gear>(cat).is_some_and(|g| g.has(item)) {
            return None;
        }
        // Прочность живёт на самой вещи (§12.317); у вещи без `wear` её нет.
        let mut q = self.world.query::<(&Thing, &Place, &Wear)>();
        Some(
            q.iter(&self.world)
                .find(|(t, p, _)| t.item == item && **p == Place::Worn(cat))
                .map_or(0, |(.., w)| w.0),
        )
    }

    /// Прочность каждой вещи предмета на месте `at`, по возрастанию (§12.317).
    fn wears_in(&mut self, at: Place, item: usize) -> Vec<i32> {
        let mut q = self.world.query::<(&Thing, &Place, Option<&Wear>)>();
        let mut v: Vec<i32> = q
            .iter(&self.world)
            .filter(|(t, p, _)| t.item == item && **p == at)
            .map(|(.., w)| w.map_or(0, |w| w.0))
            .collect();
        v.sort_unstable();
        v
    }

    /// Прочность вещей предмета в куче на клетке, по возрастанию (§12.317).
    fn wears_at(&mut self, x: i32, y: i32, item: usize) -> Vec<i32> {
        self.wears_in(Place::Floor(x, y), item)
    }

    /// Прочность **всех** вещей предмета, где бы они ни были, по возрастанию
    /// (§12.317): переходы её не меняют, меняют только износ и трата.
    fn wears_of(&mut self, item: usize) -> Vec<i32> {
        let mut q = self.world.query::<(&Thing, Option<&Wear>)>();
        let mut v: Vec<i32> = q
            .iter(&self.world)
            .filter(|(t, _)| t.item == item)
            .map(|(_, w)| w.map_or(0, |w| w.0))
            .collect();
        v.sort_unstable();
        v
    }

    /// Заряды всех вещей предмета, где бы они ни были, по возрастанию (§12.317).
    fn charges_of(&mut self, item: usize) -> Vec<i32> {
        let mut q = self.world.query::<(&Thing, Option<&Charges>)>();
        let mut v: Vec<i32> = q
            .iter(&self.world)
            .filter(|(t, _)| t.item == item)
            .map(|(_, c)| c.map_or(0, |c| c.0))
            .collect();
        v.sort_unstable();
        v
    }

    /// Поносить вещи кучи (§12.317): прочность по штуке, как если бы их уже
    /// надевали. Вещи сперва рождает сверка — как родил бы первый тик.
    fn set_wears_at(&mut self, x: i32, y: i32, item: usize, wears: &[i32]) {
        crate::things::reconcile_world(&mut self.world);
        let mut q = self.world.query::<(Entity, &Thing, &Place)>();
        let found: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, t, p)| t.item == item && **p == Place::Floor(x, y))
            .map(|(e, ..)| e)
            .collect();
        assert_eq!(found.len(), wears.len(), "вещей в куче не столько");
        for (e, &w) in found.into_iter().zip(wears) {
            self.world.entity_mut(e).insert(Wear(w));
        }
    }

    /// Початые аптечки (§12.317): заряды по штуке в куче на клетке.
    fn set_charges_at(&mut self, x: i32, y: i32, item: usize, charges: &[i32]) {
        crate::things::reconcile_world(&mut self.world);
        let mut q = self.world.query::<(Entity, &Thing, &Place)>();
        let found: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, t, p)| t.item == item && **p == Place::Floor(x, y))
            .map(|(e, ..)| e)
            .collect();
        assert_eq!(found.len(), charges.len(), "вещей в куче не столько");
        for (e, &c) in found.into_iter().zip(charges) {
            self.world.entity_mut(e).insert(Charges(c));
        }
    }

    /// Сколько зарядов у новой вещи (§12.317): в схеме — ноль, тратится целиком.
    fn set_uses(&mut self, item: usize, uses: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].uses = uses;
    }

    /// Сделать вещь личной (§12.256): не снимается, не ломается, не изнашивается.
    fn set_personal(&mut self, item: usize) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].personal = true;
    }

    /// С чем кандидат приходит надетым (§12.256, §12.268).
    fn set_recruit_gear(&mut self, recruit: usize, items: &[usize]) {
        self.world.resource_mut::<RecruitRules>().0[recruit].gear = items.to_vec();
    }

    /// Сколько выходов выдерживает вещь (§12.268): в схеме — ноль, вечная.
    fn set_wear(&mut self, item: usize, wear: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        rules.0[item].wear = wear;
    }

    /// Убрать кучу с клетки целиком — как если бы её унесли, пока кот шёл.
    fn take_item(&mut self, x: i32, y: i32, item: usize) {
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let piles: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, p, s)| (p.x, p.y) == (x, y) && s.item == item)
            .map(|(e, ..)| e)
            .collect();
        for pile in piles {
            self.world.entity_mut(pile).despawn();
        }
    }

    /// Кот идёт за вещью из шаблона (§12.34).
    fn is_equipping(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Equipping>(cat).is_some()
    }

    /// Что надето на коте, в порядке шаблона.
    fn gear_of(&mut self, unit: &str) -> Vec<usize> {
        let cat = self.entity_of(unit);
        self.world
            .get::<Gear>(cat)
            .map(|g| g.items().collect())
            .unwrap_or_default()
    }

    /// Завести миссию в мире теста: размер отряда, длительность и добыча.
    /// Она **безопасна и бесплатна** (`danger`/`toll` в нулях), как бесплатен
    /// тайл в `sim_from`: тесты сбора отряда об исходе ничего не знают.
    /// Вернёт её индекс — им же зовётся `launch`.
    fn set_mission(&mut self, squad: usize, ticks: i32, loot: &[(usize, i32)]) -> usize {
        self.set_risky_mission(squad, ticks, 0, 0, loot)
    }

    // ── Карта внешнего мира (§12.198) ────────────────────────────────────

    /// Завести участок: подпись и гекс на карте штаба (§12.494). База — в
    /// гексе `[0, 0]` (`SiteRules::1` по умолчанию); соседство — расстояние по
    /// гексам, а не список.
    /// Радиус области очага на участке (§12.494); ноль у чистого.
    fn set_site(&mut self, label: &str, at: (i32, i32)) -> usize {
        let _ = label; // подпись — подача, ядро её не читает
        let mut rules = self.world.resource_mut::<SiteRules>();
        rules.0.push(SiteRule {
            at: [at.0, at.1],
            road: Vec::new(),
        });
        self.world.resource::<SiteRules>().0.len() - 1
    }

    /// Гекс участка (§12.495).
    fn site_hex(&self, site: usize) -> Hex {
        self.world.resource::<SiteRules>().0[site].at
    }

    /// Ключ гекса участка — тот, каким вид называет цель зачистки.
    fn site_code(&self, site: usize) -> i32 {
        crate::hex::spot_code(self.site_hex(site))
    }

    /// Что горит на гексе: `(порода, ступень, корень ли)`; `None` — чисто.
    fn blight_cell(&self, cell: Hex) -> Option<(usize, i32, bool)> {
        self.world
            .resource::<Blights>()
            .at(cell)
            .map(|b| (b.def, b.stage, b.is_root(cell)))
    }

    /// Сколько гексов горит всего.
    fn blight_count(&self) -> usize {
        self.world.resource::<Blights>().cells.len()
    }

    /// Снять очаг с участка мимо зачистки, без выжженной земли — «очаг
    /// зачистили с соседнего гаража». Корень уносит весь очаг, край — себя:
    /// это короткий путь теста, в мире сироты угасают сами (§12.496).
    fn clear_blight(&mut self, site: usize) {
        let cell = self.site_hex(site);
        let mut blights = self.world.resource_mut::<Blights>();
        let Some(b) = blights.at(cell) else {
            return;
        };
        if b.is_root(cell) {
            blights.cells.retain(|_, c| c.root != cell);
        } else {
            blights.cells.remove(&cell);
        }
    }

    /// Выставить ступень очагу на гексе участка.
    fn set_blight_stage(&mut self, site: usize, stage: i32) {
        let cell = self.site_hex(site);
        if let Some(b) = self.world.resource_mut::<Blights>().cells.get_mut(&cell) {
            b.stage = stage;
        }
    }

    /// Выжженная земля на гексе участка (§12.323).
    fn site_ward(&self, site: usize) -> u64 {
        self.world
            .resource::<Blights>()
            .ward_at(self.site_hex(site))
    }

    /// Завести породу очага: тиков на ступень, предел, расползается ли и
    /// насколько ступень тяжелее для зачистки.
    fn set_blight_kind(&mut self, grows: u64, stages: i32, spreads: bool, danger: i32) -> usize {
        let mut rules = self.world.resource_mut::<BlightRules>();
        rules.0.push(BlightRule {
            grows,
            stages,
            spreads,
            danger,
            // Как у «Биозаражения»: земля отдыхает круг роста, неполная доля сбивает ступень.
            ward: grows,
            partial: crate::ruleset::PartialEnd::Rank,
        });
        rules.0.len() - 1
    }

    /// Посадить очаг на участок — то же, что делает стартовый посев рулсета и
    /// событие таймлайна.
    fn seed_blight(&mut self, site: usize, kind: usize) -> bool {
        let cell = self.site_hex(site);
        self.world.resource_mut::<Blights>().seed(cell, kind)
    }

    /// Что на участке: `(порода, ступень)`; `None` — чисто.
    /// Разведан ли участок (§12.320) — ровно то, что уходит в `SiteSnap::met`.
    fn site_met(&self, site: usize) -> bool {
        self.world.resource::<SitesMet>().met(site)
    }

    fn blight_at(&self, site: usize) -> Option<(usize, i32)> {
        self.world
            .resource::<Blights>()
            .at(self.site_hex(site))
            .map(|b| (b.def, b.stage))
    }

    /// Сколько тиков очаг живёт на нынешней ступени — им меряется, сбросился ли
    /// счётчик после шага.
    fn blight_age(&self, site: usize) -> u64 {
        self.world
            .resource::<Blights>()
            .at(self.site_hex(site))
            .map_or(0, |b| b.age)
    }

    /// Привязать заказ к участку (§12.198): заражённый участок свои заказы
    /// закрывает.
    fn set_mission_site(&mut self, def: usize, site: usize) {
        if let Some(rule) = self.world.resource_mut::<MissionRules>().0.get_mut(def) {
            rule.target = Target::Site(site);
        }
    }

    /// Сделать заказ зачисткой этой породы: он открыт там, где очаг, и его
    /// сложность растёт со ступенью.
    fn set_mission_cleanses(&mut self, def: usize, kind: usize) {
        if let Some(rule) = self.world.resource_mut::<MissionRules>().0.get_mut(def) {
            rule.target = Target::Blight(Some(kind));
            rule.effects = vec![Effect::Clear];
        }
    }

    /// Сделать зачистку зачисткой **входа** (§12.497): цель — только гекс базы.
    fn set_mission_home(&mut self, def: usize) {
        if let Some(rule) = self.world.resource_mut::<MissionRules>().0.get_mut(def) {
            rule.target = Target::Entrance;
        }
    }

    /// Посадить очаг на гекс базы (§12.497) — то, что делает дошедший фронт.
    fn seed_home(&mut self, kind: usize) -> bool {
        let home = self.world.resource::<SiteRules>().1;
        self.world.resource_mut::<Blights>().seed(home, kind)
    }

    /// Что на гексе базы: `(порода, ступень)`; `None` — вход чист.
    fn home_blight(&self) -> Option<(usize, i32)> {
        let home = self.world.resource::<SiteRules>().1;
        self.world
            .resource::<Blights>()
            .at(home)
            .map(|b| (b.def, b.stage))
    }

    /// Прогноз участка ровно так, как его видит снимок (§12.198): что будет
    /// следующим шагом, через сколько тиков и куда расползётся.
    fn site_step(&self, site: usize) -> Option<(Step, u64)> {
        crate::sites::site_step(
            self.world.resource::<BlightRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            site,
        )
    }

    /// Кто на базе, по `id` и по алфавиту — порядок обхода ECS недетерминирован.
    fn unit_ids(&mut self) -> Vec<String> {
        let mut q = self.world.query::<&UnitId>();
        let mut out: Vec<String> = q.iter(&self.world).map(|u| u.0.clone()).collect();
        out.sort();
        out
    }

    /// Прогноз заказа на зачистку по конкретной цели — ровно так, как его видит
    /// кнопка в штабе: `(сложность, доля, провал)`.
    fn aim_forecast(
        &mut self,
        at: (i32, i32),
        def: usize,
        site: usize,
    ) -> Option<(i32, i32, bool)> {
        self.node_aims(at.0, at.1)
            .into_iter()
            .find(|a| a.def == def && a.spot == self.site_code(site))
            .map(|a| (a.danger, a.share, a.failed))
    }

    /// Куда пойдёт этот заказ, если игрок не назвал участок, — тем же
    /// выражением, каким цель выберет заявка и правило автовылазки.
    fn raid_aim(&self, def: usize) -> Option<usize> {
        aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            None,
        )
        .and_then(|(site, _)| site)
    }

    /// Куда пойдёт зачистка, если игрок не назвал гекс (§12.495).
    fn raid_spot(&self, def: usize) -> Option<Hex> {
        aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            None,
        )
        .and_then(|(_, spot)| spot)
    }

    /// Гекс-цель идущей вылазки.
    fn mission_spot(&mut self) -> Option<Hex> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).next().and_then(|m| m.spot)
    }

    /// Куда отряд ушёл на самом деле — замороженная цель идущей вылазки.
    fn mission_site(&mut self) -> Option<usize> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).next().and_then(|m| m.site)
    }

    /// Миссия со сложностью и платой — для тестов исхода (§12.23).
    fn set_risky_mission(
        &mut self,
        squad: usize,
        ticks: i32,
        danger: i32,
        toll: i32,
        loot: &[(usize, i32)],
    ) -> usize {
        let mut rules = self.world.resource_mut::<MissionRules>();
        // Вилки состава и работы на месте у синтетической вылазки нет: `squad`
        // задаёт и минимум, и предел, а весь срок это одна дорога (§12.70). То
        // есть тесты чужих механик видят ровно то поведение, что было до §12.70,
        // — как `TileRules` в схеме `sim_from` не знает ни цены, ни ёмкости.
        // Вилку заводит `set_squad_range`, работу на месте — `set_mission_work`.
        rules.0.push(MissionRule {
            squad,
            squad_max: squad,
            travel: ticks,
            danger,
            toll,
            loot: loot.to_vec(),
            // Провал оставляет пленного, как у заказов на участке (§12.40).
            effects: vec![Effect::Capture],
            ..MissionRule::default()
        });
        rules.0.len() - 1
    }

    /// Ступени врождённого параметра (§12.70): на каких значениях он начинает
    /// работать прямо сейчас, а не потолком.
    fn set_stat_steps(&mut self, stat: &str, steps: &[i32]) {
        let mut rules = self.world.resource_mut::<StatRules>();
        match rules.0.iter_mut().find(|r| r.id == stat) {
            Some(rule) => rule.steps = steps.to_vec(),
            None => rules.0.push(StatRule {
                id: stat.to_string(),
                steps: steps.to_vec(),
            }),
        }
    }

    /// Вилка состава: сколько нужно и сколько бригада уведёт (§12.70).
    fn set_squad_range(&mut self, mission: usize, min: usize, max: usize) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.squad = min;
            rule.squad_max = max;
        }
    }

    /// Срок заказа для отряда из `paws` лап — тем же выражением, каким он
    /// замёрзнет на уходе (§12.70). Нужен там, где цена недокомплекта меряется
    /// сроком, а не долей (§12.113).
    fn mission_span_of(&self, mission: usize, paws: usize) -> i32 {
        self.world
            .resource::<MissionRules>()
            .0
            .get(mission)
            .map_or(0, |r| {
                crate::missions::duration(r, paws, crate::missions::Crew::default())
            })
    }

    /// Сколько штук предмета в тик даёт лучшая по нему вылазка, при полном
    /// отряде и полном успехе (§12.158). Верхняя оценка добычи: сторож меряет
    /// ею срок, а не баланс, — вылазки не ходят без перерыва, коты спят и едят.
    fn best_loot_rate(&self, item: usize) -> f64 {
        self.world
            .resource::<MissionRules>()
            .0
            .iter()
            .enumerate()
            .filter_map(|(def, rule)| {
                let count = rule.loot.iter().find(|&&(i, _)| i == item)?.1;
                let span = self.mission_span_of(def, rule.squad_max.max(1));
                (span > 0).then_some(count as f64 / span as f64)
            })
            .fold(0.0, f64::max)
    }

    /// Разведка (§12.113): сила отряда считается по лучшему, а опасность растёт
    /// с числом лап. В схеме `sim_from` таких заказов нет, как нет и вылазок.
    fn set_stealth_mission(&mut self, mission: usize) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.stealth = true;
        }
    }

    /// Дорога заказа (без работы на месте) — чтобы развести сроки двух отрядов.
    fn set_mission_ticks(&mut self, mission: usize, ticks: i32) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        rules.0[mission].travel = ticks;
    }

    /// Работа на месте в очках: её отряд вырабатывает сообща (§12.70).
    fn set_mission_work(&mut self, mission: usize, work: i32) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.work = work;
        }
    }

    /// Запас места в полных ходках и срок возвращения одной (§12.546).
    fn set_reserve(&mut self, mission: usize, loads: i32, regrows: u32) {
        let rule = &mut self.world.resource_mut::<MissionRules>().0[mission];
        rule.reserve = loads;
        rule.regrows = regrows;
    }

    /// Сколько штук каждого предмета ещё лежит на месте.
    fn reserve_left(&self, mission: usize) -> Vec<(usize, i32)> {
        let rule = &self.world.resource::<MissionRules>().0[mission];
        self.world.resource::<Reserves>().stock(mission, rule).0
    }

    /// Брошенная работа отдаёт добычу по отработанному (§12.545).
    fn set_partial(&mut self, mission: usize) {
        self.world.resource_mut::<MissionRules>().0[mission].partial = true;
    }

    /// Убывающая добыча заказа (§12.349): порции по выполнениям и круг пола.
    fn set_yields(
        &mut self,
        mission: usize,
        yields: &[&[(usize, i32)]],
        floor: &[&[(usize, i32)]],
    ) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        let rule = &mut rules.0[mission];
        rule.yields = yields.iter().map(|y| y.to_vec()).collect();
        rule.floor = floor.iter().map(|y| y.to_vec()).collect();
    }

    /// Сколько раз выполнен заказ (§12.349).
    fn tally_of(&self, mission: usize) -> usize {
        self.world.resource::<RaidTally>().of(mission)
    }

    /// Заказ без отряда (§12.349): цель — сама база.
    fn set_nearby(&mut self, mission: usize) {
        let rule = &mut self.world.resource_mut::<MissionRules>().0[mission];
        rule.target = Target::Base;
        rule.effects.clear();
    }

    /// Сюжетный «приходи один» (§12.367): пойти может только этот кот.
    fn set_alone(&mut self, mission: usize, unit: &str) {
        self.world.resource_mut::<MissionRules>().0[mission].alone = Some(unit.to_string());
    }

    /// Заказ открывается выполненным заказом `after` (§12.367).
    fn set_raided(&mut self, mission: usize, after: usize) {
        self.world.resource_mut::<MissionRules>().0[mission].raided = Some(after);
    }

    /// Кот-находка (§12.367): ждёт на заказе `mission` и придёт к шлюзу.
    fn set_found(&mut self, id: &str, mission: usize) {
        if self.world.get_resource::<FoundRules>().is_none() {
            self.world.insert_resource(FoundRules::default());
        }
        self.world.resource_mut::<FoundRules>().0.push(FoundCat {
            id: id.to_string(),
            sprite: String::new(),
            perks: Vec::new(),
            stats: Vec::new(),
            gear: Vec::new(),
            mission,
            pos: (0, 0),
        });
    }

    /// Кто в снимке «Пошарить рядом» свободен идти (§12.349), по порядку.
    fn nearby_free(&mut self) -> Vec<String> {
        self.nearby_snaps()
            .into_iter()
            .next()
            .map(|n| n.free)
            .unwrap_or_default()
    }

    /// Идёт ли сейчас заказ без отряда (§12.349).
    fn mission_is_nearby(&mut self) -> bool {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).any(|m| m.solo)
    }

    /// Вылазка за своим (§12.40): за добычей не ходит, зато возвращает пленных.
    /// В схеме `sim_from` такой миссии нет, как нет и вылазок вообще, — значит
    /// и плена в чужих тестах не случается.
    fn set_rescue_mission(&mut self, squad: usize, ticks: i32, danger: i32) -> usize {
        let m = self.set_risky_mission(squad, ticks, danger, 0, &[]);
        let mut rules = self.world.resource_mut::<MissionRules>();
        rules.0[m].target = Target::Captive;
        rules.0[m].effects = vec![Effect::Free];
        m
    }

    /// Посадить кота в плен или вернуть домой руками — чтобы не гонять ради
    /// этого целую провальную вылазку. Плен это `Away` **без** `Squad`
    /// (§12.40), и снимаются оба вместе.
    fn set_captive(&mut self, unit: &str, on: bool) {
        let cat = self.entity_of(unit);
        if on {
            self.world
                .entity_mut(cat)
                .insert((Captive { site: None }, Away));
        } else {
            self.world.entity_mut(cat).remove::<(Captive, Away)>();
        }
    }

    /// Кот остался в плену: провал не смог унести его домой (§12.40).
    fn is_captive(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Captive>(cat).is_some()
    }

    /// Вылазки за своим из рулсета: индекс, отряд, сложность, порог известности.
    fn rescue_missions(&self) -> Vec<(usize, usize, i32, i32)> {
        self.world
            .resource::<MissionRules>()
            .0
            .iter()
            .enumerate()
            .filter(|(_, r)| r.for_captive())
            .map(|(i, r)| (i, r.squad, r.danger, r.requires))
            .collect()
    }

    /// Сколько всего котов у базы — включая тех, кого на базе сейчас нет.
    fn unit_count(&mut self) -> usize {
        let mut q = self.world.query::<&UnitId>();
        q.iter(&self.world).count()
    }

    /// Дописать миссии известность: сколько даёт и сколько требует (§12.24).
    fn set_mission_fame(&mut self, mission: usize, gives: i32, requires: i32) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.fame = gives;
            rule.requires = requires;
        }
    }

    fn fame(&self) -> i32 {
        self.world.resource::<Fame>().0
    }

    fn money(&self) -> i32 {
        self.world.resource::<Money>().0
    }

    fn set_money(&mut self, value: i32) {
        self.world.resource_mut::<Money>().0 = value;
    }

    /// Сделать тайл торговым постом: без него база не торгует (§12.44).
    fn set_trade_post(&mut self, tile: i16, on: bool) {
        self.tile_rule(tile, |r| r.trade = on);
    }

    /// Ёмкость контейнера у поста: предел объёма одной сделки (§12.90). Ноль —
    /// без предела, и в схеме `sim_from` он именно такой.
    fn set_lot(&mut self, tile: i16, lot: i32) {
        self.tile_rule(tile, |r| r.lot = lot);
    }

    /// Сколько влезает в контейнер этого тайла; ноль — без предела (§12.90).
    fn lot_of(&self, tile: i16) -> i32 {
        self.world.resource::<TileRules>().lot_of(tile)
    }

    /// Завести фракцию в мире теста. Вернёт её индекс — им же адресуются
    /// `patron`, `against` и `needs` (§12.43).
    fn set_faction(&mut self, span: i32) -> usize {
        let mut rules = self.world.resource_mut::<FactionRules>();
        rules.0.push(FactionRule {
            span,
            ..FactionRule::default()
        });
        rules.0.len() - 1
    }

    /// Приписать вылазке заказчика и пострадавшего (§12.43). `None` — ничей:
    /// так выглядит нейтральная вылазка, и в схеме `sim_from` все они такие.
    fn set_mission_factions(
        &mut self,
        mission: usize,
        patron: Option<usize>,
        against: Option<usize>,
        standing: i32,
    ) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.patron = patron;
            rule.against = against;
            rule.standing = standing;
        }
    }

    /// Открыть фракции внешний рынок (§12.44): задержка поставки, наценка на
    /// покупку, вес репутации в курсе и длина фазы расписания.
    fn set_market(&mut self, faction: usize, lead: i32, spread: i32, favor: i32, period: u64) {
        let mut rules = self.world.resource_mut::<FactionRules>();
        if let Some(rule) = rules.0.get_mut(faction) {
            rule.lead = lead;
            rule.spread = spread;
            rule.favor = favor;
            rule.period = period;
        }
    }

    /// Расписание базового курса по предмету: фазы идут по кругу.
    ///
    /// Строка кладётся **открытой** (§12.150): ворот у синтетического прайса нет,
    /// как нет ни автопродажи, ни закладок, — их ставит `set_offer_gate`.
    fn set_prices(&mut self, faction: usize, item: usize, phases: &[i32]) {
        let mut rules = self.world.resource_mut::<FactionRules>();
        if let Some(rule) = rules.0.get_mut(faction) {
            rule.prices.retain(|(i, _)| *i != item);
            rule.prices.push((
                item,
                PriceLine {
                    phases: phases.to_vec(),
                    requires: 0,
                    needs: Vec::new(),
                    sell_only: false,
                },
            ));
            rule.prices.sort_unstable_by_key(|(i, _)| *i);
        }
    }

    /// Ворота на строку прайса (§12.150): порог известности и пол доверия.
    ///
    /// Строки нет — не делает ничего: ворота у товара, которым не торгуют,
    /// выразить нечем, ровно как порог автопродажи на непродаваемый предмет.
    fn set_offer_gate(
        &mut self,
        faction: usize,
        item: usize,
        requires: i32,
        needs: &[(usize, i32)],
    ) {
        let mut rules = self.world.resource_mut::<FactionRules>();
        if let Some(rule) = rules.0.get_mut(faction)
            && let Some((_, line)) = rule.prices.iter_mut().find(|(i, _)| *i == item)
        {
            line.requires = requires;
            line.needs = needs.to_vec();
            line.needs.sort_unstable_by_key(|(f, _)| *f);
        }
    }

    /// Ворота товара ровно так, как их видит витрина: `None` — не торгуют вовсе,
    /// иначе «известности хватает» и «доверия хватает» (§12.150).
    ///
    /// Снапшот на хосте не собрать, поэтому спрашиваем то же выражение, каким
    /// считает и фасад, и снимок (инвариант 14).
    fn offer_gates(&self, faction: usize, item: usize) -> Option<(bool, bool)> {
        crate::trade::offer_gates(
            self.world.resource::<FactionRules>(),
            self.world.resource::<Fame>(),
            self.world.resource::<Standing>(),
            faction,
            item,
        )
        .map(|g| (g.unlocked, g.welcome))
    }

    /// Сколько предметов в палитре рулсета.
    fn item_count(&self) -> usize {
        self.world.resource::<ItemRules>().0.len()
    }

    /// Длина фазы расписания — общая у всех фракций боевого рулсета; берём
    /// первую ненулевую, чтобы шагать по фазам в тестах.
    fn market_period(&self) -> u64 {
        self.world
            .resource::<FactionRules>()
            .0
            .iter()
            .map(|f| f.period)
            .find(|&p| p > 0)
            .unwrap_or(1)
    }

    /// Задержка поставки у фракции.
    fn market_lead(&self, faction: usize) -> i32 {
        self.world
            .resource::<FactionRules>()
            .0
            .get(faction)
            .map_or(0, |f| f.lead)
    }

    /// Индексы торговых постов палитры — для контентных проверок (§12.44).
    fn trade_post_tiles(&self) -> Vec<i16> {
        let rules = self.world.resource::<TileRules>();
        (0..rules.0.len())
            .map(|i| i as i16)
            .filter(|&t| rules.is_trade_post(t))
            .collect()
    }

    /// Технология, запирающая тайл; `None` — доступен сразу.
    fn tile_tech(&self, tile: i16) -> Option<String> {
        self.world
            .resource::<TileRules>()
            .tech_of(tile)
            .map(|t| t.to_string())
    }

    /// Перемотать часы: расписание курсов — чистая функция тика, поэтому фазу
    /// в тесте можно выбрать, а не отсчитывать её тиками (§12.44).
    fn set_tick(&mut self, tick: u64) {
        self.world.resource_mut::<SimTime>().tick = tick;
    }

    /// Сделка в работе: `(покупаем ли, штук, курс, тиков до поставки, донесено)`.
    fn deal_of(&mut self) -> Option<(bool, i32, i32, i32, i32)> {
        let mut q = self.world.query::<&Deal>();
        q.iter(&self.world)
            .next()
            .map(|d| (d.buying, d.count, d.unit, d.left, d.delivered))
    }

    /// Сколько сделок открыто — то же, что занятых ячеек у постов (§12.68).
    fn deals_open(&mut self) -> usize {
        let mut q = self.world.query::<&Deal>();
        q.iter(&self.world).count()
    }

    /// Открытые продажи: `(фракция, предмет, штук)`, **отсортированные** —
    /// порядок обхода ECS зависит от истории вставок (§11), а спрашивают их
    /// там, где сделок несколько.
    fn sales(&mut self) -> Vec<(usize, usize, i32)> {
        let mut q = self.world.query::<&Deal>();
        let mut out: Vec<(usize, usize, i32)> = q
            .iter(&self.world)
            .filter(|d| !d.buying)
            .map(|d| (d.faction, d.item, d.count))
            .collect();
        out.sort_unstable();
        out
    }

    /// Сколько материала завезли на станок единственного заказа (§12.102).
    /// Сумма по типам: это полоска наполнения, а не запас, — ровно то же число,
    /// что панель пишет как «завезено N из M».
    fn craft_delivered(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Craft>();
        q.iter(&self.world)
            .next()
            .map(|c| c.delivered.iter().map(|&(_, n)| n).sum())
    }

    /// Правило сбыта по предмету: `(кому, сколько придержать)`; `None` — правила
    /// нет **или оно про разбор** (§12.88, §12.115). Спрашивают именно по
    /// предмету: правило на нём одно, а адресат — его поле.
    fn sale_of(&self, item: usize) -> Option<(usize, i32)> {
        match self.world.resource::<Selling>().rule_of(item) {
            Some((Surplus::Sell(faction), keep)) => Some((faction, keep)),
            _ => None,
        }
    }

    /// Правило разбора по предмету: сколько придержать; `None` — правила нет
    /// или излишек уходит на продажу (§12.115). Зеркало `sale_of`, и оба
    /// смотрят **в один слот**: два правила на предмет не живут.
    fn salvage_rule_of(&self, item: usize) -> Option<i32> {
        match self.world.resource::<Selling>().rule_of(item) {
            Some((Surplus::Salvage, keep)) => Some(keep),
            _ => None,
        }
    }

    /// Индекс предмета по `id` из рулсета; `None` — такого нет.
    ///
    /// Нужен сторожам на боевом контенте: индексы палитры — это порядок
    /// записей в YAML, и зашитое числом «ткань это 4» разъезжается на первой же
    /// вставке предмета в середину списка, причём молча.
    fn item_index(&self, id: &str) -> Option<usize> {
        self.items.iter().position(|it| it.id == id)
    }

    /// Видела ли база этот предмет хоть раз (§12.131) — то есть есть ли у него
    /// строка в окне «Склад» и в шапке. Только растёт: вывезенный подчистую
    /// предмет остаётся виденным, и это ровно то, ради чего заведена шкала.
    fn seen(&self, item: usize) -> bool {
        self.world.resource::<Seen>().saw(item)
    }

    /// Лежит ли предмет в избранном: его строка стоит наверху окна «Склад»
    /// (§12.100). Стороны у избранного нет — это порядок, а не торговля.
    fn is_favorite(&self, item: usize) -> bool {
        self.world.resource::<Favorites>().has(item)
    }

    /// Скрыта ли строка предмета в окне «Ресурсы» (§12.418).
    fn is_hidden(&self, item: usize) -> bool {
        self.world.resource::<Hidden>().has(item)
    }

    /// Сторона тикера по предмету; `None` — тикера нет (§12.100). Спрашивают
    /// по предмету по той же причине, что и правило автопродажи: тикер на нём
    /// один, а сторона — его поле.
    fn ticker_of(&self, item: usize) -> Option<usize> {
        self.world.resource::<Tickers>().side_of(item)
    }

    /// Первая пара «фракция + предмет», которой рулсет разрешает торговать, —
    /// та, на которую можно повесить порог (§12.87). В синтетической схеме
    /// прайсов нет вовсе, поэтому спрашивают это только тесты боевого рулсета.
    fn first_traded_pair(&self) -> Option<(usize, usize)> {
        self.world
            .resource::<FactionRules>()
            .0
            .iter()
            .enumerate()
            .find_map(|(f, rule)| rule.prices.first().map(|&(item, _)| (f, item)))
    }

    /// Курс так, как его видит и панель, и фасад, — одно выражение (§12.44).
    fn quote(&self, faction: usize, item: usize, buying: bool) -> Option<i32> {
        crate::trade::quote(
            self.world.resource::<FactionRules>(),
            self.world.resource::<Standing>(),
            faction,
            item,
            self.world.resource::<SimTime>().tick,
            buying,
        )
    }

    /// Пол доверия у вылазки: ниже него заказчик её не даёт (§12.43).
    fn set_mission_needs(&mut self, mission: usize, needs: &[(usize, i32)]) {
        let mut rules = self.world.resource_mut::<MissionRules>();
        if let Some(rule) = rules.0.get_mut(mission) {
            rule.needs = needs.to_vec();
        }
    }

    /// Пределы репутации по фракциям рулсета, в порядке палитры.
    fn faction_spans(&self) -> Vec<i32> {
        self.world
            .resource::<FactionRules>()
            .0
            .iter()
            .map(|f| f.span)
            .collect()
    }

    /// Стороны и ворота вылазок рулсета: `(заказчик, пострадавший, репутация за
    /// успех, пол доверия, вылазка ли за своим, порог известности)`.
    fn mission_sides(
        &self,
    ) -> Vec<(
        Option<usize>,
        Option<usize>,
        i32,
        Vec<(usize, i32)>,
        bool,
        i32,
    )> {
        self.world
            .resource::<MissionRules>()
            .0
            .iter()
            .map(|r| {
                (
                    r.patron,
                    r.against,
                    r.standing,
                    r.needs.clone(),
                    r.for_captive(),
                    r.requires,
                )
            })
            .collect()
    }

    /// Пол доверия у кандидатов рулсета, в порядке палитры.
    fn recruit_needs(&self) -> Vec<Vec<(usize, i32)>> {
        self.world
            .resource::<RecruitRules>()
            .0
            .iter()
            .map(|r| r.needs.clone())
            .collect()
    }

    /// Репутация базы у фракции: копится не она, а сторона.
    /// Был ли кандидат открыт целиком хоть раз (§12.272).
    fn recruit_met(&self, def: usize) -> bool {
        self.world.resource::<RecruitsMet>().met(def)
    }

    fn standing(&self, faction: usize) -> i32 {
        self.world.resource::<Standing>().value_of(faction)
    }

    fn set_standing(&mut self, faction: usize, value: i32) {
        let span = self.world.resource::<FactionRules>().span_of(faction);
        let now = self.standing(faction);
        self.world
            .resource_mut::<Standing>()
            .add(faction, value - now, span);
    }

    fn set_fame(&mut self, value: i32) {
        self.world.resource_mut::<Fame>().0 = value;
    }

    /// Лента новостей (§12.120): `(вид, запись, открылось ли)` от старого к
    /// новому. Тик не отдаём — его читает вид, чтобы гасить тикеры, а тестам
    /// важно, о чём и в каком порядке лента сказала.
    fn news(&self) -> Vec<(NewsKind, usize, bool)> {
        self.world
            .resource::<News>()
            .feed
            .iter()
            .map(|n| (n.kind, n.def, n.opened))
            .collect()
    }

    /// Завести кандидата на найм. Вернёт его индекс — им же зовётся `hire`.
    fn set_recruit(
        &mut self,
        id: &str,
        requires: i32,
        cost: &[(usize, i32)],
        skills: &[(usize, i32)],
    ) -> usize {
        let mut rules = self.world.resource_mut::<RecruitRules>();
        rules.0.push(RecruitRule {
            id: id.to_string(),
            sprite: "cat".to_string(),
            requires,
            cost: cost.to_vec(),
            skills: skills.to_vec(),
            // Врождённого у кандидата в синтетическом мире нет: параметры
            // включают тесты §12.42 своим `set_recruit_stats`.
            stats: Vec::new(),
            perks: Vec::new(),
            // Фракций в синтетическом мире нет — пол доверия ставит
            // `set_recruit_needs` из тестов §12.43.
            needs: Vec::new(),
            // Личных вещей у кандидата тоже нет (§12.256).
            gear: Vec::new(),
            // Специализации тоже нет — действует умолчание (§12.478).
            role: None,
        });
        rules.0.len() - 1
    }

    /// Снять с кандидата боевого рулсета все ворота найма — известность, пол
    /// доверия и цену, — чтобы нанять его сразу; индекс в палитре `recruits:`.
    fn open_recruit(&mut self, id: &str) -> usize {
        let mut rules = self.world.resource_mut::<RecruitRules>();
        let at = rules
            .0
            .iter()
            .position(|r| r.id == id)
            .expect("кандидат в рулсете");
        let rule = &mut rules.0[at];
        rule.requires = 0;
        rule.needs.clear();
        rule.cost.clear();
        at
    }

    /// Перки кандидата так, как их выдаст `spawn_cat`.
    fn recruit_perks(&self, id: &str) -> Vec<String> {
        let rules = self.world.resource::<RecruitRules>();
        rules
            .0
            .iter()
            .find(|r| r.id == id)
            .expect("кандидат в рулсете")
            .perks
            .clone()
    }

    /// Пол доверия у кандидата: `(фракция, сколько)` (§12.43).
    fn set_recruit_needs(&mut self, recruit: usize, needs: &[(usize, i32)]) {
        let mut rules = self.world.resource_mut::<RecruitRules>();
        if let Some(rule) = rules.0.get_mut(recruit) {
            rule.needs = needs.to_vec();
        }
    }

    /// Выдать кандидату врождённые параметры: `(параметр, сколько)` (§12.42).
    fn set_recruit_stats(&mut self, recruit: usize, stats: &[(usize, i32)]) {
        let mut rules = self.world.resource_mut::<RecruitRules>();
        if let Some(rule) = rules.0.get_mut(recruit) {
            rule.stats = stats.to_vec();
        }
    }

    /// Есть ли такой кот на базе.
    fn has_unit(&mut self, unit: &str) -> bool {
        let mut q = self.world.query::<&UnitId>();
        q.iter(&self.world).any(|u| u.0 == unit)
    }

    /// Кот записан в отряд — идёт к шлюзу, ждёт на нём или уже ушёл.
    fn in_squad(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Squad>(cat).is_some()
    }

    /// Кота нет на базе: отряд ушёл на вылазку.
    fn is_away(&mut self, unit: &str) -> bool {
        let cat = self.entity_of(unit);
        self.world.get::<Away>(cat).is_some()
    }

    /// Тиков до возвращения отряда; `None` — миссии нет.
    /// Замороженный на уходе срок вылазки (§12.70): дорога плюс работа,
    /// поделённая на число ушедших лап. До ухода — ноль.
    fn mission_span(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).next().map(|m| m.span)
    }

    /// Обычный шаг по гексу в тиках (§12.530).
    fn field_pace(&self) -> i32 {
        self.world.resource::<FieldRules>().step()
    }

    /// Докуда сделана работа на месте, в тысячных (§12.397) — как в снимке.
    fn mission_done(&mut self) -> Option<i32> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).next().map(crate::missions::field_done)
    }

    fn mission_left(&mut self) -> Option<i32> {
        let pace = self.field_pace();
        let mut q = self.world.query::<&Mission>();
        let sites = self.world.resource::<SiteRules>();
        q.iter(&self.world).next().map(|m| left_of(m, pace, sites))
    }

    /// Где отряд сейчас (§12.168) — тем же выражением, каким стадию считает
    /// снимок. `None` — миссии нет или отряд ещё не ушёл: до ухода дороги нет,
    /// и стадии тоже.
    fn mission_phase(&mut self) -> Option<&'static str> {
        let mut q = self.world.query::<&Mission>();
        let m = q.iter(&self.world).next().filter(|m| m.gone)?;
        crate::missions::field_phase(&m.field).map(|p| p.tag())
    }

    /// Где отряд на карте (§12.599) — тем же выражением, что в снимке. `None` —
    /// вылазки нет.
    fn mission_trail(&mut self) -> Option<crate::missions::Trail> {
        let pace = self.field_pace();
        let mut q = self.world.query::<&Mission>();
        let m = q.iter(&self.world).next()?;
        let len = crate::missions::hex_len(pace, m.cut);
        Some(crate::missions::trail(
            m,
            len,
            self.world.resource::<SiteRules>(),
        ))
    }

    /// Место брифинга миссии; `None` — миссии нет.
    fn mission_gate(&mut self) -> Option<(i32, i32)> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).next().map(|m| m.node)
    }

    /// Шлюз, выбранный отрядом (§12.279); `None` — миссии нет или отряд ещё
    /// рассаживается.
    fn mission_exit(&mut self) -> Option<(i32, i32)> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).next().and_then(|m| m.exit)
    }

    /// Рация, которая держит слот вылазки по этому заказу (§12.276).
    /// Адресуется по заказу, а не по номеру: порядок обхода ECS недетерминирован.
    fn mission_node(&mut self, def: usize) -> Option<(i32, i32)> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).find(|m| m.def == def).map(|m| m.node)
    }

    /// Завести цель партии; вернёт её индекс (§12.58).
    fn set_goal(&mut self, test: GoalTest) -> usize {
        self.push_goal(vec![test], GoalKind::Required, None)
    }

    /// Цель из нескольких условий: выполнены обязаны быть все (§12.158).
    fn set_goal_all(&mut self, tests: Vec<GoalTest>) -> usize {
        self.push_goal(tests, GoalKind::Required, None)
    }

    /// Скрытая цель: в счёт не идёт и наружу не уходит, пока не взята.
    fn set_hidden_goal(&mut self, test: GoalTest) -> usize {
        self.push_goal(vec![test], GoalKind::Hidden, None)
    }

    /// Необязательная цель со сроком — та самая ачивка-вызов (§12.158).
    /// `before` — последний тик, на котором её ещё можно взять.
    fn set_optional_goal(&mut self, tests: Vec<GoalTest>, before: Option<u64>) -> usize {
        self.push_goal(tests, GoalKind::Optional, before)
    }

    /// Цель, ждущая своей очереди: её не существует, пока не взята `prev`
    /// (§12.209).
    fn set_goal_after(&mut self, test: GoalTest, prev: usize) -> usize {
        let def = self.push_goal(vec![test], GoalKind::Required, None);
        self.world.resource_mut::<GoalRules>().0[def].after = Some(prev);
        def
    }

    fn push_goal(&mut self, tests: Vec<GoalTest>, kind: GoalKind, before: Option<u64>) -> usize {
        let mut rules = self.world.resource_mut::<GoalRules>();
        rules.0.push(GoalRule {
            tests,
            kind,
            before,
            after: None,
        });
        rules.0.len() - 1
    }

    /// Взята ли цель.
    fn goal_taken(&self, def: usize) -> bool {
        self.world.resource::<Goals>().taken(def).is_some()
    }

    /// Тик, на котором цель взяли; `None` — ещё не взята.
    fn goal_at(&self, def: usize) -> Option<u64> {
        self.world.resource::<Goals>().taken(def).map(|t| t.at)
    }

    /// Сколько целей взято всего, считая скрытые.
    fn goals_taken(&self) -> usize {
        self.world.resource::<Goals>().0.len()
    }

    /// Счётчик цели **так, как его видит панель** — тем же путём, каким он
    /// уходит в снапшот. Отдельной арифметики в тесте нет намеренно: она бы
    /// проверяла себя, а не то, что показано игроку (§12.58).
    fn goal_progress(&mut self, def: usize) -> Option<(i32, i32)> {
        self.goals()
            .iter()
            .find(|g| g.def == def)
            .map(|g| (g.have, g.need))
    }

    /// Даты по условиям связки у взятой цели — так, как их видит поздравление
    /// (§12.159). Пусто, пока цель не взята.
    fn goal_parts(&mut self, def: usize) -> Vec<u64> {
        self.goals()
            .iter()
            .find(|g| g.def == def)
            .map(|g| g.parts.clone())
            .unwrap_or_default()
    }

    /// Живые отметки: с какого тика держится каждое условие невзятой цели.
    fn goal_holds(&self, def: usize) -> Vec<Option<u64>> {
        self.world
            .resource::<GoalHolds>()
            .0
            .get(def)
            .cloned()
            .unwrap_or_default()
    }

    /// Вышел ли срок цели — так, как об этом говорит панель (§12.158).
    fn goal_expired(&mut self, def: usize) -> bool {
        self.goals()
            .iter()
            .find(|g| g.def == def)
            .is_some_and(|g| g.expired)
    }

    /// Уходит ли цель наружу вообще: скрытая и невзятая — нет.
    fn goal_is_visible(&mut self, def: usize) -> bool {
        self.goals().iter().any(|g| g.def == def)
    }

    /// Сколько целей идёт в счёт «Цели 3/7».
    fn goals_required(&self) -> usize {
        self.world.resource::<GoalRules>().required()
    }

    /// Правила целей так, как их собрал рулсет: `(скрытая, условие)`.
    /// Нужны сторожу на боевом контенте (§12.58).
    fn goal_specs(&self) -> Vec<(GoalKind, Vec<GoalTest>, Option<u64>)> {
        self.world
            .resource::<GoalRules>()
            .0
            .iter()
            .map(|g| (g.kind, g.tests.clone(), g.before))
            .collect()
    }

    /// Очередь целей: у кого какой предшественник (§12.209). `None` — цель
    /// видна с начала.
    fn goal_order(&self) -> Vec<Option<usize>> {
        self.world
            .resource::<GoalRules>()
            .0
            .iter()
            .map(|g| g.after)
            .collect()
    }

    /// Сколько заработано продажей за партию — журнал, а не текущие деньги.
    fn earned(&self) -> i32 {
        self.world.resource::<Earned>().0
    }

    /// Правило автовылазки на этой клетке, если оно есть (§12.67).
    fn auto_raid_at(&mut self, x: i32, y: i32) -> Option<usize> {
        let (x, y) = self.alias(x, y);
        let rule = self.world.resource::<AutoRaids>().rule(x, y)?;
        rule.orders.first().copied()
    }

    /// Поручить группе заказ, который игрок уже прошёл сам (§12.695).
    fn take_duty(&mut self, def: usize, x: i32, y: i32) -> bool {
        if !self.duty_proven(def) {
            self.world.resource_mut::<Raids>().0.push(def);
        }
        self.set_duty(def, x, y, true)
    }

    /// Одна обязанность вместо всех прежних; `def < 0` — снять все (§12.673).
    fn set_auto_raid(&mut self, def: i32, x: i32, y: i32) -> bool {
        self.drop_duties(x, y);
        def < 0 || self.take_duty(def as usize, x, y)
    }

    /// Почему правило узла стоит (§12.116, §12.117) — ровно теми выражениями,
    /// какими это решает `run_auto_raids`: `(доля, провал, в сборе ли отряд)`.
    /// Снапшот на хосте не собрать, а панель говорит именно это.
    fn auto_hold_at(&mut self, x: i32, y: i32) -> (i32, bool, bool) {
        let def = self.auto_raid_at(x, y).expect("правило стоит");
        let (shares, fails) = self.node_outcomes(x, y);
        (shares[def], fails[def], self.squad_is_fit(x, y))
    }

    /// Кто из состава узла держит сбор (§12.184) — тем же выражением, каким
    /// ядро гасит кнопку. Панель называет этот список поимённо, и снапшот на
    /// хосте не собрать.
    fn unfit_at(&mut self, x: i32, y: i32) -> Vec<String> {
        self.unfit_of(x, y)
    }

    /// Журнал успешных вылазок: индексы миссий.
    fn raids_done(&self) -> Vec<usize> {
        self.world.resource::<Raids>().0.clone()
    }

    /// Журнал производства: индексы рецептов, по которым сделана хоть штука.
    fn crafted_done(&self) -> Vec<usize> {
        self.world.resource::<Crafted>().0.clone()
    }

    /// Сколько клеток пола осталось в прямоугольнике.
    fn floors_left(&self, rect: [i32; 4]) -> i32 {
        let [x, y, w, h] = rect;
        let map = self.world.resource::<BaseMap>();
        (0..h)
            .flat_map(|dy| (0..w).map(move |dx| (dx, dy)))
            .filter(|(dx, dy)| map.tile_at(x + dx, y + dy) >= 0)
            .count() as i32
    }
}

/// Сколько отряду осталось снаружи (§12.530) — как в снимке.
fn left_of(m: &Mission, pace: i32, sites: &SiteRules) -> i32 {
    crate::missions::trip_left(m, crate::missions::hex_len(pace, m.cut), sites)
}
