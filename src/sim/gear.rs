//! Снаряжение и пояс: приписка и раздача запаса (§12.268, §12.499).

use super::Sim;
use crate::components::*;
use crate::gear::OutfitPlan;
use crate::save::note;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Тропы и прибор сбора у этих котов (§12.256) — тем же `crew_traits`,
    /// каким `run_missions` заморозит их на уходе.
    /// Что будет на коте, когда он доберёт приписанное (§12.293), — в форме
    /// `Gear`, чтобы прогноз «станет» шёл **теми же** выражениями, что и прогноз
    /// по надетому (инвариант 14): `force_of_gear`, `crew_traits`, `outcome`.
    /// Износ здесь не важен — прогноз его не читает.
    pub(super) fn gear_as_planned(&self, e: Entity, plan: &OutfitPlan) -> Option<Gear> {
        // Только то, что коту **достанется** (§12.293): приписанное, на которое
        // не хватило запаса, «станет» не обещает.
        let planned = crate::gear::planned_gear(
            self.world.resource::<ItemRules>(),
            self.world.get::<Gear>(e),
            plan.coming(e),
        );
        (!planned.is_empty()).then_some(Gear(planned))
    }

    /// Надетое или будущее (§12.293): одна развилка на все прогнозы узла.
    pub(super) fn gear_for(&self, e: Entity, plan: Option<&OutfitPlan>) -> Option<Gear> {
        match plan {
            Some(plan) => self.gear_as_planned(e, plan),
            None => self.world.get::<Gear>(e).cloned(),
        }
    }

    /// Раздача свободного запаса по приписанным (§12.293) — `gear::OutfitPlan`
    /// по тем же данным, что видит `assign_equip`. Считается один раз на снимок.
    pub(crate) fn outfit_plan(&mut self) -> OutfitPlan {
        let spare = self.spare();
        self.outfit_plan_with(&spare)
    }

    /// Свободный запас для одевания и рюкзака (§12.293, §12.499) — по тем же
    /// данным, что видит `assign_equip`.
    fn spare(&mut self) -> crate::gear::Spare {
        {
            let mut stacks = self.world.query::<&Stack>();
            let mut deals = self.world.query::<&Deal>();
            let mut paws = self.world.query::<(&Haul, &Carrying)>();
            let mut topics = self.world.query::<&Research>();
            let booked = crate::trade::booked(deals.iter(&self.world), paws.iter(&self.world));
            let rules = self.world.resource::<ResearchRules>();
            crate::gear::Spare::new(
                self.world.resource::<ItemRules>().0.len(),
                stacks.iter(&self.world),
                &booked,
                topics
                    .iter(&self.world)
                    .flat_map(|t| topic_missing(rules, t))
                    .collect::<Vec<_>>()
                    .into_iter(),
                paws.iter(&self.world)
                    .filter(|(h, _)| matches!(h.to, HaulTo::Lab(_)))
                    .map(|(_, c)| (c.item, c.count)),
            )
        }
    }

    fn outfit_plan_with(&mut self, spare: &crate::gear::Spare) -> OutfitPlan {
        let mut q = self.world.query_filtered::<(
            Entity,
            &UnitId,
            Option<&Gear>,
            &Outfit,
            Option<&Skills>,
            Option<&Carrying>,
            Option<&Haul>,
        ), Without<Away>>();
        let cats: Vec<crate::gear::Wanting> = q
            .iter(&self.world)
            .map(
                |(cat, id, gear, outfit, skills, load, haul)| crate::gear::Wanting {
                    cat,
                    id: &id.0,
                    gear,
                    outfit: &outfit.0,
                    skills,
                    own_load: load
                        .filter(|_| crate::gear::own_load(haul))
                        .map(|c| (c.item, c.count)),
                },
            )
            .collect();
        OutfitPlan::new(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<SkillRules>(),
            spare,
            cats,
        )
    }

    /// Рюкзаки котов для снимка (§12.499): `(id, приписка по ячейкам,
    /// содержимое, чего не добрать)`. Свободный запас раздаётся по `id` — тем
    /// же порядком, каким `assign_equip` шлёт котов, — по `gear::kit_missing`.
    pub(super) fn kit_plan(
        &mut self,
    ) -> Vec<(
        String,
        Vec<(i32, i32)>,
        Vec<(usize, i32)>,
        Vec<(usize, i32)>,
    )> {
        let spare = self.spare();
        let slots = self.world.resource::<FieldRules>().pack;
        let mut q = self
            .world
            .query::<(&UnitId, Option<&Kit>, Option<&Pack>, Option<&Away>)>();
        let mut cats: Vec<(String, Option<Kit>, Option<Pack>, bool)> = q
            .iter(&self.world)
            .filter(|(_, k, p, _)| k.is_some() || p.is_some())
            .map(|(id, k, p, away)| (id.0.clone(), k.cloned(), p.cloned(), away.is_some()))
            .collect();
        cats.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        let mut left: Vec<i32> = (0..items.0.len()).map(|i| spare.count(i)).collect();
        cats.into_iter()
            .map(|(id, kit, pack, away)| {
                let mut short = Vec::new();
                // Ушедшему добрать нечего — он в поле; предупреждать не о чем.
                if !away {
                    for (item, n) in
                        crate::gear::kit_missing(items, techs, kit.as_ref(), pack.as_ref())
                    {
                        let got = left.get(item).copied().unwrap_or(0).min(n);
                        if let Some(l) = left.get_mut(item) {
                            *l -= got;
                        }
                        if n > got {
                            short.push((item, n - got));
                        }
                    }
                }
                let mut slots_out: Vec<(i32, i32)> = kit
                    .map(|k| {
                        k.0.iter()
                            .map(|&(i, n)| match n > 0 {
                                true => (i as i32, n),
                                false => (-1, 0),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                slots_out.resize(slots, (-1, 0));
                (id, slots_out, pack.map(|p| p.0).unwrap_or_default(), short)
            })
            .collect()
    }

    /// Сколько штук предмета база обязана придержать под приписки снаряжения
    /// (§12.115, §12.268): по одной на каждого кота **на базе**, кому вещь
    /// приписана, а надета ещё нет.
    ///
    /// Ушедших не считаем: они уже одеты или уже нет, и склад им сейчас не
    /// поможет (§12.22). Считается по `Gear`, то есть по надетому, — везомое к
    /// коту в счёт не идёт, и это осознанный перебор в пользу отряда: лишняя
    /// придержанная штука дешевле голого бойца.
    pub(super) fn unequipped_need(&mut self, item: usize) -> i32 {
        let mut cats = self
            .world
            .query_filtered::<(&Outfit, Option<&Gear>), (With<UnitId>, Without<Away>)>();
        cats.iter(&self.world)
            .filter(|(outfit, gear)| outfit.0.contains(&item) && !gear.is_some_and(|g| g.has(item)))
            .count() as i32
    }

    /// Приписать коту вещь или снять приписку (§12.268): «этот кот носит
    /// комбинезон». Приписка — конфигурация, а не задача: за вещью кот сходит
    /// сам (`assign_equip`), а потерянную провалом или износом доберёт снова.
    ///
    /// **Снятие роняет надетое кучей под ноги** тем же вызовом — как заявка на
    /// вылазку роняет ношу (инвариант 8); дальше её увозит уборка. Личную вещь
    /// (§12.256) не снимает и не приписывает ничто: ворота одни на фасад и снимок
    /// (`gear::outfit_gate`).
    ///
    /// Вернёт false, если кота нет или ворота закрыты.
    pub fn set_outfit(&mut self, unit_id: &str, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("set_outfit {unit_id} {item} {on}"));
        let Some(cat_e) = self.unit(unit_id) else {
            return false;
        };
        if item >= self.world.resource::<ItemRules>().0.len() {
            return false;
        }
        let gate = crate::gear::outfit_gate(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<Seen>(),
            self.world.resource::<SkillRules>(),
            item,
            on,
            self.world.get::<Away>(cat_e).is_some(),
            self.world.get::<Gear>(cat_e),
            self.world.get::<Skills>(cat_e),
            &self.belt_of(cat_e),
        );
        if !gate.is_empty() {
            return false;
        }
        if !on {
            self.unoutfit(cat_e, item);
            return true;
        }
        // В слоте одна вещь (§12.293): новая приписка заменяет прежнюю — и
        // приписку, и надетое (оно ляжет под ноги). Отказывать было бы хуже:
        // игрок выбрал вещь в слот, и «сперва снимите старую» — второй клик
        // без второго решения.
        let rivals: Vec<usize> = {
            let items = self.world.resource::<ItemRules>();
            let outfit = self.world.get::<Outfit>(cat_e);
            let gear = self.world.get::<Gear>(cat_e);
            outfit
                .into_iter()
                .flat_map(|o| o.0.iter().copied())
                .chain(gear.into_iter().flat_map(|g| g.items()))
                .filter(|&i| items.same_slot(i, item))
                .collect()
        };
        for rival in rivals {
            self.unoutfit(cat_e, rival);
        }
        let mut outfit = self.world.get::<Outfit>(cat_e).cloned().unwrap_or_default();
        if !outfit.0.contains(&item) {
            outfit.0.push(item);
            self.world.entity_mut(cat_e).insert(outfit);
        }
        true
    }

    /// Положить в ячейку пояса (§12.499, §12.660): `item` и сколько штук (не больше
    /// `pack` предмета). Отрицательный `item` или ноль штук — очистить ячейку.
    /// **Приписка, а не выдача**, как `set_outfit` (§12.268): за вещами кот
    /// сходит сам, потраченное в поле доберёт, вернувшись. Лишнее на поясе —
    /// под ноги. Ворота — `gear::kit_gate`; ячейку, где висит прибор, припасы не занимают.
    pub fn set_kit(&mut self, unit_id: &str, slot: usize, item: i32, count: i32) -> bool {
        note(
            &mut self.world,
            format!("set_kit {unit_id} {slot} {item} {count}"),
        );
        let Some(cat_e) = self.unit(unit_id) else {
            return false;
        };
        let slots = self.world.resource::<FieldRules>().pack;
        if slot >= slots {
            return false;
        }
        let on = item >= 0 && count > 0;
        let item = item.max(0) as usize;
        if on && item >= self.world.resource::<ItemRules>().0.len() {
            return false;
        }
        let gate = crate::gear::kit_gate(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<Seen>(),
            item,
            on,
            self.world.get::<Away>(cat_e).is_some(),
        );
        if !gate.is_empty() || (on && self.belt_of(cat_e).tool_at(slot).is_some()) {
            return false;
        }
        let mut kit = self.world.get::<Kit>(cat_e).cloned().unwrap_or_default();
        kit.0.resize(slots, (0, 0));
        kit.0[slot] = match on {
            true => (
                item,
                count.min(self.world.resource::<ItemRules>().pack_of(item)),
            ),
            false => (0, 0),
        };
        // Идущий добирать рюкзак — переберёт заново по новой приписке.
        if self
            .world
            .get::<Equipping>(cat_e)
            .is_some_and(|j| j.pack > 0)
        {
            self.world
                .entity_mut(cat_e)
                .remove::<(Equipping, Path, Stride)>();
        }
        // Лишнее в рюкзаке — под ноги, со своим состоянием (§12.317).
        let extra: Vec<(usize, i32)> = self
            .world
            .get::<Pack>(cat_e)
            .map(|p| {
                p.0.iter()
                    .map(|&(i, n)| (i, n - kit.want(i)))
                    .filter(|&(_, n)| n > 0)
                    .collect()
            })
            .unwrap_or_default();
        if !extra.is_empty() {
            let mut pack = self.world.get::<Pack>(cat_e).cloned().unwrap_or_default();
            for &(i, n) in &extra {
                pack.take(i, n);
            }
            match pack.0.is_empty() {
                true => self.world.entity_mut(cat_e).remove::<Pack>(),
                false => self.world.entity_mut(cat_e).insert(pack),
            };
            let at = self.world.get::<Position>(cat_e).map(|p| (p.x, p.y));
            if let Some((x, y)) = at {
                for (i, n) in extra {
                    self.drop_stack(x, y, i, n, Some(Place::Packed(cat_e)));
                }
            }
        }
        match kit.0.iter().all(|&(_, n)| n <= 0) {
            true => self.world.entity_mut(cat_e).remove::<Kit>(),
            false => self.world.entity_mut(cat_e).insert(kit),
        };
        true
    }

    /// Пояс кота (§12.660) — тем же выражением, что в снимке.
    pub(crate) fn belt_of(&self, cat: Entity) -> crate::gear::Belt {
        crate::gear::Belt::of(
            self.world.resource::<ItemRules>(),
            self.world.resource::<FieldRules>().pack,
            self.world.get::<Gear>(cat),
            self.world.get::<Outfit>(cat),
            self.world.get::<Kit>(cat),
        )
    }

    /// Снять приписку вещи (§12.268): идущий за ней больше не идёт, надетое —
    /// под ноги. Повторный вызов ничего не делает.
    fn unoutfit(&mut self, cat_e: Entity, item: usize) {
        let mut outfit = self.world.get::<Outfit>(cat_e).cloned().unwrap_or_default();
        outfit.0.retain(|&i| i != item);
        match outfit.0.is_empty() {
            true => self.world.entity_mut(cat_e).remove::<Outfit>(),
            false => self.world.entity_mut(cat_e).insert(outfit),
        };
        // Идущий за этой вещью — больше не идёт.
        if self
            .world
            .get::<Equipping>(cat_e)
            .is_some_and(|j| j.item == item)
        {
            self.world
                .entity_mut(cat_e)
                .remove::<(Equipping, Path, Stride)>();
        }
        // Надетое — под ноги.
        let worn = self.world.get::<Gear>(cat_e).map(|g| g.0.clone());
        if let Some(worn) = worn
            && worn.contains(&item)
        {
            let kept: Vec<usize> = worn.into_iter().filter(|&w| w != item).collect();
            match kept.is_empty() {
                true => self.world.entity_mut(cat_e).remove::<Gear>(),
                false => self.world.entity_mut(cat_e).insert(Gear(kept)),
            };
            let at = self.world.get::<Position>(cat_e).map(|p| (p.x, p.y));
            if let Some((x, y)) = at {
                // Снятая вещь ложится со своей прочностью (§12.317): это и
                // закрывает лазейку §12.268 «снять и надеть».
                self.drop_stack(x, y, item, 1, Some(Place::Worn(cat_e)));
                self.empty_pockets(cat_e, (x, y));
            }
        }
    }

    /// Высыпать под ноги то, что без снятой вещи не влезает (§12.656). В лапах остаётся
    /// полная ноша, и ходка продолжается; выпавшее увезёт обычная раздача.
    fn empty_pockets(&mut self, cat_e: Entity, (x, y): (i32, i32)) {
        let cap = self.world.resource::<ItemRules>().load_of(
            self.world.get::<Carry>(cat_e),
            self.world.get::<Gear>(cat_e),
        );
        let (Some(cap), Some(mut load)) = (cap, self.world.get_mut::<Carrying>(cat_e)) else {
            return;
        };
        let (item, extra) = (load.item, load.count - cap);
        if extra > 0 {
            load.count = cap;
            self.drop_stack(x, y, item, extra, Some(Place::Paws(cat_e)));
        }
    }
}
