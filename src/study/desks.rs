//! Парты: где они, чьи заняты и можно ли за них сесть.

use crate::components::*;
use crate::map::BaseMap;
use crate::path::Reach;
use crate::skills::xp_ceiling;
use crate::slots::{Owners, seats_at};

/// Докуда доводит парта **этого** кота: ниже из двух пределов — потолка парты
/// (§12.18) и врождённого (§12.42). Первый — свойство домена, второй — кота.
pub(crate) fn desk_cap(rules: &SkillRules, stats: Option<&Stats>, skill: usize) -> i32 {
    rules.taught_cap(skill).min(xp_ceiling(rules, stats, skill))
}

/// Место учителя у парты `desk` (§12.258): клетка `lectern` того же
/// объекта-штампа. `None` — у парты места учителя нет, и она учит сама, как до
/// §12.258 (так живут схемы тестов и одиночная клетка вне штампа).
pub(crate) fn lectern_of(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    desk: (i32, i32),
) -> Option<(i32, i32)> {
    seats_at(map, tiles, owners, desk, TileRules::is_lectern)
        .into_iter()
        .next()
}

/// Сколько учеников **сидит** у каждого места учителя (§12.287): по
/// клеткам дошедших до своей парты. Одно выражение на расход учителя (`tire`)
/// и на снимок — разойдись они, и панель говорила бы «устаёт ×2» про учителя,
/// который тратит как за обычной работой.
///
/// Места учителя без единого ученика в ответ не идут: спрашивающему ноль и
/// отсутствие значат одно.
pub(crate) fn class_sizes(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    seated: &[(i32, i32)],
) -> Vec<((i32, i32), usize)> {
    let mut out: Vec<((i32, i32), usize)> = Vec::new();
    for &spot in seated {
        let Some(at) = lectern_of(map, tiles, owners, spot) else {
            continue;
        };
        match out.iter_mut().find(|(l, _)| *l == at) {
            Some((_, n)) => *n += 1,
            None => out.push((at, 1)),
        }
    }
    out
}

/// Клетки парт этого домена на карте — в порядке обхода, а не по расстоянию.
///
/// Только **достроенных** (§12.282): у большой парты клетки строятся порознь,
/// и место ученика вставало раньше стола — недостроенная парта уже учила.
///
/// Отдельным выражением, потому что спрашивают о них двое и о разном: ворота —
/// «есть ли они вообще», выбор парты — «какая ближе».
pub(crate) fn desk_cells<'a>(
    map: &'a BaseMap,
    tiles: &'a TileRules,
    owners: &'a Owners,
    skill: usize,
) -> impl Iterator<Item = (i32, i32)> + 'a {
    (0..map.height)
        .flat_map(|y| (0..map.width).map(move |x| (x, y)))
        .filter(move |&(x, y)| tiles.teaches(map.tile_at(x, y), skill) && owners.finished_at(x, y))
}

/// Идущие уроки: `(место учителя, домен)` по всем, кто сидит или идёт на
/// место учителя (§12.258). Учитель держит кафедру одним доменом (§12.290).
pub(crate) fn lessons_of<'a>(
    studies: impl IntoIterator<Item = &'a Study>,
) -> Vec<((i32, i32), usize)> {
    studies
        .into_iter()
        .filter(|s| s.teacher)
        .map(|s| (s.spot, s.skill))
        .collect()
}

/// Закрыта ли парта `desk` для домена `skill` чужим уроком (§12.326): за её
/// кафедрой учитель **другого** домена. Сесть туда значило бы сидеть без дела
/// весь чужой урок — учитель у кафедры один и учит одному (§12.290), — поэтому
/// такое место для этого домена считается занятым: ученик из очереди ждёт за
/// работой, а сядет, когда кафедра освободится. Парта без кафедры не
/// закрывается ничем.
pub(crate) fn lesson_bars(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    desk: (i32, i32),
    skill: usize,
    lessons: &[((i32, i32), usize)],
) -> bool {
    lectern_of(map, tiles, owners, desk)
        .is_some_and(|at| lessons.iter().any(|&(l, k)| l == at && k != skill))
}

/// Ближайшая свободная парта по **уже готовому** обходу.
///
/// Обход отдаётся снаружи, потому что снимок считает ворота по всем доменам
/// сразу: `Reach::all` — это два вектора на всю карту, и строить его на каждый
/// домен значило бы гонять BFS шесть раз на кота каждым кадром.
///
/// Свободна — значит не занята учеником и не закрыта чужим уроком
/// (`lesson_bars`, §12.326).
pub(crate) fn nearest_desk_at(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    reach: &Reach,
    skill: usize,
    taken: &[(i32, i32)],
    lessons: &[((i32, i32), usize)],
) -> Option<(i32, i32)> {
    desk_cells(map, tiles, owners, skill)
        .filter(|cell| !taken.contains(cell))
        .filter(|&cell| !lesson_bars(map, tiles, owners, cell, skill, lessons))
        .filter_map(|(x, y)| reach.dist_at(x, y).map(|d| (d, (x, y))))
        .min_by_key(|&(d, _)| d)
        .map(|(_, cell)| cell)
}

