//! Поиск пути: дерево кратчайших **по времени** маршрутов по 8-связной сетке (§12.271)
//! проходимых клеток (Дейкстра; §12.249).

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::sync::{Arc, Mutex};

use bevy_ecs::prelude::Entity;

use crate::components::{Position, TileRules, UnitId};
use crate::map::{BaseMap, WALK_DIRS};

/// Дерево кратчайших путей от клетки по проходимым соседям.
///
/// Один обход отвечает сразу на два вопроса — «далеко ли» и «как дойти» — и
/// сразу для всех целей. На этом стоит выбор ближайшего чертежа в `assign_jobs`:
/// сравнить десяток мест работы одним обходом дешевле, чем звать поиск на каждое.
///
/// **Расстояние меряется в тиках, а не в шагах** (§12.249): цена входа в
/// клетку — `BaseMap::step_cost`, то же выражение, которым `move_units`
/// растягивает шаг, и в него входит завал под лапами (§12.35). До §12.249 это
/// был BFS по шагам: кот шёл сквозь полный склад напрямик, а «ближайший кот» у
/// раздатчиков считался тем, кто придёт позже. Кучу, к которой кот послан, он
/// по-прежнему достигает — цена стоит на входе в клетку, и цель от неё не
/// освобождена, — обходит он только кучи **по дороге**. Ничья решается
/// индексом клетки: обход детерминирован (§11).
///
/// Проходимость **стартовой** клетки не требуется — на этом свойстве держится
/// выход кота из ямы (шаг наружу из пустоты) и, с §12.142, сход с полки,
/// на которой кот остался от старого сохранения. Менять осторожно.
///
/// Копия дешёвая: дерево общее (`Arc`), его держит и `Walks`.
#[derive(Clone)]
pub(crate) struct Reach(Arc<Tree>);

struct Tree {
    width: i32,
    start: usize,
    /// Предыдущая клетка на кратчайшем пути; -1 — клетка не достигнута.
    came: Vec<i32>,
    /// Тиков пути от старта; -1 — клетка не достигнута.
    dist: Vec<i32>,
}

/// Сколько обходов помнить разом. Обход карты 48×32 весит 12 КБ, а стартовых
/// клеток у идущих котов набирается на всю карту: без предела память росла бы
/// до первой перемены карты.
const WALKS_MAX: usize = 256;

/// Полные обходы, посчитанные с последней перемены карты, по стартовой клетке
/// (§12.607). Одного и того же кота за тик меряют все раздатчики подряд, а
/// потом ещё снимок, — и ответ им нужен один.
///
/// Порядок `HashMap` ни на что не влияет: его спрашивают только по ключу. Что
/// нашлось и что посчитано заново, даёт одно и то же дерево, поэтому предел
/// детерминизма не трогает (§11). `Mutex` — ради `Resource`, поток здесь один.
#[derive(Default)]
pub(crate) struct Walks(Mutex<HashMap<(i32, i32), Reach>>);

impl Walks {
    /// Забыть всё: карта, завал или правила тайлов стали другими.
    pub(crate) fn forget(&mut self) {
        self.0.get_mut().expect("обходы").clear();
    }

    fn get_or(&self, start: (i32, i32), walk: impl FnOnce() -> Reach) -> Reach {
        let mut known = self.0.lock().expect("обходы");
        if let Some(reach) = known.get(&start) {
            return reach.clone();
        }
        let reach = walk();
        if known.len() >= WALKS_MAX {
            known.clear();
        }
        known.insert(start, reach.clone());
        reach
    }
}

impl Reach {
    /// Обход всей достижимой области. Повторный — из `Walks`.
    pub(crate) fn all(map: &BaseMap, rules: &TileRules, start: (i32, i32)) -> Self {
        map.walks
            .get_or(start, || Self::explore(map, rules, start, None))
    }

    /// Обход с ранним выходом: как только цель **снята с кучи** (её цена уже
    /// окончательна), дальше не идём.
    pub(crate) fn to(
        map: &BaseMap,
        rules: &TileRules,
        start: (i32, i32),
        goal: (i32, i32),
    ) -> Self {
        Self::explore(map, rules, start, Some(goal))
    }

    fn explore(
        map: &BaseMap,
        rules: &TileRules,
        start: (i32, i32),
        stop_at: Option<(i32, i32)>,
    ) -> Self {
        let (w, h) = (map.width, map.height);
        let start_i = (start.1 * w + start.0) as usize;
        let stop_i = stop_at.map(|(x, y)| (y * w + x) as usize);
        let mut r = Tree {
            width: w,
            start: start_i,
            came: vec![-1; (w * h) as usize],
            dist: vec![-1; (w * h) as usize],
        };
        r.came[start_i] = start_i as i32;
        r.dist[start_i] = 0;
        if stop_i == Some(start_i) {
            return Reach(Arc::new(r));
        }

        // Куча по (цена, индекс): при равной цене первой снимается меньшая
        // клетка — ничья решается картой, а не порядком вставки.
        let mut heap = BinaryHeap::new();
        heap.push(Reverse((0i32, start_i)));
        let mut done = vec![false; (w * h) as usize];
        while let Some(Reverse((cost, ci))) = heap.pop() {
            if done[ci] {
                continue;
            }
            done[ci] = true;
            if stop_i == Some(ci) {
                return Reach(Arc::new(r));
            }
            let (cx, cy) = ((ci as i32) % w, (ci as i32) / w);
            for (dx, dy) in WALK_DIRS {
                let (nx, ny) = (cx + dx, cy + dy);
                if nx < 0 || ny < 0 || nx >= w || ny >= h {
                    continue;
                }
                let ni = (ny * w + nx) as usize;
                if done[ni] || !map.can_step(rules, (cx, cy), (nx, ny)) {
                    continue;
                }
                let next = cost + i32::from(map.move_cost((cx, cy), (nx, ny)));
                if r.dist[ni] != -1 && r.dist[ni] <= next {
                    continue;
                }
                r.came[ni] = ci as i32;
                r.dist[ni] = next;
                heap.push(Reverse((next, ni)));
            }
        }
        Reach(Arc::new(r))
    }

