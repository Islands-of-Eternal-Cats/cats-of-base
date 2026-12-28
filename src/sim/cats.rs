//! Коты базы: сборка кота, найм, находки, специализация (§12.24, §12.475).

use super::Sim;
use crate::components::*;
use crate::save::note;
use crate::seen::note_seen;
use crate::skills::xp_ceiling;
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Нанять кандидата `def` (индекс в палитре из `map_meta`).
    ///
    /// **Известность открывает, платят предметами** (§12.24). Одна шкала и
    /// ворота, и валюта была бы ловушкой: наняв кота, игрок обнаружил бы, что
    /// у него закрылась вылазка, — и прочитал бы это как поломку.
    ///
    /// Платит **склад**: то, что валяется на полу, ещё не сосчитано, а склад —
    /// учтённое имущество базы. Это третий смысл клетки с `capacity` после
    /// ёмкости и места назначения, и первая причина убираться не из аккуратности.
    ///
    /// Новичок появляется у шлюза: гараж — точка контакта базы с миром (§12.22).
    /// Вернёт false, если кандидата нет, известности не хватает, он уже нанят,
    /// на складе нет цены или на базе нет шлюза.
    pub fn hire(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("hire {def}"));
        let Some(rule) = self.world.resource::<RecruitRules>().0.get(def).cloned() else {
            return false;
        };
        if self.world.resource::<Fame>().0 < rule.requires {
            return false;
        }
        // Вторые ворота: кандидата присылают те, кто базе доверяет (§12.43).
        // Репутация при этом **не тратится** — она открывает, а платит склад:
        // найм это покупка, а не поступок, и списывать за него доверие значило
        // бы сделать репутацию валютой, то есть ловушку §12.24.
        if !self.world.resource::<Standing>().covers(&rule.needs) {
            return false;
        }
        // Нанят ли — спрашиваем у самого кота: список нанятых был бы вторым
        // источником правды, который однажды разойдётся с миром.
        let mut units = self.world.query::<&UnitId>();
        if units.iter(&self.world).any(|u| u.0 == rule.id) {
            return false;
        }

        // Первый шлюз по обходу карты — детерминированно (§11), и этого
        // достаточно: новичок просто приходит, отряда за ним нет.
        let Some(gate) = self.exit_cells_of().into_iter().next() else {
            return false; // шлюза нет — новичку неоткуда взяться
        };
        if !self.spend_from_storage(&rule.cost) {
            return false;
        }
        spawn_cat(
            &mut self.world,
            &rule.id,
            &rule.sprite,
            gate,
            &rule.perks,
            &rule.skills,
            &rule.stats,
            &rule.gear,
            rule.role,
        );
        // Новичок меняет память базы сразу (`Seen`, `Mastery`): найм идёт и на
        // паузе, а наблюдатель в цепочке ждал бы первого тика — и лаборатория,
        // которую открывает пришедший учёный, открылась бы только со снятием
        // паузы. Прогон тот же, что в `Sim::new`.
        let _ = self.world.run_system_once(note_seen);
        // Снаряжение новичка — вещи с полной прочностью (§12.317), тоже сразу.
        crate::things::reconcile_world(&mut self.world);
        // ⚠️ И лента — тем же движением: открытая на паузе постройка без
        // новости всплывала статьёй-модалом, а меткой «новое» в палитре — только
        // со снятием паузы, то есть два ответа на одно событие расходились.
        // Это не крючок по воротам: наблюдатель прогоняется целиком, как в тике.
        self.note_news();
        true
    }

    /// Специализация кота (§12.475): выбранная игроком (`Role`), а без выбора —
    /// по умолчанию: привязанный радист и умеющий «Связь» — радисты, боец
    /// отряда — без специализации.
    ///
    /// Умолчание действует, только когда «Связь» есть в рулсете: в синтетических
    /// схемах навыков нет, `may_operate` там правда у каждого, и умолчание
    /// сделало бы специалистами всех котов разом. Дежурный там по-прежнему
    /// каждый (`on_call`) — как до §12.475.
    pub(crate) fn role_of(&self, cat: Entity) -> Spec {
        if let Some(r) = self.world.get::<Role>(cat) {
            return r.0;
        }
        let rules = self.world.resource::<SkillRules>();
        if rules.index_of(crate::skills::SKILL_RELAY).is_none() {
            return Spec::Free;
        }
        if self.world.get::<Posted>(cat).is_some_and(|p| !p.lent) {
            return Spec::Radio;
        }
        if self.world.get::<Enlisted>(cat).is_some() {
            return Spec::Free;
        }
        if crate::relay::may_operate(rules, self.world.get::<Skills>(cat)) {
            Spec::Radio
        } else {
            Spec::Free
        }
    }

    /// Специалист остаётся на базе, пока игрок его не выбрал (§12.475,
    /// §12.480, §12.484): автоматика без отряда (автоосмотр) его не уводит, а
    /// отметка на вылазку и зачисление в отряд — уводят, и роль сохраняется.
    pub(crate) fn is_specialist(&self, cat: Entity) -> bool {
        self.role_of(cat) != Spec::Free
    }

    /// Специализации, которые есть в этом рулсете (§12.475): те, чей домен в
    /// нём заведён, по порядку `Spec::ALL`. Одно выражение на `meta.roles` и
    /// порядок `EntitySnap::role_gates`.
    pub(crate) fn offered_roles(&self) -> Vec<Spec> {
        let rules = self.world.resource::<SkillRules>();
        Spec::ALL
            .into_iter()
            .filter(|r| r.skill().is_some_and(|k| rules.index_of(k).is_some()))
            .collect()
    }

    /// Можно ли сейчас дать коту специализацию (§12.475): пустая строка —
    /// можно; `away` — в заявке или вне базы (состав ушедшего не переигрывают);
    /// `lent` — держит связь вылазке, которая уже идёт (§12.479); `unskilled` —
    /// не умеет её домен. Первые двое закрывают и «без специализации»: кот в
    /// деле вылазки роль не меняет. Одно выражение на команду и снимок
    /// (`EntitySnap::role_gates`, `role_lock`).
    pub(crate) fn role_gate(&self, cat: Entity, spec: Spec) -> &'static str {
        if self.world.get::<Squad>(cat).is_some() || self.world.get::<Away>(cat).is_some() {
            return "away";
        }
        // Радист, взятый вылазкой (одолженный) или сидящий за рацией своего
        // отряда в поле: смена роли сняла бы связь посреди дела (§12.479).
        if let Some(p) = self.world.get::<Posted>(cat)
            && !p.picked
            && (p.lent || self.world.get::<OnDuty>(cat).is_some())
        {
            return "lent";
        }
        if spec == Spec::Free {
            return "";
        }
        if !crate::roles::may_hold(
            self.world.resource::<SkillRules>(),
            self.world.get::<Skills>(cat),
            spec,
        ) {
            return "unskilled";
        }
        ""
    }

    /// Выбрать коту специализацию (§12.475): `""` — без специализации,
    /// `radio` — радист, `science` — учёный.
    ///
    /// Состав отряда роль не трогает (§12.484): отряд — выбор игрока, и он
    /// сильнее роли. Учёный и «без специализации» снимают
    /// привязку радиста к столу вместе с дежурством; одолженного дежурного с
    /// идущей вылазки не снимают — связь ей уже обещана, кот вернётся домой
    /// обычным путём (как прежнее «снять с дежурства», §12.468). Радист
    /// привязку сохраняет: привязанный и есть радист.
    ///
    /// Ворота — `role_gate`; «без специализации» ворот не имеет, как снятие
    /// правил (§12.93). Вернёт false, если кота нет, ключ чужой или ворота
    /// закрыты.
    pub fn set_role(&mut self, unit_id: &str, role: &str) -> bool {
        note(&mut self.world, format!("set_role {unit_id} {role}"));
        let Some(spec) = Spec::from_key(role) else {
            return false;
        };
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        if !self.role_gate(cat_e, spec).is_empty() {
            return false;
        }
        let pinned = self.world.get::<Posted>(cat_e).is_some_and(|p| !p.lent);
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        // Состав роль не трогает (§12.484): боец отряда с ролью остаётся
        // бойцом, а роль говорит, что он делает, когда его не выбрали.
        let mut cat = self.world.entity_mut(cat_e);
        if spec != Spec::Radio && pinned {
            cat.remove::<Posted>();
            if on_duty {
                cat.remove::<(OnDuty, Path, Stride)>();
            }
        }
        cat.insert(Role(spec));
        true
    }

    /// Привести котов-находок (§12.367): заказ, на котором кот ждёт, выполнен
    /// (журнал `Raids`) и отряд по нему вернулся — кот встаёт у первого шлюза,
    /// как новичок из найма. «Уже пришёл» спрашивается у самого кота в мире
    /// (инвариант 21), поэтому своего журнала и поля в снимке нет.
    pub(super) fn spawn_found(&mut self) {
        // Схемы тестов (`sim_from`) правил находок не заводят — значит, их нет.
        let found = self
            .world
            .get_resource::<FoundRules>()
            .map(|f| f.0.clone())
            .unwrap_or_default();
        if found.is_empty() {
            return;
        }
        let mut came = false;
        for cat in found {
            if !self.world.resource::<Raids>().0.contains(&cat.mission) {
                continue;
            }
            let (here, out) = {
                let mut units = self.world.query::<&UnitId>();
                let here = units.iter(&self.world).any(|u| u.0 == cat.id);
                let mut missions = self.world.query::<&Mission>();
                let out = missions.iter(&self.world).any(|m| m.def == cat.mission);
                (here, out)
            };
            if here || out {
                continue;
            }
            let Some(gate) = self.exit_cells_of().into_iter().next() else {
                continue;
            };
            spawn_cat(
                &mut self.world,
                &cat.id,
                &cat.sprite,
                gate,
                &cat.perks,
                &[],
                &cat.stats,
                &cat.gear,
                None,
            );
            came = true;
        }
        if came {
            // Тем же путём, что найм: память базы и вещи — сразу.
            let _ = self.world.run_system_once(note_seen);
            crate::things::reconcile_world(&mut self.world);
        }
    }
}

