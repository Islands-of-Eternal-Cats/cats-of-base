//! Запас хода: хватит ли бодрости и сытости, чем платят снаружи и кому сперва выспаться.

use bevy_ecs::prelude::*;

use crate::components::*;

use super::crew::Crew;
use super::run::{CrewQuery, Member, RaidRules};

/// Состояние кота, от которого зависит запас хода полевого отряда (§12.498).
/// `None` — шкалы в мире нет (синтетические схемы), и она ничего не держит.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Stamina {
    pub(crate) energy: Option<i32>,
    pub(crate) fed: Option<i32>,
    pub(crate) health: Option<i32>,
    /// Ставка бодрости на ходу — `tire_rate` при `Toil::Walking`.
    pub(crate) walk: i32,
    /// Ставка бодрости стоя — `tire_rate` при `Toil::Idle` (§12.509): по ней
    /// прогноз «Дойти сюда» считает, сколько отряд простоит на месте.
    pub(crate) idle: i32,
    /// Ставка сытости за тик (`FoodRules::rate`).
    pub(crate) hunger: i32,
    /// Сытость в рюкзаке (§12.499): сколько добавят пайки, съеденные на
    /// пороге `hungry`, — каждый не больше, чем влезет от порога до полной.
    pub(crate) meals: i32,
    /// Здоровье в рюкзаке (§12.499): аптечки разом.
    pub(crate) patch: i32,
    /// Спальник в рюкзаке (§12.499): скорость сна и потолок. `None` — нет.
    pub(crate) camp: Option<(i32, i32)>,
}

impl Stamina {
    /// Выбывает ли кот по ранам, даже с аптечками из рюкзака (§12.499).
    fn hurt(&self, hurts: &HealthRules) -> bool {
        hurts.max > 0 && self.health.is_some_and(|h| h + self.patch <= hurts.hurt)
    }
}

/// Чего коту не хватит на план полевого отряда (§12.498): пройти `walk`
/// тиков, пробыть снаружи `total` тиков и отработать плату заказа `toll`.
/// Пусто — хватит; иначе тег `hurt` · `tired` · `hungry`.
///
/// **Одно выражение на приказ, прогноз и автоповорот** (инвариант 14): штаб
/// спрашивает его про «дойти, сделать и вернуться», система — про «вернуться
/// отсюда», и разойдись они, отряд повернул бы домой с заказа, который штаб
/// разрешил. Бодрость меряется до `critical` (ниже — кот падает дома, §12.33),
/// сытость — до нуля: голод в поле не калечит, а жжёт бодрость (§12.36), и
/// пустой желудок отряд обязан принести домой, а не довести до него.
pub(crate) fn field_lack(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    total: i32,
    toll: i32,
) -> &'static str {
    field_gap(needs, hurts, cat, walk, total, toll).0
}

/// `field_lack` с недостачей: тег и сколько не хватает — бодрости у `tired`,
/// сытости у `hungry`, ноль у `hurt` и у пустого тега. Это **то же
/// выражение**, а не второе (инвариант 14): `field_lack` берёт из него тег, а
/// недостачу штаб пишет строкой в карточке заказа — кто из отряда не тянет и
/// насколько (§12.506).
pub(crate) fn field_gap(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    total: i32,
    toll: i32,
) -> (&'static str, i32) {
    if cat.hurt(hurts) {
        return ("hurt", 0);
    }
    // Спальник (§12.499) превращает нехватку бодрости во время: недостача
    // досыпается на привалах, и тики сна идут в счёт сытости.
    let mut sleep = 0;
    if needs.max > 0
        && let Some(e) = cat.energy
    {
        let short = cat.walk * walk + toll - (e - needs.critical);
        if short > 0 {
            match cat.camp {
                Some((rate, _)) => sleep = (short + rate - 1) / rate.max(1),
                None => return ("tired", short),
            }
        }
    }
    if let Some(f) = cat.fed {
        let short = (total + sleep).saturating_mul(cat.hunger) - (f + cat.meals);
        if short > 0 {
            return ("hungry", short);
        }
    }
    ("", 0)
}

