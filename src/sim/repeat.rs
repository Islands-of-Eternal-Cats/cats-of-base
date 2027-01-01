//! Автовылазки: обязанности групп (§12.67, §12.673).

use super::Sim;
use super::raids::{Refusal, Sortie};
use super::scout::ScoutLook;
use crate::components::*;
use crate::hex::{Hex, spot_of};
use crate::save::note;
use crate::snapshot::{DutySnap, FloorSnap, NodeSnap, RuleSnap};
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

/// Чем группа занимается сама.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Duty {
    Order(usize),
    /// К видимым «?» (§12.675).
    Scout,
}

impl Duty {
    /// Номер для снимка: заказ палитры или `DutySnap::SCOUT`.
    fn code(self) -> i32 {
        match self {
            Duty::Order(def) => def as i32,
            Duty::Scout => DutySnap::SCOUT,
        }
    }
}

/// Обязанность глазами группы: лучшая цель или причина, почему не едут.
pub(super) struct DutyLook {
    pub(super) duty: Duty,
    pub(super) spot: Option<Hex>,
    /// Дорога туда, в тиках.
    pub(super) road: i32,
    /// Лежит меньше ноши (`Sim::raid_is_scant`): едут, когда больше некуда.
    pub(super) scant: bool,
    /// Пусто — ехать можно; иначе тег: отказ заявки (`Sim::node_gate`), `weak` —
    /// прогноз не полный, `dry` — брать нечего, `floor` и `clash` — граница
    /// репутации (`Politics::bars`); у разведки — `ScoutLook::why`.
    pub(super) why: String,
}

impl From<ScoutLook> for DutyLook {
    fn from(scout: ScoutLook) -> Self {
        DutyLook {
            duty: Duty::Scout,
            spot: scout.aim,
            road: scout.road,
            scant: false,
            why: scout.why.to_string(),
        }
    }
}

/// Шаг границы репутации.
const FLOOR_STEP: i32 = 10;

/// Репутация глазами групп с обязанностями (§12.674).
pub(super) struct Politics {
    floors: StandingFloors,
    now: Standing,
    /// То же за вычетом того, что ещё отнимут вылазки в деле: две группы порознь
    /// границу не пробьют. Прибавок не считаем — они ещё не заработаны.
    ahead: Standing,
    spans: FactionRules,
}

impl Politics {
    /// Ниже ли фракция своей границы сейчас.
    fn low(&self, faction: usize) -> bool {
        (self.floors.of(faction)).is_some_and(|floor| self.now.value_of(faction) < floor)
    }

    /// Поднимает ли заказ фракцию, которая ниже границы: такие берут первыми.
    fn lifts(&self, rule: &MissionRule) -> bool {
        rule.standing > 0 && rule.patron.is_some_and(|f| self.low(f))
    }

    /// Держит ли граница заказ, который сдвинет репутацию на `moved`: `floor` —
    /// пострадавший упадёт ниже своей, `clash` — а заказчик при этом ждёт помощи,
    /// то есть границы спорят между собой.
    fn bars(&self, rule: &MissionRule, moved: i32) -> Option<&'static str> {
        let against = rule.against.filter(|_| moved > 0)?;
        let floor = self.floors.of(against)?;
        let mut after = self.ahead.clone();
        after.add(against, -moved, self.spans.span_of(against));
        if after.value_of(against) >= floor {
            return None;
        }
        Some(if self.lifts(rule) { "clash" } else { "floor" })
    }
}

#[wasm_bindgen]
impl Sim {
    /// Поднять или опустить границу репутации фракции на шаг (§12.674). Границы нет —
    /// ставит её под нынешней репутацией, округлив вниз до шага.
    ///
    /// Ворота те же, что у обязанностей (§12.93): без них граница никого не держит.
    pub fn move_floor(&mut self, faction: usize, up: bool) -> bool {
        note(&mut self.world, format!("move_floor {faction} {up}"));
        let open = self
            .world
            .resource::<AutoRules>()
            .raids_open(self.world.resource::<Techs>());
        if !open || faction >= self.world.resource::<FactionRules>().0.len() {
            return false;
        }
        let span = self.world.resource::<FactionRules>().span_of(faction);
        let next = match self.world.resource::<StandingFloors>().of(faction) {
            Some(floor) if up => floor + FLOOR_STEP,
            Some(floor) => floor - FLOOR_STEP,
            None => {
                let now = self.world.resource::<Standing>().value_of(faction);
                now.div_euclid(FLOOR_STEP) * FLOOR_STEP
            }
        };
        let next = if span > 0 {
            next.clamp(-span, span)
        } else {
            next
        };
        let mut floors = self.world.resource_mut::<StandingFloors>();
        floors.set(faction, Some(next));
        true
    }

