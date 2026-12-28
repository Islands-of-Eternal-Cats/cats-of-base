//! Учёба: парты, запись, правило «в простое» (§12.84, §12.314).

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::path::{Reach, find_path};
use crate::save::note;
use crate::skills::{Desk, Gone, Tutor, desk_cap, desk_gate, lectern_of, lesson_bars, tutor_for};
use crate::slots::seats_at;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Клетки, занятые учениками: и та, за которой сидят, и та, к которой идут.
    fn taken_desks(&mut self) -> Vec<(i32, i32)> {
        let mut q = self.world.query::<&Study>();
        q.iter(&self.world).map(|s| s.spot).collect()
    }

    /// Идущие уроки: `(место учителя, домен)` — тем же `lessons_of`, что у
    /// раздатчика (§12.326).
    pub(super) fn lessons(&mut self) -> Vec<((i32, i32), usize)> {
        let mut q = self.world.query::<&Study>();
        crate::skills::lessons_of(q.iter(&self.world))
    }

    /// Отправить кота `unit_id` учиться домену `skill_id`.
    ///
    /// **Обучение адресно** (§12.18) — как приказ «иди туда» и как заявка на
    /// вылазку: правило §12.16 «игрок размечает работу, исполнителя берёт
    /// симуляция» здесь не нарушается, а получает вторую границу. Обучение —
    /// не работа над базой, а решение о судьбе конкретного кота: это он
    /// перестанет строить на ближайшие пару сотен тиков.
    ///
    /// Команда снимает с кота текущую задачу и распускает его вылазку — ровно
    /// как приказ игрока (§12.23). Вернёт false, если кота нет, домену не
    /// учат, коту уже нечему учиться за партой или парты нет. Кота в поле с
    /// §12.343 не отклоняет, а **записывает в очередь**: сядет, вернувшись.
    ///
    /// **С §12.84 это ещё и приписка** (`Enrolled`), а не только разовая
    /// посадка: ученик, которого увели голод, сон или рана, возвращается за
    /// парту сам — сажает его обратно `assign_study`. До §12.84 он не
    /// возвращался никогда, и игрок узнавал об этом только по не растущему
    /// уровню. Сажать сразу здесь, а не ждать раздатчика, всё равно нужно:
    /// иначе свободный кот трогался бы с места на тик позже, чем нажали, — а
    /// заодно здесь же и отказ, когда все парты заняты (молчащая кнопка
    /// читается как сломанная, §12.53).
    /// Ворота обучения этого кота этому домену — одно выражение на фасад,
    /// снимок и кнопку «Учить» в «Личном деле» (инвариант 14).
    ///
    /// Пропавшего кота ворота называют ушедшим: учить его так же некому, а
    /// седьмого тега ради случая, которого в игре не бывает, заводить нечего.
    pub(crate) fn desk_gate_of(&mut self, unit_id: &str, skill: usize) -> Desk {
        let found = {
            let mut q = self
                .world
                .query::<(Entity, &UnitId, &Position, Option<&Away>)>();
            q.iter(&self.world)
                .find(|(_, id, ..)| id.0 == unit_id)
                .map(|(e, _, p, away)| (e, (p.x, p.y), away.is_some()))
        };
        let Some((cat_e, from, away)) = found else {
            return Desk::Away;
        };
        // Своя парта коту не помеха (§12.314): севший по правилу «Учить» жмёт,
        // чтобы учиться вперёд работы, и «все парты заняты» про его же парту
        // было бы враньём.
        let own = self
            .world
            .get::<Study>(cat_e)
            .filter(|s| !s.teacher)
            .map(|s| s.spot);
        let taken: Vec<(i32, i32)> = self
            .taken_desks()
            .into_iter()
            .filter(|&c| Some(c) != own)
            .collect();
        let reach = Reach::all(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            from,
        );
        let owners = self.owners();
        let lessons = self.lessons();
        desk_gate(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
            self.world.resource::<SkillRules>(),
            &reach,
            self.world.get::<Skills>(cat_e),
            self.world.get::<Stats>(cat_e),
            skill,
            away,
            &taken,
            &lessons,
        )
    }

    pub fn teach(&mut self, unit_id: &str, skill_id: &str) -> bool {
        note(&mut self.world, format!("teach {unit_id} {skill_id}"));
        // Индекс домена — это протокол, а не состояние мира: имени, которого
        // нет в палитре, ворота ответить не могут, потому что не про что.
        let Some(skill) = self.world.resource::<SkillRules>().index_of(skill_id) else {
            return false;
        };
        // Пять отказов подряд, которые тут стояли россыпью, живут теперь одним
        // выражением — тем же, каким кнопка в «Личном деле» называет причину
        // словом (инвариант 14).
        let spot = match self.desk_gate_of(unit_id, skill) {
            Desk::Open(spot) => spot,
            // Парты заняты или кот в поле (§12.325, §12.343): ставим запись,
            // сядет он сам, когда освободится парта или вернётся он.
            Desk::Taken | Desk::Away => return self.enqueue_study(unit_id, skill),
            _ => return false,
        };
        // Открытые ворота уже сказали, что кот на базе.
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        // Парта свободна, а учителю не прийти (§12.344) — та же очередь:
        // сядет, когда учитель освободится, а пока работает. Парта без
        // кафедры учит сама.
        let lectern = {
            let owners = self.owners();
            lectern_of(
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
                &owners,
                spot,
            )
        };
        if lectern.is_some() && self.tutor_of(cat_e, skill, lectern) != Tutor::Comes {
            return self.enqueue_study(unit_id, skill);
        }
        let from = self
            .world
            .get::<Position>(cat_e)
            .map_or((0, 0), |p| (p.x, p.y));

        self.release_task(cat_e);
        if let Some(mission_e) = self.world.get::<Squad>(cat_e).map(|s| s.0) {
            self.disband(mission_e);
        }
        // Старый приказ «иди туда» снимается: обучение — такое же адресное
        // распоряжение этим котом, и два противоречащих друг другу висеть не
        // должны. Иначе кот, доучившись, ушёл бы «доисполнять» забытый приказ.
        let path = find_path(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            from,
            spot,
        )
        .unwrap_or_default();
        self.world.entity_mut(cat_e).remove::<Order>().insert((
            Enrolled { skill },
            Study {
                skill,
                spot,
                teacher: false,
                auto: false,
            },
            Path { steps: path },
        ));
        true
    }

    /// Записать кота в очередь к партам (§12.325): свободной нет, но до них
    /// дойти можно. Ставится одна приписка (`Enrolled`) — без `Study`, без
    /// маршрута и **без снятия с дела**: запись это конфигурация, а не задача
    /// (инвариант 7), и пока парты заняты, кот работает как работал. Посадит
    /// его `assign_study`, когда парта освободится, — тем же путём, каким
    /// возвращает за парту ученика, которого увели сон или рана (§12.84).
    ///
    /// Сеанс **другого** домена, который кот сейчас сидит учеником, снимается:
    /// игрок сказал «учись этому», и `train_skills`, подняв кота по старому
    /// домену, снял бы вместе с ним и новую запись. Учителя не трогаем —
    /// отпустит класс, тогда и сядет.
    ///
    /// Записать можно и ушедшего (§12.343): `Study` с него снят на уходе, а
    /// `assign_study` посадит его, когда вернётся.
    fn enqueue_study(&mut self, unit_id: &str, skill: usize) -> bool {
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        let other_lesson = self
            .world
            .get::<Study>(cat_e)
            .is_some_and(|s| !s.teacher && s.skill != skill);
        let mut cat = self.world.entity_mut(cat_e);
        if other_lesson {
            cat.remove::<(Study, Path, Stride)>();
        }
        cat.insert(Enrolled { skill });
        true
    }

    /// Если в клетке парта и коту есть чему за ней научиться — записать его
    /// именно за эту парту (§12.85). Иначе `false`, и приказ идёт как обычно.
    ///
    /// Парта **именно эта**, а не ближайшая свободная, как у `teach`: игрок
    /// ткнул в клетку, и посадить его за другую значило бы ответить не на тот
    /// жест. Два кота за одной партой не сидят (§12.20).
    ///
    /// **Занята — садится за свободную парту того же объекта** (§12.287): у
    /// большой парты мест три, и выбранных котов игрок посылает одним кликом
    /// в одну клетку, — второму и третьему жест значит «за эту парту», а не
    /// «за эту клетку». Свободной в объекте нет — «иди туда» остаётся приказом.
    pub(super) fn teach_at(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        let domains: Vec<usize> = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            tiles.teaches_of(map.tile_at(x, y)).to_vec()
        };
        if domains.is_empty() {
            return false;
        }
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        // Чему учиться (§12.290): парта учит нескольким доменам, а клик один.
        // Приписан кот к одному из них — ему и учится, иначе клик менял бы
        // решение, принятое в «Личном деле». Нет — первому по списку парты,
        // где парта ему ещё что-то даст; не даст ни в одном — приказ.
        let skill = {
            let enrolled = self.world.get::<Enrolled>(cat_e).map(|e| e.skill);
            let skills = self.world.get::<Skills>(cat_e);
            let stats = self.world.get::<Stats>(cat_e);
            let rules = self.world.resource::<SkillRules>();
            let gives = |k: usize| skills.map_or(0, |s| s.xp_of(k)) < desk_cap(rules, stats, k);
            match enrolled.filter(|k| domains.contains(k)) {
                Some(k) => k,
                None => match domains.iter().copied().find(|&k| gives(k)) {
                    Some(k) => k,
                    None => return false,
                },
            }
        };
        // Клик по своей же парте — как и раньше, просто приказ. А при поиске
        // соседней своя не в счёт, иначе кот пересел бы с неё на другую.
        let own = self.world.get::<Study>(cat_e).map(|s| s.spot);
        if own == Some((x, y)) {
            return false;
        }
        let taken: Vec<(i32, i32)> = self
            .taken_desks()
            .into_iter()
            .filter(|&c| Some(c) != own)
            .collect();
        // Кафедру держит учитель другого домена (§12.326): за этой партой
        // сейчас чужой урок, и клик остаётся приказом «иди туда».
        let lessons = self.lessons();
        let barred = {
            let owners = self.owners();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            lesson_bars(map, tiles, &owners, (x, y), skill, &lessons)
        };
        if barred {
            return false;
        }
        let (x, y) = if taken.contains(&(x, y)) {
            let owners = self.owners();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let free = seats_at(map, tiles, &owners, (x, y), TileRules::is_desk)
                .into_iter()
                .find(|&(sx, sy)| {
                    !taken.contains(&(sx, sy))
                        && tiles.teaches(map.tile_at(sx, sy), skill)
                        && owners.finished_at(sx, sy)
                });
            match free {
                Some(spot) => spot,
                None => return false,
            }
        } else {
            (x, y)
        };
        // Доучившемуся парта не поможет: приказ остаётся приказом, кот дойдёт и
        // займётся своими делами. Молчаливой записи, которая ничего не даёт,
        // тут быть не должно — причину игрок читает на кнопке (§12.84).
        let (xp, cap) = {
            let skills = self
                .world
                .get::<Skills>(cat_e)
                .map_or(0, |s| s.xp_of(skill));
            let stats = self.world.get::<Stats>(cat_e);
            let rules = self.world.resource::<SkillRules>();
            (skills, desk_cap(rules, stats, skill))
        };
        if xp >= cap {
            return false;
        }
        let id = unit_id.to_string();
        note(&mut self.world, format!("teach_at {id} {x} {y}"));

        let from = self
            .world
            .get::<Position>(cat_e)
            .map_or((0, 0), |p| (p.x, p.y));
        self.release_task(cat_e);
        if let Some(mission_e) = self.world.get::<Squad>(cat_e).map(|s| s.0) {
            self.disband(mission_e);
        }
        let path = find_path(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            from,
            (x, y),
        )
        .unwrap_or_default();
        self.world.entity_mut(cat_e).remove::<Order>().insert((
            Enrolled { skill },
            Study {
                skill,
                spot: (x, y),
                teacher: false,
                auto: false,
            },
            Path { steps: path },
        ));
        true
    }

    /// Снять кота с учёбы — и приписку, и текущую задачу (§12.84).
    ///
    /// Зеркало `unpost_relay`, и снимать задачу тут обязательно по той же
    /// причине: иначе кот досидел бы за партой до потолка, и игрок решил бы,
    /// что кнопка не сработала.
    ///
    /// **Приказ «иди туда» приписку не снимает** — как не снимает приписку к
    /// рации (§12.60). Один день он её снимал, и это было прямой поломкой:
    /// клетка парты — ровно то место, куда игрок кликает, чтобы отправить кота
    /// учиться, а клик по клетке это приказ. Кот доходил до парты и уходил
    /// работать, потому что тем же кликом учёбу и отменили. Отмена обязана быть
    /// названной кнопкой, а не побочным действием чего-то другого.
    ///
    /// Вернёт false, если кота нет или он ничему не приписан.
    pub fn unteach(&mut self, unit_id: &str) -> bool {
        note(&mut self.world, format!("unteach {unit_id}"));
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        if self.world.get::<Enrolled>(cat_e).is_none() {
            return false;
        }
        self.world
            .entity_mut(cat_e)
            .remove::<(Enrolled, Study, Path, Stride)>();
        true
    }

    /// Отметить или снять галочку «учиться в простое» (§12.314): кот `unit_id`
    /// учится домену `skill_id` за партой, когда ему больше нечем заняться.
    ///
    /// **Правило, а не запись**: сажает по нему `assign_self_study`, последним
    /// перед дремотой, и учителя берёт только свободного. Ворота — технология
    /// (`automation: study`, §12.93) и домен, которому учат за партой; снятие
    /// ворот не спрашивает. Снятая галочка снимает и идущий сеанс этого навыка:
    /// иначе кот досидел бы урок, и игрок решил бы, что клик не сработал.
    ///
    /// Вернёт false, если кота нет, домена нет, ворота закрыты или менять нечего.
    pub fn set_self_study(&mut self, unit_id: &str, skill_id: &str, on: bool) -> bool {
        note(
            &mut self.world,
            format!("set_self_study {unit_id} {skill_id} {on}"),
        );
        let Some(skill) = self.world.resource::<SkillRules>().index_of(skill_id) else {
            return false;
        };
        if on {
            let techs = self.world.resource::<Techs>();
            if !self.world.resource::<AutoRules>().study_open(techs)
                || self.world.resource::<SkillRules>().taught_cap(skill) <= 0
            {
                return false;
            }
        }
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        let mut own = self
            .world
            .get::<SelfStudy>(cat_e)
            .map(|s| s.0.clone())
            .unwrap_or_default();
        if own.contains(&skill) == on {
            return false;
        }
        if on {
            own.push(skill);
            own.sort_unstable();
        } else {
            own.retain(|&k| k != skill);
            let session = self
                .world
                .get::<Study>(cat_e)
                .is_some_and(|s| s.auto && !s.teacher && s.skill == skill);
            if session {
                self.world
                    .entity_mut(cat_e)
                    .remove::<(Study, Path, Stride)>();
            }
        }
        if own.is_empty() {
            self.world.entity_mut(cat_e).remove::<SelfStudy>();
        } else {
            self.world.entity_mut(cat_e).insert(SelfStudy(own));
        }
        true
    }

    /// Кот на базе по `id`: ушедших и пленных не берём — их тут нет (§12.40).
    /// Придёт ли к этому ученику учитель (§12.344) — `skills::tutor_for` над
    /// всем миром. `lectern` — кафедра, к которой зовут; `None` — любая, и
    /// тогда учащий за любой кафедрой считается занятым.
    pub(crate) fn tutor_of(
        &mut self,
        cat_e: Entity,
        skill: usize,
        lectern: Option<(i32, i32)>,
    ) -> Tutor {
        let studies: Vec<(Entity, (i32, i32), bool)> = {
            let mut q = self.world.query::<(Entity, &Study)>();
            q.iter(&self.world)
                .map(|(e, s)| (e, s.spot, s.teacher))
                .collect()
        };
        let teaching: Vec<(Entity, (i32, i32))> = studies
            .iter()
            .filter(|(.., teacher)| *teacher)
            .map(|&(e, spot, _)| (e, spot))
            .collect();
        let owners = self.owners();
        let learning = crate::skills::in_lesson(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
            &studies,
        );
        let mut q = self
            .world
            .query::<(Entity, &UnitId, Option<&Skills>, crate::skills::TutorFlags)>();
        let world = &self.world;
        let xp = world.get::<Skills>(cat_e).map_or(0, |s| s.xp_of(skill));
        let cands = q.iter(world).filter_map(|(e, id, sk, flags)| {
            let at = teaching.iter().find(|(t, _)| *t == e).map(|(_, s)| *s);
            let gone = Gone::of(flags, at, learning.contains(&e), lectern);
            Some((e, id.0.as_str(), sk?, gone))
        });
        tutor_for(world.resource::<SkillRules>(), skill, cat_e, xp, cands)
    }
}
