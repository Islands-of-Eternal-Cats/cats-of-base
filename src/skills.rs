//! Навыки: рост от работы и от обучения (§12.17, §12.18 concept.md).
//!
//! Навык — домен работы, а не действие игрока: стройка и снос это один навык,
//! потому что и джоб у них один. Растёт навык от самой работы, поэтому набор
//! навыков задаётся рулсетом, а не полями компонента — иначе каждый новый
//! домен лез бы в компонент, снапшот и UI.
//!
//! Начисление живёт здесь одной системой: система работы только вешает маркер
//! `Worked`. Правило роста, потолок и кривая не расползаются по работам.
//!
//! **Врождённый параметр живёт здесь же** (§12.19, §12.42): он не третья
//! система, а предел, в который упираются обе, — «докуда доучишься». Растёт
//! навык от работы, а докуда он вырастет, решено при рождении кота, и потому
//! потолок опыта у каждого кота свой.
//!
//! **Обучение — вторая система этого же модуля**, потому что это работа,
//! продукт которой сам навык (§12.18). Рост от работы не умеет стартовать сам:
//! чтобы набрать опыт исследования, надо уже уметь исследовать, — а «Наука»
//! ещё и допуск, без неё кот не исследует никак, а не медленно. Кот идёт на
//! клетку с `teaches`, стоит и тикает; `Worked` и `train_skills` те же самые.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;
use crate::needs::release_work;
use crate::path::{Reach, find_path};
use crate::slots::{Owners, owners_of, seats_at};

/// Домен «Стройка» — он же снос.
pub(crate) const SKILL_BUILD: &str = "build";

/// Домен «Вылазка»: растёт за каждый тик в поле и прибавляет отряду силы
/// (§12.23). Второй домен работы — тот самый триггер 19b, после которого
/// коты перестают быть взаимозаменяемыми.
pub(crate) const SKILL_RAID: &str = "raid";

/// Домен «Ремесло»: растёт от производства и **только ускоряет** его (§12.30).
/// Четвёртый домен работы и первый после «Стройки», у которого нет ни допуска,
/// ни парты: вход в него — сама работа.
pub(crate) const SKILL_CRAFT: &str = "craft";

/// Домен «Медицина»: растёт от лечения и **только ускоряет** его (§12.37).
/// Пятый домен работы и второй после «Ремесла», у которого нет ни допуска, ни
/// парты: без него раны заживают сами, просто дольше, — а допуск означал бы
/// базу, где выбывшего некому поднять.
pub(crate) const SKILL_MEDIC: &str = "medicine";

/// Домен «Связь»: растёт от дежурства на узле и прибавляет силы **чужой**
/// вылазке (§12.60). Шестой домен работы и единственный, чья польза достаётся
/// не тому, кто работает.
///
/// Отдельный домен, а не «Вылазка», **намеренно**: считай связь по «Вылазке» —
/// и лучшим связистом окажется лучший боец, то есть игрок ослаблял бы отряд ровно
/// тем, чем усиливает, и решение отменяло бы само себя. Врождённый предел у него
/// идёт от «Ума» (`demands`, §12.42): кого сажать к рации, решает голова, и у боя
/// это не отнимает ничего, кроме котовремени.
pub(crate) const SKILL_RELAY: &str = "relay";

/// Домен «Наука»: растёт от исследования и **работает допуском** — без уровня
/// кот за тему не берётся вовсе (§12.18, §12.26). Третий домен работы и первый,
/// в который нельзя войти без парты.
pub(crate) const SKILL_SCIENCE: &str = "science";

/// Очков опыта за тик работы. Опыт капает за тик, а не за готовый тайл: так он
/// не зависит от того, кто доделал чужой чертёж, и растёт ровно по правилу
/// «чем больше кот что-то делает, тем лучше умеет».
const XP_PER_TICK: i32 = 1;

/// Уровень навыка кота. Навыков у кота может не быть вовсе (тесты чужих
/// механик, коты из ASCII-схем) — это нулевой уровень, а не ошибка.
pub(crate) fn level_of(rules: &SkillRules, skills: Option<&Skills>, skill: usize) -> i32 {
    rules.level(skill, skills.map_or(0, |s| s.xp_of(skill)))
}

/// Значение врождённого параметра, которым домен ограничен (§12.42); ноль —
/// домен не ограничен вовсе либо параметра у кота нет.
fn stat_value(rules: &SkillRules, stats: Option<&Stats>, skill: usize) -> i32 {
    let Some(stat) = rules.0.get(skill).and_then(|r| r.stat) else {
        return 0;
    };
    stats.map_or(0, |s| s.value_of(stat))
}

/// Докуда этот кот вырастет в домене: предел уровня по врождённому параметру
/// (§12.42). Равен потолку навыка, если домен параметром не ограничен.
pub(crate) fn level_cap_of(rules: &SkillRules, stats: Option<&Stats>, skill: usize) -> i32 {
    rules.stat_level_cap(skill, stat_value(rules, stats, skill))
}

/// Потолок опыта этого кота в домене — с учётом врождённого параметра.
///
/// Одно место, где предел превращается в число: и рост от работы, и парта
/// упираются в него, а разошлись бы они молча — кот сидел бы за партой,
/// которая ничего ему не даёт.
pub(crate) fn xp_ceiling(rules: &SkillRules, stats: Option<&Stats>, skill: usize) -> i32 {
    rules.stat_xp_cap(skill, stat_value(rules, stats, skill))
}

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

/// Докуда учитель с таким опытом доводит ученика (§12.258): до уровня на
/// единицу ниже своего. Учить можно только тому, что знаешь лучше.
pub(crate) fn tutor_cap(rules: &SkillRules, skill: usize, teacher_xp: i32) -> i32 {
    let level = rules.level(skill, teacher_xp);
    rules.xp_for_level(skill, level - 1)
}

