//! Подвоз: кто и за чем идёт к площадке, посту, станку и лаборатории.

use std::cell::OnceCell;

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::{build_spot, build_spots, held_cells, work_spot};
use crate::map::BaseMap;
use crate::path::Reach;

use super::promises::{claimed, less_incoming, need_of, pile_count, portion, tidy_promises};

/// Назначает свободных котов на доставку материала к чертежам, которым его не хватает.
///
/// Стоимость назначения — длина всего маршрута: `кот → куча → площадка`. Вторая
/// нога считается честным обходом от кучи, а не расстоянием от кота: иначе при
/// двух кучах кот брал бы ближнюю к себе, даже если из неё до стройки вдвое
/// дальше. Коту с грузом нога до кучи не нужна — он и оказывается дешевле всех.
///
/// Раздача жадная, как и в `assign_jobs` (§12.14): каждый раз берём самую
/// дешёвую пару (кот, чертёж) из оставшихся.
///
/// **Носильщиков у площадки столько, на сколько хватает недостачи** (§12.48).
/// Дорогой тайл — это несколько ходок, и делать их по очереди одним котом,
/// когда рядом стоят свободные, значит превращать базу в одного работника и
/// зрителей. Считается это по самим котам: гружёные вычитаются из недостачи
/// (`less_incoming`), идущие налегке — обещанной ходкой своего типа: за какой
/// кучей и за каким типом пошёл кот, записано наводкой в самой задаче (§12.49).
///
/// Чертежи сноса сюда не попадают: снос ничего не стоит, он материал возвращает.
pub(crate) fn assign_hauls(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
    // Карманы надетого (§12.656).
    items: Res<ItemRules>,
    mut commands: Commands,
    blueprints: Query<(Entity, &Blueprint)>,
    deals: Query<(Entity, &Deal)>,
    crafts: Query<(Entity, &Craft)>,
    recipes: Res<CraftRules>,
    topics: Query<(Entity, &Research)>,
    topics_rules: Res<ResearchRules>,
    // Кого сгонять нельзя (§12.103): носильщик выбирает, где встать, тем же
    // `build_spot`, что и строитель, — значит и обходить занятых обязан так же.
    standing: Query<(&Position, Option<&Path>), With<UnitId>>,
    stacks: Query<(Entity, &Position, &Stack)>,
    going: Porters,
    free_cats: FreeCats,
) {
    let (incoming, aiming) = in_transit(&items, &going);
    // Адресаты, которым чего-то не хватает сверх уже обещанного.
    let mut needy = site_needs(&map, &rules, &blueprints, &incoming);
    needy.extend(post_needs(
        &map,
        &deals,
        (&crafts, &recipes),
        (&topics, &topics_rules),
        &incoming,
    ));
    // Считаются **обе** раздачи разом: уборка ходит к тем же кучам, и её
    // носильщик, не попавший в счёт, уносит лом из-под приехавшего за ним
    // подвоза.
    let mut spoken_for: Vec<(Entity, i32)> = tidy_promises(
        going
            .iter()
            .map(|(_, h, l, c, g)| (h, l, items.load_of(c, g))),
        &stacks,
    );
    let promised = promise_trips(aiming, &mut needy, &mut spoken_for, &stacks);

    let free_of = |item: usize| free_stock(item, &stacks, &deals, &going, &free_cats);
    cut_to_free(&mut needy, free_of);
    let mut pool = stock_sites(&mut needy, &promised, free_of);

    // Бюджет: остаток после всех обещаний. Ушёл в ноль — адресат снабжён, и
    // звать к нему некого.
    for n in &mut needy {
        n.budget = n.miss.iter().map(|&(_, count)| count).sum::<i32>();
    }
    // Адресат, к которому не подойти ни с одной клетки, не сойдётся ни в одну
    // пару (§12.298): `build_spot` перебирает ровно эти клетки. Отсев идёт до
    // обходов от куч — при массовой разметке пола на пустоте подход есть только
    // у кромки, а глубинные чертежи иначе стоили бы обхода от каждой кучи
    // каждый тик, пока не достроится всё.
    needy.retain(|n| n.budget > 0 && build_spots(&map, &rules, n.at, n.tile).next().is_some());
    if needy.is_empty() {
        return;
    }
    // Все три списка приходят в порядке обхода ECS, а он зависит от истории
    // вставок (§11). Жадный выбор ниже при равной длине маршрута берёт первую
    // пару, поэтому порядок протекал бы в поведение: та же база после загрузки
    // сохранения повезла бы лом иначе (§12.45). Сортируем входы — адресаты и
    // кучи по клетке, коты по `id` (как в `assign_equip`, §12.34). Тип в ключе
    // кучи нужен потому, что на одной клетке лежат кучи разных типов (§12.21),
    // а флаг продажи — потому, что сделка адресуется шлюзом, на котором может
    // стоять и чертёж.
    needy.sort_unstable_by_key(|n| (n.at.1, n.at.0, n.dest));

    let map = &*map;
    let tiles = &*rules;
    let held = &held_cells(standing.iter())[..];
    let mut idle = idle_cats(map, tiles, &items, &free_cats);
    // Обходы от куч нужны только пустым котам — гружёный идёт сразу на площадку.
    // Остаток кучи считается за вычетом обещанного идущим (§12.49): расписанная
    // куча из списка уходит, и второго кота к пустому месту не зовут.
    let mut piles = if idle.iter().any(|(_, _, load, ..)| load.is_none()) {
        open_piles(&stacks, &spoken_for)
    } else {
        Vec::new()
    };

    while !idle.is_empty() && !needy.is_empty() {
        // Ни одна пара не сошлась: нужного нет вовсе или до него не дойти. Коты
        // остаются свободными — `assign_jobs` найдёт им бесплатную работу.
        let Some((_, ci, ni, goal, pi)) =
            cheapest_trip(map, tiles, held, &idle, &needy, &piles, &pool)
        else {
            break;
        };

        let (_, cat_e, loaded, cap, reach) = idle.remove(ci);
        let path = reach.path_to(goal.0, goal.1).unwrap_or_default();
        // Адресат остаётся в списке, пока ему есть что везти (§12.48): гружёный
        // забирает из недостачи ровно свой груз, идущий налегке — обещанную
        // ходку своего типа. Ушёл бюджет в ноль — снабжён, следующего кота
        // позовут другие. Учёт ведётся тут же, потому что команды применяются
        // после системы, и `going` только что назначенных ещё не видит.
        let n = &mut needy[ni];
        if !n.committed {
            reserve(&mut pool, &n.miss);
            n.committed = true;
        }
        let to = n.dest.haul(n.target);
        let aim = book_trip(n, loaded, cap, pi.map(|pi| &mut piles[pi]));
        if n.budget <= 0 || n.miss.is_empty() {
            needy.remove(ni);
        }
        piles.retain(|&(_, _, _, left, _)| left > 0);
        commands
            .entity(cat_e)
            .insert((Haul { to, aim }, Path { steps: path }));
    }
}

