//! Состав: что умеет отряд вместе и кто из него работает (§12.522).

use bevy_ecs::prelude::*;

use crate::components::*;

use super::verdict::{crew_force, raid_danger};

/// Что в составе отряда меняет срок и добычу (§12.256): перк «Знание троп» и
/// прибор сбора образцов. Оба — свойство **отряда**, а не кота: тропы знает
/// один, а идут по ним все; образцы собирает один прибор, и второй сбор не
/// ускоряет. Потому и не складываются.
///
/// Считает его одно выражение — `crew_traits`, — и зовут его уход и прогноз
/// в панели (инвариант 14).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Crew {
    /// На сколько процентов короче дорога: лучший перк с `road` в отряде
    /// («Знание троп»). Ноль — троп не знает никто.
    pub(crate) road_cut: i32,
    /// На сколько процентов длиннее работа: прибор сбора (`collects` у
    /// предмета). Ноль — прибора нет.
    pub(crate) work_toll: i32,
    /// Возможности отряда (§12.260) — объединение `grants` по надетому, маской
    /// по палитре `abilities:`. Ими отряд проходит ворота заказа и приносит
    /// `collected`-добычу.
    pub(crate) abilities: u64,
    /// Какие возможности вешают именно приборы сбора (§12.261): их цена
    /// (`work_toll`) платится, только пока возможность в деле.
    pub(crate) toll_grants: u64,
    /// Сколько котов отряда несут прибор сбора и сколько их всего (§12.264):
    /// образцы делятся по лапам — укомплектован весь отряд, собран весь запас
    /// заказа, половина — половина. `paws == 0` — делить нечем, запас целиком.
    pub(crate) collectors: i32,
    pub(crate) paws: i32,
    /// В отряде есть прибор, собирающий весь запас (§12.266): доля — 100 %.
    pub(crate) sweep: bool,
    /// Сколько штук отряд унесёт (§12.650, `ItemRules::load_of`) — вместе с ждущими рядом.
    /// `None` — предела нет.
    pub(crate) load: Option<i32>,
    /// На сколько штук хватит бодрости (§12.682, `missions::stint`); `None` — не держит.
    /// Свойство отряда **на этом заказе**: ставит его `Sim::with_stint` или сбор.
    pub(crate) stint: Option<i32>,
}

impl Crew {
    /// Отряд, каким он выйдет **на этот заказ** (§12.261): возможность,
    /// ещё не освоенная базой (`after` у записи `abilities:`), в поле не
    /// работает — ни добычи, ни цены. Исключение — заказ, который её сам
    /// требует: вылазка-урок и есть то место, где база её осваивает.
    /// Ворота заказа (`covers`) и «чего не хватает» спрашивают **несомое**,
    /// а не это: прибор у Антенны есть и до методики.
    pub(crate) fn fielded(self, rule_abilities: u64, active: u64) -> Crew {
        let abilities = self.abilities & (active | rule_abilities);
        let paid = self.toll_grants == 0 || abilities & self.toll_grants != 0;
        Crew {
            abilities,
            work_toll: if paid { self.work_toll } else { 0 },
            ..self
        }
    }
}

impl Crew {
    /// Есть ли у отряда возможность `ability` (индекс палитры `abilities:`).
    pub(crate) fn has(&self, ability: usize) -> bool {
        ability < 64 && self.abilities & (1 << ability) != 0
    }

    /// Несёт ли отряд всё, что требует заказ (§12.260).
    pub(crate) fn covers(&self, need: u64) -> bool {
        self.abilities & need == need
    }
}