/// Может ли кот с опытом `teacher_xp` учить ученика с опытом `pupil_xp`
/// (§12.258, §12.269): у учителя есть порог домена (`tutor`), и знать он обязан
/// больше, чем ученик получит. Одно выражение на выбор учителя, на его
/// удержание у кафедры и на учёбу ученика — разойдись они, и учитель сидел бы
/// за кафедрой, от которой ученику ничего не достаётся.
pub(crate) fn may_tutor(rules: &SkillRules, skill: usize, teacher_xp: i32, pupil_xp: i32) -> bool {
    let floor = rules.0.get(skill).map_or(0, |r| r.tutor);
    rules.level(skill, teacher_xp) >= floor && tutor_cap(rules, skill, teacher_xp) > pupil_xp
}

/// Признаки занятости кандидата в учителя (§12.344, §12.345) — одним
/// кортежем на все запросы, чтобы `Gone::of` читал везде одно и то же:
/// поле, отряд, рация, сон, лечение и короткие дела (еда, сборы за
/// снаряжением, лечение раненого).
pub(crate) type TutorFlags = (
    Has<Away>,
    Has<Squad>,
    Has<OnDuty>,
    Has<Rest>,
    Has<Healing>,
    Has<Eating>,
    Has<Equipping>,
    Has<Treating>,
);

/// Почему подходящий учитель не придёт к парте сейчас (§12.344, §12.345).
/// Порядок вариантов — от самого долгого к самому короткому; из занятых
/// называем самого скорого.
///
/// С §12.345 сюда входит **всё**, что не даёт `assign_tutor` поднять кота к
/// кафедре в этот же тик, — сон, лечение и короткие дела тоже. Ученик,
/// севший ждать спящего учителя, ждал впустую, если тот, проснувшись, уходил
/// в отряд, — а между вылазками учитель только и делает, что спит.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Gone {
    /// В поле (`Away`): вернётся с вылазкой.
    Field,
    /// В отряде, который собирается (`Squad` без `Away`).
    Squad,
    /// Сидит у рации или за столом брифинга радистом (`OnDuty`).
    Radio,
    /// Лежит раненым (`Healing`).
    Heal,
    /// Спит (`Rest`).
    Sleep,
    /// Учит класс за другой партой.
    Class,
    /// Сам сидит учеником на идущем уроке (§12.347): `assign_tutor` такого с
    /// урока не снимает — запасным учителем он бывает, только пока сам ждёт.
    Lesson,
    /// Ест, идёт за снаряжением или лечит раненого — освободится скоро.
    Busy,
}

impl Gone {
    /// Тег для снимка (§12.53): слово подбирает вид.
    pub(crate) fn tag(self) -> &'static str {
        match self {
            Gone::Field => "field",
            Gone::Squad => "squad",
            Gone::Radio => "radio",
            Gone::Heal => "heal",
            Gone::Sleep => "sleep",
            Gone::Class => "class",
            Gone::Lesson => "lesson",
            Gone::Busy => "busy",
        }
    }

    /// Чем занят кот — по его компонентам; `None` — свободен для урока.
    /// `teaching` — кафедра, за которой он сейчас учит (или идёт учить).
    pub(crate) fn of(
        (away, squad, duty, rest, heal, eat, equip, treat): (
            bool,
            bool,
            bool,
            bool,
            bool,
            bool,
            bool,
            bool,
        ),
        teaching: Option<(i32, i32)>,
        learning: bool,
        lectern: Option<(i32, i32)>,
    ) -> Option<Gone> {
        if away {
            Some(Gone::Field)
        } else if squad {
            Some(Gone::Squad)
        } else if duty {
            Some(Gone::Radio)
        } else if heal {
            Some(Gone::Heal)
        } else if rest {
            Some(Gone::Sleep)
        } else if teaching.is_some_and(|t| Some(t) != lectern) {
            Some(Gone::Class)
        } else if learning {
            Some(Gone::Lesson)
        } else if eat || equip || treat {
            Some(Gone::Busy)
        } else {
            None
        }
    }
}

/// Придёт ли к парте учитель (§12.344).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Tutor {
    /// Есть кот, который может учить и не занят надолго: садиться.
    Comes,
    /// Учить может только занятый надолго; назван лучший из них.
    Gone(String, Gone),
    /// На базе нет ни одного кота, который мог бы научить этого ученика.
    Nobody,
}

/// **Одно выражение на рассадку, подъём из-за парты, `Sim::teach` и снимок**
/// (§12.344, инвариант 14): может ли к ученику прийти учитель.
///
/// Ученик за партой без учителя (§12.258) сидел сколько угодно — и если
/// единственный, кто может учить, ходит в поле, он сидел неделями. Теперь
/// он садится, только когда учитель **может прийти сейчас** — то есть когда
/// `assign_tutor` поднял бы его к кафедре в этот же тик: не в поле, не в
/// отряде (в том числе собирающемся), не у рации, не спит, не лежит раненым,
/// не учит другой класс и не занят коротким делом (еда, снаряжение, лечение
/// раненого). До §12.345 сон и еда считались паузой, которую ученик ждёт за
/// партой, — и между вылазками ученик ждал спящего бойца, который, проснувшись,
/// уходил в отряд. Теперь ученик работает, а к парте они идут вдвоём.
///
/// Кандидаты — `(кот, имя, навыки, чем занят)`, сам ученик среди них
/// отсекается. Учить может и другой ждущий ученик: таких `assign_tutor`
/// снимает с их парты (§12.258), поэтому ученик здесь — обычный кандидат.
pub(crate) fn tutor_for<'a>(
    rules: &SkillRules,
    skill: usize,
    pupil: Entity,
    pupil_xp: i32,
    cands: impl Iterator<Item = (Entity, &'a str, &'a Skills, Option<Gone>)>,
) -> Tutor {
    let mut best: Option<(std::cmp::Reverse<Gone>, i32, &str)> = None;
    for (e, id, skills, gone) in cands {
        let xp = skills.xp_of(skill);
        if e == pupil || !may_tutor(rules, skill, xp, pupil_xp) {
            continue;
        }
        let Some(gone) = gone else {
            return Tutor::Comes;
        };
        // Из занятых — тот, кто освободится раньше, потом сильнейший; ничью
        // решает имя (инвариант 9).
        let key = (std::cmp::Reverse(gone), -rules.level(skill, xp), id);
        if best.is_none_or(|(g, l, i)| key < (g, l, i)) {
            best = Some(key);
        }
    }
    match best {
        Some((std::cmp::Reverse(gone), _, id)) => Tutor::Gone(id.to_string(), gone),
        None => Tutor::Nobody,
    }
}

