//! Отряд снаружи: приказ, полевой шаг и поворот домой (§12.498).

use bevy_ecs::prelude::*;

use crate::components::*;

use super::crew::{Crew, crew_traits};
use super::loot::{Earned, Quit, collect, frozen, order_fame, quit_work};
use super::route::{advance, field_way, hex_len, order_way};
use super::run::CrewQuery;
use super::stamina::{field_lack, idle_toll, road_toll, stamina_of, stay_toll, use_pack};
use super::time::{field_work, gather};
use super::verdict::Outcome;

/// Полевой шаг отряда за тик (§12.498) и что из него вышло.
pub(crate) enum FieldStep {
    /// Идёт, стоит или работает дальше.
    Go(Field),
    /// Конец работы на месте: исход считает `run_missions`.
    Settle(Field),
    /// Дошёл до гекса базы и входит в шлюз.
    Home(Field),
}

/// Правила и мир, нужные полевому шагу (§12.498), — одним свёртком.
pub(crate) struct FieldCtx<'a> {
    pub(crate) rules: &'a FieldRules,
    pub(crate) needs: &'a NeedRules,
    pub(crate) food: &'a FoodRules,
    pub(crate) hurts: &'a HealthRules,
    pub(crate) stats: &'a StatRules,
    pub(crate) items: &'a ItemRules,
    pub(crate) perks: &'a PerkRules,
    pub(crate) blights: &'a Blights,
    pub(crate) lairs: &'a Lairs,
    pub(crate) veins: &'a Veins,
    /// Порция, которую отдаёт место этому выполнению (`Reserves::portion`).
    pub(crate) portion: &'a [(usize, i32)],
    pub(crate) sites: &'a SiteRules,
    /// Насколько связь ускоряет дорогу сейчас (`relay::road_boost`, §12.277):
    /// дежурный у рации режет тики пути полевому отряду так же, как вылазке
    /// с базы (§12.514).
    pub(crate) boost: i32,
}

/// Повернуть полевой отряд домой (§12.498): заказ, к которому шли или на
/// котором работали, бросается — исхода у него не будет, плата за отработанное
/// уже взята, а итог брошенного (`quit_work`, §12.545) кладёт зовущий. Одно место
/// на приказ игрока и на автоповорот.
/// Путь домой — от точки, где отряд стоит (`field_way`, §12.514): посреди
/// шага он не прыгает в центр гекса, а идёт назад пройденную часть или
/// дошагивает, что короче.
pub(crate) fn turn_home(field: &mut Field, mission: &mut Mission, sites: &SiteRules, len: i32) {
    let (way, _) = field_way(&sites.2, len, field, sites.1, 0);
    *field = way;
    field.goal = Goal::Home;
    drop_order(field, mission);
}

/// Поставить отряду заказ (§12.530) — одно место на уход с базы и на приказ
/// снаружи: путь к месту с подходом, срок работы и приборы по составу. `from` —
/// где отряд сейчас, `rule` — уже нацеленный (`aimed`) на `mission.spot`.
/// Вернётся ли он сам, говорит `from.back`.
pub(crate) fn take_order(
    mission: &mut Mission,
    from: &Field,
    rule: &MissionRule,
    sites: &SiteRules,
    rules: &FieldRules,
    traits: Crew,
    paws: usize,
) {
    let len = hex_len(rules.step(), traits.road_cut);
    let (mut field, there, back) = order_way(
        rule,
        sites,
        len,
        traits.road_cut,
        from,
        mission.site,
        mission.spot,
    );
    field.goal = Goal::Work;
    field.turned = false;
    field.work_span = field_work(rule, paws, traits);
    // Заказ прямо у порога: работа начинается без дороги.
    field.work = if field.moving() { 0 } else { field.work_span };
    mission.field = field;
    mission.cut = traits.road_cut;
    mission.toll = traits.work_toll;
    mission.abilities = traits.abilities;
    mission.gather = gather(traits, rule.squad_max);
    mission.verdict = None;
    // Весь срок — туда, работа и домой; с базы это ровно `duration`.
    mission.span = there + mission.field.work_span + back;
    mission.drained = 0;
    mission.harmed = 0;
    mission.fame = 0;
    mission.got.clear();
}