/// Свернуть отряд в `Crew` по перкам и надетому (§12.256). Одно выражение на
/// уход и на прогноз: разойдись они, и панель пообещала бы не тот срок.
///
/// Числа — контент (§12.256): `road` у перка и `collects` у предмета. Берётся
/// **максимум** по отряду: тропы знает лучший, прибор нужен один.
pub(crate) fn crew_traits<'a>(
    items: &ItemRules,
    perks_rules: &PerkRules,
    cats: impl IntoIterator<Item = (Option<&'a Perks>, Bearer<'a>)>,
) -> Crew {
    let mut crew = Crew::default();
    let mut load = Some(0);
    for (perks, who) in cats {
        let gear = who.gear;
        load = load.zip(items.load_of(who)).map(|(a, b)| a + b);
        crew.road_cut = crew.road_cut.max(perks_rules.road_of(perks));
        crew.work_toll = crew.work_toll.max(items.toll_of_gear(gear));
        crew.abilities |= items.grants_of_gear(gear);
        crew.toll_grants |= items.toll_grants_of_gear(gear);
        crew.paws += 1;
        crew.collectors += items.collects_any(gear) as i32;
        crew.sweep |= items.sweeps_any(gear);
    }
    // Пустой отряд — прогноз «никого не выбрали»: ноши у него нет.
    crew.load = load.filter(|_| crew.paws > 0);
    crew
}

/// Свёртка отряда на заказе (§12.522): приборы и возможности — у работников,
/// тропы — у любого, кто идёт: дорога у отряда общая. Несут тоже все (§12.650).
pub(crate) fn order_crew(workers: Crew, all: Crew) -> Crew {
    Crew {
        road_cut: all.road_cut,
        load: all.load,
        ..workers
    }
}

/// Кот глазами выбора работников (§12.522).
pub(crate) struct Hand {
    pub(crate) cat: Entity,
    pub(crate) id: String,
    /// Вклад в силу отряда — тот же, что в исходе.
    pub(crate) force: i32,
    /// Ступень проводника (`guide_of`).
    pub(crate) guide: i32,
    pub(crate) abilities: u64,
    pub(crate) collects: bool,
    /// Потянет ли дорогу и плату: 0 — сейчас, 1 — выспавшись, 2 — нет.
    pub(crate) tired: u8,
}

/// Кто встанет на заказ, если игрок не выбрал сам (§12.522): не больше
/// `limit` котов.
///
/// Порядок — от необходимого к полезному: носители возможностей, без которых
/// заказ не берут; приборы сбора, если заказ даёт образцы (`samples`); дальше
/// те, кто в силах, по убыванию силы. Проводник входит, только если с ним
/// отношение силы к опасности лучше, чем с последним по силе. Ничьи — по `id`
/// (§11).
pub(crate) fn pick_workers(
    rule: &MissionRule,
    samples: bool,
    limit: usize,
    mut hands: Vec<Hand>,
) -> Vec<Entity> {
    hands.sort_by(|a, b| {
        (a.tired, -a.force, -a.guide, &a.id).cmp(&(b.tired, -b.force, -b.guide, &b.id))
    });
    if hands.len() <= limit {
        return hands.iter().map(|h| h.cat).collect();
    }
    // Номера в `hands`; первые `fixed` — те, без кого заказ не взять.
    let mut picked: Vec<usize> = Vec::new();
    let mut lack = rule.abilities;
    for (i, h) in hands.iter().enumerate() {
        if picked.len() < limit && lack & h.abilities != 0 {
            lack &= !h.abilities;
            picked.push(i);
        }
    }
    for (i, h) in hands.iter().enumerate() {
        if samples && h.collects && picked.len() < limit && !picked.contains(&i) {
            picked.push(i);
        }
    }
    let fixed = picked.len();
    for i in 0..hands.len() {
        if picked.len() < limit && !picked.contains(&i) {
            picked.push(i);
        }
    }
    // Проводник — вместо последнего по силе, если исход с ним лучше: лучшая
    // ступень среди тех, кто в силах не хуже вытесняемого.
    let score = |set: &[usize]| {
        let force = crew_force(rule, set.iter().map(|&i| hands[i].force));
        let guide = set.iter().map(|&i| hands[i].guide).max().unwrap_or(0);
        (i64::from(force), i64::from(raid_danger(1000, guide)))
    };
    if picked.len() > fixed
        && let Some(&last) = picked.last()
        && let Some(guide) = (0..hands.len())
            .filter(|i| !picked.contains(i) && hands[*i].tired <= hands[last].tired)
            .min_by_key(|&i| (-hands[i].guide, i))
    {
        let mut other = picked.clone();
        other.pop();
        other.push(guide);
        let ((f0, d0), (f1, d1)) = (score(&picked), score(&other));
        if f1 * d0 > f0 * d1 {
            picked = other;
        }
    }
    picked.into_iter().map(|i| hands[i].cat).collect()
}
