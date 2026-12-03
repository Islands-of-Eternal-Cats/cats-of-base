//! Участки внешнего мира и очаги на гексах карты штаба (§12.198, §12.495).
//!
//! Это **второй источник событий без инициатора** после таймлайна (§12.28), и
//! разница между ними одна: у события есть дата, а у очага — место.
//! Расписание называет, **когда**; очаг — **куда**. До §12.198 бездействие
//! игрока не стоило ничего: вылазка была добровольным доходом, и мир, пока его
//! не трогали, стоял.
//!
//! С §12.495 очаг — **набор заражённых гексов с корнем**:
//!   * **корень** — гекс, где очаг сел; каждые `grows` тиков он поднимается на
//!     ступень до предела породы;
//!   * **расползание** — дозревший корень тем же счётчиком заражает все чистые
//!     гексы вокруг **связной с ним** части очага: края стоят первой ступенью;
//!   * **зачистка** — любой красный гекс цель «Выжечь очаг»: выжженный край —
//!     дыра (и просека, если отрезала часть очага от корня), выжженный корень
//!     уносит весь очаг;
//!   * **цена бездействия** — участок под заражённым гексом закрывает заказы.
//!
//! Ни одна из механик не бросает кубик и ничего не прячет: «станет ступенью 3
//! через 240» и «расползётся на Старые шахты» обязаны быть написаны **до**
//! того, как игрок решил не идти (§12.23, §12.44, §12.80).
//!
//! Своей сущности у очага нет: это состояние мира по гексу, ресурс `Blights`.
//! Тот же довод, по которому её не получили `Fame`, `Techs` и `Standing`.

use std::collections::BTreeSet;

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::hex::{HEX_DIRS, Hex, hex_distance};

/// Что случится с очагом на следующем шаге счётчика (§12.198, §12.495).
///
/// Считается **ядром и одним выражением** на снимок и на саму систему роста:
/// разойдись они, карта обещала бы «расползётся на Свалку», а очаг сел бы на
/// Ржавую дорогу — ровно то, что запрещает инвариант 14.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum Step {
    /// Корень поднимется до этой ступени.
    Grow(i32),
    /// Очаг заразит эти гексы, и среди них — эти участки; пустой список
    /// участков значит, что фронт просто подползёт ближе.
    Spread(Vec<Hex>, Vec<usize>),
    /// Дальше некуда: предел ступени, а расползаться нечем или некуда.
    Held,
}

/// Гекс участка.
pub(crate) fn site_hex(sites: &SiteRules, site: usize) -> Option<Hex> {
    sites.0.get(site).map(|s| s.at)
}

/// Что горит на гексе участка: корень или край очага. `None` — чисто.
pub(crate) fn on_site(sites: &SiteRules, blights: &Blights, site: usize) -> Option<Blight> {
    blights.at(site_hex(sites, site)?)
}

/// Участок на этом гексе, первый по индексу; `None` — гекс без участка.
pub(crate) fn site_at(sites: &SiteRules, cell: Hex) -> Option<usize> {
    sites.0.iter().position(|s| s.at == cell)
}

/// Радиус поля, по которому ползёт очаг (§12.495): до самого дальнего от базы
/// участка. Карта бесконечна, а смысл у неё — до последнего места, где что-то
/// есть: фронт, ползущий за край, давал бы прогноз «через N», после которого
/// ничего не меняется.
fn board_radius(sites: &SiteRules) -> i32 {
    sites
        .0
        .iter()
        .map(|s| hex_distance(sites.1, s.at))
        .max()
        .unwrap_or(0)
}

/// Гекс поля, на который очагу можно сесть: в пределах поля, не база (дальше
/// начинается сама база), не горит и не выжжен.
fn open_ground(sites: &SiteRules, blights: &Blights, radius: i32, cell: Hex) -> bool {
    cell != sites.1
        && hex_distance(sites.1, cell) <= radius
        && blights.at(cell).is_none()
        && blights.ward_at(cell) == 0
}

/// Связная с корнем часть очага (§12.495): гексы того же корня, до которых от
/// него дойти по соседям, не ступая на чужое. Отрезанное просекой не растёт —
/// но и не исчезает: участок под ним по-прежнему закрыт, а снимает его выжженный
/// корень вместе со всем очагом.
pub(crate) fn rooted(blights: &Blights, root: Hex) -> Vec<Hex> {
    let mut seen = BTreeSet::from([root]);
    let mut queue = vec![root];
    while let Some(at) = queue.pop() {
        for d in HEX_DIRS {
            let next = [at[0] + d[0], at[1] + d[1]];
            if blights.at(next).is_some_and(|b| b.root == root) && seen.insert(next) {
                queue.push(next);
            }
        }
    }
    seen.into_iter().collect()
}