/// Коты с задачей переноса — и гружёные, и идущие налегке.
type Porters<'w, 's> = Query<
    'w,
    's,
    (
        &'static UnitId,
        &'static Haul,
        Option<&'static Carrying>,
        Option<&'static Carry>,
        Option<&'static Gear>,
    ),
>;

/// Свободные коты, которых можно послать за грузом; ноша в лапах — от
/// прерванной ходки.
pub(super) type FreeCats<'w, 's> = Query<
    'w,
    's,
    (
        Entity,
        &'static UnitId,
        &'static Position,
        Option<&'static Carrying>,
        Option<&'static Carry>,
        Option<&'static Gear>,
    ),
    Free,
>;

/// Что уже везут этому адресату гружёные коты.
fn brought(incoming: &[(Entity, usize, i32)], target: Entity) -> Vec<(usize, i32)> {
    incoming
        .iter()
        .filter(|&&(e, ..)| e == target)
        .map(|&(_, item, count)| (item, count))
        .collect()
}

/// Чего не хватает площадкам — за вычетом груза в пути.
fn site_needs(
    map: &BaseMap,
    rules: &TileRules,
    blueprints: &Query<(Entity, &Blueprint)>,
    incoming: &[(Entity, usize, i32)],
) -> Vec<Needy> {
    blueprints
        .iter()
        .filter_map(|(e, bp)| {
            let brought = brought(incoming, e);
            let mut miss = missing(rules, map, bp);
            less_incoming(&mut miss, &brought);
            let committed = bp.delivered.iter().any(|&(_, n)| n > 0) || !brought.is_empty();
            (!miss.is_empty()).then_some(Needy {
                target: e,
                at: (bp.x, bp.y),
                tile: bp.tile,
                miss,
                dest: Dest::Site,
                committed,
                budget: 0,
            })
        })
        .collect()
}

