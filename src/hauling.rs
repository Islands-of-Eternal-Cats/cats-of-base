//! Перенос предметов: доставка материала на площадку, уборка пола и возврат при сносе.
//!
//! Перенос — **отдельный тип задачи**, а не фаза стройки (§12.15 concept.md):
//! носильщиком и строителем могут быть разные коты, а `jobs` знает про материал
//! ровно одно — хватает его на площадке или нет.
//!
//! Кот без груза идёт к куче, с грузом — к адресату; фазу задаёт наличие
//! `Carrying`, отдельного состояния нет. Груз сам не падает: пока кот его не
//! сдал, груз в лапах, и такой кот дешевле любого другого для новой доставки.
//!
//! Тип предмета лежит в самой куче и в грузе, поэтому раздача сводит их: коту с
//! грузом годится лишь площадка, которой нужен этот тип, а пустому — лишь куча
//! нужного типа. За ходку кот везёт один тип (§12.21).
//!
//! Адресатов два (`HaulTo`): площадка, которой не хватает материала, и склад —
//! клетка с ёмкостью. Уборка (`assign_tidy`) раздаётся **после** стройки и
//! сноса: она не должна отбирать котов у настоящей работы (§12.16).
//!
//! Объём лап (`Carry`, §12.17) режет только подъём: сколько кот уже несёт, он
//! донесёт. Остаток кучи честнее оставить лежать — раздатчик пришлёт за ним
//! следующую ходку.
//!
//! **Работу делят по остатку, а не по одному коту на адресат** (§12.48).
//! Носильщиков у площадки, сделки и кучи столько, на сколько хватает остатка:
//! каждый идущий обещает ходку (не больше лап и не больше остатка), и пока
//! обещанного меньше, чем нужно, зовётся следующий. Обещания нигде не хранятся —
//! они считаются по самим котам, по их `Haul` и `Carrying`, тем же приёмом,
//! каким `assign_equip` не отправляет троих за одним комбинезоном (§12.34).
//! Отдельного claim'а поэтому нет ни у чертежа, ни у сделки, ни у пометки: его
//! пришлось бы снимать в пяти местах, откуда задачу отбирают, и однажды забыть.

use crate::things::{Pick, ThingsMut, shift};
use std::cell::OnceCell;

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::{build_spot, build_spots, held_cells, work_spot, worked_cells};
use crate::map::{BaseMap, DIRS, STEP_TICKS};
use crate::path::Reach;

// --- доставка на площадку --------------------------------------------------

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
}

/// Куча-источник в раздаче: сущность (её запоминает наводка), клетка, тип,
/// сколько в ней осталось необещанного и обход от неё — лениво, §12.298.
type Pile = (Entity, (i32, i32), usize, i32, OnceCell<Reach>);

/// Сколько этого типа адресату не хватает; ноль — не нужен вовсе.
fn need_of(miss: &[(usize, i32)], item: usize) -> i32 {
    miss.iter()
        .find(|&&(i, _)| i == item)
        .map_or(0, |&(_, n)| n)
}

/// Сколько лежит в куче; кучи может уже не быть — тогда ноль.
fn pile_count(stacks: &Query<(Entity, &Position, &Stack)>, pile: Entity) -> i32 {
    stacks.get(pile).map_or(0, |(_, _, s)| s.count)
}

/// Сколько из каждой кучи расписано на **уборку**: кот идёт за ней и унесёт
/// ходку. Считать это обязаны обе раздачи (§12.49): кучи у них общие, и
/// носильщик, не попавший в счёт, уносит лом из-под того, кто за ним приехал.
fn tidy_promises<'a>(
    going: impl Iterator<Item = (&'a Haul, Option<&'a Carrying>, Option<&'a Carry>)>,
    stacks: &Query<(Entity, &Position, &Stack)>,
) -> Vec<(Entity, i32)> {
    let mut promised: Vec<(Entity, i32)> = Vec::new();
    for (haul, load, carry) in going {
        let (HaulTo::Store(Some(pile)) | HaulTo::Hand(Some(pile), _)) = haul.to else {
            continue;
        };
        // Гружёный идёт к ней добрать (§12.466): обещано то, что влезет в лапы
        // сверх груза.
        let have = load.map_or(0, |l| l.count);
        let trip = portion(carry, pile_count(stacks, pile) + have) - have;
        match promised.iter_mut().find(|(e, _)| *e == pile) {
            Some((_, n)) => *n += trip,
            None => promised.push((pile, trip)),
        }
    }
    promised
}

/// Вычесть из недостачи то, что к адресату уже несут — в лапах или обещанием.
fn less_incoming(miss: &mut Vec<(usize, i32)>, incoming: &[(usize, i32)]) {
    for &(item, count) in incoming {
        if let Some(slot) = miss.iter_mut().find(|(i, _)| *i == item) {
            slot.1 -= count;
        }
    }
    miss.retain(|&(_, n)| n > 0);
}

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
#[allow(clippy::too_many_arguments)]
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

