//! Снаряжение и пояс: приписка и раздача запаса (§12.268, §12.499).

use super::Sim;
use crate::components::*;
use crate::gear::OutfitPlan;
use crate::save::note;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

/// Припасы кота в снимке: приписка по ячейкам (пустая — `(-1, 0)`), что при нём и чего
/// не добрать.
pub(crate) struct KitLine {
    pub(crate) id: String,
    pub(crate) belt: Vec<(i32, i32)>,
    pub(crate) bag: Vec<(i32, i32)>,
    pub(crate) has: Vec<(usize, i32)>,
    pub(crate) short: Vec<(usize, i32)>,
}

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

    /// Припасы котов для снимка (§12.499). Свободный запас раздаётся по `id` — тем
    /// же порядком, каким `assign_equip` шлёт котов, — по `gear::kit_missing`.
    pub(crate) fn kit_plan(&mut self) -> Vec<KitLine> {
        let spare = self.spare();
        let cells = self.world.resource::<FieldRules>().pack;
        let mut q = self.world.query::<(Entity, &UnitId)>();
        let mut cats: Vec<(String, Entity)> = q
            .iter(&self.world)
            .map(|(e, id)| (id.0.clone(), e))
            .collect();
        cats.sort_unstable();
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        let mut left: Vec<i32> = (0..items.0.len()).map(|i| spare.count(i)).collect();
        cats.into_iter()
            .map(|(id, cat)| {
                let kit = self.world.get::<Kit>(cat);
                let pack = self.world.get::<Pack>(cat);
                let room = self.bag_told(cat);
                let mut short = Vec::new();
                // Ушедшему добрать нечего — он в поле; предупреждать не о чем.
                if self.world.get::<Away>(cat).is_none() {
                    for (item, n) in crate::gear::kit_missing(items, techs, kit, pack, room) {
                        let got = left.get(item).copied().unwrap_or(0).min(n);
                        if let Some(l) = left.get_mut(item) {
                            *l -= got;
                        }
                        if n > got {
                            short.push((item, n - got));
                        }
                    }
                }
                let told = |cells: Option<&Vec<(usize, i32)>>, len: usize| {
                    (0..len)
                        .map(|k| match cells.and_then(|c| c.get(k)) {
                            Some(&(i, n)) if n > 0 => (i as i32, n),
                            _ => (-1, 0),
                        })
                        .collect()
                };
                KitLine {
                    id,
                    belt: told(kit.map(|k| &k.belt), cells),
                    bag: told(kit.map(|k| &k.bag), room as usize),
                    has: pack.map(|p| p.0.clone()).unwrap_or_default(),
                    short,
                }
            })
            .collect()
    }

    /// Мест в рюкзаке, который на коте есть или **приписан** (§12.665): припасы в него
    /// назначают, не дожидаясь, пока кот за рюкзаком сходит.
    pub(crate) fn bag_told(&self, cat: Entity) -> i32 {
        let items = self.world.resource::<ItemRules>();
        let told = self.world.get::<Outfit>(cat).map_or(&[][..], |o| &o.0[..]);
        let worn = self.world.get::<Gear>(cat);
        items.bag_room(crate::gear::planned_gear(items, worn, told))
    }

    /// Кот глазами счёта ноши (`ItemRules::load_of`).
    pub(crate) fn bearer(&self, cat: Entity) -> Bearer<'_> {
        let w = &self.world;
        Bearer {
            carry: w.get(cat),
            gear: w.get(cat),
            kit: w.get(cat),
            pack: w.get(cat),
            away: w.get::<Away>(cat).is_some(),
        }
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

    /// Назначить припасы в ячейку (§12.499, §12.660): сперва номера пояса, за ними —
    /// места рюкзака (§12.665). На пояс — не больше `pack` предмета в ячейку, в рюкзак —
    /// одна штука на место. Отрицательный `item` или ноль штук — очистить ячейку.
    /// **Приписка, а не выдача**, как `set_outfit` (§12.268): за вещами кот
    /// сходит сам, потраченное в поле доберёт, вернувшись. Лишнее — под ноги.
    /// Ворота — `gear::kit_gate`; ячейку, где висит прибор, припасы не занимают.
    pub fn set_kit(&mut self, unit_id: &str, slot: usize, item: i32, count: i32) -> bool {
        note(
            &mut self.world,
            format!("set_kit {unit_id} {slot} {item} {count}"),
        );
        let Some(cat_e) = self.unit(unit_id) else {
            return false;
        };
        let belt = self.world.resource::<FieldRules>().pack;
        if slot >= belt + self.bag_told(cat_e) as usize {
            return false;
        }
        let bag = slot >= belt;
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
            bag,
        );
        if !gate.is_empty() || (on && self.belt_of(cat_e).tool_at(slot).is_some()) {
            return false;
        }
        let mut kit = self.world.get::<Kit>(cat_e).cloned().unwrap_or_default();
        let (cells, at, most) = match bag {
            true => (&mut kit.bag, slot - belt, 1),
            false => {
                let most = self.world.resource::<ItemRules>().pack_of(item);
                (&mut kit.belt, slot, most)
            }
        };
        cells.resize(cells.len().max(at + 1), (0, 0));
        cells[at] = match on {
            true => (item, count.min(most)),
            false => (0, 0),
        };
        let empty = kit.cells(i32::MAX).next().is_none();
        match empty {
            true => self.world.entity_mut(cat_e).remove::<Kit>(),
            false => self.world.entity_mut(cat_e).insert(kit),
        };
        self.shed_pack(cat_e);
        // Под припасы отвели место, где лежал груз.
        if let Some(at) = self.world.get::<Position>(cat_e).map(|p| (p.x, p.y)) {
            self.empty_pockets(cat_e, at);
        }
        true
    }

    /// Припасы сверх приписки или без рюкзака, в котором лежали, — под ноги, со своим
    /// состоянием (§12.317). Идущий их добирать переберёт заново.
    fn shed_pack(&mut self, cat_e: Entity) {
        if self
            .world
            .get::<Equipping>(cat_e)
            .is_some_and(|j| j.pack > 0)
        {
            self.world
                .entity_mut(cat_e)
                .remove::<(Equipping, Path, Stride)>();
        }
        let Some(mut pack) = self.world.get::<Pack>(cat_e).cloned() else {
            return;
        };
        let worn = self.world.get::<Gear>(cat_e);
        let room =
            (self.world.resource::<ItemRules>()).bag_room(worn.into_iter().flat_map(|g| g.items()));
        let kit = self.world.get::<Kit>(cat_e);
        let extra: Vec<(usize, i32)> = (pack.0.iter())
            .map(|&(i, n)| (i, n - kit.map_or(0, |k| k.want(i, room))))
            .filter(|&(_, n)| n > 0)
            .collect();
        let at = self.world.get::<Position>(cat_e).map(|p| (p.x, p.y));
        let (false, Some((x, y))) = (extra.is_empty(), at) else {
            return;
        };
        for &(i, n) in &extra {
            pack.take(i, n);
        }
        match pack.0.is_empty() {
            true => self.world.entity_mut(cat_e).remove::<Pack>(),
            false => self.world.entity_mut(cat_e).insert(pack),
        };
        for (i, n) in extra {
            self.drop_stack(x, y, i, n, Some(Place::Packed(cat_e)));
        }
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
                self.shed_pack(cat_e);
                self.empty_pockets(cat_e, (x, y));
            }
        }
    }

    /// Высыпать под ноги то, что без снятой вещи не влезает (§12.656). В лапах остаётся
    /// полная ноша, и ходка продолжается; выпавшее увезёт обычная раздача.
    fn empty_pockets(&mut self, cat_e: Entity, (x, y): (i32, i32)) {
        let items = self.world.resource::<ItemRules>();
        let cap = items.load_of(self.bearer(cat_e));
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
