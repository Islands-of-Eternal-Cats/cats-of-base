//! Уборка: что лежит не на месте и кто это унесёт на склад.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::work_spot;
use crate::map::BaseMap;
use crate::path::{Idle, Reach, cheapest_pair, idle_by_id};
use crate::things::{Pick, ThingsMut, shift};

use super::promises::{claimed, pile_count, portion, portion_left};
use super::room::{
    any_store_room, best_tiers, book_load, evicted, nearest_store, rises, stock_grid, store_dest,
    top_room,
};
use super::supply::FreeCats;

/// Держит пометки уборки в согласии с картой: помечает всё, что лежит **не
/// там, где ему место**, и снимает пометку с того, что уже дома.
///
/// «Не там» — это три случая, и до §12.195 существовал только первый:
///
/// - **(а)** клетка не хранилище вовсе (`capacity` ноль) — лом на полу;
/// - **(б)** хранилище этот тип **не принимает** — ящик, которому сменили набор,
///   отдаёт назад то, что набралось до настройки;
/// - **(в)** есть хранилище **строго выше** ярусом, которое этот тип принимает и
///   куда влезет, — та самая дозаправка ящика у потребителя.
///
/// **Циклов не бывает по построению, а не по проверке.** (в) требует строго
/// большего яруса, значит между равными ничего не ездит; (б) уводит вещь только
/// оттуда, где её не примут обратно. Это тот же довод, которым §12.16
/// обосновывал одностороннее движение материала.
///
/// Снятие пометки идёт **в любом режиме**: без него доставленный лом сразу
/// становился бы задачей на самого себя и коты гоняли бы его по кругу. А вот
/// проставление — только при автоуборке: (б) и (в) это такое же «коты убирают
/// сами», как и (а), и выключивший автоуборку игрок отказался от всех трёх
/// разом. Руками помеченное при этом по-прежнему уезжает в лучший ящик — выбор
/// адресата живёт в `nearest_store` и от режима не зависит.
///
/// ⚠️ Здесь же **уборка за снесённым ящиком**: запись набора на клетке, которая
/// перестала быть ящиком, выбрасывается. Прецедент дословный — `run_auto_raids`
/// (§12.67): «у быстрого выхода обязана быть уборка».
pub(crate) fn mark_loose_scrap(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
    auto: Res<AutoTidy>,
    gates: Res<AutoRules>,
    techs: Res<Techs>,
    mut bins: ResMut<Bins>,
    mut commands: Commands,
    stacks: Query<(Entity, &Position, &Stack, Option<&ToStore>)>,
) {
    bins.0
        .retain(|&(x, y, _)| rules.priority_of(map.tile_at(x, y)) > 0);

    let stock = stock_grid(
        &map,
        stacks.iter().map(|(_, p, s, _)| ((p.x, p.y), s.count)),
    );
    // Типы считаем по тому, что в мире и правда лежит: палитра предметов ядру
    // здесь не нужна, а список выходит короче неё.
    let mut items: Vec<usize> = stacks.iter().map(|(_, _, s, _)| s.item).collect();
    items.sort_unstable();
    items.dedup();
    let best = best_tiers(&map, &rules, &bins, &stock, &items);
    let tidies = gates.tidies(&auto, &techs);

    for (e, pos, stack, mark) in &stacks {
        let tile = map.tile_at(pos.x, pos.y);
        let tier = rules.priority_of(tile);
        let top = best
            .iter()
            .find(|&&(item, _)| item == stack.item)
            .and_then(|&(_, top)| top);
        let misplaced = rises(&map, &rules, &bins, (pos.x, pos.y), stack.item, top);
        match (misplaced, mark.is_some()) {
            (false, true) => {
                commands.entity(e).remove::<ToStore>();
            }
            (true, false) if tidies || bin_pulls(tier, top) => {
                commands.entity(e).insert(ToStore);
            }
            _ => {}
        }
    }
}

/// **Назначенный ящик тянет своё и без «Автоуборки»** (§12.413).
///
/// Назначение — решение игрока «держать это здесь», и оно постоянное, а не
/// разовое: детали приходят с каждой вылазки. Ярус выше нуля принимает только
/// назначенное (§12.402), поэтому «есть ярус выше этой клетки и выше нуля»
/// и значит «этот предмет позвал ящик», без нового состояния. Влезет ли —
/// уже учтено в `best_tiers`. Одно выражение на пометку (`mark_loose_scrap`)
/// и причину у кучи (`Sim::pile_why`).
///
/// `top` — высший ярус, где этому предмету есть место (`best_tiers`).
pub(crate) fn bin_pulls(tier: i32, top: Option<i32>) -> bool {
    top.is_some_and(|t| t > tier.max(0))
}

