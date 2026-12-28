//! Сборка мира из рулсета: `Sim::new` и режим новой партии.

use super::Sim;
use super::cats::spawn_cat;
use crate::components::*;
use crate::map::BaseMap;
use crate::movement::note_clutter;
use crate::ruleset::{Ruleset, SLOT};
use crate::save::fingerprint;
use crate::schedule::build_schedule;
use crate::seen::note_seen;
use crate::snapshot::StructureSnap;
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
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
        rs.lay_roads()
            .map_err(|e| JsValue::from_str(&format!("ruleset roads: {e}")))?;

        let (w, h) = (rs.grid.width, rs.grid.height);
        let tile_index = |id: &str| rs.tiles.iter().position(|t| t.id == id).map(|i| i as i16);
        let item_index = |id: &str| rs.items.iter().position(|i| i.id == id);
        // Участки и породы очагов — такие же палитры по индексу записи
        // (§12.198). Стоят здесь, а не у сборки самой карты, потому что первым
        // на них ссылается расписание: событие сеет очаг по адресу.
        let site_index = |id: &str| rs.sites.iter().position(|s| s.id == id);
        let blight_index = |id: &str| rs.blights.iter().position(|b| b.id == id);
        // Возможности отряда (§12.260): от записи остаётся бит маски, а маска
        // вмещает 64 — пропавший `id` и лишняя запись схлопываются в ноль.
        let ability_index = |id: &str| {
            rs.abilities
                .iter()
                .position(|a| a.id == id)
                .filter(|&i| i < 64)
        };
        let ability_mask = |ids: &[String]| {
            ids.iter()
                .filter_map(|id| ability_index(id))
                .fold(0u64, |m, i| m | (1 << i))
        };

        let mut map = BaseMap::empty(w, h);
        for b in &rs.build {
            if let Some(idx) = tile_index(&b.tile) {
                map.fill_rect(b.rect, idx);
            }
        }

        let mut world = World::new();
        world.insert_resource(map);
        world.insert_resource(SimTime { tick: 0 });
        // Навыки заводим до тайлов: парта ссылается на домен по имени, а в
        // правилах остаётся его индекс — как цена ссылается на предмет.
        let skill_index = |id: &str| rs.skills.iter().position(|s| s.id == id);
        // Параметр навык тоже держит индексом: имена живут в рулсете, по коду
        // ходят номера палитры (§12.42).
        let stat_index = |id: &str| rs.stats.iter().position(|s| s.id == id);
        // Ступени параметров (§12.70): что параметр делает **прямо сейчас**, в
        // отличие от `demands` у навыка, который задаёт его потолок (§12.42).
        world.insert_resource(StatRules(
            rs.stats
                .iter()
                .map(|s| StatRule {
                    id: s.id.clone(),
                    steps: s.steps.clone(),
                })
                .collect(),
        ));
        world.insert_resource(SkillRules(
            rs.skills
                .iter()
                .map(|s| SkillRule {
                    id: s.id.clone(),
                    levels: s.levels.clone(),
                    taught: s.taught,
                    tutor: s.tutor,
                    stat: stat_index(&s.stat),
                    demands: s.demands.clone(),
                })
                .collect(),
        ));
        // Цена из рулсета — имена предметов; в правилах остаются индексы палитры.
        // Порядок пар задан `BTreeMap` (по имени), то есть детерминирован (§12.21).
        // Ворота по находке и по постройке (§12.210). Предшественник ищется
        // **выше по палитре** — цепочка идёт вперёд, поэтому цикл невыразим по
        // построению; пропавшее имя даёт `None`, то есть открытый тайл:
        // испорченный контент обязан показывать лишнее, а не запирать партию
        // молча (стережёт `the_shipped_ruleset_chains_its_palette_forward`).
        let tile_index_of = |id: &str| rs.tiles.iter().position(|t| t.id == id);
        world.insert_resource(TileRules(
            rs.tiles
                .iter()
                .enumerate()
                .map(|(def, t)| TileRule {
                    cost: t
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    capacity: t.capacity,
                    priority: t.priority,
                    rest: t.rest,
                    wake: t.wake,
                    heal: t.heal,
                    gate: t.gate,
                    muster: t.muster,
                    brief: t.brief,
                    teaches: t.teaches.iter().filter_map(|k| skill_index(k)).collect(),
                    lectern: t.lectern,
                    lab: t.lab,
                    shop: t.shop,
                    solid: t.solid,
                    base: t.base,
                    trade: t.trade,
                    lot: t.lot,
                    relay: t.relay,
                    comms: t.comms,
                    tech: t.tech.clone(),
                    sighted: t.sighted.iter().filter_map(|id| item_index(id)).collect(),
                    mastered: t
                        .mastered
                        .iter()
                        .filter_map(|(id, &lvl)| skill_index(id).map(|s| (s, lvl)))
                        .collect(),
                    // Предшественник выше по палитре (§12.209) — или вне её
                    // (§12.418): руину чинят, а не строят, и у починенного
                    // тайла (`internal`) своих ворот в очереди палитры нет, так
                    // что цикла через него не сложить. Индексы при этом растут
                    // только в конец, и выше починенный стол не встать.
                    // Сам себя тайл называть вправе (§12.425): «такой хоть раз
                    // стоял» — значит его починили или откопали, и палитра
                    // открывается находкой (лежанка, склад).
                    after: tile_index_of(&t.after)
                        .filter(|&prev| prev <= def || rs.tiles[prev].internal)
                        .map(|prev| prev as i16),
                    raided: (!t.raided.is_empty())
                        .then(|| rs.missions.iter().position(|m| m.id == t.raided))
                        .flatten(),
                    on: tile_index_of(&t.on)
                        .filter(|&prev| prev < def)
                        .map(|prev| prev as i16),
                    reached: tile_index_of(&t.reached).map(|t| t as i16),
                    holds: t
                        .holds
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    keeps: t.keeps.iter().filter_map(|id| item_index(id)).collect(),
                    examine: tile_index_of(&t.examine).map(|t| t as i16),
                    repair: tile_index_of(&t.repair).map(|t| t as i16),
                    repair_cost: t
                        .repair_cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    skill: skill_index(&t.skill),
                    fixed: t.fixed,
                    internal: t.internal,
                    quiet: t.quiet,
                    noisy: t.noisy,
                    clean: t.clean,
                    dirty: t.dirty,
                    surface: t.surface,
                })
                .collect(),
        ));
        // Штампы (§12.160). Пропавший id тайла схлопывается в `None`, то есть
        // «эту клетку штамп не трогает», — ровно как `filter_map` глотает
        // пропавшие id в других палитрах; сторож дерева на это и заведён.
        world.insert_resource(StructureRules(
            rs.structures
                .iter()
                .map(|d| StructureRule {
                    cells: d
                        .cells
                        .iter()
                        .map(|row| {
                            row.iter()
                                .map(|c| c.as_deref().and_then(tile_index))
                                .collect()
                        })
                        .collect(),
                    // Свободные слоты (§12.283): ячейка `slot` в сетке. Это не
                    // тайл, поэтому в `cells` она `None` — штамп её не строит.
                    slots: d
                        .cells
                        .iter()
                        .enumerate()
                        .flat_map(|(row, line)| {
                            line.iter().enumerate().filter_map(move |(col, c)| {
                                (c.as_deref() == Some(SLOT)).then_some((col as i32, row as i32))
                            })
                        })
                        .collect(),
                    tech: d.tech.clone(),
                    internal: d.internal,
                    grows: Vec::new(),
                })
                .collect(),
        ));
        // Рост клеток штампов (§12.420): раскопка и ремонт — не разборка.
        {
            let tiles = world.resource::<TileRules>();
            let n = tiles.0.len() as i16;
            let grows: Vec<Vec<(i16, i16)>> = world
                .resource::<StructureRules>()
                .0
                .iter()
                .map(|r| {
                    let mut out = Vec::new();
                    for t in r.cells.iter().flatten().flatten().copied() {
                        for to in (0..n).filter(|&to| to != t && tiles.grows_into(t, to)) {
                            if !out.contains(&(t, to)) {
                                out.push((t, to));
                            }
                        }
                    }
                    out
                })
                .collect();
            for (r, g) in world
                .resource_mut::<StructureRules>()
                .0
                .iter_mut()
                .zip(grows)
            {
                r.grows = g;
            }
        }
        // Стартовые объекты-штампы (§12.279) — после правил штампов, потому
        // что сетку берут у них, и поверх прямоугольников застройки. Ставятся
        // готовыми, как и вся стартовая застройка: это уже стоящая база.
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
        world.insert_resource(ResearchRules(
            rs.research
                .iter()
                .map(|r| ResearchRule {
                    id: r.id.clone(),
                    level: r.level,
                    work: r.work,
                    cost: r
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    specimen: r
                        .specimen
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    gives: r
                        .gives
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    requires: r.requires.clone(),
                    mastered: r
                        .mastered
                        .iter()
                        .filter_map(|(id, &lvl)| skill_index(id).map(|sk| (sk, lvl)))
                        .collect(),
                })
                .collect(),
        ));
        world.insert_resource(CraftRules(
            rs.recipes
                .iter()
                .map(|r| CraftRule {
                    id: r.id.clone(),
                    work: r.work,
                    cost: r
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    gives: r
                        .gives
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    requires: r.requires.clone(),
                    salvage: r.salvage,
                })
                .collect(),
        ));
        world.insert_resource(Techs::default());
        world.insert_resource(TimelineRules(
            rs.timeline
                .iter()
                .map(|e| EventRule {
                    at: e.at,
                    reveal: e.reveal,
                    requires: e.requires.clone(),
                    gift: e
                        .gift
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    fame: e.fame,
                    toll: e.toll,
                    seeds: e
                        .seeds
                        .iter()
                        .filter_map(|(site, blight)| {
                            Some((site_index(site)?, blight_index(blight)?))
                        })
                        .collect(),
                })
                .collect(),
        ));
        world.insert_resource(Chronicle::default());
        // Цели партии (§12.58). Индексы палитр — те же, что везде: тайл, миссия
        // и рецепт адресуются номером записи, технология — именем.
        let tile_index = |id: &str| rs.tiles.iter().position(|t| t.id == id);
        let mission_index = |id: &str| rs.missions.iter().position(|m| m.id == id);
        let recipe_index = |id: &str| rs.recipes.iter().position(|r| r.id == id);
        let goal_faction = |id: &str| rs.factions.iter().position(|f| f.id == id);
        // Цель может ждать другую (§12.209), и адресуется предшественник именем.
        // Индекс считается по **выжившим** правилам: цель без условия отсеяна
        // ниже, и номер записи в YAML с номером правила не совпадает.
        let goal_rules: Vec<(String, GoalRule)> = rs
            .goals
            .iter()
            .filter_map(|g| {
                // Условий столько, сколько заполненных полей (§12.158), и
                // выполнены обязаны быть все. Порядок здесь — порядок показа
                // в подсказке, а не приоритет: приоритета между условиями
                // одной цели не бывает.
                let mut tests = Vec::new();
                if let Some(id) = &g.tile {
                    tests.push(GoalTest::Tile(tile_index(id)?, g.count.max(1)));
                }
                // Набор раскладывается **по предмету на условие** (§12.159):
                // у каждого своя дата, а лом и образцы приходят на базу в
                // разное время. Счёт от этого не меняется — `progress_of`
                // берёт узкое место что по набору, что по списку условий, —
                // а поздравлению есть что сказать про каждую строку.
                // Порядок детерминирован: `BTreeMap` отсортирован по `id`.
                for (id, &n) in &g.stored {
                    if let Some(item) = item_index(id) {
                        tests.push(GoalTest::Stored(vec![(item, n)]));
                    }
                }
                if let Some(id) = &g.tech {
                    tests.push(GoalTest::Tech(id.clone()));
                }
                if g.cats > 0 {
                    tests.push(GoalTest::Cats(g.cats));
                }
                if let Some(id) = &g.raid {
                    tests.push(GoalTest::Raid(mission_index(id)?));
                }
                if let Some(id) = &g.craft {
                    tests.push(GoalTest::Craft(recipe_index(id)?));
                }
                if g.earned > 0 {
                    tests.push(GoalTest::Earned(g.earned));
                }
                if g.money > 0 {
                    tests.push(GoalTest::Money(g.money));
                }
                // По фракции на условие — по тому же доводу, что и склад:
                // до одной стороны доходят раньше, чем до другой.
                for (id, &n) in &g.standing {
                    if let Some(faction) = goal_faction(id) {
                        tests.push(GoalTest::Standing(vec![(faction, n)]));
                    }
                }
                if tests.is_empty() {
                    return None; // цель без условия — не цель
                }
                // Скрытость сильнее необязательности: у скрытой цели «в счёт
                // не идёт» и так, а видимой она от `optional` не станет.
                let kind = if g.hidden {
                    GoalKind::Hidden
                } else if g.optional {
                    GoalKind::Optional
                } else {
                    GoalKind::Required
                };
                Some((
                    g.id.clone(),
                    GoalRule {
                        tests,
                        kind,
                        before: (g.before > 0).then_some(g.before),
                        after: None, // разрешается вторым проходом, ниже
                    },
                ))
            })
            .collect();
        // Второй проход: имя предшественника — в индекс. Смотрим только **выше
        // по списку**, поэтому цикл невыразим, а забытое имя открывает цель
        // сразу, а не запирает навсегда.
        let goal_ids: Vec<&str> = goal_rules.iter().map(|(id, _)| id.as_str()).collect();
        let goal_after: Vec<Option<usize>> = rs
            .goals
            .iter()
            .filter(|g| goal_ids.contains(&g.id.as_str()))
            .enumerate()
            .map(|(def, g)| {
                (!g.after.is_empty())
                    .then(|| goal_ids.iter().position(|id| *id == g.after))
                    .flatten()
                    .filter(|&prev| prev < def)
            })
            .collect();
        world.insert_resource(GoalRules(
            goal_rules
                .into_iter()
                .zip(goal_after)
                .map(|((_, rule), after)| GoalRule { after, ..rule })
                .collect(),
        ));
        world.insert_resource(Goals::default());
        world.insert_resource(GoalHolds::default());
        world.insert_resource(GameMode::default());
        // Пролог (§12.501): заказ по `id`, тем же поиском, что `raided`.
        world.insert_resource(PrologueRules(
            (!rs.prologue.until.is_empty())
                .then(|| rs.missions.iter().position(|m| m.id == rs.prologue.until))
                .flatten(),
        ));
        world.insert_resource(PrologueEnd::default());
        world.insert_resource(Raids::default());
        world.insert_resource(RaidTally::default());
        world.insert_resource(Reserves::default());
        world.insert_resource(Crafted::default());
        world.insert_resource(Earned::default());
        // Фракции — такая же палитра, как предметы и параметры: в правилах от
        // фракции остаётся индекс записи (§12.43).
        let faction_index = |id: &str| rs.factions.iter().position(|f| f.id == id);
        world.insert_resource(FactionRules(
            rs.factions
                .iter()
                .map(|f| FactionRule {
                    span: f.span,
                    lead: f.lead,
                    spread: f.spread,
                    favor: f.favor,
                    period: f.period,
                    // Прайс упорядочен по индексу предмета, а не по имени: он
                    // доходит до раздачи задач и до цены на кнопке, а
                    // недетерминированный обход ломает и тесты, и модель
                    // времени (§11, §12.21).
                    prices: {
                        let mut list: Vec<(usize, PriceLine)> = f
                            .prices
                            .iter()
                            .filter_map(|(id, def)| {
                                item_index(id).map(|i| {
                                    // `needs` упорядочен по индексу фракции —
                                    // дословно `needs` у вылазки и кандидата.
                                    let mut needs: Vec<(usize, i32)> = def
                                        .needs
                                        .iter()
                                        .filter_map(|(id, &n)| faction_index(id).map(|f| (f, n)))
                                        .collect();
                                    needs.sort_unstable_by_key(|&(f, _)| f);
                                    let line = PriceLine {
                                        phases: def.phases.clone(),
                                        requires: def.requires,
                                        needs,
                                        sell_only: rs.items.get(i).is_some_and(|it| it.unique),
                                    };
                                    (i, line)
                                })
                            })
                            .collect();
                        list.sort_unstable_by_key(|(i, _)| *i);
                        list
                    },
                })
                .collect(),
        ));
        world.insert_resource(Standing::default());
        world.insert_resource(Money::default());
        // Карта внешнего мира (§12.198). Собирается до заказов: заказ ссылается
        // на участок, а участок на заказ — нет.
        world.insert_resource(BlightRules(
            rs.blights
                .iter()
                .map(|b| BlightRule {
                    grows: b.grows,
                    stages: b.stages,
                    spreads: b.spreads,
                    danger: b.danger,
                })
                .collect(),
        ));
        // Участок в правилах — его гекс (§12.494): по гексам ползёт очаг.
        world.insert_resource(SiteRules(
            rs.sites.iter().map(|s| SiteRule { at: s.at }).collect(),
            rs.outskirts.home,
        ));
        // Шаг по гексу для полевого отряда (§12.498, §12.530).
        world.insert_resource(FieldRules {
            pace: rs.outskirts.pace,
            pack: rs.outskirts.pack,
        });
        // Стартовый посев (§12.198): мир не обязан начинаться чистым, ровно как
        // база не начинается голым полом (`build:`).
        // Корень садится на гекс участка (§12.495).
        let mut blights = Blights::default();
        for s in &rs.sites {
            if let Some(def) = blight_index(&s.blight) {
                blights.seed(s.at, def);
            }
        }
        world.insert_resource(blights);
        // Логова (§12.552): ступени и стоянки — правила, первое логово — состояние.
        world.insert_resource(LairRules {
            order: rs.missions.iter().position(|m| m.hunts).unwrap_or(0),
            ranks: rs
                .lairs
                .ranks
                .iter()
                .map(|r| LairRank {
                    danger: r.danger,
                    fame: r.fame,
                    standing: r.standing,
                    loot: r
                        .loot
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                })
                .collect(),
            camps: rs.lairs.camps.clone(),
            max: rs.lairs.max,
            grows: rs.lairs.grows,
            sends: rs.lairs.sends,
            lull: rs.lairs.lull,
            tips: rs.lairs.tips,
        });
        let mut lairs = Lairs::default();
        if let Some(first) = &rs.lairs.first {
            lairs.settle(first.at, first.rank, 0, true);
        }
        world.insert_resource(lairs);
        world.insert_resource(MissionRules(
            rs.missions
                .iter()
                .map(|m| MissionRule {
                    squad: m.squad.bounds().0,
                    squad_max: m.squad.bounds().1,
                    stealth: m.stealth,
                    travel: m.travel,
                    work: m.work,
                    danger: m.danger,
                    toll: m.toll,
                    harm: m.harm,
                    loot: m
                        .loot
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    fame: m.fame,
                    requires: m.requires,
                    rescue: m.rescue,
                    patron: faction_index(&m.patron),
                    against: faction_index(&m.against),
                    standing: m.standing,
                    needs: m
                        .needs
                        .iter()
                        .filter_map(|(id, &n)| faction_index(id).map(|f| (f, n)))
                        .collect(),
                    site: site_index(&m.site),
                    cleanses: blight_index(&m.cleanses),
                    home: m.home,
                    hunts: m.hunts,
                    tech: (!m.tech.is_empty()).then(|| m.tech.clone()),
                    once: m.once,
                    auto: m.auto,
                    raided: (!m.raided.is_empty())
                        .then(|| rs.missions.iter().position(|o| o.id == m.raided))
                        .flatten(),
                    alone: (!m.alone.is_empty()).then(|| m.alone.clone()),
                    partial: m.partial,
                    reserve: m.reserve,
                    regrows: m.regrows,
                    nearby: m.nearby,
                    after: (!m.after.is_empty())
                        .then(|| rs.tiles.iter().position(|t| t.id == m.after))
                        .flatten()
                        .map(|i| i as i16),
                    abilities: ability_mask(&m.abilities),
                    yields: m
                        .yields
                        .iter()
                        .map(|set| {
                            set.iter()
                                .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                                .collect()
                        })
                        .collect(),
                    floor: m
                        .floor
                        .iter()
                        .map(|set| {
                            set.iter()
                                .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                                .collect()
                        })
                        .collect(),
                })
                .collect(),
        ));
        world.insert_resource(RecruitRules(
            rs.recruits
                .iter()
                .map(|r| RecruitRule {
                    id: r.id.clone(),
                    sprite: r.sprite.clone(),
                    requires: r.requires,
                    cost: r
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    skills: r
                        .skills
                        .iter()
                        .filter_map(|(id, &xp)| skill_index(id).map(|i| (i, xp)))
                        .collect(),
                    stats: r
                        .stats
                        .iter()
                        .filter_map(|(id, &v)| stat_index(id).map(|i| (i, v)))
                        .collect(),
                    perks: r.perks.clone(),
                    needs: r
                        .needs
                        .iter()
                        .filter_map(|(id, &n)| faction_index(id).map(|f| (f, n)))
                        .collect(),
                    gear: r.gear.iter().filter_map(|id| item_index(id)).collect(),
                    role: Spec::from_key(&r.role).filter(|&s| s != Spec::Free),
                })
                .collect(),
        ));
        world.insert_resource(Fame::default());
        // Снаряжение — свойство предмета, а шаблон ссылается на предметы по
        // имени: в правилах, как и в цене тайла, остаются индексы палитры.
        world.insert_resource(ItemRules(
            rs.items
                .iter()
                .map(|i| ItemRule {
                    force: i.force,
                    nutrition: i.nutrition,
                    mends: i.mends,
                    collects: i.collects,
                    sweeps: i.sweeps,
                    grants: ability_mask(&i.grants),
                    collected: ability_index(&i.collected),
                    personal: i.personal,
                    wear: i.wear,
                    uses: i.uses,
                    slot: i.slot.clone(),
                    skills: i
                        .skills
                        .iter()
                        .filter_map(|(id, &n)| {
                            rs.skills.iter().position(|s| &s.id == id).map(|k| (k, n))
                        })
                        .collect(),
                    requires: i.requires.clone(),
                    pack: i.pack,
                    patch: i.patch,
                    camp: i.camp,
                    wake: i.wake,
                })
                .collect(),
        ));
        world.insert_resource(UnitRules { carry: rs.carry });
        // Какой вылазкой осваивается возможность отряда (§12.261). Пропавший
        // `id` вылазки значит «освоена с начала» — как пустое поле.
        world.insert_resource(AbilityRules(
            rs.abilities
                .iter()
                .map(|a| rs.missions.iter().position(|m| m.id == a.after))
                .collect(),
        ));
        world.insert_resource(PerkRules(
            rs.perks
                .iter()
                .map(|p| PerkRule {
                    id: p.id.clone(),
                    road: p.road,
                    carry: p.carry,
                })
                .collect(),
        ));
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
        world.insert_resource(Trace::default());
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

        // Стартовый запас. Стартовая застройка (`build`) при этом бесплатна —
        // это уже существующая база, а не работа котов.
        for s in &rs.stock {
            let Some(item) = item_index(&s.item) else {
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

        let mut found = FoundRules::default();
        for u in &rs.units {
            let stats: Vec<(usize, i32)> = u
                .stats
                .iter()
                .filter_map(|(id, &v)| stat_index(id).map(|i| (i, v)))
                .collect();
            let gear: Vec<usize> = u.gear.iter().filter_map(|id| item_index(id)).collect();
            // Кот-находка (§12.367) на старте не стоит: он придёт с вылазки.
            if !u.found.is_empty() {
                if let Some(mission) = rs.missions.iter().position(|m| m.id == u.found) {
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
                &mut world,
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

        // Описание условий уезжает в `meta` **разобранным ядром** (§12.159): вид
        // называет каждое словом и ставит напротив дату, а порядок остаётся один
        // — тот, в котором стоят `GoalRule::tests`. Позиции сходятся по индексу,
        // как и везде в протоколе (`GoalSnap::def` адресует ровно этот список);
        // расхождение длин бывает только у сбитого рулсета и ловится сторожем
        // `the_shipped_ruleset_keeps_every_goal`.
        let mut goals = rs.goals;
        for (def, rule) in world.resource::<GoalRules>().0.iter().enumerate() {
            if let Some(g) = goals.get_mut(def) {
                g.parts = rule.tests.clone();
            }
        }

        let structures = {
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
        };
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
            lairs: rs.lairs,
            recruits: rs.recruits,
            research: rs.research,
            recipes: rs.recipes,
            timeline: rs.timeline,
            goals,
            width: w,
            height: h,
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
    pub fn new_game(ruleset_yaml: &str, challenge: bool) -> Result<Sim, JsValue> {
        let mut sim = Sim::new(ruleset_yaml)?;
        sim.set_mode(if challenge {
            GameMode::Challenge
        } else {
            GameMode::Free
        });
        Ok(sim)
    }
}
