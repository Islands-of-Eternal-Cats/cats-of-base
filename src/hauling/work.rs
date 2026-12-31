//! Работа носильщика: кот дошёл — поднимает груз или сдаёт его.
//!
//! `work_hauls` собирает картину тика (`Scene`) и разводит котов по адресатам;
//! что делать у каждого, — в своей функции: `at_site`, `at_desk`, `at_sale`,
//! `at_hand`, `at_put`, `at_store`.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::{build_spot, held_cells, worked_cells};
use crate::map::BaseMap;
use crate::path::Reach;
use crate::things::{Pick, ThingsMut, shift};

use super::pickup::{Floor, StacksMut, gather_at, next_pile, take_from_pile, take_needed};
use super::promises::{less_incoming, need_of, portion, portion_left};
use super::room::{
    book_load, evicted, free_space, nearest_store, rises, room_at, stock_grid, store_dest,
    unload_spot,
};

/// Сколько тиков кот с грузом ждёт, куда его нести, прежде чем груз заберёт
/// раздача (§12.303): десять секунд на ×1 — на второй приказ из двух кликов.
pub(crate) const HAND_HOLD: u16 = 60;

/// Носильщик, чья очередь пришла.
struct Porter<'a> {
    cat: Entity,
    at: (i32, i32),
    haul: &'a Haul,
    load: Option<&'a Carrying>,
    /// Сколько уносит за ходку: лапы и карманы (`ItemRules::load_of`).
    cap: Option<i32>,
    /// Ещё в дороге: делать нечего, разве что адресат исчез.
    walking: bool,
}

impl Porter<'_> {
    /// Дотягивается ли до адресата: своя клетка или сосед по стороне.
    fn reaches(&self, (x, y): (i32, i32)) -> bool {
        (self.at.0 - x).abs() + (self.at.1 - y).abs() <= 1
    }
}

/// Картина на начало тика: пока носильщики работают, она не меняется.
struct Scene<'a> {
    map: &'a BaseMap,
    rules: &'a TileRules,
    bins: &'a Bins,
    /// Кого сгонять нельзя (§12.103): сдающий груз выбирает клетку тем же
    /// `build_spot`, что и строитель.
    held: Vec<(i32, i32)>,
    /// Кучи, к которым кто-то уже идёт: добор и заход по дороге их не трогают,
    /// иначе пришедший нашёл бы пустое место ценой ходки (§12.466).
    aimed: Vec<Entity>,
    /// Где лежала каждая помеченная куча: добирать по дороге можно только то,
    /// чему есть куда подняться.
    homes: Vec<(Entity, (i32, i32))>,
    /// Груз во всех лапах — для брони (`trade::free_to_spend`).
    paws: Vec<(&'a Haul, &'a Carrying)>,
}

impl Scene<'_> {
    fn worked(&self, at: (i32, i32)) -> Vec<(i32, i32)> {
        worked_cells(self.map, self.rules, at)
    }

    fn tier(&self, (x, y): (i32, i32)) -> i32 {
        self.rules.priority_of(self.map.tile_at(x, y))
    }

    /// Что уже везут к адресату. Носильщиков у него несколько (§12.48), и
    /// берущий с кучи обязан вычесть чужой груз: иначе второй кот поднимет то
    /// же самое, а на площадке этого уже никто не ждёт — и груз осядет в лапах,
    /// где игроку его не видно и не разметить (§12.16).
    fn brought(&self, target: Entity) -> Vec<(usize, i32)> {
        self.paws
            .iter()
            .filter(|(haul, _)| haul.to.target() == Some(target))
            .map(|(_, load)| (load.item, load.count))
            .collect()
    }

    /// Можно ли уборщику добрать эту кучу по дороге (§12.466): помечена, никем
    /// не занята и поднимется ярусом.
    fn extra(&self, pile: Entity, item: usize, tier: i32) -> bool {
        !self.aimed.contains(&pile)
            && self
                .homes
                .iter()
                .find(|&&(h, _)| h == pile)
                .is_some_and(|&(_, at)| {
                    rises(self.map, self.rules, self.bins, at, item, Some(tier))
                })
    }
}