    /// Снять границу; ворот не спрашивает, как и снятие любого правила (§12.93).
    pub fn drop_floor(&mut self, faction: usize) -> bool {
        note(&mut self.world, format!("drop_floor {faction}"));
        let mut floors = self.world.resource_mut::<StandingFloors>();
        let had = floors.of(faction).is_some();
        if had {
            floors.set(faction, None);
        }
        had
    }

    /// Дать группе `(x, y)` обязанность ездить на заказ `def` или снять её
    /// (§12.673).
    ///
    /// **Это правило, а не заявка**, ровно как порог у производства (§12.64): в
    /// поле группу отправляет `run_auto_raids`, каждым тиком, пока обязанность
    /// стоит. Снятая новых вылазок не заводит, но **идущую не отзывает** (§12.22).
    ///
    /// Вернёт false, если технология не изучена, группы нет, заказ в
    /// обязанности не годится (`MissionRule::duty`) или ни разу не выполнен (§12.695). Группа не в сборе, закрытые
    /// ворота и пустая карта отказом **не** являются: правило ждёт (§12.30).
    pub fn set_duty(&mut self, def: usize, x: i32, y: i32, on: bool) -> bool {
        note(&mut self.world, format!("duty {def} {x} {y} {on}"));
        let Some(team) = self.squad_at(x, y, on) else {
            return false;
        };
        // Ворота автоматики (§12.93); снятие проходит всегда.
        let open = self
            .world
            .resource::<AutoRules>()
            .raids_open(self.world.resource::<Techs>());
        if on && !(open && self.duty_open(def)) {
            return false;
        }
        self.world.resource_mut::<AutoRaids>().set(team, def, on);
        self.settle_rules();
        true
    }

    /// Поручить группе `(x, y)` разведку видимых «?» или снять её (§12.675). Ворота и
    /// смысл — как у `set_duty`.
    pub fn set_scout(&mut self, x: i32, y: i32, on: bool) -> bool {
        note(&mut self.world, format!("scout {x} {y} {on}"));
        let Some(team) = self.squad_at(x, y, on) else {
            return false;
        };
        let open = self
            .world
            .resource::<AutoRules>()
            .raids_open(self.world.resource::<Techs>());
        if on && !open {
            return false;
        }
        self.world.resource_mut::<AutoRaids>().set_scout(team, on);
        self.settle_rules();
        true
    }

    /// Снять с группы все обязанности: она отдаёт стол и снова в руках игрока.
    pub fn drop_duties(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("drop_duties {x} {y}"));
        let Some(team) = self.squad_at(x, y, false) else {
            return false;
        };
        let had = self.world.resource::<AutoRaids>().runs(team.0, team.1);
        self.world.resource_mut::<AutoRaids>().clear(team);
        had
    }
}

impl Sim {
    /// Годится ли заказ в обязанности: повторяется, и место не вычищено навсегда.
    /// Одно выражение на команду, уборку правил и список в штабе; пройден ли он —
    /// отдельно (`duty_proven`): такой в списке стоит погашенным.
    pub(crate) fn duty_fits(&self, def: usize) -> bool {
        let rule = self.world.resource::<MissionRules>().0.get(def);
        rule.is_some_and(|r| r.duty() && !self.raid_is_over(def, r))
    }

    /// Выполнен ли заказ хоть раз (§12.695). Без обязанностей его отправляет только
    /// игрок, поэтому первый раз — всегда его. Провал выполнением не считается.
    pub(crate) fn duty_proven(&self, def: usize) -> bool {
        self.world.resource::<Raids>().0.contains(&def)
    }

    /// Можно ли поручить заказ группе сейчас: годится и уже пройден.
    fn duty_open(&self, def: usize) -> bool {
        self.duty_fits(def) && self.duty_proven(def)
    }

    /// Правила в порядке очереди: по номеру группы (§12.284).
    fn rules_in_order(&self) -> Vec<AutoSquad> {
        let mut rules = self.world.resource::<AutoRaids>().0.clone();
        rules.sort_by_key(|r| r.team.1);
        rules
    }

