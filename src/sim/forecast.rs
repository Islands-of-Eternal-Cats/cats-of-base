//! Прогноз вылазки: сила, срок, исход, кто держит сбор. Те же выражения, что у
//! заявки (инвариант 14).

use super::raids::Refusal;
use super::snapshot::bits;
use super::{NEARBY_AT, Sim};
use crate::components::*;
use crate::gear::OutfitPlan;
use crate::hex::{Hex, spot_code, spot_of};
use crate::map::BaseMap;
use crate::missions::{
    Crew, OrderTake, Readiness, Stamina, crew_danger, crew_force, crew_traits, duration,
    field_work, guide_of, guide_value, hex_len, outcome, readiness, travel,
};
use crate::sites::{aim_of, spot_danger, targets_of};
use crate::skills::{SKILL_RAID, level_of};
use crate::slots::seats_at;
use crate::snapshot::{AimSnap, FieldShort, Forecast, NearbySnap, NodeOrder, NodeSnap};
use bevy_ecs::prelude::*;

/// Недостача `short` в процентах шкалы `max`, вверх и не меньше процента
/// (§12.506): «не хватит на 0 %» читалось бы как «хватит».
pub(super) fn short_pct(short: i32, max: i32) -> i32 {
    match max {
        m if m > 0 => ((short as i64 * 100 + m as i64 - 1) / m as i64).max(1) as i32,
        _ => 0,
    }
}

impl Sim {
    /// Базовая ставка ходьбы за тик дороги (§12.507): без «Выносливости» и
    /// сытый — потолок, который прогноз пишет «до −N». Тот же `road_toll`,
    /// которым дорогу оплачивает уход.
    pub(crate) fn walk_rate(&self) -> i32 {
        crate::missions::road_toll(
            self.world.resource::<NeedRules>(),
            self.world.resource::<FoodRules>(),
            self.world.resource::<StatRules>(),
            None,
            None,
        )
    }

    /// Кто из отряда `cats` работает на заказе (§12.522), по `id`. **Одно
    /// выражение на прогноз и заявку** (инвариант 14).
    ///
    /// Выбор игрока действует, пока отряд тот же и названных не больше
    /// предела; иначе выбирает ядро (`missions::pick_workers`). Предел —
    /// `squad_max`, у «Пошарить рядом» — сколько мест осталось (§12.363). Мест
    /// нет вовсе — считаем по пределу: прогноз нужен и погашенной кнопке, а
    /// заявку отклонит `launch_at`.
    ///
    /// `walk` — сколько отряду идти туда и домой; `None` — дорога с базы.
    pub(super) fn workers_of(
        &mut self,
        cats: &[Entity],
        def: usize,
        walk: Option<i32>,
    ) -> Vec<Entity> {
        // Целей у заказа бывает несколько, а работники на все одни: мерим по той, куда
        // ушла бы заявка без названной.
        let at = (def, self.spot_now(def));
        let Some(rule) = self.rule_at(at.0, at.1) else {
            return cats.to_vec();
        };
        let most = match rule.squad_max {
            0 => usize::MAX,
            n => n,
        };
        let limit = match self.nearby_room(def) {
            Some(room) if room > 0 => room.min(most),
            _ => most,
        };
        if let Some(pick) = self.worker_pick.get(&def)
            && pick.units.len() <= limit
            && {
                let mut crew = self.names_of(cats);
                crew.sort_unstable();
                crew == pick.crew
            }
        {
            let named: Vec<Entity> = cats
                .iter()
                .copied()
                .filter(|&e| {
                    self.world
                        .get::<UnitId>(e)
                        .is_some_and(|u| pick.units.contains(&u.0))
                })
                .collect();
            if named.len() == pick.units.len() {
                return named;
            }
        }
        if cats.len() <= limit {
            return cats.to_vec();
        }
        let walk = walk.unwrap_or_else(|| travel(&rule, self.traits_of(cats)));
        // Плата — по ноше на весь отряд (§12.667): от того, кто работает, она не зависит.
        let crew = self.with_stint(self.traits_of(cats), &rule, cats, Some(walk));
        let toll = self.hauled_order(at, &rule, crew, cats.len()).toll;
        let ready = self.readiness_on(cats, walk, |_, _| toll);
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let skills = self.world.resource::<SkillRules>();
        let items = self.world.resource::<ItemRules>();
        let stats = self.world.resource::<StatRules>();
        let hands = cats
            .iter()
            .filter_map(|&cat| {
                let id = self.world.get::<UnitId>(cat)?.0.clone();
                let gear = self.world.get::<Gear>(cat);
                Some(crate::missions::Hand {
                    cat,
                    force: 1
                        + raid.map_or(0, |s| level_of(skills, self.world.get::<Skills>(cat), s))
                        + items.force_of_gear(gear),
                    guide: guide_of(stats, self.world.get::<Stats>(cat)),
                    abilities: items.grants_of_gear(gear),
                    collects: items.collects_any(gear),
                    tired: ready
                        .iter()
                        .find(|(u, _)| *u == id)
                        .map_or(0, |(_, r)| match r {
                            Readiness::Ready => 0,
                            Readiness::Sleep => 1,
                            Readiness::Never(_) => 2,
                        }),
                    id,
                })
            })
            .collect();
        let samples = self
            .raid_portion(at, &rule)
            .iter()
            .any(|&(i, n)| n > 0 && items.collected(i).is_some());
        let picked = crate::missions::pick_workers(&rule, samples, limit, hands);
        cats.iter()
            .copied()
            .filter(|e| picked.contains(e))
            .collect()
    }