/// Сколько бодрости коту не хватит на вылазку с базы (§12.514): пройти
/// `walk` тиков (туда и обратно) и отработать плату `toll` — **тем же
/// `field_gap`**, каким меряют полевой отряд, только от гекса Базы. Сытость не
/// меряется: её до ухода добирает еда (§12.370), раны — тоже: раненого отряд
/// ждёт и так. Ноль — хватит; иначе недостача в очках бодрости.
pub(crate) fn sortie_short(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    toll: i32,
) -> i32 {
    let cat = Stamina {
        fed: None,
        health: None,
        ..cat
    };
    match field_gap(needs, hurts, cat, walk, walk, toll) {
        ("tired", short) => short,
        _ => 0,
    }
}

/// Какую часть шкалы оставляют на сборы (§12.682): от лежанки до стола и до шлюза кот идёт
/// своими лапами. Без неё отряд, взявший ношу впритык, у шлюза снова шёл бы спать — и так
/// без конца.
const MUSTER_PART: i32 = 20;

/// Сколько бодрости кот может отдать работе (§12.682): за вычетом дороги `walk` туда и
/// обратно и порога `critical`. Дома (`home`) меряют от полной — кому не хватит, тот
/// сперва выспится, — снаружи от нынешней. `None` — бодрость не держит: шкалы нет или с
/// котом спальник.
pub(crate) fn spare(needs: &NeedRules, cat: &Stamina, walk: i32, home: bool) -> Option<i32> {
    let now = cat.energy.filter(|_| needs.max > 0 && cat.camp.is_none())?;
    let from = match home {
        true => needs.max - needs.max / MUSTER_PART,
        false => now,
    };
    Some(from - needs.critical - cat.walk * walk)
}

/// Что бодрость значит для кота перед вылазкой с базы (§12.514): хватит,
/// хватит только выспавшись до полной — или не хватит и выспавшись. Одно
/// выражение на сбор (`run_missions` → `Mission::rest`), заявку и прогноз.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Readiness {
    Ready,
    /// Уйдёт, выспавшись: отряд ждёт, пока он поспит.
    Sleep,
    /// Не хватит и полной бодрости — недостача при полной.
    Never(i32),
}

pub(crate) fn readiness(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    walk: i32,
    toll: i32,
) -> Readiness {
    if sortie_short(needs, hurts, cat, walk, toll) <= 0 {
        return Readiness::Ready;
    }
    let full = Stamina {
        energy: cat.energy.map(|_| needs.max),
        ..cat
    };
    match sortie_short(needs, hurts, full, walk, toll) {
        0 => Readiness::Sleep,
        short => Readiness::Never(short),
    }
}

/// Потолок «простоит» (§12.509): дальше прогноз пишет «долго», а не число.
pub(crate) const FIELD_STAY_MAX: i32 = 1_000_000;