/// Кто сидит учеником на **идущем** уроке (§12.347): за партой без кафедры
/// (учит сама) или у кафедры, которую держит учитель — дошедший или идущий.
/// Такого `assign_tutor` в запасные учителя не берёт (`idle` у него — только
/// ученики у пустой кафедры), значит и `tutor_for` не вправе звать его
/// свободным: разойдись они — ученик садился бы ждать учителя, которого с
/// урока никто не снимет. На этом попались Йод и Антенна: она училась «Связи»
/// у Морзе, а для учеников «Науки» числилась свободной учительницей.
///
/// `studies` — `(кот, место, учитель ли)` всех `Study` мира.
pub(crate) fn in_lesson(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    studies: &[(Entity, (i32, i32), bool)],
) -> Vec<Entity> {
    let manned: Vec<(i32, i32)> = studies
        .iter()
        .filter(|(_, _, teacher)| *teacher)
        .map(|(_, spot, _)| *spot)
        .collect();
    studies
        .iter()
        .filter(|(_, spot, teacher)| {
            !teacher && lectern_of(map, tiles, owners, *spot).is_none_or(|at| manned.contains(&at))
        })
        .map(|(e, ..)| *e)
        .collect()
}

/// Кандидаты в учителя из запроса системы (§12.344) — в той форме, какую ждёт
/// `tutor_for`. `lectern` — кафедра, к которой зовут: учитель за ней же не
/// считается занятым чужим уроком.
#[allow(clippy::type_complexity)]
pub(crate) fn tutor_cands<'a>(
    q: &'a Query<(Entity, &UnitId, Option<&Skills>, TutorFlags, Option<&Study>)>,
    learning: &'a [Entity],
    lectern: Option<(i32, i32)>,
) -> impl Iterator<Item = (Entity, &'a str, &'a Skills, Option<Gone>)> + 'a {
    q.iter().filter_map(move |(e, id, skills, flags, study)| {
        let teaching = study.filter(|s| s.teacher).map(|s| s.spot);
        Some((
            e,
            id.0.as_str(),
            skills?,
            Gone::of(flags, teaching, learning.contains(&e), lectern),
        ))
    })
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

/// Сажает **приписанного** к парте кота, как только тот освободился (§12.84).
///
/// Раздачи здесь нет, как нет её и у `assign_relay`: система перебирает не
/// свободных котов, а приписки игрока (`Enrolled`). Никого не приписали — за
/// партами пусто, и это законное состояние.
///
/// **Стоит сразу за нуждами и экипировкой, до всех работ по базе.** Приписка,
/// уступающая чертежу, не значит ничего: работа на базе есть всегда, и
/// разбуженного ученика уводил бы первый же подвоз — та же причина, по которой
/// §12.34 поставила экипировку впереди стройки. Но нужды идут раньше: голодный
/// и раненый ученик сперва человек, а потом ученик.
///
/// **Доучившегося приписка отпускает здесь же.** Кот, которому парта больше
/// ничего не даёт, иначе ходил бы к ней вечно и вечно вставал бы с неё, — а
/// игрок читал бы это как кота, который «завис». Предел тот же двойной, что и
/// у самой учёбы (`desk_cap`): расходись они — приписка звала бы за парту,
/// с которой `study` поднимает в тот же тик.
///
/// Свободной парты может не быть: тогда кот просто работает и попробует
/// следующим тиком. Занятость парты держит `Study` ученика, как везде (§12.20),
/// поэтому отдельного реестра тут нет.
///
/// Ничью решает `id` кота, как во всех раздатчиках (инвариант 9): порядок
/// обхода сущностей ECS зависит от истории вставок и недетерминирован.
pub(crate) fn assign_study(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<SkillRules>,
    structures: Res<StructureRules>,
    placed: Query<&Structure>,
    mut commands: Commands,
    students: Query<&Study>,
    mut records: Query<&mut Record>,
    missions: Query<&Mission>,
    // Кто может прийти учить (§12.344): ученика без учителя не сажаем.
    tutors: Query<(Entity, &UnitId, Option<&Skills>, TutorFlags, Option<&Study>)>,
    free_cats: Query<
        (
            Entity,
            &UnitId,
            &Position,
            &Enrolled,
            Option<&Skills>,
            Option<&Stats>,
            Option<&Posted>,
        ),
        (
            Without<Assignment>,
            Without<Haul>,
            Without<Rest>,
            Without<Study>,
            Without<Researching>,
            Without<Crafting>,
            Without<Equipping>,
            Without<Eating>,
            Without<Healing>,
            Without<Treating>,
            Without<Squad>,
            Without<OnDuty>,
            Without<Away>,
            Without<Path>,
        ),
    >,
) {
    let mut taken: Vec<(i32, i32)> = students.iter().map(|s| s.spot).collect();
    let lessons = lessons_of(students.iter());
    let owners = owners_of(&map, &structures, &placed);

    // Радиста собирающегося отряда парта не берёт (§12.286): его снимает с дела
    // фасад перед цепочкой, чтобы за стол посадил `gather_squad`, — а стоя
    // раньше него, этот раздатчик возвращал бы его за парту тем же тиком.
    // Кот дрожал на месте, брифинг ждал радиста, класс — ученика.
    let gathering: Vec<(i32, i32)> = missions
        .iter()
        .filter(|m| m.left == 0)
        .map(|m| m.key())
        .collect();
    let mut idle: Vec<(&str, Entity, (i32, i32), usize, i32, i32)> = free_cats
        .iter()
        .filter(|(.., posted)| posted.is_none_or(|p| !gathering.contains(&p.spot)))
        .map(|(e, id, p, enrolled, skills, stats, _)| {
            let skill = enrolled.skill;
            (
                id.0.as_str(),
                e,
                (p.x, p.y),
                skill,
                skills.map_or(0, |s| s.xp_of(skill)),
                desk_cap(&rules, stats, skill),
            )
        })
        .collect();
    idle.sort_unstable_by_key(|&(id, ..)| id);

    let studies: Vec<(Entity, (i32, i32), bool)> = tutors
        .iter()
        .filter_map(|(e, .., st)| st.map(|s| (e, s.spot, s.teacher)))
        .collect();
    let learning = in_lesson(&map, &tiles, &owners, &studies);

    for (_, cat_e, at, skill, xp, cap) in idle {
        if xp >= cap {
            // Вторая из двух непересекающихся веток исчерпания приписки: этого
            // кота от парты уже увели (сон, рана, приказ), `Study` с него снят,
            // а потолка он достиг. Забудь её — и отметка в личном деле не
            // встанет ровно у того, кого увели на последнем очке.
            if let Ok(mut record) = records.get_mut(cat_e) {
                record.note_schooled(skill);
            }
            commands.entity(cat_e).remove::<Enrolled>();
            continue;
        }
        let Some(spot) = nearest_desk(&map, &tiles, &owners, skill, at, &taken, &lessons) else {
            continue; // парт нет, все заняты или не дойти — попробуем следующим тиком
        };
        // Учителю не прийти (§12.344) — за парту не садимся: ученик остаётся в
        // очереди и работает, а сядет, когда учитель освободится. Парта без
        // кафедры учит сама и учителя не ждёт.
        if let Some(lectern) = lectern_of(&map, &tiles, &owners, spot)
            && tutor_for(
                &rules,
                skill,
                cat_e,
                xp,
                tutor_cands(&tutors, &learning, Some(lectern)),
            ) != Tutor::Comes
        {
            continue;
        }
        taken.push(spot);
        let path = find_path(&map, &tiles, at, spot).unwrap_or_default();
        commands.entity(cat_e).insert((
            Study {
                skill,
                spot,
                teacher: false,
                auto: false,
            },
            Path { steps: path },
        ));
    }
}