/// Носильщики, добравшиеся до цели: набирают лом на куче и сдают его адресату.
///
/// Отпустить задачу (снять `Haul`, обнулить claim) — штатный исход, а не
/// ошибка: кучу могли разобрать раньше, склад — заполниться, маршрут —
/// оборваться. Раздатчик на следующем тике попробует снова, груз при этом
/// остаётся на коте.
pub(crate) fn work_hauls(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
    bins: Res<Bins>,
    // Карманы надетого (§12.656).
    items: Res<ItemRules>,
    commands: Commands,
    cats: Query<(
        Entity,
        &Position,
        &Haul,
        Option<&Carrying>,
        Option<&Path>,
        (Option<&Carry>, Option<&Gear>),
        &UnitId,
    )>,
    mut blueprints: Query<&mut Blueprint>,
    mut deals: Query<&mut Deal>,
    mut crafts: Query<&mut Craft>,
    recipes: Res<CraftRules>,
    mut topics: Query<&mut Research>,
    topics_rules: Res<ResearchRules>,
    standing: Query<(&Position, Option<&Path>), With<UnitId>>,
    stacks: StacksMut,
    // Пометка «на склад» (§12.466): добирать в лапы уборка вправе только её.
    marked: Query<(), With<ToStore>>,
    // Вещи (§12.317): поднятая, сданная и положенная штука везёт свою прочность.
    things: ThingsMut,
) {
    let scene = Scene {
        map: &map,
        rules: &rules,
        bins: &bins,
        held: held_cells(standing.iter()),
        aimed: cats
            .iter()
            .filter_map(|(_, _, haul, ..)| match (haul.to, haul.aim) {
                (HaulTo::Store(Some(pile)) | HaulTo::Hand(Some(pile), _), _) => Some(pile),
                (_, Some(aim)) => Some(aim.pile),
                _ => None,
            })
            .collect(),
        homes: stacks
            .iter()
            .filter(|&(e, ..)| marked.contains(e))
            .map(|(e, p, _)| (e, (p.x, p.y)))
            .collect(),
        paws: cats
            .iter()
            .filter_map(|(_, _, haul, load, ..)| load.map(|l| (haul, l)))
            .collect(),
    };
    // Порядок — по `id` (§11): кому достанется последнее место на клетке и куча
    // под ногами, решает очередь.
    let mut queue: Vec<_> = cats.iter().collect();
    queue.sort_unstable_by_key(|c| c.6.0.as_str());
    // Что уборщики уже несут на склад (§12.536): берущий с кучи вычитает чужой
    // груз из места, как у площадки (`brought`), — иначе в ящик на пять мест
    // полные лапы везли бы все, кто успел нагнуться до первой сдачи. Правится
    // по ходу, как и заполненность клеток.
    let mut loads: Vec<Load> = queue
        .iter()
        .filter_map(|&(e, _, haul, load, path, ..)| match haul.to {
            HaulTo::Store(aim) => load.map(|l| (e, l.item, l.count, store_dest(aim, path))),
            _ => None,
        })
        .collect();
    let mut floor = Floor {
        map: &map,
        stock: stock_grid(&map, stacks.iter().map(|(_, p, s)| ((p.x, p.y), s.count))),
        commands,
        stacks,
        things,
    };
    for (cat, pos, haul, load, path, (carry, gear), _) in queue {
        let me = Porter {
            cat,
            at: (pos.x, pos.y),
            haul,
            load,
            cap: items.load_of(carry, gear),
            walking: path.is_some(),
        };
        let busy = match haul.to {
            HaulTo::Site(site) => blueprints
                .get_mut(site)
                .is_ok_and(|bp| at_site(&scene, &mut floor, &me, site, bp, &deals)),
            HaulTo::Shop(desk) | HaulTo::Lab(desk) => {
                let order = crafts
                    .get(desk)
                    .map(|o| (o.cell, craft_missing(&recipes, o)));
                let topic = topics
                    .get(desk)
                    .map(|t| (t.cell, topic_missing(&topics_rules, t)));
                order.or(topic).is_ok_and(|(cell, miss)| {
                    let put = |item, given| {
                        if let Ok(mut order) = crafts.get_mut(desk) {
                            add_delivered(&mut order.delivered, item, given);
                        } else if let Ok(mut topic) = topics.get_mut(desk) {
                            add_delivered(&mut topic.delivered, item, given);
                        }
                    };
                    at_desk(&scene, &mut floor, &me, desk, cell, miss, &deals, put)
                })
            }
            HaulTo::Sale(sale) => deals
                .get_mut(sale)
                .is_ok_and(|deal| at_sale(&scene, &mut floor, &me, sale, deal)),
            HaulTo::Hand(pile, wait) => at_hand(&scene, &mut floor, &me, pile, wait, &deals),
            HaulTo::Put(x, y) => at_put(&scene, &mut floor, &me, (x, y)),
            HaulTo::Store(pile) => at_store(&scene, &mut floor, &mut loads, &me, pile),
        };
        // Адресат исчез, пока кот шёл, груз сдан или взять оказалось нечего.
        if !busy {
            floor.commands.entity(cat).remove::<Haul>();
        }
    }
}