/// Снять с отряда заказ (§12.498): `def` отпускается, чтобы заказ снова был
/// свободен для других (§12.59).
pub(crate) fn drop_order(field: &mut Field, mission: &mut Mission) {
    field.work = 0;
    field.work_span = 0;
    field.back = false;
    mission.def = NO_ORDER;
    mission.site = None;
    mission.spot = None;
    mission.workers.clear();
    mission.verdict = None;
    mission.span = 0;
    mission.drained = 0;
    mission.harmed = 0;
    mission.fame = 0;
    mission.got.clear();
}

/// Взять с отряда плату заказа к этому тику работы (§12.369, §12.507): `toll`
/// бодрости и раны по прогнозу исхода — долей сделанного; сколько уже взято,
/// помнит вылазка, и снимается только разница. Прогноз умеет улучшиться —
/// тогда лишнее снятое здоровье возвращается. Работы на месте нет (`work: 0`)
/// — плата приходит целиком.
fn pay_work(
    ctx: &FieldCtx,
    field: &Field,
    mission: &mut Mission,
    rule: &MissionRule,
    out: Outcome,
    hands: &[Entity],
    crew: &mut CrewQuery,
) {
    let part = |whole: i32| match field.work_span {
        0 => whole,
        span => whole * (span - field.work) / span,
    };
    let drain = part(rule.toll);
    let harm = part(rule.harm * (100 - out.share) / 100);
    for &cat_e in hands {
        if let Ok((.., energy, _, health, _, _, _)) = crew.get_mut(cat_e) {
            if let Some(mut energy) = energy {
                energy.0 = (energy.0 - (drain - mission.drained)).max(0);
            }
            if let Some(mut health) = health {
                health.0 =
                    (health.0 - (harm - mission.harmed)).clamp(0, ctx.hurts.max.max(health.0));
            }
        }
    }
    mission.drained = drain;
    mission.harmed = harm;
}

