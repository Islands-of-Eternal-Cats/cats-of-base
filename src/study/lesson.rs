//! Урок: держит ученика и учителя на местах, пока есть чему учить.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;
use crate::path::find_path;
use crate::slots::{Owners, owners_of};

use super::desks::{desk_cap, lectern_of, lesson_bars, lessons_of, nearest_desk};
use super::tutor::{Gone, Teacher, Tutor, TutorFlags, in_lesson, tutor_for};

/// Класс, каким его застал тик: правила, кафедры, учителя и ученики.
struct Class<'a> {
    map: &'a BaseMap,
    tiles: &'a TileRules,
    rules: &'a SkillRules,
    owners: &'a Owners,
    /// Учителя и дошёл ли каждый до кафедры (§12.258).
    teachers: Vec<(Teacher, bool)>,
    /// Ученики у кафедр: `(кафедра его парты, домен, опыт)`. Домен едет и тут, и у
    /// учителя (§12.290): за одной партой учат разному, и учитель «Науки» ученику
    /// «Связи» не учитель.
    pupils: Vec<((i32, i32), usize, i32)>,
    /// Идущие уроки: `(кафедра, домен)` — ими закрыты чужие парты (§12.326).
    lessons: Vec<((i32, i32), usize)>,
}

/// Кот за партой или у кафедры глазами урока.
struct Sitter<'a> {
    at: (i32, i32),
    task: &'a Study,
    walking: bool,
    /// Опыт в домене урока.
    xp: i32,
    /// Докуда его доводит парта (`desk_cap`).
    cap: i32,
}

/// Что урок решил про кота в этот тик.
enum Turn {
    /// Идёт или ждёт — менять нечего.
    Wait,
    /// Сидит и учится.
    Learn,
    /// Встаёт. Приписка (`Enrolled`) остаётся: `assign_study` посадит снова.
    Rise,
    /// Доучился: встаёт и с приписки снимается.
    Schooled,
    /// Пересаживается за другую парту.
    Reseat((i32, i32)),
    /// Идёт к своему месту.
    Walk(Vec<(i32, i32)>),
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
    // Правим по ходу: пересевший занимает парту сразу, иначе двое, чьи парты снесли
    // в один тик, выбрали бы одну и ту же (§12.628).
    let mut taken: Vec<(i32, i32)> = students
        .iter()
        .filter(|(_, _, s, ..)| !s.teacher)
        .map(|(_, _, s, ..)| s.spot)
        .collect();
    let owners = owners_of(&map, &structures, &placed);
    let mut teachers: Vec<(Teacher, bool)> = Vec::new();
    let mut pupils: Vec<((i32, i32), usize, i32)> = Vec::new();
    for (_, p, s, path, skills, ..) in students.iter() {
        let xp = skills.map_or(0, |k| k.xp_of(s.skill));
        if s.teacher {
            let teacher = Teacher {
                lectern: s.spot,
                skill: s.skill,
                xp,
            };
            teachers.push((teacher, path.is_none() && (p.x, p.y) == s.spot));
        } else if let Some(lectern) = lectern_of(&map, &tiles, &owners, s.spot) {
            pupils.push((lectern, s.skill, xp));
        }
    }
    let studies: Vec<(Entity, (i32, i32), bool)> = students
        .iter()
        .map(|(e, _, s, ..)| (e, s.spot, s.teacher))
        .collect();
    let learning = in_lesson(&map, &tiles, &owners, &studies);
    let class = Class {
        map: &map,
        tiles: &tiles,
        rules: &rules,
        owners: &owners,
        lessons: lessons_of(students.iter().map(|(_, _, s, ..)| s)),
        teachers,
        pupils,
    };

    // По `id`: свободная парта может быть одна, и решать порядком ECS нельзя (§11).
    let mut queue: Vec<(&str, Entity)> = cats
        .iter()
        .filter(|(e, ..)| students.contains(*e))
        .map(|(e, id, ..)| (id.0.as_str(), e))
        .collect();
    queue.sort_unstable();

    for (_, cat_e) in queue {
        let Ok((_, pos, mut task, path, skills, stats, record)) = students.get_mut(cat_e) else {
            continue;
        };
        let xp = skills.map_or(0, |k| k.xp_of(task.skill));
        let at = (pos.x, pos.y);
        let sitter = Sitter {
            at,
            task: &task,
            walking: path.is_some(),
            xp,
            cap: desk_cap(&rules, stats, task.skill),
        };
        let turn = if task.teacher {
            class.teacher_turn(&sitter)
        } else {
            class.pupil_turn(&sitter, &taken, |lectern| {
                let cands = cats.iter().filter_map(|(e, id, sk, flags)| {
                    let at = teaching.iter().find(|(t, _)| *t == e).map(|(_, s)| *s);
                    let gone = Gone::of(flags, at, learning.contains(&e), Some(lectern));
                    Some((e, id.0.as_str(), sk?, gone))
                });
                tutor_for(&rules, task.skill, cat_e, xp, cands) == Tutor::Comes
            })
        };
        let mut cat = commands.entity(cat_e);
        match turn {
            Turn::Wait => {}
            Turn::Learn => {
                cat.insert(Worked(task.skill));
            }
            Turn::Rise => {
                cat.remove::<(Study, Path, Stride)>();
            }
            // Вместе с задачей снимается и приписка (§12.84): она значит «вернись
            // за парту, когда освободишься», а возвращаться уже незачем — иначе кот
            // ходил бы к ней вечно и вечно вставал бы с неё.
            Turn::Schooled => {
                // Первая из двух веток исчерпания: досидел за партой сам. Отметка
                // идемпотентна, поэтому обе ветки безопасно зовут одно и то же.
                if let Some(mut record) = record {
                    record.note_schooled(task.skill);
                }
                cat.remove::<(Study, Enrolled)>();
            }
            Turn::Reseat(spot) => {
                taken.push(spot);
                task.spot = spot;
                // Старый маршрут вёл к снесённой парте: оставить его — значит
                // сперва сходить туда, где учиться уже нечему.
                match find_path(&map, &tiles, at, spot) {
                    Some(steps) if !steps.is_empty() => {
                        cat.insert(Path { steps });
                    }
                    _ => {
                        cat.remove::<(Path, Stride)>();
                    }
                }
            }
            Turn::Walk(steps) => {
                cat.insert(Path { steps });
            }
        }
    }
}

