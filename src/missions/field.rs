//! Отряд снаружи: приказ, полевой шаг и поворот домой (§12.498).

use bevy_ecs::prelude::*;

use crate::components::*;

use super::crew::{Crew, crew_traits};
use super::haul::{has_passage, reaped, toilers, too_hard, wounds};
use super::loot::{Earned, Quit, collect, frozen, order_fame, quit_work};
use super::route::{advance, field_ticks, field_way, hex_len, order_way};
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
    pub(crate) places: &'a MapPlaces,
    /// Порция, которую отдаёт место этому выполнению (`Reserves::portion`).
    pub(crate) portion: &'a [(usize, i32)],
    pub(crate) sites: &'a SiteRules,
    /// Насколько связь ускоряет дорогу сейчас (`relay::road_boost`, §12.277):
    /// дежурный у рации режет тики пути полевому отряду так же, как вылазке
    /// с базы (§12.514).
    pub(crate) boost: i32,
    /// Можно ли сейчас начать работу: проход к месту свободен (`Passage`, §12.650).
    pub(crate) open: bool,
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
    field.waited = 0;
    // Заказ прямо у порога: работа начинается без дороги. Место с проходом (§12.650)
    // отряд и тут спросит — следующим же тиком.
    field.work = match field.moving() || has_passage(rule) {
        true => 0,
        false => field.work_span,
    };
    mission.field = field;
    mission.cut = traits.road_cut;
    freeze(mission, traits, rule.squad_max);
    mission.verdict = None;
    // Весь срок — туда, работа и домой; с базы это ровно `duration`.
    mission.span = there + mission.field.work_span + back;
    mission.drained = 0;
    mission.harmed = 0;
    mission.fame = 0;
    mission.got.clear();
}

/// Записать за вылазкой приборы и ношу отряда: с ними она замрёт на уходе, а до него по
/// ним делят остаток места (§12.650).
pub(crate) fn freeze(mission: &mut Mission, traits: Crew, squad_max: usize) {
    mission.toll = traits.work_toll;
    mission.abilities = traits.abilities;
    mission.gather = gather(traits, squad_max);
    mission.load = traits.load;
    mission.stint = traits.stint;
}