// Ниже — по функции на адресата. Каждая отвечает, занят ли кот ходкой и дальше;
// `false` снимает с него задачу.

/// Площадка: у кучи — набрать то, чего не хватает, у чертежа — сдать.
fn at_site(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    site: Entity,
    mut bp: Mut<Blueprint>,
    deals: &Query<&mut Deal>,
) -> bool {
    if me.walking {
        return true;
    }
    let miss = missing(scene.rules, scene.map, &bp);
    // Остановка сбора (§12.466): груз в лапах и наводка на кучу — кот зашёл по
    // дороге добрать того же типа.
    let gathering = me.load.zip(me.haul.aim);
    if let (Some(load), None) = (me.load, gathering) {
        // Пришёл на площадку — сдаём груз (излишек уносит с собой).
        if me.reaches((bp.x, bp.y)) {
            let given = load.count.min(need_of(&miss, load.item));
            add_delivered(&mut bp.delivered, load.item, given);
            hand_over(floor, me.cat, site, load, given);
        }
        return false;
    }

    // Пришёл к куче: берём тот тип, которого площадке не хватает, и ровно
    // столько, сколько не хватает и влезает в лапы. Какая именно куча под
    // ногами — решается здесь, а не при раздаче. Чужой груз в пути вычитается:
    // везут его уже без нас.
    let mut left = miss;
    less_incoming(&mut left, &scene.brought(site));
    less_booked(scene, floor, deals, &mut left);
    let worked = scene.worked(me.at);
    // Сколько было в лапах до этой остановки: своё в `brought` уже вычтено из
    // недостачи.
    let before = gathering.map_or(0, |(l, _)| l.count);
    let got = match gathering {
        None => take_needed(floor, me.cat, &worked, &left, me.cap),
        Some((load, aim)) => {
            let want = portion_left(me.cap, before, need_of(&left, load.item));
            let more = gather_at(floor, me.cat, &worked, aim.pile, load.item, want, |_| true);
            Some((load.item, before + more))
        }
    };
    let Some((item, taken)) = got else {
        return false;
    };

    let reach = Reach::all(scene.map, scene.rules, me.at);
    // Площадке ещё не хватает, а лапы не полны — заходим по дороге за соседней
    // кучей того же типа (§12.466).
    let rest = need_of(&left, item) - (taken - before);
    let room = portion_left(me.cap, taken, i32::MAX);
    if rest > 0
        && room > 0
        && let Some((pile, spot)) =
            next_pile(scene.map, scene.rules, &reach, &floor.stacks, item, |e| {
                !scene.aimed.contains(&e)
            })
    {
        floor.commands.entity(me.cat).insert((
            Haul {
                to: me.haul.to,
                aim: Some(Aim { pile, item }),
            },
            Carrying { item, count: taken },
            Path {
                steps: reach.path_to(spot.0, spot.1).unwrap_or_default(),
            },
        ));
        return true;
    }
    carry_on(
        scene,
        floor,
        me,
        (item, taken),
        &reach,
        (bp.x, bp.y),
        bp.tile,
    )
}