/// Раздаёт уборку: гружёные коты несут груз на склад, пустые идут за помеченными
/// кучами.
///
/// Стоит **после** `assign_jobs` в цепочке — уборка не отбирает котов у стройки
/// и сноса. Здесь, в отличие от `assign_hauls`, вторая нога маршрута (куча →
/// склад) не оптимизируется: склад обычно одна комната, а платить пришлось бы
/// обходом на каждую кучу каждый тик, пока на полу есть мусор.
///
/// **Кучу разбирают столько котов, на сколько её хватает** (§12.48). Куча в три
/// десятка — это восемь ходок, и делать их по очереди одним котом, пока рядом
/// стоят свободные, значит превращать базу в одного работника и зрителей; а
/// падает такая куча ровно там, где игрок её видит, — с вылазки и от каравана.
/// Сколько из кучи уже обещано идущим, считается по ним самим, как в
/// `assign_equip` (§12.34), и ограничено ещё и местом на складе: кот, которому
/// некуда сдать груз, встанет с ломом в лапах, а лапы игроку не видны (§12.16).
///
/// **Куча в ячейке торгового поста разбирается вперёд всех прочих** (§12.98):
/// расстояние решает только внутри очереди. Привезённое покупкой ложится кучей
/// прямо в ячейку (§12.68), а `free_post_cell` считает ячейку с кучей занятой, —
/// значит неубранный товар держит торговый слот, за который игрок платил
/// постройкой поста. У всех остальных куч цена ходки одинакова, и там §12.14
/// («берём ближайшего») цел целиком.
///
/// **Из клетки с разным добром виды берут по очереди** (§12.715), сколько бы какого там
/// ни лежало: вся добыча падает в одну клетку у шлюза, и расстояние там не решает.
pub(crate) fn assign_tidy(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
    bins: Res<Bins>,
    // Карманы надетого (§12.656).
    items: Res<ItemRules>,
    mut commands: Commands,
    marks: Query<(Entity, &Position), With<ToStore>>,
    going: Query<(&UnitId, &Haul, Option<&Carrying>, Bears, Option<&Path>)>,
    stacks: Query<(Entity, &Position, &Stack)>,
    sites: Query<&Blueprint>,
    free_cats: FreeCats,
    mut turn: ResMut<TidyTurn>,
    // Вещи (§12.317): груз под ноги ложится со своей прочностью.
    mut things: ThingsMut,
) {
    if free_cats.is_empty() {
        return;
    }
    let (map, tiles) = (&*map, &*rules);
    let stock = stock_grid(map, stacks.iter().map(|(_, p, s)| ((p.x, p.y), s.count)));
    // Порядок — по `id`: обход ECS решал бы, кому досталось последнее место (§11).
    let mut going: Vec<Tidier> = going
        .iter()
        .map(|(id, haul, load, who, path)| (id, haul, load, items.load_of(who), path))
        .collect();
    going.sort_unstable_by_key(|&(id, ..)| id.0.as_str());
    let mut booked = book_going(map, tiles, &bins, stock.clone(), &going);

    let cats = free_cats
        .iter()
        .map(|(e, id, p, load, who)| (e, id, p, (load, items.load_of(who), (p.x, p.y))));
    let (loaded, mut empty): (Vec<_>, Vec<_>) = idle_by_id(map, tiles, cats)
        .into_iter()
        .partition(|cat| cat.extra.0.is_some());
    // Гружёные разбираются **до** проверки места на складе ниже: груз под чужую
    // площадку кладут под ноги и тогда, когда везти его некуда.
    let wanted = wanted_items(map, tiles, &sites);
    for cat in loaded {
        let (Some(load), _, at) = cat.extra else {
            continue;
        };
        send_loaded(
            &mut commands,
            &mut things,
            (map, tiles, &bins),
            &mut booked,
            &wanted,
            (cat.cat, &cat.reach, at),
            load,
        );
    }

    // Склада нет или он забит — уборки не будет вовсе. Без этой проверки коты
    // ходили бы к кучам и возвращались ни с чем, тик за тиком. Исключение —
    // выселенное из ящика (§12.402): его выносят и без места на складе.
    let has_evicted = marks.iter().any(|(e, p)| {
        stacks
            .get(e)
            .is_ok_and(|(_, _, s)| evicted(map, tiles, &bins, (p.x, p.y), s.item))
    });
    if !any_store_room(map, tiles, &stock) && !has_evicted {
        return;
    }

    let promised = promise_tidy(map, tiles, &bins, &going, &stacks, &mut booked);

    let mut open = open_marks(map, tiles, &marks, &stacks, &sites, &promised);
    let mut items: Vec<usize> = open.iter().map(|pile| pile.item).collect();
    items.sort_unstable();
    items.dedup();

    // Пустые коты: жадно разбираем пары (кот, помеченная куча) от ближней.
    // Куча остаётся в списке, пока в ней есть необещанное, — тогда её разбирают
    // несколько котов разом (§12.48).
    while !empty.is_empty() && !open.is_empty() {
        // Куда ещё есть место **под этот тип** и сколько (§12.195, §12.536).
        // Общего бюджета на базу нет: просторный склад не добавляет места
        // ящику, а со склада груз едет только ради ящика.
        let rooms: Vec<(usize, Option<(i32, i32)>)> = items
            .iter()
            .map(|&item| (item, top_room(map, tiles, &bins, &booked, item)))
            .collect();
        // Сколько примут из этой кучи; `None` внутри — вынос на пол (§12.402):
        // выселенному из ящика нигде нет места, и на складе он его не займёт.
        let target = |xy: (i32, i32), item: usize| -> Option<Option<i32>> {
            let room = rooms.iter().find(|&&(i, _)| i == item)?.1;
            match room {
                Some((tier, n)) => {
                    rises(map, tiles, &bins, xy, item, Some(tier)).then_some(Some(n))
                }
                None => evicted(map, tiles, &bins, xy, item).then_some(None),
            }
        };
        open.retain(|pile| target(pile.at, pile.item).is_some());

        // При равной цене пара берёт первую кучу списка — ею и станет очередная.
        open.sort_by_key(|pile| {
            let waits = pile.item < turn.0;
            (pile.at.1, pile.at.0, waits, pile.item, pile.stack.index())
        });

        // Стеллаж непроходим (§12.142): цена — шаги до подхода, и идёт кот туда
        // же, а не на саму клетку кучи.
        let chosen = cheapest_pair(&empty, &open, |cat, pile| {
            work_spot(map, tiles, &cat.reach, pile.at, &[]).map(|(spot, d)| (spot, (pile.rank, d)))
        });
        let Some((ci, oi, goal)) = chosen else {
            break;
        };

        let Idle {
            cat: cat_e,
            reach,
            extra: (_, cap, _),
        } = empty.remove(ci);
        // Очередь двигает только выбор: одиночная куча в стороне её не сбивает.
        let (at, item) = (open[oi].at, open[oi].item);
        if open.iter().any(|p| p.at == at && p.item != item) {
            turn.0 = item + 1;
        }
        let pile = &mut open[oi];
        let pile_e = pile.stack;
        let mut trip = portion(cap, pile.left);
        if let Some(Some(room)) = target(pile.at, item) {
            trip = trip.min(room);
            book_load(map, tiles, &bins, &mut booked, None, item, trip);
        }
        pile.left -= trip;
        if pile.left <= 0 {
            open.remove(oi);
        }
        let path = reach.path_to(goal.0, goal.1).unwrap_or_default();
        commands.entity(cat_e).insert((
            Haul {
                to: HaulTo::Store(Some(pile_e)),
                aim: None,
            },
            Path { steps: path },
        ));
    }
}

