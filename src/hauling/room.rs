//! Место на складе: сколько влезет, какого яруса (§12.195) и куда нести.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::{work_spot, worked_cells};
use crate::map::BaseMap;
use crate::path::Reach;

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
pub(super) fn rises(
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

/// Есть ли на базе хоть одно место под груз. Дешёвая проверка без обхода: без
/// неё коты ходили бы к кучам и возвращались ни с чем, пока склада нет.
pub(super) fn any_store_room(map: &BaseMap, rules: &TileRules, stock: &[i32]) -> bool {
    (0..stock.len()).any(|i| rules.capacity_of(map.cells[i]) - stock[i] > 0)
}

/// Высший ярус, где этому типу есть место, и сколько его там **всего** — по
/// всем клеткам яруса.
pub(super) fn top_room(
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
pub(super) fn nearest_store(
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

/// Куда вынести выселенное из ящика, когда его нигде не примут (§12.402):
/// клетка пола рядом с котом, **не хранилище** (туда вынесенное тут же
/// поехало бы обратно) и не ячейка поста (куча там держала бы торговый слот,
/// §12.98). Ближайшая к ящику, при равенстве — по клетке (§11).
pub(super) fn unload_spot(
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

/// Куда гружёный уборщик сдаст груз: конец его маршрута. Зашёл добрать к куче
/// (`aim`, §12.466) — места сдачи ещё не выбрал.
pub(super) fn store_dest(aim: Option<Entity>, path: Option<&Path>) -> Option<(i32, i32)> {
    match aim {
        None => path.and_then(|p| p.steps.first()).copied(),
        Some(_) => None,
    }
}

/// Занять на складе место под груз, который туда ещё едет (§12.536): сперва у
/// клетки сдачи `dest` — теми же клетками и тем же высшим ярусом, что и сама
/// сдача, — а не названа или не влезло, то где примут, от высшего яруса вниз.
pub(super) fn book_load(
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
