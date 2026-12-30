//! Сборка мира из рулсета: `Sim::new` и режим новой партии. Перевод палитр в
//! правила — в `rules`.

mod rules;

use super::Sim;
use super::cats::spawn_cat;
use crate::components::*;
use crate::map::BaseMap;
use crate::movement::note_clutter;
use crate::ruleset::{GoalDef, Ruleset};
use crate::save::fingerprint;
use crate::schedule::build_schedule;
use crate::seen::note_seen;
use crate::snapshot::StructureSnap;
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use rules::Ids;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Создать симуляцию из текста YAML-рулсета.
    #[wasm_bindgen(constructor)]
    pub fn new(ruleset_yaml: &str) -> Result<Sim, JsValue> {
        console_error_panic_hook::set_once();

        let mut rs: Ruleset = serde_yaml::from_str(ruleset_yaml)
            .map_err(|e| JsValue::from_str(&format!("ruleset parse error: {e}")))?;
        // Дорогу участка считают гексы (§12.491), а заказ на участке берёт её
        // у участка (§12.292): прокладываем до того, как заказ прочтут правила
        // и палитра `meta`, — иначе вид и ядро увидели бы разные числа.
        rs.check_orders()
            .map_err(|e| JsValue::from_str(&format!("ruleset missions: {e}")))?;
        rs.check_meters()
            .map_err(|e| JsValue::from_str(&format!("ruleset meters: {e}")))?;
        rs.lay_roads()
            .map_err(|e| JsValue::from_str(&format!("ruleset roads: {e}")))?;

        let mut world = World::new();
        {
            let ids = Ids { rs: &rs };
            world.insert_resource(start_map(&ids));
            insert_rules(&mut world, &ids);
            insert_state(&mut world, &rs);
            place_structures(&mut world, &rs);
            seed_outer(&mut world, &ids);
            spawn_stock(&mut world, &ids);
            spawn_units(&mut world, &ids);
        }

        // Стартовый склад база видела заведомо (§12.131). Прогоняем наблюдателя
        // сразу, а не ждём первого тика: партия открывается на паузе, и тика
        // может не быть ещё долго. Тот же наблюдатель, что в цепочке, — второй
        // экземпляр этого обхода разошёлся бы с первым на первой же правке.
        let _ = world.run_system_once(note_seen);
        // И до чего уже дошли (§12.376) — по тому же доводу: ворота палитры
        // спрашивают на паузе.
        let _ = world.run_system_once(crate::seen::note_reached);
        // И завал по клеткам — по тому же доводу (§12.249): первый приказ
        // игрока на паузе ищет путь по карте, и без этого прогона он шёл бы
        // сквозь стартовые кучи, как будто их нет.
        let _ = world.run_system_once(note_clutter);
        // И вещи стартового склада и стартового снаряжения (§12.317): на паузе
        // панель клетки уже спрашивает, сколько выходов у лежащего комбинезона.
        crate::things::reconcile_world(&mut world);

        let goals = named_goals(&world, std::mem::take(&mut rs.goals));
        let structures = structure_snaps(&world, &rs);
        let schedule = build_schedule();
        let mut sim = Sim {
            world,
            schedule,
            structures,
            palette: rs.tiles,
            items: rs.items,
            skills: rs.skills,
            stats: rs.stats,
            perks: rs.perks,
            factions: rs.factions,
            missions: rs.missions,
            abilities: rs.abilities,
            sites: rs.sites,
            outskirts: rs.outskirts,
            blights: rs.blights,
            meters: rs.meters,
            places: rs.places,
            recruits: rs.recruits,
            research: rs.research,
            recipes: rs.recipes,
            timeline: rs.timeline,
            goals,
            width: rs.grid.width,
            height: rs.grid.height,
            day: rs.day,
            news: rs.news,
            ruleset: fingerprint(ruleset_yaml),
            nearby_pick: Vec::new(),
            worker_pick: std::collections::BTreeMap::new(),
            stay_pick: Vec::new(),
            crew_view: None,
            crew_key: None,
            squad_pick: Vec::new(),
            go_aim: None,
        };
        // Разведанные участки (§12.320) — сразу, по доводу `note_seen` выше:
        // партия открывается на паузе, и карта штаба до первого тика
        // показала бы одни силуэты.
        sim.note_sites();
        Ok(sim)
    }

    /// Новая партия в выбранном режиме (§12.465): `challenge` — испытание
    /// «месяц изобилия», иначе свободная игра. Режим ставится до первого тика
    /// и дальше не меняется — команды для этого нет намеренно.
    ///
    /// `seed` — сид партии (§12.619): его бросает вид, ядро к системной
    /// случайности не обращается.
    pub fn new_game(ruleset_yaml: &str, challenge: bool, seed: u32) -> Result<Sim, JsValue> {
        let mut sim = Sim::new(ruleset_yaml)?;
        sim.world.insert_resource(Seed(u64::from(seed)));
        sim.set_mode(if challenge {
            GameMode::Challenge
        } else {
            GameMode::Free
        });
        Ok(sim)
    }
}