/// Сажает **учителя** к парте, за которой ждёт ученик (§12.258).
///
/// Учитель садится сам — это и есть выбор игрока «учить или исследовать»:
/// приписав ученика, игрок срывает учёного с его дела, в том числе из
/// лаборатории. Садится **лучший** из тех, кто может научить этого ученика
/// хоть чему-то (уровень учителя минус один выше опыта ученика): ничью решает
/// `id`, как во всех раздатчиках (инвариант 9).
///
/// Срывает он только с работы — стройки, подвоза, науки, мастерской. Нужды
/// (сон, еда, рана, лечение) и отряд старше учёбы по тому же доводу, что у
/// `assign_study`: голодный учитель сперва человек. Дежурного у рации и
/// идущего одеваться не трогаем: у первого приписка игрока, второй уйдёт сам.
///
/// Учителя нет — ученик ждёт за партой (§12.258): игрок приписал его сам и
/// видит, почему он сидит без дела.
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
pub(crate) fn assign_tutor(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<SkillRules>,
    structures: Res<StructureRules>,
    placed: Query<&Structure>,
    mut commands: Commands,
    desks: Query<(&Study, Option<&Skills>)>,
    // Ученики, ждущие учителя, — запасные учителя (§12.258): два класса, где
    // каждый ученик учитель другому, иначе стоят вечно.
    pupils: Query<
        (Entity, &UnitId, &Position, &Study, Option<&Skills>),
        (Without<Rest>, Without<Healing>, Without<Away>),
    >,
    cats: Query<
        (
            Entity,
            &UnitId,
            &Position,
            Option<&Skills>,
            Option<&Assignment>,
            Option<&Haul>,
            Option<&Researching>,
            Option<&Crafting>,
        ),
        (
            Without<Rest>,
            Without<Study>,
            Without<Equipping>,
            Without<Eating>,
            Without<Healing>,
            Without<Treating>,
            Without<Squad>,
            Without<OnDuty>,
            Without<Away>,
        ),
    >,
    mut blueprints: Query<&mut Blueprint>,
    mut topics: Query<&mut Research>,
    mut orders: Query<&mut Craft>,
) {
    let owners = owners_of(&map, &structures, &placed);
    let seated: Vec<(i32, i32)> = desks
        .iter()
        .filter(|(s, _)| s.teacher)
        .map(|(s, _)| s.spot)
        .collect();
    // Места учителя без учителя: `(место учителя, домен, опыт ученика)`.
    // **Одна запись на место и домен, а не на ученика** (§12.287): у большой
    // парты учеников трое, и по записи на каждого к одной кафедре шли бы трое
    // учителей. Опыт берётся наименьший — учителю довольно научить хоть
    // кого-то из класса, ровно как `study` держит его за кафедрой. Домен в
    // ключе с §12.290: за одной партой учат и «Науку», и «Связь», и класс
    // вперемешку зовёт того, кто есть, — учитель один, учит он одному.
    //
    // Ученик правила «учёба в простое» учителя не зовёт (§12.314): срывать
    // ради него учёного с работы — та скрытая цена, от которой правило и
    // берёт только свободное время. Его учителя сажает `assign_self_study`.
    let mut waiting: Vec<((i32, i32), usize, i32)> = Vec::new();
    for (s, skills) in desks.iter().filter(|(s, _)| !s.teacher && !s.auto) {
        let Some(lectern) = lectern_of(&map, &tiles, &owners, s.spot) else {
            continue;
        };
        if seated.contains(&lectern) {
            continue;
        }
        let xp = skills.map_or(0, |k| k.xp_of(s.skill));
        match waiting
            .iter_mut()
            .find(|(at, k, _)| *at == lectern && *k == s.skill)
        {
            Some((_, _, least)) => *least = (*least).min(xp),
            None => waiting.push((lectern, s.skill, xp)),
        }
    }
    waiting.sort_unstable_by_key(|&(at, skill, _)| (at.1, at.0, skill));

    let mut taken: Vec<Entity> = Vec::new();
    let mut manned: Vec<(i32, i32)> = Vec::new();
    for (lectern, skill, pupil_xp) in waiting {
        if manned.contains(&lectern) {
            continue; // кафедру уже занял учитель другого домена этого класса
        }
        // Свободный учитель первым; нет его — ученик, который сам сидит без
        // учителя (§12.258). Он и так простаивает, а приписка к парте
        // (`Enrolled`) переживёт урок: отпустит класс — `assign_study` вернёт
        // его за парту. Без этой ветки Морзе ждал учителя «Науки», Антенна —
        // «Связи», и каждый был нужным учителем другому.
        let free = cats
            .iter()
            .filter(|(e, ..)| !taken.contains(e))
            .map(|(e, id, p, skills, ..)| (false, e, id, p, skills));
        let idle = pupils
            .iter()
            .filter(|(e, _, _, s, _)| {
                !s.teacher
                    && !taken.contains(e)
                    && lectern_of(&map, &tiles, &owners, s.spot)
                        .is_some_and(|at| !seated.contains(&at))
            })
            .map(|(e, id, p, _, skills)| (true, e, id, p, skills));
        let best = free
            .chain(idle)
            .filter_map(|(pupil, e, id, p, skills)| {
                let xp = skills.map_or(0, |k| k.xp_of(skill));
                may_tutor(&rules, skill, xp, pupil_xp)
                    .then(|| (pupil, -rules.level(skill, xp), id.0.as_str(), e, (p.x, p.y)))
            })
            .min();
        let Some((_, _, _, cat_e, at)) = best else {
            continue; // учить некому — ученик ждёт
        };
        taken.push(cat_e);
        manned.push(lectern);
        if let Ok((.., assignment, haul, researching, crafting)) = cats.get(cat_e) {
            release_work(
                &mut commands,
                cat_e,
                (assignment, haul, researching, crafting, None),
                &mut blueprints,
                &mut topics,
                &mut orders,
            );
        }
        let path = find_path(&map, &tiles, at, lectern).unwrap_or_default();
        commands
            .entity(cat_e)
            .remove::<(Assignment, Haul, Researching, Crafting, Stride)>()
            .insert((
                Study {
                    skill,
                    spot: lectern,
                    teacher: true,
                    auto: false,
                },
                Path { steps: path },
            ));
    }
}