/// Гексы, которые очаг с этим корнем заразит следующим шагом: все свободные
/// соседи связной части, по порядку гексов.
fn frontier(sites: &SiteRules, blights: &Blights, root: Hex) -> Vec<Hex> {
    let radius = board_radius(sites);
    let mut out = BTreeSet::new();
    for at in rooted(blights, root) {
        for d in HEX_DIRS {
            let next = [at[0] + d[0], at[1] + d[1]];
            if open_ground(sites, blights, radius, next) {
                out.insert(next);
            }
        }
    }
    out.into_iter().collect()
}

/// Гексы области всех очагов (§12.494, §12.495), без гекса базы: едут в снимок,
/// и вид только рисует их. Выжженная земля в область не входит — она чиста.
pub(crate) fn blight_area(sites: &SiteRules, blights: &Blights) -> Vec<Hex> {
    blights
        .cells
        .keys()
        .copied()
        .filter(|&c| c != sites.1)
        .collect()
}

/// Что будет на следующем шаге очага с корнем `root` и через сколько тиков.
///
/// `None` — корня здесь нет или очаг не растёт вовсе (`grows: 0`): у стоячего
/// очага следующего шага не существует, и показывать таймер, который никогда не
/// дотикает, значило бы обещать событие.
pub(crate) fn next_step(
    rules: &BlightRules,
    sites: &SiteRules,
    blights: &Blights,
    root: Hex,
) -> Option<(Step, u64)> {
    let blight = blights.at(root).filter(|b| b.is_root(root))?;
    let rule = rules.0.get(blight.def)?;
    if rule.grows == 0 {
        return None;
    }
    let left = rule.grows.saturating_sub(blight.age);
    if blight.stage < rules.top_stage(blight.def) {
        return Some((Step::Grow(blight.stage + 1), left));
    }
    if !rule.spreads {
        return Some((Step::Held, left));
    }
    let cells = frontier(sites, blights, root);
    if cells.is_empty() {
        return Some((Step::Held, left));
    }
    let hits = (0..sites.0.len())
        .filter(|&j| cells.contains(&sites.0[j].at))
        .collect();
    Some((Step::Spread(cells, hits), left))
}

/// Прогноз очага на участке: шаг корня, если корень сидит здесь.
pub(crate) fn site_step(
    rules: &BlightRules,
    sites: &SiteRules,
    blights: &Blights,
    site: usize,
) -> Option<(Step, u64)> {
    next_step(rules, sites, blights, site_hex(sites, site)?)
}

/// Растит очаги и гонит их по гексам — единственная система модуля.
///
/// Стоит после `run_timeline` (§12.198): расписание сеет, карта растит, и
/// посеянный в этом тике очаг начинает свой счёт со следующего.
///
/// Обход — **по порядку корней** (гексов), и это не вкус: два очага, ползущие
/// на один гекс, делят его по этому порядку — первый садится, второй видит
/// занятое. Порядок — единственное, что делает результат воспроизводимым (§11).
///
/// Цепочки за один тик не бывает: шаг очага — одно кольцо, посчитанное до того,
/// как кольцо легло.
pub(crate) fn grow_blights(
    rules: Res<BlightRules>,
    sites: Res<SiteRules>,
    mut blights: ResMut<Blights>,
) {
    // Выжженная земля остывает первой (§12.323): дозревший очаг рядом садится
    // на неё в тот тик, когда счёт дошёл до нуля.
    blights.wards.retain(|_, ward| {
        *ward = ward.saturating_sub(1);
        *ward > 0
    });
    for root in blights.roots() {
        let Some(mut blight) = blights.at(root) else {
            continue;
        };
        let Some(rule) = rules.0.get(blight.def) else {
            continue;
        };
        if rule.grows == 0 {
            continue;
        }
        // Счёт вверх, до порога и не дальше: очаг, которому некуда расти,
        // стоит на пороге, а не копит тики в пустоту.
        blight.age = (blight.age + 1).min(rule.grows);
        if blight.age >= rule.grows {
            blights.cells.insert(root, blight);
            match next_step(&rules, &sites, &blights, root).map(|(step, _)| step) {
                Some(Step::Grow(stage)) => {
                    blight.stage = stage;
                    blight.age = 0;
                }
                Some(Step::Spread(cells, _)) => {
                    for cell in cells {
                        blights.spread_to(cell, blight.def, root);
                    }
                    blight.age = 0;
                }
                // Дальше некуда — счётчик стоит на пороге. Остынет выжженная
                // земля или откроется гекс, и фронт тронется тем же тиком.
                _ => {}
            }
        }
        blights.cells.insert(root, blight);
    }
}