/// Карта из прямоугольников стартовой застройки.
fn start_map(ids: &Ids) -> BaseMap {
    let rs = ids.rs;
    let mut map = BaseMap::empty(rs.grid.width, rs.grid.height);
    for b in &rs.build {
        if let Some(idx) = ids.tile(&b.tile).map(|i| i as i16) {
            map.fill_rect(b.rect, idx);
        }
    }
    map
}

/// Правила — разобранный рулсет: дальше их не меняет никто, и в снимок партии
/// они не идут (§12.45).
fn insert_rules(world: &mut World, ids: &Ids) {
    let rs = ids.rs;
    world.insert_resource(rules::stat_rules(ids));
    world.insert_resource(rules::skill_rules(ids));
    let tiles = rules::tile_rules(ids);
    world.insert_resource(rules::structure_rules(ids, &tiles));
    world.insert_resource(tiles);
    world.insert_resource(rules::research_rules(ids));
    world.insert_resource(rules::craft_rules(ids));
    world.insert_resource(rules::timeline_rules(ids));
    world.insert_resource(rules::goal_rules(ids));
    world.insert_resource(rules::prologue_rules(ids));
    world.insert_resource(rules::faction_rules(ids));
    world.insert_resource(rules::blight_rules(ids));
    world.insert_resource(rules::meter_rules(ids));
    world.insert_resource(rules::place_rules(ids));
    world.insert_resource(rules::mission_rules(ids));
    world.insert_resource(rules::recruit_rules(ids));
    world.insert_resource(rules::item_rules(ids));
    world.insert_resource(rules::ability_rules(ids));
    world.insert_resource(rules::perk_rules(ids));
    // Участок в правилах — его гекс (§12.494): по гексам ползёт очаг.
    world.insert_resource(SiteRules(
        rs.sites
            .iter()
            .map(|s| SiteRule {
                at: s.at,
                road: s.road.clone(),
            })
            .collect(),
        rs.outskirts.home,
        rs.ground(),
    ));
    // Шаг по гексу для полевого отряда (§12.498, §12.530).
    world.insert_resource(FieldRules {
        pace: rs.outskirts.pace,
        pack: rs.outskirts.pack,
    });
    world.insert_resource(UnitRules { carry: rs.carry });
    // Ворота автоматики — контент, а не состояние (§12.93): пустое имя
    // технологии значит «правило доступно сразу», и так живут все
    // синтетические миры тестов.
    world.insert_resource(AutoRules {
        sales: rs.automation.sales.clone(),
        crafting: rs.automation.crafting.clone(),
        raids: rs.automation.raids.clone(),
        study: rs.automation.study.clone(),
        tidy: rs.automation.tidy.clone(),
    });
    world.insert_resource(NeedRules {
        max: rs.energy.max,
        drain: rs.energy.drain,
        walk: rs.energy.walk,
        idle: rs.energy.idle,
        tired: rs.energy.tired,
        critical: rs.energy.critical,
        floor: rs.energy.floor,
        floor_wake: rs.energy.floor_wake,
        class: rs.energy.class,
    });
    world.insert_resource(FoodRules {
        max: rs.food.max,
        hungry: rs.food.hungry,
        starve: rs.food.starve,
    });
    world.insert_resource(HealthRules {
        max: rs.health.max,
        hurt: rs.health.hurt,
        mend: rs.health.mend,
    });
}

