//! Срок вылазки: работа, дорога, стадия и сколько впереди.

use crate::components::*;

use super::crew::Crew;
use super::route::{hex_len, leg_units, order_road, road_left, trip_left, walk_ticks};
use super::verdict::capped_paws;

/// Тиков работы на месте (§12.498) — та же работа, что `duration` делит на лапы
/// (§12.70), без дороги. Ноль — исход считается в тик прихода.
pub(crate) fn field_work(rule: &MissionRule, paws: usize, crew: Crew) -> i32 {
    duration(rule, paws, crew) - travel(rule, crew)
}

/// Собственное время заказа (§12.608, §12.610): работа на месте и путь с караваном.
/// Дороги до места и домой здесь нет — она зависит от того, откуда пойдут. `step` —
/// тиков на обычный гекс.
pub(crate) fn order_time(
    rule: &MissionRule,
    sites: &SiteRules,
    step: i32,
    paws: usize,
    crew: Crew,
) -> i32 {
    field_work(rule, paws, crew) + led_time(rule, sites, hex_len(step, crew.road_cut))
}

/// Сколько тиков ведут караван вдоль дороги участка (§12.601) обычным шагом `len`
/// (`hex_len`); ноль — заказ делают в одной точке.
pub(crate) fn led_time(rule: &MissionRule, sites: &SiteRules, len: i32) -> i32 {
    walk_ticks(order_road(sites, rule.site(), None).len() as i32 * len)
}

/// Дорога отряда в тиках (§12.256): «Знание троп» срезает свой процент. Это
/// **единственное** место этой арифметики для вылазки с базы — срок, стадия и
/// граница исхода берут дорогу отсюда, а у ушедшего отряда она заморожена
/// (`Mission::travel`). Полевой отряд режет тот же процент скоростью шага
/// (`hex_len`, §12.514): тропы ускоряют ходьбу, а не укорачивают заказ.
///
/// Туда и обратно по отдельности, каждый конец — целыми тиками вверх, как его
/// пройдёт отряд (`field_way`): прогноз и ход — одно число (§12.530).
pub(crate) fn travel(rule: &MissionRule, crew: Crew) -> i32 {
    let (there, back) = leg_units(rule, crew.road_cut);
    walk_ticks(there) + walk_ticks(back)
}

/// Сколько из `travel` — путь с базы до места (§12.613), без каравана: вести его — уже
/// сам заказ. `len` — обычный шаг отряда (`hex_len`).
pub(crate) fn travel_there(rule: &MissionRule, sites: &SiteRules, len: i32, crew: Crew) -> i32 {
    walk_ticks(leg_units(rule, crew.road_cut).0) - led_time(rule, sites, len)
}

/// Работа на месте в очках (§12.256): прибор сбора добавляет свой процент —
/// образцы собирают, а не подбирают. Один раз на отряд, сколько бы приборов
/// ни несли.
pub(crate) fn work(rule: &MissionRule, crew: Crew) -> i32 {
    rule.work + rule.work * crew.work_toll.max(0) / 100
}

/// Доля запаса образцов в процентах, которую соберёт отряд (§12.264, §12.267).
///
/// Знаменатель — **предел состава заказа**, а не число ушедших лап: два кота
/// с приборами из четырёх возможных соберут половину, один — четверть, иначе
/// недобор по образцам ничего не стоил бы. У замороженной доли (`paws: 100`)
/// знаменатель уже сотня, и предел её не трогает.
pub(crate) fn gather(crew: Crew, squad_max: usize) -> i32 {
    let full = crew.paws.max(squad_max as i32);
    // Анализатор Антенны собирает весь запас сам (§12.266).
    if crew.sweep || full <= 0 {
        return 100;
    }
    (crew.collectors.clamp(0, full) * 100 / full).max(0)
}