/// Станок и лаборатория — зеркало площадки (§12.102, §12.133), и друг от друга
/// отличаются только недостачей (`miss`): у станка это цена рецепта на все
/// оставшиеся штуки, у темы — образец (§12.592). Даже адрес тот же:
/// `build_spot` ведёт к соседней клетке, потому что на станке стоять незачем.
/// `put` записывает сданное в сам заказ или тему.
fn at_desk(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    desk: Entity,
    cell: (i32, i32),
    mut miss: Vec<(usize, i32)>,
    deals: &Query<&mut Deal>,
    put: impl FnOnce(usize, i32),
) -> bool {
    if me.walking {
        return true;
    }
    let Some(load) = me.load else {
        // Пришёл к куче — берём то, чего не хватает. Чужой груз в пути
        // вычитается (§12.48), забронированное под продажу — тоже не наше
        // (§12.50).
        less_incoming(&mut miss, &scene.brought(desk));
        less_booked(scene, floor, deals, &mut miss);
        return fetch(scene, floor, me, &miss, cell);
    };
    // Пришёл — сдаём груз (излишек уносит с собой).
    if me.reaches(cell) {
        let given = load.count.min(need_of(&miss, load.item));
        put(load.item, given);
        hand_over(floor, me.cat, desk, load, given);
    }
    false
}

/// Продажа — зеркало площадки, и отличий ровно два: на месте товар не
/// укладывается в тайл, а исчезает из мира, и вместо `delivered` растут деньги
/// (§12.44).
///
/// Товар ложится в контейнер (§12.68) и **не становится кучей ни на тик**:
/// ячейка ёмкости не имеет, и `mark_loose_scrap` тут же повёз бы проданное
/// обратно на склад. Содержимое живёт счётчиком на самой сделке.
///
/// Денег здесь нет, и сделка здесь **не закрывается**: набитый контейнер ещё
/// должен уехать, и платит за него `run_trade` разом, там же, где списывается
/// покупка (§12.68). Второго места, где считаются деньги, быть не должно.
fn at_sale(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    sale: Entity,
    mut deal: Mut<Deal>,
) -> bool {
    if me.walking {
        return true;
    }
    let left = deal.count - deal.delivered;
    let Some(load) = me.load else {
        let mut miss = vec![(deal.item, left)];
        less_incoming(&mut miss, &scene.brought(sale));
        return fetch(scene, floor, me, &miss, deal.cell);
    };
    if me.reaches(deal.cell) && load.item == deal.item {
        let given = load.count.min(left).max(0);
        deal.delivered += given;
        hand_over(floor, me.cat, sale, load, given);
    }
    false
}

/// Приказ игрока «взять» (§12.303). Предел лап и бронь те же, что у всех: ручная
/// ходка покупает очерёдность, а не объём. С грузом кот ждёт, куда его нести.
fn at_hand(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    pile: Option<Entity>,
    wait: u16,
    deals: &Query<&mut Deal>,
) -> bool {
    if me.walking {
        return true;
    }
    if me.load.is_some() {
        if wait == 0 {
            return false;
        }
        floor.commands.entity(me.cat).insert(Haul {
            to: HaulTo::Hand(None, wait - 1),
            aim: None,
        });
        return true;
    }
    let lying = pile.and_then(|e| floor.stacks.get(e).ok());
    let Some(item) = lying.map(|(_, _, s)| s.item) else {
        return false; // кучу разобрали, пока кот шёл
    };
    let want = portion(me.cap, unbooked(scene, floor, deals, item));
    let Some((item, taken)) = take_from_pile(floor, me.cat, pile, &scene.worked(me.at), want)
    else {
        return false;
    };
    floor.commands.entity(me.cat).insert((
        Carrying { item, count: taken },
        Haul {
            to: HaulTo::Hand(None, HAND_HOLD),
            aim: None,
        },
    ));
    true
}