/// Состояние новой партии: всё, что партия дальше меняет.
fn insert_state(world: &mut World, rs: &Ruleset) {
    world.insert_resource(SimTime { tick: 0 });
    world.insert_resource(Techs::default());
    world.insert_resource(Chronicle::default());
    world.insert_resource(Goals::default());
    world.insert_resource(GoalHolds::default());
    world.insert_resource(GameMode::default());
    world.insert_resource(PrologueEnd::default());
    world.insert_resource(Raids::default());
    world.insert_resource(RaidTally::default());
    world.insert_resource(Reserves::default());
    world.insert_resource(Crafted::default());
    world.insert_resource(Earned::default());
    world.insert_resource(Standing::default());
    world.insert_resource(Money::default());
    world.insert_resource(Fame::default());
    world.insert_resource(AutoTidy(true));
    world.insert_resource(AutoRest(true));
    // Порогов автопроизводства в новой партии нет ни одного: правило — это
    // решение игрока, а не стартовая настройка (§12.65).
    world.insert_resource(Stocking::default());
    // И автовылазок тоже: узел, только что построенный, никуда сам не ходит
    // (§12.67). Правило — решение игрока, а не свойство рации.
    world.insert_resource(AutoRaids::default());
    world.insert_resource(Teams::default());
    // И наборов у ящиков: свежий ящик принимает всё, потому что «принимает
    // всё» и «не выбрано ничего» — одно состояние (§12.195). Пустой список
    // здесь значит именно это, а не «ни один ящик ничего не берёт».
    world.insert_resource(Bins::default());
    // И автопродажи: база, которая с первого тика сбывает «излишки», сама
    // решала бы, что излишек, — а сделка не отменяется (§12.44, §12.87).
    world.insert_resource(Selling::default());
    // Закладки игрока в окне «Склад» (§12.100): что стоит наверху списка и
    // что вынесено лентой на главный экран. Тикеры пустые — новая база сама
    // ничего на ленту не выносит, и та прячется, как любая пустая панель.
    // А вот избранное начинается не с нуля (§12.112): им же отобраны строки
    // шапки, и пустой список показал бы там всю палитру. Кто в нём стоит —
    // контент (`favorite:` у предмета), а не число в коде.
    world.insert_resource(Favorites(
        rs.items
            .iter()
            .enumerate()
            .filter(|(_, it)| it.favorite)
            .map(|(i, _)| i)
            .collect(),
    ));
    world.insert_resource(Tickers::default());
    world.insert_resource(Hidden::default());
    // Что база уже видела своими глазами (§12.131). Пустой заводится, а
    // наполняется ниже — одним прогоном наблюдателя по собранному миру:
    // стартовый склад база видела заведомо, и ждать первого тика тут
    // нельзя. Партия открывается **на паузе**, то есть тика может не быть
    // ещё долго, и шапка успела бы сказать «ресурсы не выбраны» про
    // выбранные рулсетом.
    world.insert_resource(Seen(vec![false; rs.items.len()]));
    world.insert_resource(RaidsMet(vec![false; rs.missions.len()]));
    world.insert_resource(SitesMet(vec![false; rs.sites.len()]));
    world.insert_resource(RecruitsMet(vec![false; rs.recruits.len()]));
    world.insert_resource(Mastery::default());
    world.insert_resource(Reached::default());
    world.insert_resource(RubbleMet::default());
    // Лента новостей (§12.120). Базовой линии у неё пока нет: снимет её
    // первый же `note_news`, и стартовая доступность новостью не станет.
    world.insert_resource(News::default());
    world.insert_resource(Trace::default());
}