/// Сколько тиков отряд из `paws` котов пробудет в поле (§12.70).
///
/// Дорога фиксирована, работа на месте делится на лапы: та же идиома, что
/// `build / work` из `PaceRules` на базе (инвариант 9), только очки набивает не один
/// кот, а отряд. Отсюда и смысл большого состава — сила сверх `danger` пропадает
/// (`share` упирается в 100), а лишние лапы уходят в срок.
///
/// **Скорость берётся из числа котов, а не из их силы**, и это главное здесь
/// (§12.70): считай её силой — и сильный отряд выигрывал бы разом по обоим
/// циферблатам, а «послать толпу середняков» не имело бы смысла нигде.
/// Тропы и прибор (§12.256) правят дорогу и работу, а не скорость: это свойство
/// отряда, а не лап.
///
/// Зовут это двое — `run_missions` в момент ухода и снапшот для прогноза в
/// панели, — ровно как `outcome` (инвариант 14): игрок обязан видеть тот срок,
/// который получит.
///
/// Отряда без котов не бывает, но ноль сюда всё же доходит из панели, когда
/// бригада пуста; тогда работа не делается вовсе и остаётся одна дорога.
pub(crate) fn duration(rule: &MissionRule, paws: usize, crew: Crew) -> i32 {
    let road = travel(rule, crew);
    let work = work(rule, crew);
    let paws = capped_paws(rule, paws);
    if paws == 0 || work <= 0 {
        return road;
    }
    // Округление вверх, а не вниз: недоделанное очко — это ещё один тик в поле,
    // а срок, обнулённый делением, означал бы вылазку без работы.
    let paws = paws as i32;
    road + (work + paws - 1) / paws
}

/// Стадия ушедшей вылазки (§12.168): дорога туда → работа на месте → дорога
/// назад. Второго экземпляра в JS быть не должно (инвариант 14). Работы на
/// месте может не быть вовсе (`work: 0`) — тогда «работают» не наступает никогда.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Phase {
    /// Идут к месту.
    Travel,
    /// Работают на месте.
    Work,
    /// Пришли, а проход занят (§12.650).
    Wait,
    /// Возвращаются на базу.
    Back,
}

impl Phase {
    /// Тег для снимка. Слово по нему подбирает вид: ядро не занимается
    /// подписями (то же деление, что у календаря, §12.46).
    pub(crate) fn tag(self) -> &'static str {
        match self {
            Phase::Travel => "travel",
            Phase::Work => "work",
            Phase::Wait => "wait",
            Phase::Back => "back",
        }
    }
}

/// Стадия отряда снаружи — по его делу (§12.529), одна на все вылазки (§12.530).
/// `None` — стоит на гексе: ни дороги, ни работы.
pub(crate) fn field_phase(field: &Field) -> Option<Phase> {
    match (field.moving(), field.goal) {
        (_, Goal::Home) => Some(Phase::Back),
        (true, _) => Some(Phase::Travel),
        (false, Goal::Work) if field.waiting() => Some(Phase::Wait),
        (false, Goal::Work) => Some(Phase::Work),
        (false, Goal::Stand) => None,
    }
}

/// Докуда сделана работа на месте, в тысячных (§12.397); ноль — ещё идут,
/// тысяча — отработали и идут домой с исходом.
pub(crate) fn field_done(m: &Mission) -> i32 {
    let field = &m.field;
    if m.verdict.is_some() {
        1000
    } else if field.working() {
        (field.work_span - field.work) * 1000 / field.work_span.max(1)
    } else {
        0
    }
}

/// Что впереди у вылазки, которую ведёт дежурный (§12.515, §12.516): сколько
/// тиков она ещё пробудет снаружи и сколько из них — дорога, с обратной.
/// Работа и стоянка связь не прерывают. Отряд, который ждёт приказов, стоит
/// сколько угодно, поэтому срок есть только у идущего домой и у приказа
/// «выполни и вернись». `None` — вести некого: отряд на базе либо вылазка без
/// стола (`solo`, §12.468).
pub(crate) fn time_ahead(m: &Mission, pace: i32, sites: &SiteRules) -> Option<(i32, i32)> {
    if m.solo || !m.gone {
        return None;
    }
    let len = hex_len(pace, 0);
    let stay = if m.field.back || m.field.goal == Goal::Home {
        trip_left(m, len, sites)
    } else {
        i32::MAX
    };
    Some((stay, road_left(m, len, sites)))
}

/// Срок вылазки, если радист продержит связь всю дорогу (§12.277, §12.278):
/// дорога туда и обратно проходится в `(100 + boost) / 100` раза быстрее, работа
/// — как была. Это прогноз для штаба, а не правило: срез идёт по тикам
/// дежурства (`run_missions`), и ушедший на полпути радист срежет меньше.
pub(crate) fn linked_span(travel: i32, span: i32, boost: i32) -> i32 {
    if boost <= 0 {
        return span;
    }
    let walked = (travel * 100 + 100 + boost - 1) / (100 + boost);
    span - (travel - walked)
}