/// Сажает за парту по правилу «учёба в простое» (§12.314): котов, которым
/// больше нечем заняться, — и учителя тоже только свободного.
///
/// **Стоит последним перед дремотой** (`assign_nap`) по её же доводу (§12.52):
/// «коту ничего не досталось» становится фактом только после всех раздатчиков
/// работы. Фильтр простоя у них один и тот же — разойдись он, и правило брало
/// бы котов, которых дремота свободными не считает.
///
/// **Пару сажает сам, одним ходом.** Пустое место учителя занимает свободный
/// кот, который может научить (`may_tutor`), — лучший по уровню, при равенстве
/// по `id`, как в `assign_tutor`. Учителя нет — ученик не садится: правило не
/// срывает с работы ни своего, ни чужого, а сидеть за партой в ожидании значило
/// бы молча отнимать у базы работника. Парта без места учителя учит сама.
///
/// **Очередь честная** (§12.269): сперва младший уровень, при равенстве — `id`
/// кота, у одного кота — младший из отмеченных навыков, затем порядок палитры.
/// Мест мало, и «всем по единичке» получается само.
///
/// Сеанс — один уровень, как у «Учить»: встаёт ученик в `train_skills`.
/// Приписки (`Enrolled`) у него нет — прерванный, он не вернётся за парту вперёд
/// работы, а дождётся следующего простоя.
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
pub(crate) fn assign_self_study(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<SkillRules>,
    structures: Res<StructureRules>,
    placed: Query<&Structure>,
    mut commands: Commands,
    desks: Query<(&Study, Option<&Skills>)>,
    missions: Query<&Mission>,
    idle: Query<
        (
            Entity,
            &UnitId,
            &Position,
            Option<&SelfStudy>,
            Option<&Enrolled>,
            Option<&Skills>,
            Option<&Stats>,
            Option<&Posted>,
        ),
        (
            Without<Assignment>,
            Without<Haul>,
            Without<Rest>,
            Without<Study>,
            Without<Researching>,
            Without<Crafting>,
            Without<Equipping>,
            Without<Eating>,
            Without<Healing>,
            Without<Treating>,
            Without<OnDuty>,
            Without<Squad>,
            Without<Away>,
            Without<Path>,
            Without<Order>,
        ),
    >,
) {
    // Правил нет почти никогда — и считать тогда нечего.
    if !idle
        .iter()
        .any(|(_, _, _, own, ..)| own.is_some_and(|s| !s.0.is_empty()))
    {
        return;
    }
    let owners = owners_of(&map, &structures, &placed);
    let mut taken: Vec<(i32, i32)> = desks
        .iter()
        .filter(|(s, _)| !s.teacher)
        .map(|(s, _)| s.spot)
        .collect();
    // Занятые места учителя: `(место, домен, опыт учителя)`.
    let mut manned: Vec<((i32, i32), usize, i32)> = desks
        .iter()
        .filter(|(s, _)| s.teacher)
        .map(|(s, k)| (s.spot, s.skill, k.map_or(0, |k| k.xp_of(s.skill))))
        .collect();
    // Радист собирающегося отряда сидит брифинг, а не урок (§12.286).
    let gathering: Vec<(i32, i32)> = missions
        .iter()
        .filter(|m| m.left == 0)
        .map(|m| m.key())
        .collect();
    let mut free: Vec<_> = idle
        .iter()
        .filter(|(.., posted)| posted.is_none_or(|p| !gathering.contains(&p.spot)))
        .map(|(e, id, p, own, enrolled, skills, stats, _)| {
            (
                id.0.as_str(),
                e,
                (p.x, p.y),
                own,
                enrolled.is_some(),
                skills,
                stats,
            )
        })
        .collect();
    free.sort_unstable_by_key(|&(id, ..)| id);

    // Кто чему хочет учиться: `(уровень, id, домен, кот, клетка, опыт)`.
    let mut wants: Vec<(i32, &str, usize, Entity, (i32, i32), i32)> = Vec::new();
    for &(id, e, at, own, enrolled, skills, stats) in &free {
        // Записанного игроком ведёт его запись (`assign_study`), а не правило.
        if enrolled {
            continue;
        }
        for &skill in own.map_or(&[][..], |s| s.0.as_slice()) {
            let xp = skills.map_or(0, |s| s.xp_of(skill));
            if rules.taught_cap(skill) > 0 && xp < desk_cap(&rules, stats, skill) {
                wants.push((rules.level(skill, xp), id, skill, e, at, xp));
            }
        }
    }
    wants.sort_unstable_by_key(|&(level, id, skill, ..)| (level, id, skill));

    let mut busy: Vec<Entity> = Vec::new();
    for (_, _, skill, cat_e, at, xp) in wants {
        if busy.contains(&cat_e) {
            continue; // уже сел — учеником другого навыка или учителем
        }
        let reach = Reach::all(&map, &tiles, at);
        let mut options: Vec<(i32, (i32, i32))> = desk_cells(&map, &tiles, &owners, skill)
            .filter(|cell| !taken.contains(cell))
            .filter_map(|(x, y)| reach.dist_at(x, y).map(|d| (d, (x, y))))
            .collect();
        options.sort_unstable();

        for (_, desk) in options {
            // Кто учит за этой партой: никто не нужен, уже сидит или найдётся.
            let tutor = match lectern_of(&map, &tiles, &owners, desk) {
                None => None,
                Some(lectern) => match manned.iter().find(|(at, ..)| *at == lectern) {
                    Some(&(_, k, t_xp)) if k == skill && may_tutor(&rules, skill, t_xp, xp) => None,
                    Some(_) => continue, // учит другому или этому коту не учитель
                    None => {
                        let mut able: Vec<_> = free
                            .iter()
                            .filter(|(_, e, ..)| *e != cat_e && !busy.contains(e))
                            .filter_map(|&(id, e, from, _, _, skills, _)| {
                                let t_xp = skills.map_or(0, |s| s.xp_of(skill));
                                may_tutor(&rules, skill, t_xp, xp)
                                    .then(|| (-rules.level(skill, t_xp), id, e, from, t_xp))
                            })
                            .collect();
                        able.sort_unstable_by_key(|&(level, id, ..)| (level, id));
                        let found = able.into_iter().find_map(|(_, _, e, from, t_xp)| {
                            find_path(&map, &tiles, from, lectern).map(|p| (e, t_xp, p))
                        });
                        let Some((tutor_e, t_xp, path)) = found else {
                            continue; // учить некому — правило ученика не сажает
                        };
                        Some((tutor_e, lectern, t_xp, path))
                    }
                },
            };
            if let Some((tutor_e, lectern, t_xp, path)) = tutor {
                busy.push(tutor_e);
                manned.push((lectern, skill, t_xp));
                commands.entity(tutor_e).insert((
                    Study {
                        skill,
                        spot: lectern,
                        teacher: true,
                        auto: true,
                    },
                    Path { steps: path },
                ));
            }
            busy.push(cat_e);
            taken.push(desk);
            let path = find_path(&map, &tiles, at, desk).unwrap_or_default();
            commands.entity(cat_e).insert((
                Study {
                    skill,
                    spot: desk,
                    teacher: false,
                    auto: true,
                },
                Path { steps: path },
            ));
            break;
        }
    }
}

