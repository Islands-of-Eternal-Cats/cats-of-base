//! Приказы коту: «иди туда» и действие с вещью (§12.303).

use super::Sim;
use crate::components::*;
use crate::hauling::{HAND_HOLD, free_space, stock_grid};
use crate::jobs::{build_spot, work_spot};
use crate::map::BaseMap;
use crate::path::{Reach, find_path};
use crate::save::note;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

/// Что значит приказ на этой клетке (§12.303); вектор — маршрут до места работы.
enum HandVerb {
    Take(Entity, Vec<(i32, i32)>),
    Put(Vec<(i32, i32)>),
    Site(Entity, Vec<(i32, i32)>),
    Shop(Entity, Vec<(i32, i32)>),
    Refuse(&'static str),
}

#[wasm_bindgen]
impl Sim {
    /// Снять с кота текущую задачу, освободив всё, что она держала.
    ///
    /// Одно место на всех, кто задачу отбирает — приказ игрока и заявка на
    /// вылазку. Забыть освободить чертёж можно ровно однажды, и площадка после
    /// этого навсегда останется за котом, который давно занят другим (§12.15).
    pub(super) fn release_task(&mut self, cat: Entity) {
        if let Some(bp_e) = self.world.get::<Assignment>(cat).map(|a| a.0)
            && let Some(mut bp) = self.world.get_mut::<Blueprint>(bp_e)
        {
            bp.assignee = None;
        }
        // Подвоз освобождать нечего: носильщиков у адресата столько, сколько
        // котов к нему идёт, и записаны они у себя, а не у него (§12.48). Снять
        // с кота `Haul` (ниже) — и есть всё освобождение.
        if let Some(topic_e) = self.world.get::<Researching>(cat).map(|r| r.0)
            && let Some(mut topic) = self.world.get_mut::<Research>(topic_e)
        {
            topic.assignees.retain(|&e| e != cat);
        }
        // У заказа освобождаем **только исполнителя**: ячейка станка — свойство
        // самого заказа, а не задачи кота (§12.96), и снятая здесь потеряла бы
        // станок вместе с оплаченным материалом.
        if let Some(order_e) = self.world.get::<Crafting>(cat).map(|c| c.0)
            && let Some(mut order) = self.world.get_mut::<Craft>(order_e)
        {
            order.assignee = None;
        }
        // Груз кот при этом не бросает: донесёт, когда снова возьмётся за
        // доставку (§12.15). Сон и учёба снимаются — это осознанные действия
        // (§12.20, §12.18); парту при этом отпускает сам снятый `Study`, а
        // пациента — `assign_treat`, заметив пропажу `Treating` (§12.37).
        //
        // А вот **лечение приказом не отменяется**: раненый не «занят делом»,
        // которое можно бросить, он не может работать. Игрок волен увести его
        // куда угодно — лечиться кот будет и там, просто без койки (§12.37).
        // `OnDuty` снимается приказом наравне со всеми: «иди туда» уводит кота
        // и от рации. **Приписку (`Posted`) приказ не снимает** (§12.60) — она
        // конфигурация, и кот вернётся на узел, как только освободится, ровно
        // как тема исследования переживает уход учёного спать. Без отдельной
        // команды отмены это дало бы кота-йо-йо, поэтому она и есть (`unpost`).
        self.world.entity_mut(cat).remove::<(
            Assignment,
            Haul,
            Rest,
            Study,
            Researching,
            Crafting,
            Equipping,
            Eating,
            Treating,
            OnDuty,
            Path,
            Stride,
        )>();
    }

    /// Бросает ли кот начатое, когда бодрость ушла ниже критического порога
    /// (§12.33). Выключено — коты работают до нуля и валятся где стоят, как до
    /// второго порога.
    ///
    /// В отличие от `set_auto_tidy`, выключение **никого не будит**: уже
    /// спящий кот — это состояние, а не пометка игрока, и снимать её значило бы
    /// поднимать котов на нуле бодрости, чтобы они тут же упали снова.
    pub fn set_auto_rest(&mut self, on: bool) {
        note(&mut self.world, format!("auto_rest {on}"));
        self.world.resource_mut::<AutoRest>().0 = on;
    }

