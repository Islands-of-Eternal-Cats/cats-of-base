//! Рассадка: ученик по приписке, учитель к нему и учёба в простое (§12.314).

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;
use crate::missions::gathering_keys;
use crate::needs::release_work;
use crate::path::{Reach, find_path};
use crate::slots::{Owners, Rooms};

use super::desks::{desk_cap, desk_cells, lectern_of, lessons_of, nearest_desk};
use super::tutor::{Teacher, Tutor, TutorFlags, in_lesson, may_tutor, tutor_cands, tutor_for};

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
    rooms: Rooms,
    rules: Res<SkillRules>,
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
    let (map, tiles) = (&*rooms.map, &*rooms.tiles);
    let mut taken: Vec<(i32, i32)> = students.iter().map(|s| s.spot).collect();
    let lessons = lessons_of(students.iter());
    let owners = rooms.owners();

    // Дежурного собирающегося отряда парта не берёт (§12.286): его снимает с дела
    // фасад перед цепочкой, чтобы посадить к рации, — а этот раздатчик
    // возвращал бы его за парту тем же тиком, и кот дрожал бы на месте.
    let gathering = gathering_keys(&missions);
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
    let learning = in_lesson(map, tiles, &owners, &studies);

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
        let Some(spot) = nearest_desk(map, tiles, &owners, skill, at, &taken, &lessons) else {
            continue; // парт нет, все заняты или не дойти — попробуем следующим тиком
        };
        // Учителю не прийти (§12.344) — за парту не садимся: ученик остаётся в
        // очереди и работает, а сядет, когда учитель освободится. Парта без
        // кафедры учит сама и учителя не ждёт.
        if let Some(lectern) = lectern_of(map, tiles, &owners, spot)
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
        let path = find_path(map, tiles, at, spot).unwrap_or_default();
        let seat = Study {
            skill,
            spot,
            teacher: false,
            auto: false,
        };
        commands.entity(cat_e).insert((seat, Path { steps: path }));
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
    rooms: Rooms,
    rules: Res<SkillRules>,
    mut commands: Commands,
    desks: Query<(&Study, Option<&Skills>)>,
    // Ученики, ждущие учителя, — запасные учителя (§12.258): два класса, где
    // каждый ученик учитель другому, иначе стоят вечно.
    pupils: Query<(Entity, &UnitId, &Position, &Study, Option<&Skills>), (Upright, Without<Away>)>,
    cats: Query<
        (Entity, &UnitId, &Position, Option<&Skills>),
        (
            Upright,
            NoErrand,
            Without<Study>,
            Without<Treating>,
            Without<Squad>,
            Without<OnDuty>,
            Without<Away>,
        ),
    >,
) {
    let (map, tiles) = (&*rooms.map, &*rooms.tiles);
    let owners = rooms.owners();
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
        let Some(lectern) = lectern_of(map, tiles, &owners, s.spot) else {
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
                    && lectern_of(map, tiles, &owners, s.spot)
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
        let path = find_path(map, tiles, at, lectern).unwrap_or_default();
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
    rooms: Rooms,
    rules: Res<SkillRules>,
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
    let (map, tiles) = (&*rooms.map, &*rooms.tiles);
    // Правил нет почти никогда — и считать тогда нечего.
    if !idle
        .iter()
        .any(|(_, _, _, own, ..)| own.is_some_and(|s| !s.0.is_empty()))
    {
        return;
    }
    let owners = rooms.owners();
    // Радист собирающегося отряда сидит брифинг, а не урок (§12.286).
    let gathering = gathering_keys(&missions);
    let mut free: Vec<Loner> = idle
        .iter()
        .filter(|(.., posted)| posted.is_none_or(|p| !gathering.contains(&p.spot)))
        .map(|(cat, id, p, own, enrolled, skills, stats, _)| Loner {
            id: id.0.as_str(),
            cat,
            at: (p.x, p.y),
            // Записанного игроком ведёт его запись (`assign_study`), а не правило.
            own: own
                .filter(|_| enrolled.is_none())
                .map_or(&[], |s| s.0.as_slice()),
            skills,
            stats,
        })
        .collect();
    free.sort_unstable_by_key(|c| c.id);

    let mut class = Class::of(&desks);
    for want in study_wants(&rules, &free) {
        if class.busy.contains(&want.cat) {
            continue; // уже сел — учеником другого навыка или учителем
        }
        let Some((desk, tutor)) = pick_desk((map, tiles, &owners), &rules, &free, &class, &want)
        else {
            continue;
        };
        if let Some(Call { cat, teacher, path }) = tutor {
            class.busy.push(cat);
            class.manned.push(teacher);
            let seat = Study {
                skill: want.skill,
                spot: teacher.lectern,
                teacher: true,
                auto: true,
            };
            commands.entity(cat).insert((seat, Path { steps: path }));
        }
        class.busy.push(want.cat);
        class.taken.push(desk);
        let path = find_path(map, tiles, want.at, desk).unwrap_or_default();
        let seat = Study {
            skill: want.skill,
            spot: desk,
            teacher: false,
            auto: true,
        };
        commands
            .entity(want.cat)
            .insert((seat, Path { steps: path }));
    }
}

/// Свободный кот глазами учёбы в простое: и ученик, и учитель.
struct Loner<'a> {
    id: &'a str,
    cat: Entity,
    at: (i32, i32),
    /// Навыки, отмеченные правилом; у записанного игроком — пусто.
    own: &'a [usize],
    skills: Option<&'a Skills>,
    stats: Option<&'a Stats>,
}