/// Стартовые объекты-штампы (§12.279) — после правил штампов, потому
/// что сетку берут у них, и поверх прямоугольников застройки. Ставятся
/// готовыми, как и вся стартовая застройка: это уже стоящая база.
fn place_structures(world: &mut World, rs: &Ruleset) {
    for (serial, b) in (1..).zip(rs.build.iter().filter(|b| !b.structure.is_empty())) {
        let Some(def) = rs.structures.iter().position(|d| d.id == b.structure) else {
            continue;
        };
        let anchor = (b.at[0], b.at[1]);
        let cells = world.resource::<StructureRules>().0[def].stamp(anchor, 0);
        let mut map = world.resource_mut::<BaseMap>();
        for ((x, y), tile) in cells {
            map.set(x, y, tile);
        }
        world.spawn(Structure {
            def,
            anchor,
            rot: 0,
            serial,
            name: String::new(),
        });
    }
}

/// Карта штаба на старте: посев очагов и первые места.
fn seed_outer(world: &mut World, ids: &Ids) {
    let rs = ids.rs;
    // Стартовый посев (§12.198): мир не обязан начинаться чистым, ровно как
    // база не начинается голым полом (`build:`).
    // Корень садится на гекс участка (§12.495).
    let mut blights = Blights::default();
    for s in &rs.sites {
        if let Some(def) = ids.blight(&s.blight) {
            blights.seed(s.at, def);
        }
    }
    world.insert_resource(blights);
    // Остальные места лягут по ходу партии (§12.631).
    let mut places = MapPlaces::default();
    for (kind, def) in rs.places.iter().enumerate() {
        if let Some(first) = &def.first {
            places.settle(kind, first.at, first.rank, 0, true);
        }
    }
    world.insert_resource(places);
    world.insert_resource(Seed::default());
}

/// Стартовый запас. Стартовая застройка (`build`) при этом бесплатна —
/// это уже существующая база, а не работа котов.
fn spawn_stock(world: &mut World, ids: &Ids) {
    for s in &ids.rs.stock {
        let Some(item) = ids.item(&s.item) else {
            continue; // предмета нет в палитре — запись контента мимо
        };
        world.spawn((
            Position {
                x: s.at[0],
                y: s.at[1],
            },
            Stack {
                item,
                count: s.count,
            },
        ));
    }
}

/// Стартовые коты; находки остаются списком до своей вылазки.
fn spawn_units(world: &mut World, ids: &Ids) {
    let rs = ids.rs;
    let mut found = FoundRules::default();
    for u in &rs.units {
        let stats: Vec<(usize, i32)> = u
            .stats
            .iter()
            .filter_map(|(id, &v)| ids.stat(id).map(|i| (i, v)))
            .collect();
        let gear: Vec<usize> = u.gear.iter().filter_map(|id| ids.item(id)).collect();
        // Кот-находка (§12.367) на старте не стоит: он придёт с вылазки.
        if !u.found.is_empty() {
            if let Some(mission) = ids.mission(&u.found) {
                found.0.push(FoundCat {
                    id: u.id.clone(),
                    sprite: u.sprite.clone(),
                    perks: u.perks.clone(),
                    stats,
                    gear,
                    mission,
                    pos: (u.pos[0], u.pos[1]),
                });
            }
            continue;
        }
        let cat = spawn_cat(
            world,
            &u.id,
            &u.sprite,
            (u.pos[0], u.pos[1]),
            &u.perks,
            &[],
            &stats,
            &gear,
            None,
        );
        // Стартовый отряд (§12.207): приписка та же, что ставит игрок в
        // штабе, — просто поставленная контентом. Задачи за ней нет
        // (`Enlisted` — конфигурация), значит цепочка о ней и не узнает,
        // пока игрок не отправит отряд.
        if let Some([x, y]) = u.garage {
            let key = match world.resource::<Teams>().by_alias((x, y)) {
                Some(key) => key,
                None => world.resource_mut::<Teams>().add(Some((x, y))),
            };
            world.entity_mut(cat).insert(Enlisted { spot: key });
        }
    }
    world.insert_resource(found);
}