    /// Имена котов по порядку списка.
    pub(super) fn names_of(&self, cats: &[Entity]) -> Vec<String> {
        cats.iter()
            .filter_map(|&e| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
            .collect()
    }

    /// Работники для записи в вылазку (§12.522): работают все — список пуст.
    pub(super) fn workers_field(&self, cats: &[Entity], workers: &[Entity]) -> Vec<String> {
        if workers.len() == cats.len() {
            return Vec::new();
        }
        let mut ids = self.names_of(workers);
        ids.sort_unstable();
        ids
    }

    /// Свёртка отряда на заказе (§12.522): приборы работников, тропы любого.
    pub(super) fn order_traits(&self, cats: &[Entity], workers: &[Entity]) -> Crew {
        crate::missions::order_crew(self.traits_of(workers), self.traits_of(cats))
    }

    /// Свёртка отряда вместе с тем, на сколько штук ему хватит бодрости на этом заказе
    /// (§12.682). `walk` — дорога туда и домой, `None` — с базы. Дома меряют от полной
    /// шкалы, снаружи от нынешней (`missions::spare`).
    ///
    /// **Прежде чем звать `hauled_order`, `crew_portion` или `take_of`, пройди здесь**:
    /// иначе прогноз пообещает ношу, на которую не хватит сил.
    pub(crate) fn with_stint(
        &self,
        traits: Crew,
        rule: &MissionRule,
        cats: &[Entity],
        walk: Option<i32>,
    ) -> Crew {
        let walk = walk.unwrap_or_else(|| travel(rule, self.traits_of(cats)));
        let fielded = traits.fielded(rule.abilities, self.abilities_active());
        let needs = self.world.resource::<NeedRules>();
        let spares = cats.iter().map(|&e| {
            let st = crate::missions::stamina_of(
                needs,
                self.world.resource::<FoodRules>(),
                self.world.resource::<ItemRules>(),
                self.world.resource::<StatRules>(),
                self.world.get(e),
                self.world.get(e),
                self.world.get(e),
                self.world.get(e),
                self.world.get(e),
            );
            let home = self.world.get::<Away>(e).is_none();
            crate::missions::spare(needs, &st, walk, home)
        });
        let items = self.world.resource::<ItemRules>();
        Crew {
            stint: crate::missions::stint(items, fielded, rule, spares),
            ..traits
        }
    }

    /// Что принесут с заказа коты со свёрткой `traits` (§12.588): порция —
    /// **следующего** выполнения (§12.349), тем же `Reserves::portion`, что
    /// положит возвращение.
    ///
    /// `odds` — доля и провал того же прогноза: ношу по порядку набирают из того, что
    /// причитается с этим исходом (§12.662).
    pub(super) fn take_of(
        &self,
        at: Pitch,
        rule: &MissionRule,
        traits: Crew,
        odds: (i32, bool),
    ) -> OrderTake {
        let traits = traits.fielded(rule.abilities, self.abilities_active());
        let portion = self.crew_portion(at, rule, traits);
        let items = self.world.resource::<ItemRules>();
        // Сколько котов, добыче безразлично: от этого зависит одна плата (§12.667).
        let rule = crate::missions::hauled(items, traits, rule.squad_max, rule, &portion);
        let reap = crate::missions::reap(&rule, odds.0, odds.1);
        let first = self.loot_pick.get(&at.0).copied();
        crate::missions::order_take(items, traits, &rule, &portion, reap, first)
    }

    /// Состав узла для прогноза и работники на каждый заказ палитры (§12.522).
    fn order_crews(&mut self, x: i32, y: i32) -> (Vec<Entity>, Vec<Vec<Entity>>) {
        let roster = self.roster_of(x, y);
        let cats: Vec<Entity> = self
            .node_crew(&roster)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let count = self.world.resource::<MissionRules>().0.len();
        let workers = (0..count)
            .map(|def| self.workers_of(&cats, def, None))
            .collect();
        (cats, workers)
    }

    /// Срок каждого заказа для отряда этого узла (§12.70) — цена до нажатия.
    /// Тем же выражением, каким срок замёрзнет на уходе.
    pub(crate) fn node_spans(&mut self, x: i32, y: i32) -> Vec<i32> {
        self.node_times(x, y, duration)
    }

    /// Сколько из `node_linked_spans` займёт сам заказ, тиками (§12.610): работа и
    /// путь с караваном — его связь ускоряет, как всякую ходьбу.
    pub(crate) fn node_work_spans(&mut self, x: i32, y: i32) -> Vec<i32> {
        let works = self.node_times(x, y, field_work);
        let boosts = self.node_order_boosts(x, y);
        let (cats, _) = self.order_crews(x, y);
        let len = hex_len(
            self.world.resource::<FieldRules>().step(),
            self.traits_of(&cats).road_cut,
        );
        let sites = self.world.resource::<SiteRules>();
        let orders = self.orders_now();
        (works.iter().zip(orders.iter()).zip(boosts))
            .map(|((work, rule), boost)| {
                let led = crate::missions::led_time(rule, sites, len);
                work + crate::missions::linked_span(led, led, boost)
            })
            .collect()
    }

    /// Дорога с базы до места и домой по каждому заказу (§12.613); вместе с
    /// `node_work_spans` — ровно `node_linked_spans`.
    pub(crate) fn node_road_spans(&mut self, x: i32, y: i32) -> (Vec<i32>, Vec<i32>) {
        let works = self.node_work_spans(x, y);
        let spans = self.node_linked_spans(x, y);
        let boosts = self.node_order_boosts(x, y);
        let (cats, _) = self.order_crews(x, y);
        let crew = self.traits_of(&cats);
        let len = hex_len(self.world.resource::<FieldRules>().step(), crew.road_cut);
        let sites = self.world.resource::<SiteRules>();
        let there: Vec<i32> = (self.orders_now().iter().zip(boosts))
            .map(|(rule, boost)| {
                let walk = crate::missions::travel_there(rule, sites, len, crew);
                crate::missions::linked_span(walk, walk, boost)
            })
            .collect();
        let back = (spans.iter().zip(works).zip(&there))
            .map(|((span, work), there)| span - work - there)
            .collect();
        (there, back)
    }

    /// Время по каждому заказу для состава этого узла: `time` — срок или его часть.
    fn node_times(
        &mut self,
        x: i32,
        y: i32,
        time: fn(&MissionRule, usize, Crew) -> i32,
    ) -> Vec<i32> {
        let (cats, workers) = self.order_crews(x, y);
        let active = self.abilities_active();
        self.orders_now()
            .iter()
            .enumerate()
            .zip(&workers)
            .map(|((def, r), w)| {
                let traits = self.order_traits(&cats, w).fielded(r.abilities, active);
                let traits = self.with_stint(traits, r, &cats, None);
                let at = (def, self.spot_now(def));
                time(
                    &self.hauled_order(at, r, traits, cats.len()),
                    w.len(),
                    traits,
                )
            })
            .collect()
    }

    /// Слагаемые срока по каждому заказу для отряда этого узла (§12.256):
    /// `(дорога, работа)` **уже с тропами и сбором** — теми же `travel` и
    /// `work`, из которых `duration` сложил срок. ⚠️ Работа здесь в очках, а
    /// не в тиках: время её — `node_work_spans`.
    pub(crate) fn node_terms(&mut self, x: i32, y: i32) -> (Vec<i32>, Vec<i32>) {
        let (cats, workers) = self.order_crews(x, y);
        let all = self.traits_of(&cats);
        let active = self.abilities_active();
        let orders = self.orders_now();
        (
            orders.iter().map(|r| travel(r, all)).collect(),
            orders
                .iter()
                .enumerate()
                .zip(&workers)
                .map(|((def, r), w)| {
                    let traits = self.order_traits(&cats, w).fielded(r.abilities, active);
                    let traits = self.with_stint(traits, r, &cats, None);
                    let at = (def, self.spot_now(def));
                    crate::missions::work(&self.hauled_order(at, r, traits, cats.len()), traits)
                })
                .collect(),
        )
    }

    /// Освоенные базой возможности отряда маской (§12.261).
    pub(crate) fn abilities_active(&self) -> u64 {
        self.world
            .resource::<AbilityRules>()
            .active(self.world.resource::<Raids>())
    }

    /// `traits_of` по будущему снаряжению (§12.293).
    fn traits_planned(&self, cats: &[Entity], plan: &OutfitPlan) -> Crew {
        let gears: Vec<Option<Gear>> = cats
            .iter()
            .map(|&e| self.gear_as_planned(e, plan))
            .collect();
        crew_traits(
            self.world.resource::<ItemRules>(),
            self.world.resource::<PerkRules>(),
            cats.iter().zip(&gears).map(|(&e, g)| {
                let gear = g.as_ref();
                (
                    self.world.get(e),
                    Bearer {
                        gear,
                        ..self.bearer(e)
                    },
                )
            }),
        )
    }

    /// Длина шага по гексу у этих котов в сотых тика (§12.514): `outskirts.pace`,
    /// ускоренный тропами лучшего в отряде (`missions::hex_len`) — тот же, каким
    /// полевой отряд шагает (`field_step`).
    pub(super) fn hex_pace(&self, cats: &[Entity]) -> i32 {
        let rules = self.world.resource::<FieldRules>();
        crate::missions::hex_len(rules.step(), self.traits_of(cats).road_cut)
    }

    /// Готовность котов к заказу с базы (§12.514): дорога туда и обратно этим
    /// составом (с тропами, до названной цели) и плата заказа — тем же
    /// `missions::readiness`, каким `run_missions` решает, кому сперва
    /// выспаться. Пусто — заказа нет. По `id`.
    pub(super) fn sortie_readiness(
        &mut self,
        cats: &[Entity],
        def: usize,
        spot: Option<Hex>,
        // Мерить всех работниками: потянет ли ждущий, если поставить (§12.555).
        as_workers: bool,
    ) -> Vec<(String, Readiness)> {
        let Some(rule) = self.rule_at(def, spot) else {
            return Vec::new();
        };
        let workers = self.workers_of(cats, def, None);
        let traits = self
            .order_traits(cats, &workers)
            .fielded(rule.abilities, self.abilities_active());
        let walk = travel(&rule, traits);
        let traits = self.with_stint(traits, &rule, cats, Some(walk));
        let rule = self.hauled_order((def, spot), &rule, traits, cats.len());
        // Ждущий рядом платит простоем, а не платой заказа (§12.522).
        let work = field_work(&rule, workers.len(), traits);
        let names = self.names_of(crate::missions::toilers(Some(&rule), cats, &workers));
        self.readiness_on(cats, walk, |id, c| {
            let works = as_workers || names.iter().any(|n| n == id);
            crate::missions::stay_toll(works, rule.toll, c.idle, work)
        })
    }

    /// `readiness` по котам: пройти `walk` тиков и отработать плату, свою у
    /// каждого (§12.514, §12.522).
    pub(super) fn readiness_on(
        &mut self,
        cats: &[Entity],
        walk: i32,
        toll: impl Fn(&str, &Stamina) -> i32,
    ) -> Vec<(String, Readiness)> {
        let crew = self.stamina_of_cats(cats);
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        crew.into_iter()
            .map(|(id, c)| {
                let toll = toll(&id, &c);
                (id, readiness(needs, hurts, c, walk, toll))
            })
            .collect()
    }

    /// По каждому заказу — кому сперва выспаться и кто не дотянет и выспавшись
    /// (§12.514), для карточек штаба. Цель зачистки — та, куда пошёл бы отряд
    /// без выбора (`aim_of`), как у прогноза срока.
    ///
    /// Третьим — ждущие рядом, кто не дотянет **работником** (§12.555): уйти они
    /// не мешают, но ставить их вместо слабого незачем.
    pub(crate) fn node_rests(
        &mut self,
        x: i32,
        y: i32,
    ) -> (Vec<Vec<String>>, Vec<Vec<FieldShort>>, Vec<Vec<FieldShort>>) {
        let roster = self.roster_of(x, y);
        let cats: Vec<Entity> = self
            .node_crew(&roster)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let max = self.world.resource::<NeedRules>().max;
        let count = self.world.resource::<MissionRules>().0.len();
        let (mut sleeps, mut nevers) = (Vec::with_capacity(count), Vec::with_capacity(count));
        let mut weaks = Vec::with_capacity(count);
        let short_of = |unit, short| FieldShort {
            unit,
            why: "tired".to_string(),
            pct: short_pct(short, max),
            ..Default::default()
        };
        for def in 0..count {
            let spot = aim_of(
                self.world.resource::<MissionRules>(),
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                self.world.resource::<MapPlaces>(),
                def,
                None,
            )
            .and_then(|(_, spot)| spot);
            let (mut sleep, mut never) = (Vec::new(), Vec::new());
            for (unit, r) in self.sortie_readiness(&cats, def, spot, false) {
                match r {
                    Readiness::Ready => {}
                    Readiness::Sleep => sleep.push(unit),
                    Readiness::Never(short) => never.push(short_of(unit, short)),
                }
            }
            let rule = self.world.resource::<MissionRules>().0[def].clone();
            let workers = self.workers_of(&cats, def, None);
            let (drained, idle): (Vec<_>, Vec<_>) = (self.meter_shorts(&cats, &rule).into_iter())
                .partition(|s| self.names_of(&workers).contains(&s.unit));
            add_shorts(&mut never, drained);
            let mut weak: Vec<FieldShort> = self
                .sortie_readiness(&cats, def, spot, true)
                .into_iter()
                .filter_map(|(unit, r)| match r {
                    Readiness::Never(short) => Some(short_of(unit, short)),
                    _ => None,
                })
                .filter(|w| never.iter().all(|n| n.unit != w.unit))
                .collect();
            add_shorts(&mut weak, idle);
            weaks.push(weak);
            sleeps.push(sleep);
            nevers.push(never);
        }
        (sleeps, nevers, weaks)
    }

    /// Кому из этих котов не хватит своей шкалы на плату заказа (§12.634): одно
    /// выражение на заявку, приказ отряду снаружи и карточки.
    pub(super) fn meter_shorts(&self, cats: &[Entity], rule: &MissionRule) -> Vec<FieldShort> {
        let rules = &self.world.resource::<MeterRules>().0;
        (cats.iter())
            .filter_map(|&e| {
                let (i, short) =
                    crate::meters::short_of(self.world.get::<Meters>(e), &rule.spends)?;
                Some(FieldShort {
                    unit: self.world.get::<UnitId>(e)?.0.clone(),
                    why: "meter".to_string(),
                    meter: Some(i),
                    pct: short_pct(short, rules.get(i)?.max),
                })
            })
            .collect()
    }

    /// Шаг по гексу у отряда вылазки (`hex_pace`).
    pub(super) fn mission_pace(&mut self, mission_e: Entity) -> i32 {
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        self.hex_pace(&cats)
    }

    pub(crate) fn traits_of(&self, cats: &[Entity]) -> Crew {
        crew_traits(
            self.world.resource::<ItemRules>(),
            self.world.resource::<PerkRules>(),
            cats.iter().map(|&e| (self.world.get(e), self.bearer(e))),
        )
    }

    /// Опасность каждого заказа для отряда этого узла (§12.70): уже урезанная
    /// проводником, тем же выражением, что и на возвращении.
    pub(crate) fn node_dangers(&mut self, x: i32, y: i32) -> Vec<i32> {
        let (cats, workers) = self.order_crews(x, y);
        let guides: Vec<i32> = workers.iter().map(|w| self.guide_step_of(w)).collect();
        // Число лап нужно разведке (§12.113): у неё опасность растёт с составом,
        // и прогноз обязан показать этот рост до нажатия.
        let paws = cats.len();
        let orders = self.orders_now();
        let rules = self.world.resource::<MissionRules>();
        let places = self.world.resource::<MapPlaces>();
        let sites = self.world.resource::<SiteRules>();
        let blights = self.world.resource::<Blights>();
        let brules = self.world.resource::<BlightRules>();
        // Надбавка за очаг — там, куда **пошёл бы** этот заказ (§12.198): у
        // зачистки это самый тяжёлый гекс, у обычного заказа — его
        // собственное место. То же выражение, каким цель выберет заявка, иначе
        // прогноз считался бы по одному гексу, а отряд ушёл бы на другой.
        orders
            .iter()
            .enumerate()
            .map(|(def, r)| {
                let spot =
                    aim_of(rules, sites, blights, places, def, None).and_then(|(_, spot)| spot);
                crew_danger(
                    r,
                    spot_danger(brules, sites, blights, spot),
                    guides[def],
                    paws,
                )
            })
            .collect()
    }

    /// Вклад каждого готового кота в силу отряда, в порядке `ready_roster_of`
    /// (§12.71): сам кот стоит единицу, уровень «Вылазки» — сверху, надетое —
    /// ещё сверху. Ровно то же выражение, что в `run_missions` и в прогнозе
    /// идущей вылазки, — второй экземпляр в JS однажды пообещал бы игроку не ту
    /// силу, с которой отряд уйдёт (инвариант 14). `plan` — по будущему
    /// снаряжению вместо надетого (§12.293).
    pub(crate) fn node_forces_by(&mut self, x: i32, y: i32, plan: Option<&OutfitPlan>) -> Vec<i32> {
        let roster = self.roster_of(x, y);
        let crew = self.node_crew(&roster);
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let skill_rules = self.world.resource::<SkillRules>();
        let items = self.world.resource::<ItemRules>();
        crew.iter()
            .map(|&(e, _)| {
                1 + raid.map_or(0, |s| level_of(skill_rules, self.world.get::<Skills>(e), s))
                    + items.force_of_gear(self.gear_for(e, plan).as_ref())
            })
            .collect()
    }

    /// Сила **на каждом заказе** — по его работникам (§12.522). Свёртка вкладов
    /// своя у заказа (§12.113): на разведке сила это лучший, а не сумма.
    pub(crate) fn node_powers_by(&mut self, x: i32, y: i32, plan: Option<&OutfitPlan>) -> Vec<i32> {
        let (cats, workers) = self.order_crews(x, y);
        let forces = self.node_forces_by(x, y, plan);
        let rules = self.world.resource::<MissionRules>();
        rules
            .0
            .iter()
            .zip(&workers)
            .map(|(r, w)| {
                let mine = cats.iter().zip(&forces).filter(|(e, _)| w.contains(e));
                crew_force(r, mine.map(|(_, &f)| f))
            })
            .collect()
    }

    /// Прогноз исхода по каждому заказу для отряда этого узла (§12.71): доля
    /// добычи и провал, теми же `outcome`/`raid_danger`, какими они посчитаются
    /// на возвращении. Связь в силу здесь не входит намеренно: она копится за
    /// время вылазки и на уходе равна нулю (§12.60).
    pub(crate) fn node_outcomes(&mut self, x: i32, y: i32) -> (Vec<i32>, Vec<bool>) {
        let powers = self.node_powers_by(x, y, None);
        let dangers = self.node_dangers(x, y);
        let out: Vec<crate::missions::Outcome> = powers
            .iter()
            .zip(&dangers)
            .map(|(&f, &d)| outcome(d, f))
            .collect();
        (
            out.iter().map(|o| o.share).collect(),
            out.iter().map(|o| o.failed).collect(),
        )
    }

    /// Прогноз по **каждой цели** заказа на зачистку (§12.198).
    ///
    /// Заведён потому, что у такого заказа целей несколько, а сложность у них
    /// разная — она растёт со ступенью очага. Один прогноз на карточку обещал
    /// бы исход самого запущенного очага и на кнопке свежего: игрок читал бы
    /// «провал» там, где отряд справится. Инвариант 14 требует не «одно число
    /// на заказ», а **одно выражение**: `outcome` здесь тот же, каким исход
    /// посчитается на возвращении, просто спрошенный по каждой цели.
    ///
    /// Порядок целей задаёт ядро (`targets_of`) — от запущенного к свежему.
    pub(crate) fn node_aims(&mut self, x: i32, y: i32) -> Vec<AimSnap> {
        let powers = self.node_powers_by(x, y, None);
        let (cats, workers) = self.order_crews(x, y);
        let rules = self.world.resource::<MissionRules>().0.clone();
        let active = self.abilities_active();
        let rate = self.walk_rate();
        let boosts = self.node_order_boosts(x, y);
        let mut out = Vec::new();
        for (def, rule) in rules.iter().enumerate() {
            if !rule.targeted() {
                continue;
            }
            let guide = self.guide_step_of(&workers[def]);
            let traits = self.order_traits(&cats, &workers[def]);
            let targets = targets_of(
                self.world.resource::<MissionRules>(),
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                self.world.resource::<MapPlaces>(),
                def,
            );
            for spot in targets {
                let Some(rule) = self.rule_at(def, Some(spot)) else {
                    continue;
                };
                let extra = spot_danger(
                    self.world.resource::<BlightRules>(),
                    self.world.resource::<SiteRules>(),
                    self.world.resource::<Blights>(),
                    Some(spot),
                );
                let danger = crew_danger(&rule, extra, guide, cats.len());
                let o = outcome(danger, powers[def]);
                let traits = self.with_stint(traits, &rule, &cats, None);
                let crew = traits.fielded(rule.abilities, active);
                // Место с запасом — по ноше (§12.651): у каждого своя.
                let at = (def, Some(spot));
                let aimed = self.hauled_order(at, &rule, crew, cats.len());
                let road = travel(&aimed, crew);
                let span = duration(&aimed, workers[def].len(), crew);
                let linked = |span| crate::missions::linked_span(road, span, boosts[def]);
                let sites = self.world.resource::<SiteRules>();
                let len = hex_len(self.world.resource::<FieldRules>().step(), crew.road_cut);
                let there = crate::missions::travel_there(&aimed, sites, len, crew);
                let there = crate::missions::linked_span(there, there, boosts[def]);
                let take = self.take_of(at, &rule, traits, (o.share, o.failed));
                out.push(AimSnap {
                    def,
                    spot: spot_code(spot),
                    why: String::new(),
                    danger,
                    share: o.share,
                    failed: o.failed,
                    reap: crate::missions::reaped(&aimed, o),
                    toll: aimed.toll,
                    harm: crate::missions::wounds(&aimed, o.share, o.failed),
                    standing: aimed.standing,
                    load: crew.load.filter(|_| rule.packed()),
                    stint: crew.stint,
                    wait: self.wait_at(at, &rule, there, workers[def].len(), None),
                    span: linked(span),
                    road: there,
                    back: linked(road) - there,
                    work: field_work(&aimed, workers[def].len(), crew),
                    work_slow: field_work(&rule, rule.squad, Crew::default()),
                    road_toll: rate * road,
                    loot: take.loot,
                    offer: take.offer,
                    first: take.first,
                    fame: take.fame,
                    gather: take.gather,
                    samples: take.samples,
                });
            }
        }
        out
    }

    /// Ступень проводника среди этих котов — лучшая «Реакция» (§12.70).
    pub(super) fn guide_step_of(&self, cats: &[Entity]) -> i32 {
        let stats = self.world.resource::<StatRules>();
        cats.iter()
            .map(|&e| guide_of(stats, self.world.get::<Stats>(e)))
            .max()
            .unwrap_or(0)
    }

    /// Кто ведёт этих котов: лучшая ступень, ничья — по `id` (§11).
    fn guide_among(&self, cats: &[Entity]) -> String {
        let step = self.guide_step_of(cats);
        if step <= 0 {
            return String::new();
        }
        let stats = self.world.resource::<StatRules>();
        // Ничью по ступени решает **сырая реакция**, и только потом `id`
        // (§11, §12.70): ступень грубая, у реакции 5 и 7 она одна, и назвать
        // ведущим того, у кого реакция ниже, — заведомо неверное объяснение
        // при верной механике.
        cats.iter()
            .filter(|&&e| guide_of(stats, self.world.get::<Stats>(e)) == step)
            .filter_map(|&e| {
                let raw = guide_value(stats, self.world.get::<Stats>(e));
                self.world.get::<UnitId>(e).map(|u| (-raw, u.0.clone()))
            })
            .min()
            .map(|(_, id)| id)
            .unwrap_or_default()
    }

    /// Кто повёл бы группу стола `(x, y)`, пойди она вся (§12.524): по всем её
    /// котам на базе, с оставленными дома вместе. Ничья — та же `guide_among`.
    pub(crate) fn chief_of(&mut self, x: i32, y: i32) -> String {
        let ids = self.members_of(x, y);
        let home: Vec<Entity> = ids.iter().filter_map(|id| self.unit_on_base(id)).collect();
        self.guide_among(&home)
    }

    /// Прогноз и состояние отряда стола `(x, y)` для снимка (§12.71, §12.184).
    pub(super) fn node_snap(
        &mut self,
        x: i32,
        y: i32,
        name: String,
        named: bool,
        plan: &OutfitPlan,
    ) -> NodeSnap {
        let (x, y) = self.alias(x, y);
        // Обязанности берёт вся группа, а работников ей ставит ядро (§12.522,
        // §12.673): разовый выбор игрока её прогноза не касается.
        let ruled = self.world.resource::<AutoRaids>().runs(x, y);
        if ruled
            && !(self.worker_pick.is_empty()
                && self.loot_pick.is_empty()
                && self.stay_pick.is_empty())
        {
            return self.rule_view(|s| s.node_snap(x, y, name, named, plan));
        }
        let force = self.node_forces_by(x, y, None).iter().sum();
        let (shares, fails) = self.node_outcomes(x, y);
        // «Станет», когда отряд доберёт приписанное (§12.293).
        let force_next = self.node_forces_by(x, y, Some(plan)).iter().sum();
        // Собран ли отряд целиком (§12.148).
        let fit = self.squad_is_fit(x, y);
        let (roads, works) = self.node_terms(x, y);
        let (road_spans, back_spans) = self.node_road_spans(x, y);
        // Приборы и возможности — работников каждого заказа (§12.522), в шапке
        // отряда — всего состава.
        let (cats, workers) = self.order_crews(x, y);
        let node_traits = self.traits_of(&cats);
        let order_traits: Vec<Crew> = workers
            .iter()
            .zip(self.orders_now())
            .map(|(w, r)| self.with_stint(self.order_traits(&cats, w), &r, &cats, None))
            .collect();
        let next_traits: Vec<Crew> = workers
            .iter()
            .zip(self.orders_now())
            .map(|(w, r)| self.with_stint(self.traits_planned(w, plan), &r, &cats, None))
            .collect();
        let powers = self.node_powers_by(x, y, None);
        let powers_next = self.node_powers_by(x, y, Some(plan));
        let active = self.abilities_active();
        let (mut sleeps, mut shorts, mut weaks) = self.node_rests(x, y);
        let spans = self.node_spans(x, y);
        let linked = self.node_linked_spans(x, y);
        let boosts = self.node_order_boosts(x, y);
        let work_spans = self.node_work_spans(x, y);
        let dangers = self.node_dangers(x, y);
        let walk_rate = self.walk_rate();
        let orders: Vec<NodeOrder> = (self.orders_now().iter().enumerate())
            .map(|(def, r)| {
                let at = (def, self.spot_now(def));
                let odds = (shares[def], fails[def]);
                let take = self.take_of(at, r, order_traits[def], odds);
                let traits = order_traits[def].fielded(r.abilities, active);
                let mine = self.hauled_order(at, r, traits, cats.len());
                NodeOrder {
                    // Ворота знает тот, кто зовёт: `name_refusals`.
                    why: String::new(),
                    cast: Forecast {
                        road: road_spans[def],
                        back: back_spans[def],
                        boost: match linked[def] == spans[def] {
                            true => 0,
                            false => boosts[def],
                        },
                        work: work_spans[def],
                        workers: self.names_of(&workers[def]),
                        danger: dangers[def],
                        force: powers[def],
                        share: shares[def],
                        failed: fails[def],
                        reap: crate::missions::reap(&mine, shares[def], fails[def]),
                        toll: mine.toll,
                        harm: crate::missions::wounds(&mine, shares[def], fails[def]),
                        standing: mine.standing,
                        load: traits.load.filter(|_| r.packed()),
                        stint: traits.stint,
                        wait: self.wait_at(at, r, road_spans[def], workers[def].len(), None),
                        road_toll: walk_rate * roads[def],
                        loot: take.loot,
                        offer: take.offer,
                        first: take.first,
                        fame: take.fame,
                        gather: take.gather,
                        samples: take.samples,
                    },
                    span: spans[def],
                    walk: roads[def],
                    points: works[def],
                    lead: self.guide_among(&workers[def]),
                    force_next: powers_next[def],
                    loot_next: self.take_of(at, r, next_traits[def], odds).loot,
                    lacks: bits(r.abilities & !order_traits[def].abilities),
                    sleeps: std::mem::take(&mut sleeps[def]),
                    short: std::mem::take(&mut shorts[def]),
                    weak: std::mem::take(&mut weaks[def]),
                }
            })
            .collect();
        NodeSnap {
            x,
            y,
            name,
            named,
            crew: self.members_of(x, y),
            seats: {
                let owners = self.owners();
                seats_at(
                    self.world.resource::<BaseMap>(),
                    self.world.resource::<TileRules>(),
                    &owners,
                    (x, y),
                    TileRules::is_muster,
                )
            },
            ready: self.ready_roster_of(x, y),
            orders,
            aims: self.node_aims(x, y),
            force,
            force_next,
            guide: self.guide_among(&cats),
            chief: self.chief_of(x, y),
            trails: node_traits.road_cut,
            // Сбор в шапке отряда — каким он выйдет на обычный
            // заказ (§12.261): неосвоенный прибор цены не берёт.
            samples: node_traits.fielded(0, active).work_toll,
            busy: !self.node_is_free(x, y),
            ruled,
            fit,
            unfit: self.unfit_of(x, y),
            operator: self.operator_of(x, y),
            boost: self.boost_at(x, y),
            operator_boost: self.operator_boost_at(x, y),
            undressed: self.undressed_of(x, y),
            teaching: self.teaching_of(x, y),
        }
    }

    /// Вписать в прогноз отказы заявки (§12.621) — по каждому заказу и по каждой
    /// его цели. Отдельно от `node_snap`: команда у группы, смеси и свободных
    /// котов своя, а состав там бывает подменён (`crew_view`).
    pub(super) fn name_refusals(
        &mut self,
        node: &mut NodeSnap,
        gate: impl Fn(&mut Self, usize, Option<Hex>) -> Refusal,
    ) {
        for (def, order) in node.orders.iter_mut().enumerate() {
            order.why = gate(self, def, None).to_string();
        }
        for aim in &mut node.aims {
            aim.why = gate(self, aim.def, spot_of(aim.spot)).to_string();
        }
    }

    /// «Пошарить рядом» для снимка (§12.349): строка на каждый заказ без
    /// отряда. Кто свободен идти — тем же правилом, что у заявки (`launch_at`:
    /// не в отряде, не на вылазке, на базе); добыча следующего выхода — тем же
    /// `loot_for`, что положит возвращение; срок по числу лап — тем же
    /// `duration`, что замёрзнет на уходе (инвариант 14).
    pub(crate) fn nearby_snaps(&mut self) -> Vec<NearbySnap> {
        let rules = self.world.resource::<MissionRules>().0.clone();
        let free = self.free_cats();
        let mut out = Vec::new();
        for (def, rule) in rules.iter().enumerate().filter(|(_, r)| r.nearby()) {
            if !self.order_unlocked(rule) {
                continue;
            }
            let tally = self.world.resource::<RaidTally>().of(def);
            // Вылазок по заказу бывает несколько (§12.363): отряды и свободные
            // коты разом. Состав — все.
            let missions: Vec<Entity> = {
                let mut q = self.world.query::<(Entity, &Mission)>();
                q.iter(&self.world)
                    .filter(|(_, m)| m.def == def)
                    .map(|(e, _)| e)
                    .collect()
            };
            let running = !missions.is_empty();
            let mut crew: Vec<String> = {
                let mut q = self.world.query::<(&UnitId, &Squad)>();
                q.iter(&self.world)
                    .filter(|(_, s)| missions.contains(&s.0))
                    .map(|(u, _)| u.0.clone())
                    .collect()
            };
            crew.sort_unstable();
            out.push(NearbySnap {
                def,
                free: free.clone(),
                crew,
                running,
                loot: self.raid_portion((def, None), rule),
                spans: (1..=rule.squad_max.max(1))
                    .map(|paws| duration(rule, paws, Crew::default()))
                    .collect(),
                left: rule.yields.len().saturating_sub(tally),
            });
        }
        out
    }

    /// Прогноз «Окрестностей» (§12.349): тот же `NodeSnap`, что у отряда
    /// стола, по отмеченным свободным котам — на все заказы разом. Состав на
    /// время сборки подменяется клеткой-заглушкой (`crew_view`).
    pub(crate) fn outskirts_snap(&mut self) -> NodeSnap {
        let free = self.free_cats();
        let picked: Vec<String> = self
            .nearby_pick
            .iter()
            .filter(|id| free.contains(id))
            .cloned()
            .collect();
        self.crew_view = Some((NEARBY_AT, picked.clone()));
        let plan = self.outfit_plan();
        let mut node = self.node_snap(NEARBY_AT.0, NEARBY_AT.1, String::new(), false, &plan);
        self.crew_view = None;
        self.name_refusals(&mut node, |s, def, aim| {
            s.nodes_gate(def, &[], &picked, aim)
        });
        node
    }

    /// Прогноз общей вылазки выбранных отрядов (§12.364): тот же `node_snap`
    /// по объединённому составу на клетке ведущего стола — как у «Окрестностей»
    /// (`crew_view`), чтобы не заводить второй экземпляр арифметики исхода.
    /// Кто держит сбор, — объединение тех же `unfit_of` по каждому столу: его
    /// считают без подмены, по настоящим отрядам.
    pub(crate) fn combo_snap(&mut self) -> Option<NodeSnap> {
        let (cells, extra) = self.combo_of(&self.squad_pick.clone(), &self.nearby_pick.clone())?;
        // Смесь без отрядов (§12.469) прогнозом не бывает: одних свободных
        // котов считает «Окрестности» (`outskirts_snap`).
        let &lead = cells.first()?;
        let mut units = self.rosters_of(&cells);
        units.extend(extra.iter().cloned());
        units.sort_unstable();
        units.dedup();
        let unfit = self.mixed_unfit(&cells, &extra);
        let busy = cells.iter().any(|&(x, y)| !self.node_is_free(x, y));
        self.crew_view = Some((lead, units));
        let plan = self.outfit_plan();
        let mut node = self.node_snap(lead.0, lead.1, String::new(), false, &plan);
        self.crew_view = None;
        node.fit = unfit.is_empty();
        node.unfit = unfit;
        node.busy = busy;
        self.name_refusals(&mut node, |s, def, aim| {
            s.nodes_gate(def, &cells, &extra, aim)
        });
        Some(node)
    }

    /// Кто держит сбор смеси: группы — по `unfit_of`, свободный — тем же, что
    /// не пускает его в заявку (§12.349): не на базе, ранен, спит при «Беречь
    /// себя».
    pub(super) fn mixed_unfit(&mut self, teams: &[(i32, i32)], free: &[String]) -> Vec<String> {
        let ready: Vec<String> = self
            .ready_crew(free)
            .into_iter()
            .filter_map(|(e, _)| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
            .collect();
        let mut unfit: Vec<String> = teams
            .iter()
            .flat_map(|&(x, y)| self.unfit_of(x, y))
            .chain(free.iter().filter(|id| !ready.contains(id)).cloned())
            .collect();
        unfit.sort_unstable();
        unfit.dedup();
        unfit
    }

    /// Состав общей вылазки (§12.364, §12.365): выбранные столы — только
    /// настоящие, без повторов, в порядке выбора, первый ведущий — и свободные
    /// коты, взятые с ними (не в отряде и не на вылазке, по `id`). `None` —
    /// это не общая вылазка: стола нет вовсе или он один и без свободных.
    pub(super) fn combo_of(
        &mut self,
        cells: &[(i32, i32)],
        units: &[String],
    ) -> Option<(Vec<(i32, i32)>, Vec<String>)> {
        let mut out: Vec<(i32, i32)> = Vec::new();
        for &c in cells {
            let c = self.alias(c.0, c.1);
            // Пустой отряд в вылазку не берётся: вести ему некого, а ведущим
            // он увёл бы с собой стол.
            if self.is_squad(c) && !out.contains(&c) && !self.roster_of(c.0, c.1).is_empty() {
                out.push(c);
            }
        }
        let free = self.free_cats();
        let mut extra: Vec<String> = units
            .iter()
            .filter(|id| free.contains(id))
            .cloned()
            .collect();
        extra.sort_unstable();
        extra.dedup();
        // Вылазка из одних свободных котов на дальний заказ (§12.469, этап 3)
        // тоже смесь: отрядов ноль.
        (out.len() >= 2 || !extra.is_empty()).then_some((out, extra))
    }

    /// Кто из отряда узла уйдёт прямо сейчас, по `id` (§12.70) — для панели.
    /// Порядок тот же, что у состава: игрок читает оба списка рядом.
    fn ready_roster_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let roster = self.roster_of(x, y);
        let ready = self.node_crew(&roster);
        ready
            .into_iter()
            .filter_map(|(e, _)| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
            .collect()
    }

    /// Готов ли отряд узла уйти прямо сейчас: **все** на базе, целы и не спят.
    ///
    /// Состав здесь **не считается** — его длину сверит `launch_node`: «сколько
    /// нужно» знает заказ, а правило про заказ ничего не решает.
    ///
    /// «Все» — это половина запрета некомплекта у автовылазки (§12.70, §12.113);
    /// вторая половина — минимум вилки, который `run_auto_raids` спрашивает сам,
    /// потому что `launch_node` спрашивать перестал. Игрок,
    /// нажимая кнопку, соглашается на просевшую долю осознанно и разово: он
    /// видит цену в строке отряда до нажатия. Автомат принимал бы это решение за
    /// него на каждом круге и гонял бы полупустые отряды — то есть делал бы
    /// выбор, которого у него не просили. Ровно поэтому правило ждёт полного
    /// состава, хотя кнопка ждать перестала.
    pub(crate) fn squad_is_fit(&mut self, x: i32, y: i32) -> bool {
        let (x, y) = self.alias(x, y);
        !self.roster_of(x, y).is_empty() && self.unfit_of(x, y).is_empty()
    }

    /// Кто из состава не может надеть приписанное (§12.268), по `id` (§12.270).
    ///
    /// С §12.293 — по той же раздаче запаса, что «станет» и «нет на базе» в
    /// штабе (`outfit_plan`): кот, которому из свободного запаса (склад и пол
    /// минус бронь продажи и долг теме-вскрытию, плюс своя ноша) ничего не
    /// досталось. Кот, уже идущий за вещью (`Equipping`), в счёт не идёт — он её
    /// получит. Невыполнимую приписку (не понята, не умеет, слот держит личная
    /// вещь) раздача не считает вовсе, и ждать её правилу незачем.
    ///
    /// Держит только **правило автовылазки**: кнопка игрока решение принимает
    /// разово и видит голых котов в штабе, а правило гоняло бы их без
    /// комбинезонов на каждом круге.
    pub(crate) fn undressed_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        let crew = self.roster_of(x, y);
        let plan = self.outfit_plan();
        let mut q = self.world.query::<(&UnitId, Option<&Equipping>)>();
        let mut out: Vec<String> = q
            .iter(&self.world)
            .filter(|(id, going)| crew.contains(&id.0) && going.is_none())
            .filter(|(id, ..)| !plan.short_of(&id.0).is_empty())
            .map(|(id, ..)| id.0.clone())
            .collect();
        out.sort_unstable();
        out
    }

    /// Кто из отряда сейчас ведёт урок (§12.346), по `id`: учит класс за
    /// кафедрой или идёт к ней.
    ///
    /// Держит только **правило автовылазки**, как `undressed_of`: урок конечен
    /// («Учить» — один уровень, §12.269), и правило подождёт его конца, а не
    /// оборвёт посередине. Кнопка игрока не ждёт — это прямой приказ, и
    /// учителя снимает с кафедры `launch_at`, как с любой работы.
    pub(crate) fn teaching_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        let crew = self.roster_of(x, y);
        let mut q = self.world.query::<(&UnitId, &Study)>();
        let mut out: Vec<String> = q
            .iter(&self.world)
            .filter(|(id, study)| study.teacher && crew.contains(&id.0))
            .map(|(id, ..)| id.0.clone())
            .collect();
        out.sort_unstable();
        out
    }