    pub(crate) fn unit_on_base(&mut self, unit_id: &str) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &UnitId, Option<&Away>)>();
        q.iter(&self.world)
            .find(|(_, id, away)| id.0 == unit_id && away.is_none())
            .map(|(e, ..)| e)
    }

    /// Приказ коту `unit_id` идти в тайл (x, y). Отменяет его джоб постройки, если был.
    /// Приказ сохраняется, даже если путь пока не найден — маршрут будет
    /// перепроложен автоматически, как только карта изменится (см. `retry_orders`).
    /// Вернёт true, если приказ принят (цель проходима), false — если цель не тайл-пол
    /// или юнит не найден.
    ///
    /// **Клетка с ролью отвечает на приказ своей ролью** (§12.85): послать кота
    /// на парту и значит записать его учиться, отдельного шага для этого нет.
    /// Это и есть жест, которым игрок пользуется, — «кликнул кота, кликнул
    /// парту», — а «иди туда» на парте не значит ничего: кот постоит и уйдёт
    /// работать. Кнопка в тулбаре остаётся вторым путём для тех, кто не хочет
    /// искать клетку глазами.
    pub fn set_target(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        // Парта и рация разбираются до всего остального: это не приказ с
        // довеском, а другие команды, и `note` о них пишут они сами.
        if self.teach_at(unit_id, x, y) {
            return true;
        }
        note(&mut self.world, format!("move {unit_id} {x} {y}"));
        let mut found = None;
        {
            let mut q = self.world.query::<(Entity, &UnitId, &Position)>();
            for (e, id, p) in q.iter(&self.world) {
                if id.0 == unit_id {
                    found = Some((e, p.x, p.y));
                    break;
                }
            }
        }
        let Some((entity, sx, sy)) = found else {
            return false;
        };
        // Кота нет на базе — приказывать некому: его позиция это шлюз, с
        // которого он ушёл, а сам он вернётся туда же (§12.22).
        if self.world.get::<Away>(entity).is_some() {
            return false;
        }

        if !self
            .world
            .resource::<BaseMap>()
            .walkable(self.world.resource::<TileRules>(), x, y)
        {
            return false;
        }
        let map_version = self.world.resource::<BaseMap>().version;
        let path = find_path(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            (sx, sy),
            (x, y),
        );

        // Приказ забирает кота у любой задачи — стройки, переноса, учёбы
        // (§12.15, §12.20). Груз он при этом не бросает: донесёт, когда снова
        // возьмётся за доставку.
        //
        // **Кроме сна, пока включено «Беречь себя»** (§12.51): спящий досыпает
        // своё, а приказ ждёт его — `Order` остаётся висеть, и маршрут проложит
        // `retry_orders` тем же тиком, каким кот проснулся. Тот же выключатель,
        // что и у вылазки, и та же причина: сон — это состояние, а не пометка
        // игрока (§12.33). Выключенный — будит, как будил всегда.
        let asleep =
            self.world.resource::<AutoRest>().0 && self.world.get::<Rest>(entity).is_some();
        if !asleep {
            self.release_task(entity);
        }

        // А вылазку приказ **распускает целиком**: состав выбран поимённо,
        // заменить выбывшего некем, и отряд, который никогда не соберётся,
        // хуже честного роспуска (§12.23). Ушедшего это не касается — такого
        // кота нет в мире базы, и приказ ему отклонён выше.
        if let Some(mission_e) = self.world.get::<Squad>(entity).map(|s| s.0) {
            self.disband(mission_e);
        }

        // Приказ сохраняется даже без пути прямо сейчас — `retry_orders`
        // перепроложит маршрут при следующем изменении карты (например, после
        // постройки коридора, открывающего доступ к цели).
        // Отметку ставим только на неудаче: приказ с найденным маршрутом ещё
        // ничего не пробовал безуспешно, и если маршрут потом потеряется (сон,
        // рана, вылазка), `retry_orders` обязан проложить его заново тем же
        // тиком, не дожидаясь смены карты.
        self.world.entity_mut(entity).insert(Order {
            x,
            y,
            tried_version: path.is_none().then_some(map_version),
        });
        // Спящему маршрут не трогаем вовсе: `Path` при `Rest` значит «идёт к
        // лежанке» (§12.20), и выданный к цели он остановил бы сам сон, а
        // снятый — оставил бы кота стоять на полдороге. Приказ подхватит
        // `retry_orders`, как только `Rest` снимется.
        if asleep {
            return true;
        }
        match path {
            Some(p) => {
                self.world.entity_mut(entity).insert(Path { steps: p });
            }
            None => {
                self.world.entity_mut(entity).remove::<(Path, Stride)>();
            }
        }
        true
    }

    /// Приказ игрока с карты (§12.303): куча и ячейка отвечают действием с вещью,
    /// остальное — обычное «иди туда». Парта отвечает первой, как и в `set_target`.
    pub fn command_at(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        if self.teach_at(unit_id, x, y) {
            return true;
        }
        if let Some(done) = self.fix_order(unit_id, x, y) {
            return done;
        }
        if let Some(done) = self.clear_order(unit_id, x, y) {
            return done;
        }
        match self.hand_verb(unit_id, x, y) {
            Some(HandVerb::Refuse(_)) => false,
            Some(verb) => self.give_hand(unit_id, x, y, verb),
            None => self.set_target(unit_id, x, y),
        }
    }

    /// Что сделает приказ этому коту на этой клетке (§12.303), тегом: `take` ·
    /// `put` · `site` · `shop` или причина отказа `full` · `refuses` · `unneeded` ·
    /// `booked` · `unreachable` · `asleep`. Пустая строка — обычное «иди туда».
    /// Вид по тегу подбирает слово, а решает одно выражение на клик и панель.
    pub fn hand_tag(&mut self, unit_id: &str, x: i32, y: i32) -> String {
        // Шлюз — дверь в штаб (§12.349): свободного кота второй клик ведёт в
        // окрестности, кота из отряда — на его отряд. Решает вид:
        // команды в мир этот клик не шлёт.
        if let Some(tag) = self.gate_door(unit_id, x, y) {
            return tag.to_string();
        }
        // Руина отвечает работой над собой (§12.379): `examine` · `repair`.
        // Ремонт без материала на базе — отказ (§12.419): тем же `fix_why`,
        // что гасит кнопку «Починить».
        if let Some((_, examine)) = self.fix_target(x, y) {
            let why = self.fix_why(x, y);
            if !why.is_empty() {
                return why;
            }
            return if examine { "examine" } else { "repair" }.to_string();
        }
        // Завал отвечает разбором (§12.395): пойдёт именно этот кот.
        if self.rubble_at(x, y) {
            return "dismantle".to_string();
        }
        match self.hand_verb(unit_id, x, y) {
            None => "",
            Some(HandVerb::Take(..)) => "take",
            Some(HandVerb::Put(_)) => "put",
            Some(HandVerb::Site(..)) => "site",
            Some(HandVerb::Shop(..)) => "shop",
            Some(HandVerb::Refuse(why)) => why,
        }
        .to_string()
    }

    /// Чем шлюз отвечает коту (§12.349): `nearby` — свободный кот пойдёт
    /// шарить рядом (штаб откроется на окрестностях с ним отмеченным), `squad` — у кота
    /// свой отряд, и окно откроется на нём. `None` — клетка не шлюз, заказов в
    /// рулсете нет или кота нет на базе: тогда приказ обычный.
    fn gate_door(&mut self, unit_id: &str, x: i32, y: i32) -> Option<&'static str> {
        if self.world.resource::<MissionRules>().0.is_empty() {
            return None;
        }
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        if !self.world.resource::<TileRules>().is_gate(tile) {
            return None;
        }
        let mut q = self.world.query::<(Entity, &UnitId)>();
        let cat = q
            .iter(&self.world)
            .find(|(_, id)| id.0 == unit_id)
            .map(|(e, _)| e)?;
        if self.world.get::<Away>(cat).is_some() {
            return None;
        }
        if self.world.get::<Enlisted>(cat).is_some() {
            return Some("squad");
        }
        // Свободного ждут «Окрестности» штаба (§12.349): без стола он ходит
        // на любой заказ.
        Some("nearby")
    }

    fn hand_verb(&mut self, unit_id: &str, x: i32, y: i32) -> Option<HandVerb> {
        let mut cats = self.world.query::<(Entity, &UnitId, &Position)>();
        let (cat, from) = cats
            .iter(&self.world)
            .find(|(_, id, _)| id.0 == unit_id)
            .map(|(e, _, p)| (e, (p.x, p.y)))?;
        if self.world.get::<Away>(cat).is_some() {
            return None;
        }
        let load = self.world.get::<Carrying>(cat).map(|c| c.item);
        let verb = match load {
            Some(item) => self.hand_put(item, x, y)?,
            None => self.hand_take(x, y)?,
        };
        if matches!(verb, HandVerb::Refuse(_)) {
            return Some(verb);
        }
        if self.world.resource::<AutoRest>().0 && self.world.get::<Rest>(cat).is_some() {
            return Some(HandVerb::Refuse("asleep"));
        }
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let reach = Reach::all(map, rules, from);
        let spot = match verb {
            HandVerb::Site(..) | HandVerb::Shop(..) => {
                build_spot(map, rules, &reach, (x, y), map.tile_at(x, y), None, &[])
            }
            _ => work_spot(map, rules, &reach, (x, y), &[]),
        };
        let Some((spot, _)) = spot else {
            return Some(HandVerb::Refuse("unreachable"));
        };
        let steps = reach.path_to(spot.0, spot.1).unwrap_or_default();
        Some(match verb {
            HandVerb::Take(pile, _) => HandVerb::Take(pile, steps),
            HandVerb::Put(_) => HandVerb::Put(steps),
            HandVerb::Site(e, _) => HandVerb::Site(e, steps),
            HandVerb::Shop(e, _) => HandVerb::Shop(e, steps),
            refuse => refuse,
        })
    }

    /// Адресат груза на клетке: площадка и станок раньше склада — на клетке
    /// чертежа кот несёт материал чертежу (§12.303).
    fn hand_put(&mut self, item: usize, x: i32, y: i32) -> Option<HandVerb> {
        let mut sites = self.world.query::<(Entity, &Blueprint)>();
        let site = sites
            .iter(&self.world)
            .find(|(_, bp)| (bp.x, bp.y) == (x, y) && bp.tile >= 0)
            .map(|(e, bp)| {
                (
                    e,
                    need_has(
                        &missing(
                            self.world.resource::<TileRules>(),
                            self.world.resource::<BaseMap>(),
                            bp,
                        ),
                        item,
                    ),
                )
            });
        if let Some((e, needed)) = site {
            return Some(if needed {
                HandVerb::Site(e, Vec::new())
            } else {
                HandVerb::Refuse("unneeded")
            });
        }
        let mut crafts = self.world.query::<(Entity, &Craft)>();
        let shop = crafts
            .iter(&self.world)
            .find(|(_, c)| c.cell == (x, y))
            .map(|(e, c)| {
                let miss = craft_missing(self.world.resource::<CraftRules>(), c);
                (e, need_has(&miss, item))
            });
        if let Some((e, needed)) = shop {
            return Some(if needed {
                HandVerb::Shop(e, Vec::new())
            } else {
                HandVerb::Refuse("unneeded")
            });
        }
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        if rules.capacity_of(map.tile_at(x, y)) <= 0 {
            return None;
        }
        let tiered = rules.priority_of(map.tile_at(x, y)) > 0;
        if !self.world.resource::<Bins>().accepts(tiered, x, y, item) {
            return Some(HandVerb::Refuse("refuses"));
        }
        let mut stacks = self.world.query::<(&Position, &Stack)>();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let stock = stock_grid(
            map,
            stacks.iter(&self.world).map(|(p, s)| ((p.x, p.y), s.count)),
        );
        let bins = self.world.resource::<Bins>();
        Some(if free_space(map, rules, bins, &stock, (x, y), item) > 0 {
            HandVerb::Put(Vec::new())
        } else {
            HandVerb::Refuse("full")
        })
    }

    /// Куча, которую кот возьмёт с клетки: первая по палитре со свободным от
    /// брони запасом (§12.50, §12.303). Выбирать тип игрока не просим: лишний тип
    /// разберёт следующая ходка.
    fn hand_take(&mut self, x: i32, y: i32) -> Option<HandVerb> {
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let mut here: Vec<(usize, Entity)> = q
            .iter(&self.world)
            .filter(|(_, p, s)| (p.x, p.y) == (x, y) && s.count > 0)
            .map(|(e, _, s)| (s.item, e))
            .collect();
        here.sort_unstable_by_key(|&(item, e)| (item, e.index()));
        if here.is_empty() {
            return None;
        }
        let free: Vec<(usize, i32)> = {
            let mut piles = self.world.query::<&Stack>();
            let mut deals = self.world.query::<&Deal>();
            let mut paws = self.world.query::<(&Haul, &Carrying)>();
            here.iter()
                .map(|&(item, _)| {
                    let n = crate::trade::free_to_spend(
                        piles.iter(&self.world),
                        deals.iter(&self.world),
                        paws.iter(&self.world),
                        item,
                    );
                    (item, n)
                })
                .collect()
        };
        Some(
            here.iter()
                .find(|&&(item, _)| need_has(&free, item))
                .map_or(HandVerb::Refuse("booked"), |&(_, pile)| {
                    HandVerb::Take(pile, Vec::new())
                }),
        )
    }

    fn give_hand(&mut self, unit_id: &str, x: i32, y: i32, verb: HandVerb) -> bool {
        note(&mut self.world, format!("hand {unit_id} {x} {y}"));
        let mut cats = self.world.query::<(Entity, &UnitId)>();
        let Some(cat) = cats
            .iter(&self.world)
            .find(|(_, id)| id.0 == unit_id)
            .map(|(e, _)| e)
        else {
            return false;
        };
        let (to, steps) = match verb {
            HandVerb::Take(pile, steps) => (HaulTo::Hand(Some(pile), HAND_HOLD), steps),
            HandVerb::Put(steps) => (HaulTo::Put(x, y), steps),
            HandVerb::Site(e, steps) => (HaulTo::Site(e), steps),
            HandVerb::Shop(e, steps) => (HaulTo::Shop(e), steps),
            HandVerb::Refuse(_) => return false,
        };
        self.release_task(cat);
        if let Some(mission_e) = self.world.get::<Squad>(cat).map(|s| s.0) {
            self.disband(mission_e);
        }
        self.world
            .entity_mut(cat)
            .remove::<Order>()
            .insert((Haul { to, aim: None }, Path { steps }));
        true
    }
}

/// Есть ли в наборе `(предмет, сколько)` положительная запись на этот предмет.
pub(super) fn need_has(miss: &[(usize, i32)], item: usize) -> bool {
    miss.iter().any(|&(i, n)| i == item && n > 0)
}