    /// То же самое дерево, а не равное: обход взят готовым.
    #[cfg(test)]
    pub(crate) fn same_walk(&self, other: &Reach) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }

    /// Тиков пути до клетки; `None` — недостижима (или вне карты).
    pub(crate) fn dist_at(&self, x: i32, y: i32) -> Option<i32> {
        if x < 0 || y < 0 || x >= self.0.width {
            return None;
        }
        self.0
            .dist
            .get((y * self.0.width + x) as usize)
            .copied()
            .filter(|&d| d >= 0)
    }

    /// Маршрут в «развёрнутом» виде: `[goal, .., first_step]` (без стартовой
    /// клетки); для цели, равной старту, — пустой.
    pub(crate) fn path_to(&self, x: i32, y: i32) -> Option<Vec<(i32, i32)>> {
        self.dist_at(x, y)?;
        let tree = &*self.0;
        let mut path = Vec::new();
        let mut cur = (y * tree.width + x) as usize;
        while cur != tree.start {
            path.push(((cur as i32) % tree.width, (cur as i32) / tree.width));
            cur = tree.came[cur] as usize;
        }
        Some(path)
    }
}

/// Кратчайший по времени маршрут в «развёрнутом» виде: `[goal, .., first_step]`
/// (без стартовой клетки), либо None если пути нет.
pub(crate) fn find_path(
    map: &BaseMap,
    rules: &TileRules,
    start: (i32, i32),
    goal: (i32, i32),
) -> Option<Vec<(i32, i32)>> {
    Reach::to(map, rules, start, goal).path_to(goal.0, goal.1)
}

/// Занятое место и маршрут к нему.
pub(crate) type Claim = ((i32, i32), Vec<(i32, i32)>);

/// Забрать из `free` ближайшее достижимое место и маршрут к нему; `None` —
/// свободных не осталось или ни до одного не дойти. Одно на койку и лежанку:
/// выбор по расстоянию — общее правило раздачи (§12.14, §12.20).
pub(crate) fn claim_nearest(
    map: &BaseMap,
    rules: &TileRules,
    free: &mut Vec<(i32, i32)>,
    from: (i32, i32),
) -> Option<Claim> {
    if free.is_empty() {
        return None;
    }
    let reach = Reach::all(map, rules, from);
    let (i, cell, _) = free
        .iter()
        .enumerate()
        .filter_map(|(i, &(x, y))| reach.dist_at(x, y).map(|d| (i, (x, y), d)))
        .min_by_key(|&(_, _, d)| d)?;
    free.remove(i);
    Some((cell, reach.path_to(cell.0, cell.1).unwrap_or_default()))
}

/// Свободный кот в раздаче: обход от его клетки и то, что ещё спросит раздатчик.
pub(crate) struct Idle<T> {
    pub(crate) cat: Entity,
    pub(crate) reach: Reach,
    pub(crate) extra: T,
}

/// Свободные коты раздачи **по `id`** (§11), каждый со своим обходом: одного
/// хватает, чтобы сравнить все доступные коту места (§12.14).
pub(crate) fn idle_by_id<'a, T>(
    map: &BaseMap,
    rules: &TileRules,
    cats: impl Iterator<Item = (Entity, &'a UnitId, &'a Position, T)>,
) -> Vec<Idle<T>> {
    let mut cats: Vec<_> = cats.collect();
    cats.sort_unstable_by_key(|&(_, id, ..)| id.0.as_str());
    cats.into_iter()
        .map(|(cat, _, p, extra)| Idle {
            cat,
            reach: Reach::all(map, rules, (p.x, p.y)),
            extra,
        })
        .collect()
}

/// Самая дешёвая пара (кот, работа): номера в обоих списках и клетка, куда идти.
/// Одно на раздатчиков, которые раздают жадно (§12.14, §12.648).
///
/// `cost` — куда этому коту встать ради этой работы и почём; `None` — не дойти
/// или нет допуска. Ничью решают номера: сперва кот, потом работа. Поэтому оба
/// списка обязаны прийти отсортированными, а не в порядке ECS (§11).
pub(crate) fn cheapest_pair<C, J, K: Ord>(
    cats: &[C],
    jobs: &[J],
    cost: impl Fn(&C, &J) -> Option<((i32, i32), K)>,
) -> Option<(usize, usize, (i32, i32))> {
    let mut best: Option<(K, usize, usize, (i32, i32))> = None;
    for (ci, cat) in cats.iter().enumerate() {
        for (ji, job) in jobs.iter().enumerate() {
            if let Some((spot, k)) = cost(cat, job)
                && best.as_ref().is_none_or(|(least, ..)| k < *least)
            {
                best = Some((k, ci, ji, spot));
            }
        }
    }
    best.map(|(_, ci, ji, spot)| (ci, ji, spot))
}