    /// Сроки заказов для отряда с его дежурным (§12.278).
    fn node_linked_spans(&mut self, x: i32, y: i32) -> Vec<i32> {
        let boosts = self.node_order_boosts(x, y);
        let spans = self.node_spans(x, y);
        let (roads, _) = self.node_terms(x, y);
        (spans.iter().zip(roads).zip(boosts))
            .map(|((&span, road), boost)| crate::missions::linked_span(road, span, boost))
            .collect()
    }

    /// Насколько дежурный ускорит этому отряду каждый заказ; ноль — его не ведут.
    fn node_order_boosts(&mut self, x: i32, y: i32) -> Vec<i32> {
        let boost = self.operator_boost_at(x, y);
        // Вылазку без стола дежурный не ведёт (§12.468) — и обещать ей связь
        // нельзя. Условие то же, каким заявка решает, что стола не нужно.
        let loose: Option<Vec<String>> = ((x, y) == NEARBY_AT).then(|| self.nearby_pick.clone());
        let rules = self.world.resource::<MissionRules>();
        (rules.0.iter())
            .map(|rule| {
                let solo = match &loose {
                    Some(units) => rule.free_may_go(units),
                    None => !rule.needs_table(),
                };
                if solo { 0 } else { boost }
            })
            .collect()
    }

