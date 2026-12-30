//! Учитель: кто кого может научить и почему не придёт (§12.258, §12.344).

use bevy_ecs::prelude::*;
use bevy_ecs::query::QueryData;

use crate::components::*;
use crate::map::BaseMap;
use crate::slots::Owners;

use super::desks::lectern_of;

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

/// Учитель за своей кафедрой — дошедший или ещё идущий к ней.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Teacher {
    pub(crate) lectern: (i32, i32),
    /// Домен урока: кафедру учитель держит одним (§12.290).
    pub(crate) skill: usize,
    pub(crate) xp: i32,
}

impl Teacher {
    /// Учит ли он ученика, чья кафедра — `lectern`, этому домену (§12.258).
    ///
    /// **Одно выражение** (инвариант 14, §12.644) на удержание учителя, на учёбу
    /// ученика, на учёбу в простое и на слово «ждёт учителя» в снимке. Дошёл ли
    /// учитель, спрашивают отдельно: ученик правила «в простое» встаёт, только
    /// когда учителя нет вовсе, а учится всякий лишь при дошедшем.
    pub(crate) fn teaches(
        &self,
        rules: &SkillRules,
        lectern: (i32, i32),
        skill: usize,
        pupil_xp: i32,
    ) -> bool {
        self.lectern == lectern && self.skill == skill && may_tutor(rules, skill, self.xp, pupil_xp)
    }
}

/// Признаки занятости кандидата в учителя (§12.344, §12.345) — одним запросом на всех,
/// чтобы `Gone::of` читал везде одно и то же. `Study` здесь нет: `study` держит его на
/// запись, и кафедру учителя передают отдельно.
#[derive(QueryData)]
pub(crate) struct TutorFlags {
    away: Has<Away>,
    squad: Has<Squad>,
    duty: Has<OnDuty>,
    heal: Has<Healing>,
    rest: Has<Rest>,
    treat: Has<Treating>,
    errand: Errand,
}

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
        flags: TutorFlagsItem,
        teaching: Option<(i32, i32)>,
        learning: bool,
        lectern: Option<(i32, i32)>,
    ) -> Option<Gone> {
        if flags.away {
            Some(Gone::Field)
        } else if flags.squad {
            Some(Gone::Squad)
        } else if flags.duty {
            Some(Gone::Radio)
        } else if flags.heal {
            Some(Gone::Heal)
        } else if flags.rest {
            Some(Gone::Sleep)
        } else if teaching.is_some_and(|t| Some(t) != lectern) {
            Some(Gone::Class)
        } else if learning {
            Some(Gone::Lesson)
        } else if flags.errand.any() || flags.treat {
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