/// Чего не хватает постам, станкам и лабораториям — за вычетом груза в пути.
///
/// **Продажа, заказ мастерской и тема-вскрытие** (§12.44, §12.102, §12.133)
/// снабжаются ровно как площадка: игрок разметил, куда деть добро, а несёт
/// его любой свободный кот (§12.16). Отдельной раздачи у них нет, и друг от
/// друга они отличаются только тем, чего не хватает (§12.592). Возят к ним
/// **только со складских куч** (§12.69, §12.130).
fn post_needs(
    map: &BaseMap,
    deals: &Query<(Entity, &Deal)>,
    (crafts, recipes): (&Query<(Entity, &Craft)>, &CraftRules),
    (topics, topic_rules): (&Query<(Entity, &Research)>, &ResearchRules),
    incoming: &[(Entity, usize, i32)],
) -> Vec<Needy> {
    let sales = deals.iter().filter(|(_, d)| !d.buying).map(|(e, d)| {
        let miss = vec![(d.item, d.count - d.delivered)];
        (e, d.cell, miss, Dest::Sale)
    });
    let shops = crafts
        .iter()
        .map(|(e, o)| (e, o.cell, craft_missing(recipes, o), Dest::Shop));
    let labs = topics
        .iter()
        .map(|(e, t)| (e, t.cell, topic_missing(topic_rules, t), Dest::Lab));
    sales
        .chain(shops)
        .chain(labs)
        .filter_map(|(target, at, mut miss, dest)| {
            less_incoming(&mut miss, &brought(incoming, target));
            (!miss.is_empty()).then(|| Needy {
                target,
                at,
                tile: map.tile_at(at.0, at.1),
                miss,
                dest,
                committed: true,
                budget: 0,
            })
        })
        .collect()
}

/// Сколько предмета можно везти станкам, лабораториям и площадкам.
///
/// Забронированное под продажу базе уже не принадлежит (§12.50), и знает
/// это `work_hauls`: подняв груз, он режет недостачу тем же `free_to_spend`.
/// Не срезать её здесь — значит раздать ходку, которую подъём тут же
/// отклонит: кот получает `Haul`, `work_hauls` снимает его тем же тиком, а
/// следующим раздача повторяет всё заново. Это не лишняя ходка (§12.15), а
/// вечный цикл: кот не двигается, но и свободным его не видит никто, —
/// в том числе `assign_nap`, и дремать он не уходит **никогда** (§12.52).
/// Продажи это не касается: она и есть тот, кому бронь принадлежит.
fn free_stock(
    item: usize,
    stacks: &Query<(Entity, &Position, &Stack)>,
    deals: &Query<(Entity, &Deal)>,
    going: &Porters,
    free_cats: &FreeCats,
) -> i32 {
    let free = crate::trade::free_to_spend(
        stacks.iter().map(|(_, _, s)| s),
        deals.iter().map(|(_, d)| d),
        going.iter().filter_map(|(_, h, l, ..)| l.map(|l| (h, l))),
        item,
    );
    // Плюс то, что уже в лапах у свободных котов: их ходка не поднимает
    // ничего со склада, а донести ношу они обязаны (§12.15) — ровно
    // поэтому `work_hauls` режет недостачу только на подъёме.
    let in_paws: i32 = free_cats
        .iter()
        .filter_map(|(_, _, _, load, ..)| load)
        .filter(|load| load.item == item)
        .map(|load| load.count)
        .sum();
    free.max(0) + in_paws
}

