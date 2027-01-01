//! Отряд снаружи: приказы, «Дойти сюда», точка невозврата (§12.498, §12.509).

use super::forecast::{add_shorts, short_pct};
use super::{NEARBY_AT, Sim};
use crate::components::*;
use crate::hex::{Hex, board, on_board, spot_code, spot_of};
use crate::missions::{
    FIELD_STAY_MAX, Readiness, Stamina, crew_danger, crew_force, drop_order, field_hexes,
    field_road, field_route, field_stay, field_ticks, field_way, field_work, gather_squad, on_road,
    order_way, outcome, readiness, stamina_of, take_order, turn_home,
};
use crate::save::note;
use crate::sites::{aim_of, spot_danger};
use crate::skills::{SKILL_RAID, level_of};
use crate::snapshot::{FieldOrder, FieldShort, FieldSnap, Forecast, GoSnap};
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use wasm_bindgen::prelude::*;

/// План «дойти до гекса и встать» (§12.509): ворота тегом, кто не тянет,
/// дорога туда и домой и сколько отряд простоит на месте.
pub(super) struct GoPlan {
    pub(super) why: &'static str,
    shorts: Vec<FieldShort>,
    sleeps: Vec<String>,
    pub(super) road: i32,
    back: i32,
    stay: i32,
}

impl GoSnap {
    /// Перенести план в карточку (§12.509).
    fn fill(&mut self, plan: GoPlan, walk_rate: i32) {
        self.road = plan.road;
        self.back = plan.back;
        self.stay = plan.stay;
        self.shorts = plan.shorts;
        self.sleeps = plan.sleeps;
        self.road_toll = walk_rate * (plan.road + plan.back);
        self.link();
    }

    /// Дорога со связью (§12.551) — тем же `linked_span`, что срок заказа.
    fn link(&mut self) {
        let linked = |road| crate::missions::linked_span(road, road, self.boost);
        (self.linked_road, self.linked_back) = (linked(self.road), linked(self.back));
    }
}