/// Приказ игрока «положить сюда» (§12.303). Пока кот шёл, ячейка могла
/// заполниться: остаток при нём, и его разберёт обычная раздача (инвариант 8).
fn at_put(scene: &Scene, floor: &mut Floor, me: &Porter, cell: (i32, i32)) -> bool {
    if me.walking {
        return true;
    }
    if let Some(load) = me.load
        && scene.worked(me.at).contains(&cell)
    {
        let free = free_space(
            scene.map,
            scene.rules,
            scene.bins,
            &floor.stock,
            cell,
            load.item,
        );
        let given = load.count.min(free);
        if given > 0 {
            floor.put_down(me.cat, cell, load.item, given);
            keep_rest(floor, me.cat, load.item, load.count - given);
        }
    }
    false
}

/// Уборка: названа куча — кот у неё (лапы пусты — поднимает, груз при нём —
/// зашёл добрать, §12.466), не названа — пришёл на склад сдавать.
fn at_store(
    scene: &Scene,
    floor: &mut Floor,
    loads: &mut Vec<Load>,
    me: &Porter,
    pile: Option<Entity>,
) -> bool {
    if me.walking {
        return true;
    }
    match (pile, me.load) {
        (Some(pile), _) => lift_for_store(scene, floor, loads, me, pile),
        (None, Some(load)) => {
            unload_at_store(scene, floor, loads, me, load);
            false
        }
        (None, None) => false,
    }
}

/// Уборщик у кучи: выбрать, куда нести, и поднять столько, сколько там примут.
///
/// Куда нести, решается **до** подъёма, поэтому с пустыми лапами тип
/// спрашивается у самой кучи: адресат зависит от типа (§12.195), а поднятому
/// могло не найтись места.
fn lift_for_store(
    scene: &Scene,
    floor: &mut Floor,
    loads: &mut Vec<Load>,
    me: &Porter,
    pile: Entity,
) -> bool {
    let &Scene {
        map, rules, bins, ..
    } = scene;
    // Куча могла исчезнуть, пока кот шёл.
    let lying = floor
        .stacks
        .get(pile)
        .ok()
        .map(|(_, p, s)| ((p.x, p.y), s.item));
    let Some(item) = me.load.map(|l| l.item).or(lying.map(|(_, item)| item)) else {
        return false;
    };
    let worked = scene.worked(me.at);
    let reach = Reach::all(map, rules, me.at);
    let ahead = stock_ahead(map, rules, bins, &floor.stock, loads, me.cat);
    let Some(((cell, spot), _)) = nearest_store(map, rules, bins, &reach, &ahead, item) else {
        // Складов нет или все полны: куча остаётся на виду, а груз — при коте,
        // его разберёт обычная раздача (инвариант 8).
        if me.load.is_none()
            && let Some((from, _)) = lying
        {
            carry_out(scene, floor, me, pile, from, item);
        }
        return false;
    };

    // Берём ровно столько, сколько влезет в адресат и в лапы: остаток честнее
    // оставить на полу, чем таскать по базе. Кучу, которой подниматься больше
    // некуда (§12.536), не берём: ящик, ради которого кот шёл, заполнят без
    // него, и везёт он то, что уже при нём.
    let tier = scene.tier(cell);
    let before = me.load.map_or(0, |l| l.count);
    let worth = lying.is_some_and(|(at, kind)| rises(map, rules, bins, at, kind, Some(tier)));
    let free = if worth {
        portion(me.cap, room_at(map, rules, bins, &ahead, spot, tier, item))
    } else {
        before
    };
    // Первой — та куча, за которой шли: на клетке могут лежать разные типы
    // (§12.21). Добор с соседних — только помеченных на склад и не тех, к
    // которым уже идёт другой (`extra`).
    let may = |e| scene.extra(e, item, tier);
    let taken = before + gather_at(floor, me.cat, &worked, pile, item, free - before, may);
    if taken == 0 {
        return false;
    }
    let room = free - taken;
    let (to, goal) = store_leg(map, rules, &reach, &floor.stacks, item, room, spot, may);
    loads.retain(|&(e, ..)| e != me.cat);
    loads.push((me.cat, item, taken, Some(spot)));
    floor.commands.entity(me.cat).insert((
        Carrying { item, count: taken },
        Haul { to, aim: None },
        Path {
            steps: reach.path_to(goal.0, goal.1).unwrap_or_default(),
        },
    ));
    true
}

