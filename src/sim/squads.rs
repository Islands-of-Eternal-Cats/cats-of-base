//! Группы и столы брифинга: кто где числится (§12.469, §12.524).

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::missions::{
    exit_cells, node_cells, numbered_as, squad_label, squad_name_gate, tidy_squad_name,
};
use crate::path::Reach;
use crate::save::note;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Сколько на базе мест брифинга — потолок одновременных вылазок (§12.279).
    ///
    /// Третье применение «комната = слот» после мастерской и поста. До §12.279
    /// счёт вёл гараж (§12.152), а ещё раньше рация (§12.59); теперь отряд
    /// принадлежит столу, за которым собирается, а шлюз — только дверь.
    pub(super) fn node_count(&mut self) -> usize {
        self.node_cells_of().len()
    }

    /// Места брифинга в порядке обхода карты — он фиксирован, значит и номер
    /// отряда, и очередь заявок детерминированы (§11). Список один на фасад и
    /// на систему: считает его `missions::node_cells`.
    pub(crate) fn node_cells_of(&mut self) -> Vec<(i32, i32)> {
        let owners = self.owners();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        node_cells(map, rules, &owners)
    }

    /// Шлюзы поклеточно в порядке обхода карты (§12.279): двери, а не слоты.
    pub(crate) fn exit_cells_of(&mut self) -> Vec<(i32, i32)> {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        exit_cells(map, rules)
    }

    /// Место брифинга, за которым сейчас нет вылазки. Занятость держит сама `Mission`
    /// (`Mission::node`), отдельного реестра нет — ровно как ячейку станка
    /// держит `Craft::cell`, а лежанку `Rest::spot` (§12.55, §12.96, §12.152).
    ///
    /// **Куча добычи на гараже занятостью не считается** (§12.152). Проверка
    /// «клетка пуста» есть ровно у торгового поста (§12.98) и заведена под его
    /// контейнер; здесь она заперла бы вылазки насмерть при полном складе —
    /// уборке некуда везти, а команды «выбросить» в игре нет.
    ///
    /// С §12.469 стол берёт **вылазка**, а не отряд: ближайший к `from` (к
    /// составу), при равенстве — раньше построенный (порядок `node_cells`).
    /// `from` не назван — первый свободный.
    pub(super) fn free_node_cell(&mut self, from: Option<(i32, i32)>) -> Option<(i32, i32)> {
        let taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .filter(|m| !m.solo)
                .map(|m| m.node)
                .collect()
        };
        let free: Vec<(i32, i32)> = self
            .node_cells_of()
            .into_iter()
            .filter(|cell| !taken.contains(cell))
            // Стол отряда на автоповторе занят и между вылазками (§12.525).
            .filter(|&cell| !self.world.resource::<AutoRaids>().holds(cell))
            .collect();
        let Some(from) = from else {
            return free.first().copied();
        };
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let reach = Reach::all(map, tiles, from);
        free.iter()
            .enumerate()
            .min_by_key(|&(i, c)| (reach.dist_at(c.0, c.1).unwrap_or(i32::MAX), i))
            .map(|(_, &c)| c)
    }

    /// Ключи отрядов по номерам (§12.469).
    pub(crate) fn squad_keys(&mut self) -> Vec<(i32, i32)> {
        self.world.resource::<Teams>().keys()
    }

    /// Ключ отряда по адресу (§12.469). Адрес — ключ отряда или, как до
    /// §12.469, клетка стола: тогда это отряд, которого звали этим столом
    /// (`Team::alias`); `create` заводит такой, если его нет. Старые сейвы и
    /// тесты адресуют отряд столом, а выбор стола для вылазки от этого не
    /// зависит.
    pub(crate) fn squad_at(&mut self, x: i32, y: i32, create: bool) -> Option<(i32, i32)> {
        if x == TEAM_X {
            return self.world.resource::<Teams>().get((x, y)).map(|_| (x, y));
        }
        if !self.node_cells_of().contains(&(x, y)) {
            return None;
        }
        if let Some(key) = self.world.resource::<Teams>().by_alias((x, y)) {
            return Some(key);
        }
        create.then(|| self.world.resource_mut::<Teams>().add(Some((x, y))))
    }

    /// Старый сейв (до §12.469) отрядов не знает: стол, на котором что-то
    /// висит, — состав, радист, правило или имя, — становится отрядом, и всё
    /// это вместе с его вылазкой переезжает со стола на отряд (ушедший отряд
    /// стол помнит составом: `Enlisted` вылазку переживает). Вылазку саму по
    /// себе признаком не берём: у нового снимка без отрядов это свободные
    /// коты за столом, и отряда у неё нет. По той же причине не в счёт её
    /// дежурный — приписка с `lent` (§12.533): старый сейв таких не знал.
    /// Пустой стол отряда не приводит (§12.470): отряды заводит игрок, а пустой «Отряд 1» в штабе только
    /// загораживал свободных котов. Зовёт его одна загрузка.
    pub(super) fn adopt_tables(&mut self) {
        if self.world.resource::<Teams>().issued > 0 {
            return;
        }
        let cells = self.node_cells_of();
        for cell in cells {
            let name = self
                .node_structure(cell.0, cell.1)
                .and_then(|e| self.world.get::<Structure>(e))
                .map(|s| s.name.clone())
                .unwrap_or_default();
            let held = !name.is_empty()
                || self
                    .world
                    .query::<&Enlisted>()
                    .iter(&self.world)
                    .any(|e| e.spot == cell)
                || self
                    .world
                    .query::<&Posted>()
                    .iter(&self.world)
                    .any(|p| !p.lent && p.spot == cell)
                || self
                    .world
                    .resource::<AutoRaids>()
                    .of(cell.0, cell.1)
                    .is_some();
            if !held {
                continue;
            }
            let key = self.world.resource_mut::<Teams>().add(Some(cell));
            if let Some(t) = self.world.resource_mut::<Teams>().get_mut(key) {
                t.name = name;
            }
            {
                let mut q = self.world.query::<&mut Enlisted>();
                for mut e in q.iter_mut(&mut self.world) {
                    if e.spot == cell {
                        e.spot = key;
                    }
                }
            }
            {
                let mut q = self.world.query::<&mut Posted>();
                for mut p in q.iter_mut(&mut self.world) {
                    if p.spot == cell {
                        p.spot = key;
                    }
                }
            }
            {
                let mut q = self.world.query::<&mut Mission>();
                for mut m in q.iter_mut(&mut self.world) {
                    if m.solo {
                        continue;
                    }
                    if m.node == cell && m.crew.is_none() {
                        m.crew = Some(key);
                    }
                    for j in m.joined.iter_mut() {
                        if *j == cell {
                            *j = key;
                        }
                    }
                }
            }
            for r in self.world.resource_mut::<AutoRaids>().0.iter_mut() {
                for t in r.teams.iter_mut().filter(|t| **t == cell) {
                    *t = key;
                }
            }
        }
    }

    /// Адрес отряда, данный клеткой стола, — в ключ (§12.469), без заведения
    /// нового. Прочее (ключ, `NEARBY_AT`) — как есть.
    pub(crate) fn alias(&mut self, x: i32, y: i32) -> (i32, i32) {
        if x == TEAM_X {
            return (x, y);
        }
        self.world
            .resource::<Teams>()
            .by_alias((x, y))
            .unwrap_or((x, y))
    }

    /// Есть ли отряд с этим ключом (§12.469).
    pub(super) fn is_squad(&self, key: (i32, i32)) -> bool {
        self.world.resource::<Teams>().get(key).is_some()
    }

    /// Объект-стол, держащий отряд этой клетки (§12.300). Отряд адресуется
    /// первой клеткой объекта, а объект узнаётся по номеру постановки: он у
    /// стоящих объектов уникален (§12.284). Одиночная клетка без объекта
    /// (`set_gate` в тестах) объекта не имеет — и имени тоже.
    fn node_structure(&mut self, x: i32, y: i32) -> Option<Entity> {
        let serial = self.owners().serial_at(x, y)?;
        let mut q = self.world.query::<(Entity, &Structure)>();
        q.iter(&self.world)
            .find(|(_, s)| s.serial == serial)
            .map(|(e, _)| e)
    }

    /// Имена отрядов, как их видит игрок, в порядке отрядов (§12.300):
    /// данное игроком или номерное. Одно выражение на снимок и ворота имени.
    pub(crate) fn squad_labels(&mut self) -> Vec<String> {
        self.world
            .resource::<Teams>()
            .list
            .iter()
            .map(|t| squad_label(t.serial as usize, &t.name))
            .collect()
    }

    /// Свободно ли **это** место брифинга: вылазки за ним сейчас нет.
    ///
    /// С §12.469 по ключу отряда — «дома ли отряд», по клетке стола — «свободен
    /// ли стол».
    pub(super) fn node_is_free(&mut self, x: i32, y: i32) -> bool {
        let team = x == TEAM_X;
        let mut q = self.world.query::<&Mission>();
        !q.iter(&self.world).any(|m| {
            if team {
                m.carries((x, y))
            } else {
                m.holds((x, y))
            }
        })
    }

    /// Кто из группы идёт, по `id` (§12.524): её состав без тех, кого игрок
    /// оставил дома (`stay_pick`), а у группы в деле — те, кого она отправила.
    /// Одно выражение на прогноз, сбор и заявку.
    pub(crate) fn roster_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let mut crew = self.members_of(x, y);
        let key = self.alias(x, y);
        let viewed = self.crew_view.as_ref().is_some_and(|(at, _)| *at == (x, y));
        let out = !viewed && {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world).any(|m| m.carries(key))
        };
        // Кто где: в вылазке, которую ведёт эта группа, или в другой (§12.616).
        let gone: Vec<(String, bool)> = {
            let mut q = self.world.query::<(&UnitId, &Squad)>();
            q.iter(&self.world)
                .map(|(id, s)| {
                    let m = self.world.get::<Mission>(s.0);
                    (id.0.clone(), m.is_some_and(|m| m.carries(key)))
                })
                .collect()
        };
        if out {
            crew.retain(|id| gone.iter().any(|(g, own)| g == id && *own));
        } else {
            // Ушедший вторым отрядом с вернувшейся группой не идёт.
            let away = |id: &String| !viewed && gone.iter().any(|(g, _)| g == id);
            crew.retain(|id| !self.stay_pick.contains(id) && !away(id));
        }
        crew
    }

    /// Остатки ушедших групп (§12.616): группа в деле, а кот дома. На одну
    /// вылазку он свободен, из группы при этом не выходит. Группа на автоповторе
    /// не в счёт: её отряд расписан целиком (§12.525).
    fn spare_cats(&mut self) -> Vec<String> {
        let out: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .flat_map(|m| m.crew.into_iter().chain(m.joined.iter().copied()))
                .collect()
        };
        let rules = self.world.resource::<AutoRaids>();
        let out: Vec<_> = out
            .into_iter()
            .filter(|&(x, y)| rules.of(x, y).is_none())
            .collect();
        let mut q = self
            .world
            .query_filtered::<(&UnitId, &Enlisted), (Without<Squad>, Without<Away>, Without<Posted>)>();
        q.iter(&self.world)
            .filter(|(_, e)| out.contains(&e.spot))
            .map(|(id, _)| id.0.clone())
            .collect()
    }

    /// Чей это остаток (§12.616): группа котов, ушедших не с ней, и наименьший
    /// свободный номер. Из нескольких групп — старшая. `None` — все свободные.
    pub(super) fn part_of(&mut self, cats: &[Entity]) -> Option<((i32, i32), u32)> {
        let team = cats
            .iter()
            .filter_map(|&e| self.world.get::<Enlisted>(e))
            .map(|e| e.spot)
            .min_by_key(|s| (s.1, s.0))?;
        let mut q = self.world.query::<&Mission>();
        let mut taken: Vec<u32> = q
            .iter(&self.world)
            .filter_map(|m| m.part)
            .filter(|p| p.0 == team)
            .map(|p| p.1)
            .collect();
        let next = |taken: &[u32]| (1..).find(|n| !taken.contains(n)).unwrap_or(1);
        // Отряд, который группа ведёт сама, тоже с номером — его считает вид
        // (`partNo`): наименьший, не занятый остатками.
        if q.iter(&self.world).any(|m| m.crew == Some(team)) {
            taken.push(next(&taken));
        }
        Some((team, next(&taken)))
    }

    /// Постоянный состав отряда этого узла, по `id` (§12.61).
    ///
    /// Порядок — по `id` кота, а не по обходу сущностей: тот зависит от истории
    /// вставок и недетерминирован (§11, инвариант 9), а состав едет и в панель,
    /// и в `launch`, где длина списка сверяется с заказом.
    pub(super) fn members_of(&mut self, x: i32, y: i32) -> Vec<String> {
        // Прогноз «Пошарить рядом» (§12.349): состав подменён.
        if let Some((at, ids)) = &self.crew_view
            && *at == (x, y)
        {
            return ids.clone();
        }
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<(&UnitId, &Enlisted)>();
        let mut crew: Vec<String> = q
            .iter(&self.world)
            .filter(|(_, e)| e.spot == (x, y))
            .map(|(id, _)| id.0.clone())
            .collect();
        crew.sort_unstable();
        crew
    }

    /// Кого игрок может послать без группы, по `id`: свободные (`loose_cats`) и
    /// остатки ушедших групп (§12.616). Одно выражение на прогноз, заявку,
    /// «Дойти сюда» и снимок.
    pub(crate) fn free_cats(&mut self) -> Vec<String> {
        let mut ids = self.loose_cats();
        ids.extend(self.spare_cats());
        ids.sort_unstable();
        ids
    }

    /// Свободные коты на базе (§12.349) — не в группе, не на вылазке, по `id`.
    /// Ими же обходится автоматика: остаток группы посылает только игрок.
    pub(crate) fn loose_cats(&mut self) -> Vec<String> {
        let mut q = self.world.query::<(
            Entity,
            &UnitId,
            Has<Enlisted>,
            Has<Squad>,
            Has<Away>,
            Option<&Posted>,
        )>();
        // Радист — свой или одолженный на вылазку (§12.468) — не свободен:
        // он держит связь отряду и в вылазку бойцом не идёт. Подхвативший
        // отряд по дороге (§12.515) свободен: его никому не обещали.
        let cats: Vec<(Entity, String)> = q
            .iter(&self.world)
            .filter(|(.., enlisted, squad, away, posted)| {
                !enlisted && !squad && !away && posted.is_none_or(|p| p.picked)
            })
            .map(|(e, u, ..)| (e, u.0.clone()))
            .collect();
        // Специалист в списке есть (§12.480): на одну вылазку его берёт явный
        // выбор игрока. Не берёт его автоматика — `run_auto_outings`.
        // Кот отряда на автоповторе занят им и дома (§12.525).
        let rules = self.world.resource::<AutoRaids>();
        let mut ids: Vec<String> = cats
            .into_iter()
            .map(|(_, id)| id)
            .filter(|id| !rules.has_unit(id))
            .collect();
        ids.sort_unstable();
        ids
    }

    /// Объединённый состав нескольких отрядов, по `id` (§12.364).
    pub(super) fn rosters_of(&mut self, cells: &[(i32, i32)]) -> Vec<String> {
        let mut units: Vec<String> = cells
            .iter()
            .flat_map(|&(x, y)| self.roster_of(x, y))
            .collect();
        units.sort_unstable();
        units.dedup();
        units
    }

    /// Назвать отряд стола `(x, y)` (§12.300). Имя — подача, а не механика:
    /// ни одна система его не читает, и исход вылазки от него не зависит.
    ///
    /// Пустое имя, как и своё номерное («Отряд 2» у второго), возвращает
    /// умолчание: второго представления у безымянного отряда нет. Вернёт тег
    /// отказа (`missions::squad_name_gate`) или `nonode`, если в клетке не
    /// отряд; пустая строка — имя принято.
    pub fn rename_squad(&mut self, x: i32, y: i32, name: &str) -> String {
        note(&mut self.world, format!("rename_squad {x} {y} {name}"));
        let Some(key) = self.squad_at(x, y, true) else {
            return "nonode".into();
        };
        let keys = self.squad_keys();
        let Some(i) = keys.iter().position(|&c| c == key) else {
            return "nonode".into();
        };
        let serial = key.1 as usize;
        let mut name = tidy_squad_name(name);
        if numbered_as(&name) == Some(serial) {
            name.clear();
        }
        if !name.is_empty() {
            let mut others = self.squad_labels();
            others.remove(i);
            let why = squad_name_gate(&name, &others);
            if !why.is_empty() {
                return why.into();
            }
        }
        if let Some(t) = self.world.resource_mut::<Teams>().get_mut(key) {
            t.name = name;
        }
        String::new()
    }

    /// Завести отряд кнопкой «Новый отряд» (§12.469): пустой, с номером по
    /// порядку. Постройки отряду не нужно. Вернёт ключ новым отряда.
    pub fn new_squad(&mut self) -> Vec<i32> {
        note(&mut self.world, String::from("new_squad"));
        let key = self.world.resource_mut::<Teams>().add(None);
        vec![key.0, key.1]
    }

    /// Отряд из отмеченных котов (§12.504): кнопка «+ Отряд» собирает его
    /// из свободных — пустой заготовки не заводит. В отряд идут коты на базе,
    /// не ушедшие и ни в каком отряде не числящиеся; прочие пропускаются молча.
    /// Ни одного годного — отряда нет и вернётся пустой ключ. Зачисление то же,
    /// что у `enlist`, но одной командой: в журнале команд это одно решение.
    pub fn new_squad_of(&mut self, units: Vec<String>) -> Vec<i32> {
        note(&mut self.world, format!("new_squad_of {}", units.join(" ")));
        let mut cats = Vec::new();
        for id in &units {
            let Some(e) = self.unit_on_base(id) else {
                continue;
            };
            let w = &self.world;
            if w.get::<Squad>(e).is_some() || w.get::<Enlisted>(e).is_some() || cats.contains(&e) {
                continue;
            }
            cats.push(e);
        }
        if cats.is_empty() {
            return Vec::new();
        }
        let key = self.world.resource_mut::<Teams>().add(None);
        for e in cats {
            self.enlist_cat(e, key);
        }
        vec![key.0, key.1]
    }

    /// Удалить отряд (§12.469): только дома. Его коты становятся свободными,
    /// свой радист — дежурным, правило снимается. Вернёт false, если отряда
    /// нет или он на вылазке.
    pub fn delete_squad(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("delete_squad {x} {y}"));
        let Some(key) = self.squad_at(x, y, false) else {
            return false;
        };
        if !self.node_is_free(key.0, key.1) {
            return false;
        }
        self.world
            .resource_mut::<Teams>()
            .list
            .retain(|t| Teams::key(t.serial) != key);
        self.drop_orphan_crews();
        // Отряд на автоповторе идёт дальше без этой группы (§12.525).
        self.settle_rules();
        true
    }

    /// Снятый радист остаётся в отряде бойцом (§12.354): радист — роль
    /// внутри отряда, и снятие роли не значит ухода из него. Стол снесли или
    /// кот уже подан в заявку — остаётся свободным.
    pub(super) fn back_to_squad(&mut self, cat_e: Entity, spot: (i32, i32)) {
        if self.is_squad(spot) && self.world.get::<Squad>(cat_e).is_none() {
            self.world.entity_mut(cat_e).insert(Enlisted { spot });
        }
    }

    /// Зачислить кота в отряд гаража (§12.61, §12.152).
    ///
    /// Состав хранится на клетке и **переживает вылазку**: вернувшийся отряд
    /// остаётся отрядом, и второй раз его собирать не надо. Это конфигурация, а
    /// не задача, — как приписка связиста (§12.60): зачисленный работает как все,
    /// пока не подана заявка.
    ///
    /// Кот числится **не более чем в одном отряде**: зачисление ко второму
    /// гаражу снимает первое молча. Отказывать было бы хуже — игрок не видит,
    /// где кот числился раньше, и кнопка молчала бы без объяснения (§12.53).
    ///
    /// Вернёт false, если в клетке не гараж, кота нет на базе или он уже подан в
    /// заявку (`Squad`): состав вышедшего отряда не переигрывают — для этого
    /// есть отзыв (`cancel_mission`).
    pub fn enlist(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("enlist {unit_id} {x} {y}"));
        let Some((x, y)) = self.squad_at(x, y, true) else {
            return false;
        };
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        if self.world.get::<Squad>(cat_e).is_some() {
            return false;
        }
        self.enlist_cat(cat_e, (x, y));
        true
    }

    /// Свободный кот, которого зачислили в группу или посадили за рацию, из
    /// отряда на автоповторе выходит (§12.525): решение игрока свежее.
    pub(super) fn leave_rule(&mut self, cat_e: Entity) {
        if let Some(id) = self.world.get::<UnitId>(cat_e).map(|u| u.0.clone()) {
            self.world.resource_mut::<AutoRaids>().drop_unit(&id);
        }
    }

    /// Зачислить кота в отряд по ключу — одно выражение на `enlist` и
    /// `new_squad_of`.
    fn enlist_cat(&mut self, cat_e: Entity, key: (i32, i32)) {
        self.leave_rule(cat_e);
        // Специалиста зачисляют тоже (§12.484): отряд — явный выбор игрока, и
        // он сильнее роли. Роль сохраняется: вычеркнутый снова специалист.
        // Боец не сидит у рации (§12.278): зачисление снимает приписку радиста
        // вместе с дежурством, как это делает `unpost_relay`.
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<Posted>();
        if on_duty {
            cat.remove::<(OnDuty, Path, Stride)>();
        }
        cat.insert(Enlisted { spot: key });
    }

    /// Вычеркнуть кота из отряда узла (§12.61).
    ///
    /// Мир это не трогает: `Enlisted` — конфигурация, задачи за ней нет, и
    /// вычёркивать посреди вылазки нечего (ушедшего держит `Squad`). Тем
    /// `dismiss` и отличается от `unpost_relay`, который обязан снять ещё и
    /// дежурство.
    ///
    /// Вернёт false, если кота нет или он ни в каком отряде не числился.
    pub fn dismiss(&mut self, unit_id: &str) -> bool {
        note(&mut self.world, format!("dismiss {unit_id}"));
        let Some(cat_e) = self.unit(unit_id) else {
            return false;
        };
        // Радист тоже член отряда (§12.354): вычеркнутый уходит из отряда
        // целиком — и с рации, вместе с дежурством, как в `unpost_relay`.
        let enlisted = self.world.get::<Enlisted>(cat_e).is_some();
        let posted = self.world.get::<Posted>(cat_e).is_some();
        if !enlisted && !posted {
            return false;
        }
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<(Enlisted, Posted)>();
        if on_duty {
            cat.remove::<(OnDuty, Path, Stride)>();
        }
        true
    }

    /// **Снесённый стол распускает свой состав** — приписки `Enlisted` и
    /// `Posted` к клетке, где места брифинга больше нет. Та же уборка, что у
    /// правила автовылазки на снесённом столе (`run_auto_raids`): иначе коты
    /// числились бы в отряде, которого нет, — ни в составе, ни среди свободных,
    /// то есть пропадали бы из штаба вовсе, а новый стол их не видел.
    ///
    /// Ушедших (`Squad`) не трогаем: вылазка держит свой стол сама (§12.22), и
    /// приписку снимет следующий тик после их возвращения.
    pub(super) fn drop_orphan_crews(&mut self) {
        let nodes = self.squad_keys();
        let orphans: Vec<(Entity, bool, bool)> = {
            let mut q = self.world.query_filtered::<
                (Entity, Option<&Enlisted>, Option<&Posted>),
                (Without<Squad>, Or<(With<Enlisted>, With<Posted>)>),
            >();
            q.iter(&self.world)
                .map(|(e, en, po)| {
                    (
                        e,
                        en.is_some_and(|c| !nodes.contains(&c.spot)),
                        po.is_some_and(|c| !c.lent && !nodes.contains(&c.spot)),
                    )
                })
                .filter(|&(_, en, po)| en || po)
                .collect()
        };
        for (e, en, po) in orphans {
            let mut cat = self.world.entity_mut(e);
            if en {
                cat.remove::<Enlisted>();
            }
            if po {
                // Дежурство за приписку держалось — снимаем вместе с ней, как
                // `unpost_relay`; маршрут — только если он вёл к дежурству.
                if cat.contains::<OnDuty>() {
                    cat.remove::<(OnDuty, Path, Stride)>();
                }
                cat.remove::<Posted>();
            }
        }
    }
}