/// Режет недостачу станков и лабораторий свободным остатком. Продажи это не
/// касается, а площадкам запас раздаёт `stock_sites`.
fn cut_to_free(needy: &mut [Needy], free_of: impl Fn(usize) -> i32) {
    for n in needy
        .iter_mut()
        .filter(|n| n.dest != Dest::Sale && n.dest != Dest::Site)
    {
        for slot in n.miss.iter_mut() {
            slot.1 = slot.1.min(free_of(slot.0));
        }
        n.miss.retain(|&(_, count)| count > 0);
    }
}

/// Свободные коты по `id`, каждый — со своим обходом.
fn idle_cats<'a>(
    map: &BaseMap,
    tiles: &TileRules,
    items: &ItemRules,
    free_cats: &'a FreeCats,
) -> Vec<Idle<'a>> {
    let mut idle: Vec<Idle> = free_cats
        .iter()
        .map(|(e, id, p, load, carry, gear)| {
            (
                id.0.as_str(),
                e,
                load.map(|l| (l.item, l.count)),
                items.load_of(carry, gear),
                Reach::all(map, tiles, (p.x, p.y)),
            )
        })
        .collect();
    idle.sort_unstable_by_key(|&(id, ..)| id);
    idle
}

/// Кучи, в которых осталось необещанное, — по клетке и типу.
fn open_piles(
    stacks: &Query<(Entity, &Position, &Stack)>,
    spoken_for: &[(Entity, i32)],
) -> Vec<Pile> {
    let mut piles: Vec<Pile> = stacks
        .iter()
        .filter_map(|(e, p, s)| {
            let left = s.count - claimed(spoken_for, e);
            (left > 0).then(|| (e, (p.x, p.y), s.item, left, OnceCell::new()))
        })
        .collect();
    piles.sort_unstable_by_key(|&(_, (x, y), item, ..)| (y, x, item));
    piles
}

/// Записывает ходку на адресата и на кучу: гружёный забирает из недостачи
/// ровно свой груз, идущий налегке — обещанное из кучи. Отдаёт наводку — она
/// есть только у идущего налегке (§12.49).
fn book_trip(
    n: &mut Needy,
    loaded: Option<(usize, i32)>,
    cap: Option<i32>,
    pile: Option<&mut Pile>,
) -> Option<Aim> {
    let (item, promise, aim) = match (loaded, pile) {
        (Some((item, count)), _) => (item, count, None),
        (None, Some((pile, _, item, left, _))) => {
            let take = portion(cap, *left).min(need_of(&n.miss, *item));
            *left -= take;
            let aim = Aim {
                pile: *pile,
                item: *item,
            };
            (*item, take, Some(aim))
        }
        // Пустой кот без кучи в паре недостижим: у пустого пара строится
        // только через кучу.
        (None, None) => return None,
    };
    less_incoming(&mut n.miss, &[(item, promise)]);
    n.budget -= promise;
    aim
}

/// Кот, идущий налегке: `id`, адресат, наводка и ноша.
type Going<'a> = (&'a str, Entity, Aim, Option<i32>);

