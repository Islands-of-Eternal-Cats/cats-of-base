//! Гексы карты штаба (§12.491): осевые координаты `[q, r]`, «вершиной вверх».
//!
//! Это **механика**, а не подача: дорога до участка — путь по гексам
//! (`Ruleset::lay_roads`, `ground`), и разойтись картинке с балансом больше негде — карту
//! рисует вид по тем же клеткам. База на квадратной клетке и о гексах не знает.
//!
//! Соседи — шесть направлений осевой сетки; на полотне сосед `(1, 0)` стоит
//! справа, `(0, 1)` — снизу-справа (ось `y` вниз, как у SVG).

/// Гекс в осевых координатах.
pub(crate) type Hex = [i32; 2];

/// Шесть соседей по порядку обхода — фиксированный, как `DIRS` у базы (§11).
pub(crate) const HEX_DIRS: [Hex; 6] = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

/// Сколько шагов от `a` до `b` по гексам.
pub(crate) fn hex_distance(a: Hex, b: Hex) -> i32 {
    let (dq, dr) = (a[0] - b[0], a[1] - b[1]);
    (dq.abs() + dr.abs() + (dq + dr).abs()) / 2
}

/// Соседи ли два гекса.
pub(crate) fn hex_adjacent(a: Hex, b: Hex) -> bool {
    HEX_DIRS.contains(&[b[0] - a[0], b[1] - a[1]])
}

/// Прямая от `a` до `b` по гексам, концы включительно: `hex_distance + 1`
/// клеток, каждая соседняя с предыдущей. Детерминирована: ничья на ребре
/// решается постоянным сдвигом, а не порядком вызовов.
pub(crate) fn hex_line(a: Hex, b: Hex) -> Vec<Hex> {
    let n = hex_distance(a, b);
    if n == 0 {
        return vec![a];
    }
    // Кубические координаты со сдвигом: точка ровно на ребре двух гексов
    // уходит всегда в одну и ту же сторону.
    const NUDGE: [f64; 3] = [1e-6, 2e-6, -3e-6];
    // У правого края карты — влево: иначе путь вдоль него выступал бы за край
    // (`on_board`). Обе точки должны быть справа, и пути от базы это не меняет.
    let side = |h: Hex| 2 * h[0] + h[1];
    let sign = if side(a).min(side(b)) > 0 { -1.0 } else { 1.0 };
    let cube = |h: Hex| [h[0] as f64, h[1] as f64, (-h[0] - h[1]) as f64];
    let (ca, cb) = (cube(a), cube(b));
    (0..=n)
        .map(|i| {
            let t = i as f64 / n as f64;
            let p: [f64; 3] =
                std::array::from_fn(|k| ca[k] + (cb[k] - ca[k]) * t + sign * NUDGE[k]);
            let mut r = p.map(f64::round);
            let d: [f64; 3] = std::array::from_fn(|k| (r[k] - p[k]).abs());
            if d[0] > d[1] && d[0] > d[2] {
                r[0] = -r[1] - r[2];
            } else if d[1] > d[2] {
                r[1] = -r[0] - r[2];
            }
            [r[0] as i32, r[1] as i32]
        })
        .collect()
}

/// Край карты штаба (§12.597, §12.685), в столбцах и рядах от базы: слева, справа, вверх
/// и вниз. Справа больше: туда уходит дорога и лежат дальние места.
const BOARD: [i32; 4] = [22, 30, 20, 20];

/// Лежит ли гекс на карте. Дальше края отряд не ходит, и вид там ничего не
/// рисует: поле он строит по `board`, то есть по этому же выражению.
///
/// Столбец считается со сдвигом нечётного ряда вправо; `hex_line` округляет от
/// края, и прямая между двумя гексами карты за него не выходит.
pub(crate) fn on_board(home: Hex, h: Hex) -> bool {
    let (dq, row) = (h[0] - home[0], h[1] - home[1]);
    let col = dq + row.div_euclid(2);
    let [left, right, up, down] = BOARD;
    (-left..=right).contains(&col) && (-up..=down).contains(&row)
}

/// Все гексы карты, по рядам.
pub(crate) fn board(home: Hex) -> Vec<Hex> {
    let [left, right, up, down] = BOARD;
    let reach = left + right + up + down;
    (-up..=down)
        .flat_map(|r| (-reach..=reach).map(move |q| [home[0] + q, home[1] + r]))
        .filter(|&h| on_board(home, h))
        .collect()
}

/// Номер гекса карты в порядке `board`; `None` — за краем.
pub(crate) fn board_index(home: Hex, h: Hex) -> Option<usize> {
    let [left, right, up, _] = BOARD;
    let row = h[1] - home[1];
    let col = h[0] - home[0] + row.div_euclid(2);
    on_board(home, h).then_some(((row + up) * (left + right + 1) + col + left) as usize)
}

/// Ключ гекса-цели одним числом (§12.495): заявка на зачистку называет
/// **гекс**, а протокол и фасад носят цель целым (`site: i32`, где `-1` —
/// «не названа»). Число непрозрачно: вид его не собирает, а берёт готовым из
/// снимка (`CellSnap::code`, `SiteSnap::code`), — второго экземпляра формулы
/// в JS нет. Неотрицательно для любой карты в пределах ±4096.
pub(crate) fn spot_code(h: Hex) -> i32 {
    (h[0] + 4096) * 8192 + (h[1] + 4096)
}

/// Обратно из ключа; отрицательный — цель не названа.
pub(crate) fn spot_of(code: i32) -> Option<Hex> {
    (code >= 0).then(|| [code / 8192 - 4096, code % 8192 - 4096])
}