impl Class<'_> {
    /// Учитель (§12.258): держится, пока за его партой сидит ученик, которому
    /// он ещё может что-то дать. Опыта за это он не получает — учить значит
    /// не расти самому, в этом и цена решения игрока.
    fn teacher_turn(&self, cat: &Sitter) -> Turn {
        let spot = cat.task.spot;
        let me = Teacher {
            lectern: spot,
            skill: cat.task.skill,
            xp: cat.xp,
        };
        let needed = self.tiles.is_lectern(self.map.tile_at(spot.0, spot.1))
            && self
                .pupils
                .iter()
                .any(|&(at, skill, xp)| me.teaches(self.rules, at, skill, xp));
        if !needed {
            return Turn::Rise;
        }
        self.walk_on(cat)
    }

    /// Ученик. Порядок проверок значим: сперва — есть ли ещё чему учиться, потом —
    /// будет ли у кого, и только потом — цела ли парта.
    ///
    /// `comes` — придёт ли учитель к этой кафедре (`tutor_for`).
    fn pupil_turn(
        &self,
        cat: &Sitter,
        taken: &[(i32, i32)],
        comes: impl FnOnce((i32, i32)) -> bool,
    ) -> Turn {
        let Study {
            spot, skill, auto, ..
        } = *cat.task;
        // Доучился: дальше парта не помогает, и держать за ней кота — значит
        // молча отнимать у базы работника. Предел здесь двойной: докуда доводит
        // парта (§12.18) и докуда пускает врождённый параметр (§12.42) —
        // тупому коту парта помогает меньше, а не дольше.
        if cat.xp >= cat.cap {
            return Turn::Schooled;
        }
        // Кафедру его парты занял учитель другого домена (§12.326): урок за
        // ней чужой, и сидеть тут — простоять его целиком. Встаёт, а сядет снова,
        // когда кафедра освободится или найдётся другая парта. Так же уходит и
        // ученик, который сел раньше, чем пришёл чужой учитель.
        if lesson_bars(
            self.map,
            self.tiles,
            self.owners,
            spot,
            skill,
            &self.lessons,
        ) {
            return Turn::Rise;
        }
        let lectern = lectern_of(self.map, self.tiles, self.owners, spot);
        // Учителю не прийти (§12.344, §12.345): единственный, кто может учить,
        // ушёл в поле, в отряд, к рации, уснул, ранен, учит другой класс или
        // занят коротким делом. Ученик встаёт и идёт работать. Правило «в простое»
        // сюда не относится: его ученик учителя не ждёт и так (§12.314).
        if !auto && lectern.is_some_and(|at| !comes(at)) {
            return Turn::Rise;
        }
        // Парту могли снести, пока кот шёл: ищем другую свободную, а нет её —
        // учёба кончилась. Занятой считаем и свою, поэтому сравниваем с целью.
        if !self.tiles.teaches(self.map.tile_at(spot.0, spot.1), skill)
            || !self.owners.finished_at(spot.0, spot.1)
        {
            let others: Vec<(i32, i32)> = taken.iter().copied().filter(|&c| c != spot).collect();
            return nearest_desk(
                self.map,
                self.tiles,
                self.owners,
                skill,
                cat.at,
                &others,
                &self.lessons,
            )
            .map_or(Turn::Rise, Turn::Reseat);
        }
        // Ученик правила без учителя не ждёт, а встаёт (§12.314): сидеть за
        // партой без дела — это работник, которого база лишилась молча, а
        // учителя ему с работы не сорвёт никто.
        if auto && lectern.is_some_and(|at| !self.taught(at, skill, cat.xp, false)) {
            return Turn::Rise;
        }
        if cat.walking || cat.at != spot {
            return self.walk_on(cat);
        }
        // У парты со своим местом учителя учатся только при учителе и только
        // до его уровня минус один (§12.258). Нет его — ждём: ученика
        // приписал игрок, и сидит он без дела ровно по этой причине.
        if lectern.is_none_or(|at| self.taught(at, skill, cat.xp, true)) {
            Turn::Learn
        } else {
            Turn::Wait
        }
    }

    /// Есть ли у кафедры учитель этому ученику; `here` — нужен уже дошедший.
    fn taught(&self, lectern: (i32, i32), skill: usize, xp: i32, here: bool) -> bool {
        self.teachers
            .iter()
            .any(|(t, came)| (*came || !here) && t.teaches(self.rules, lectern, skill, xp))
    }

    /// Дойти до своего места, если кот не там и не в пути: маршрут оборвался —
    /// кота выбросило из ямы или парту перенесли.
    fn walk_on(&self, cat: &Sitter) -> Turn {
        if cat.walking || cat.at == cat.task.spot {
            return Turn::Wait;
        }
        find_path(self.map, self.tiles, cat.at, cat.task.spot).map_or(Turn::Wait, Turn::Walk)
    }
}