/// Что уже везут к каждому адресату — по самим носильщикам, а не по claim'у на
/// адресате (§12.48): груз гружёных (адресат, тип, сколько) и отдельно идущие
/// налегке. Гружёный вычитается из недостачи своим грузом, идущий — обещанной
/// ходкой; тип у обоих известен, потому что у второго он записан наводкой
/// (§12.49).
fn in_transit<'a>(
    items: &ItemRules,
    going: &'a Porters,
) -> (Vec<(Entity, usize, i32)>, Vec<Going<'a>>) {
    let mut incoming: Vec<(Entity, usize, i32)> = Vec::new();
    // Идущие налегке — отдельным списком: их обещание меряется не только лапами
    // и кучей, но и нуждой адресата, а она известна только после того, как из
    // недостачи вычтен весь груз в пути. Порядок — по `id`, чтобы обрезание по
    // остатку не зависело от обхода ECS (§11).
    let mut aiming: Vec<Going> = Vec::new();
    for (id, haul, load, carry, gear) in going {
        let Some(target) = haul.to.target() else {
            continue;
        };
        match (load, haul.aim) {
            (Some(load), _) => incoming.push((target, load.item, load.count)),
            (None, Some(aim)) => {
                aiming.push((id.0.as_str(), target, aim, items.load_of(carry, gear)))
            }
            // Наводки нет и груза нет: кот идёт к адресату, но за чем — не
            // записано. У живой раздачи такого не бывает; снимок мог приехать
            // из партии, где наводки ещё не было.
            (None, None) => {}
        }
    }
    aiming.sort_unstable_by_key(|&(id, ..)| id);
    (incoming, aiming)
}

/// Обещания идущих налегке: каждый увезёт не больше лап, не больше необещанного
/// в куче и не больше, чем адресату нужно этого типа (§12.49). Вычитает их из
/// недостачи и дописывает в `spoken_for` — сколько из кучи расписано: по этому
/// остатку раздача решает, звать ли к ней ещё кота.
///
/// Отдаёт, сколько из куч обещано адресатам, по типам: эти штуки ещё лежат, но
/// площадкам без обещания их больше не видать (§12.262).
fn promise_trips(
    aiming: Vec<Going>,
    needy: &mut [Needy],
    spoken_for: &mut Vec<(Entity, i32)>,
    stacks: &Query<(Entity, &Position, &Stack)>,
) -> Vec<(usize, i32)> {
    let mut promised: Vec<(usize, i32)> = Vec::new();
    for (_, target, aim, cap) in aiming {
        let Some(n) = needy.iter_mut().find(|n| n.target == target) else {
            continue; // адресат уже снабжён — обещать нечего
        };
        let left = pile_count(stacks, aim.pile) - claimed(spoken_for, aim.pile);
        let promise = portion(cap, left.max(0)).min(need_of(&n.miss, aim.item));
        if promise <= 0 {
            continue;
        }
        less_incoming(&mut n.miss, &[(aim.item, promise)]);
        if n.dest != Dest::Sale {
            match promised.iter_mut().find(|(i, _)| *i == aim.item) {
                Some((_, p)) => *p += promise,
                None => promised.push((aim.item, promise)),
            }
        }
        match spoken_for.iter_mut().find(|(e, _)| *e == aim.pile) {
            Some((_, n)) => *n += promise,
            None => spoken_for.push((aim.pile, promise)),
        }
    }
    promised
}

/// **Площадку снабжают, только если её можно закрыть целиком** (§12.262).
/// Жадная пара «ближайший кот — ближайшая площадка» размазывала скудный
/// запас: два кота несли по половине на две площадки, не достраивалась ни
/// одна, а материал запирался в них до отмены. Теперь запас (`pool`) —
/// свободное минус обещанное идущими налегке (оно ещё лежит в кучах) —
/// сперва отдаётся начатым площадкам, меньший остаток первым, при равенстве
/// по клетке (§11). Начатая, которую закрыть нечем, ждёт. Нетронутые берут
/// из остатка в раздаче — целиком и в момент, когда к ним пошёл кот:
/// резерв заранее отдал бы запас площадке, до которой никто не дойдёт.
///
/// Отдаёт остаток запаса — для нетронутых.
fn stock_sites(
    needy: &mut [Needy],
    promised: &[(usize, i32)],
    free_of: impl Fn(usize) -> i32,
) -> Vec<(usize, i32)> {
    let mut pool: Vec<(usize, i32)> = Vec::new();
    for n in needy.iter().filter(|n| n.dest == Dest::Site) {
        for &(item, _) in &n.miss {
            if !pool.iter().any(|&(i, _)| i == item) {
                let spoken = promised
                    .iter()
                    .find(|&&(i, _)| i == item)
                    .map_or(0, |&(_, p)| p);
                pool.push((item, free_of(item) - spoken));
            }
        }
    }
    let mut started: Vec<&mut Needy> = needy
        .iter_mut()
        .filter(|n| n.dest == Dest::Site && n.committed)
        .collect();
    started.sort_by_key(|n| (n.miss.iter().map(|&(_, c)| c).sum::<i32>(), n.at.1, n.at.0));
    for n in started {
        if !reserve(&mut pool, &n.miss) {
            n.miss.clear();
        }
    }
    pool
}