/// Учеников за партой — держит и доводит до порога.
///
/// Раздатчика у обучения нет: **оно адресно** (§12.18). Правило §12.16 «игрок
/// размечает работу, исполнителя берёт симуляция» не нарушается, а получает
/// вторую границу после вылазки: обучение — не работа над базой, а решение о
/// судьбе конкретного кота, тот же случай, что приказ «иди туда».
///
/// Поэтому система делает ровно две вещи: держит ученика идущим к парте,
/// переживая изменения карты (как `gather_squad` держит отряд), и вешает
/// `Worked`, пока тот сидит. Опыт начисляет `train_skills` в конце цепочки —
/// одно правило роста на работу и на учёбу.
///
/// Дойдя до `taught`, кот встаёт сам: парта — вход в домен, дальше только
/// практика, иначе она заменяет работу и «чем больше делает, тем лучше»
/// перестаёт что-либо значить.
#[allow(clippy::too_many_arguments)]
pub(crate) fn study(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    rules: Res<SkillRules>,
    structures: Res<StructureRules>,
    placed: Query<&Structure>,
    mut commands: Commands,
    mut students: Query<(
        Entity,
        &Position,
        &mut Study,
        Option<&Path>,
        Option<&Skills>,
        Option<&Stats>,
        Option<&mut Record>,
    )>,
    // Кто может прийти учить (§12.344) — без `Study`: тот уже занят запросом
    // выше на запись, а кафедры учителей берём из него же.
    cats: Query<(Entity, &UnitId, Option<&Skills>, TutorFlags)>,
) {
    let teaching: Vec<(Entity, (i32, i32))> = students
        .iter()
        .filter(|(_, _, s, ..)| s.teacher)
        .map(|(e, _, s, ..)| (e, s.spot))
        .collect();
    let taken: Vec<(i32, i32)> = students
        .iter()
        .filter(|(_, _, s, ..)| !s.teacher)
        .map(|(_, _, s, ..)| s.spot)
        .collect();
    let owners = owners_of(&map, &structures, &placed);
    // Кто сидит на местах учителя (§12.258): `(место, опыт, дошёл ли)`. И кто
    // ждёт на партах: `(место учителя его парты, опыт)`.
    // Домен едет в обеих записях (§12.290): за одной партой учат разному, и
    // учитель «Науки» ученику «Связи» не учитель.
    let tutors: Vec<((i32, i32), usize, i32, bool)> = students
        .iter()
        .filter(|(_, _, s, ..)| s.teacher)
        .map(|(_, p, s, path, skills, ..)| {
            let here = path.is_none() && (p.x, p.y) == s.spot;
            (
                s.spot,
                s.skill,
                skills.map_or(0, |k| k.xp_of(s.skill)),
                here,
            )
        })
        .collect();
    let lessons: Vec<((i32, i32), usize)> = tutors
        .iter()
        .map(|&(spot, skill, ..)| (spot, skill))
        .collect();
    let studies: Vec<(Entity, (i32, i32), bool)> = students
        .iter()
        .map(|(e, _, s, ..)| (e, s.spot, s.teacher))
        .collect();
    let learning = in_lesson(&map, &tiles, &owners, &studies);
    let pupils: Vec<((i32, i32), usize, i32)> = students
        .iter()
        .filter(|(_, _, s, ..)| !s.teacher)
        .filter_map(|(_, _, s, _, skills, ..)| {
            let lectern = lectern_of(&map, &tiles, &owners, s.spot)?;
            Some((lectern, s.skill, skills.map_or(0, |k| k.xp_of(s.skill))))
        })
        .collect();

    for (cat_e, pos, mut task, path, skills, stats, record) in &mut students {
        // Учитель (§12.258): держится, пока за его партой сидит ученик, которому
        // он ещё может что-то дать. Опыта за это он не получает — учить значит
        // не расти самому, в этом и цена решения игрока.
        if task.teacher {
            let mine = skills.map_or(0, |k| k.xp_of(task.skill));
            let needed = tiles.is_lectern(map.tile_at(task.spot.0, task.spot.1))
                && pupils.iter().any(|&(at, skill, xp)| {
                    at == task.spot
                        && skill == task.skill
                        && may_tutor(&rules, task.skill, mine, xp)
                });
            if !needed {
                commands.entity(cat_e).remove::<(Study, Path, Stride)>();
            } else if path.is_none()
                && (pos.x, pos.y) != task.spot
                && let Some(steps) = find_path(&map, &tiles, (pos.x, pos.y), task.spot)
            {
                commands.entity(cat_e).insert(Path { steps });
            }
            continue;
        }

        // Доучился: дальше парта не помогает, и держать за ней кота — значит
        // молча отнимать у базы работника. Предел здесь двойной: докуда доводит
        // парта (§12.18) и докуда пускает врождённый параметр (§12.42) —
        // тупому коту парта помогает меньше, а не дольше.
        //
        // Вместе с задачей снимается и приписка (§12.84): она значит «вернись за
        // парту, когда освободишься», а возвращаться уже незачем — иначе кот
        // ходил бы к ней вечно и вечно вставал бы с неё.
        if skills.map_or(0, |s| s.xp_of(task.skill)) >= desk_cap(&rules, stats, task.skill) {
            // Первая из двух веток исчерпания: досидел за партой сам. Отметка
            // идемпотентна, поэтому обе ветки безопасно зовут одно и то же.
            if let Some(mut record) = record {
                record.note_schooled(task.skill);
            }
            commands.entity(cat_e).remove::<(Study, Enrolled)>();
            continue;
        }

        // Кафедру его парты занял учитель другого домена (§12.326): урок за
        // ней чужой, и сидеть тут — простоять его целиком. Встаёт, а приписка
        // (`Enrolled`) остаётся — `assign_study` посадит снова, когда кафедра
        // освободится или найдётся другая парта. Так же уходит и ученик,
        // который сел раньше, чем пришёл чужой учитель.
        if lesson_bars(&map, &tiles, &owners, task.spot, task.skill, &lessons) {
            commands.entity(cat_e).remove::<(Study, Path, Stride)>();
            continue;
        }

        // Учителю не прийти (§12.344, §12.345): единственный, кто может учить,
        // ушёл в поле, в отряд, к рации, уснул, ранен, учит другой класс или
        // занят коротким делом. Ученик встаёт и идёт работать, приписка остаётся — `assign_study` посадит его снова, когда
        // учитель освободится. Правило «в простое» сюда не относится: его
        // ученик учителя не ждёт и так (§12.314).
        if !task.auto
            && let Some(lectern) = lectern_of(&map, &tiles, &owners, task.spot)
        {
            let cands = cats.iter().filter_map(|(e, id, sk, flags)| {
                let at = teaching.iter().find(|(t, _)| *t == e).map(|(_, s)| *s);
                let gone = Gone::of(flags, at, learning.contains(&e), Some(lectern));
                Some((e, id.0.as_str(), sk?, gone))
            });
            let xp = skills.map_or(0, |s| s.xp_of(task.skill));
            if tutor_for(&rules, task.skill, cat_e, xp, cands) != Tutor::Comes {
                commands.entity(cat_e).remove::<(Study, Path, Stride)>();
                continue;
            }
        }

        // Парту могли снести, пока кот шёл: ищем другую свободную, а нет её —
        // учёба кончилась. Занятой считаем и свою, поэтому сравниваем с целью.
        if !tiles.teaches(map.tile_at(task.spot.0, task.spot.1), task.skill)
            || !owners.finished_at(task.spot.0, task.spot.1)
        {
            let others: Vec<(i32, i32)> =
                taken.iter().copied().filter(|&c| c != task.spot).collect();
            let Some(spot) = nearest_desk(
                &map,
                &tiles,
                &owners,
                task.skill,
                (pos.x, pos.y),
                &others,
                &lessons,
            ) else {
                commands.entity(cat_e).remove::<(Study, Path, Stride)>();
                continue;
            };
            task.spot = spot;
            // Старый маршрут вёл к снесённой парте: оставить его — значит
            // сперва сходить туда, где учиться уже нечему.
            match find_path(&map, &tiles, (pos.x, pos.y), spot) {
                Some(steps) if !steps.is_empty() => {
                    commands.entity(cat_e).insert(Path { steps });
                }
                _ => {
                    commands.entity(cat_e).remove::<(Path, Stride)>();
                }
            }
            continue;
        }

        // Ученик правила без учителя не ждёт, а встаёт (§12.314): сидеть за
        // партой без дела — это работник, которого база лишилась молча, а
        // учителя ему с работы не сорвёт никто.
        if task.auto
            && let Some(at) = lectern_of(&map, &tiles, &owners, task.spot)
        {
            let mine = skills.map_or(0, |k| k.xp_of(task.skill));
            let taught = tutors.iter().any(|&(spot, skill, xp, _)| {
                spot == at && skill == task.skill && may_tutor(&rules, task.skill, xp, mine)
            });
            if !taught {
                commands.entity(cat_e).remove::<(Study, Path, Stride)>();
                continue;
            }
        }

        if path.is_some() {
            continue; // ещё идёт
        }
        if (pos.x, pos.y) == task.spot {
            // У парты со своим местом учителя учатся только при учителе и только
            // до его уровня минус один (§12.258). Нет его — ждём: ученика
            // приписал игрок, и сидит он без дела ровно по этой причине.
            let lectern = lectern_of(&map, &tiles, &owners, task.spot);
            let learns = match lectern {
                None => true,
                Some(at) => {
                    let mine = skills.map_or(0, |k| k.xp_of(task.skill));
                    tutors.iter().any(|&(spot, skill, xp, here)| {
                        spot == at
                            && here
                            && skill == task.skill
                            && may_tutor(&rules, task.skill, xp, mine)
                    })
                }
            };
            if learns {
                commands.entity(cat_e).insert(Worked(task.skill));
            }
        } else if let Some(steps) = find_path(&map, &tiles, (pos.x, pos.y), task.spot) {
            // Маршрут оборвался — кота выбросило из ямы или парту перенесли.
            commands.entity(cat_e).insert(Path { steps });
        }
    }
}