/// Склад, каким он станет, когда донесут всё, что уже в пути (§12.536): по нему
/// и раздаётся остальное.
fn book_going(
    map: &BaseMap,
    tiles: &TileRules,
    bins: &Bins,
    mut booked: Vec<i32>,
    going: &[Tidier],
) -> Vec<i32> {
    for (_, haul, load, _, path) in going {
        if let (HaulTo::Store(aim), Some(load)) = (haul.to, load) {
            let dest = store_dest(aim, *path);
            book_load(map, tiles, bins, &mut booked, dest, load.item, load.count);
        }
    }
    booked
}

/// Чего не хватает площадкам — предметы, с повторами.
fn wanted_items(map: &BaseMap, tiles: &TileRules, sites: &Query<&Blueprint>) -> Vec<usize> {
    sites
        .iter()
        .flat_map(|bp| missing(tiles, map, bp))
        .map(|(item, _)| item)
        .collect()
}

/// Гружёный кот: ему — ближайший склад со свободным местом, за вычетом того, что
/// туда уже несут.
///
/// Склада под груз нет, а чертежу нужен **другой** материал — кот кладёт груз
/// **под ноги**. Своему грузу площадки нет: подвоз раздаётся раньше уборки и
/// взял бы гружёного первым. А за чужим материалом с полными лапами не сходить
/// (§12.21) — кот дремал бы с грузом, пока стройку ведут другие. Куча на полу
/// видна и уедет на склад, когда там освободится место (инвариант 8: из мира не
/// пропадает). Работы для пустых лап нет — груз остаётся при коте: иначе каждая
/// исправленная разметка на базе без склада сыпала бы лом по полу
/// (`a_cancelled_site_leaves_the_load_on_the_cat`).
fn send_loaded(
    commands: &mut Commands,
    things: &mut ThingsMut,
    (map, tiles, bins): (&BaseMap, &TileRules, &Bins),
    booked: &mut [i32],
    wanted: &[usize],
    (cat_e, reach, at): (Entity, &Reach, (i32, i32)),
    load: &Carrying,
) {
    if let Some(((_, spot), _)) = nearest_store(map, tiles, bins, reach, booked, load.item) {
        let dest = Some(spot);
        book_load(map, tiles, bins, booked, dest, load.item, load.count);
        let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
        commands.entity(cat_e).insert((
            Haul {
                to: HaulTo::Store(None),
                aim: None,
            },
            Path { steps: path },
        ));
    } else if wanted.iter().any(|&item| item != load.item) {
        drop_load(commands, things, cat_e, at, load);
    }
}