/// Самая дешёвая пара (кот, адресат): длина маршрута, индексы кота и адресата,
/// клетка первого шага и индекс кучи.
///
/// Куда идти первым шагом: гружёный — на площадку, пустой — к куче. Тип
/// связывает обоих: гружёный годится только той площадке, которой нужен
/// его груз, пустой идёт лишь к куче нужного типа (§12.21). У пустого
/// выбранная куча запоминается наводкой, поэтому в паре едет её индекс.
fn cheapest_trip(
    map: &BaseMap,
    tiles: &TileRules,
    held: &[(i32, i32)],
    idle: &[Idle],
    needy: &[Needy],
    piles: &[Pile],
    pool: &[(usize, i32)],
) -> Option<(i32, usize, usize, (i32, i32), Option<usize>)> {
    // Учтённое — то, что лежит на клетке с ёмкостью (§12.69). Тратится только
    // оно: ворота продажи и заказа считают склад, и подвоз к посту и к станку
    // обязан брать оттуда же (§12.130). Иначе правило говорит «с пола нельзя»,
    // а коты на глазах носят с пола — и спорят с ним картинкой.
    let in_store = |(x, y): (i32, i32)| tiles.capacity_of(map.tile_at(x, y)) > 0;
    idle.iter()
        .enumerate()
        .flat_map(|(ci, (_, _, loaded, _, reach))| {
            needy.iter().enumerate().filter_map(move |(ni, n)| {
                if !n.committed && !covers(pool, &n.miss) {
                    return None;
                }
                let wanted = |item: usize| n.miss.iter().any(|&(i, _)| i == item);
                if let Some((item, _)) = *loaded {
                    // Груз в лапах — неучтённое (§12.69): откуда кот его
                    // взял, уже не известно, а на складе он не лежит. К
                    // площадке с ним можно, к посту — нет. Случай редкий
                    // (ношу отобрали посреди ходки), но правило одно.
                    if !wanted(item) || n.dest.storage_only() {
                        return None;
                    }
                    let (spot, steps) = build_spot(map, tiles, reach, n.at, n.tile, None, held)?;
                    return Some((steps, ci, ni, spot, None));
                }
                piles
                    .iter()
                    .enumerate()
                    .filter(|(_, (_, _, item, ..))| wanted(*item))
                    .filter(|(_, (_, pile, ..))| !n.dest.storage_only() || in_store(*pile))
                    .filter_map(|(pi, (_, pile, _, _, from_pile))| {
                        // До кучи — до **подхода** к ней: куча на стеллаже
                        // лежит на клетке, на которую не встать (§12.142).
                        // Идёт кот **на подход**, а не на саму клетку кучи:
                        // на стеллаж не встать (§12.142), и маршрут до него
                        // не строится вовсе — кот «доходил» бы не сходя с
                        // места, а взять с соседней клетки уже не мог.
                        let (spot, to_pile) = work_spot(map, tiles, reach, *pile, held)?;
                        // Обход от кучи — лениво (§12.298): нужен он лишь
                        // той куче, до которой кот дошёл бы и чей тип ждут.
                        let from_pile = from_pile.get_or_init(|| Reach::all(map, tiles, *pile));
                        let (_, rest) =
                            build_spot(map, tiles, from_pile, n.at, n.tile, None, held)?;
                        Some((to_pile + rest, ci, ni, spot, Some(pi)))
                    })
                    .min_by_key(|&(steps, ..)| steps)
            })
        })
        .min_by_key(|&(steps, ..)| steps)
}