/// Выселенное из ящика кот выносит на пол рядом (§12.402), когда места нет
/// нигде: иначе ящик под новый тип не освободился бы никогда.
fn carry_out(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    pile: Entity,
    from: (i32, i32),
    item: usize,
) {
    let worked = scene.worked(me.at);
    if evicted(scene.map, scene.rules, scene.bins, from, item)
        && let Some(out) = unload_spot(scene.map, scene.rules, from, &worked)
        && let Some((item, taken)) = take_from_pile(
            floor,
            me.cat,
            Some(pile),
            &worked,
            portion(me.cap, i32::MAX),
        )
    {
        floor.put_down(me.cat, out, item, taken);
    }
}

/// Пришёл на склад — сдаём, сколько влезло. Класть можно **и в клетку под
/// лапами, и в любого соседа** (§12.142, §12.250): груз кладут с прохода.
/// Клетка выбирается здесь, а не при раздаче: пока кот шёл, склад мог
/// заполниться. Из нескольких — **высший ярус** (§12.195): стоя на полу между
/// складом и стеллажом, кот дотягивается до обоих, и сданное в низший тем же
/// тиком поехало бы вверх. Не влезло в одну клетку — остаток идёт в соседние
/// того же яруса (§12.487): место на подъёме мерилось по ним же, и груз,
/// взятый под них, иначе остался бы в лапах.
fn unload_at_store(
    scene: &Scene,
    floor: &mut Floor,
    loads: &mut Vec<Load>,
    me: &Porter,
    load: &Carrying,
) {
    let free =
        |stock: &[i32], c| free_space(scene.map, scene.rules, scene.bins, stock, c, load.item);
    let worked = scene.worked(me.at);
    let tier = worked
        .iter()
        .filter(|&&c| free(&floor.stock, c) > 0)
        .map(|&c| scene.tier(c))
        .max();
    let mut left = load.count;
    for cell in worked {
        if left == 0 {
            break;
        }
        if tier != Some(scene.tier(cell)) {
            continue;
        }
        let given = left.min(free(&floor.stock, cell));
        if given > 0 {
            floor.put_down(me.cat, cell, load.item, given);
            left -= given;
        }
    }
    loads.retain(|&(e, ..)| e != me.cat);
    if left != load.count {
        keep_rest(floor, me.cat, load.item, left);
    }
}

/// Сколько предмета на базе не забронировано под продажу (§12.50): с момента
/// заявки товаром распоряжается сделка, а базе остаётся свободный остаток.
fn unbooked(scene: &Scene, floor: &Floor, deals: &Query<&mut Deal>, item: usize) -> i32 {
    crate::trade::free_to_spend(
        floor.stacks.iter().map(|(_, _, s)| s),
        deals.iter(),
        scene.paws.iter().copied(),
        item,
    )
    .max(0)
}

/// Срезать недостачу до незабронированного.
fn less_booked(
    scene: &Scene,
    floor: &Floor,
    deals: &Query<&mut Deal>,
    miss: &mut Vec<(usize, i32)>,
) {
    for slot in miss.iter_mut() {
        slot.1 = slot.1.min(unbooked(scene, floor, deals, slot.0));
    }
    miss.retain(|&(_, n)| n > 0);
}