/// Описание условий уезжает в `meta` **разобранным ядром** (§12.159): вид
/// называет каждое словом и ставит напротив дату, а порядок остаётся один
/// — тот, в котором стоят `GoalRule::tests`. Позиции сходятся по индексу,
/// как и везде в протоколе (`GoalSnap::def` адресует ровно этот список);
/// расхождение длин бывает только у сбитого рулсета и ловится сторожем
/// `the_shipped_ruleset_keeps_every_goal`.
fn named_goals(world: &World, mut goals: Vec<GoalDef>) -> Vec<GoalDef> {
    for (def, rule) in world.resource::<GoalRules>().0.iter().enumerate() {
        if let Some(g) = goals.get_mut(def) {
            g.parts = rule.tests.clone();
        }
    }
    goals
}

/// Штампы для палитры вида: силуэты всех четвертей, свободные слоты и цена.
fn structure_snaps(world: &World, rs: &Ruleset) -> Vec<StructureSnap> {
    // Силуэты считаются **один раз, здесь**, всеми четырьмя
    // четвертями сразу (§12.162): поворот — правило, и второй его
    // экземпляр в JS однажды нарисует рамку, которую фасад
    // отклонит (инвариант 14).
    let rules = world.resource::<StructureRules>();
    let tiles = world.resource::<TileRules>();
    rs.structures
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let rule = &rules.0[i];
            // Якорь — левый верхний угол занятого прямоугольника,
            // поэтому силуэт нормализуется к нулю: у повёрнутой сетки
            // смещения бывают отрицательными. Свободные слоты (§12.283)
            // входят в прямоугольник наравне с клетками: стол стоит
            // посередине, и без них угол съехал бы на сам стол.
            let corner = |rot: u8| {
                let cells = rule.stamp((0, 0), rot);
                let slots = rule.slots_at((0, 0), rot);
                let xs = cells
                    .iter()
                    .map(|&((x, _), _)| x)
                    .chain(slots.iter().map(|s| s.0));
                let ys = cells
                    .iter()
                    .map(|&((_, y), _)| y)
                    .chain(slots.iter().map(|s| s.1));
                (xs.min().unwrap_or(0), ys.min().unwrap_or(0))
            };
            let shapes = (0..4)
                .map(|rot| {
                    let (minx, miny) = corner(rot);
                    rule.stamp((0, 0), rot)
                        .into_iter()
                        .map(|((x, y), t)| (x - minx, y - miny, t))
                        .collect()
                })
                .collect();
            let slots = (0..4)
                .map(|rot| {
                    let (minx, miny) = corner(rot);
                    rule.slots_at((0, 0), rot)
                        .into_iter()
                        .map(|(x, y)| (x - minx, y - miny))
                        .collect()
                })
                .collect();
            let mut cost: Vec<(usize, i32)> = Vec::new();
            for (_, _, t) in rule.stamp((0, 0), 0).iter().map(|&((x, y), t)| (x, y, t)) {
                for &(item, n) in tiles.cost_of(t) {
                    match cost.iter_mut().find(|(i, _)| *i == item) {
                        Some(slot) => slot.1 += n,
                        None => cost.push((item, n)),
                    }
                }
            }
            cost.sort_unstable();
            StructureSnap {
                id: d.id.clone(),
                label: d.label.clone(),
                tech: d.tech.clone(),
                cost,
                shapes,
                slots,
            }
        })
        .collect()
}
