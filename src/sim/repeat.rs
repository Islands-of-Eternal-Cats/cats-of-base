//! Автовылазки: правило игрока на отряд (§12.67, §12.525).

use super::raids::{Refusal, Sortie};
use super::{NEARBY_AT, Sim};
use crate::components::*;
use crate::gear::OutfitPlan;
use crate::hex::Hex;
use crate::save::note;
use crate::snapshot::{NodeSnap, RuleSnap};
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Велеть узлу `(x, y)` ходить на заказ `def` самому — или снять правило
    /// (`def < 0`), §12.67.
    ///
    /// **Это правило, а не заявка**, ровно как порог у производства (§12.64):
    /// команда пишет заказ на клетку, а в поле отряд отправляет `run_auto_raids`
    /// — каждым тиком, пока правило стоит. Отсюда и отсутствие пары «отменить»:
    /// снятое правило новых вылазок не заводит, но **идущую не отзывает** —
    /// отряд уже в поле, и отзыва оттуда не бывает вовсе (§12.22).
    ///
    /// Правило висит на **гараже**, а не на отряде: состав и так приписан к
    /// клетке (§12.61), а слот вылазки — это сам гараж (§12.152). Один гараж —
    /// один заказ: очередь заказов это уже план, который база выполняет за
    /// игрока, а не повторение его решения (§12.64).
    ///
    /// Вернёт false, если в клетке не гараж или такого заказа нет. Отряд не
    /// в сборе, закрытые ворота и раненый боец отказом **не** являются: правило
    /// ждёт готовности, как порог ждёт материала (§12.30).
    pub fn set_auto_raid(&mut self, def: i32, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("auto_raid {def} {x} {y}"));
        let Some((x, y)) = self.squad_at(x, y, def >= 0) else {
            return false;
        };
        // Ворота автоматики (§12.93); снятие (`def < 0`) проходит всегда.
        if def >= 0
            && !self
                .world
                .resource::<AutoRules>()
                .raids_open(self.world.resource::<Techs>())
        {
            return false;
        }
        if def < 0 {
            self.world.resource_mut::<AutoRaids>().clear(x, y);
            return true;
        }
        let def = def as usize;
        if self.world.resource::<MissionRules>().0.len() <= def {
            return false;
        }
        self.set_rule(def, vec![(x, y)], Vec::new());
        true
    }

    /// Поставить на автоповтор **весь отряд** (§12.525): группы `cells`
    /// (клетками подряд, первая ведущая) и свободных котов `units`. Кого из
    /// групп оставили дома (`stay_pick`), правило запоминает: повторяется тот
    /// отряд, который игрок собрал.
    ///
    /// Вернёт false, если технология не изучена, заказа нет, идти некому или
    /// названный кот не свободен.
    pub fn set_auto_squad(&mut self, def: usize, cells: Vec<i32>, units: Vec<String>) -> bool {
        note(
            &mut self.world,
            format!("auto_squad {def} {cells:?} {}", units.join(",")),
        );
        let open = self
            .world
            .resource::<AutoRules>()
            .raids_open(self.world.resource::<Techs>());
        if !open || self.world.resource::<MissionRules>().0.len() <= def {
            return false;
        }
        let mut teams: Vec<(i32, i32)> = Vec::new();
        for &[x, y] in cells.as_chunks::<2>().0 {
            let Some(key) = self.squad_at(x, y, true) else {
                return false;
            };
            if !teams.contains(&key) && !self.roster_of(key.0, key.1).is_empty() {
                teams.push(key);
            }
        }
        // Группа в деле ставится со всем своим отрядом: повторять будут те, кто
        // сейчас на вылазке.
        if let Some(out) = self.rule_mission(&AutoSquad {
            id: 0,
            def,
            teams: teams.clone(),
            units: Vec::new(),
            home: Vec::new(),
            table: None,
        }) {
            self.set_rule_of_raid(def, out.0);
            return true;
        }
        // Остаток группы на правило не ставят (§12.616): отряд правила помнит
        // группы и свободных.
        let free = self.loose_cats();
        if units.iter().any(|id| !free.contains(id)) || (teams.is_empty() && units.is_empty()) {
            return false;
        }
        self.set_rule(def, teams, units);
        true
    }

    /// Правило на отряд идущей вылазки: её группы, её свободные, а оставшиеся
    /// дома остаются дома и дальше.
    fn set_rule_of_raid(&mut self, def: usize, mission_e: Entity) {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return;
        };
        let teams: Vec<(i32, i32)> = m.crew.into_iter().chain(m.joined.iter().copied()).collect();
        let cats: Vec<(String, bool, bool)> = {
            let mut q = self
                .world
                .query::<(&UnitId, Option<&Enlisted>, Option<&Squad>)>();
            q.iter(&self.world)
                .map(|(id, group, squad)| {
                    let out = squad.is_some_and(|s| s.0 == mission_e);
                    (id.0.clone(), group.is_some(), out)
                })
                .collect()
        };
        let pick = |group: bool, out: bool| -> Vec<String> {
            cats.iter()
                .filter(|(_, g, o)| (*g, *o) == (group, out))
                .map(|(id, ..)| id.clone())
                .collect()
        };
        // Чужих групп в `home` не останется: `set_rule` режет его по составу.
        self.stay_pick = pick(true, false);
        self.set_rule(def, teams, pick(false, true));
    }

    fn set_rule(&mut self, def: usize, teams: Vec<(i32, i32)>, mut units: Vec<String>) {
        units.sort_unstable();
        units.dedup();
        let members: Vec<String> = teams
            .iter()
            .flat_map(|&(x, y)| self.members_of(x, y))
            .collect();
        let mut home = std::mem::take(&mut self.stay_pick);
        home.retain(|id| members.contains(id));
        home.sort_unstable();
        self.world.resource_mut::<AutoRaids>().set(AutoSquad {
            id: 0,
            def,
            teams,
            units,
            home,
            table: None,
        });
        self.settle_rules();
    }

    /// Снять правило по номеру (§12.525): отряд распускается и отдаёт стол.
    /// Идущую вылазку это не отзывает (§12.22).
    pub fn drop_auto_squad(&mut self, id: u32) -> bool {
        note(&mut self.world, format!("drop_auto_squad {id}"));
        let mut rules = self.world.resource_mut::<AutoRaids>();
        let before = rules.0.len();
        rules.0.retain(|r| r.id != id);
        rules.0.len() < before
    }

    /// Правила в порядке очереди: по номеру ведущей группы (§12.284), отряды
    /// без групп — после, по номеру правила.
    fn rules_in_order(&self) -> Vec<AutoSquad> {
        let mut rules = self.world.resource::<AutoRaids>().0.clone();
        rules.sort_by_key(|r| (r.teams.first().map_or(i32::MAX, |t| t.1), r.id));
        rules
    }

    /// Прибрать правила и раздать им столы (§12.525): удалённая группа и
    /// зачисленный кот из отряда выпадают, пустой отряд и навсегда выполненный
    /// заказ правило снимают, снесённый стол заменяется свободным.
    pub(super) fn settle_rules(&mut self) {
        if self.world.resource::<AutoRaids>().0.is_empty() {
            return;
        }
        let loose: Vec<String> = {
            let mut q = self.world.query_filtered::<&UnitId, Without<Enlisted>>();
            q.iter(&self.world).map(|id| id.0.clone()).collect()
        };
        let tables = self.node_cells_of();
        let keys = self.squad_keys();
        let spent: Vec<bool> = {
            let rules = &self.world.resource::<MissionRules>().0;
            let over = |(def, r)| self.raid_is_over(def, r);
            rules.iter().enumerate().map(over).collect()
        };
        let seated: Vec<bool> = {
            let rules = &self.world.resource::<MissionRules>().0;
            rules.iter().map(MissionRule::needs_table).collect()
        };
        {
            let mut rules = self.world.resource_mut::<AutoRaids>();
            for r in &mut rules.0 {
                r.teams.retain(|t| keys.contains(t));
                r.units.retain(|id| loose.contains(id));
                // Заказ рядом с базой стола не держит (§12.541) — и отдаёт тот,
                // что держал в старом сейве.
                r.table = r
                    .table
                    .filter(|t| tables.contains(t) && seated.get(r.def).copied().unwrap_or(true));
            }
            rules.0.retain(|r| {
                !(r.teams.is_empty() && r.units.is_empty())
                    && !spent.get(r.def).copied().unwrap_or(true)
            });
        }
        for rule in self.rules_in_order() {
            if rule.table.is_some() || !seated[rule.def] {
                continue;
            }
            // Отряд уже в деле — стол у него есть (если это не вылазка без
            // стола: там `node` — шлюз); иначе ближайший свободный.
            let now = self
                .rule_mission(&rule)
                .filter(|&(e, _)| self.world.get::<Mission>(e).is_some_and(|m| !m.solo))
                .map(|(_, node)| node);
            let units = self.rule_view(&rule, |s, _, units| s.node_crew(units));
            let table = match now {
                Some(node) if !self.world.resource::<AutoRaids>().holds(node) => Some(node),
                Some(_) => None,
                None => self.free_node_cell(units.first().map(|&(_, at)| at)),
            };
            let mut rules = self.world.resource_mut::<AutoRaids>();
            if let Some(r) = rules.0.iter_mut().find(|r| r.id == rule.id) {
                r.table = table;
            }
        }
    }

    /// Вылазка, в которой сейчас кто-то из этого отряда: сущность и её стол.
    fn rule_mission(&mut self, rule: &AutoSquad) -> Option<(Entity, (i32, i32))> {
        let busy: Vec<Entity> = {
            let mut q = self.world.query::<(&UnitId, &Squad)>();
            q.iter(&self.world)
                .filter(|(id, _)| rule.units.contains(&id.0))
                .map(|(_, s)| s.0)
                .collect()
        };
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .filter(|(e, m)| busy.contains(e) || rule.teams.iter().any(|&t| m.carries(t)))
            .map(|(e, m)| (e, m.node))
            .min_by_key(|&(_, node)| (node.1, node.0))
    }

    /// Посмотреть на отряд правила: группы, в которых есть кому идти, и весь
    /// состав по `id`. На это время разовые выборы игрока (`worker_pick`,
    /// `loot_pick`, `stay_pick`) подменены: работников правилу ставит ядро, а кто остаётся
    /// дома, помнит оно само.
    fn rule_view<T>(
        &mut self,
        rule: &AutoSquad,
        look: impl FnOnce(&mut Self, &[(i32, i32)], &[String]) -> T,
    ) -> T {
        let pick = std::mem::take(&mut self.worker_pick);
        let loot = std::mem::take(&mut self.loot_pick);
        let stay = std::mem::replace(&mut self.stay_pick, rule.home.clone());
        let mut teams = rule.teams.clone();
        teams.retain(|&(x, y)| !self.roster_of(x, y).is_empty());
        let mut units = self.rosters_of(&teams);
        units.extend(rule.units.iter().cloned());
        units.sort_unstable();
        units.dedup();
        let out = look(self, &teams, &units);
        self.worker_pick = pick;
        self.loot_pick = loot;
        self.stay_pick = stay;
        out
    }

    /// Прогноз и причины простоя отряда правила — одно выражение на
    /// `run_auto_raids` и на снимок (инвариант 14).
    fn rule_node(&mut self, rule: &AutoSquad, plan: &OutfitPlan) -> NodeSnap {
        let busy = self.rule_mission(rule).is_some();
        // Кто ушёл остатком группы (§12.616), того правило ждёт: сбор полный.
        let astray: Vec<String> = if busy {
            Vec::new()
        } else {
            let mut q = self
                .world
                .query_filtered::<(&UnitId, &Enlisted), With<Squad>>();
            q.iter(&self.world)
                .filter(|(id, e)| rule.teams.contains(&e.spot) && !rule.home.contains(&id.0))
                .map(|(id, _)| id.0.clone())
                .collect()
        };
        self.rule_view(rule, |s, teams, units| {
            let mut unfit = s.mixed_unfit(teams, &rule.units);
            unfit.extend(astray);
            // Уставшего свободного правило ждёт, как бойца группы.
            unfit.extend(s.worn_out(&rule.units));
            unfit.sort_unstable();
            unfit.dedup();
            let lead = teams.first().copied().unwrap_or(NEARBY_AT);
            s.crew_view = Some((lead, units.to_vec()));
            let mut node = s.node_snap(lead.0, lead.1, String::new(), false, plan);
            s.crew_view = None;
            node.auto = rule.def as i32;
            let order = node.orders.get(rule.def);
            node.auto_share = order.map_or(0, |o| o.cast.share);
            node.auto_fail = order.is_none_or(|o| o.cast.failed);
            node.fit = !units.is_empty() && unfit.is_empty();
            node.unfit = unfit;
            node.busy = busy;
            node
        })
    }

    /// Кто из котов спит или устал: правило их дождётся, а кнопка игрока — нет.
    fn worn_out(&mut self, units: &[String]) -> Vec<String> {
        let tired = self.world.resource::<NeedRules>().tired;
        let mut q = self
            .world
            .query::<(&UnitId, Option<&Rest>, Option<&Energy>)>();
        q.iter(&self.world)
            .filter(|(id, rest, energy)| {
                units.contains(&id.0) && (rest.is_some() || energy.is_some_and(|e| e.0 <= tired))
            })
            .map(|(id, ..)| id.0.clone())
            .collect()
    }

    /// Нечего нести отряду правила (§12.546). Место, которое набирается само,
    /// ждут до целой ходки — иначе отряд ходил бы за крохами каждый круг; то,
    /// что не наберётся, добирают, пока этот отряд уносит хоть штуку. Одно
    /// выражение на `run_auto_raids` и снимок.
    fn raid_is_dry(&self, node: &NodeSnap) -> bool {
        let def = node.auto as usize;
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def) else {
            return false;
        };
        if rule.reserve <= 0 {
            return false;
        }
        if rule.regrows > 0 {
            // Отряду с малой ношей ходки ждать незачем: набралась ноша — пора (§12.650).
            let loaded = node.orders.get(def).is_some_and(|o| {
                let got: i32 = o.cast.loot.iter().map(|l| l.1).sum();
                o.cast.load.is_some_and(|load| got >= load)
            });
            return !loaded && self.raid_portion((def, None), rule) != rule.loot;
        }
        node.orders
            .get(def)
            .is_none_or(|o| o.cast.loot.iter().all(|&(_, n)| n == 0))
    }

    /// Есть ли отряду правила где собраться: свой стол, а рядом с базой он и
    /// не нужен (§12.541). Одно выражение на заявку, правило и снимок.
    fn rule_seated(&self, rule: &AutoSquad) -> bool {
        rule.table.is_some() || !self.order_needs_table(rule.def)
    }

    /// Отправить отряд правила: весь состав, свой стол.
    fn launch_rule(&mut self, rule: &AutoSquad) {
        // Участок не назван (§12.198): обычный заказ идёт к себе домой, а
        // зачистка — на **самый запущенный очаг**.
        if let Ok(plan) = self.rule_plan(rule, None) {
            self.commit_crew(plan);
        }
    }

    /// Ворота заявки отряда правила — и для кнопки у его группы.
    pub(super) fn rule_plan(
        &mut self,
        rule: &AutoSquad,
        aim: Option<Hex>,
    ) -> Result<Sortie, Refusal> {
        if self.rule_mission(rule).is_some() {
            return Err("busy");
        }
        if !self.rule_seated(rule) {
            return Err("tables");
        }
        self.rule_view(rule, |s, teams, units| {
            s.crew_plan(rule.def, units, teams, aim, rule.table)
        })
        .map(|mut plan| {
            plan.ruled = true;
            plan
        })
    }

    /// Отряды на автоповторе для снимка (§12.525).
    pub(crate) fn rule_snaps(&mut self) -> Vec<RuleSnap> {
        let plan = self.outfit_plan();
        self.rules_in_order()
            .into_iter()
            .map(|r| {
                let node = self.rule_node(&r, &plan);
                RuleSnap {
                    dry: self.raid_is_dry(&node),
                    node,
                    seated: self.rule_seated(&r),
                    id: r.id,
                    def: r.def,
                    teams: r.teams,
                    units: r.units,
                    home: r.home,
                    table: r.table.is_some(),
                }
            })
            .collect()
    }

    /// Правило автовылазки: повторить за игроком клик по кнопке заказа (§12.67).
    ///
    /// **Стоит в фасаде, а не в цепочке систем** — и это единственное правило,
    /// которое там стоит. Причина не в удобстве: заявка на вылазку это не
    /// изменение данных, а оркестровка на `&mut World` (снять задачи, уронить
    /// ношу, проложить маршруты, занять именной слот), и живёт она в
    /// `launch_at`. Система, повторившая бы её, стала бы **вторым** способом
    /// уйти в поле — то есть ровно тем, чего §12.64 велит не заводить. Поэтому
    /// правило зовёт ту же кнопку, что и игрок, и стоит там же, где стоял бы он:
    /// перед тиком.
    ///
    /// **Отряд уходит, только когда он готов целиком**: все на базе, никто не
    /// ранен, никто не спит и ни у кого бодрость не ниже порога усталости.
    /// `launch_node` принял бы и спящего (§12.51: отряд его подождёт), но
    /// правило повторяется каждый тик — и заявка, поданная над спящим, заняла бы
    /// узел на всё время его сна. Игрок в этом месте подождал бы сам, поэтому
    /// ждёт и правило.
    ///
    /// Ворот здесь нет ни одной: известность, репутацию, занятый слот и уже
    /// идущий заказ проверяет `launch_at` — второй экземпляр этих проверок
    /// однажды разошёлся бы с кнопкой (§12.24).
    ///
    /// Правило на снесённом гараже **убирает за собой само**: двери нет — нет и
    /// строки. Это та же оговорка, из-за которой §12.65 пришлось убирать заказ
    /// снятого порога: у быстрого выхода обязана быть уборка.
    pub(super) fn run_auto_raids(&mut self) {
        self.settle_rules();
        let rules = self.rules_in_order();
        if rules.is_empty() {
            return;
        }
        for rule in rules {
            // Стола нет или отряд ещё в деле. Группа могла уйти и не по
            // правилу: тогда её дождутся.
            if !self.rule_seated(&rule) || self.rule_mission(&rule).is_some() {
                continue;
            }
            let plan = self.outfit_plan();
            let node = self.rule_node(&rule, &plan);
            // Собран целиком (§12.70): все дома, целы, не спят и не устали.
            // Приписанной вещи нет на базе (§12.270) или кто-то ведёт урок
            // (§12.346) — правило ждёт: оно решает без присмотра.
            if !node.fit || !node.undressed.is_empty() || !node.teaching.is_empty() {
                continue;
            }
            // Правило берётся за заказ, **только когда прогноз обещает полную
            // долю** (§12.117): справится ли отряд, считает `outcome`, а
            // недобор — это разовое решение игрока (§12.113).
            // Порог — полная доля, а не «не провал»: частичная добыча без
            // присмотра — тихая утечка каждый круг, и соглашаются на неё руками.
            if node.auto_fail || node.auto_share < 100 {
                continue;
            }
            // Место пусто (§12.546): правило ждёт, а не гоняет отряд впустую.
            if self.raid_is_dry(&node) {
                continue;
            }
            self.launch_rule(&rule);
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

    /// Прогноз исхода заказа для готовых лап узла: `(доля, провал)` (§12.117).
    ///
    /// Та же пара, что уже едет в штаб (`Forecast::share`/`failed`), и тот же
    /// `outcome`, каким исход посчитается на возвращении (инвариант 14).
    pub(crate) fn auto_forecast(&mut self, x: i32, y: i32, def: usize) -> (i32, bool) {
        let (shares, fails) = self.node_outcomes(x, y);
        (
            shares.get(def).copied().unwrap_or(0),
            fails.get(def).copied().unwrap_or(true),
        )
    }
}