    /// Прибрать правила и раздать им столы (§12.525): удалённая группа,
    /// навсегда выполненный и ни разу не пройденный заказ выпадают, снесённый стол заменяется свободным.
    pub(super) fn settle_rules(&mut self) {
        if self.world.resource::<AutoRaids>().0.is_empty() {
            return;
        }
        let tables = self.node_cells_of();
        let keys = self.squad_keys();
        // Что из палитры ещё годится в обязанности.
        let defs = self.world.resource::<MissionRules>().0.len();
        let alive: Vec<bool> = (0..defs).map(|def| self.duty_open(def)).collect();
        {
            let mut rules = self.world.resource_mut::<AutoRaids>();
            for r in &mut rules.0 {
                r.orders.retain(|&d| alive.get(d).copied().unwrap_or(false));
                r.table = r.table.filter(|t| tables.contains(t));
            }
            rules.0.retain(|r| keys.contains(&r.team) && !r.idle());
        }
        for rule in self.rules_in_order() {
            if rule.table.is_some() {
                continue;
            }
            // Группа уже в деле — стол у неё есть (если это не вылазка без
            // стола: там `node` — шлюз); иначе ближайший свободный.
            let now = self
                .rule_mission(&rule)
                .and_then(|e| self.world.get::<Mission>(e))
                .filter(|m| !m.solo)
                .map(|m| m.node);
            let table = match now {
                Some(node) if !self.world.resource::<AutoRaids>().holds(node) => Some(node),
                Some(_) => None,
                None => {
                    let units = self.rule_view(|s| s.roster_of(rule.team.0, rule.team.1));
                    let from = self.node_crew(&units).first().map(|&(_, at)| at);
                    self.free_node_cell(from)
                }
            };
            let mut rules = self.world.resource_mut::<AutoRaids>();
            if let Some(r) = rules.0.iter_mut().find(|r| r.team == rule.team) {
                r.table = table;
            }
        }
    }