/// Насколько тяжелее зачистка заражённого гекса (§12.198).
///
/// Прибавка к сложности заказа, а не множитель: множитель на `danger: 0`
/// не значил бы ничего. У края ступень 1, у корня — до предела: корень
/// тяжелее, и в этом весь выбор «сдержать дёшево или убить дорого» (§12.495).
pub(crate) fn stage_danger(rules: &BlightRules, blight: Option<Blight>) -> i32 {
    match blight {
        Some(b) => rules.0.get(b.def).map_or(0, |r| r.danger * b.stage),
        None => 0,
    }
}

/// Открыт ли заказ по своему месту (§12.198): гекс участка, на котором он
/// стоит, не заражён.
///
/// Заказ **без места** не закрывается никогда: вылазка за своим идёт за котом,
/// а не в точку, и запирать её картой значило бы сделать плен необратимым
/// (§12.40).
pub(crate) fn site_is_clear(sites: &SiteRules, blights: &Blights, site: Option<usize>) -> bool {
    match site {
        Some(s) => on_site(sites, blights, s).is_none(),
        None => true,
    }
}

/// Гексы, куда можно пойти этим заказом на зачистку (§12.495), — от самого
/// тяжёлого к самому лёгкому: по ступени, при равной корень раньше края, дальше
/// по порядку гексов.
///
/// Порядок здесь не украшение: по нему правило автовылазки выбирает цель
/// (§12.198). Считается **одним выражением** на правило и снимок, иначе правило
/// ушло бы не туда, куда показала карта (инвариант 14).
pub(crate) fn targets_of(rules: &MissionRules, blights: &Blights, def: usize) -> Vec<Hex> {
    let Some(cleanses) = rules.0.get(def).and_then(|m| m.cleanses) else {
        return Vec::new();
    };
    let mut found: Vec<(i32, bool, Hex)> = blights
        .cells
        .iter()
        .filter(|(_, b)| b.def == cleanses)
        .map(|(at, b)| (-b.stage, !b.is_root(*at), *at))
        .collect();
    found.sort_unstable();
    found.into_iter().map(|(.., at)| at).collect()
}

/// Куда пойдёт заявка (§12.198, §12.495): участок и гекс-цель.
///
/// Обычный заказ идёт к себе домой — `(site, None)`. Зачистка идёт на гекс:
/// названный игроком, если он и правда горит нужной породой, а не названный —
/// самый тяжёлый (`targets_of`); участок у неё — тот, что стоит на этом гексе.
/// Одно выражение на заявку игрока, на правило автовылазки и на прогноз в
/// панели: «куда идёт этот отряд» обязано отвечаться одинаково всем троим.
///
/// `None` — зачистке некуда идти: названный гекс не горит или не горит ничего.
pub(crate) fn aim_of(
    rules: &MissionRules,
    sites: &SiteRules,
    blights: &Blights,
    def: usize,
    asked: Option<Hex>,
) -> Option<(Option<usize>, Option<Hex>)> {
    let rule = rules.0.get(def)?;
    if rule.cleanses.is_none() {
        return Some((rule.site, None));
    }
    let targets = targets_of(rules, blights, def);
    let spot = match asked {
        Some(cell) if targets.contains(&cell) => cell,
        Some(_) => return None,
        None => *targets.first()?,
    };
    Some((site_at(sites, spot), Some(spot)))
}

/// Насколько тяжелее будет **этому заказу** на этом гексе (§12.198).
///
/// Одно выражение на три вызывающих: конец работы отряда (`run_missions`),
/// прогноз узла в штабе и снимок. У идущей вылазки цель **заморожена**
/// (`Mission::spot`), а ступень берётся свежая: отряд встретит то, что успело
/// вырасти, пока он шёл, — в этом и состоит цена промедления.
pub(crate) fn spot_danger(rules: &BlightRules, blights: &Blights, spot: Option<Hex>) -> i32 {
    stage_danger(rules, spot.and_then(|c| blights.at(c)))
}
