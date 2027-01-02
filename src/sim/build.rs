//! Стройка: чертежи, ремонт руин, штампы, ластик и расчистка.

use super::Sim;
use crate::components::*;
use crate::jobs::{Plan, build_spot, may_build};
use crate::map::{BaseMap, rect_cells};
use crate::path::Reach;
use crate::save::note;
use crate::slots::Owners;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Сущность-чертёж на клетке (x, y), если есть.
    pub(crate) fn blueprint_at(&mut self, x: i32, y: i32) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Blueprint)>();
        for (e, bp) in q.iter(&self.world) {
            if bp.x == x && bp.y == y {
                return Some(e);
            }
        }
        None
    }

    /// Снять чертёж с клетки, освободить строителя с носильщиком и **вернуть
    /// завезённое** (§12.31).
    ///
    /// Материал ложится кучей на клетку самой площадки — тем же правилом, что
    /// возврат от сноса и добыча с вылазки: вещь появляется там, где была
    /// работа. Площадка обычно ещё пустота, и куча оказывается в яме — оттуда её
    /// штатно сдвинет `settle_stacks` (§12.15), отдельного случая не нужно.
    ///
    /// Груз **в лапах** носильщика при этом остаётся у него: ношу посреди базы
    /// не бросают, он донесёт её следующей доставкой (§12.16).
    fn cancel_blueprint(&mut self, x: i32, y: i32) -> bool {
        let Some(e) = self.blueprint_at(x, y) else {
            return false;
        };
        let bp = self.world.get::<Blueprint>(e);
        let assignee = bp.and_then(|b| b.assignee);
        let delivered: Vec<(usize, i32)> = bp.map(|b| b.delivered.clone()).unwrap_or_default();
        for (item, count) in delivered {
            self.drop_stack(x, y, item, count, Some(Place::Held(e)));
        }
        if let Some(cat) = assignee {
            self.world
                .entity_mut(cat)
                .remove::<(Assignment, Path, Stride)>();
        }
        // Носильщиков у площадки может быть несколько, и записаны они не у неё,
        // а у себя (§12.48): разворачиваем всех, кто вёз сюда.
        let mut q = self.world.query::<(Entity, &Haul)>();
        let going: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, haul)| matches!(haul.to, HaulTo::Site(bp_e) if bp_e == e))
            .map(|(cat, _)| cat)
            .collect();
        for cat in going {
            self.world.entity_mut(cat).remove::<(Haul, Path, Stride)>();
        }
        self.world.entity_mut(e).despawn();
        true
    }

    /// Карта с наложенными чертежами — то, по чему считает правило доступа
    /// (§12.111): разметка обещает тайл, и обещанное правило видеть обязано.
    fn plan(&mut self) -> Plan {
        let mut q = self.world.query::<&Blueprint>();
        let planned: Vec<(i32, i32, i16)> = q
            .iter(&self.world)
            .map(|bp| (bp.x, bp.y, bp.tile))
            .collect();
        let mut plan = Plan::of(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            planned.into_iter(),
        );
        // Свободные слоты стоящих объектов (§12.283): на них не строят, а
        // соседям они шумят тем же, что сам объект.
        let mut q = self.world.query::<&Structure>();
        let placed: Vec<(usize, (i32, i32), u8)> = q
            .iter(&self.world)
            .map(|s| (s.def, s.anchor, s.rot))
            .collect();
        let rules = self.world.resource::<StructureRules>();
        for (def, anchor, rot) in placed {
            let Some(rule) = rules.0.get(def) else {
                continue;
            };
            let zone = rule.slot_zone();
            for (x, y) in rule.slots_at(anchor, rot) {
                plan.reserve(x, y, zone);
            }
        }
        plan
    }

    /// Разметка карты по объектам (§12.161). Близнец `plan()`: тот собирает
    /// «как будет» по чертежам, этот — «чьё это» по штампам.
    pub(crate) fn owners(&mut self) -> Owners {
        let mut q = self.world.query::<&Structure>();
        let list: Vec<(usize, (i32, i32), u8, u32)> = q
            .iter(&self.world)
            .map(|s| (s.def, s.anchor, s.rot, s.serial))
            .collect();
        Owners::of(
            self.world.resource::<BaseMap>(),
            self.world.resource::<StructureRules>(),
            list.into_iter(),
        )
    }

    /// Можно ли разобрать то, что стоит на клетке (§12.372): тайл палитры —
    /// только когда он открыт для стройки; клетку вне палитры (`internal`:
    /// завал, детали штампов) и помеченную `clearable` (§12.661) — всегда.
    ///
    /// Без этого на старте, где не строится ничего, ластик снимал бы пол
    /// комнаты и единственный шлюз, а вернуть их было бы нечем — партия
    /// запиралась бы одним мазком. Ворота стройки монотонны (технологии,
    /// находки, журналы), поэтому однажды открытое разбирается всегда — как
    /// и до §12.372.
    pub(crate) fn may_dismantle(&mut self, x: i32, y: i32) -> bool {
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        // Руина (§12.376) не сносится никогда: сломанный шлюз — основа выхода.
        if self.world.resource::<TileRules>().is_fixed(tile) {
            return false;
        }
        if tile < 0 || self.world.resource::<TileRules>().is_internal(tile) {
            return true;
        }
        self.world.resource::<TileRules>().is_clearable(tile) || self.tech_allows(tile)
    }

    /// Маска ворот разметки (§12.111, §12.157) для превью: по байту на клетку, `1` —
    /// тайл здесь поставить можно, `0` — нельзя. **Пустой вектор значит
    /// «правило к этому тайлу не применимо»**, и рендер не красит ничего.
    ///
    /// Считает ядро, а не вид: второй экземпляр правила в JS однажды разойдётся
    /// с этим и покажет клетку, которую фасад отклонит (§12.53). Зовётся маска
    /// каждым кадром — она зависит от чертежей, а те меняются между кадрами, —
    /// и стоит это прохода по карте, то есть меньше самого снапшота.
    ///
    /// `(rx, ry, rw, rh)` — рамка, которую игрок тянет прямо сейчас; нулевая
    /// ширина значит «рамки нет». Клетки внутри неё считаются **по порядку и с
    /// накоплением**, ровно как их разметит `add_blueprint_rect`: каждая
    /// принятая меняет ответ для следующих. Без этого превью обещало бы девять
    /// полок из мазка три на три, а разметилось бы восемь — то самое молчаливое
    /// расхождение, ради которого маска и заводится.
    pub fn buildable(&mut self, tile: i32, rx: i32, ry: i32, rw: i32, rh: i32) -> Vec<u8> {
        let t = tile as i16;
        if !self.gated_by_placement(t) {
            return Vec::new();
        }
        // Вне рамки маска отвечает по плану **без** рамки (§12.302): рамка ещё
        // не размечена, и клетка, загоревшаяся оттого, что её сосед в рамке
        // будто бы уже стоит, обещала бы то, чего мира нет. Выход наверх
        // (§12.348) это и вскрыл: наведённый шлюз служил подходом соседней
        // клетке, и та вспыхивала зелёным под рукой.
        let plan = self.plan();
        let mut framed = plan.clone();
        let rules = self.world.resource::<TileRules>();
        let mut mask = vec![0u8; (self.width * self.height) as usize];
        let mut done = vec![false; mask.len()];
        for (cx, cy) in rect_cells(rx, ry, rw, rh) {
            let ok = may_build(&framed, rules, (cx, cy), t);
            if ok {
                framed.set(cx, cy, t);
            }
            if let Some(i) = self.cell_index(cx, cy) {
                mask[i] = u8::from(ok);
                done[i] = true;
            }
        }
        for y in 0..self.height {
            for x in 0..self.width {
                let i = (y * self.width + x) as usize;
                if !done[i] {
                    mask[i] = u8::from(may_build(&plan, rules, (x, y), t));
                }
            }
        }
        // Разбор — те же ворота, что у `add_blueprint` (§12.372).
        if t < 0 {
            for y in 0..self.height {
                for x in 0..self.width {
                    let i = (y * self.width + x) as usize;
                    if mask[i] == 1 && !self.may_dismantle(x, y) {
                        mask[i] = 0;
                    }
                }
            }
        }
        mask
    }

    /// Подчиняется ли тайл воротам разметки вообще: полка (§12.111), клетка
    /// со свойством зонирования (§12.157), любой тайл при выходе наверх в палитре
    /// (§12.348 — верхний ряд только для выходов) или слой (§12.237 — с основанием в
    /// палитре ворота есть у **любого** тайла: пол не ложится на пол, прочее не
    /// ложится на пустоту). Одно выражение на маску, потому что «правило
    /// неприменимо» — это её пустой вектор, и ошибиться здесь значит не
    /// показать креста там, где фасад откажет.
    fn gated_by_placement(&self, tile: i16) -> bool {
        let rules = self.world.resource::<TileRules>();
        rules.base().is_some()
            || rules.is_solid(tile)
            || rules.is_quiet(tile)
            || rules.is_noisy(tile)
            || rules.is_clean(tile)
            || rules.is_dirty(tile)
            || rules.has_surface()
    }

    /// Поставить чертёж (джоб) `tile` на клетку (x, y). Выполняют коты, по тикам.
    /// `tile = -1` — чертёж сноса: кот придёт на соседнюю клетку и уберёт пол.
    /// Вернёт true, если чертёж добавлен/обновлён.
    pub(crate) fn add_blueprint(&mut self, x: i32, y: i32, tile: i32) -> bool {
        note(&mut self.world, format!("build {x} {y} {tile}"));
        if !self.in_bounds(x, y) {
            return false;
        }
        let t = tile as i16;
        // Технология — ворота палитры (§12.27). Проверяем в момент разметки, а
        // не в момент работы: чертёж, который никто никогда не возьмёт, игрок
        // прочтёт как поломку, а не как «сперва изучите».
        if !self.tech_allows(t) {
            return false;
        }
        // У разбора ворота зеркальные (§12.372): что нельзя построить, того
        // нельзя и разобрать, — кроме завала и прочих клеток вне палитры.
        if t < 0 && !self.may_dismantle(x, y) {
            return false;
        }
        // Внутренность объекта поодиночке не ставится (§12.163): сама по себе
        // она не постройка, а деталь другой постройки. В палитре её нет, но
        // ворота обязаны быть здесь — правило, которое держит только вид, это
        // правило, которого нет (инвариант 14). Штампа это не касается: он
        // кладёт свои клетки сам, через `place_structure`.
        if self.world.resource::<TileRules>().is_internal(t) {
            return false;
        }
        // Правило доступа (§12.111) и зонирование (§12.157) — вторые ворота
        // разметки и по тому же доводу: у полки обязан быть проход, а лежанка
        // вплотную к цеху — это спальня, в которой не спят. Считается по плану,
        // то есть с учётом уже размеченного, — иначе одна рамка соберёт монолит.
        let plan = self.plan();
        if !may_build(&plan, self.world.resource::<TileRules>(), (x, y), t) {
            return false;
        }
        let rubble = t < 0 && self.rubble_at(x, y);
        let placed = self.spawn_blueprint(x, y, t);
        // Первый разбор завала открывает инструмент «Расчистить» (§12.449).
        if placed && rubble {
            self.world.resource_mut::<RubbleMet>().0 = true;
        }
        placed
    }

    /// Чертёж на клетке без единых ворот: уже стоящий тайл не размечается, а
    /// чертёж на клетке перезаписывается.
    fn spawn_blueprint(&mut self, x: i32, y: i32, t: i16) -> bool {
        if self.world.resource::<BaseMap>().tile_at(x, y) == t {
            return false; // уже построено этим тайлом
        }
        if let Some(e) = self.blueprint_at(x, y) {
            let mut bp = self.world.get_mut::<Blueprint>(e).unwrap();
            if bp.tile != t {
                bp.tile = t;
                bp.progress = 0;
            }
            return true;
        }
        self.world.spawn(Blueprint {
            x,
            y,
            tile: t,
            progress: 0,
            assignee: None,
            delivered: Vec::new(),
        });
        true
    }

    /// Обследовать или починить руину (§12.379) — кнопка в панели клетки:
    /// работу возьмёт любой свободный кот, как у чертежа. Руина сама говорит,
    /// что с ней делать (`examine`, потом `repair`), поэтому команда одна, а
    /// ворот палитры у неё нет: шлюз чинят, а не строят.
    pub fn fix_at(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("fix {x} {y}"));
        self.fix_blueprint(x, y).is_some()
    }

    /// Во что обернётся работа над руиной в клетке (§12.379): обследование,
    /// если руину ещё не обследовали, иначе ремонт. `None` — клетка не руина.
    pub(crate) fn fix_target(&self, x: i32, y: i32) -> Option<(i16, bool)> {
        if !self.in_bounds(x, y) {
            return None;
        }
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        let rules = self.world.resource::<TileRules>();
        rules
            .examine_of(tile)
            .map(|t| (t, true))
            .or_else(|| rules.repair_of(tile).map(|t| (t, false)))
    }

    /// Чего не хватает базе на ремонт руины в клетке (§12.419): цена ремонта
    /// минус всё, что у базы есть (кучи где угодно и лапы — ремонт это чертёж,
    /// а чертёж берёт и с пола, §12.130), минус обещанное покупателю.
    /// Пусто — материал есть (или это обследование: у него цены нет).
    ///
    /// Одно выражение на кнопку «Починить», приказ коту по руине и подсказку
    /// в панели: разойдись они — кнопка горела бы там, где клик не сработает.
    fn fix_lacks(&mut self, x: i32, y: i32) -> Vec<(usize, i32)> {
        let Some((t, false)) = self.fix_target(x, y) else {
            return Vec::new();
        };
        let below = self.world.resource::<BaseMap>().tile_at(x, y);
        let cost = self
            .world
            .resource::<TileRules>()
            .site_cost(below, t)
            .to_vec();
        if cost.is_empty() {
            return cost;
        }
        let have = {
            let mut piles = self.world.query::<&Stack>();
            let mut loads = self.world.query::<&Carrying>();
            crate::hauling::on_base_counts(piles.iter(&self.world), loads.iter(&self.world))
        };
        let owed = self.owed_for_sale();
        cost.into_iter()
            .filter_map(|(item, need)| {
                let reserved = owed
                    .iter()
                    .find(|&&(i, _)| i == item)
                    .map_or(0, |&(_, n)| n);
                let free = have.get(item).copied().unwrap_or(0) - reserved;
                (free < need).then_some((item, need - free.max(0)))
            })
            .collect()
    }

    /// Почему руину в клетке не починить (§12.419), тегом для панели клетки:
    /// `lacks` — у базы нет материала на ремонт; `built` (§12.424) — нет, но
    /// недостающее стоит в постройке на карте, и снос её вернёт (снос
    /// возвращает цену, `work_jobs`). Пусто — можно (или клетка не руина, или
    /// ремонт уже размечен).
    ///
    /// `built` — это не отказ мягче, а отказ с дорогой назад: единственную
    /// деталь дебюта можно поставить в склад раньше шлюза, и «нет материала»
    /// без слова о складе было бы причиной наполовину (§12.53).
    ///
    /// Раньше обоих — **знакомство** (§12.426): `unseen` — база не видела ни
    /// одного предмета из цены ремонта (кнопки нет вовсе: чем чинить, пока
    /// неясно), `unknown` — видела не все (кнопка погашена, незнакомое — «??»).
    /// Шкала та же, что у строки склада, `Seen` (§12.131): цена руины — тоже
    /// находка, и называть деталь раньше, чем её принесли, — спойлер.
    pub fn fix_why(&mut self, x: i32, y: i32) -> String {
        if self.blueprint_at(x, y).is_some() {
            return String::new();
        }
        if let Some((t, false)) = self.fix_target(x, y) {
            let below = self.world.resource::<BaseMap>().tile_at(x, y);
            let cost = self
                .world
                .resource::<TileRules>()
                .site_cost(below, t)
                .to_vec();
            let seen = self.world.resource::<Seen>();
            let known = cost.iter().filter(|&&(i, _)| seen.saw(i)).count();
            if !cost.is_empty() && known == 0 {
                return "unseen".to_string();
            }
            if known < cost.len() {
                return "unknown".to_string();
            }
        }
        let lacks = self.fix_lacks(x, y);
        if lacks.is_empty() {
            String::new()
        } else if self.held_in_buildings(&lacks) {
            "built".to_string()
        } else {
            "lacks".to_string()
        }
    }

    /// Вернёт ли снос стоящих построек хоть что-то из недостающего (§12.424):
    /// клетка, которую можно разобрать (`may_dismantle` — те же ворота, что у
    /// ластика), и в цене её тайла есть нужный предмет.
    fn held_in_buildings(&mut self, lacks: &[(usize, i32)]) -> bool {
        let (w, h) = {
            let map = self.world.resource::<BaseMap>();
            (map.width, map.height)
        };
        for y in 0..h {
            for x in 0..w {
                let tile = self.world.resource::<BaseMap>().tile_at(x, y);
                if tile < 0 {
                    continue;
                }
                let holds = self
                    .world
                    .resource::<TileRules>()
                    .cost_of(tile)
                    .iter()
                    .any(|&(item, _)| lacks.iter().any(|&(l, _)| l == item));
                if holds && self.may_dismantle(x, y) {
                    return true;
                }
            }
        }
        false
    }

    /// Чертёж работы над руиной: уже размеченный или новый (§12.379).
    /// Новый ремонт без материала на базе не размечается (§12.419): работа,
    /// которую нечем сделать, висела бы молча — та же молчащая кнопка.
    pub(crate) fn fix_blueprint(&mut self, x: i32, y: i32) -> Option<Entity> {
        if self.blueprint_at(x, y).is_none() && !self.fix_lacks(x, y).is_empty() {
            return None;
        }
        let (t, _) = self.fix_target(x, y)?;
        // Руина стоит, где стоит: доступ, зонирование и верхний ряд — ворота
        // **новой** постройки, а не работы над старой. Спросить их значило бы
        // отказать «?» за шахтой, ещё заваленной, — без причины, которую
        // игрок мог бы понять (§12.53): работа просто ждёт, пока до руины
        // докопаются, как любой чертёж. Слой тоже не спрашиваем (§12.425): что
        // во что превращается, руина уже сказала сама (`examine` · `repair`), а
        // `on` у тайла про **стройку** — сломанная лежанка чинится в обычную,
        // которую строят на полу, и с `on: broken_bed` её нельзя было бы
        // поставить из палитры.
        if !self.spawn_blueprint(x, y, t) {
            return None;
        }
        self.blueprint_at(x, y)
    }

    /// Приказ коту по руине (§12.379): работу над ней берёт **этот** кот, а не
    /// ближайший свободный. Сейчас это ярлык — исход от кота не зависит, — но
    /// тем же жестом потом пойдут руины, которые по силам не каждому.
    ///
    /// Чертёж, которому не хватает материала, кот не возьмёт: сперва подвоз
    /// (§12.15). Тогда приказ только размечает работу, и её возьмёт кто угодно.
    /// `None` — клетка не руина, и приказ обычный.
    pub(super) fn fix_order(&mut self, unit_id: &str, x: i32, y: i32) -> Option<bool> {
        self.fix_target(x, y)?;
        let mut cats = self.world.query::<(Entity, &UnitId, &Position)>();
        let (cat, from) = cats
            .iter(&self.world)
            .find(|(_, id, _)| id.0 == unit_id)
            .map(|(e, _, p)| (e, (p.x, p.y)))?;
        if self.world.get::<Away>(cat).is_some() {
            return Some(false);
        }
        let Some(bp_e) = self.fix_blueprint(x, y) else {
            return Some(false);
        };
        Some(self.take_blueprint(cat, from, bp_e, x, y))
    }

    /// Завал ли на клетке (§12.395): клетка вне палитры (`internal`), не
    /// руина, не деталь объекта-штампа и снимается до пола, а не до ямы, —
    /// значит волна сноса (инвариант 4) её не касается, и разбирать её можно
    /// с любой стороны.
    pub(super) fn rubble_at(&mut self, x: i32, y: i32) -> bool {
        if !self.in_bounds(x, y) {
            return false;
        }
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        let rules = self.world.resource::<TileRules>();
        if tile < 0 || !rules.is_internal(tile) || rules.is_fixed(tile) || rules.stripped(tile) < 0
        {
            return false;
        }
        self.structure_at(x, y).is_none()
    }

    /// Приказ коту по завалу (§12.395): разбор берёт **этот** кот, как работу
    /// над руиной (§12.379). Снос размечается тем же чертежом, что у кнопки
    /// «Разобрать» и у ластика; уже размеченный не отменяется, а отдаётся коту.
    /// `None` — клетка не завал, и приказ обычный.
    pub(super) fn clear_order(&mut self, unit_id: &str, x: i32, y: i32) -> Option<bool> {
        if !self.rubble_at(x, y) {
            return None;
        }
        let mut cats = self.world.query::<(Entity, &UnitId, &Position)>();
        let (cat, from) = cats
            .iter(&self.world)
            .find(|(_, id, _)| id.0 == unit_id)
            .map(|(e, _, p)| (e, (p.x, p.y)))?;
        if self.world.get::<Away>(cat).is_some() {
            return Some(false);
        }
        let planned = self
            .blueprint_at(x, y)
            .filter(|&e| self.world.get::<Blueprint>(e).is_some_and(|bp| bp.tile < 0));
        let bp_e = match planned {
            Some(e) => e,
            None => {
                if !self.add_blueprint(x, y, -1) {
                    return Some(false);
                }
                self.blueprint_at(x, y)?
            }
        };
        Some(self.take_blueprint(cat, from, bp_e, x, y))
    }

    /// Отдать размеченную работу именно этому коту — общее у приказа по руине
    /// и по завалу. Работу без материала кот не возьмёт (сперва подвоз,
    /// §12.15), спящего приказ не будит (§12.51): тогда работа только
    /// размечена, и её возьмёт кто угодно.
    fn take_blueprint(
        &mut self,
        cat: Entity,
        from: (i32, i32),
        bp_e: Entity,
        x: i32,
        y: i32,
    ) -> bool {
        let Some((tile, supplied, other)) = ({
            let rules = self.world.resource::<TileRules>();
            self.world.get::<Blueprint>(bp_e).map(|bp| {
                (
                    bp.tile,
                    missing(rules, self.world.resource::<BaseMap>(), bp).is_empty(),
                    bp.assignee,
                )
            })
        }) else {
            return false;
        };
        if !supplied || other == Some(cat) {
            return true;
        }
        if self.world.resource::<AutoRest>().0 && self.world.get::<Rest>(cat).is_some() {
            return true;
        }
        let steps = {
            let map = self.world.resource::<BaseMap>();
            let rules = self.world.resource::<TileRules>();
            let reach = Reach::all(map, rules, from);
            let Some((spot, _)) = build_spot(map, rules, &reach, (x, y), tile, None, &[]) else {
                return true;
            };
            reach.path_to(spot.0, spot.1).unwrap_or_default()
        };
        if let Some(prev) = other {
            self.world
                .entity_mut(prev)
                .remove::<(Assignment, Path, Stride)>();
        }
        self.release_task(cat);
        if let Some(mission_e) = self.world.get::<Squad>(cat).map(|s| s.0) {
            self.disband(mission_e);
        }
        if let Some(mut bp) = self.world.get_mut::<Blueprint>(bp_e) {
            bp.assignee = Some(cat);
        }
        self.world
            .entity_mut(cat)
            .remove::<Order>()
            .insert((Assignment(bp_e), Path { steps }));
        true
    }

    /// Поставить чертежи `tile` на весь прямоугольник — один жест рамкой.
    /// Вернёт true, если хоть одна клетка изменилась.
    pub fn add_blueprint_rect(&mut self, x: i32, y: i32, w: i32, h: i32, tile: i32) -> bool {
        note(
            &mut self.world,
            format!("build_rect {x} {y} {w} {h} {tile}"),
        );
        let mut changed = false;
        for (cx, cy) in rect_cells(x, y, w, h) {
            changed |= self.add_blueprint(cx, cy, tile);
        }
        changed
    }

    /// Клетки штампа `def`, поставленного якорем в `(x, y)` с поворотом `rot`.
    /// `None` — такого штампа нет или он вылезает за карту.
    ///
    /// Одно выражение на всех потребителей — постановку, маску превью и снос
    /// (инвариант 14): второй экземпляр геометрии в JS однажды покажет зелёной
    /// рамку, которую фасад отклонит.
    fn stamp_cells(&self, def: usize, x: i32, y: i32, rot: u8) -> Option<Vec<((i32, i32), i16)>> {
        let rule = self.world.resource::<StructureRules>().0.get(def)?;
        let cells = rule.stamp((x, y), rot);
        cells
            .iter()
            .all(|&((cx, cy), _)| self.in_bounds(cx, cy))
            .then_some(cells)
    }

    /// Влезает ли штамп сюда целиком: ворота те же, что у одиночного тайла
    /// (§12.27, §12.111, §12.157), но спрашиваются **по всему штампу разом**.
    ///
    /// План собирается со **всеми** клетками штампа сразу, и только потом
    /// каждая проверяется. Иначе результат зависел бы от порядка обхода: глухой
    /// ряд лаборатории отнимал бы подход сам у себя, пока ряд мест под ним ещё
    /// не размечен, — и штамп отклонялся бы в зависимости от того, с какого
    /// угла его собирать.
    ///
    /// **Свободные слоты** (§12.283) требуют свободного пола: в карте, без
    /// постройки поверх (`solid` или нет — неважно, слот это место работы, а
    /// не проход) и не под чужим слотом. Отмечаются они в плане **до** проверки
    /// клеток: построенная клетка штампа на собственный слот не встанет, а
    /// лежанка рядом со слотом получит отказ зонирования, как рядом со столом.
    fn stamp_fits(
        &mut self,
        def: usize,
        anchor: (i32, i32),
        rot: u8,
        cells: &[((i32, i32), i16)],
    ) -> bool {
        if cells.is_empty() {
            return false;
        }
        if !self.structure_is_open(def) {
            return false;
        }
        let Some(rule) = self.world.resource::<StructureRules>().0.get(def).cloned() else {
            return false;
        };
        let slots = rule.slots_at(anchor, rot);
        let zone = rule.slot_zone();
        let mut plan = self.plan();
        let floor = self.world.resource::<TileRules>().base();
        for &(sx, sy) in &slots {
            if !self.in_bounds(sx, sy) || plan.slot_at(sx, sy).is_some() {
                return false;
            }
            let t = plan.tile_at(sx, sy);
            let free = match floor {
                Some(f) => t == f,
                None => t >= 0 && !self.world.resource::<TileRules>().is_solid(t),
            };
            if !free {
                return false;
            }
        }
        for &((cx, cy), t) in cells {
            plan.set(cx, cy, t);
        }
        for &(sx, sy) in &slots {
            plan.reserve(sx, sy, zone);
        }
        let (map, rules) = (
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
        );
        // Клетка, где этот тайл уже стоит, штамп не держит: `place_structure`
        // её пропускает, а спросить её воротами значило бы спросить «можно ли
        // лабораторию на лабораторию» — и получить отказ слоя (§12.237).
        //
        // Свободные слоты спрашиваются зонированием тайла, чей шум они несут:
        // поставить стол брифинга так, что слот ляжет вплотную к лежанке,
        // нельзя по тому же доводу, что и наоборот.
        cells
            .iter()
            .all(|&((cx, cy), t)| map.tile_at(cx, cy) == t || may_build(&plan, rules, (cx, cy), t))
            && slots
                .iter()
                .all(|&at| crate::jobs::zoning_ok(&plan, rules, at, zone))
    }

    /// Маска превью для штампа: влезает ли он якорем в каждую клетку карты.
    ///
    /// Байт на клетку, как у `buildable`, но отвечает он не «можно ли сюда
    /// тайл», а «встанет ли отсюда весь штамп»: у объекта запрещённой бывает
    /// только постановка целиком, и красить половину рамки было бы враньём.
    ///
    /// Считается **по всей карте**, а не по рамке под курсором (§12.302): из неё
    /// вид красит, куда объект вообще встанет, ещё до того, как игрок повёл
    /// мышь. Рамки у штампа нет и накопления тоже — штамп ставится одним
    /// кликом, и ответ по якорю от соседних якорей не зависит. Дорого (штамп
    /// на каждую клетку), поэтому воркер зовёт её не каждым кадром, а только
    /// когда ответ мог измениться.
    pub fn structure_buildable(&mut self, def: i32, rot: i32) -> Vec<u8> {
        let (def, rot) = (def.max(0) as usize, rot.rem_euclid(4) as u8);
        if def >= self.world.resource::<StructureRules>().0.len() {
            return Vec::new();
        }
        let mut out = vec![0u8; (self.width * self.height) as usize];
        for cy in 0..self.height {
            for cx in 0..self.width {
                let ok = self
                    .stamp_cells(def, cx, cy, rot)
                    .is_some_and(|cells| self.stamp_fits(def, (cx, cy), rot, &cells));
                out[(cy * self.width + cx) as usize] = u8::from(ok);
            }
        }
        out
    }

    /// Поставить объект-штамп якорем в `(x, y)` с поворотом `rot` (§12.160).
    ///
    /// Решение **атомарно**: либо весь штамп размечен, либо не поставлено
    /// ничего. Это единственное, чем штамп отличается от рамки тайлов, где
    /// частичный успех — норма: рамка это N решений игрока, а штамп одно.
    ///
    /// Чертежей заводится по одному на клетку, поэтому стройку, подвоз и снос
    /// ведёт вся прежняя машинерия; сущность `Structure` нужна ровно затем,
    /// чтобы объект можно было снести целиком и посчитать слотом.
    pub fn place_structure(&mut self, def: i32, x: i32, y: i32, rot: i32) -> bool {
        note(&mut self.world, format!("place {def} {x} {y} {rot}"));
        if def < 0 {
            return false;
        }
        let (d, rot) = (def as usize, rot.rem_euclid(4) as u8);
        let Some(cells) = self.stamp_cells(d, x, y, rot) else {
            return false;
        };
        if !self.stamp_fits(d, (x, y), rot, &cells) {
            return false;
        }
        for &((cx, cy), t) in &cells {
            if self.world.resource::<BaseMap>().tile_at(cx, cy) == t {
                continue; // эта клетка уже такая — чертежу нечего делать
            }
            if let Some(e) = self.blueprint_at(cx, cy) {
                let mut bp = self.world.get_mut::<Blueprint>(e).unwrap();
                if bp.tile != t {
                    bp.tile = t;
                    bp.progress = 0;
                }
                continue;
            }
            self.world.spawn(Blueprint {
                x: cx,
                y: cy,
                tile: t,
                progress: 0,
                assignee: None,
                delivered: Vec::new(),
            });
        }
        let serial = self.next_serial();
        self.world.spawn(Structure {
            def: d,
            anchor: (x, y),
            rot,
            serial,
            name: String::new(),
        });
        true
    }

    /// Следующий порядковый номер постановки (§12.284): после наибольшего из
    /// стоящих объектов. Счётчика-ресурса нет — номер едет в снимке у самого
    /// объекта, и второй источник «сколько поставлено» разошёлся бы с миром.
    pub(crate) fn next_serial(&mut self) -> u32 {
        let mut q = self.world.query::<&Structure>();
        q.iter(&self.world).map(|s| s.serial).max().unwrap_or(0) + 1
    }

    /// Штамп, которому принадлежит клетка: `(сущность, его клетки)`.
    ///
    /// Линейный поиск по `Structure`, как `blueprint_at` по чертежам: объектов
    /// на базе десятки, а второй реестр «клетка → объект» разошёлся бы с картой
    /// на первом же сносе.
    fn structure_at(&mut self, x: i32, y: i32) -> Option<(Entity, Vec<((i32, i32), i16)>)> {
        let mut q = self.world.query::<(Entity, &Structure)>();
        let found: Vec<(Entity, usize, (i32, i32), u8)> = q
            .iter(&self.world)
            .map(|(e, s)| (e, s.def, s.anchor, s.rot))
            .collect();
        for (e, def, anchor, rot) in found {
            let cells = self.stamp_cells(def, anchor.0, anchor.1, rot)?;
            if cells.iter().any(|&(xy, _)| xy == (x, y)) {
                return Some((e, cells));
            }
        }
        None
    }

    /// Ластик по прямоугольнику. Решение принимается на всю рамку сразу: сперва
    /// снимаем чертежи, и только если снимать было нечего — планируем снос пола.
    ///
    /// Потайловый переключатель на рамке дал бы кашу: там, где часть клеток уже
    /// запланирована, один жест половину снял бы, а половину поставил, и результат
    /// зависел бы от того, что игрок делал раньше. Порядок «сначала отмена» ещё и
    /// безопаснее — отмена ничего не разрушает.
    /// Инструмент «Разбор завала» (§12.432): ластик, который берёт **только
    /// завал** (`rubble_cells`), — постройку им не снести, сколько рамкой
    /// ни задень. Работает переключателем: есть в рамке неразмеченный завал —
    /// размечаются все такие; весь уже размечен — разметка снимается. Снос тот
    /// же, что у ластика и кнопки «Разобрать» (`add_blueprint(.., -1)`).
    pub fn clear_rubble_rect(&mut self, x: i32, y: i32, w: i32, h: i32) -> bool {
        note(&mut self.world, format!("clear_rubble {x} {y} {w} {h}"));
        let heap = self.rubble_cells();
        let rubble: Vec<(i32, i32)> = (rect_cells(x, y, w, h))
            .filter(|at| heap.contains(at))
            .collect();
        let (marked, fresh): (Vec<_>, Vec<_>) = rubble
            .into_iter()
            .partition(|&(cx, cy)| self.demolish_planned(cx, cy));
        let mut changed = false;
        if fresh.is_empty() {
            for (cx, cy) in marked {
                changed |= self.cancel_blueprint(cx, cy);
            }
        } else {
            for (cx, cy) in fresh {
                changed |= self.add_blueprint(cx, cy, -1);
            }
        }
        changed
    }

    /// Весь завал базы: тайл-обломки (`TileRules::is_rubble`), кроме деталей стоящих
    /// объектов (§12.714) — построенный стол по признакам тайла от завала не отличить.
    /// Одно выражение на «Расчистить», его маску и верхний слой ластика.
    fn rubble_cells(&mut self) -> std::collections::HashSet<(i32, i32)> {
        let stamps: Vec<(usize, (i32, i32), u8)> = {
            let mut q = self.world.query::<&Structure>();
            q.iter(&self.world)
                .map(|s| (s.def, s.anchor, s.rot))
                .collect()
        };
        let built: std::collections::HashSet<(i32, i32)> = (stamps.into_iter())
            .filter_map(|(def, (x, y), rot)| self.stamp_cells(def, x, y, rot))
            .flatten()
            .map(|(at, _)| at)
            .collect();
        let (map, rules) = (
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
        );
        rect_cells(0, 0, self.width, self.height)
            .filter(|&(x, y)| rules.is_rubble(map.tile_at(x, y)))
            .filter(|at| !built.contains(at))
            .collect()
    }

    /// Маска инструмента «Разбор завала» (§12.432): 1 там, где завал ещё не
    /// размечен на разбор. Вид красит её теми же зелёными клетками, что маску
    /// постройки (§12.302).
    pub fn rubble_mask(&mut self) -> Vec<u8> {
        let (w, h) = (self.width, self.height);
        // Размеченный снос собираем разом: маска считается каждым кадром, пока
        // инструмент в руке, и опрос чертежей на каждую клетку стоил бы
        // клетки × чертежи.
        let planned: std::collections::HashSet<(i32, i32)> = {
            let mut q = self.world.query::<&Blueprint>();
            q.iter(&self.world)
                .filter(|bp| bp.tile < 0)
                .map(|bp| (bp.x, bp.y))
                .collect()
        };
        let mut mask = vec![0u8; (w * h) as usize];
        for (x, y) in self.rubble_cells() {
            if !planned.contains(&(x, y)) {
                mask[(y * w + x) as usize] = 1;
            }
        }
        mask
    }

    /// Размечен ли на клетке снос (чертёж с тайлом `-1`).
    pub(crate) fn demolish_planned(&mut self, x: i32, y: i32) -> bool {
        self.blueprint_at(x, y)
            .is_some_and(|e| self.world.get::<Blueprint>(e).is_some_and(|bp| bp.tile < 0))
    }

    pub fn plan_demolish_rect(&mut self, x: i32, y: i32, w: i32, h: i32) -> bool {
        note(&mut self.world, format!("erase_rect {x} {y} {w} {h}"));
        // Объект убирается **целиком и одним решением** (§12.160): половина
        // лаборатории — не лаборатория на полтора места, а мусор.
        //
        // ⚠️ Правило «сперва отмена, и если было что отменять — выходим» к нему
        // не применяется, и это не мелочь. У недостроенного объекта часть клеток
        // стоит чертежами, а часть уже построена: отмена сняла бы первые и
        // вышла, оставив вторые стоять, — а сущность объекта к тому моменту уже
        // despawn'нута, и каждый следующий ластик работал бы поклеточно. Ровно
        // так лаборатория и разбиралась по кусочкам.
        //
        // Поэтому у объекта отмена и снос — не альтернативы, а две половины
        // одного решения: спланированные клетки снимаются, построенные встают в
        // снос, и после жеста от объекта не остаётся ничего.
        let mut done: Vec<(i32, i32)> = Vec::new();
        let mut changed = false;
        for (cx, cy) in rect_cells(x, y, w, h) {
            if done.contains(&(cx, cy)) {
                continue;
            }
            let Some((e, whole)) = self.structure_at(cx, cy) else {
                continue;
            };
            // Стартовый штамп (`internal`, §12.418) целиком не сносится: его
            // клетки лежат под завалом, и ластик снимает с них по слою, как с
            // любого завала (§12.420). Объект при этом живёт —
            // `prune_structures` считает раскопку и ремонт ростом клетки.
            let internal = self
                .world
                .get::<Structure>(e)
                .and_then(|s| self.world.resource::<StructureRules>().0.get(s.def))
                .is_some_and(|r| r.internal);
            if internal {
                continue;
            }
            self.world.despawn(e);
            for (xy, tile) in whole {
                changed |= self.cancel_blueprint(xy.0, xy.1);
                // Снос планируется только тому, что объект **успел построить**:
                // клетка, до которой стройка не дошла, так и осталась полом, и
                // сносить под ней нечего — жест отменяет постройку, а не
                // выкапывает яму на её месте.
                if self.world.resource::<BaseMap>().tile_at(xy.0, xy.1) == tile {
                    changed |= self.add_blueprint(xy.0, xy.1, -1);
                }
                done.push(xy);
            }
        }

        // Остальная рамка — прежним правилом: сперва отмена, и только если
        // снимать было нечего, планируем снос.
        //
        // Выход наверх (`surface`: шлюз и его руины) рамка не трогает вовсе
        // (§12.411): без него нет ни вылазок, ни новых котов, и сносят его
        // только кликом по одной клетке — осознанно, а не заодно с завалом.
        // Завал над шлюзом (§12.418) — не выход, а завал: он `surface` лишь
        // потому, что лежит в верхнем ряду, и рамка берёт его, как любой
        // другой. Отличает его то же, что любой завал: вне палитры и не
        // `fixed` (шлюз и руины `fixed`).
        let single = w.abs() <= 1 && h.abs() <= 1;
        let cells: Vec<(i32, i32)> = {
            let (map, rules) = (
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
            );
            rect_cells(x, y, w, h)
                .filter(|c| !done.contains(c))
                .filter(|&(cx, cy)| {
                    let t = map.tile_at(cx, cy);
                    single || !rules.is_surface(t) || (rules.is_internal(t) && !rules.is_fixed(t))
                })
                .collect()
        };
        let mut cancelled = false;
        for &(cx, cy) in &cells {
            cancelled |= self.cancel_blueprint(cx, cy);
        }
        if cancelled {
            return true;
        }
        // Ластик снимает **верхний слой рамки** (§12.237, §12.238): стираются
        // только клетки самого высокого уровня под ней — улучшения, если они
        // есть, иначе постройки, иначе пол. Поклеточное «каждой клетке по
        // слою» оставило бы там, где постройки соседят с голым полом, рваный
        // край ям, которого никто не просил. Без основания в палитре уровень у
        // всего построенного один — ровно как раньше.
        let heap = self.rubble_cells();
        let targets: Vec<(i32, i32)> = {
            let (map, rules) = (
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
            );
            // Завал (`internal` и `solid`, §12.372) — всегда верхний слой,
            // сколько бы под ним ни лежало (§12.408): завал над найденным ящиком
            // (§12.404) на уровень выше голого завала, и рамка по всей базе
            // брала только его. Только завал (§12.411): шлюз тоже `internal`,
            // но он постройка, а не обломки. Неснимаемое (`fixed`: пыльный и
            // починенный стол, §12.418) завалом не считается — иначе рамка
            // целилась бы в него и не снимала больше ничего.
            let level = |&(cx, cy): &(i32, i32)| {
                if heap.contains(&(cx, cy)) {
                    usize::MAX
                } else {
                    rules.level(map.tile_at(cx, cy))
                }
            };
            let top = cells.iter().map(level).max().unwrap_or(0);
            cells.iter().copied().filter(|c| level(c) == top).collect()
        };
        let mut planned = changed;
        for &(cx, cy) in &targets {
            planned |= self.add_blueprint(cx, cy, -1);
        }
        planned
    }
}

/// Короткие пути для тестов: вид их не зовёт, и в WASM они не попадают.
#[cfg(test)]
impl Sim {
    /// Ластик по одной клетке — рамка 1×1: отменить чертёж, либо запланировать снос построенного тайла.
    ///
    /// Отмена плана мгновенна — строить ещё не начинали, и большая часть «ой, не
    /// туда» приходится именно на неё. Снос готового тайла идёт через ту же
    /// очередь, что и стройка: чертёж с `tile = -1`, кот приходит на соседнюю
    /// клетку и работает. Повторный ластик по клетке с чертежом сноса отменяет
    /// его. Вернёт true, если что-то изменилось.
    pub(crate) fn plan_demolish(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("erase {x} {y}"));
        self.plan_demolish_rect(x, y, 1, 1)
    }

    /// Мгновенно снести тайл вместе с чертежом, без участия котов.
    ///
    /// Ластик игрока ходит через `plan_demolish_rect`. Вернёт true при изменении.
    pub(crate) fn demolish(&mut self, x: i32, y: i32) -> bool {
        let mut changed = self.cancel_blueprint(x, y);
        if self.world.resource_mut::<BaseMap>().set(x, y, -1) {
            changed = true;
        }
        changed
    }
}