impl Loner<'_> {
    fn xp(&self, skill: usize) -> i32 {
        self.skills.map_or(0, |s| s.xp_of(skill))
    }
}

/// Кто где сидит — вместе с посаженными в этот же тик: команды отложены, и
/// запрос их ещё не видит.
struct Class {
    /// Занятые парты.
    taken: Vec<(i32, i32)>,
    /// Занятые места учителя.
    manned: Vec<Teacher>,
    /// Кого правило уже посадило.
    busy: Vec<Entity>,
}

impl Class {
    fn of(desks: &Query<(&Study, Option<&Skills>)>) -> Self {
        let mut class = Class {
            taken: Vec::new(),
            manned: Vec::new(),
            busy: Vec::new(),
        };
        for (s, skills) in desks {
            if s.teacher {
                class.manned.push(Teacher {
                    lectern: s.spot,
                    skill: s.skill,
                    xp: skills.map_or(0, |k| k.xp_of(s.skill)),
                });
            } else {
                class.taken.push(s.spot);
            }
        }
        class
    }
}

/// Кто чему хочет учиться.
struct Want {
    cat: Entity,
    at: (i32, i32),
    skill: usize,
    xp: i32,
}

/// Очередь к партам (§12.269): младший уровень, `id`, порядок палитры.
fn study_wants(rules: &SkillRules, free: &[Loner]) -> Vec<Want> {
    let mut wants: Vec<((i32, &str, usize), Want)> = Vec::new();
    for c in free {
        for &skill in c.own {
            let xp = c.xp(skill);
            if rules.taught_cap(skill) > 0 && xp < desk_cap(rules, c.stats, skill) {
                let want = Want {
                    cat: c.cat,
                    at: c.at,
                    skill,
                    xp,
                };
                wants.push(((rules.level(skill, xp), c.id, skill), want));
            }
        }
    }
    wants.sort_unstable_by_key(|&(key, _)| key);
    wants.into_iter().map(|(_, want)| want).collect()
}

/// Учитель, которого поднимают к кафедре, и его дорога.
struct Call {
    cat: Entity,
    teacher: Teacher,
    path: Vec<(i32, i32)>,
}

/// Ближайшая парта, за которой ученика есть кому учить, и учитель, если его
/// надо позвать; `None` вторым — парта учит сама или учитель уже у кафедры.
fn pick_desk(
    (map, tiles, owners): (&BaseMap, &TileRules, &Owners),
    rules: &SkillRules,
    free: &[Loner],
    class: &Class,
    want: &Want,
) -> Option<((i32, i32), Option<Call>)> {
    let reach = Reach::all(map, tiles, want.at);
    let mut options: Vec<(i32, (i32, i32))> = desk_cells(map, tiles, owners, want.skill)
        .filter(|cell| !class.taken.contains(cell))
        .filter_map(|(x, y)| reach.dist_at(x, y).map(|d| (d, (x, y))))
        .collect();
    options.sort_unstable();
    options.into_iter().find_map(|(_, desk)| {
        let Some(lectern) = lectern_of(map, tiles, owners, desk) else {
            return Some((desk, None));
        };
        match class.manned.iter().find(|t| t.lectern == lectern) {
            // Учит другому или этому коту не учитель — парта не годится.
            Some(t) => t
                .teaches(rules, lectern, want.skill, want.xp)
                .then_some((desk, None)),
            // Учить некому — правило ученика не сажает.
            None => call_tutor((map, tiles), rules, free, class, want, lectern)
                .map(|call| (desk, Some(call))),
        }
    })
}

/// Свободный кот, который научит и дойдёт до кафедры: лучший по уровню, при
/// равенстве — по `id`.
fn call_tutor(
    (map, tiles): (&BaseMap, &TileRules),
    rules: &SkillRules,
    free: &[Loner],
    class: &Class,
    want: &Want,
    lectern: (i32, i32),
) -> Option<Call> {
    let skill = want.skill;
    let mut able: Vec<&Loner> = free
        .iter()
        .filter(|c| c.cat != want.cat && !class.busy.contains(&c.cat))
        .filter(|c| may_tutor(rules, skill, c.xp(skill), want.xp))
        .collect();
    able.sort_unstable_by_key(|c| (-rules.level(skill, c.xp(skill)), c.id));
    able.into_iter().find_map(|c| {
        let path = find_path(map, tiles, c.at, lectern)?;
        let xp = c.xp(skill);
        Some(Call {
            cat: c.cat,
            teacher: Teacher { lectern, skill, xp },
            path,
        })
    })
}
