//! Урок: держит ученика и учителя на местах, пока есть чему учить.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;
use crate::path::find_path;
use crate::slots::owners_of;

use super::desks::{desk_cap, lectern_of, lesson_bars, nearest_desk};
use super::tutor::{Gone, Tutor, TutorFlags, in_lesson, may_tutor, tutor_for};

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
            taken.push(spot);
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
