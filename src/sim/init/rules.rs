//! Рулсет → правила мира: по функции на палитру. Имена в записях становятся
//! индексами, состояния здесь нет.

use crate::components::*;
use crate::ruleset::{ActionDef, TargetDef};
use crate::ruleset::{Ruleset, SLOT};
use std::collections::BTreeMap;

/// Имена рулсета → индексы палитр. Пропавшее имя даёт `None` и схлопывается:
/// опечатку в контенте ловит сторож, а не конструктор.
///
/// Предмет, тайл, навык — всё ходит по ядру номером записи, а имена живут только
/// в рулсете.
pub(super) struct Ids<'a> {
    pub(super) rs: &'a Ruleset,
}

impl Ids<'_> {
    pub(super) fn tile(&self, id: &str) -> Option<usize> {
        self.rs.tiles.iter().position(|x| x.id == id)
    }

    pub(super) fn item(&self, id: &str) -> Option<usize> {
        self.rs.items.iter().position(|x| x.id == id)
    }

    pub(super) fn skill(&self, id: &str) -> Option<usize> {
        self.rs.skills.iter().position(|x| x.id == id)
    }

    pub(super) fn stat(&self, id: &str) -> Option<usize> {
        self.rs.stats.iter().position(|x| x.id == id)
    }

    pub(super) fn site(&self, id: &str) -> Option<usize> {
        self.rs.sites.iter().position(|x| x.id == id)
    }

    pub(super) fn blight(&self, id: &str) -> Option<usize> {
        self.rs.blights.iter().position(|x| x.id == id)
    }

    /// Набор `{шкала: сколько}` (§12.634); имена уже проверил `Ruleset::check_meters`.
    fn meters(&self, set: &BTreeMap<String, i32>) -> Vec<(usize, i32)> {
        (self.rs.meters.iter().enumerate())
            .filter_map(|(i, m)| set.get(&m.id).map(|&n| (i, n)))
            .collect()
    }

    pub(super) fn place(&self, id: &str) -> Option<usize> {
        self.rs.places.iter().position(|x| x.id == id)
    }

    /// Цель заказа (§12.632). Что `id` на месте, уже проверил `Ruleset::check_orders`.
    fn target(&self, def: &TargetDef) -> Target {
        let found = match def {
            TargetDef::None => None,
            TargetDef::Site(id) => self.site(id).map(Target::Site),
            TargetDef::Place(id) => self.place(id).map(Target::Place),
            TargetDef::Blight(None) => Some(Target::Blight(None)),
            TargetDef::Blight(Some(id)) => self.blight(id).map(|i| Target::Blight(Some(i))),
            TargetDef::Entrance => Some(Target::Entrance),
            TargetDef::Captive => Some(Target::Captive),
            TargetDef::Base => Some(Target::Base),
        };
        found.unwrap_or_default()
    }

    pub(super) fn faction(&self, id: &str) -> Option<usize> {
        self.rs.factions.iter().position(|x| x.id == id)
    }

    pub(super) fn mission(&self, id: &str) -> Option<usize> {
        self.rs.missions.iter().position(|x| x.id == id)
    }

    pub(super) fn recipe(&self, id: &str) -> Option<usize> {
        self.rs.recipes.iter().position(|x| x.id == id)
    }

    /// Возможности отряда (§12.260): от записи остаётся бит маски, а маска
    /// вмещает 64 — пропавший `id` и лишняя запись схлопываются в ноль.
    fn ability(&self, id: &str) -> Option<usize> {
        self.rs
            .abilities
            .iter()
            .position(|a| a.id == id)
            .filter(|&i| i < 64)
    }

    fn ability_mask(&self, ids: &[String]) -> u64 {
        ids.iter()
            .filter_map(|id| self.ability(id))
            .fold(0u64, |m, i| m | (1 << i))
    }

    /// Набор `{предмет: сколько}` — цена, добыча, запас. Порядок задан `BTreeMap`
    /// (по имени), то есть детерминирован (§12.21).
    fn counts(&self, set: &BTreeMap<String, i32>) -> Vec<(usize, i32)> {
        set.iter()
            .filter_map(|(id, &n)| self.item(id).map(|i| (i, n)))
            .collect()
    }
}