/// Один тик отряда снаружи (§12.498).
///
/// Плата — **по времени**: ходьба и стояние стоят обычных ставок бодрости
/// (`walk`, `idle`, вдвое дороже на пустой желудок, как дома — `tire`), работа
/// на месте — платы заказа `toll`, разложенной по тикам работы, раны — по
/// прогнозу исхода, как у обычной вылазки (§12.369). Голод тикает сам
/// (`hunger`, §12.370).
///
/// **Запас кончился — отряд поворачивает домой сам**: каждый тик ядро
/// спрашивает `field_lack` у каждого кота, хватит ли ему дойти до базы от
/// точки, где отряд стоит (`field_way`, §12.514), а у работающего — ещё и
/// доработать. Не хватает одному — домой идут все: отряд не делится.
pub(crate) fn field_step(
    ctx: FieldCtx,
    mut field: Field,
    mission: &mut Mission,
    rule: Option<&MissionRule>,
    out: Option<Outcome>,
    cats: &[Entity],
    // Кто работает на заказе (§12.522); без заказа — все.
    hands: &[Entity],
    crew: &mut CrewQuery,
    // Брошенная от усталости работа (§12.546): исполняет зовущий, у него шкалы.
    quit: &mut Option<Quit>,
    earned: &mut Earned,
) -> FieldStep {
    // Шаг по гексу со срезом троп (§12.514): «Знание троп» знает кот отряда,
    // и по тропам идёт весь отряд — снаружи так же, как с базы (`travel`).
    let cut = crew_traits(
        ctx.items,
        ctx.perks,
        cats.iter()
            .filter_map(|&e| crew.get(e).ok())
            .map(|(.., gear, _, _, _, (perks, ..))| (perks, gear)),
    )
    .road_cut;
    let pace = hex_len(ctx.rules.step(), cut);
    // Рюкзак — первым (§12.499): поел и перевязался до платы этого тика.
    for &cat_e in cats {
        if let Ok((.., health, _, _, (_, fed, Some(mut pack)))) = crew.get_mut(cat_e) {
            use_pack(
                ctx.items,
                ctx.food,
                ctx.hurts,
                &mut pack,
                fed.map(|f| f.into_inner()),
                health.map(|h| h.into_inner()),
            );
        }
    }
    // Привал (§12.499): уставший со спальником останавливает отряд, и все со
    // спальником спят до его потолка; остальные стоят. Ни шагов, ни работы.
    if ctx.needs.max > 0 && !field.camp {
        field.camp = cats.iter().any(|&e| {
            crew.get(e)
                .is_ok_and(|(.., energy, _, _, _, _, (_, _, pack))| {
                    pack.is_some_and(|p| p.0.iter().any(|&(i, _)| ctx.items.camp_of(i).is_some()))
                        && energy.is_some_and(|en| en.0 <= ctx.needs.tired)
                })
        });
    }
    if field.camp {
        let mut rested = true;
        for &cat_e in cats {
            let Ok((.., energy, _, _, stats, _, (_, fed, pack))) = crew.get_mut(cat_e) else {
                continue;
            };
            let Some(mut energy) = energy else { continue };
            let bag = pack.and_then(|p| p.0.iter().find_map(|&(i, _)| ctx.items.camp_of(i)));
            match bag {
                Some((rate, wake)) => {
                    let ceiling = match wake > 0 {
                        true => wake.min(ctx.needs.max),
                        false => ctx.needs.max,
                    };
                    if energy.0 < ceiling {
                        energy.0 = (energy.0 + rate.max(1)).min(ceiling);
                    }
                    rested &= energy.0 >= ceiling;
                }
                None => {
                    let rate = idle_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref());
                    energy.0 = (energy.0 - rate).max(0);
                }
            }
        }
        if rested {
            field.camp = false;
        }
    } else if field.goal == Goal::Work && !field.moving() {
        // Ждущие рядом (§12.522) за тик работы платят простоем.
        for &cat_e in cats.iter().filter(|e| !hands.contains(e)) {
            if let Ok((.., energy, _, _, stats, _, (_, fed, _))) = crew.get_mut(cat_e)
                && let Some(mut energy) = energy
            {
                let rate = idle_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref());
                energy.0 = (energy.0 - rate).max(0);
            }
        }
        field.work = (field.work - 1).max(0);
        if let (Some(rule), Some(out)) = (rule, out) {
            pay_work(&ctx, &field, mission, rule, out, hands, crew);
            // Известность заказа по кускам растёт с работой (§12.547).
            if rule.partial {
                let whole =
                    order_fame(ctx.items, frozen(mission), rule, ctx.portion) * out.share / 100;
                let done = field.work_span - field.work;
                let now = mission.fame.max(whole * done / field.work_span.max(1));
                // Наружу — прибавкой: автоповорот ниже снимет заказ вместе со счётом.
                earned.fame = now - mission.fame;
                mission.fame = now;
                // И добыча: собранное — сразу в рюкзаки (§12.548).
                let done = (done, field.work_span);
                earned.loot = collect(ctx.items, mission, ctx.portion, out.share, done);
                for &(item, n) in &earned.loot {
                    field.carry(item, n);
                }
            }
        }
        if field.work == 0 {
            return FieldStep::Settle(field);
        }
    } else {
        let toil = if field.moving() {
            crate::needs::Toil::Walking
        } else {
            crate::needs::Toil::Idle
        };
        for &cat_e in cats {
            if let Ok((.., energy, _, _, stats, _, (_, fed, _))) = crew.get_mut(cat_e)
                && let Some(mut energy) = energy
            {
                let rate = match toil {
                    crate::needs::Toil::Walking => {
                        road_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref())
                    }
                    _ => idle_toll(ctx.needs, ctx.food, ctx.stats, stats, fed.as_deref()),
                };
                energy.0 = (energy.0 - rate).max(0);
            }
        }
        if field.moving() {
            advance(&ctx.sites.2, &mut field, pace);
            // Связь режет дорогу (§12.277, §12.514): по очку `covered` на
            // процент, сотня — лишний тик пути даром, без платы бодростью, как
            // у вылазки с базы. Стоящему эфир ничего не копит.
            mission.covered += ctx.boost;
            while mission.covered >= 100 && field.moving() {
                advance(&ctx.sites.2, &mut field, pace);
                mission.covered -= 100;
                mission.saved += 1;
            }
        }
        mission.covered = mission.covered.min(100);
        if !field.moving() {
            mission.covered = 0;
        }
        // Пришли к заказу — начинаем работу. Цель зачистки могла погаснуть,
        // пока шли (её выжег сосед): делать здесь нечего, и отряд идёт домой,
        // если так велено, иначе стоит на гексе.
        if field.goal == Goal::Work && !field.moving() {
            let live = rule.is_some_and(|r| match (r.cleanses, mission.spot) {
                (_, Some(spot)) if r.hunts => {
                    crate::lairs::lair_is_open(ctx.lairs, ctx.blights, spot)
                }
                (_, Some(spot)) if r.digs() => {
                    crate::veins::vein_is_open(ctx.veins, ctx.blights, spot)
                }
                (Some(kind), Some(spot)) => ctx.blights.at(spot).is_some_and(|b| b.def == kind),
                _ => true,
            });
            if !live {
                if field.back {
                    turn_home(&mut field, mission, ctx.sites, pace);
                } else {
                    field.goal = Goal::Stand;
                    drop_order(&mut field, mission);
                }
            } else if field.work_span > 0 {
                field.work = field.work_span;
            } else {
                if let (Some(rule), Some(out)) = (rule, out) {
                    pay_work(&ctx, &field, mission, rule, out, hands, crew);
                }
                return FieldStep::Settle(field);
            }
        }
    }

    // Точка невозврата: дойти до базы (и доработать начатое) хватит не всем.
    // Дорога домой — от точки на ребре (`field_way`, §12.514): она меняется
    // на тик за тик, без скачка на целый шаг у нового гекса, поэтому шага
    // запаса нет — автоповорот ровно там, где кончается запас, и ворота
    // приказа спрашивают ту же дорогу.
    if field.goal != Goal::Home {
        let back = field_way(&ctx.sites.2, pace, &field, ctx.sites.1, 0).1;
        let (stay, toll) = match (field.goal, rule) {
            (Goal::Work, Some(rule)) if field.work > 0 => {
                (field.work, (rule.toll - mission.drained).max(0))
            }
            _ => (0, 0),
        };
        let short = cats.iter().any(|&e| {
            crew.get(e)
                .is_ok_and(|(.., energy, _, health, stats, _, (_, fed, pack))| {
                    // Раны начатой работы не срывают (§12.530): исход, а с
                    // ним и плен (§12.40), считается на её конце.
                    let health = health.filter(|_| !field.back && !field.working());
                    // Вылазку с базы держит только бодрость — то же, что
                    // меряла заявка (`readiness`): сытости она не спрашивает,
                    // и база без еды обязана мочь за едой сходить.
                    let fed = fed.filter(|_| !field.back);
                    let cat = stamina_of(
                        ctx.needs, ctx.food, ctx.items, ctx.stats, energy, health, stats, fed, pack,
                    );
                    let toll = stay_toll(hands.contains(&e), toll, cat.idle, stay);
                    !field_lack(ctx.needs, ctx.hurts, cat, back, back + stay, toll).is_empty()
                })
        });
        if short {
            // Отработанное — с собой и тут (§12.545): заказ бросает не игрок,
            // а запас, но место то же.
            if let (Some(rule), Some(out)) = (rule, out) {
                *quit = quit_work(mission, &field, rule, out, false);
            }
            turn_home(&mut field, mission, ctx.sites, pace);
            field.turned = true;
        }
    }
    if field.goal == Goal::Home && !field.moving() && field.at == ctx.sites.1 {
        return FieldStep::Home(field);
    }
    FieldStep::Go(field)
}
