//! Рассадка: ученик по приписке, учитель к нему и учёба в простое (§12.314).

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;
use crate::needs::release_work;
use crate::path::{Reach, find_path};
use crate::slots::owners_of;

use super::desks::{desk_cap, desk_cells, lectern_of, lessons_of, nearest_desk};
use super::tutor::{Tutor, TutorFlags, in_lesson, may_tutor, tutor_cands, tutor_for};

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
        Free,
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
        .filter(|m| !m.gone)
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
        (Entity, &UnitId, &Position, Option<&Skills>),
        (
            Without<Rest>,
            Without<Study>,
            Without<Equipping>,
            Without<Eating>,
            Without<Refilling>,
            Without<Healing>,
            Without<Treating>,
            Without<Squad>,
            Without<OnDuty>,
            Without<Away>,
        ),
    >,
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
            .map(|(e, id, p, skills)| (false, e, id, p, skills));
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
        commands.queue(move |w: &mut World| release_work(w, cat_e));
        let path = find_path(&map, &tiles, at, lectern).unwrap_or_default();
        commands.entity(cat_e).insert((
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
        (Free, Without<Order>),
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
        .filter(|m| !m.gone)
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