/// Сколько тиков кот простоит на гексе (§12.509), придя туда за `there` тиков
/// ходьбы, пока отряд не повернёт домой сам: шкалы сдвигаются на дорогу и
/// стояние ставкой `idle`, а «пора домой» спрашивает **тот же `field_lack`**,
/// каким автоповорот (`field_step`) меряет «дойти до базы»
/// (инвариант 14). `-1` — повернёт, не
/// дойдя: ворота приказа это и есть «простоит меньше нуля».
///
/// Голод на пустом желудке и привал здесь не разворачиваются по тикам, поэтому
/// это оценка («≈»): ворота зовут её при `t = 0`, где она точна.
pub(crate) fn field_stay(
    needs: &NeedRules,
    hurts: &HealthRules,
    cat: Stamina,
    there: i32,
    back: i32,
) -> i32 {
    let after = |t: i32| Stamina {
        energy: cat.energy.map(|e| {
            e.saturating_sub(cat.walk.saturating_mul(there))
                .saturating_sub(cat.idle.saturating_mul(t))
        }),
        fed: (cat.fed)
            .map(|f| f.saturating_sub(there.saturating_add(t).saturating_mul(cat.hunger))),
        ..cat
    };
    let ok = |t: i32| field_lack(needs, hurts, after(t), back, back, 0).is_empty();
    if !ok(0) {
        return -1;
    }
    if ok(FIELD_STAY_MAX) {
        return FIELD_STAY_MAX;
    }
    let (mut lo, mut hi) = (0, FIELD_STAY_MAX);
    while hi - lo > 1 {
        let mid = lo + (hi - lo) / 2;
        if ok(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

/// Запас хода кота в тиках ходьбы (§12.498): сколько он пройдёт, пока не
/// упрётся бодростью в `critical` или сытостью в ноль. Подача для штаба —
/// решает `field_lack`.
pub(crate) fn field_reserve(needs: &NeedRules, hurts: &HealthRules, cat: Stamina) -> i32 {
    if cat.hurt(hurts) {
        return 0;
    }
    let walk = cat.walk.max(1);
    let by_energy = match cat.energy {
        Some(e) if needs.max > 0 => ((e - needs.critical) / walk).max(0),
        _ => i32::MAX,
    };
    let food = (cat.fed).map_or(i32::MAX, |f| f.saturating_add(cat.meals) / cat.hunger);
    match cat.camp {
        // Со спальником бодрость досыпается, и предел — еда (§12.499): тик
        // ходьбы сверх нынешней бодрости стоит ещё `walk / rate` тиков сна.
        Some((rate, _)) if food < i32::MAX => {
            let base = by_energy.min(food);
            let rest = (food - base) as i64 * rate as i64 / (rate + walk) as i64;
            base.saturating_add(rest as i32)
        }
        Some(_) => i32::MAX,
        None => by_energy.min(food),
    }
}

/// Плата бодростью за работу на месте для одного кота (§12.522): работнику —
/// плата заказа `toll`, ждущему рядом — простой за те же тики.
pub(crate) fn stay_toll(works: bool, toll: i32, idle: i32, work: i32) -> i32 {
    if works { toll } else { idle * work }
}

/// Плата коту за тик дороги (§12.507): ставка ходьбы (`walk`, с вычетом
/// «Выносливости»), вдвое дороже на пустой желудок — дословно `tire` дома и
/// `tire` снаружи (§12.498): дорога стоит одинаково, кто бы по ней ни шёл.
pub(crate) fn road_toll(
    needs: &NeedRules,
    food: &FoodRules,
    stats: &StatRules,
    cat: Option<&Stats>,
    fed: Option<&Fed>,
) -> i32 {
    let starving = fed.is_some_and(|f| f.0 <= 0);
    crate::needs::tire_rate(needs, stats, cat, crate::needs::Toil::Walking)
        * if starving { food.starve.max(1) } else { 1 }
}

/// Плата коту за тик простоя снаружи (§12.498, §12.522): стоит у гекса или
/// ждёт, пока другие работают на заказе.
pub(crate) fn idle_toll(
    needs: &NeedRules,
    food: &FoodRules,
    stats: &StatRules,
    cat: Option<&Stats>,
    fed: Option<&Fed>,
) -> i32 {
    let starving = fed.is_some_and(|f| f.0 <= 0);
    crate::needs::tire_rate(needs, stats, cat, crate::needs::Toil::Idle)
        * if starving { food.starve.max(1) } else { 1 }
}

/// Коты собирающегося отряда, которым сперва выспаться (§12.514):
/// `Readiness::Sleep`. Кому не хватит и полной бодрости, ждать незачем — его
/// не пустила заявка, а если он всё же здесь, сон его не починит.
pub(super) fn rest_due(
    RaidRules {
        needs,
        food,
        items,
        stats,
        health: hurts,
        ..
    }: &RaidRules,
    crew: &CrewQuery,
    squad: &[Member],
    walk: i32,
    // Плата заказа, тики работы на месте и кто работает (§12.522).
    (toll, work, hands): (i32, i32, &[Entity]),
) -> Vec<Entity> {
    if needs.max <= 0 {
        return Vec::new();
    }
    squad
        .iter()
        .map(|m| m.cat)
        .filter(|&e| {
            crew.get(e)
                .is_ok_and(|(.., energy, _, health, cat, _, (_, fed, pack, _))| {
                    let st = stamina_of(needs, food, items, stats, energy, health, cat, fed, pack);
                    let toll = stay_toll(hands.contains(&e), toll, st.idle, work);
                    readiness(needs, hurts, st, walk, toll) == Readiness::Sleep
                })
        })
        .collect()
}

/// `stint` по котам вылазки (§12.682). `idle` — отряд снаружи, и столько тиков он ещё
/// простоит до работы; `None` — он дома.
pub(super) fn stint_of(
    rules: &RaidRules,
    crew: &CrewQuery,
    traits: Crew,
    whole: &MissionRule,
    cats: &[Entity],
    walk: i32,
    idle: Option<i32>,
) -> Option<i32> {
    let spares = cats.iter().map(|&e| {
        let (.., energy, _, health, cat, _, (_, fed, pack, _)) = crew.get(e).ok()?;
        let st = stamina_of(
            &rules.needs,
            &rules.food,
            &rules.items,
            &rules.stats,
            energy,
            health,
            cat,
            fed,
            pack,
        );
        let left = spare(&rules.needs, &st, walk, idle.is_none())?;
        let toll = idle_toll(&rules.needs, &rules.food, &rules.stats, cat, fed);
        Some(left - toll * idle.unwrap_or(0))
    });
    super::haul::stint(&rules.items, traits, whole, spares)
}

/// Шкалы кота для запаса хода (§12.498): одно место на полевой шаг и снимок.
pub(crate) fn stamina_of(
    needs: &NeedRules,
    food: &FoodRules,
    items: &ItemRules,
    rules: &StatRules,
    energy: Option<&Energy>,
    health: Option<&Health>,
    cat: Option<&Stats>,
    fed: Option<&Fed>,
    pack: Option<&Pack>,
) -> Stamina {
    let mut st = Stamina {
        energy: energy.map(|e| e.0),
        fed: fed.map(|f| f.0),
        health: health.map(|h| h.0),
        walk: crate::needs::tire_rate(needs, rules, cat, crate::needs::Toil::Walking),
        idle: crate::needs::tire_rate(needs, rules, cat, crate::needs::Toil::Idle),
        hunger: food.rate(),
        meals: 0,
        patch: 0,
        camp: None,
    };
    // Рюкзак (§12.499) — тем же разбором, каким его тратит `use_pack`.
    for &(item, n) in pack.map_or(&[][..], |p| &p.0[..]) {
        let meal = items.meal_of(item);
        if meal > 0 {
            // Паёк съедают на пороге: сверх полной он не насыщает.
            let room = match food.max > 0 {
                true => (food.max - food.hungry).max(0),
                false => meal,
            };
            st.meals += meal.min(room) * n;
        }
        st.patch += items.patch_of(item) * n;
        if let Some(camp) = items.camp_of(item) {
            st.camp = Some(camp);
        }
    }
    st
}

/// Потратить рюкзак по порогам (§12.499): голодный съедает паёк, выбывающий
/// по ранам — аптечку. По штуке за тик, первой по палитре. Одно место на всё
/// поле; запас хода считает его `stamina_of`. Ответ — потрачено ли что-нибудь.
pub(crate) fn use_pack(
    items: &ItemRules,
    food: &FoodRules,
    hurts: &HealthRules,
    pack: &mut Pack,
    fed: Option<&mut Fed>,
    health: Option<&mut Health>,
) -> bool {
    let mut spent = false;
    if let Some(fed) = fed
        && food.max > 0
        && fed.0 < food.hungry
        && let Some(&(item, _)) = pack.0.iter().find(|&&(i, _)| items.meal_of(i) > 0)
    {
        fed.0 = (fed.0 + items.meal_of(item)).min(food.max);
        pack.take(item, 1);
        spent = true;
    }
    if let Some(health) = health
        && hurts.max > 0
        && health.0 <= hurts.hurt
        && let Some(&(item, _)) = pack.0.iter().find(|&&(i, _)| items.patch_of(i) > 0)
    {
        health.0 = (health.0 + items.patch_of(item)).min(hurts.max);
        pack.take(item, 1);
        spent = true;
    }
    spent
}