pub(crate) fn assign_hauls(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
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
    going: Query<(&UnitId, &Haul, Option<&Carrying>, Option<&Carry>)>,
    free_cats: Query<
        (
            Entity,
            &UnitId,
            &Position,
            Option<&Carrying>,
            Option<&Carry>,
        ),
        (
            Without<Assignment>,
            Without<Haul>,
            Without<Rest>,
            Without<Study>,
            Without<Researching>,
            Without<Crafting>,
            Without<Equipping>,
            Without<Eating>,
            Without<Healing>,
            Without<Treating>,
            Without<OnDuty>,
            Without<Squad>,
            // Пленного нет на базе, и отряда за ним больше нет (§12.40):
            // фильтр по `Squad` его бы не поймал, а работа поймала бы.
            Without<Away>,
            Without<Path>,
        ),
    >,
) {
    // Что уже везут к каждому адресату — по самим носильщикам, а не по claim'у
    // на адресате (§12.48). Гружёный вычитается из недостачи своим грузом,
    // идущий налегке — обещанной ходкой; тип у обоих известен, потому что у
    // второго он записан наводкой (§12.49).
    let mut incoming: Vec<(Entity, usize, i32)> = Vec::new();
    // Идущие налегке — отдельным списком: их обещание меряется не только лапами
    // и кучей, но и нуждой адресата, а она известна только после того, как из
    // недостачи вычтен весь груз в пути. Порядок — по `id`, чтобы обрезание по
    // остатку не зависело от обхода ECS (§11).
    let mut aiming: Vec<(&str, Entity, Aim, Option<&Carry>)> = Vec::new();
    for (id, haul, load, carry) in &going {
        let target = match haul.to {
            HaulTo::Site(e) | HaulTo::Sale(e) | HaulTo::Shop(e) | HaulTo::Lab(e) => e,
            HaulTo::Store(_) | HaulTo::Hand(..) | HaulTo::Put(..) => continue,
        };
        match (load, haul.aim) {
            (Some(load), _) => incoming.push((target, load.item, load.count)),
            (None, Some(aim)) => aiming.push((id.0.as_str(), target, aim, carry)),
            // Наводки нет и груза нет: кот идёт к адресату, но за чем — не
            // записано. У живой раздачи такого не бывает; снимок мог приехать
            // из партии, где наводки ещё не было.
            (None, None) => {}
        }
    }
    aiming.sort_unstable_by_key(|&(id, ..)| id);
    let brought = |target: Entity| -> Vec<(usize, i32)> {
        incoming
            .iter()
            .filter(|&&(e, ..)| e == target)
            .map(|&(_, item, count)| (item, count))
            .collect()
    };

    // Адресаты, которым чего-то не хватает сверх уже обещанного.
    let mut needy: Vec<Needy> = blueprints
        .iter()
        .filter_map(|(e, bp)| {
            let mut miss = missing(&rules, &map, bp);
            less_incoming(&mut miss, &brought(e));
            let committed = bp.delivered.iter().any(|&(_, n)| n > 0) || !brought(e).is_empty();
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
        .collect();
    // **Заказ на продажу — третий адресат подвоза** (§12.44), и снабжается он
    // ровно как площадка: игрок разметил, куда деть товар, а несёт его любой
    // свободный кот (§12.16). Отдельного механизма для продажи не заводится —
    // разница только в том, что на месте товар не укладывается в тайл, а
    // превращается в счётчик контейнера, а деньги за него платит `run_trade`
    // по отгрузке (§12.68).
    needy.extend(
        deals
            .iter()
            .filter(|(_, d)| !d.buying)
            .filter_map(|(e, d)| {
                let mut miss = vec![(d.item, d.count - d.delivered)];
                less_incoming(&mut miss, &brought(e));
                (!miss.is_empty()).then(|| Needy {
                    target: e,
                    at: d.cell,
                    tile: map.tile_at(d.cell.0, d.cell.1),
                    miss,
                    dest: Dest::Sale,
                    committed: true,
                    budget: 0,
                })
            }),
    );
    // **Заказ мастерской — четвёртый адресат подвоза** (§12.102), и снабжается
    // он ровно как площадка: игрок разметил работу, а материал несёт любой
    // свободный кот (§12.16). Отдельной раздачи снова не заводится — только
    // ветка в общем списке. Разницы с продажей с §12.130 нет вовсе: к обоим
    // возят **только со складских куч** — заказ есть трата запаса, и платят за
    // него тем же учтённым, чем за найм, науку и аптечку (§12.69).
    needy.extend(crafts.iter().filter_map(|(e, order)| {
        let mut miss = craft_missing(&recipes, order);
        less_incoming(&mut miss, &brought(e));
        (!miss.is_empty()).then(|| Needy {
            target: e,
            at: order.cell,
            tile: map.tile_at(order.cell.0, order.cell.1),
            miss,
            dest: Dest::Shop,
            committed: true,
            budget: 0,
        })
    }));
    // **Тема-вскрытие — пятый адресат подвоза** (§12.133), и снабжается она
    // ровно как заказ мастерской: образец везут со склада ногами, а до его
    // приезда тема просто ждёт. Отдельной раздачи снова не заводится — только
    // ветка в общем списке.
    needy.extend(topics.iter().filter_map(|(e, topic)| {
        let mut miss = topic_missing(&topics_rules, topic);
        less_incoming(&mut miss, &brought(e));
        (!miss.is_empty()).then(|| Needy {
            target: e,
            at: topic.cell,
            tile: map.tile_at(topic.cell.0, topic.cell.1),
            miss,
            dest: Dest::Lab,
            committed: true,
            budget: 0,
        })
    }));
    // Теперь обещания идущих налегке: каждый увезёт не больше лап, не больше
    // необещанного в куче и не больше, чем адресату нужно этого типа (§12.49).
    // Заодно копится, сколько из кучи расписано, — по этому остатку раздача
    // ниже решает, звать ли к ней ещё кота.
    //
    // Считаются **обе** раздачи разом: уборка ходит к тем же кучам, и её
    // носильщик, не попавший в счёт, уносит лом из-под приехавшего за ним
    // подвоза. Это и была большая часть промахов.
    let mut spoken_for: Vec<(Entity, i32)> =
        tidy_promises(going.iter().map(|(_, h, l, c)| (h, l, c)), &stacks);
    // Сколько из куч уже обещано адресатам идущими налегке, по типам: эти штуки
    // ещё лежат, но площадкам без обещания их больше не видать (§12.262).
    let mut promised: Vec<(usize, i32)> = Vec::new();
    for (_, target, aim, carry) in aiming {
        let Some(n) = needy.iter_mut().find(|n| n.target == target) else {
            continue; // адресат уже снабжён — обещать нечего
        };
        let left = pile_count(&stacks, aim.pile) - claimed(&spoken_for, aim.pile);
        let promise = portion(carry, left.max(0)).min(need_of(&n.miss, aim.item));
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

    // Забронированное под продажу базе уже не принадлежит (§12.50), и знает
    // это `work_hauls`: подняв груз, он режет недостачу тем же `free_to_spend`.
    // Не срезать её здесь — значит раздать ходку, которую подъём тут же
    // отклонит: кот получает `Haul`, `work_hauls` снимает его тем же тиком, а
    // следующим раздача повторяет всё заново. Это не лишняя ходка (§12.15), а
    // вечный цикл: кот не двигается, но и свободным его не видит никто, —
    // в том числе `assign_nap`, и дремать он не уходит **никогда** (§12.52).
    // Продажи это не касается: она и есть тот, кому бронь принадлежит.
    let free_of = |item: usize| -> i32 {
        let free = crate::trade::free_to_spend(
            stacks.iter().map(|(_, _, s)| s),
            deals.iter().map(|(_, d)| d),
            going.iter().filter_map(|(_, h, l, _)| l.map(|l| (h, l))),
            item,
        );
        // Плюс то, что уже в лапах у свободных котов: их ходка не поднимает
        // ничего со склада, а донести ношу они обязаны (§12.15) — ровно
        // поэтому `work_hauls` режет недостачу только на подъёме.
        let in_paws: i32 = free_cats
            .iter()
            .filter_map(|(_, _, _, load, _)| load)
            .filter(|load| load.item == item)
            .map(|load| load.count)
            .sum();
        free.max(0) + in_paws
    };
    for n in needy
        .iter_mut()
        .filter(|n| n.dest != Dest::Sale && n.dest != Dest::Site)
    {
        for slot in n.miss.iter_mut() {
            slot.1 = slot.1.min(free_of(slot.0));
        }
        n.miss.retain(|&(_, count)| count > 0);
    }
    // **Площадку снабжают, только если её можно закрыть целиком** (§12.262).
    // Жадная пара «ближайший кот — ближайшая площадка» размазывала скудный
    // запас: два кота несли по половине на две площадки, не достраивалась ни
    // одна, а материал запирался в них до отмены. Теперь запас (`pool`) —
    // свободное минус обещанное идущими налегке (оно ещё лежит в кучах) —
    // сперва отдаётся начатым площадкам, меньший остаток первым, при равенстве
    // по клетке (§11). Начатая, которую закрыть нечем, ждёт. Нетронутые берут
    // из остатка в раздаче ниже — целиком и в момент, когда к ним пошёл кот:
    // резерв заранее отдал бы запас площадке, до которой никто не дойдёт.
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
    // Учтённое — то, что лежит на клетке с ёмкостью (§12.69). Тратится только
    // оно: ворота продажи и заказа считают склад, и подвоз к посту и к станку
    // обязан брать оттуда же (§12.130). Иначе правило говорит «с пола нельзя»,
    // а коты на глазах носят с пола — и спорят с ним картинкой.
    let in_store = |(x, y): (i32, i32)| tiles.capacity_of(map.tile_at(x, y)) > 0;
    let mut idle: Vec<(&str, Entity, Option<(usize, i32)>, Option<&Carry>, Reach)> = free_cats
        .iter()
        .map(|(e, id, p, load, carry)| {
            (
                id.0.as_str(),
                e,
                load.map(|l| (l.item, l.count)),
                carry,
                Reach::all(map, tiles, (p.x, p.y)),
            )
        })
        .collect();
    idle.sort_unstable_by_key(|&(id, ..)| id);

    // Обходы от куч нужны только пустым котам — гружёный идёт сразу на площадку.
    // Остаток кучи считается за вычетом обещанного идущим (§12.49): расписанная
    // куча из списка уходит, и второго кота к пустому месту не зовут.
    let mut piles: Vec<Pile> = if idle.iter().any(|(_, _, load, ..)| load.is_none()) {
        stacks
            .iter()
            .filter_map(|(e, p, s)| {
                let left = s.count - claimed(&spoken_for, e);
                (left > 0).then(|| (e, (p.x, p.y), s.item, left, OnceCell::new()))
            })
            .collect()
    } else {
        Vec::new()
    };
    piles.sort_unstable_by_key(|&(_, (x, y), item, ..)| (y, x, item));

    while !idle.is_empty() && !needy.is_empty() {
        // Взгляд на кучи внутри итерации: жадный выбор их только читает, а
        // правит остаток уже после того, как пара выбрана.
        let view: &[Pile] = &piles;
        let pool_view: &[(usize, i32)] = &pool;
        // Куда идти первым шагом: гружёный — на площадку, пустой — к куче. Тип
        // связывает обоих: гружёный годится только той площадке, которой нужен
        // его груз, пустой идёт лишь к куче нужного типа (§12.21). У пустого
        // выбранная куча запоминается наводкой, поэтому в паре едет её индекс.
        let chosen = idle
            .iter()
            .enumerate()
            .flat_map(|(ci, (_, _, loaded, _, reach))| {
                needy.iter().enumerate().filter_map(move |(ni, n)| {
                    if !n.committed && !covers(pool_view, &n.miss) {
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
                        let (spot, steps) =
                            build_spot(map, tiles, reach, n.at, n.tile, None, held)?;
                        return Some((steps, ci, ni, spot, None));
                    }
                    view.iter()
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
            .min_by_key(|&(steps, ..)| steps);
        // Ни одна пара не сошлась: нужного нет вовсе или до него не дойти. Коты
        // остаются свободными — `assign_jobs` найдёт им бесплатную работу.
        let Some((_, ci, ni, goal, pi)) = chosen else {
            break;
        };

        let (_, cat_e, loaded, carry, reach) = idle.remove(ci);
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
        let (target_e, dest) = (n.target, n.dest);
        let (promise, aim) = match (loaded, pi) {
            (Some((item, count)), _) => {
                less_incoming(&mut n.miss, &[(item, count)]);
                (count, None)
            }
            (None, Some(pi)) => {
                let (pile_e, _, item, left, _) = piles[pi];
                let take = portion(carry, left).min(need_of(&n.miss, item));
                less_incoming(&mut n.miss, &[(item, take)]);
                piles[pi].3 -= take;
                (take, Some(Aim { pile: pile_e, item }))
            }
            // Пустой кот без кучи в паре недостижим: у пустого пара строится
            // только через кучу.
            (None, None) => (0, None),
        };
        n.budget -= promise;
        if n.budget <= 0 || n.miss.is_empty() {
            needy.remove(ni);
        }
        piles.retain(|&(_, _, _, left, _)| left > 0);
        let to = match dest {
            Dest::Sale => HaulTo::Sale(target_e),
            Dest::Site => HaulTo::Site(target_e),
            Dest::Shop => HaulTo::Shop(target_e),
            Dest::Lab => HaulTo::Lab(target_e),
        };
        commands
            .entity(cat_e)
            .insert((Haul { to, aim }, Path { steps: path }));
    }
}

// --- уборка ----------------------------------------------------------------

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
#[allow(clippy::too_many_arguments)]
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
pub(crate) fn assign_tidy(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
    bins: Res<Bins>,
    mut commands: Commands,
    marks: Query<(Entity, &Position), With<ToStore>>,
    going: Query<(
        &UnitId,
        &Haul,
        Option<&Carrying>,
        Option<&Carry>,
        Option<&Path>,
    )>,
    stacks: Query<(Entity, &Position, &Stack)>,
    sites: Query<&Blueprint>,
    free_cats: Query<
        (
            Entity,
            &UnitId,
            &Position,
            Option<&Carrying>,
            Option<&Carry>,
        ),
        (
            Without<Assignment>,
            Without<Haul>,
            Without<Rest>,
            Without<Study>,
            Without<Researching>,
            Without<Crafting>,
            Without<Equipping>,
            Without<Eating>,
            Without<Healing>,
            Without<Treating>,
            Without<OnDuty>,
            Without<Squad>,
            // Пленного нет на базе, и отряда за ним больше нет (§12.40):
            // фильтр по `Squad` его бы не поймал, а работа поймала бы.
            Without<Away>,
            Without<Path>,
        ),
    >,
    // Вещи (§12.317): груз под ноги ложится со своей прочностью.
    mut things: ThingsMut,
) {
    if free_cats.is_empty() {
        return;
    }
    let (map, tiles) = (&*map, &*rules);
    let stock = stock_grid(map, stacks.iter().map(|(_, p, s)| ((p.x, p.y), s.count)));
    // Склад, каким он станет, когда донесут всё, что уже в пути (§12.536): по
    // нему и раздаётся остальное. Порядок — по `id`: обход ECS решал бы, кому
    // досталось последнее место (§11).
    let mut going: Vec<_> = going.iter().collect();
    going.sort_unstable_by_key(|&(id, ..)| id.0.as_str());
    let mut booked = stock.clone();
    for (_, haul, load, _, path) in &going {
        if let (HaulTo::Store(aim), Some(load)) = (haul.to, load) {
            let dest = store_dest(aim, *path);
            book_load(map, tiles, &bins, &mut booked, dest, load.item, load.count);
        }
    }

    // Гружёные коты: каждому — ближайший склад со свободным местом, за вычетом
    // того, что туда уже несут.
    //
    // Склада под груз нет, а чертежу нужен **другой** материал — кот кладёт
    // груз **под ноги**. Своему грузу площадки нет: подвоз раздаётся раньше
    // уборки и взял бы гружёного первым. А за чужим материалом с полными лапами
    // не сходить (§12.21) — кот дремал бы с грузом, пока стройку ведут другие.
    // Куча на полу видна и уедет на склад, когда там освободится место
    // (инвариант 8: из мира не пропадает). Работы для пустых лап нет — груз
    // остаётся при коте: иначе каждая исправленная разметка на базе без склада
    // сыпала бы лом по полу (`a_cancelled_site_leaves_the_load_on_the_cat`).
    // Гружёные поэтому разбираются **до** проверки места на складе ниже.
    let wanted: Vec<usize> = sites
        .iter()
        .flat_map(|bp| missing(&rules, map, bp))
        .map(|(item, _)| item)
        .collect();
    let mut empty: Vec<(&str, Entity, Option<&Carry>, Reach)> = Vec::new();
    let mut free: Vec<_> = free_cats.iter().collect();
    free.sort_unstable_by_key(|&(_, id, ..)| id.0.as_str());
    for (cat_e, id, pos, load, carry) in free {
        let reach = Reach::all(map, &rules, (pos.x, pos.y));
        let Some(load) = load else {
            empty.push((id.0.as_str(), cat_e, carry, reach));
            continue;
        };
        if let Some(((_, spot), _)) = nearest_store(map, &rules, &bins, &reach, &booked, load.item)
        {
            let dest = Some(spot);
            book_load(map, tiles, &bins, &mut booked, dest, load.item, load.count);
            let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
            commands.entity(cat_e).insert((
                Haul {
                    to: HaulTo::Store(None),
                    aim: None,
                },
                Path { steps: path },
            ));
        } else if wanted.iter().any(|&item| item != load.item) {
            // Две кучи одного типа на клетке сольёт `settle_stacks`.
            commands.spawn((
                Position { x: pos.x, y: pos.y },
                Stack {
                    item: load.item,
                    count: load.count,
                },
            ));
            shift(
                &mut things,
                Place::Paws(cat_e),
                Place::Floor(pos.x, pos.y),
                load.item,
                load.count,
                Pick::Spent,
            );
            commands.entity(cat_e).remove::<Carrying>();
        }
    }

    // Склада нет или он забит — уборки не будет вовсе. Без этой проверки коты
    // ходили бы к кучам и возвращались ни с чем, тик за тиком. Исключение —
    // выселенное из ящика (§12.402): его выносят и без места на складе.
    let has_evicted = marks.iter().any(|(e, p)| {
        stacks
            .get(e)
            .is_ok_and(|(_, _, s)| evicted(map, &rules, &bins, (p.x, p.y), s.item))
    });
    if !any_store_room(map, &rules, &stock) && !has_evicted {
        return;
    }

    // Сколько из каждой кучи уже обещано тем, кто к ней идёт. Обещание уборщика
    // занимает и место на складе: кот, которому некуда сдать, встал бы с грузом
    // в лапах, а лапы игроку не видны (§12.16).
    let mut promised: Vec<(Entity, i32)> = Vec::new();
    for (_, haul, load, carry, _) in &going {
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
        let mut trip = portion(*carry, pile_count(&stacks, pile_e) + have) - have;
        if stores && let Ok((_, p, s)) = stacks.get(pile_e) {
            // Больше, чем примет адресат, он не поднимет — и обещать нечего.
            // Выселенное без адресата выносят на пол, место там не считают.
            match top_room(map, tiles, &bins, &booked, s.item) {
                Some((tier, room)) if rises(map, tiles, &bins, (p.x, p.y), s.item, Some(tier)) => {
                    trip = trip.min(room);
                    book_load(map, tiles, &bins, &mut booked, None, s.item, trip);
                }
                None if evicted(map, tiles, &bins, (p.x, p.y), s.item) => {}
                _ => trip = 0,
            }
        }
        match promised.iter_mut().find(|(e, _)| *e == pile_e) {
            Some((_, n)) => *n += trip,
            None => promised.push((pile_e, trip)),
        }
    }

    // Пустые коты: жадно разбираем пары (кот, помеченная куча) от ближней.
    // Куча остаётся в списке, пока в ней есть необещанное, — тогда её разбирают
    // несколько котов разом (§12.48).
    // Площадки постройки: куча на них держит стройку (§12.237), как куча в
    // ячейке поста держит торговый слот (§12.98), — и убирается той же
    // первой очередью.
    let built_on: Vec<(i32, i32)> = sites
        .iter()
        .filter(|bp| bp.tile >= 0)
        .map(|bp| (bp.x, bp.y))
        .collect();

    // Поля: куча, клетка, предмет, сколько осталось, очередь (§12.98: куча в
    // ячейке торгового поста разбирается вперёд всех прочих).
    let mut open: Vec<(Entity, (i32, i32), usize, i32, u8)> = marks
        .iter()
        .filter_map(|(e, p)| {
            let (_, _, stack) = stacks.get(e).ok()?;
            let left = stack.count - claimed(&promised, e);
            let first =
                rules.is_trade_post(map.tile_at(p.x, p.y)) || built_on.contains(&(p.x, p.y));
            (left > 0).then_some((e, (p.x, p.y), stack.item, left, u8::from(!first)))
        })
        .collect();
    let mut items: Vec<usize> = open.iter().map(|&(_, _, item, ..)| item).collect();
    items.sort_unstable();
    items.dedup();
    // Порядок обхода ECS в поведение протекать не должен (§11): при равном
    // расстоянии жадный выбор берёт первую пару. Коты — по `id`, кучи — по
    // клетке; помеченных куч разных типов на одной клетке бывает несколько
    // (§12.21), поэтому в ключе ещё и сущность.
    empty.sort_unstable_by_key(|&(id, ..)| id);
    open.sort_unstable_by_key(|&(e, (x, y), ..)| (y, x, e.index()));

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
        open.retain(|&(_, xy, item, ..)| target(xy, item).is_some());

        let chosen = empty
            .iter()
            .enumerate()
            .flat_map(|(ci, (_, _, _, reach))| {
                open.iter()
                    .enumerate()
                    .filter_map(move |(oi, &(_, xy, _, _, rank))| {
                        // Стеллаж непроходим (§12.142): цена — шаги до подхода,
                        // и идёт кот туда же, а не на саму клетку кучи.
                        work_spot(map, tiles, reach, xy, &[])
                            .map(|(spot, d)| (rank, d, ci, oi, spot))
                    })
            })
            .min_by_key(|&(rank, steps, ..)| (rank, steps));
        let Some((_, _, ci, oi, goal)) = chosen else {
            break;
        };

        let (_, cat_e, carry, reach) = empty.remove(ci);
        let (pile_e, xy, item, left, _) = open[oi];
        let mut trip = portion(carry, left);
        if let Some(Some(room)) = target(xy, item) {
            trip = trip.min(room);
            book_load(map, tiles, &bins, &mut booked, None, item, trip);
        }
        open[oi].3 -= trip;
        if open[oi].3 <= 0 {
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

/// Сколько из кучи уже обещано идущим к ней.
fn claimed(promised: &[(Entity, i32)], pile: Entity) -> i32 {
    promised
        .iter()
        .find(|&&(e, _)| e == pile)
        .map_or(0, |&(_, n)| n)
}

// --- работа носильщика -----------------------------------------------------

/// Носильщики, добравшиеся до цели: набирают лом на куче и сдают его адресату.
///
/// Отпустить задачу (снять `Haul`, обнулить claim) — штатный исход, а не
/// ошибка: кучу могли разобрать раньше, склад — заполниться, маршрут —
/// оборваться. Раздатчик на следующем тике попробует снова, груз при этом
/// остаётся на коте.
#[allow(clippy::too_many_arguments)]
pub(crate) fn work_hauls(
    map: Res<BaseMap>,
    rules: Res<TileRules>,
    bins: Res<Bins>,
    mut commands: Commands,
    cats: Query<(
        Entity,
        &Position,
        &Haul,
        Option<&Carrying>,
        Option<&Path>,
        Option<&Carry>,
        &UnitId,
    )>,
    mut blueprints: Query<&mut Blueprint>,
    mut deals: Query<&mut Deal>,
    mut crafts: Query<&mut Craft>,
    recipes: Res<CraftRules>,
    mut topics: Query<&mut Research>,
    topics_rules: Res<ResearchRules>,
    standing: Query<(&Position, Option<&Path>), With<UnitId>>,
    mut stacks: Query<(Entity, &Position, &mut Stack)>,
    // Пометка «на склад» (§12.466): добирать в лапы уборка вправе только её.
    marked: Query<(), With<ToStore>>,
    // Вещи (§12.317): поднятая, сданная и положенная штука везёт свою прочность.
    mut things: ThingsMut,
) {
    // Кучи, к которым кто-то уже идёт: добор и заход по дороге их не трогают,
    // иначе пришедший нашёл бы пустое место ценой ходки (§12.466).
    let aimed: Vec<Entity> = cats
        .iter()
        .filter_map(|(_, _, haul, ..)| match (haul.to, haul.aim) {
            (HaulTo::Store(Some(pile)) | HaulTo::Hand(Some(pile), _), _) => Some(pile),
            (_, Some(aim)) => Some(aim.pile),
            _ => None,
        })
        .collect();
    // Что уже везут к каждому адресату. Носильщиков у него теперь несколько
    // (§12.48), и берущий с кучи обязан вычесть чужой груз: иначе второй кот
    // поднимет то же самое, а на площадке этого уже никто не ждёт — и груз
    // осядет в лапах, где игроку его не видно и не разметить (§12.16).
    let incoming: Vec<(Entity, usize, i32)> = cats
        .iter()
        .filter_map(|(_, _, haul, load, ..)| {
            let target = match haul.to {
                HaulTo::Site(e) | HaulTo::Sale(e) | HaulTo::Shop(e) | HaulTo::Lab(e) => e,
                HaulTo::Store(_) | HaulTo::Hand(..) | HaulTo::Put(..) => return None,
            };
            load.map(|l| (target, l.item, l.count))
        })
        .collect();
    let brought = |target: Entity| -> Vec<(usize, i32)> {
        incoming
            .iter()
            .filter(|&&(e, ..)| e == target)
            .map(|&(_, item, count)| (item, count))
            .collect()
    };
    // Кого сгонять нельзя (§12.103): сдающий груз выбирает клетку тем же
    // `build_spot`, что и строитель.
    let held = held_cells(standing.iter());

    // ⚠️ **Заполненность клеток считается один раз на тик и правится по ходу.**
    // Пересчёт по запросу на каждого кота врёт: `spill` кладёт груз в
    // существующую кучу через мутабельный запрос (это видно сразу), а на пустой
    // клетке **спавнит новую через `Commands`** — то есть до конца тика её не
    // видит никто. Двое, шагнувших на пустой ящик одним тиком (`spread_units`
    // разводит их уже после, §12.32), считали его пустым оба и сдавали полные
    // лапы каждый: «занято 16 / 10». Общий бюджет места в `assign_tidy` это
    // прикрывал, пока адресатом была ближайшая клетка с местом — коты
    // расходились по большому складу, — но с ярусами (§12.195) все сходятся в
    // один маленький ящик, и бюджет, считающий место по базе целиком, его
    // больше не ограничивает.
    //
    // Отсюда обязанность: **всякое взятие и всякая сдача правят `stock` тут
    // же**. Второй способ узнать, сколько лежит на клетке, разойдётся с первым.
    let mut stock = stock_grid(&map, stacks.iter().map(|(_, p, s)| ((p.x, p.y), s.count)));
    // Что уборщики уже несут на склад (§12.536): берущий с кучи вычитает чужой
    // груз из места, как у площадки (`incoming`), — иначе в ящик на пять мест
    // полные лапы везли бы все, кто успел нагнуться до первой сдачи. Правится
    // по ходу вместе со `stock`. Порядок — по `id` (§11).
    let mut carriers: Vec<_> = cats.iter().collect();
    carriers.sort_unstable_by_key(|c| c.6.0.as_str());
    let mut loads: Vec<Load> = carriers
        .iter()
        .filter_map(|&(e, _, haul, load, path, ..)| match haul.to {
            HaulTo::Store(aim) => load.map(|l| (e, l.item, l.count, store_dest(aim, path))),
            _ => None,
        })
        .collect();
    // Где лежала каждая помеченная куча: добирать по дороге можно только то,
    // чему есть куда подняться.
    let homes: Vec<(Entity, (i32, i32))> = stacks
        .iter()
        .filter(|&(e, ..)| marked.contains(e))
        .map(|(e, p, _)| (e, (p.x, p.y)))
        .collect();
    let extra = |e: Entity, item: usize, tier: i32| {
        !aimed.contains(&e)
            && homes
                .iter()
                .find(|&&(h, _)| h == e)
                .is_some_and(|&(_, at)| rises(&map, &rules, &bins, at, item, Some(tier)))
    };
    let note = |stock: &mut Vec<i32>, at: (i32, i32), delta: i32| {
        if let Some(i) = map.index(at.0, at.1) {
            stock[i] += delta;
        }
    };

    for (cat_e, pos, haul, load, path, carry, _) in &cats {
        match haul.to {
            HaulTo::Site(bp_e) => {
                // Чертёж отменили, пока кот был в пути.
                let Ok(mut bp) = blueprints.get_mut(bp_e) else {
                    commands.entity(cat_e).remove::<Haul>();
                    continue;
                };
                if path.is_some() {
                    continue; // ещё в дороге
                }
                let miss = missing(&rules, &map, &bp);

                // Остановка сбора (§12.466): груз в лапах и наводка на кучу —
                // кот зашёл по дороге добрать того же типа.
                let gathering = load.zip(haul.aim);
                if load.is_none() || gathering.is_some() {
                    // Пришёл к куче: берём тот тип, которого площадке не хватает,
                    // и ровно столько, сколько не хватает и влезает в лапы. Какая
                    // именно куча под ногами — решается здесь, а не при раздаче.
                    // Чужой груз в пути вычитается: везут его уже без нас.
                    let mut left = miss.clone();
                    less_incoming(&mut left, &brought(bp_e));
                    // И забронированное под продажу — тоже не наше (§12.50):
                    // с момента заявки товаром распоряжается сделка, а базе
                    // остаётся свободный остаток.
                    for slot in left.iter_mut() {
                        let free = crate::trade::free_to_spend(
                            stacks.iter().map(|(_, _, s)| s),
                            deals.iter(),
                            cats.iter().filter_map(|(_, _, h, l, ..)| l.map(|l| (h, l))),
                            slot.0,
                        );
                        slot.1 = slot.1.min(free.max(0));
                    }
                    left.retain(|&(_, n)| n > 0);
                    let worked = worked_cells(&map, &rules, (pos.x, pos.y));
                    // Сколько было в лапах до этой остановки: своё в `brought`
                    // уже вычтено из недостачи.
                    let before = gathering.map_or(0, |(l, _)| l.count);
                    let got = match gathering {
                        None => take_needed(
                            &mut commands,
                            &mut stacks,
                            &mut things,
                            cat_e,
                            &worked,
                            &left,
                            carry,
                        ),
                        Some((load, aim)) => {
                            let want =
                                need_of(&left, load.item).min(portion(carry, i32::MAX) - before);
                            Some((
                                load.item,
                                before
                                    + gather_at(
                                        &mut commands,
                                        &mut stacks,
                                        &mut things,
                                        cat_e,
                                        &worked,
                                        aim.pile,
                                        load.item,
                                        want,
                                        |_| true,
                                    )
                                    .iter()
                                    .map(|&(_, n)| n)
                                    .sum::<i32>(),
                            ))
                        }
                    };
                    let Some((item, taken)) = got else {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };

                    let reach = Reach::all(&map, &rules, (pos.x, pos.y));
                    // Площадке ещё не хватает, а лапы не полны — заходим по
                    // дороге за соседней кучей того же типа (§12.466).
                    let rest = need_of(&left, item) - (taken - before);
                    let room = portion(carry, i32::MAX) - taken;
                    if rest > 0
                        && room > 0
                        && let Some((pile, spot)) =
                            next_pile(&map, &rules, &reach, &stacks, item, |e| !aimed.contains(&e))
                    {
                        let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
                        commands.entity(cat_e).insert((
                            Haul {
                                to: haul.to,
                                aim: Some(Aim { pile, item }),
                            },
                            Carrying { item, count: taken },
                            Path { steps: path },
                        ));
                        continue;
                    }
                    match build_spot(&map, &rules, &reach, (bp.x, bp.y), bp.tile, None, &held) {
                        Some((spot, _)) => {
                            let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
                            // Наводка отработала: дальше кота считают по грузу,
                            // и оставленная она посчиталась бы вторым разом.
                            commands.entity(cat_e).insert((
                                Haul {
                                    to: haul.to,
                                    aim: None,
                                },
                                Carrying { item, count: taken },
                                Path { steps: path },
                            ));
                        }
                        // Площадка стала недостижима, пока кот шёл за грузом:
                        // груз при нём, задача отпущена.
                        None => {
                            commands
                                .entity(cat_e)
                                .insert(Carrying { item, count: taken })
                                .remove::<Haul>();
                        }
                    }
                    continue;
                }
                let Some(load) = load else {
                    continue;
                };

                // Пришёл на площадку — сдаём груз (излишек уносит с собой).
                if (pos.x - bp.x).abs() + (pos.y - bp.y).abs() <= 1 {
                    let need = miss
                        .iter()
                        .find(|&&(i, _)| i == load.item)
                        .map_or(0, |&(_, n)| n);
                    let given = load.count.min(need);
                    add_delivered(&mut bp.delivered, load.item, given);
                    shift(
                        &mut things,
                        Place::Paws(cat_e),
                        Place::Held(bp_e),
                        load.item,
                        given,
                        Pick::Spent,
                    );
                    keep_rest(&mut commands, cat_e, load.item, load.count - given);
                }
                commands.entity(cat_e).remove::<Haul>();
            }
            // Мастерская — зеркало площадки, и отличие ровно одно: недостачу
            // считает `craft_missing` (цена рецепта на все оставшиеся штуки), а
            // не цена тайла (§12.102). Даже адрес тот же: `build_spot` ведёт к
            // соседней клетке, потому что на станке стоять незачем.
            HaulTo::Shop(order_e) => {
                // Заказ отменили или станок снесли, пока кот был в пути.
                let Ok(mut order) = crafts.get_mut(order_e) else {
                    commands.entity(cat_e).remove::<Haul>();
                    continue;
                };
                if path.is_some() {
                    continue; // ещё в дороге
                }
                let miss = craft_missing(&recipes, &order);
                let cell = order.cell;

                let Some(load) = load else {
                    // Пришёл к куче — берём то, чего станку не хватает. Чужой
                    // груз в пути вычитается (§12.48), забронированное под
                    // продажу — тоже не наше (§12.50).
                    let mut left = miss.clone();
                    less_incoming(&mut left, &brought(order_e));
                    for slot in left.iter_mut() {
                        let free = crate::trade::free_to_spend(
                            stacks.iter().map(|(_, _, s)| s),
                            deals.iter(),
                            cats.iter().filter_map(|(_, _, h, l, ..)| l.map(|l| (h, l))),
                            slot.0,
                        );
                        slot.1 = slot.1.min(free.max(0));
                    }
                    left.retain(|&(_, n)| n > 0);
                    let taken = take_needed(
                        &mut commands,
                        &mut stacks,
                        &mut things,
                        cat_e,
                        &worked_cells(&map, &rules, (pos.x, pos.y)),
                        &left,
                        carry,
                    );
                    let Some((item, taken)) = taken else {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };

                    let reach = Reach::all(&map, &rules, (pos.x, pos.y));
                    let tile = map.tile_at(cell.0, cell.1);
                    match build_spot(&map, &rules, &reach, cell, tile, None, &held) {
                        Some((spot, _)) => {
                            let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
                            commands.entity(cat_e).insert((
                                Haul {
                                    to: haul.to,
                                    aim: None,
                                },
                                Carrying { item, count: taken },
                                Path { steps: path },
                            ));
                        }
                        None => {
                            commands
                                .entity(cat_e)
                                .insert(Carrying { item, count: taken })
                                .remove::<Haul>();
                        }
                    }
                    continue;
                };

                // Пришёл к станку — сдаём груз (излишек уносит с собой).
                if (pos.x - cell.0).abs() + (pos.y - cell.1).abs() <= 1 {
                    let need = miss
                        .iter()
                        .find(|&&(i, _)| i == load.item)
                        .map_or(0, |&(_, n)| n);
                    let given = load.count.min(need);
                    add_delivered(&mut order.delivered, load.item, given);
                    shift(
                        &mut things,
                        Place::Paws(cat_e),
                        Place::Held(order_e),
                        load.item,
                        given,
                        Pick::Spent,
                    );
                    keep_rest(&mut commands, cat_e, load.item, load.count - given);
                }
                commands.entity(cat_e).remove::<Haul>();
            }
            // Лаборатория — зеркало мастерской (§12.133), и отличие ровно
            // одно: недостачу считает `topic_missing` (образец темы), а не
            // цена рецепта. Тема одноразова, поэтому множителя штук у неё нет.
            HaulTo::Lab(topic_e) => {
                // Тему бросили или лабораторию снесли, пока кот был в пути.
                let Ok(mut topic) = topics.get_mut(topic_e) else {
                    commands.entity(cat_e).remove::<Haul>();
                    continue;
                };
                if path.is_some() {
                    continue; // ещё в дороге
                }
                let miss = topic_missing(&topics_rules, &topic);
                let cell = topic.cell;

                let Some(load) = load else {
                    // Пришёл к куче — берём то, чего теме не хватает. Чужой
                    // груз в пути вычитается (§12.48), забронированное под
                    // продажу — тоже не наше (§12.50).
                    let mut left = miss.clone();
                    less_incoming(&mut left, &brought(topic_e));
                    for slot in left.iter_mut() {
                        let free = crate::trade::free_to_spend(
                            stacks.iter().map(|(_, _, s)| s),
                            deals.iter(),
                            cats.iter().filter_map(|(_, _, h, l, ..)| l.map(|l| (h, l))),
                            slot.0,
                        );
                        slot.1 = slot.1.min(free.max(0));
                    }
                    left.retain(|&(_, n)| n > 0);
                    let taken = take_needed(
                        &mut commands,
                        &mut stacks,
                        &mut things,
                        cat_e,
                        &worked_cells(&map, &rules, (pos.x, pos.y)),
                        &left,
                        carry,
                    );
                    let Some((item, taken)) = taken else {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };

                    let reach = Reach::all(&map, &rules, (pos.x, pos.y));
                    let tile = map.tile_at(cell.0, cell.1);
                    match build_spot(&map, &rules, &reach, cell, tile, None, &held) {
                        Some((spot, _)) => {
                            let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
                            commands.entity(cat_e).insert((
                                Haul {
                                    to: haul.to,
                                    aim: None,
                                },
                                Carrying { item, count: taken },
                                Path { steps: path },
                            ));
                        }
                        None => {
                            commands
                                .entity(cat_e)
                                .insert(Carrying { item, count: taken })
                                .remove::<Haul>();
                        }
                    }
                    continue;
                };

                // Пришёл в лабораторию — сдаём образец (излишек уносит с собой).
                if (pos.x - cell.0).abs() + (pos.y - cell.1).abs() <= 1 {
                    let need = miss
                        .iter()
                        .find(|&&(i, _)| i == load.item)
                        .map_or(0, |&(_, n)| n);
                    let given = load.count.min(need);
                    add_delivered(&mut topic.delivered, load.item, given);
                    shift(
                        &mut things,
                        Place::Paws(cat_e),
                        Place::Held(topic_e),
                        load.item,
                        given,
                        Pick::Spent,
                    );
                    keep_rest(&mut commands, cat_e, load.item, load.count - given);
                }
                commands.entity(cat_e).remove::<Haul>();
            }
            // Продажа — зеркало площадки, и отличий ровно два: на месте товар
            // не укладывается в тайл, а исчезает из мира, и вместо `delivered`
            // растут деньги (§12.44).
            HaulTo::Sale(deal_e) => {
                let Ok(mut deal) = deals.get_mut(deal_e) else {
                    commands.entity(cat_e).remove::<Haul>();
                    continue;
                };
                if path.is_some() {
                    continue; // ещё в дороге
                }
                let left = deal.count - deal.delivered;

                let Some(load) = load else {
                    let mut miss = vec![(deal.item, left)];
                    less_incoming(&mut miss, &brought(deal_e));
                    let taken = take_needed(
                        &mut commands,
                        &mut stacks,
                        &mut things,
                        cat_e,
                        &worked_cells(&map, &rules, (pos.x, pos.y)),
                        &miss,
                        carry,
                    );
                    let Some((item, taken)) = taken else {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };
                    let reach = Reach::all(&map, &rules, (pos.x, pos.y));
                    let tile = map.tile_at(deal.cell.0, deal.cell.1);
                    match build_spot(&map, &rules, &reach, deal.cell, tile, None, &held) {
                        Some((spot, _)) => {
                            let path = reach.path_to(spot.0, spot.1).unwrap_or_default();
                            commands.entity(cat_e).insert((
                                Haul {
                                    to: haul.to,
                                    aim: None,
                                },
                                Carrying { item, count: taken },
                                Path { steps: path },
                            ));
                        }
                        None => {
                            commands
                                .entity(cat_e)
                                .insert(Carrying { item, count: taken })
                                .remove::<Haul>();
                        }
                    }
                    continue;
                };

                // Донёс до ячейки — товар ложится в контейнер (§12.68). **Он не
                // становится кучей ни на тик**: ячейка ёмкости не имеет, и
                // `mark_loose_scrap` тут же повёз бы проданное обратно на склад.
                // Содержимое живёт счётчиком на самой сделке.
                //
                // Денег здесь нет: за отгруженный контейнер платит `run_trade`
                // разом, там же, где списывается покупка (§12.68). Второго
                // места, где считаются деньги, быть не должно.
                if (pos.x - deal.cell.0).abs() + (pos.y - deal.cell.1).abs() <= 1 {
                    let given = load.count.min(left).max(0);
                    if load.item == deal.item {
                        deal.delivered += given;
                        shift(
                            &mut things,
                            Place::Paws(cat_e),
                            Place::Held(deal_e),
                            load.item,
                            given,
                            Pick::Spent,
                        );
                        keep_rest(&mut commands, cat_e, load.item, load.count - given);
                    }
                }
                // Сделка здесь **не закрывается**: набитый контейнер ещё должен
                // уехать, и срок ему отсчитывает `run_trade`.
                commands.entity(cat_e).remove::<Haul>();
            }

            // Приказ игрока (§12.303). Предел лап и бронь те же, что у всех: ручная
            // ходка покупает очерёдность, а не объём.
            HaulTo::Hand(pile_e, wait) => {
                if path.is_some() {
                    continue; // ещё в дороге
                }
                if load.is_some() {
                    if wait == 0 {
                        commands.entity(cat_e).remove::<Haul>();
                    } else {
                        commands.entity(cat_e).insert(Haul {
                            to: HaulTo::Hand(None, wait - 1),
                            aim: None,
                        });
                    }
                    continue;
                }
                let free = pile_e.and_then(|e| stacks.get(e).ok()).map(|(_, _, s)| {
                    let item = s.item;
                    let piles: Vec<&Stack> = stacks.iter().map(|(_, _, s)| s).collect();
                    crate::trade::free_to_spend(
                        piles.into_iter(),
                        deals.iter(),
                        cats.iter().filter_map(|(_, _, h, l, ..)| l.map(|l| (h, l))),
                        item,
                    )
                });
                let from = pile_e
                    .and_then(|e| stacks.get(e).ok())
                    .map(|(_, p, _)| (p.x, p.y));
                let taken = take_from_pile(
                    &mut commands,
                    &mut stacks,
                    &mut things,
                    cat_e,
                    pile_e,
                    &worked_cells(&map, &rules, (pos.x, pos.y)),
                    portion(carry, free.unwrap_or(0).max(0)),
                );
                match (taken, from) {
                    (Some((item, taken)), Some(from)) => {
                        note(&mut stock, from, -taken);
                        commands.entity(cat_e).insert((
                            Carrying { item, count: taken },
                            Haul {
                                to: HaulTo::Hand(None, HAND_HOLD),
                                aim: None,
                            },
                        ));
                    }
                    _ => {
                        commands.entity(cat_e).remove::<Haul>();
                    }
                }
            }
            HaulTo::Put(x, y) => {
                if path.is_some() {
                    continue; // ещё в дороге
                }
                // Пока кот шёл, ячейка могла заполниться: остаток при нём, и его
                // разберёт обычная раздача (инвариант 8).
                if let Some(load) = load
                    && worked_cells(&map, &rules, (pos.x, pos.y)).contains(&(x, y))
                {
                    let given =
                        load.count
                            .min(free_space(&map, &rules, &bins, &stock, (x, y), load.item));
                    if given > 0 {
                        spill(&mut commands, &mut stacks, (x, y), load.item, given);
                        shift(
                            &mut things,
                            Place::Paws(cat_e),
                            Place::Floor(x, y),
                            load.item,
                            given,
                            Pick::Spent,
                        );
                        note(&mut stock, (x, y), given);
                        keep_rest(&mut commands, cat_e, load.item, load.count - given);
                    }
                }
                commands.entity(cat_e).remove::<Haul>();
            }

            HaulTo::Store(pile_e) => {
                if path.is_some() {
                    continue; // ещё в дороге
                }
                let Some(load) = load else {
                    // Куда нести, решается **до** подъёма: клетка склада могла
                    // заполниться, пока кот шёл. Складов нет или все полны —
                    // куча остаётся лежать на виду, а не переезжает в лапы,
                    // откуда игрок её уже не достанет.
                    //
                    // Тип спрашивается у самой кучи, а не у поднятого груза:
                    // с §12.195 адресат зависит от типа, а поднимать до выбора
                    // адресата нельзя — кот встал бы с ломом, которому некуда.
                    let Some((pile, from, item)) = pile_e
                        .and_then(|e| stacks.get(e).ok())
                        .map(|(e, p, s)| (e, (p.x, p.y), s.item))
                    else {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };
                    let reach = Reach::all(&map, &rules, (pos.x, pos.y));
                    let ahead = stock_ahead(&map, &rules, &bins, &stock, &loads, cat_e);
                    let Some(((cell, spot), _)) =
                        nearest_store(&map, &rules, &bins, &reach, &ahead, item)
                    else {
                        // Выселенное из ящика, которому нигде нет места, кот
                        // выносит на пол рядом (§12.402): иначе ящик под новый
                        // тип не освободился бы никогда.
                        let worked = worked_cells(&map, &rules, (pos.x, pos.y));
                        let out = evicted(&map, &rules, &bins, from, item)
                            .then(|| unload_spot(&map, &rules, from, &worked))
                            .flatten();
                        if let Some(out) = out {
                            let want = portion(carry, i32::MAX);
                            let taken = take_from_pile(
                                &mut commands,
                                &mut stacks,
                                &mut things,
                                cat_e,
                                pile_e,
                                &worked,
                                want,
                            );
                            if let Some((item, taken)) = taken {
                                note(&mut stock, from, -taken);
                                spill(&mut commands, &mut stacks, out, item, taken);
                                shift(
                                    &mut things,
                                    Place::Paws(cat_e),
                                    Place::Floor(out.0, out.1),
                                    item,
                                    taken,
                                    Pick::Spent,
                                );
                                note(&mut stock, out, taken);
                            }
                        }
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };

                    // Берём ровно столько, сколько влезет в адресат и в лапы:
                    // остаток честнее оставить на полу, чем таскать по базе.
                    // Берём именно ту кучу, за которой шли: на клетке могут
                    // лежать разные типы, а помечена была одна (§12.21). Добор
                    // с соседних куч (§12.466) — только помеченных на склад и
                    // не тех, к которым уже идёт другой носильщик.
                    let tier = rules.priority_of(map.tile_at(cell.0, cell.1));
                    // Ящик, ради которого кот шёл, заполнят без него, а куча уже
                    // на складе: везти её некуда (§12.536).
                    if !rises(&map, &rules, &bins, from, item, Some(tier)) {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    }
                    let free = portion(
                        carry,
                        room_at(&map, &rules, &bins, &ahead, spot, tier, item),
                    );
                    let took = gather_at(
                        &mut commands,
                        &mut stacks,
                        &mut things,
                        cat_e,
                        &worked_cells(&map, &rules, (pos.x, pos.y)),
                        pile,
                        item,
                        free,
                        |e| extra(e, item, tier),
                    );
                    if took.is_empty() {
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    }
                    // Куча могла лежать в хранилище (переезд по ярусам, §12.195):
                    // снятое освобождает место, и следующий сдающий обязан это
                    // увидеть тем же тиком.
                    let mut taken = 0;
                    for (c, n) in took {
                        note(&mut stock, c, -n);
                        taken += n;
                    }
                    let (to, goal) = store_leg(
                        &map,
                        &rules,
                        &reach,
                        &stacks,
                        item,
                        free - taken,
                        spot,
                        |e| extra(e, item, tier),
                    );
                    let path = reach.path_to(goal.0, goal.1).unwrap_or_default();
                    loads.push((cat_e, item, taken, Some(spot)));
                    commands.entity(cat_e).insert((
                        Carrying { item, count: taken },
                        Haul { to, aim: None },
                        Path { steps: path },
                    ));
                    continue;
                };

                // Остановка сбора (§12.466): груз в лапах, а адресат — куча, к
                // которой кот зашёл по дороге на склад.
                if let Some(pile) = pile_e {
                    let reach = Reach::all(&map, &rules, (pos.x, pos.y));
                    let ahead = stock_ahead(&map, &rules, &bins, &stock, &loads, cat_e);
                    let Some(((cell, spot), _)) =
                        nearest_store(&map, &rules, &bins, &reach, &ahead, load.item)
                    else {
                        // Склад заполнился, пока кот шёл: груз при нём, его
                        // разберёт обычная раздача (инвариант 8).
                        commands.entity(cat_e).remove::<Haul>();
                        continue;
                    };
                    let tier = rules.priority_of(map.tile_at(cell.0, cell.1));
                    // Куче, за которой зашёл, подниматься больше некуда — везёт
                    // то, что уже в лапах.
                    let worth = stacks.get(pile).is_ok_and(|(_, p, s)| {
                        rises(&map, &rules, &bins, (p.x, p.y), s.item, Some(tier))
                    });
                    let free = if worth {
                        portion(
                            carry,
                            room_at(&map, &rules, &bins, &ahead, spot, tier, load.item),
                        )
                    } else {
                        load.count
                    };
                    let mut taken = load.count;
                    for (c, n) in gather_at(
                        &mut commands,
                        &mut stacks,
                        &mut things,
                        cat_e,
                        &worked_cells(&map, &rules, (pos.x, pos.y)),
                        pile,
                        load.item,
                        free - taken,
                        |e| extra(e, load.item, tier),
                    ) {
                        note(&mut stock, c, -n);
                        taken += n;
                    }
                    let (to, goal) = store_leg(
                        &map,
                        &rules,
                        &reach,
                        &stacks,
                        load.item,
                        free - taken,
                        spot,
                        |e| extra(e, load.item, tier),
                    );
                    let path = reach.path_to(goal.0, goal.1).unwrap_or_default();
                    loads.retain(|&(e, ..)| e != cat_e);
                    loads.push((cat_e, load.item, taken, Some(spot)));
                    commands.entity(cat_e).insert((
                        Carrying {
                            item: load.item,
                            count: taken,
                        },
                        Haul { to, aim: None },
                        Path { steps: path },
                    ));
                    continue;
                }

                // Пришёл на склад — сдаём, сколько влезло. Класть можно **и в
                // клетку под лапами, и в любого соседа** (§12.142, §12.250):
                // груз кладут с прохода. Клетка выбирается здесь, а не при
                // раздаче: пока кот шёл, склад мог заполниться, и эта проверка
                // тут была всегда. Из нескольких — **высший ярус** (§12.195):
                // стоя на полу между складом и стеллажом, кот дотягивается до
                // обоих, и сданное в низший тем же тиком поехало бы вверх.
                // Не влезло в одну клетку — остаток идёт в соседние того же
                // яруса (§12.487): место на подъёме мерилось по ним же, и груз,
                // взятый под них, иначе остался бы в лапах.
                let worked = worked_cells(&map, &rules, (pos.x, pos.y));
                let tier = worked
                    .iter()
                    .filter(|&&c| free_space(&map, &rules, &bins, &stock, c, load.item) > 0)
                    .map(|&c| rules.priority_of(map.tile_at(c.0, c.1)))
                    .max();
                let mut left = load.count;
                if let Some(tier) = tier {
                    for cell in worked {
                        if left == 0 {
                            break;
                        }
                        if rules.priority_of(map.tile_at(cell.0, cell.1)) != tier {
                            continue;
                        }
                        let free = free_space(&map, &rules, &bins, &stock, cell, load.item);
                        let given = left.min(free);
                        if given <= 0 {
                            continue;
                        }
                        spill(&mut commands, &mut stacks, cell, load.item, given);
                        shift(
                            &mut things,
                            Place::Paws(cat_e),
                            Place::Floor(cell.0, cell.1),
                            load.item,
                            given,
                            Pick::Spent,
                        );
                        note(&mut stock, cell, given);
                        left -= given;
                    }
                }
                loads.retain(|&(e, ..)| e != cat_e);
                if left != load.count {
                    keep_rest(&mut commands, cat_e, load.item, left);
                }
                commands.entity(cat_e).remove::<Haul>();
            }
        }
    }
}

/// Сколько тиков кот с грузом ждёт, куда его нести, прежде чем груз заберёт
/// раздача (§12.303): десять секунд на ×1 — на второй приказ из двух кликов.
pub(crate) const HAND_HOLD: u16 = 60;

/// Сколько кот унесёт за эту ходку: `Carry` — предел лап, его отсутствие (и
/// ноль) читается как «без предела», по правилу нулей у тайлов (§12.17).
fn portion(carry: Option<&Carry>, want: i32) -> i32 {
    match carry {
        Some(&Carry(cap)) if cap > 0 => want.min(cap),
        _ => want,
    }
}

/// Оставить коту остаток груза; пусто — снять `Carrying`.
fn keep_rest(commands: &mut Commands, cat: Entity, item: usize, left: i32) {
    if left > 0 {
        commands.entity(cat).insert(Carrying { item, count: left });
    } else {
        commands.entity(cat).remove::<Carrying>();
    }
}

/// Взять из конкретной кучи, если она ещё есть и лежит там, докуда кот
/// дотягивается. Кучи может уже не быть — её разобрали раньше; это штатный
/// конец задачи, а не ошибка.
///
/// `at` — клетки, с которыми кот работает (`worked_cells`, §12.142): своя и
/// заставленные соседи. Со стеллажа берут с прохода, стоять на нём нельзя.
///
/// Поднятые вещи уезжают в лапы `cat` со своим состоянием (§12.317).
fn take_from_pile(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    things: &mut ThingsMut,
    cat: Entity,
    pile: Option<Entity>,
    at: &[(i32, i32)],
    want: i32,
) -> Option<(usize, i32)> {
    let (stack_e, pos, mut stack) = pile.and_then(|e| stacks.get_mut(e).ok())?;
    if !at.contains(&(pos.x, pos.y)) {
        return None;
    }
    let taken = want.min(stack.count);
    if taken <= 0 {
        return None;
    }
    stack.count -= taken;
    let item = stack.item;
    let from = Place::Floor(pos.x, pos.y);
    if stack.count <= 0 {
        commands.entity(stack_e).despawn();
    }
    shift(things, from, Place::Paws(cat), item, taken, Pick::Spent);
    Some((item, taken))
}

/// Взять из-под ног тот тип, которого не хватает площадке, — сколько не хватает
/// и сколько влезает в лапы. Перебор идёт по недостаче, а не по кучам: порядок
/// цены детерминирован (§12.21), порядок сущностей — нет.
fn take_needed(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    things: &mut ThingsMut,
    cat: Entity,
    at: &[(i32, i32)],
    miss: &[(usize, i32)],
    carry: Option<&Carry>,
) -> Option<(usize, i32)> {
    for &(item, need) in miss {
        // Клетки — в порядке `worked_cells` (своя, потом соседи), а не в
        // порядке обхода ECS: с §12.250 кот дотягивается до пяти клеток, и
        // «первая попавшаяся куча» между ними была бы недетерминированной.
        let found = at.iter().find_map(|&c| {
            stacks
                .iter()
                .find(|(_, p, s)| (p.x, p.y) == c && s.item == item && s.count > 0)
                .map(|(e, ..)| e)
        });
        let want = portion(carry, need);
        if let Some((item, taken)) = take_from_pile(commands, stacks, things, cat, found, at, want)
        {
            // Лапы не полны, а рядом лежит ещё того же (§12.466): по кучке
            // в штуку раскоп иначе возили бы по штуке за ходку.
            let more: i32 = top_up(
                commands,
                stacks,
                things,
                cat,
                at,
                item,
                want - taken,
                |_| true,
            )
            .iter()
            .map(|&(_, n)| n)
            .sum();
            return Some((item, taken + more));
        }
    }
    None
}

/// Добрать в лапы того же типа с прочих куч, до которых кот дотягивается
/// (§12.466). Ходка привязана к одной куче, а лом после разбора завала лежит
/// кучками по штуке — без добора кот с пределом лап 4 носил бы по одной.
///
/// Клетки — в порядке `worked_cells`, как у `take_needed` (§11); `may` отсекает
/// кучи, которые этой ходке брать нельзя. Возвращает, сколько снято и откуда:
/// сдающий на склад правит по ним заполненность клеток (инвариант 11).
#[allow(clippy::too_many_arguments)]
fn top_up(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    things: &mut ThingsMut,
    cat: Entity,
    at: &[(i32, i32)],
    item: usize,
    want: i32,
    may: impl Fn(Entity) -> bool,
) -> Vec<((i32, i32), i32)> {
    let mut left = want;
    let mut took = Vec::new();
    if left <= 0 {
        return took;
    }
    // Куча одного типа на клетке одна (`settle_stacks` их сливает), так что
    // порядок задают клетки, а не сущности.
    let piles: Vec<(Entity, (i32, i32))> = at
        .iter()
        .flat_map(|&c| {
            stacks
                .iter()
                .filter(|(e, p, s)| (p.x, p.y) == c && s.item == item && s.count > 0 && may(*e))
                .map(move |(e, ..)| (e, c))
                .collect::<Vec<_>>()
        })
        .collect();
    for (pile, cell) in piles {
        if left <= 0 {
            break;
        }
        if let Some((_, n)) = take_from_pile(commands, stacks, things, cat, Some(pile), at, left) {
            left -= n;
            took.push((cell, n));
        }
    }
    took
}

/// Насколько далеко кот заходит по дороге за соседней кучей того же типа
/// (§12.466), в тиках пути: пара клеток. Дальше — уже отдельная ходка, и её
/// раздаст обычная раздача по расстоянию (§12.14).
const GATHER_DETOUR: i32 = 4 * STEP_TICKS as i32;

/// Взять с кучи `pile` (если она того же типа) и добрать с соседних до `want`
/// (§12.466). Возвращает, откуда и сколько снято.
#[allow(clippy::too_many_arguments)]
fn gather_at(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    things: &mut ThingsMut,
    cat: Entity,
    at: &[(i32, i32)],
    pile: Entity,
    item: usize,
    want: i32,
    may: impl Fn(Entity) -> bool,
) -> Vec<((i32, i32), i32)> {
    let mut took = Vec::new();
    if want <= 0 {
        return took;
    }
    let from = stacks
        .get(pile)
        .ok()
        .filter(|(_, _, s)| s.item == item)
        .map(|(_, p, _)| (p.x, p.y));
    if let Some(from) = from
        && let Some((_, n)) = take_from_pile(commands, stacks, things, cat, Some(pile), at, want)
    {
        took.push((from, n));
    }
    let got: i32 = took.iter().map(|&(_, n)| n).sum();
    took.extend(top_up(
        commands,
        stacks,
        things,
        cat,
        at,
        item,
        want - got,
        may,
    ));
    took
}

/// Ближайшая куча этого типа, за которой стоит зайти по дороге (§12.466):
/// не дальше `GATHER_DETOUR` от кота. Ничья — по клетке (§11).
fn next_pile(
    map: &BaseMap,
    rules: &TileRules,
    reach: &Reach,
    stacks: &Query<(Entity, &Position, &mut Stack)>,
    item: usize,
    may: impl Fn(Entity) -> bool,
) -> Option<(Entity, (i32, i32))> {
    stacks
        .iter()
        .filter(|(e, _, s)| s.item == item && s.count > 0 && may(*e))
        .filter_map(|(e, p, _)| {
            let (spot, cost) = work_spot(map, rules, reach, (p.x, p.y), &[])?;
            (cost <= GATHER_DETOUR).then_some((cost, p.y, p.x, e, spot))
        })
        .min_by_key(|&(cost, y, x, ..)| (cost, y, x))
        .map(|(.., e, spot)| (e, spot))
}

/// Куда идти уборщику с грузом (§12.466): лапы не полны и рядом есть ещё
/// помеченное того же типа — к той куче, иначе на склад (`store`).
#[allow(clippy::too_many_arguments)]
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

// --- склад и кучи ----------------------------------------------------------

/// Кучи, лежащие **на складе**, в порядке обхода карты.
///
/// Порядок задан явно, а не порядком сущностей: обход ECS зависит от истории
/// вставок, а любой недетерминизм ломает и тесты, и модель времени (§11).
/// Лежащее на полу сюда не попадает — платит склад, а не то, что валяется
/// (§12.24).
pub(crate) fn storage_order<I>(
    map: &BaseMap,
    rules: &TileRules,
    piles: I,
) -> Vec<(Entity, usize, i32)>
where
    I: IntoIterator<Item = (Entity, (i32, i32), usize, i32)>,
{
    let mut shelved: Vec<(i32, i32, Entity, usize, i32)> = piles
        .into_iter()
        .filter(|&(_, (x, y), _, count)| count > 0 && rules.capacity_of(map.tile_at(x, y)) > 0)
        .map(|(e, (x, y), item, count)| (y, x, e, item, count))
        .collect();
    shelved.sort_unstable_by_key(|&(y, x, ..)| (y, x));
    shelved
        .into_iter()
        .map(|(_, _, e, i, n)| (e, i, n))
        .collect()
}

/// Сколько снять с каждой кучи, чтобы покрыть набор; `None` — не покрывается.
///
/// **Либо весь набор, либо ничего**: половинчатая оплата оставила бы игрока и
/// без предметов, и без покупки. Правило живёт здесь одно на всех, кто платит
/// складом, — найм и науку (фасад) и производство (система): две арифметики
/// списания однажды разойдутся на порядке обхода куч (§12.30).
pub(crate) fn plan_spend(
    piles: &[(Entity, usize, i32)],
    cost: &[(usize, i32)],
    reserved: &[(usize, i32)],
) -> Option<Vec<(Entity, i32)>> {
    let mut takes: Vec<(Entity, i32)> = Vec::new();
    for &(item, need) in cost {
        // Забронированное под продажу базе уже не принадлежит (§12.50):
        // проверяем это до раскладки по кучам, потому что правило про сумму,
        // а не про конкретную кучу.
        let booked = reserved
            .iter()
            .find(|&&(i, _)| i == item)
            .map_or(0, |&(_, n)| n);
        let shelved: i32 = piles
            .iter()
            .filter(|&&(_, pile_item, _)| pile_item == item)
            .map(|&(_, _, count)| count)
            .sum();
        if shelved - booked < need {
            return None;
        }
        let mut left = need;
        for &(pile_e, pile_item, count) in piles {
            if left <= 0 {
                break;
            }
            if pile_item != item {
                continue;
            }
            let taken = left.min(count);
            left -= taken;
            takes.push((pile_e, taken));
        }
        if left > 0 {
            return None; // на складе не хватает — не снимаем ничего
        }
    }
    Some(takes)
}

/// Сколько предметов каждого типа лежит **на складе** — на клетках с ёмкостью.
///
/// Склад — это то, чем платят (§12.24), и потому единственная величина, которую
/// нельзя считать дважды: разойдись она с `plan_spend`, и панель показывала бы
/// живую кнопку, которую фасад отклоняет молча (§12.53). Отсюда свободная
/// функция вместо метода: её зовут и фасад (`Sim::stock`, у которого на руках
/// `&mut World`), и система целей (у которой `Query`).
///
/// Пол и лапы сюда **не входят** намеренно: они у базы есть, но заплатить ими
/// нельзя, пока их не убрали.
/// Длина результата **не задаётся снаружи намеренно**: вектор растёт под
/// встреченные типы. Параметр «сколько типов в палитре» был бы вторым источником
/// правды, и звавшие эту функцию фасад и система однажды передали бы разное —
/// один длину `ItemRules`, другой длину своей копии палитры. Тогда цель
/// закрывалась бы по одному счёту, а панель показывала бы другой; так и вышло
/// при первой сборке. Читать результат — только через `.get()`.
pub(crate) fn stored_counts<'a>(
    piles: impl Iterator<Item = (&'a Position, &'a Stack)>,
    map: &BaseMap,
    rules: &TileRules,
) -> Vec<i32> {
    let mut stored: Vec<i32> = Vec::new();
    for (p, s) in piles {
        if rules.capacity_of(map.tile_at(p.x, p.y)) > 0 {
            if stored.len() <= s.item {
                stored.resize(s.item + 1, 0);
            }
            stored[s.item] += s.count;
        }
    }
    stored
}

/// Сколько предметов каждого типа есть у базы **вообще**: кучи где угодно плюс
/// груз в лапах.
///
/// Это другой вопрос, чем `stored_counts`, и путать их нельзя. Тот отвечает
/// «чем база может заплатить» (склад, §12.24), этот — «сколько у неё этого
/// добра». Второй нужен там, где важно наличие, а не платёжеспособность:
/// ворота продажи (§12.44 — везут обычным подвозом, и куча на полу годится) и
/// порог автопроизводства (§12.65 — готовое лежит под ногами мастера, и склад
/// узнаёт о нём только после уборки).
///
/// Ушедших с базы это не касается: заявка на вылазку роняет ношу под ноги
/// (§12.38), так что чужого добра за шлюзом не бывает. Обещанное покупателю
/// **не вычитается здесь** — бронь считает `trade::booked`, и складывать два
/// правила в одну функцию значит потерять возможность спросить их порознь.
///
/// Длина результата, как и у `stored_counts`, растёт под встреченные типы:
/// читать только через `.get()`.
pub(crate) fn on_base_counts<'a>(
    piles: impl Iterator<Item = &'a Stack>,
    loads: impl Iterator<Item = &'a Carrying>,
) -> Vec<i32> {
    let mut have: Vec<i32> = Vec::new();
    let mut add = |item: usize, count: i32| {
        if have.len() <= item {
            have.resize(item + 1, 0);
        }
        have[item] += count;
    };
    for s in piles {
        add(s.item, s.count);
    }
    for load in loads {
        add(load.item, load.count);
    }
    have
}

/// Сколько всего добра лежит на каждой клетке — сеткой, чтобы не искать
/// линейно. Тип здесь не важен: склад типо-агностичен, ёмкость считает штуки
/// (§12.21).
pub(crate) fn stock_grid(
    map: &BaseMap,
    piles: impl Iterator<Item = ((i32, i32), i32)>,
) -> Vec<i32> {
    let mut grid = vec![0; (map.width * map.height) as usize];
    for ((x, y), count) in piles {
        if let Some(i) = map.index(x, y) {
            grid[i] += count;
        }
    }
    grid
}

/// Сколько ещё влезет на клетку **этого типа**. Склад — это тайл с ёмкостью,
/// отдельного слоя зон нет (§12.16); у обычного пола ёмкость нулевая.
///
/// Набор принимаемого (§12.195) режет ёмкость до нуля, а не заводит вторую
/// проверку рядом: «сюда не влезет» и «сюда не положат» — для всех, кто ищет
/// место, один и тот же ответ.
pub(crate) fn free_space(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    stock: &[i32],
    at: (i32, i32),
    item: usize,
) -> i32 {
    let tiered = rules.priority_of(map.tile_at(at.0, at.1)) > 0;
    if !bins.accepts(tiered, at.0, at.1, item) {
        return 0;
    }
    map.index(at.0, at.1)
        .map_or(0, |i| rules.capacity_of(map.cells[i]) - stock[i])
}

/// Сколько поместится, если сдавать **стоя на `spot`** (§12.487): груз кладут
/// с прохода в любую клетку досягаемости (§12.142, §12.250), значит и мерить
/// место надо по всем, а не по одной ближайшей. Считаются только клетки яруса
/// `tier` — того, ради которого кот туда идёт: сданное ниже поехало бы вверх
/// следующей же уборкой (§12.195).
pub(crate) fn room_at(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    stock: &[i32],
    spot: (i32, i32),
    tier: i32,
    item: usize,
) -> i32 {
    worked_cells(map, rules, spot)
        .into_iter()
        .filter(|&c| rules.priority_of(map.tile_at(c.0, c.1)) == tier)
        .map(|c| free_space(map, rules, bins, stock, c, item).max(0))
        .sum()
}

/// Есть ли куче куда ехать: лежит не в хранилище, её тут не принимают или есть
/// место строго выше ярусом (§12.195). `top` — высший ярус с местом под этот
/// тип. Одно выражение на пометку, раздачу и подъём: разойдись они — кот носил
/// бы со склада на склад (§12.536).
fn rises(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    at: (i32, i32),
    item: usize,
    top: Option<i32>,
) -> bool {
    let tile = map.tile_at(at.0, at.1);
    let tier = rules.priority_of(tile);
    rules.capacity_of(tile) <= 0
        || !bins.accepts(tier > 0, at.0, at.1, item)
        || top.is_some_and(|t| t > tier)
}

/// Высший ярус, где этому типу есть место, и сколько его там **всего** — по
/// всем клеткам яруса.
fn top_room(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    stock: &[i32],
    item: usize,
) -> Option<(i32, i32)> {
    let mut top: Option<(i32, i32)> = None;
    for y in 0..map.height {
        for x in 0..map.width {
            let free = free_space(map, rules, bins, stock, (x, y), item);
            if free <= 0 {
                continue;
            }
            let tier = rules.priority_of(map.tile_at(x, y));
            top = match top {
                Some((t, n)) if t == tier => Some((t, n + free)),
                Some((t, n)) if t > tier => Some((t, n)),
                _ => Some((tier, free)),
            };
        }
    }
    top
}

/// Куда гружёный уборщик сдаст груз: конец его маршрута. Зашёл добрать к куче
/// (`aim`, §12.466) — места сдачи ещё не выбрал.
fn store_dest(aim: Option<Entity>, path: Option<&Path>) -> Option<(i32, i32)> {
    match aim {
        None => path.and_then(|p| p.steps.first()).copied(),
        Some(_) => None,
    }
}

/// Занять на складе место под груз, который туда ещё едет (§12.536): сперва у
/// клетки сдачи `dest` — теми же клетками и тем же высшим ярусом, что и сама
/// сдача, — а не названа или не влезло, то где примут, от высшего яруса вниз.
fn book_load(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    stock: &mut [i32],
    dest: Option<(i32, i32)>,
    item: usize,
    count: i32,
) {
    let mut left = count;
    let mut fill = |stock: &mut [i32], cells: &[(i32, i32)], tier: i32| {
        for &c in cells {
            if rules.priority_of(map.tile_at(c.0, c.1)) != tier {
                continue;
            }
            let given = left.min(free_space(map, rules, bins, stock, c, item));
            if given > 0
                && let Some(i) = map.index(c.0, c.1)
            {
                stock[i] += given;
                left -= given;
            }
        }
        left
    };
    if let Some(dest) = dest {
        let cells = worked_cells(map, rules, dest);
        let tier = cells
            .iter()
            .filter(|&&c| free_space(map, rules, bins, stock, c, item) > 0)
            .map(|&c| rules.priority_of(map.tile_at(c.0, c.1)))
            .max();
        if let Some(tier) = tier
            && fill(stock, &cells, tier) <= 0
        {
            return;
        }
    }
    let all: Vec<(i32, i32)> = (0..map.height)
        .flat_map(|y| (0..map.width).map(move |x| (x, y)))
        .collect();
    // Каждый круг заполняет ярус целиком, так что кругов не больше ярусов.
    while let Some((tier, _)) = top_room(map, rules, bins, stock, item) {
        if fill(stock, &all, tier) <= 0 {
            return;
        }
    }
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

/// Лучший ярус хранения для каждого из типов: докуда вещь этого типа ещё
/// доедет (§12.195). `None` в паре — места нет вовсе.
///
/// Считается **одним проходом по карте на тик**, а не обходом на каждую кучу:
/// спрашивает это `mark_loose_scrap` про все кучи разом, и обход внутри обхода
/// стоил бы карту в квадрате. Порядок row-major — детерминизм цел (§11).
pub(crate) fn best_tiers(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    stock: &[i32],
    items: &[usize],
) -> Vec<(usize, Option<i32>)> {
    let mut best: Vec<(usize, Option<i32>)> = items.iter().map(|&i| (i, None)).collect();
    for y in 0..map.height {
        for x in 0..map.width {
            let tile = map.tile_at(x, y);
            if rules.capacity_of(tile) <= 0 {
                continue;
            }
            let tier = rules.priority_of(tile);
            for (item, top) in &mut best {
                if top.is_some_and(|t| t >= tier) {
                    continue;
                }
                if free_space(map, rules, bins, stock, (x, y), *item) > 0 {
                    *top = Some(tier);
                }
            }
        }
    }
    best
}

/// Куда сдать груз этого типа и **с какой клетки кот на неё сдаёт**, с ценой
/// в шагах.
///
/// Возвращает пару (куда класть, где стоять): с §12.142 они расходятся —
/// на полку не встать, груз кладут с соседней клетки. Цена меряется шагами до
/// места стояния, иначе стеллаж выглядел бы недостижимым (`dist_at` по нему
/// пусто) и склад молча перестал бы существовать.
///
/// **Ярус важнее расстояния** (§12.195): ключ — `(−priority, шаги)`, то есть
/// ящик у лаборатории обыгрывает склад через полбазы, а внутри одного яруса
/// решает расстояние и §12.14 цел. Материал ходит только вверх — обратно его
/// уводит уже не этот выбор, а `mark_loose_scrap`, заметивший, что клетка
/// перестала принимать.
fn nearest_store(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    reach: &Reach,
    stock: &[i32],
    item: usize,
) -> Option<(((i32, i32), (i32, i32)), i32)> {
    let mut best: Option<(((i32, i32), (i32, i32)), i32)> = None;
    let mut best_key = (0, 0);
    for y in 0..map.height {
        for x in 0..map.width {
            if free_space(map, rules, bins, stock, (x, y), item) <= 0 {
                continue;
            }
            let Some((spot, d)) = work_spot(map, rules, reach, (x, y), &[]) else {
                continue;
            };
            let key = (-rules.priority_of(map.tile_at(x, y)), d);
            if best.is_none() || key < best_key {
                best = Some((((x, y), spot), d));
                best_key = key;
            }
        }
    }
    best
}

/// Лежит ли куча в ящике, который её больше не принимает (§12.402): такое
/// уборка вывозит, даже когда везти некуда, — выносом на пол рядом.
pub(crate) fn evicted(
    map: &BaseMap,
    rules: &TileRules,
    bins: &Bins,
    at: (i32, i32),
    item: usize,
) -> bool {
    rules.priority_of(map.tile_at(at.0, at.1)) > 0 && !bins.accepts(true, at.0, at.1, item)
}

/// Куда вынести выселенное из ящика, когда его нигде не примут (§12.402):
/// клетка пола рядом с котом, **не хранилище** (туда вынесенное тут же
/// поехало бы обратно) и не ячейка поста (куча там держала бы торговый слот,
/// §12.98). Ближайшая к ящику, при равенстве — по клетке (§11).
fn unload_spot(
    map: &BaseMap,
    rules: &TileRules,
    from: (i32, i32),
    worked: &[(i32, i32)],
) -> Option<(i32, i32)> {
    worked
        .iter()
        .copied()
        .filter(|&c| c != from)
        .filter(|&(x, y)| {
            let tile = map.tile_at(x, y);
            map.walkable(rules, x, y) && rules.capacity_of(tile) <= 0 && !rules.is_trade_post(tile)
        })
        // Ближе к ящику — рядом с ним, а не где-то у кота за спиной.
        .min_by_key(|&(x, y)| ((x - from.0).abs().max((y - from.1).abs()), y, x))
}

/// Есть ли на базе хоть одно место под груз. Дешёвая проверка без обхода: без
/// неё коты ходили бы к кучам и возвращались ни с чем, пока склада нет.
fn any_store_room(map: &BaseMap, rules: &TileRules, stock: &[i32]) -> bool {
    (0..stock.len()).any(|i| rules.capacity_of(map.cells[i]) - stock[i] > 0)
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

/// Приводит кучи в порядок: снимает их с пустоты и сливает те, что оказались
/// на одной клетке.
///
/// **Пустота.** Кот сносит клетку, стоя на шаг ближе к берегу, возврат ложится
/// под него — и следующая волна убирает эту клетку вместе с кучей. Сдвиг на
/// соседний пол — тот же ответ, что и у кота в яме (§12.10), и по той же
/// причине: пустоту не пересечь, значит куча в ней недостижима. Разница в том,
/// что кот виден флагом `stuck`, а «лом провалился в дыру» читался бы как
/// молчаливая пропажа материала. Шаг ровно один: куча возникает только под
/// котом, а он стоит на полу. Соседа нет — куча остаётся в яме, обратимо.
///
/// **Двойники.** `spill` не видит куч, заспавненных в этом же тике через
/// `Commands`, поэтому два кота, сдавшие одинаковый груз на одну клетку, создают
/// две кучи — сливаем; живут двойники не дольше тика. Кучи **разных** типов на
/// одной клетке двойниками не считаются и остаются лежать рядом (§12.21).
pub(crate) fn settle_stacks(
    map: Res<BaseMap>,
    mut commands: Commands,
    mut stacks: Query<(Entity, &mut Position, &mut Stack, Option<&ToStore>)>,
    // Вещи (§12.317) переезжают вместе с кучей: место у них — клетка.
    mut things: ThingsMut,
) {
    // Первая куча своего типа на клетке остаётся, остальные вливаются в неё.
    let mut keepers: Vec<(((i32, i32), usize), Entity, bool)> = Vec::new();
    let mut moves: Vec<(Entity, (i32, i32))> = Vec::new();
    let mut merges: Vec<(Entity, Entity, i32, bool, (i32, i32), (i32, i32), usize)> = Vec::new();

    for (e, pos, stack, mark) in stacks.iter() {
        let Some(home) = home_of(&map, (pos.x, pos.y)) else {
            continue; // замуровано вместе с ямой — обратимо
        };
        let home = (home, stack.item);
        match keepers.iter().find(|(cell, ..)| *cell == home) {
            // Пометка переживает слияние: иначе жест игрока молча пропадал бы.
            Some(&(_, keeper, kept_mark)) => merges.push((
                e,
                keeper,
                stack.count,
                mark.is_some() && !kept_mark,
                (pos.x, pos.y),
                home.0,
                stack.item,
            )),
            None => {
                keepers.push((home, e, mark.is_some()));
                if (pos.x, pos.y) != home.0 {
                    moves.push((e, home.0));
                }
            }
        }
    }

    for (e, to) in moves {
        if let Ok((_, mut pos, stack, _)) = stacks.get_mut(e) {
            shift(
                &mut things,
                Place::Floor(pos.x, pos.y),
                Place::Floor(to.0, to.1),
                stack.item,
                stack.count,
                Pick::Spent,
            );
            pos.x = to.0;
            pos.y = to.1;
        }
    }
    for (e, keeper, count, pass_mark, from, to, item) in merges {
        shift(
            &mut things,
            Place::Floor(from.0, from.1),
            Place::Floor(to.0, to.1),
            item,
            count,
            Pick::Spent,
        );
        if let Ok((_, _, mut stack, _)) = stacks.get_mut(keeper) {
            stack.count += count;
        }
        if pass_mark {
            commands.entity(keeper).insert(ToStore);
        }
        commands.entity(e).despawn();
    }
}

/// Клетка, на которой куче место: своя, если на ней есть пол, иначе первый
/// сосед с полом. Порядок `DIRS` фиксирован, значит выбор детерминирован (§11).
///
/// Меряется **пол, а не проходимость** (§12.142). Полка непроходима, но она не
/// пустота: на ней лежит половина склада, и куча оттуда никуда не едет — за ней
/// приходят на соседнюю клетку. Сверься с `walkable`, и `settle_stacks` вывез
/// бы все стеллажи разом на пол.
fn home_of(map: &BaseMap, at: (i32, i32)) -> Option<(i32, i32)> {
    if map.has_floor(at.0, at.1) {
        return Some(at);
    }
    DIRS.iter()
        .map(|(dx, dy)| (at.0 + dx, at.1 + dy))
        .find(|&(nx, ny)| map.has_floor(nx, ny))
}

/// Положить лом на клетку, слив с уже лежащей там кучей.
pub(crate) fn spill(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    at: (i32, i32),
    item: usize,
    count: i32,
) {
    if let Some((_, _, mut stack)) = stacks
        .iter_mut()
        .find(|(_, p, s)| (p.x, p.y) == at && s.item == item)
    {
        stack.count += count;
        return;
    }
    commands.spawn((Position { x: at.0, y: at.1 }, Stack { item, count }));
}