/// Превращает маркеры «работал в этом тике» в опыт и снимает их.
///
/// Стоит в конце цепочки, а не сразу за `work_jobs`: маркер успевает поставить
/// любая система работы, в том числе будущая.
pub(crate) fn train_skills(
    rules: Res<SkillRules>,
    time: Res<SimTime>,
    mut commands: Commands,
    mut cats: Query<(
        Entity,
        &Worked,
        Option<&mut Skills>,
        Option<&Stats>,
        Option<&Study>,
        Option<&mut Record>,
    )>,
) {
    for (cat_e, worked, skills, stats, study, record) in &mut cats {
        // След маркера, переживающий тик: `Worked` снимается здесь же, а панель
        // кота собирается уже после цепочки и без следа не знала бы, какой из
        // доменов показывать (§12.17). Пишется он тут, потому что тут же
        // единственное место, где работа превращается в опыт.
        commands.entity(cat_e).insert(Trained {
            skill: worked.0,
            at: time.tick,
        });
        // Нет порогов — расти нечему: домена нет в рулсете либо он без уровней.
        // Потолок у каждого кота свой: врождённый параметр режет опыт, а не
        // показанный уровень (§12.42), — иначе кот копил бы очки, которые
        // никогда ни во что не превратятся.
        let cap = xp_ceiling(&rules, stats, worked.0);
        let (before, after) = match skills {
            Some(mut skills) => {
                let before = skills.xp_of(worked.0);
                skills.add_xp(worked.0, XP_PER_TICK, cap);
                (before, skills.xp_of(worked.0))
            }
            None => {
                let mut fresh = Skills::default();
                fresh.add_xp(worked.0, XP_PER_TICK, cap);
                let after = fresh.xp_of(worked.0);
                commands.entity(cat_e).insert(fresh);
                (0, after)
            }
        };
        // «Учить» — это один уровень (§12.269): ученик, поднявшийся за партой,
        // встаёт сам и отдаёт парту следующему. Запоминать цель незачем —
        // переход уровня виден ровно здесь, где опыт и растёт.
        if study.is_some_and(|s| !s.teacher && s.skill == worked.0)
            && rules.level(worked.0, after) > rules.level(worked.0, before)
        {
            // «Доучился» в деле — только на потолке парты, как и прежде.
            if after >= desk_cap(&rules, stats, worked.0)
                && let Some(mut record) = record
            {
                record.note_schooled(worked.0);
            }
            commands
                .entity(cat_e)
                .remove::<(Study, Enrolled, Path, Stride)>();
        }
        commands.entity(cat_e).remove::<Worked>();
    }
}