/// Помеченная куча в раздаче уборки.
struct Marked {
    stack: Entity,
    at: (i32, i32),
    item: usize,
    /// Сколько ещё никому не обещано.
    left: i32,
    /// Очередь: ноль — вперёд всех прочих.
    rank: u8,
}

/// Помеченные кучи, в которых есть необещанное, — по клетке (§11). Куч разных
/// типов на одной клетке бывает несколько (§12.21), поэтому в ключе ещё и
/// сущность.
///
/// Первой очередью — куча в ячейке торгового поста (§12.98) и на площадке
/// постройки (§12.237): одна держит торговый слот, другая — стройку.
fn open_marks(
    map: &BaseMap,
    tiles: &TileRules,
    marks: &Query<(Entity, &Position), With<ToStore>>,
    stacks: &Query<(Entity, &Position, &Stack)>,
    sites: &Query<&Blueprint>,
    promised: &[(Entity, i32)],
) -> Vec<Marked> {
    let built_on: Vec<(i32, i32)> = sites
        .iter()
        .filter(|bp| bp.tile >= 0)
        .map(|bp| (bp.x, bp.y))
        .collect();
    let mut open: Vec<Marked> = marks
        .iter()
        .filter_map(|(e, p)| {
            let (_, _, stack) = stacks.get(e).ok()?;
            let left = stack.count - claimed(promised, e);
            let first =
                tiles.is_trade_post(map.tile_at(p.x, p.y)) || built_on.contains(&(p.x, p.y));
            (left > 0).then_some(Marked {
                stack: e,
                at: (p.x, p.y),
                item: stack.item,
                left,
                rank: u8::from(!first),
            })
        })
        .collect();
    open.sort_unstable_by_key(|pile| (pile.at.1, pile.at.0, pile.stack.index()));
    open
}

/// Носильщик в счёте уборки: кто, какая задача, груз, ноша и маршрут.
type Tidier<'a> = (
    &'a UnitId,
    &'a Haul,
    Option<&'a Carrying>,
    Option<i32>,
    Option<&'a Path>,
);