/// Оставить коту остаток груза; пусто — снять `Carrying`.
fn keep_rest(floor: &mut Floor, cat: Entity, item: usize, left: i32) {
    let mut cat = floor.commands.entity(cat);
    if left > 0 {
        cat.insert(Carrying { item, count: left });
    } else {
        cat.remove::<Carrying>();
    }
}

/// Груз взят — нести его к адресату в клетке `cell`. Наводка на кучу отработала:
/// оставленная, она посчиталась бы вторым разом. Адресат стал недостижим, пока
/// кот шёл за грузом, — груз при нём, задача отпущена (`false`).
fn carry_on(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    (item, count): (usize, i32),
    reach: &Reach,
    cell: (i32, i32),
    tile: i16,
) -> bool {
    let mut cat = floor.commands.entity(me.cat);
    cat.insert(Carrying { item, count });
    let spot = build_spot(scene.map, scene.rules, reach, cell, tile, None, &scene.held);
    let Some((at, _)) = spot else {
        return false;
    };
    cat.insert((
        Haul {
            to: me.haul.to,
            aim: None,
        },
        Path {
            steps: reach.path_to(at.0, at.1).unwrap_or_default(),
        },
    ));
    true
}

/// Взять из-под лап недостающее (`left`) и понести в ячейку `cell` — станку,
/// лаборатории или на пост. Нечего взять — задача отпущена (`false`). Чужой груз
/// в пути и бронь вычитает вызвавший: продаже собственная бронь не помеха
/// (§12.50). Площадка сюда не ходит — она ещё добирает по дороге (§12.466).
fn fetch(
    scene: &Scene,
    floor: &mut Floor,
    me: &Porter,
    left: &[(usize, i32)],
    cell: (i32, i32),
) -> bool {
    let worked = scene.worked(me.at);
    let Some(taken) = take_needed(floor, me.cat, &worked, left, me.cap) else {
        return false;
    };
    let reach = Reach::all(scene.map, scene.rules, me.at);
    let tile = scene.map.tile_at(cell.0, cell.1);
    carry_on(scene, floor, me, taken, &reach, cell, tile)
}

/// Сдать адресату `given` штук груза: вещи уезжают со своим состоянием
/// (§12.317), излишек кот уносит с собой. Счёт сданного ведёт сам адресат.
fn hand_over(floor: &mut Floor, cat: Entity, target: Entity, load: &Carrying, given: i32) {
    shift(
        &mut floor.things,
        Place::Paws(cat),
        Place::Held(target),
        load.item,
        given,
        Pick::Spent,
    );
    keep_rest(floor, cat, load.item, load.count - given);
}

/// Груз уборщика в пути: кот, предмет, сколько и клетка сдачи.
type Load = (Entity, usize, i32, Option<(i32, i32)>);

/// Склад, каким он станет, когда донесут чужой груз (§12.536): сколько ещё
/// поднимать коту `me`, меряют по нему.
fn stock_ahead(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    stock: &[i32],
    loads: &[Load],
    me: Entity,
) -> Vec<i32> {
    let mut ahead = stock.to_vec();
    for &(cat, item, count, dest) in loads {
        if cat != me {
            book_load(map, rules, bins, &mut ahead, dest, item, count);
        }
    }
    ahead
}

/// Куда идти уборщику с грузом (§12.466): лапы не полны и рядом есть ещё
/// помеченное того же типа — к той куче, иначе на склад (`store`).
fn store_leg(
    map: &BaseMap,
    rules: &TileRules,
    reach: &Reach,
    stacks: &Query<(Entity, &Position, &mut Stack)>,
    item: usize,
    room: i32,
    store: (i32, i32),
    may: impl Fn(Entity) -> bool,
) -> (HaulTo, (i32, i32)) {
    if room > 0
        && let Some((pile, spot)) = next_pile(map, rules, reach, stacks, item, may)
    {
        return (HaulTo::Store(Some(pile)), spot);
    }
    (HaulTo::Store(None), store)
}