/// Снять с отряда заказ (§12.498): `def` отпускается, чтобы заказ снова был
/// свободен для других (§12.59).
pub(crate) fn drop_order(field: &mut Field, mission: &mut Mission) {
    field.work = 0;
    field.work_span = 0;
    field.waited = 0;
    field.back = false;
    mission.def = NO_ORDER;
    mission.site = None;
    mission.spot = None;
    mission.workers.clear();
    mission.sure = false;
    mission.outgrown = false;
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
    cats: &[Entity],
    hands: &[Entity],
    crew: &mut CrewQuery,
) {
    let part = |whole: i32| match field.work_span {
        0 => whole,
        span => whole * (span - field.work) / span,
    };
    let drain = part(rule.toll);
    let harm = part(wounds(rule, out.share, out.failed));
    // Устают все, кто сменяется в проходе (§12.667), а раны — у работников.
    for &cat_e in toilers(Some(rule), cats, hands) {
        if let Ok((.., energy, _, health, _, _, _)) = crew.get_mut(cat_e) {
            if let Some(mut energy) = energy {
                energy.0 = (energy.0 - (drain - mission.drained)).max(0);
            }
            if let Some(mut health) = health
                && hands.contains(&cat_e)
            {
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
///
/// Этапы (§12.642): рюкзаки → привал, работа **или** дорога → автоповорот.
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
    let ate = use_packs(&ctx, cats, crew);
    let traits = crew_traits(
        ctx.items,
        ctx.perks,
        cats.iter().filter_map(|&e| crew.get(e).ok()).map(
            |(.., gear, _, _, _, (perks, _, pack, (carry, kit)))| {
                (perks, (carry, gear, kit, pack, true).into())
            },
        ),
    );
    let pace = hex_len(ctx.rules.step(), traits.road_cut);
    // Съеденное из рюкзака освободило место (§12.665): ноша растёт, даже если работа уже
    // идёт. Взятое на этом заказе в неё входит, взятое раньше — нет.
    if ate {
        let had = |l: &[(usize, i32)]| l.iter().map(|c| c.1).sum::<i32>();
        let before = had(&field.carried) - had(&mission.got);
        mission.load = traits.load.map(|l| (l - before).max(0));
    }
    if ctx.needs.max > 0 && !field.camp {
        field.camp = camp_is_due(&ctx, cats, crew);
    }
    if field.camp {
        field.camp = !sleep_in_camp(&ctx, cats, crew);
    } else {
        let done = if field.goal == Goal::Work && !field.moving() && !field.waiting() {
            work_on(
                &ctx, &mut field, mission, rule, out, cats, hands, crew, earned,
            )
        } else {
            walk_on(
                &ctx, &mut field, mission, rule, out, cats, hands, crew, pace,
            )
        };
        if done {
            return FieldStep::Settle(field);
        }
    }
    if field.goal != Goal::Home && must_turn(&ctx, &field, mission, rule, cats, hands, crew, pace) {
        // Отработанное — с собой и тут (§12.545): заказ бросает не игрок,
        // а запас, но место то же.
        if let (Some(rule), Some(out)) = (rule, out) {
            *quit = quit_work(mission, &field, rule, out, false);
        }
        turn_home(&mut field, mission, ctx.sites, pace);
        field.turned = true;
    }
    if field.goal == Goal::Home && !field.moving() && field.at == ctx.sites.1 {
        return FieldStep::Home(field);
    }
    FieldStep::Go(field)
}

/// Припасы отряда — первым делом тика (§12.499): поел и перевязался до платы. Ответ —
/// потрачено ли что-нибудь.
fn use_packs(ctx: &FieldCtx, cats: &[Entity], crew: &mut CrewQuery) -> bool {
    let mut ate = false;
    for &cat_e in cats {
        if let Ok((.., health, _, _, (_, fed, Some(mut pack), _))) = crew.get_mut(cat_e) {
            ate |= use_pack(
                ctx.items,
                ctx.food,
                ctx.hurts,
                &mut pack,
                fed.map(|f| f.into_inner()),
                health.map(|h| h.into_inner()),
            );
        }
    }
    ate
}

/// Снять с кота бодрость за тик снаружи — одно место на ходьбу, стояние,
/// ожидание у работы и привал без спальника. `moving` — отряд в пути.
fn tire_outside(
    ctx: &FieldCtx,
    energy: &mut Energy,
    stats: Option<&Stats>,
    fed: Option<&Fed>,
    moving: bool,
) {
    let toll = if moving { road_toll } else { idle_toll };
    let rate = toll(ctx.needs, ctx.food, ctx.stats, stats, fed);
    energy.0 = (energy.0 - rate).max(0);
}

/// `tire_outside` каждому из `cats`.
fn tire_all<'a>(
    ctx: &FieldCtx,
    cats: impl Iterator<Item = &'a Entity>,
    crew: &mut CrewQuery,
    moving: bool,
) {
    for &cat_e in cats {
        if let Ok((.., energy, _, _, stats, _, (_, fed, _, _))) = crew.get_mut(cat_e)
            && let Some(mut energy) = energy
        {
            tire_outside(ctx, &mut energy, stats, fed.as_deref(), moving);
        }
    }
}

/// Пора ли на привал (§12.499): уставший со спальником останавливает отряд.
fn camp_is_due(ctx: &FieldCtx, cats: &[Entity], crew: &CrewQuery) -> bool {
    cats.iter().any(|&e| {
        crew.get(e)
            .is_ok_and(|(.., energy, _, _, _, _, (_, _, pack, _))| {
                pack.is_some_and(|p| p.0.iter().any(|&(i, _)| ctx.items.camp_of(i).is_some()))
                    && energy.is_some_and(|en| en.0 <= ctx.needs.tired)
            })
    })
}

/// Тик привала (§12.499): все со спальником спят до его потолка, остальные
/// стоят. Ни шагов, ни работы. Ответ — выспались ли все.
fn sleep_in_camp(ctx: &FieldCtx, cats: &[Entity], crew: &mut CrewQuery) -> bool {
    let mut rested = true;
    for &cat_e in cats {
        let Ok((.., energy, _, _, stats, _, (_, fed, pack, _))) = crew.get_mut(cat_e) else {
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
            None => tire_outside(ctx, &mut energy, stats, fed.as_deref(), false),
        }
    }
    rested
}

/// Тик работы на месте. Ответ — кончилась ли она.
fn work_on(
    ctx: &FieldCtx,
    field: &mut Field,
    mission: &mut Mission,
    rule: Option<&MissionRule>,
    out: Option<Outcome>,
    cats: &[Entity],
    hands: &[Entity],
    crew: &mut CrewQuery,
    earned: &mut Earned,
) -> bool {
    // Ждущие рядом (§12.522) за тик работы платят простоем.
    let busy = toilers(rule, cats, hands);
    tire_all(ctx, cats.iter().filter(|e| !busy.contains(e)), crew, false);
    field.work = (field.work - 1).max(0);
    if let (Some(rule), Some(out)) = (rule, out) {
        pay_work(ctx, field, mission, rule, out, cats, hands, crew);
        // Известность заказа по кускам растёт с работой (§12.547).
        if rule.partial {
            let whole =
                order_fame(ctx.items, frozen(mission), rule, ctx.portion) * reaped(rule, out) / 100;
            let done = field.work_span - field.work;
            let now = mission.fame.max(whole * done / field.work_span.max(1));
            // Наружу — прибавкой: автоповорот снимет заказ вместе со счётом.
            earned.fame = now - mission.fame;
            mission.fame = now;
            // И добыча: собранное — сразу в рюкзаки (§12.548).
            let done = (done, field.work_span);
            earned.loot = collect(
                ctx.items,
                mission,
                rule,
                ctx.portion,
                reaped(rule, out),
                done,
            );
            for &(item, n) in &earned.loot {
                field.carry(item, n);
            }
        }
    }
    field.work == 0
}

/// Тик дороги или стояния. Дошёл до заказа — начинает работу; ответ — кончилась
/// ли она тут же (заказ без работы на месте).
fn walk_on(
    ctx: &FieldCtx,
    field: &mut Field,
    mission: &mut Mission,
    rule: Option<&MissionRule>,
    out: Option<Outcome>,
    cats: &[Entity],
    hands: &[Entity],
    crew: &mut CrewQuery,
    pace: i32,
) -> bool {
    tire_all(ctx, cats.iter(), crew, field.moving());
    if field.moving() {
        advance(&ctx.sites.2, field, pace);
        // Связь режет дорогу (§12.277, §12.514): по очку `covered` на
        // процент, сотня — лишний тик пути даром, без платы бодростью, как
        // у вылазки с базы. Стоящему эфир ничего не копит.
        mission.covered += ctx.boost;
        while mission.covered >= 100 && field.moving() {
            advance(&ctx.sites.2, field, pace);
            mission.covered -= 100;
            mission.saved += 1;
        }
    }
    mission.covered = mission.covered.min(100);
    if !field.moving() {
        mission.covered = 0;
    }
    if field.goal != Goal::Work || field.moving() {
        return false;
    }
    // Пришли к заказу — начинаем работу. Цель зачистки могла погаснуть,
    // пока шли (её выжег сосед): делать здесь нечего, и отряд идёт домой,
    // если так велено, иначе стоит на гексе.
    if !target_is_live(ctx, mission, rule) {
        // Группа с обязанностями сперва поищет другую (`steer_groups`, §12.676).
        let own = mission.sure;
        if field.back && !own {
            turn_home(field, mission, ctx.sites, pace);
        } else {
            field.goal = Goal::Stand;
            drop_order(field, mission);
            mission.sure = own;
        }
        return false;
    }
    // Очаг и логово растут, пока отряд в дороге. Группа, выбравшая цель сама,
    // берётся только наверняка (§12.673): прогноз уже не полный — домой.
    let hard = |o: Outcome| rule.is_some_and(|r| too_hard(r, o.share, o.failed));
    if mission.sure && out.is_some_and(hard) {
        turn_home(field, mission, ctx.sites, pace);
        mission.outgrown = true;
        return false;
    }
    if field.work_span > 0 {
        // Проход занят (§12.650) — ждём рядом; бодрость за тик простоя уже взята.
        if !ctx.open {
            field.waited += 1;
            return false;
        }
        field.work = field.work_span;
        return false;
    }
    if let (Some(rule), Some(out)) = (rule, out) {
        pay_work(ctx, field, mission, rule, out, cats, hands, crew);
    }
    true
}

/// Есть ли ещё что делать там, куда пришёл отряд.
fn target_is_live(ctx: &FieldCtx, mission: &Mission, rule: Option<&MissionRule>) -> bool {
    rule.is_some_and(|r| match (r.target, mission.spot) {
        (Target::Place(kind), Some(spot)) => {
            crate::places::place_is_open(ctx.places, ctx.blights, kind, spot)
        }
        (Target::Blight(_) | Target::Entrance, Some(spot)) => {
            ctx.blights.at(spot).is_some_and(|b| r.burns(b.def))
        }
        _ => true,
    })
}

/// Точка невозврата: дойти до базы (и доработать начатое) хватит не всем.
///
/// Дорога домой — от точки на ребре (`field_way`, §12.514): она меняется
/// на тик за тик, без скачка на целый шаг у нового гекса, поэтому шага
/// запаса нет — автоповорот ровно там, где кончается запас, и ворота
/// приказа спрашивают ту же дорогу.
fn must_turn(
    ctx: &FieldCtx,
    field: &Field,
    mission: &Mission,
    rule: Option<&MissionRule>,
    cats: &[Entity],
    hands: &[Entity],
    crew: &CrewQuery,
    pace: i32,
) -> bool {
    let back = field_ticks(&ctx.sites.2, pace, field, ctx.sites.1, 0);
    let (stay, toll) = match (field.goal, rule) {
        (Goal::Work, Some(rule)) if field.work > 0 => {
            (field.work, (rule.toll - mission.drained).max(0))
        }
        // Ждущий у прохода (§12.650) меряет всю работу: не хватит на неё — домой
        // сейчас, а не бросив начатое.
        (Goal::Work, Some(rule)) if field.waiting() => (field.work_span, rule.toll),
        _ => (0, 0),
    };
    let busy = toilers(rule, cats, hands);
    cats.iter().any(|&e| {
        crew.get(e)
            .is_ok_and(|(.., energy, _, health, stats, _, (_, fed, pack, _))| {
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
                let toll = stay_toll(busy.contains(&e), toll, cat.idle, stay);
                !field_lack(ctx.needs, ctx.hurts, cat, back, back + stay, toll).is_empty()
            })
    })
}