    /// Кто из состава держит сбор, по `id` и по алфавиту (§12.184).
    ///
    /// **То же выражение, что и ворота** (`squad_is_fit` считается по нему):
    /// панель обязана называть поимённо ровно тех, из-за кого кнопка погашена,
    /// а второй перечень «кто не готов» разошёлся бы с ней на первом же новом
    /// состоянии — та же болезнь, из-за которой исход считает одно место
    /// (инвариант 14). До §12.184 вид выводил его вычитанием `ready` из
    /// состава, и с прогнозом по всему составу такое вычитание даёт пусто.
    pub(crate) fn unfit_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        // «Пошарить рядом» (§12.349): держит кота то же, что не пускает
        // заявку, — `ready_crew` (не на базе, ранен, спит при «Беречь себя»).
        if let Some((at, ids)) = self.crew_view.clone()
            && at == (x, y)
        {
            let ready: Vec<String> = self
                .ready_crew(&ids)
                .into_iter()
                .filter_map(|(e, _)| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
                .collect();
            return ids.into_iter().filter(|id| !ready.contains(id)).collect();
        }
        // Оставленный дома сбора не держит (§12.524).
        let going = self.roster_of(x, y);
        let hurt = self.world.resource::<HealthRules>().hurt;
        let tired = self.world.resource::<NeedRules>().tired;
        let mut q = self.world.query::<(
            &UnitId,
            &Enlisted,
            Option<&Away>,
            Option<&Health>,
            Option<&Rest>,
            Option<&Energy>,
        )>();
        let mut out: Vec<String> = q
            .iter(&self.world)
            .filter(|(id, spot, ..)| spot.spot == (x, y) && going.contains(&id.0))
            .filter(|(_, _, away, health, rest, energy)| {
                !(away.is_none()
                    && health.is_none_or(|h: &Health| h.0 > hurt)
                    && rest.is_none()
                    // Порога усталости может не быть вовсе (`NeedRules` пуст в
                    // синтетических схемах) — тогда бодрость никого не держит.
                    && energy.is_none_or(|e: &Energy| e.0 > tired))
            })
            .map(|(id, ..)| id.0.clone())
            .collect();
        out.sort_unstable();
        out
    }
}

/// Дописать не тянущих, не называя кота дважды: хватит и первой причины.
pub(super) fn add_shorts(list: &mut Vec<FieldShort>, more: Vec<FieldShort>) {
    for s in more {
        if list.iter().all(|x| x.unit != s.unit) {
            list.push(s);
        }
    }
}