/// Собрать кота по правилам рулсета.
///
/// Одно место на стартовую тройку и на любого новичка с найма (§12.24): иначе
/// нанятый однажды приедет с лапами другого размера или без бодрости, и понять
/// это можно будет только по странному поведению.
///
/// Перк превращается в числа здесь, один раз: расти ему всё равно некуда
/// (§12.17). Опыт — стартовый багаж кандидата, у стартовой тройки он пуст.
pub(crate) fn spawn_cat(
    world: &mut World,
    id: &str,
    sprite: &str,
    at: (i32, i32),
    perks: &[String],
    skills: &[(usize, i32)],
    stats: &[(usize, i32)],
    gear: &[usize],
    role: Option<Spec>,
) -> Entity {
    let carry = world.resource::<UnitRules>().carry;
    let energy_max = world.resource::<NeedRules>().max;
    let fed_max = world.resource::<FoodRules>().max;
    let health_max = world.resource::<HealthRules>().max;
    // Врождённое собирается первым: потолок стартового опыта зависит от него
    // (§12.42), а не наоборот.
    let born = {
        let mut born = Stats::default();
        for &(stat, value) in stats {
            born.set(stat, value);
        }
        born
    };
    let caps: Vec<(usize, i32)> = {
        let rules = world.resource::<SkillRules>();
        skills
            .iter()
            .map(|&(s, _)| (s, xp_ceiling(rules, Some(&born), s)))
            .collect()
    };

    let paws = world.resource::<PerkRules>().carry_of(perks);
    // Дело заводится здесь и только здесь — по тому же доводу, по которому
    // здесь же собирается сам кот (инвариант 21): второе место сборки дало бы
    // кота без дела, а заметить это можно было бы только по пустой карточке.
    let joined = world.resource::<SimTime>().tick;
    let mut cat = world.spawn((
        UnitId(id.to_string()),
        Renderable {
            sprite: sprite.to_string(),
        },
        Position { x: at.0, y: at.1 },
        Perks(perks.to_vec()),
        Record {
            joined,
            ..Default::default()
        },
    ));
    // Ни одного параметра — компоненты тоже нет: так живут коты из ASCII-схем,
    // в мире которых палитры параметров не существует. А вот нулевое значение
    // — это уже свойство кота, и оно видно в карточке (§12.42).
    if !born.0.is_empty() {
        cat.insert(born);
    }
    if carry > 0 {
        cat.insert(Carry(carry * paws));
    }
    if energy_max > 0 {
        cat.insert(Energy(energy_max));
    }
    // Новичок приходит сытым, как и бодрым: голодать он начнёт на общих
    // основаниях, а не с порога (§12.36).
    if fed_max > 0 {
        cat.insert(Fed(fed_max));
    }
    // И целым: раны приходят только из поля, а нанятый в поле ещё не был
    // (§12.37).
    if health_max > 0 {
        cat.insert(Health(health_max));
    }
    if !skills.is_empty() {
        let mut xp = Skills::default();
        for (&(skill, amount), &(_, cap)) in skills.iter().zip(&caps) {
            xp.add_xp(skill, amount, cap.max(amount));
        }
        cat.insert(xp);
    }
    // С чем кот пришёл (§12.256): личная вещь другого пути в мир не имеет — ни
    // кучей, ни рецептом, — поэтому надевается прямо здесь, в единственном
    // месте сборки (инвариант 21).
    //
    // Неличная вещь заодно становится припиской (§12.268): пришёл в комбинезоне
    // и потерял его — сходит за новым. Личная в приписку не идёт никогда.
    if !gear.is_empty() {
        // Сами вещи с полной прочностью родит сверка (§12.317): здесь
        // только счёт — что надето.
        let (worn, outfit): (Vec<usize>, Vec<usize>) = {
            let items = cat.world().resource::<ItemRules>();
            (
                gear.to_vec(),
                gear.iter()
                    .copied()
                    .filter(|&i| !items.personal(i))
                    .collect(),
            )
        };
        cat.insert(Gear(worn));
        if !outfit.is_empty() {
            cat.insert(Outfit(outfit));
        }
    }
    // Специализация, с которой кот приходит (§12.478): тот же выбор, что
    // делает игрок слотом, только поставленный контентом.
    if let Some(spec) = role {
        cat.insert(Role(spec));
    }
    cat.id()
}