/// Ступени параметров (§12.70): что параметр делает **прямо сейчас**, в
/// отличие от `demands` у навыка, который задаёт его потолок (§12.42).
pub(super) fn stat_rules(ids: &Ids) -> StatRules {
    let rs = ids.rs;
    StatRules(
        rs.stats
            .iter()
            .map(|s| StatRule {
                id: s.id.clone(),
                steps: s.steps.clone(),
            })
            .collect(),
    )
}

pub(super) fn skill_rules(ids: &Ids) -> SkillRules {
    let rs = ids.rs;
    SkillRules(
        rs.skills
            .iter()
            .map(|s| SkillRule {
                id: s.id.clone(),
                levels: s.levels.clone(),
                taught: s.taught,
                tutor: s.tutor,
                stat: ids.stat(&s.stat),
                demands: s.demands.clone(),
            })
            .collect(),
    )
}

/// Тайлы. Цена в рулсете — имена предметов, в правилах — индексы палитры.
///
/// Ворота по находке и по постройке (§12.210). Предшественник ищется
/// **выше по палитре** — цепочка идёт вперёд, поэтому цикл невыразим по
/// построению; пропавшее имя даёт `None`, то есть открытый тайл:
/// испорченный контент обязан показывать лишнее, а не запирать партию
/// молча (стережёт `the_shipped_ruleset_chains_its_palette_forward`).
pub(super) fn tile_rules(ids: &Ids) -> TileRules {
    let rs = ids.rs;
    TileRules(
        rs.tiles
            .iter()
            .enumerate()
            .map(|(def, t)| TileRule {
                cost: ids.counts(&t.cost),
                capacity: t.capacity,
                priority: t.priority,
                rest: t.rest,
                wake: t.wake,
                heal: t.heal,
                gate: t.gate,
                muster: t.muster,
                brief: t.brief,
                teaches: t.teaches.iter().filter_map(|k| ids.skill(k)).collect(),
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
                sighted: t.sighted.iter().filter_map(|id| ids.item(id)).collect(),
                mastered: t
                    .mastered
                    .iter()
                    .filter_map(|(id, &lvl)| ids.skill(id).map(|s| (s, lvl)))
                    .collect(),
                // Предшественник выше по палитре (§12.209) — или вне её
                // (§12.418): руину чинят, а не строят, и у починенного
                // тайла (`internal`) своих ворот в очереди палитры нет, так
                // что цикла через него не сложить. Индексы при этом растут
                // только в конец, и выше починенный стол не встать.
                // Сам себя тайл называть вправе (§12.425): «такой хоть раз
                // стоял» — значит его починили или откопали, и палитра
                // открывается находкой (лежанка, склад).
                after: ids
                    .tile(&t.after)
                    .filter(|&prev| prev <= def || rs.tiles[prev].internal)
                    .map(|prev| prev as i16),
                raided: (!t.raided.is_empty())
                    .then(|| ids.mission(&t.raided))
                    .flatten(),
                on: ids
                    .tile(&t.on)
                    .filter(|&prev| prev < def)
                    .map(|prev| prev as i16),
                reached: ids.tile(&t.reached).map(|t| t as i16),
                holds: ids.counts(&t.holds),
                keeps: t.keeps.iter().filter_map(|id| ids.item(id)).collect(),
                examine: ids.tile(&t.examine).map(|t| t as i16),
                repair: ids.tile(&t.repair).map(|t| t as i16),
                repair_cost: ids.counts(&t.repair_cost),
                skill: ids.skill(&t.skill),
                fixed: t.fixed,
                clearable: t.clearable,
                internal: t.internal,
                quiet: t.quiet,
                noisy: t.noisy,
                clean: t.clean,
                dirty: t.dirty,
                surface: t.surface,
            })
            .collect(),
    )
}