/// Свободный кот в раздаче: `id`, сущность, груз, ноша и обход от него.
type Idle<'a> = (&'a str, Entity, Option<(usize, i32)>, Option<i32>, Reach);

/// Адресат подвоза для раздачи.
///
/// Площадка и заказ на продажу лежат в одном списке намеренно: снабжаются они
/// одинаково, и `sale` решает ровно одно — какой `HaulTo` выдать (§12.44).
struct Needy {
    target: Entity,
    /// Куда идти; тайл этой клетки читает `build_spot`.
    at: (i32, i32),
    tile: i16,
    /// Чего не хватает — уже за вычетом груза, который сюда везут (§12.48).
    miss: Vec<(usize, i32)>,
    dest: Dest,
    /// Площадка уже начата — на ней лежит или к ней едет материал (§12.262).
    /// Такой запас отдан заранее; нетронутая получает его, только когда к ней
    /// впервые идёт кот, и только целиком.
    committed: bool,
    /// Сколько ещё не обещано: остаток минус ходки тех, кто уже идёт. Дошёл до
    /// нуля — адресат снабжён, и новых котов к нему не зовут.
    budget: i32,
}

/// Какому адресату везём. Четыре, и различаются они **только двумя вещами**:
/// каким `HaulTo` кончится ходка и можно ли брать с пола (§12.69). Всё
/// остальное — расстояние, наводка, счёт обещанного — у них общее, и отдельной
/// раздачи ни один не получил (§12.44, §12.102, §12.133).
///
/// Порядок вариантов значим: по нему сортируются адресаты при равной клетке,
/// а обход ECS недетерминирован (§11).
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Dest {
    Site,
    Shop,
    Lab,
    Sale,
}

impl Dest {
    /// Брать только со склада (§12.69, §12.130). Наружу база отдаёт учтённое —
    /// это пост; **станок с §12.130 туда же**: заказ есть трата запаса, и
    /// платить за него надо тем же, чем за найм, науку и аптечку. Полом
    /// снабжается одна площадка чертежа — стройка и есть то единственное, на
    /// что неучтённое годится.
    fn storage_only(self) -> bool {
        matches!(self, Dest::Sale | Dest::Shop | Dest::Lab)
    }

    /// Чем кончится ходка к этому адресату.
    fn haul(self, target: Entity) -> HaulTo {
        match self {
            Dest::Sale => HaulTo::Sale(target),
            Dest::Site => HaulTo::Site(target),
            Dest::Shop => HaulTo::Shop(target),
            Dest::Lab => HaulTo::Lab(target),
        }
    }
}

/// Куча-источник в раздаче: сущность (её запоминает наводка), клетка, тип,
/// сколько в ней осталось необещанного и обход от неё — лениво, §12.298.
type Pile = (Entity, (i32, i32), usize, i32, OnceCell<Reach>);

/// Хватает ли запаса закрыть недостачу целиком (§12.262).
fn covers(pool: &[(usize, i32)], miss: &[(usize, i32)]) -> bool {
    miss.iter()
        .all(|&(item, count)| pool.iter().any(|&(i, left)| i == item && left >= count))
}

/// Отдаёт недостачу из запаса, если его хватает целиком; иначе не трогает.
fn reserve(pool: &mut [(usize, i32)], miss: &[(usize, i32)]) -> bool {
    if !covers(pool, miss) {
        return false;
    }
    for &(item, count) in miss {
        if let Some((_, left)) = pool.iter_mut().find(|(i, _)| *i == item) {
            *left -= count;
        }
    }
    true
}
