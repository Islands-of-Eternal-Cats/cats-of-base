//! Цена гексов карты штаба и самый быстрый путь по ним (§12.602).
//!
//! Цена гекса — проценты от обычного (`PLAIN`): по дороге быстрее. Шаг стоит
//! **полгекса отсюда и полгекса туда**, поэтому туда и обратно он стоит одинаково, и
//! разворот посреди шага ничего не выигрывает.
//!
//! Одно выражение на ход отряда, прогноз, подсветку и линию на карте (инвариант
//! 14): путь — `route`, его цена — `dist`. Карта за партию не меняется, и цены от
//! гекса до всех прочих считаются один раз, по первому спросу.

use crate::hex::{HEX_DIRS, Hex, board, board_index, hex_distance, hex_line};
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::sync::{Arc, OnceLock};

/// Цена обычного гекса.
pub(crate) const PLAIN: i32 = 100;

/// Шаг между обычными гексами в мере `price` и `dist`: две половины.
pub(crate) const PLAIN_STEP: i32 = 2 * PLAIN;

/// Цены гексов. Пусто — все обычные: путь прямой, как у синтетических схем.
#[derive(Default, Clone)]
pub(crate) struct Ground(Option<Arc<Lay>>);

struct Lay {
    home: Hex,
    /// Гексы карты и их цены по `board_index`.
    cells: Vec<Hex>,
    cost: Vec<i32>,
    /// Цена пути от гекса до каждого, по первому спросу.
    from: Vec<OnceLock<Vec<i32>>>,
}

impl Ground {
    /// Карта вокруг базы, где `cost` — гексы не по обычной цене.
    pub(crate) fn new(home: Hex, cost: impl IntoIterator<Item = (Hex, i32)>) -> Self {
        let cells = board(home);
        let mut lay = Lay {
            home,
            cost: vec![PLAIN; cells.len()],
            from: vec![OnceLock::new(); cells.len()],
            cells,
        };
        for (hex, cost) in cost {
            if let Some(i) = board_index(home, hex) {
                // Даровой шаг сломал бы и поиск, и ход: он обязан чего-то стоить.
                lay.cost[i] = cost.max(1);
            }
        }
        match lay.cost.iter().all(|&c| c == PLAIN) {
            true => Self::default(),
            false => Self(Some(Arc::new(lay))),
        }
    }

    /// Цена шага между соседями.
    pub(crate) fn price(&self, a: Hex, b: Hex) -> i32 {
        self.0
            .as_ref()
            .map_or(PLAIN_STEP, |lay| lay.cost_of(a) + lay.cost_of(b))
    }

    /// Цена самого быстрого пути. За краем карты (`on_board`) — прямая.
    pub(crate) fn dist(&self, a: Hex, b: Hex) -> i32 {
        match self.0.as_ref().and_then(|lay| lay.ends(a, b)) {
            Some((lay, i, j)) => lay.field(i)[j],
            None => hex_distance(a, b) * PLAIN_STEP,
        }
    }

    /// Самый быстрый путь, концы включительно. Где выгоды нет, он прямой
    /// (`hex_line`): отрезки спрямляются, пока цена та же.
    pub(crate) fn route(&self, a: Hex, b: Hex) -> Vec<Hex> {
        let Some((lay, i, j)) = self.0.as_ref().and_then(|lay| lay.ends(a, b)) else {
            return hex_line(a, b);
        };
        // Цена до цели падает вдоль пути ровно на цену шага; ничью решает порядок
        // `HEX_DIRS` (§11).
        let left = lay.field(j);
        let (mut at, mut left_at) = (a, left[i]);
        let mut path = vec![(a, left_at)];
        while at != b {
            let next = HEX_DIRS
                .iter()
                .map(|d| [at[0] + d[0], at[1] + d[1]])
                .find_map(|n| {
                    let k = board_index(lay.home, n)?;
                    (left[k] + self.price(at, n) == left_at).then_some((n, left[k]))
                })
                .expect("до любого гекса карты есть путь");
            (at, left_at) = next;
            path.push(next);
        }
        let mut out = vec![a];
        let mut k = 0;
        while k + 1 < path.len() {
            let (from, cost) = path[k];
            let (line, end) = (k + 1..path.len())
                .rev()
                .map(|e| (hex_line(from, path[e].0), e))
                .find(|(line, e)| {
                    let price: i32 = line.windows(2).map(|w| self.price(w[0], w[1])).sum();
                    price == cost - path[*e].1
                })
                .expect("шаг к соседу — сам себе прямая");
            out.extend(&line[1..]);
            k = end;
        }
        out
    }
}

impl Lay {
    fn cost_of(&self, h: Hex) -> i32 {
        board_index(self.home, h).map_or(PLAIN, |i| self.cost[i])
    }

    fn ends(&self, a: Hex, b: Hex) -> Option<(&Self, usize, usize)> {
        Some((self, board_index(self.home, a)?, board_index(self.home, b)?))
    }

    /// Цены пути от гекса до всех (Дейкстра).
    fn field(&self, from: usize) -> &[i32] {
        self.from[from].get_or_init(|| {
            let mut best = vec![i32::MAX; self.cells.len()];
            best[from] = 0;
            let mut open = BinaryHeap::from([Reverse((0, from))]);
            while let Some(Reverse((cost, i))) = open.pop() {
                if cost > best[i] {
                    continue;
                }
                for d in HEX_DIRS {
                    let n = [self.cells[i][0] + d[0], self.cells[i][1] + d[1]];
                    let Some(k) = board_index(self.home, n) else {
                        continue;
                    };
                    let next = cost + self.cost[i] + self.cost[k];
                    if next < best[k] {
                        best[k] = next;
                        open.push(Reverse((next, k)));
                    }
                }
            }
            best
        })
    }
}