/// Штампы (§12.160). Пропавший id тайла схлопывается в `None`, то есть
/// «эту клетку штамп не трогает», — ровно как `filter_map` глотает
/// пропавшие id в других палитрах; сторож дерева на это и заведён.
pub(super) fn structure_rules(ids: &Ids, tiles: &TileRules) -> StructureRules {
    let rs = ids.rs;
    let mut rules: Vec<StructureRule> = rs
        .structures
        .iter()
        .map(|d| StructureRule {
            cells: d
                .cells
                .iter()
                .map(|row| {
                    row.iter()
                        .map(|c| c.as_deref().and_then(|id| ids.tile(id)).map(|i| i as i16))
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
        .collect();
    // Рост клеток штампов (§12.420): раскопка и ремонт — не разборка.
    let n = tiles.0.len() as i16;
    for rule in &mut rules {
        let mut out = Vec::new();
        for t in rule.cells.iter().flatten().flatten().copied() {
            for to in (0..n).filter(|&to| to != t && tiles.grows_into(t, to)) {
                if !out.contains(&(t, to)) {
                    out.push((t, to));
                }
            }
        }
        rule.grows = out;
    }
    StructureRules(rules)
}

/// Темы науки.
pub(super) fn research_rules(ids: &Ids) -> ResearchRules {
    let rs = ids.rs;
    ResearchRules(
        rs.research
            .iter()
            .map(|r| ResearchRule {
                id: r.id.clone(),
                level: r.level,
                work: r.work,
                cost: ids.counts(&r.cost),
                specimen: ids.counts(&r.specimen),
                gives: ids.counts(&r.gives),
                requires: r.requires.clone(),
                mastered: r
                    .mastered
                    .iter()
                    .filter_map(|(id, &lvl)| ids.skill(id).map(|sk| (sk, lvl)))
                    .collect(),
            })
            .collect(),
    )
}

/// Рецепты.
pub(super) fn craft_rules(ids: &Ids) -> CraftRules {
    let rs = ids.rs;
    CraftRules(
        rs.recipes
            .iter()
            .map(|r| CraftRule {
                id: r.id.clone(),
                work: r.work,
                cost: ids.counts(&r.cost),
                gives: ids.counts(&r.gives),
                requires: r.requires.clone(),
                salvage: r.salvage,
            })
            .collect(),
    )
}

/// Расписание.
pub(super) fn timeline_rules(ids: &Ids) -> TimelineRules {
    let rs = ids.rs;
    TimelineRules(
        rs.timeline
            .iter()
            .map(|e| EventRule {
                at: e.at,
                reveal: e.reveal,
                requires: e.requires.clone(),
                gift: ids.counts(&e.gift),
                fame: e.fame,
                toll: e.toll,
                seeds: e
                    .seeds
                    .iter()
                    .filter_map(|(site, blight)| Some((ids.site(site)?, ids.blight(blight)?)))
                    .collect(),
            })
            .collect(),
    )
}

/// Цели партии (§12.58). Индексы палитр — те же, что везде: тайл, миссия
/// и рецепт адресуются номером записи, технология — именем.
pub(super) fn goal_rules(ids: &Ids) -> GoalRules {
    let rs = ids.rs;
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
                tests.push(GoalTest::Tile(ids.tile(id)?, g.count.max(1)));
            }
            // Набор раскладывается **по предмету на условие** (§12.159):
            // у каждого своя дата, а лом и образцы приходят на базу в
            // разное время. Счёт от этого не меняется — `progress_of`
            // берёт узкое место что по набору, что по списку условий, —
            // а поздравлению есть что сказать про каждую строку.
            // Порядок детерминирован: `BTreeMap` отсортирован по `id`.
            for (id, &n) in &g.stored {
                if let Some(item) = ids.item(id) {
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
                tests.push(GoalTest::Raid(ids.mission(id)?));
            }
            if let Some(id) = &g.craft {
                tests.push(GoalTest::Craft(ids.recipe(id)?));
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
                if let Some(faction) = ids.faction(id) {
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
    GoalRules(
        goal_rules
            .into_iter()
            .zip(goal_after)
            .map(|((_, rule), after)| GoalRule { after, ..rule })
            .collect(),
    )
}

/// Пролог (§12.501): заказ по `id`, тем же поиском, что `raided`.
pub(super) fn prologue_rules(ids: &Ids) -> PrologueRules {
    let rs = ids.rs;
    PrologueRules(
        (!rs.prologue.until.is_empty())
            .then(|| ids.mission(&rs.prologue.until))
            .flatten(),
    )
}

/// Фракции — такая же палитра, как предметы и параметры: в правилах от
/// фракции остаётся индекс записи (§12.43).
pub(super) fn faction_rules(ids: &Ids) -> FactionRules {
    let rs = ids.rs;
    FactionRules(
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
                            ids.item(id).map(|i| {
                                // `needs` упорядочен по индексу фракции —
                                // дословно `needs` у вылазки и кандидата.
                                let mut needs: Vec<(usize, i32)> = def
                                    .needs
                                    .iter()
                                    .filter_map(|(id, &n)| ids.faction(id).map(|f| (f, n)))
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
    )
}

/// Свои шкалы кота (§12.634).
pub(super) fn meter_rules(ids: &Ids) -> MeterRules {
    MeterRules(
        (ids.rs.meters.iter())
            .map(|m| MeterRule {
                max: m.max,
                starve: m.starve,
            })
            .collect(),
    )
}

/// Действия на месте (§12.640). Имена и числа уже проверил `Ruleset::check_actions`.
pub(super) fn action_rules(ids: &Ids) -> ActionRules {
    let rule = |a: &ActionDef| {
        let steps = (a.scales.iter()).filter_map(|(id, s)| {
            let (scale, max) = ids.rs.scale(id)?;
            Some(ActionStep {
                scale,
                tick: s.tick,
                start: s.start,
                stop: s.stop.unwrap_or(max),
                max,
            })
        });
        Some(ActionRule {
            tile: ids.tile(&a.tile)? as i16,
            onto: a.onto,
            steps: steps.collect(),
        })
    };
    ActionRules(ids.rs.all_actions().iter().filter_map(rule).collect())
}

/// Ход шкал от занятия: свои по порядку палитры, потом `drifts:`.
pub(super) fn drift_rules(ids: &Ids) -> DriftRules {
    let own = ids.rs.meters.iter().map(|m| (&m.id, m.tick));
    let more = ids.rs.drifts.iter().map(|d| (&d.scale, d.tick));
    DriftRules(
        own.chain(more)
            .filter_map(|(id, tick)| {
                let (scale, max) = ids.rs.scale(id)?;
                Some(DriftRule { scale, tick, max })
            })
            .collect(),
    )
}

/// Породы очагов.
pub(super) fn blight_rules(ids: &Ids) -> BlightRules {
    let rs = ids.rs;
    BlightRules(
        rs.blights
            .iter()
            .map(|b| BlightRule {
                grows: b.grows,
                stages: b.stages,
                spreads: b.spreads,
                danger: b.danger,
                ward: b.ward,
                partial: b.partial,
            })
            .collect(),
    )
}

/// Виды мест (§12.631): ступени и стоянки — правила, первое место — состояние.
pub(super) fn place_rules(ids: &Ids) -> PlaceRules {
    let rs = ids.rs;
    PlaceRules(
        rs.places
            .iter()
            .map(|p| PlaceKind {
                id: p.id.clone(),
                order: rs.missions.iter().position(|m| m.target.place() == p.id),
                ranks: (p.ranks.iter())
                    .map(|r| PlaceRank {
                        danger: r.danger,
                        fame: r.fame,
                        standing: r.standing,
                        loot: ids.counts(&r.loot),
                        ring: r.ring,
                        weight: r.weight,
                    })
                    .collect(),
                spots: p.spots.clone(),
                keeps: p.keeps,
                max: p.max,
                grows: p.grows,
                sends: p.sends,
                lull: p.lull,
                tips: p.tips,
                hidden: p.hidden,
                guarded: p.guarded,
                partial: p.partial,
                leaves: rs.places.iter().position(|k| k.id == p.leaves),
            })
            .collect(),
    )
}

/// Заказы вылазок.
pub(super) fn mission_rules(ids: &Ids) -> MissionRules {
    let rs = ids.rs;
    MissionRules(
        rs.missions
            .iter()
            .map(|m| MissionRule {
                hauled: false,
                target: ids.target(&m.target),
                effects: m.effects.clone(),
                squad: m.squad.bounds().0,
                squad_max: m.squad.bounds().1,
                stealth: m.stealth,
                travel: m.travel,
                legs: m.legs,
                work: m.work,
                danger: m.danger,
                toll: m.toll,
                spends: ids.meters(&m.spends),
                harm: m.harm,
                loot: ids.counts(&m.loot),
                fame: m.fame,
                requires: m.requires,
                patron: ids.faction(&m.patron),
                against: ids.faction(&m.against),
                standing: m.standing,
                needs: m
                    .needs
                    .iter()
                    .filter_map(|(id, &n)| ids.faction(id).map(|f| (f, n)))
                    .collect(),
                tech: (!m.tech.is_empty()).then(|| m.tech.clone()),
                once: m.once,
                auto: m.auto,
                raided: (!m.raided.is_empty())
                    .then(|| ids.mission(&m.raided))
                    .flatten(),
                alone: (!m.alone.is_empty()).then(|| m.alone.clone()),
                partial: m.partial,
                reserve: m.reserve,
                packs: m.packs.iter().filter_map(|id| ids.item(id)).collect(),
                regrows: m.regrows,
                after: (!m.after.is_empty())
                    .then(|| ids.tile(&m.after))
                    .flatten()
                    .map(|i| i as i16),
                abilities: ids.ability_mask(&m.abilities),
                yields: m.yields.iter().map(|set| ids.counts(set)).collect(),
                floor: m.floor.iter().map(|set| ids.counts(set)).collect(),
            })
            .collect(),
    )
}

/// Кандидаты в «Найме».
pub(super) fn recruit_rules(ids: &Ids) -> RecruitRules {
    let rs = ids.rs;
    RecruitRules(
        rs.recruits
            .iter()
            .map(|r| RecruitRule {
                id: r.id.clone(),
                sprite: r.sprite.clone(),
                requires: r.requires,
                cost: ids.counts(&r.cost),
                skills: r
                    .skills
                    .iter()
                    .filter_map(|(id, &xp)| ids.skill(id).map(|i| (i, xp)))
                    .collect(),
                stats: r
                    .stats
                    .iter()
                    .filter_map(|(id, &v)| ids.stat(id).map(|i| (i, v)))
                    .collect(),
                perks: r.perks.clone(),
                needs: r
                    .needs
                    .iter()
                    .filter_map(|(id, &n)| ids.faction(id).map(|f| (f, n)))
                    .collect(),
                gear: r.gear.iter().filter_map(|id| ids.item(id)).collect(),
                role: Spec::from_key(&r.role).filter(|&s| s != Spec::Free),
            })
            .collect(),
    )
}

/// Снаряжение — свойство предмета, а шаблон ссылается на предметы по
/// имени: в правилах, как и в цене тайла, остаются индексы палитры.
pub(super) fn item_rules(ids: &Ids) -> ItemRules {
    let rs = ids.rs;
    ItemRules(
        rs.items
            .iter()
            .map(|i| ItemRule {
                force: i.force,
                pockets: i.pockets,
                nutrition: i.nutrition,
                mends: i.mends,
                collects: i.collects,
                sweeps: i.sweeps,
                grants: ids.ability_mask(&i.grants),
                collected: ids.ability(&i.collected),
                personal: i.personal,
                wear: i.wear,
                uses: i.uses,
                slot: i.slot.clone(),
                skills: i
                    .skills
                    .iter()
                    .filter_map(|(id, &n)| ids.skill(id).map(|k| (k, n)))
                    .collect(),
                requires: i.requires.clone(),
                pack: i.pack,
                bulky: i.bulky,
                patch: i.patch,
                camp: i.camp,
                wake: i.wake,
            })
            .collect(),
    )
}

/// Какой вылазкой осваивается возможность отряда (§12.261). Пропавший
/// `id` вылазки значит «освоена с начала» — как пустое поле.
pub(super) fn ability_rules(ids: &Ids) -> AbilityRules {
    let rs = ids.rs;
    AbilityRules(rs.abilities.iter().map(|a| ids.mission(&a.after)).collect())
}

/// Перки.
pub(super) fn perk_rules(ids: &Ids) -> PerkRules {
    let rs = ids.rs;
    PerkRules(
        rs.perks
            .iter()
            .map(|p| PerkRule {
                id: p.id.clone(),
                road: p.road,
                carry: p.carry,
            })
            .collect(),
    )
}