    /// Вылазка, которую группа ведёт сейчас.
    fn rule_mission(&mut self, rule: &AutoSquad) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .filter(|(_, m)| m.carries(rule.team))
            .min_by_key(|(_, m)| (m.node.1, m.node.0))
            .map(|(e, _)| e)
    }

    /// Посмотреть на группу глазами правила: разовые выборы игрока (`worker_pick`,
    /// `loot_pick`, `stay_pick`) спрятаны — обязанности берёт вся группа, а
    /// работников ставит ядро.
    pub(super) fn rule_view<T>(&mut self, look: impl FnOnce(&mut Self) -> T) -> T {
        let pick = std::mem::take(&mut self.worker_pick);
        let loot = std::mem::take(&mut self.loot_pick);
        let stay = std::mem::take(&mut self.stay_pick);
        let out = look(self);
        self.worker_pick = pick;
        self.loot_pick = loot;
        self.stay_pick = stay;
        out
    }

    /// Кого правило ждёт: кто не в сборе (`unfit_of`) и кто ушёл остатком группы
    /// (§12.616) — уходит она только целиком.
    fn rule_unfit(&mut self, team: (i32, i32)) -> Vec<String> {
        let mut unfit = self.rule_view(|s| s.unfit_of(team.0, team.1));
        let mut q = self
            .world
            .query_filtered::<(&UnitId, &Enlisted), With<Squad>>();
        unfit.extend(
            q.iter(&self.world)
                .filter(|(_, e)| e.spot == team)
                .map(|(id, _)| id.0.clone()),
        );
        unfit.sort_unstable();
        unfit.dedup();
        unfit
    }

    /// Не набралась ли на месте и ноша (§12.681): место с `regrows`, где лежит меньше ноши и
    /// меньше целой ходки, группа берёт, только когда других дел нет.
    /// `load` — сколько штук отряд берёт за раз (`calm_load`).
    fn raid_is_scant(&self, def: usize, loot: &[(usize, i32)], load: Option<i32>) -> bool {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def) else {
            return false;
        };
        if rule.reserve <= 0 || rule.regrows == 0 {
            return false;
        }
        let got: i32 = loot.iter().map(|l| l.1).sum();
        let loaded = load.is_some_and(|load| got >= load);
        !loaded && self.raid_portion((def, None), rule) != rule.loot
    }

    /// Репутация и её границы — одно на выбор цели и на снимок.
    pub(super) fn politics(&mut self) -> Politics {
        let now = self.world.resource::<Standing>().clone();
        let spans = self.world.resource::<FactionRules>().clone();
        let mut ahead = now.clone();
        let mut q = self.world.query::<(Entity, &Mission)>();
        let live: Vec<Entity> = (q.iter(&self.world))
            .filter(|(_, m)| !m.done())
            .map(|(e, _)| e)
            .collect();
        // Порядок обхода не важен: вычитания складываются до обрезки по пределу.
        let mut loss = vec![0; spans.0.len()];
        for e in live {
            let cats = self.crew_of(e).len();
            let Some(m) = self.world.get::<Mission>(e) else {
                continue;
            };
            if let Some(rule) = self.rule_at(m.def, m.spot)
                && let Some(by) = rule.against.and_then(|f| loss.get_mut(f))
            {
                *by += self.mission_order(m, &rule, cats).standing;
            }
        }
        for (f, by) in loss.into_iter().enumerate() {
            ahead.add(f, -by, spans.span_of(f));
        }
        Politics {
            floors: self.world.resource::<StandingFloors>().clone(),
            now,
            ahead,
            spans,
        }
    }

    /// Границы репутации для снимка, по индексу фракции.
    pub(crate) fn floor_snaps(&mut self) -> Vec<FloorSnap> {
        let politics = self.politics();
        (0..politics.spans.0.len())
            .map(|f| FloorSnap {
                floor: politics.floors.of(f),
                low: politics.low(f),
            })
            .collect()
    }

    /// Обязанности группы по одной: лучшая цель каждой или причина простоя.
    ///
    /// Прогноз и ворота — готовые, из `node` (`node_snap`, `name_refusals`): то же
    /// самое игрок видит в карточке. **Берут только полную долю** (§12.673): исход
    /// без кубика, поэтому это «наверняка», а недобор — разовое решение игрока.
    ///
    /// Из целей одного заказа — ближайшая посильная; нет такой — ближайшая, и
    /// причина о ней. Последней — разведка.
    fn duty_looks(
        &mut self,
        rule: &AutoSquad,
        node: &NodeSnap,
        politics: &Politics,
    ) -> Vec<DutyLook> {
        let mut looks = self.order_looks(rule, node, politics);
        if rule.scout {
            looks.push(self.scout_look(rule).into());
        }
        looks
    }

    /// Почему группа не возьмётся за цель — одно на группу дома и в поле. `why` — отказ
    /// ворот, `odds` — доля, провал и сдвиг репутации прогноза; пусто — возьмётся.
    pub(super) fn duty_why(
        &self,
        def: usize,
        why: &str,
        (share, failed, moved): (i32, bool, i32),
        loot: &[(usize, i32)],
        politics: &Politics,
    ) -> String {
        let rule = &self.world.resource::<MissionRules>().0[def];
        // Пустое место заявка зовёт «идти не за чем»: группе это «ждём, пока
        // прибавится».
        let bare = why == "none" && rule.reserve > 0;
        let tag = if !why.is_empty() && !bare {
            why
        } else if bare {
            "dry"
        } else if crate::missions::too_hard(rule, share, failed) {
            "weak"
        } else if rule.reserve > 0 && loot.iter().all(|l| l.1 == 0) {
            "dry"
        } else {
            politics.bars(rule, moved).unwrap_or_default()
        };
        tag.to_string()
    }

    fn order_looks(&self, rule: &AutoSquad, node: &NodeSnap, politics: &Politics) -> Vec<DutyLook> {
        let missions = &self.world.resource::<MissionRules>().0;
        (rule.orders.iter())
            .filter_map(|&def| {
                let order = node.orders.get(def)?;
                let c = &order.cast;
                if !missions.get(def)?.targeted() {
                    let odds = (c.share, c.failed, c.standing);
                    let load = (c.load)
                        .map(|l| crate::missions::calm_load(l, c.share))
                        .map(|l| c.stint.map_or(l, |most| l.min(most)));
                    return Some(DutyLook {
                        duty: Duty::Order(def),
                        spot: None,
                        road: c.road,
                        scant: self.raid_is_scant(def, &c.loot, load),
                        why: self.duty_why(def, &order.why, odds, &c.loot, politics),
                    });
                }
                let aims = node.aims.iter().filter(|a| a.def == def);
                let best = aims
                    .map(|a| DutyLook {
                        duty: Duty::Order(def),
                        spot: spot_of(a.spot),
                        road: a.road,
                        scant: false,
                        why: self.duty_why(
                            def,
                            &a.why,
                            (a.share, a.failed, a.standing),
                            &a.loot,
                            politics,
                        ),
                    })
                    .min_by_key(|l| (!l.why.is_empty(), l.road, l.spot));
                Some(best.unwrap_or_else(|| DutyLook {
                    duty: Duty::Order(def),
                    spot: None,
                    road: 0,
                    scant: false,
                    why: match order.why.is_empty() {
                        true => "none".to_string(),
                        false => order.why.clone(),
                    },
                }))
            })
            .collect()
    }

    /// Куда группа поедет: сперва то, что появилось на карте, «?» тоже, потом постоянные
    /// места по очереди (§12.677), среди равных — ближайшее (§12.673). Иначе «Свалка» у порога навсегда
    /// заслонила бы жилу. Раньше всех — то, что вернёт фракцию к границе (§12.674), а
    /// место, где не набралась и ноша, — после всех (§12.681).
    pub(super) fn duty_pick(
        &self,
        rule: &AutoSquad,
        looks: &[DutyLook],
        politics: &Politics,
    ) -> Option<(Duty, Option<Hex>)> {
        let missions = &self.world.resource::<MissionRules>().0;
        (looks.iter())
            .filter(|l| l.why.is_empty())
            .min_by_key(|l| {
                let (lifts, fresh) = match l.duty {
                    Duty::Order(def) => (politics.lifts(&missions[def]), missions[def].targeted()),
                    Duty::Scout => (false, true),
                };
                let turn = match l.duty {
                    Duty::Order(def) if !fresh => rule.turn(def),
                    _ => 0,
                };
                (l.scant, !lifts, !fresh, turn, l.road, l.duty)
            })
            .map(|l| (l.duty, l.spot))
    }

    /// Ворота заявки по обязанностям: вся группа, свой стол.
    pub(super) fn rule_plan(
        &mut self,
        rule: &AutoSquad,
        def: usize,
        aim: Option<Hex>,
    ) -> Result<Sortie, Refusal> {
        if self.rule_mission(rule).is_some() {
            return Err("busy");
        }
        // Чужого стола правило не берёт: своего нет — ждёт.
        if rule.table.is_none() && self.order_needs_table(def) {
            return Err("tables");
        }
        let team = rule.team;
        self.rule_view(|s| {
            let units = s.roster_of(team.0, team.1);
            s.crew_plan(def, &units, &[team], aim, rule.table)
        })
        .map(|mut plan| {
            plan.ruled = true;
            plan
        })
    }

    /// Обязанности групп для снимка (§12.673); `nodes` — их прогнозы с отказами
    /// (`team_snaps`).
    pub(crate) fn rule_snaps(&mut self, nodes: &[NodeSnap]) -> Vec<RuleSnap> {
        let politics = self.politics();
        // Игрок выбирает, кто пойдёт и что взять, — обязанности этого не видят, и
        // прогноз им нужен свой.
        let picked = !(self.worker_pick.is_empty()
            && self.loot_pick.is_empty()
            && self.stay_pick.is_empty());
        let plan = picked.then(|| self.outfit_plan());
        self.rules_in_order()
            .into_iter()
            .filter_map(|r| {
                let (x, y) = r.team;
                let own = plan.as_ref().map(|plan| {
                    self.rule_view(|s| {
                        let mut node = s.node_snap(x, y, String::new(), false, plan);
                        s.name_refusals(&mut node, |s, def, aim| s.node_gate(def, x, y, aim));
                        node
                    })
                });
                let node = match &own {
                    Some(node) => node,
                    None => nodes.iter().find(|n| (n.x, n.y) == r.team)?,
                };
                let looks = self.duty_looks(&r, node, &politics);
                Some(RuleSnap {
                    team: r.team,
                    next: self
                        .duty_pick(&r, &looks, &politics)
                        .map(|(duty, _)| duty.code()),
                    unfit: self.rule_unfit(r.team),
                    duties: (looks.into_iter())
                        .map(|l| DutySnap {
                            def: l.duty.code(),
                            why: l.why,
                        })
                        .collect(),
                })
            })
            .collect()
    }

    /// Отправить группы, у которых есть обязанности и посильное дело (§12.673).
    ///
    /// **Стоит в фасаде, а не в цепочке систем** (§12.67): заявка на вылазку — не
    /// изменение данных, а оркестровка на `&mut World` (снять задачи, уронить ношу,
    /// проложить маршруты, занять слот), и живёт она в `commit`. Система стала бы
    /// **вторым** способом уйти в поле, поэтому правило зовёт те же ворота, что и
    /// кнопка игрока, и стоит там же, где стоял бы он: перед тиком.
    ///
    /// **Группа уходит, только когда готова целиком**: все на базе, никто не
    /// ранен, не спит и не устал. Кнопка игрока приняла бы и спящего (§12.51), но
    /// заявка правила, поданная над спящим, заняла бы стол на всё время его сна.
    pub(super) fn run_auto_raids(&mut self) {
        self.settle_rules();
        self.steer_groups();
        for rule in self.rules_in_order() {
            let (x, y) = rule.team;
            if self.rule_mission(&rule).is_some()
                || self.rule_view(|s| s.roster_of(x, y)).is_empty()
                || !self.rule_unfit(rule.team).is_empty()
            {
                continue;
            }
            let plan = self.outfit_plan();
            let mut node = self.rule_view(|s| s.node_snap(x, y, String::new(), false, &plan));
            // Приписанной вещи нет на базе (§12.270) или кто-то ведёт урок
            // (§12.346) — правило ждёт: оно решает без присмотра.
            if !node.undressed.is_empty() || !node.teaching.is_empty() {
                continue;
            }
            // Прочих заказов палитры группа не возьмёт: спрашивать их незачем.
            node.aims.retain(|a| rule.orders.contains(&a.def));
            self.name_refusals(&mut node, |s, def, aim| match rule.orders.contains(&def) {
                true => s.rule_plan(&rule, def, aim).err().unwrap_or_default(),
                false => "auto",
            });
            // На каждую группу заново: ушедшая перед ней уже отнимет своё.
            let politics = self.politics();
            let looks = self.duty_looks(&rule, &node, &politics);
            match self.duty_pick(&rule, &looks, &politics) {
                Some((Duty::Order(def), spot)) => {
                    if let Ok(mut plan) = self.rule_plan(&rule, def, spot) {
                        plan.sure = true;
                        self.commit_crew(plan);
                        if spot.is_none() {
                            let mut rules = self.world.resource_mut::<AutoRaids>();
                            rules.rule_mut(rule.team).went(def);
                        }
                    }
                }
                Some((Duty::Scout, Some(aim))) => self.send_scouts(&rule, aim),
                _ => {}
            }
        }
    }

    /// Сюжетный выход кота (§12.435): заказ с `auto` уходит сам — первый
    /// свободный и готовый кот по `id` берётся за него, как только может дойти
    /// до шлюза.
    ///
    /// Это **не правило игрока**, а поступок кота: починили шлюз — кот сам
    /// выглянул наружу. Поэтому ни тумблера, ни ворот технологии у него нет, а
    /// заказ обязан быть однократным: выполненный, он перестаёт существовать, и
    /// правило замолкает навсегда (сторож
    /// `the_shipped_ruleset_sends_out_only_harmless_one_off_outings`).
    ///
    /// Стоит в фасаде рядом с `run_auto_raids` по тому же доводу (§12.67):
    /// заявка — это `launch_at`, и второго способа уйти в поле нет. Ворота —
    /// все у `launch_at`: выход, свободный кот, готовность (спящего не будит,
    /// раненого не поднимает — правило просто ждёт), предел состава. Через
    /// `scavenge` не идёт, чтобы не писать журнал команд каждый тик: поступок
    /// кота выводится из мира, и при воспроизведении журнала случится сам.
    pub(super) fn run_auto_outings(&mut self) {
        let defs: Vec<usize> = {
            let rules = self.world.resource::<MissionRules>();
            let raids = self.world.resource::<Raids>();
            rules
                .0
                .iter()
                .enumerate()
                .filter(|(d, r)| r.auto && !(r.once && raids.0.contains(d)))
                .map(|(d, _)| d)
                .collect()
        };
        for def in defs {
            if self.mission_of(def).is_some() {
                continue;
            }
            // Специалиста автоматика не уводит (§12.480): его роль на базе —
            // решение игрока, и снять её может только явный выбор.
            let hands: Vec<String> = self
                .loose_cats()
                .into_iter()
                .filter(|id| {
                    self.unit_on_base(id)
                        .is_some_and(|e| !self.is_specialist(e))
                })
                .collect();
            for cat in hands {
                if self.launch_at(def, vec![cat], None, None, true) {
                    break;
                }
            }
        }
    }
}