/// Ближайшая свободная парта нужного домена; `None` — их нет или не дойти.
///
/// Занятые перечисляет вызывающий: занятость парты держит `Study` ученика, как
/// занятость лежанки держит `Rest` спящего (§12.20). Делить парту нельзя по той
/// же причине — иначе их число ни на что не влияет.
pub(crate) fn nearest_desk(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    skill: usize,
    from: (i32, i32),
    taken: &[(i32, i32)],
    lessons: &[((i32, i32), usize)],
) -> Option<(i32, i32)> {
    let reach = Reach::all(map, tiles, from);
    nearest_desk_at(map, tiles, owners, &reach, skill, taken, lessons)
}

/// Ворота обучения: куда сажать — или почему нельзя.
///
/// **Одно выражение на фасад и на снимок** (инвариант 14). У `Sim::teach` пять
/// отказов, и один из них — «свободная парта есть, но до неё не дойти» — виду
/// невыразим вовсе: считать достижимость в JS значит завести второй экземпляр
/// правила, который однажды покажет живой кнопку, отклонённую фасадом.
///
/// Наружу едет **тег**, а слово по нему подбирает вид (§12.53) — ровно то же
/// деление, что у `missions::Phase` (§12.168): ядро не занимается подписями.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Desk {
    /// Сажать сюда.
    Open((i32, i32)),
    /// Домену за партой не учат вовсе («Стройка»): он растёт только работой.
    Untaught,
    /// Кота нет на базе (§12.22) — и с §12.343 это **не отказ, а очередь**,
    /// как `Taken`: приписка (`Enrolled`) переживает вылазку, а сядет кот
    /// сам, когда вернётся (`assign_study` ушедших не берёт). Свой тег, а не
    /// `Taken`, потому что ждут здесь другого — возвращения, а не парты.
    Away,
    /// Парта его уже ничему не научит: дальше только практика.
    Topped,
    /// Парт этого домена на базе нет ни одной.
    Missing,
    /// Парты есть и до них дойти можно, но все заняты: кот **встаёт в
    /// очередь** (§12.325) — запись ставится, а сядет он, когда парта
    /// освободится. Это не отказ, а ответ «когда».
    Taken,
    /// Парты есть, но до свободной не дойти и занятой, которая освободится,
    /// на пути тоже нет: очередь ждала бы вечно, поэтому это отказ (§12.325).
    /// Чинится стройкой, а не ожиданием — отсюда отдельное слово.
    Far,
}

impl Desk {
    /// Тег для снимка; у открытых ворот его нет — пустая строка и есть «можно».
    pub(crate) fn tag(self) -> &'static str {
        match self {
            Desk::Open(_) => "",
            Desk::Untaught => "untaught",
            Desk::Away => "away",
            Desk::Topped => "topped",
            Desk::Missing => "nodesk",
            Desk::Taken => "taken",
            Desk::Far => "far",
        }
    }
}

/// Порядок проверок значим и повторяет порядок отказов, который был у
/// `Sim::teach` россыпью: сперва про домен, потом про кота, потом про парты.
/// Обратный порядок сказал бы «парт нет» про домен, которому и не учат.
///
/// **«Парт нет» и «все заняты» — разные ответы**: первый чинится стройкой,
/// второй ожиданием, и слить их в одно «нельзя» значило бы отказ без причины.
pub(crate) fn desk_gate(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    rules: &SkillRules,
    reach: &Reach,
    skills: Option<&Skills>,
    stats: Option<&Stats>,
    skill: usize,
    away: bool,
    taken: &[(i32, i32)],
    lessons: &[((i32, i32), usize)],
) -> Desk {
    if rules.taught_cap(skill) <= 0 {
        return Desk::Untaught;
    }
    // Предел у каждого кота свой: парта доводит до `taught`, но не выше
    // врождённого (§12.42). Доученного она не берёт — отправленный за неё кот
    // встал бы с неё в тот же тик, а игрок прочёл бы это как поломку.
    //
    // **Раньше, чем «нет на базе»** (§12.342): потолок постоянный — это
    // «закрыто навсегда» (§12.156), — а вылазка кончится. Спроси ворота
    // сперва про отсутствие, и доученный кот в поле получал `away`: вид
    // показывал ему погашенную «Учить» и живую галочку «в простое», то есть
    // обещал учёбу, которой не будет и после возвращения.
    if skills.map_or(0, |s| s.xp_of(skill)) >= desk_cap(rules, stats, skill) {
        return Desk::Topped;
    }
    if desk_cells(map, tiles, owners, skill).next().is_none() {
        return Desk::Missing;
    }
    // Ушедший встаёт в очередь (§12.343), но **после** «парт нет»: запись к
    // партам, которых на базе нет, ждала бы не возвращения, а стройки, и
    // слово про возвращение было бы неправдой. Достижимость у него не
    // спрашиваем: где он встанет, вернувшись, сейчас не знает никто.
    if away {
        return Desk::Away;
    }
    if let Some(spot) = nearest_desk_at(map, tiles, owners, reach, skill, taken, lessons) {
        return Desk::Open(spot);
    }
    // Свободной достижимой нет. Очередь осмысленна, только если до какой-то
    // парты дойти можно вообще — тогда она освободится, и `assign_study`
    // посадит кота сам (§12.325). Иначе ждать нечего.
    if desk_cells(map, tiles, owners, skill).any(|(x, y)| reach.dist_at(x, y).is_some()) {
        Desk::Taken
    } else {
        Desk::Far
    }
}