#[wasm_bindgen]
impl Sim {
    /// Повести отряд снаружи на гекс `to` и там встать; ворота — у зовущего.
    pub(super) fn walk_to(&mut self, mission_e: Entity, to: Hex) {
        let Ok(field) = self.field_of(mission_e) else {
            return;
        };
        let pace = self.mission_pace(mission_e);
        let to = self.go_stop(Some((&field, pace)), to);
        self.quit_field(mission_e);
        let ground = &self.world.resource::<SiteRules>().2;
        let (mut field, _) = field_way(ground, pace, &field, to, 0);
        field.goal = Goal::Stand;
        field.turned = false;
        if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
            drop_order(&mut field, &mut m);
            m.field = field;
        }
    }

    /// Повести отряд снаружи к заказу; ворота — у зовущего. `own` — цель выбрала сама
    /// группа (§12.676), а не игрок.
    pub(super) fn lead_to(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
        own: bool,
    ) -> bool {
        let Some((site, spot)) = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            asked,
        ) else {
            return false;
        };
        let Ok(mut field) = self.field_of(mission_e) else {
            return false;
        };
        self.quit_field(mission_e);
        // Приказ снаружи назад не ведёт: отработал — жди следующего. Группа со своей
        // целью возвращается сама.
        field.back = own;
        let Some(rule) = self.rule_at(def, spot) else {
            return false;
        };
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let pace = self.hex_pace(&cats);
        let (there, back) = self.order_legs(&rule, &cats, &field, site, spot, pace);
        let hands = self.workers_of(&cats, def, Some(there + back));
        let workers = self.workers_field(&cats, &hands);
        self.worker_pick.remove(&def);
        let first = self.loot_pick.remove(&def);
        let traits = self
            .order_traits(&cats, &hands)
            .fielded(rule.abilities, self.abilities_active());
        let traits = crate::missions::with_load_left(traits, &field);
        let traits = self.with_stint(traits, &rule, &cats, Some(there + back));
        let rule = self.hauled_order((def, spot), &rule, traits, cats.len());
        let sites = self.world.resource::<SiteRules>().clone();
        let field_rules = *self.world.resource::<FieldRules>();
        let aimed = crate::missions::aimed(&rule, &sites, &field_rules, spot);
        if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
            m.def = def;
            m.site = site;
            m.spot = spot;
            m.workers = workers;
            m.first = first;
            // Рискует игрок своим приказом, а не группа (§12.673).
            m.sure = own;
            m.outgrown = false;
            take_order(
                &mut m,
                &field,
                &aimed,
                &sites,
                &field_rules,
                traits,
                hands.len(),
            );
        }
        true
    }

    /// Отряд вылазки как адресат приказа (§12.498, §12.530, §12.596).
    ///
    /// Ещё не вышел — стоит на гексе базы, и приказ заводит заявку заново
    /// (`reassign`). Отказ — тег: `home` (вылазки нет), `free` («Пошарить рядом»
    /// без стола ушла: приказы снаружи идут тому, кто занял стол, — иначе в поле ходило
    /// бы больше вылазок, чем столов). Состав любой: отряд, смесь, свободные коты (§12.523).
    /// Работающий на месте приказ слышит тоже (§12.545): начатое он бросает.
    fn field_of(&mut self, mission_e: Entity) -> Result<Field, &'static str> {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return Err("home");
        };
        if !m.gone {
            return Ok(Field {
                at: self.world.resource::<SiteRules>().1,
                ..Field::default()
            });
        }
        if m.solo {
            return Err("free");
        }
        Ok(m.field.clone())
    }

    /// Отряд ещё на базе: собирается, на брифинге или идёт к шлюзу.
    fn at_home(&self, mission_e: Entity) -> bool {
        self.world
            .get::<Mission>(mission_e)
            .is_some_and(|m| !m.gone)
    }

    /// Найдётся ли стол ещё одной вылазке: `notable` · `tables`, пусто — да.
    pub(super) fn table_lack(&mut self) -> &'static str {
        if self.node_count() == 0 {
            "notable"
        } else if self.tables_busy() >= self.node_count() {
            "tables"
        } else {
            ""
        }
    }

    /// То же для уже собранного отряда: свой стол у него есть, без стола
    /// уходят только рядом с базой (§12.541).
    fn seat_lack(&mut self, mission_e: Entity) -> &'static str {
        match self.world.get::<Mission>(mission_e) {
            Some(m) if !m.gone && m.solo => {
                let teams: Vec<_> = m.teams().collect();
                match self.own_table(&teams) {
                    Some(_) => "",
                    None => self.table_lack(),
                }
            }
            _ => "",
        }
    }

    /// Новый приказ отряду, который ещё не вышел (§12.596): отмена прежней
    /// заявки и обычная новая — теми же котами, группами и, если он был, за тем
    /// же столом. Вылазка новая, поэтому брифинг начинается сначала. Новой
    /// отказали — прежняя возвращается: отмена без замены игроку не нужна.
    pub(crate) fn reassign(
        &mut self,
        mission_e: Entity,
        order: impl FnOnce(&mut Self, Vec<String>, Vec<(i32, i32)>, Option<(i32, i32)>) -> bool,
    ) -> bool {
        let cats = self.dismiss_crew(mission_e);
        let mut units = self.names_of(&cats);
        units.sort_unstable();
        // Снятая заявка не держит ни стола, ни заказа: ворота новой её не видят.
        let Some(old) = self.world.entity_mut(mission_e).take::<Mission>() else {
            return false;
        };
        let teams = old.crew.into_iter().chain(old.joined.iter().copied());
        let table = (!old.solo).then_some(old.node);
        let ok = order(self, units, teams.collect(), table);
        if ok {
            self.world.entity_mut(mission_e).despawn();
        } else {
            self.world.entity_mut(mission_e).insert(old);
            for e in cats {
                self.world.entity_mut(e).insert(Squad(mission_e));
            }
        }
        ok
    }

    /// Состав собирающейся группы сменился (§12.694): тот же заказ или гекс и тот
    /// же стол, но с котом `cat_e` (`stays`) или без него — через `reassign`, поэтому
    /// брифинг идёт с начала. `false` — таким составом не уйти, вылазка прежняя.
    ///
    /// Разовые выборы игрока в штабе (`worker_pick` и соседи) — про другую заявку:
    /// `rule_view` их прячет. Работников ядро ставит заново, добыча — прежняя.
    pub(super) fn regather(&mut self, mission_e: Entity, cat_e: Entity, stays: bool) -> bool {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return false;
        };
        let (def, spot, first, sure) = (m.def, m.spot, m.first, m.sure);
        let home = self.world.resource::<SiteRules>().1;
        let heading = m.heading().filter(|&to| to != home);
        let mut cats: Vec<Entity> = self.crew_of(mission_e).iter().map(|&(e, _)| e).collect();
        cats.retain(|&e| e != cat_e);
        if stays {
            cats.push(cat_e);
        }
        let mut units = self.names_of(&cats);
        units.sort_unstable();
        // Группа, из которой никто не идёт, вылазку больше не ведёт.
        let led: Vec<(i32, i32)> = (cats.iter())
            .filter_map(|&e| self.world.get::<Enlisted>(e))
            .map(|e| e.spot)
            .collect();
        let ok = self.rule_view(|s| {
            if let Some(item) = first {
                s.loot_pick.insert(def, item);
            }
            s.reassign(mission_e, |sim, _, mut teams, table| {
                teams.retain(|t| led.contains(t));
                if def == NO_ORDER {
                    sim.march_out(&units, &teams, heading, table).is_some()
                } else {
                    sim.launch_crew(def, units, teams, spot, table)
                }
            })
        });
        // Поехала по обязанностям — по ним и едет.
        let new = (cats.iter()).find_map(|&e| self.world.get::<Squad>(e).map(|s| s.0));
        if ok && let Some(mut m) = new.and_then(|e| self.world.get_mut::<Mission>(e)) {
            m.sure = sure;
        }
        ok
    }

    /// Шкалы котов вылазки для запаса хода (§12.498), по `id`.
    fn field_stamina(&mut self, mission_e: Entity) -> Vec<Stamina> {
        self.field_crew(mission_e)
            .into_iter()
            .map(|(_, c)| c)
            .collect()
    }

    /// Запас отряда по котам с их `id`, по `id` (§12.498): кого назвать в
    /// строке «не потянет».
    fn field_crew(&mut self, mission_e: Entity) -> Vec<(String, Stamina)> {
        let mut q = self.world.query::<(Entity, &Squad)>();
        let cats: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, squad)| squad.0 == mission_e)
            .map(|(e, _)| e)
            .collect();
        self.stamina_of_cats(&cats)
    }

    /// Запас по этим котам с их `id`, по `id` (§12.498, §12.509): отряд снаружи
    /// и отряд дома, который только собирается выйти, меряются одним разбором.
    pub(super) fn stamina_of_cats(&mut self, cats: &[Entity]) -> Vec<(String, Stamina)> {
        let mut q = self.world.query::<(
            &UnitId,
            Option<&Energy>,
            Option<&Health>,
            Option<&Stats>,
            Option<&Fed>,
            Option<&Pack>,
        )>();
        let needs = self.world.resource::<NeedRules>();
        let food = self.world.resource::<FoodRules>();
        let items = self.world.resource::<ItemRules>();
        let stats = self.world.resource::<StatRules>();
        let mut out: Vec<(String, Stamina)> = cats
            .iter()
            .filter_map(|&e| q.get(&self.world, e).ok())
            .map(|(id, energy, health, cat, fed, pack)| {
                (
                    id.0.clone(),
                    stamina_of(needs, food, items, stats, energy, health, cat, fed, pack),
                )
            })
            .collect();
        out.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        out
    }

    /// Хватит ли котам пройти `walk`, пробыть снаружи `total` и отработать свою
    /// плату `toll` (§12.498, §12.509): первый отказ тегом `field_lack` и все, кто
    /// не тянет, с недостачей в процентах шкалы (`field_gap`).
    fn fits_of(
        &self,
        cats: Vec<(String, Stamina)>,
        walk: i32,
        total: i32,
        toll: impl Fn(&str, &Stamina) -> i32,
    ) -> (&'static str, Vec<FieldShort>) {
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        let food = self.world.resource::<FoodRules>();
        let pct = short_pct;
        let mut tag = "";
        let mut shorts = Vec::new();
        for (unit, c) in cats {
            let toll = toll(&unit, &c);
            let (why, short) = crate::missions::field_gap(needs, hurts, c, walk, total, toll);
            let share = match why {
                "" => continue,
                "tired" => pct(short, needs.max),
                "hungry" => pct(short, food.max),
                _ => 0,
            };
            if tag.is_empty() {
                tag = why;
            }
            shorts.push(FieldShort {
                unit,
                why: why.to_string(),
                pct: share,
                ..Default::default()
            });
        }
        (tag, shorts)
    }

    /// С каким запасом коты выйдут с базы (§12.514): кому на `walk` и плату не
    /// хватит, сперва выспится до полной. Вторым — кто именно; кто не дотянет и
    /// выспавшись, туда не входит, а недостача у него считается тоже от полной.
    fn rested(
        &self,
        mut crew: Vec<(String, Stamina)>,
        walk: i32,
        toll: impl Fn(&str, &Stamina) -> i32,
    ) -> (Vec<(String, Stamina)>, Vec<String>) {
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        let mut sleeps = Vec::new();
        for (unit, c) in &mut crew {
            match readiness(needs, hurts, *c, walk, toll(unit, c)) {
                Readiness::Ready => continue,
                Readiness::Sleep => sleeps.push(unit.clone()),
                Readiness::Never(_) => {}
            }
            c.energy = c.energy.map(|_| needs.max);
        }
        (crew, sleeps)
    }

    /// Ворота приказа «иди на этот гекс и стой» (§12.498): пусто — можно.
    /// Хватит ли запаса дойти туда и вернуться домой — тем же `field_lack`, каким
    /// система поворачивает отряд домой (инвариант 14).
    pub(crate) fn field_go_gate(&mut self, mission_e: Entity, to: Hex) -> &'static str {
        let field = match self.field_of(mission_e) {
            Ok(f) => f,
            Err(t) => return t,
        };
        let lack = self.seat_lack(mission_e);
        if !lack.is_empty() {
            return lack;
        }
        let from = (!self.at_home(mission_e)).then_some(&field);
        let crew = self.field_crew(mission_e);
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let pace = self.hex_pace(&cats);
        self.go_fit(&crew, pace, from, to).0.why
    }

    /// Ворота приказа «иди и выполни заказ» (§12.498) и срок звена — дорога
    /// до места плюс работа. Пусто — можно; иначе тег: `home` · `same`
    /// (этот заказ отряд сейчас и делает: приказ начал бы работу заново) ·
    /// `story` (сюжетный заказ или «Расчистить вход») · `base` (заказ
    /// рядом с базой берут только с базы, §12.559) · `closed` (ворота заказа:
    /// известность, репутация, технология, место) · `taken` · `lacks` · `full` (лапы заняты добычей, §12.650) · `hurt` · `tired` · `hungry` · `meter`.
    ///
    /// Ворота заказа — те же, что у заявки с базы (`launch_at`), кроме
    /// заросшего входа: отряд уже снаружи. Запас — «дойти, сделать, вернуться
    /// домой» тем же `field_lack`, каким система поворачивает отряд (инвариант
    /// 14); ещё не вышедший сперва выспится (`rested`): штаб не
    /// разрешит заказ, с которого отряд повернёт домой.
    pub(crate) fn field_gate(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
    ) -> (&'static str, i32) {
        let (why, span, ..) = self.field_gate_full(mission_e, def, asked);
        (why, span)
    }

    /// `field_gate` вместе с тем, кто из отряда не тянет и насколько (§12.498):
    /// одно выражение на приказ и на строку причины в карточке. Последними —
    /// ждущие рядом, кто не потянет **работником** (§12.555): отряду они уйти не
    /// мешают, но ставить их вместо слабого незачем. Срок берётся нынешний:
    /// замена его не меняет.
    pub(crate) fn field_gate_full(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
    ) -> (&'static str, i32, Vec<FieldShort>, Vec<FieldShort>) {
        let (walk, total, toll, span, workers, busy) =
            match self.field_gate_open(mission_e, def, asked) {
                Ok(plan) => plan,
                Err(why) => return (why, 0, Vec::new(), Vec::new()),
            };
        // Ждущий рядом платит простоем (§12.522).
        let fee = |id: &str, c: &Stamina| {
            crate::missions::stay_toll(busy.iter().any(|w| w == id), toll, c.idle, total - walk)
        };
        let cats = self.field_crew(mission_e);
        let (cats, strong) = if self.at_home(mission_e) {
            (
                self.rested(cats.clone(), walk, fee).0,
                self.rested(cats, walk, |_, _| toll).0,
            )
        } else {
            (cats.clone(), cats)
        };
        let (mut lack, mut shorts) = self.fits_of(cats, walk, total, fee);
        let (_, mut weak) = self.fits_of(strong, walk, total, |_, _| toll);
        // Плата своими шкалами (§12.634) — теми же воротами, что у заявки с базы.
        let rule = self.world.resource::<MissionRules>().0[def].clone();
        let crew: Vec<Entity> = (self.crew_of(mission_e).into_iter())
            .map(|(e, _)| e)
            .collect();
        let (drained, idle): (Vec<_>, Vec<_>) =
            (self.meter_shorts(&crew, &rule).into_iter()).partition(|s| workers.contains(&s.unit));
        if lack.is_empty() && !drained.is_empty() {
            lack = "meter";
        }
        add_shorts(&mut shorts, drained);
        add_shorts(&mut weak, idle);
        weak.retain(|w| !workers.contains(&w.unit) && shorts.iter().all(|s| s.unit != w.unit));
        (lack, span, shorts, weak)
    }

    /// Ворота `field_gate` до запаса хода: отказ тегом или план — сколько
    /// идти, сколько пробыть снаружи, какая плата, срок звена, работники и все, кто трудится.
    fn field_gate_open(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
    ) -> Result<(i32, i32, i32, i32, Vec<String>, Vec<String>), &'static str> {
        let field = self.field_of(mission_e)?;
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Err("closed");
        };
        // Ещё дома (§12.596) — открыто всё, что берут с базы.
        let at_home = self.at_home(mission_e);
        if rule.entrance() && !at_home || rule.auto || rule.alone.is_some() {
            return Err("story");
        }
        if rule.nearby() && !at_home {
            return Err("base");
        }
        let Some((site, spot)) = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            asked,
        ) else {
            return Err("closed");
        };
        // Ведущий караван (§12.601) занят заказом так же, как работающий на месте.
        if self.world.get::<Mission>(mission_e).is_some_and(|m| {
            m.def == def && m.spot == spot && (at_home || field.working() || on_road(&field))
        }) {
            return Err("same");
        }
        // Заказ глазами цели: у места добыча и запас свои (§12.651).
        let Some(rule) = self.rule_at(def, spot) else {
            return Err("closed");
        };
        // Почему закрыт, говорит карточка самого заказа.
        if self.order_door(def, &rule, !at_home).why().is_err() {
            return Err("closed");
        }
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        // Двух вылазок по одному заказу не бывает (§12.59). Отряд больше предела
        // отказом не бывает: лишние ждут рядом (§12.522).
        // Рядом с базой делят места (§12.363).
        let taken = match self.nearby_room(def) {
            Some(room) => room == 0,
            None => self.order_taken(def, &rule, spot, Some(mission_e)),
        };
        if taken {
            return Err("taken");
        }
        if rule.needs_table() {
            let lack = self.seat_lack(mission_e);
            if !lack.is_empty() {
                return Err(lack);
            }
        }
        let pace = self.hex_pace(&cats);
        let (there, back) = self.order_legs(&rule, &cats, &field, site, spot, pace);
        let workers = self.workers_of(&cats, def, Some(there + back));
        if rule.for_captive() && workers.len() < rule.squad {
            return Err("few");
        }
        let traits = self.order_traits(&cats, &workers);
        if !traits.covers(rule.abilities) {
            return Err("lacks");
        }
        let traits = traits.fielded(rule.abilities, self.abilities_active());
        // С полными лапами (§12.650) работать на месте незачем: класть добычу некуда.
        let traits = crate::missions::with_load_left(traits, &field);
        if rule.reserve > 0 && traits.load == Some(0) {
            return Err("full");
        }
        let traits = self.with_stint(traits, &rule, &cats, Some(there + back));
        let rule = self.hauled_order((def, spot), &rule, traits, cats.len());
        let work = field_work(&rule, workers.len(), traits);
        Ok((
            there + back,
            there + work + back,
            rule.toll,
            there + work,
            self.names_of(&workers),
            self.names_of(crate::missions::toilers(Some(&rule), &cats, &workers)),
        ))
    }

    /// Дорога этих котов к заказу и домой от его конца, в тиках — тем же
    /// `order_way`, каким приказ проложит путь: одно выражение на ворота и прогноз.
    fn order_legs(
        &self,
        rule: &MissionRule,
        cats: &[Entity],
        from: &Field,
        site: Option<usize>,
        spot: Option<Hex>,
        len: i32,
    ) -> (i32, i32) {
        let sites = self.world.resource::<SiteRules>();
        let rule = crate::missions::aimed(rule, sites, self.world.resource::<FieldRules>(), spot);
        let cut = self.traits_of(cats).road_cut;
        let (_, there, back) = order_way(&rule, sites, len, cut, from, site, spot);
        (there, back)
    }

    /// Где встанет отряд, посланный на гекс `to` (§12.554): у логова — рядом.
    /// `from` пуст — идут от базы. Одно выражение на оба приказа, подсветку
    /// досягаемого и карточку «Дойти сюда» (инвариант 14).
    pub(super) fn go_stop(&self, from: Option<(&Field, i32)>, to: Hex) -> Hex {
        let places = self.world.resource::<MapPlaces>();
        if places.at(to).is_none() {
            return to;
        }
        let sites = self.world.resource::<SiteRules>();
        let way = match from {
            Some((field, pace)) => {
                let (way, _) = field_way(&sites.2, pace, field, to, 0);
                std::iter::once(way.at).chain(way.route).collect()
            }
            None => sites.2.route(sites.1, to),
        };
        crate::places::stand_off(self.world.resource::<PlaceRules>(), places, &way, to)
    }

    /// Приказ отряду: идти на гекс и стоять (§12.498). Ещё не вышел — сборы
    /// начинаются заново (`reassign`). Заказ,
    /// к которому шли, бросается, а добыча отработанного — с собой. Адрес — отряд, как у «Отменить».
    pub fn field_go(&mut self, x: i32, y: i32, code: i32) -> bool {
        note(&mut self.world, format!("field_go {x} {y} {code}"));
        let (Some(mission_e), Some(to)) = (self.mission_at(x, y), spot_of(code)) else {
            return false;
        };
        let Ok(field) = self.field_of(mission_e) else {
            return false;
        };
        if self.at_home(mission_e) {
            let to = self.go_stop(None, to);
            return self.heading(mission_e) != Some(to)
                && self.field_go_gate(mission_e, to).is_empty()
                && self.reassign(mission_e, |sim, units, teams, table| {
                    sim.march_out(&units, &teams, Some(to), table).is_some()
                });
        }
        let pace = self.mission_pace(mission_e);
        let to = self.go_stop(Some((&field, pace)), to);
        if !self.field_go_gate(mission_e, to).is_empty() {
            return false;
        }
        self.walk_to(mission_e, to);
        true
    }

    /// Куда собирается отряд без заказа; `None` — у него заказ.
    fn heading(&self, mission_e: Entity) -> Option<Hex> {
        self.world.get::<Mission>(mission_e)?.heading()
    }

    /// Приказ отряду: идти к заказу и выполнить его (§12.498). Ещё не вышел —
    /// это новая заявка тем же составом (`reassign`).
    /// `site` — гекс-цель зачистки ключом (`spot_code`), `-1` — «не назван»,
    /// как у `launch_node`. Ворота — `field_gate`.
    pub fn field_order(&mut self, x: i32, y: i32, def: usize, site: i32) -> bool {
        note(&mut self.world, format!("field_order {x} {y} {def} {site}"));
        let Some(mission_e) = self.mission_at(x, y) else {
            return false;
        };
        let asked = spot_of(site);
        if !self.field_gate(mission_e, def, asked).0.is_empty() {
            return false;
        }
        if self.at_home(mission_e) {
            return self.reassign(mission_e, |sim, units, teams, table| {
                sim.launch_crew(def, units, teams, asked, table)
            });
        }
        self.lead_to(mission_e, def, asked, false)
    }

    /// Приказ отряду снаружи: домой (§12.498). Работающий бросает работу —
    /// исхода у неё не будет, плата за отработанное уже взята, а добыча — по
    /// отработанному, если заказ это позволяет (`field_kept`, §12.545). Обычная
    /// вылазка на дороге домой и так идёт домой: ей приказ не нужен.
    pub fn field_home(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("field_home {x} {y}"));
        let Some(mission_e) = self.mission_at(x, y) else {
            return false;
        };
        if self.at_home(mission_e) {
            return false;
        }
        let Ok(mut field) = self.field_of(mission_e) else {
            return false;
        };
        let sites = self.world.resource::<SiteRules>().clone();
        let pace = self.mission_pace(mission_e);
        if field.goal == Goal::Home {
            return true;
        }
        self.quit_field(mission_e);
        if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
            turn_home(&mut field, &mut m, &sites, pace);
            m.field = field;
        }
        true
    }

    /// Вывести отряд наружу без заказа (§12.498): отряд собирается и уходит
    /// через шлюз, как на вылазку, а снаружи стоит на гексе базы или идёт к
    /// гексу `code` (`spot_code`, `-1` — стоять у порога). Стол держится так
    /// же, как у вылазки (§12.59): отряд снаружи — отряд в деле.
    ///
    /// Состав — любой (§12.523): отряды `cells` (первый ведущий) и свободные
    /// коты `units`, вместе или порознь; стол у них один, как у `launch_nodes`.
    /// Свободный идёт составом (`Squad` без `Enlisted`), а на возвращении
    /// снова свободен.
    pub fn sortie(&mut self, cells: Vec<i32>, units: Vec<String>, code: i32) -> bool {
        note(
            &mut self.world,
            format!("sortie {cells:?} {} {code}", units.join(",")),
        );
        let mut teams: Vec<(i32, i32)> = Vec::new();
        for &[x, y] in cells.as_chunks::<2>().0 {
            let Some(key) = self.squad_at(x, y, true) else {
                return false;
            };
            if !self.node_is_free(key.0, key.1) {
                return false;
            }
            // Пустой отряд вести некого — как в `combo_of`.
            if !teams.contains(&key) && !self.roster_of(key.0, key.1).is_empty() {
                teams.push(key);
            }
        }
        // Названный свободный кот обязан быть свободным: подрезать список
        // значило бы решать за игрока, кто пойдёт (как у `scavenge`).
        let free = self.free_cats();
        if units.iter().any(|id| !free.contains(id)) {
            return false;
        }
        let mut all = self.rosters_of(&teams);
        all.extend(units);
        all.sort_unstable();
        all.dedup();
        self.march_out(&all, &teams, spot_of(code), None).is_some()
    }

    /// Вывести этих котов наружу без заказа — одно на `sortie`, на новый приказ
    /// ещё не вышедшему отряду и на разведку групп (§12.675). `table` — стол, который у
    /// них уже есть.
    pub(super) fn march_out(
        &mut self,
        all: &[String],
        teams: &[(i32, i32)],
        to: Option<Hex>,
        table: Option<(i32, i32)>,
    ) -> Option<Entity> {
        let table = table.or_else(|| self.own_table(teams));
        // Свой стол занят ими же: ворота про ещё один его бы не увидели.
        if table.is_none() && !self.table_lack().is_empty() {
            return None;
        }
        let crew = self.node_crew(all);
        let &(_, first) = crew.first()?;
        let ready: Vec<Entity> = self.ready_crew(all).iter().map(|&(e, _)| e).collect();
        // «Дойти сюда» с базы (§12.509): тот же запас, что у приказа снаружи, —
        // иначе отряд повернул бы домой, не дойдя.
        let to = to.map(|to| self.go_stop(None, to));
        if let Some(to) = to {
            let cats: Vec<Entity> = crew.iter().map(|&(e, _)| e).collect();
            if !self.go_plan(&cats, None, to).why.is_empty() {
                return None;
            }
        }
        let node = table.or_else(|| self.free_node_cell(Some(first)))?;
        let sites = self.world.resource::<SiteRules>();
        let home = sites.1;
        let route = to.map_or_else(Vec::new, |to| field_route(&sites.2, home, to));
        let part = match teams.is_empty() {
            true => {
                let cats: Vec<Entity> = crew.iter().map(|&(e, _)| e).collect();
                self.part_of(&cats)
            }
            false => None,
        };
        let mission_e = self
            .world
            .spawn(Mission {
                def: NO_ORDER,
                node,
                exit: None,
                brief: 0,
                site: None,
                spot: None,
                rank: 0,
                gone: false,
                span: 0,
                covered: 0,
                saved: 0,
                verdict: None,
                cut: 0,
                toll: 0,
                abilities: 0,
                gather: 0,
                load: None,
                stint: None,
                first: None,
                solo: false,
                crew: teams.first().copied(),
                joined: teams.iter().skip(1).copied().collect(),
                part,
                workers: Vec::new(),
                drained: 0,
                harmed: 0,
                fame: 0,
                got: Vec::new(),
                due: 0,
                rest: Vec::new(),
                field: Field {
                    at: home,
                    route,
                    ..Field::default()
                },
                sure: false,
                outgrown: false,
            })
            .id();
        self.muster_crew(mission_e, crew, &ready);
        self.stay_pick.clear();
        let _ = self.world.run_system_once(gather_squad);
        Some(mission_e)
    }

    /// Кому «Дойти сюда» (§12.509) и на какой гекс — состояние вида, мир не
    /// меняет. `x == i32::MIN` — идти некому, `q == i32::MIN` — гекс не выбран:
    /// досягаемое (`go_reach`) спрашивают и без него.
    pub fn set_go_aim(&mut self, x: i32, y: i32, q: i32, r: i32) {
        self.go_aim = (x != i32::MIN).then_some(((x, y), (q != i32::MIN).then_some([q, r])));
    }

    /// План «дойти до гекса и встать» (§12.509) для этих котов: от гекса
    /// `from` (`None` — отряд дома, идёт от базы). Ворота, кто не тянет и
    /// сколько простоят — **одним `field_lack`**, как у автоповорота
    /// (инвариант 14).
    pub(super) fn go_plan(&mut self, cats: &[Entity], from: Option<&Field>, to: Hex) -> GoPlan {
        let pace = self.hex_pace(cats);
        let crew = self.stamina_of_cats(cats);
        let (mut plan, crew) = self.go_fit(&crew, pace, from, to);
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        plan.stay = crew
            .iter()
            .map(|&(_, c)| field_stay(needs, hurts, c, plan.road, plan.back))
            .min()
            .unwrap_or(FIELD_STAY_MAX);
        plan
    }

    /// Хватит ли запаса дойти до гекса и вернуться домой (§12.586) — одно
    /// выражение на приказ снаружи (`field_go_gate`), выход с базы (`sortie`),
    /// карточку и подсветку гексов (`go_reach`): последняя зовёт его по сотням
    /// гексов, посчитав отряд один раз. «Простоит» (`stay`) здесь не
    /// считается. Вторым — запас, с каким отряд уйдёт.
    fn go_fit(
        &self,
        crew: &[(String, Stamina)],
        pace: i32,
        from: Option<&Field>,
        to: Hex,
    ) -> (GoPlan, Vec<(String, Stamina)>) {
        let sites = self.world.resource::<SiteRules>();
        let (home, ground) = (sites.1, &sites.2);
        // Дорога от точки на ребре (`field_way`, §12.514) — та же, что у
        // автоповорота: шага запаса нет, автоповорот точен.
        let road = from.map_or_else(
            || field_road(ground, pace, home, to),
            |f| field_ticks(ground, pace, f, to, 0),
        );
        let back = field_road(ground, pace, home, to);
        let walk = road + back;
        // Отряд дома (§12.514): ворота и «простоит» считаются по тому, с чем он
        // уйдёт.
        let (crew, sleeps) = match from {
            None => self.rested(crew.to_vec(), walk, |_, _| 0),
            Some(_) => (crew.to_vec(), Vec::new()),
        };
        // За краем карты гексов нет (§12.597), сколько бы запаса ни было.
        let (why, shorts) = if on_board(home, to) {
            self.fits_of(crew.clone(), walk, walk, |_, _| 0)
        } else {
            ("edge", Vec::new())
        };
        let plan = GoPlan {
            why,
            shorts,
            sleeps,
            road,
            back,
            stay: 0,
        };
        (plan, crew)
    }

    /// Кто выйдет с базы по этому адресу (§12.523): ведущий отряд, взятые с ним
    /// (`squad_pick`) и отмеченные свободные — тот же состав, что уйдёт в
    /// `sortie`; без отрядов адрес — заглушка «Окрестностей». Вторым — ворота
    /// выхода тегом, кроме запаса хода: он у каждого гекса свой. `None` — отряда
    /// по адресу нет.
    fn go_crew(&mut self, (x, y): (i32, i32)) -> Option<(Vec<Entity>, &'static str)> {
        let teams: Vec<(i32, i32)> = if (x, y) == NEARBY_AT {
            Vec::new()
        } else {
            let lead = self.squad_at(x, y, false)?;
            let mut teams = vec![lead];
            let picks = self.squad_pick.clone();
            if picks.first().is_some_and(|c| self.alias(c.0, c.1) == lead) {
                for c in picks {
                    let c = self.alias(c.0, c.1);
                    if self.is_squad(c) && !teams.contains(&c) {
                        teams.push(c);
                    }
                }
            }
            teams
        };
        let mut all = self.rosters_of(&teams);
        all.extend(
            self.free_cats()
                .into_iter()
                .filter(|id| self.nearby_pick.contains(id)),
        );
        all.sort_unstable();
        all.dedup();
        let cats: Vec<Entity> = self.node_crew(&all).into_iter().map(|(e, _)| e).collect();
        let why = if cats.is_empty() {
            "empty"
        } else if teams.iter().any(|&(x, y)| !self.node_is_free(x, y)) {
            // Взят в пару отряд, который уже в деле.
            "gathering"
        } else if self.own_table(&teams).is_some() {
            ""
        } else {
            self.table_lack()
        };
        Some((cats, why))
    }

    /// Кого спрашивают «куда дойдёте» — одно на подсветку и карточку: коты, где
    /// отряд, если он снаружи (`None` — дома, и пока рассаживается за столом
    /// тоже), и ворота тегом. `None` — некого или приказов не слушает.
    fn go_who(&mut self, at: (i32, i32)) -> Option<(Vec<Entity>, Option<Field>, &'static str)> {
        let Some(mission_e) = self.mission_at(at.0, at.1) else {
            return self.go_crew(at).map(|(cats, why)| (cats, None, why));
        };
        let (field, why) = match self.field_of(mission_e) {
            Ok(f) => {
                let out = (!self.at_home(mission_e)).then_some(f);
                (out, self.seat_lack(mission_e))
            }
            Err(_) => return None,
        };
        let cats = self.crew_of(mission_e).into_iter().map(|(e, _)| e);
        Some((cats.collect(), field, why))
    }

    /// Гексы, куда выбранные дойдут и вернутся (§12.586): гекс и его ключ
    /// (`spot_code`). Дома отряд или снаружи — вопрос один, и отвечает на него
    /// тот же `go_fit`, что примет приказ. Свой гекс не входит (§12.512); пусто
    /// — никто не выбран или отряд снаружи приказов не слушает.
    pub(crate) fn go_reach(&mut self) -> Vec<([i32; 2], i32)> {
        let Some((at, _)) = self.go_aim else {
            return Vec::new();
        };
        // Ворота выхода (отряд рассаживается, столы заняты) подсветку не гасят
        // (§12.593): выбран отряд — видно, куда он дойдёт, а почему сейчас
        // нельзя, скажет карточка.
        let Some((cats, field, _)) = self.go_who(at) else {
            return Vec::new();
        };
        if cats.is_empty() {
            return Vec::new();
        }
        let pace = self.hex_pace(&cats);
        let crew = self.stamina_of_cats(&cats);
        let from = field
            .as_ref()
            .map_or(self.world.resource::<SiteRules>().1, |f| f.at);
        board(self.world.resource::<SiteRules>().1)
            .into_iter()
            .filter(|&to| to != from)
            .filter(|&to| {
                let stop = self.go_stop(field.as_ref().map(|f| (f, pace)), to);
                let plan = self.go_fit(&crew, pace, field.as_ref(), stop).0;
                plan.why.is_empty()
            })
            .map(|to| (to, spot_code(to)))
            .collect()
    }

    /// Карточка «Дойти сюда» в снимке (§12.509). Отряд снаружи идёт от своего
    /// гекса (`field_go_gate`), а гекс базы для него — «Домой»; отряд дома
    /// выходит за шлюз (`sortie`). Ворота словом — теги; прогноз считается и у
    /// погашенной кнопки: что было бы.
    pub(crate) fn go_snap(&mut self) -> Option<GoSnap> {
        let ((x, y), to) = self.go_aim?;
        let to = to?;
        let home = self.world.resource::<SiteRules>().1;
        let walk_rate = self.walk_rate();
        let mut snap = GoSnap {
            x,
            y,
            at: to,
            code: spot_code(to),
            home: to == home,
            ..GoSnap::default()
        };
        let mission = self.mission_at(x, y);
        let Some((cats, field, gate)) = self.go_who((x, y)) else {
            // Снаружи без стола: приказов не слушает (`field_of`).
            let mission_e = mission?;
            snap.why = self.field_of(mission_e).err().unwrap_or_default().into();
            return Some(snap);
        };
        if let (Some(mission_e), Some(field)) = (mission, field) {
            snap.field = true;
            // Путь — от точки на ребре (§12.514): тем же `field_way`, каким
            // отряд пойдёт.
            let pace = self.mission_pace(mission_e);
            let aim = to;
            let to = self.go_stop(Some((&field, pace)), aim);
            snap.beside = to != aim;
            snap.here = field.at == to && !field.moving();
            let ground = &self.world.resource::<SiteRules>().2;
            let (way, road) = field_way(ground, pace, &field, to, 0);
            snap.route = field_hexes(&way);
            snap.crew = self.names_of(&cats);
            snap.crew.sort_unstable();
            snap.trails = self.traits_of(&cats).road_cut;
            snap.boost = self.trip_boost(mission_e);
            if snap.home {
                // Гекс базы у отряда снаружи — «Домой»: ворота `field_home`.
                snap.road = road;
                snap.road_toll = walk_rate * snap.road;
                snap.link();
                snap.why = match gate {
                    "" if field.goal == Goal::Home => "going",
                    why => why,
                }
                .to_string();
                return Some(snap);
            }
            let plan = self.go_plan(&cats, Some(&field), to);
            snap.why = match self.field_go_gate(mission_e, to) {
                "" if snap.here => "here",
                why => why,
            }
            .to_string();
            snap.fill(plan, walk_rate);
            return Some(snap);
        }
        // Дома: ворота словом, состав — тот же, что уйдёт.
        let aim = to;
        let to = self.go_stop(None, aim);
        snap.beside = to != aim;
        snap.route = self.world.resource::<SiteRules>().2.route(home, to);
        snap.crew = self.names_of(&cats);
        snap.crew.sort_unstable();
        snap.trails = self.traits_of(&cats).road_cut;
        // Связь — тем же выражением, что в прогнозе заказа. Состав подменён,
        // как там: дежурный, идущий сам, вылазку не ведёт (§12.472).
        self.crew_view = Some(((x, y), snap.crew.clone()));
        snap.boost = self.operator_boost_at(x, y);
        self.crew_view = None;
        let plan = self.go_plan(&cats, None, to);
        let why = if !gate.is_empty() {
            gate
        } else if mission.and_then(|e| self.heading(e)) == Some(to) {
            "same"
        } else {
            plan.why
        };
        snap.why = why.to_string();
        snap.fill(plan, walk_rate);
        Some(snap)
    }

    /// Прогноз полевого приказа «выполни заказ» (§12.508): исход и срок **от
    /// гекса, где отряд стоит**, по составу, который снаружи. Сила, проводник
    /// и опасность — теми же выражениями, какими `run_missions` посчитает
    /// конец работы (инвариант 14); дорога — `field_road`, как у самого
    /// приказа. От ворот не зависит: погашенная кнопка тоже обязана показать,
    /// что было бы. `None` — заказа нет или цели у него нет.
    pub(crate) fn field_forecast(
        &mut self,
        mission_e: Entity,
        field: &Field,
        def: usize,
        asked: Option<Hex>,
    ) -> Option<Forecast> {
        let (site, spot) = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            asked,
        )?;
        let rule = self.rule_at(def, spot)?;
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let pace = self.hex_pace(&cats);
        let (road, back) = self.order_legs(&rule, &cats, field, site, spot, pace);
        let workers = self.workers_of(&cats, def, Some(road + back));
        let (danger, force, out) = self.field_outcome(&rule, spot, &workers, cats.len());
        let traits = self.order_traits(&cats, &workers);
        let traits = crate::missions::with_load_left(traits, field);
        let traits = self.with_stint(traits, &rule, &cats, Some(road + back));
        let take = self.take_of((def, spot), &rule, traits, (out.share, out.failed));
        let traits = traits.fielded(rule.abilities, self.abilities_active());
        let rule = self.hauled_order((def, spot), &rule, traits, cats.len());
        let wait = self.wait_at((def, spot), &rule, road, workers.len(), Some(mission_e));
        // Путь с караваном — это сам заказ, а не дорога к нему (§12.610).
        let led = match spot {
            None => crate::missions::led_time(&rule, self.world.resource::<SiteRules>(), pace),
            Some(_) => 0,
        };
        // Со связью — как у заказа дома (§12.611); плата и ворота — без неё, с запасом.
        let boost = self.order_boost(mission_e, &rule);
        let linked = |walk| crate::missions::linked_span(walk, walk, boost);
        Some(Forecast {
            road: linked(road - led),
            back: linked(back),
            boost,
            work: field_work(&rule, workers.len(), traits) + linked(led),
            workers: self.names_of(&workers),
            danger,
            force,
            share: out.share,
            failed: out.failed,
            reap: crate::missions::reaped(&rule, out),
            toll: rule.toll,
            harm: crate::missions::wounds(&rule, out.share, out.failed),
            standing: rule.standing,
            load: traits.load.filter(|_| rule.packed()),
            stint: traits.stint,
            wait,
            road_toll: self.walk_rate() * (road + back),
            loot: take.loot,
            offer: take.offer,
            haul: take.haul,
            first: take.first,
            fame: take.fame,
            gather: take.gather,
            samples: take.samples,
        })
    }

    /// Связь на новом приказе (§12.611): ещё не вышедшие заведут заявку заново, а
    /// заказ без стола дежурный не ведёт — то же условие, что у `node_order_boosts`.
    fn order_boost(&mut self, mission_e: Entity, rule: &MissionRule) -> i32 {
        if !rule.needs_table() && self.at_home(mission_e) {
            return 0;
        }
        self.trip_boost(mission_e)
    }

    /// Приказы отряду (`FieldSnap::orders`): каждый заказ палитры без названной
    /// цели, за ними — каждая цель зачистки и каждое логово (§12.552, §12.596).
    /// Ворота и прогноз — теми же выражениями, что у приказа.
    pub(crate) fn field_orders(&mut self, mission_e: Entity, field: &Field) -> Vec<FieldOrder> {
        let rules = self.world.resource::<MissionRules>();
        let count = rules.0.len();
        let aims: Vec<(usize, Hex)> = (0..count)
            .flat_map(|def| {
                crate::sites::targets_of(
                    rules,
                    self.world.resource::<SiteRules>(),
                    self.world.resource::<Blights>(),
                    self.world.resource::<MapPlaces>(),
                    def,
                )
                .into_iter()
                .map(move |at| (def, at))
            })
            .collect();
        (0..count)
            .map(|def| (def, None))
            .chain(aims.into_iter().map(|(def, at)| (def, Some(at))))
            .filter_map(|(def, at)| {
                let cast = match self.field_forecast(mission_e, field, def, at) {
                    // Прогноза нет, а причина отказа у заказа есть: карточке нужна она.
                    None if at.is_none() => Forecast::default(),
                    cast => cast?,
                };
                let (why, span, short, weak) = self.field_gate_full(mission_e, def, at);
                Some(FieldOrder {
                    def,
                    spot: at.map_or(-1, spot_code),
                    why: why.to_string(),
                    span,
                    short,
                    weak,
                    cast,
                })
            })
            .collect()
    }

    /// Исход заказа работниками `hands` из отряда в `crew` котов — сложность,
    /// сила и сам `outcome` (инвариант 14). Одно на прогноз полевого приказа и
    /// на добычу брошенной работы.
    fn field_outcome(
        &mut self,
        rule: &MissionRule,
        spot: Option<Hex>,
        hands: &[Entity],
        crew: usize,
    ) -> (i32, i32, crate::missions::Outcome) {
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let skill_rules = self.world.resource::<SkillRules>();
        let items = self.world.resource::<ItemRules>();
        let forces: Vec<i32> = hands
            .iter()
            .map(|&e| {
                1 + raid.map_or(0, |s| level_of(skill_rules, self.world.get::<Skills>(e), s))
                    + items.force_of_gear(self.world.get::<Gear>(e))
            })
            .collect();
        let guide = self.guide_step_of(hands);
        let extra = spot_danger(
            self.world.resource::<BlightRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            spot,
        );
        let danger = crew_danger(rule, extra, guide, crew);
        let force = crew_force(rule, forces.iter().copied());
        (danger, force, outcome(danger, force))
    }

    /// Бросить начатую работу по приказу игрока (§12.545, §12.546): репутация
    /// — одним `Quit::settle`, что и у автоповорота; собранное уже в рюкзаках
    /// (§12.548). Не работали или заказ доли не даёт — ничего.
    fn quit_field(&mut self, mission_e: Entity) {
        let Some(quit) = self.field_quit(mission_e) else {
            return;
        };
        let factions = self.world.resource::<FactionRules>().clone();
        let Some(rule) = self
            .world
            .resource::<MissionRules>()
            .0
            .get(quit.def)
            .cloned()
        else {
            return;
        };
        self.world
            .resource_scope(|world, mut reserves: Mut<Reserves>| {
                let mut standing = world.resource_mut::<Standing>();
                quit.settle(&rule, &mut reserves, &mut standing, &factions);
            });
    }

    /// Что отряд уже собрал на нынешнем заказе (§12.548).
    #[cfg(test)]
    pub(crate) fn field_kept(&mut self, mission_e: Entity) -> Vec<(usize, i32)> {
        self.world
            .get::<Mission>(mission_e)
            .expect("вылазка")
            .got
            .clone()
    }

    /// Чем кончится отзыв с работы прямо сейчас — `quit_work` по тем, кто
    /// работает. `None` — не работает или заказ доли не даёт.
    pub(crate) fn field_quit(&mut self, mission_e: Entity) -> Option<crate::missions::Quit> {
        let m = self.world.get::<Mission>(mission_e)?;
        let (def, spot, field) = (m.def, m.spot, m.field.clone());
        let rule = self.rule_at(def, spot)?;
        if !rule.partial || !field.working() {
            return None;
        }
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let hands: Vec<Entity> = cats
            .iter()
            .copied()
            .filter(|&e| {
                let id = self.world.get::<UnitId>(e);
                let m = self.world.get::<Mission>(mission_e);
                id.zip(m).is_some_and(|(id, m)| m.works(&id.0))
            })
            .collect();
        let (.., out) = self.field_outcome(&rule, spot, &hands, cats.len());
        let m = self.world.get::<Mission>(mission_e)?;
        let rule = self.mission_order(m, &rule, cats.len());
        crate::missions::quit_work(m, &field, &rule, out, true)
    }

    /// Полевой отряд в снимке (§12.498): состояние, запас хода и ворота по
    /// каждому заказу — тем же `field_gate`, что примет приказ (инвариант 14).
    pub(super) fn field_snap(&mut self, mission_e: Entity) -> Option<FieldSnap> {
        let field = self.field_of(mission_e).ok()?;
        // Отряд с приказом «выполни и вернись» штаб показывает вылазкой.
        // Ещё не вышедший — тоже.
        let live = !field.back && !self.at_home(mission_e);
        let work = self
            .world
            .get::<Mission>(mission_e)
            .map_or(0, crate::missions::field_done);
        let pace = self.mission_pace(mission_e);
        let home = self.world.resource::<SiteRules>().1;
        let reserve = {
            let cats = self.field_stamina(mission_e);
            let needs = self.world.resource::<NeedRules>();
            let hurts = self.world.resource::<HealthRules>();
            cats.into_iter()
                .map(|c| crate::missions::field_reserve(needs, hurts, c))
                .min()
                .unwrap_or(0)
        };
        let orders = self.field_orders(mission_e, &field);
        let quit = self.field_quit(mission_e).unwrap_or_default();
        let way = field_ticks(&self.world.resource::<SiteRules>().2, pace, &field, home, 0);
        let boost = self.trip_boost(mission_e);
        Some(FieldSnap {
            live,
            goal: field.goal.tag().to_string(),
            work,
            carried: field.carried.clone(),
            quit_patron: quit.patron,
            turned: field.turned,
            camp: field.camp,
            reserve,
            home: crate::missions::linked_span(way, way, boost),
            orders,
        })
    }
}