/// Сколько из каждой кучи уже обещано тем, кто к ней идёт. Обещание уборщика
/// занимает и место на складе: кот, которому некуда сдать, встал бы с грузом
/// в лапах, а лапы игроку не видны (§12.16).
fn promise_tidy(
    map: &BaseMap,
    tiles: &TileRules,
    bins: &Bins,
    going: &[Tidier],
    stacks: &Query<(Entity, &Position, &Stack)>,
    booked: &mut [i32],
) -> Vec<(Entity, i32)> {
    let mut promised: Vec<(Entity, i32)> = Vec::new();
    for (_, haul, load, cap, _) in going {
        // Груз в лапах из кучи **уже взят**, поэтому обещанием не считается:
        // обещает только тот, кто за ней ещё идёт, — или зашёл по дороге
        // добрать (§12.466), и тогда на остаток лап.
        let have = load.map_or(0, |l| l.count);
        // Кучи у уборки и подвоза общие, поэтому считаются обе раздачи разом
        // (§12.49): носильщик подвоза, не попавший в счёт, уносит лом из-под
        // приехавшего за ним уборщика — и наоборот.
        let (pile_e, stores) = match (haul.to, haul.aim) {
            (HaulTo::Store(Some(pile)), _) => (pile, true),
            _ if load.is_some() => continue,
            (HaulTo::Hand(Some(pile), _), _) => (pile, false),
            (_, Some(aim)) => (aim.pile, false),
            _ => continue,
        };
        let mut trip = portion_left(*cap, have, pile_count(stacks, pile_e));
        if stores && let Ok((_, p, s)) = stacks.get(pile_e) {
            // Больше, чем примет адресат, он не поднимет — и обещать нечего.
            // Выселенное без адресата выносят на пол, место там не считают.
            match top_room(map, tiles, bins, booked, s.item) {
                Some((tier, room)) if rises(map, tiles, bins, (p.x, p.y), s.item, Some(tier)) => {
                    trip = trip.min(room);
                    book_load(map, tiles, bins, booked, None, s.item, trip);
                }
                None if evicted(map, tiles, bins, (p.x, p.y), s.item) => {}
                _ => trip = 0,
            }
        }
        match promised.iter_mut().find(|(e, _)| *e == pile_e) {
            Some((_, n)) => *n += trip,
            None => promised.push((pile_e, trip)),
        }
    }
    promised
}

/// Кот кладёт груз под ноги: вещи остаются со своим состоянием (§12.317).
fn drop_load(
    commands: &mut Commands,
    things: &mut ThingsMut,
    cat: Entity,
    (x, y): (i32, i32),
    load: &Carrying,
) {
    // Две кучи одного типа на клетке сольёт `settle_stacks`.
    commands.spawn((
        Position { x, y },
        Stack {
            item: load.item,
            count: load.count,
        },
    ));
    shift(
        things,
        Place::Paws(cat),
        Place::Floor(x, y),
        load.item,
        load.count,
        Pick::Spent,
    );
    commands.entity(cat).remove::<Carrying>();
}

/// Что уборка унесёт **прямо сейчас**: клетка и сколько на ней лежит
/// помеченного, для чего есть склад, принимающий этот тип (§12.237).
///
/// Те же двое ворот, что у `assign_tidy`: место на складах вообще
/// (`any_store_room`) и место для этого типа (`best_tiers`). Разойдись они — и
/// чертёж ждал бы кучу, за которой уборка не пойдёт никогда.
///
/// `piles` — все кучи мира: `(клетка, предмет, сколько, помечена ли)`.
pub(crate) fn tidy_pending(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    piles: &[((i32, i32), usize, i32, bool)],
) -> Vec<((i32, i32), i32)> {
    let stock = stock_grid(map, piles.iter().map(|&(xy, _, n, _)| (xy, n)));
    if !any_store_room(map, rules, &stock) {
        return Vec::new();
    }
    let mut items: Vec<usize> = piles
        .iter()
        .filter(|&&(.., marked)| marked)
        .map(|&(_, item, ..)| item)
        .collect();
    items.sort_unstable();
    items.dedup();
    let best = best_tiers(map, rules, bins, &stock, &items);
    let mut out: Vec<((i32, i32), i32)> = Vec::new();
    for &(xy, item, count, marked) in piles {
        let welcome = best
            .iter()
            .find(|&&(i, _)| i == item)
            .is_some_and(|&(_, top)| top.is_some());
        if !(marked && welcome) {
            continue;
        }
        match out.iter_mut().find(|(c, _)| *c == xy) {
            Some((_, n)) => *n += count,
            None => out.push((xy, count)),
        }
    }
    out
}
