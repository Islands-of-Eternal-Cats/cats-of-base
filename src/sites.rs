//! Участки внешнего мира и очаги на гексах карты штаба (§12.198, §12.495).
//!
//! Это **второй источник событий без инициатора** после таймлайна (§12.28), и
//! разница между ними одна: у события есть дата, а у очага — место.
//! Расписание называет, **когда**; очаг — **куда**. До §12.198 бездействие
//! игрока не стоило ничего: вылазка была добровольным доходом, и мир, пока его
//! не трогали, стоял.
//!
//! С §12.495 очаг — **набор заражённых гексов с корнем**, а с §12.496 всё в нём
//! идёт от корня и по одному:
//!   * **корень** — гекс, где очаг сел; каждые `grows` тиков он поднимается на
//!     ступень до предела породы;
//!   * **край** — заражённый корнем гекс; растёт тем же шагом до ступени на
//!     одну ниже корня (`BlightRules::edge_stage`);
//!   * **расползание** — дозревший корень раз в `grows` заражает **один** гекс,
//!     ближайший к себе из свободных соседей связной с ним части, и только
//!     когда все его края дозрели. Угроза у очага одна, видна стрелкой с
//!     отсчётом, и рост площади линеен, а не цепной: сколько бы ни было
//!     краёв, ползёт один корень;
//!   * **сироты** — края, не связанные с живым корнем (корень выжгли или
//!     просека отрезала), угасают по ступени за `grows` и сходят на нет;
//!   * **зачистка** — любой красный гекс цель «Выжечь очаг»: выжженный край —
//!     дыра (корень затянет её первой, и наружу очаг не пойдёт, пока не
//!     затянет), выжженный корень — сиротство всего очага;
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
use crate::places::open_places;

/// Что случится с очагом на следующем шаге счётчика (§12.198, §12.495).
///
/// Считается **ядром и одним выражением** на снимок и на саму систему роста:
/// разойдись они, карта обещала бы «расползётся на Свалку», а очаг сел бы на
/// Ржавую дорогу — ровно то, что запрещает инвариант 14.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum Step {
    /// Корень поднимется до этой ступени.
    Grow(i32),
    /// Корень заразит гекс `to`, шагнув с края `from` (§12.496); `hits` —
    /// участок на `to`, если он там есть: пустой список значит, что фронт
    /// просто подползёт ближе. Срок — когда дозреют и корень, и все края.
    Spread {
        from: Hex,
        to: Hex,
        hits: Vec<usize>,
    },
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

/// Гекс поля, на который очагу можно сесть: в пределах поля, не горит и не
/// выжжен. С §12.497 база не исключение: дошедший до неё очаг заращивает вход,
/// и это закрывает заказы рядом с базой до «Расчистить вход».
fn open_ground(sites: &SiteRules, blights: &Blights, radius: i32, cell: Hex) -> bool {
    hex_distance(sites.1, cell) <= radius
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

/// Куда очаг с этим корнем шагнёт следующим (§12.496): свободный сосед
/// связной части, **ближайший к корню**, при равенстве — первый по порядку
/// гексов; и край, с которого он шагнёт, — ближайший к корню из соседей цели.
/// Всё идёт от корня: выжженную дыру у него он затянет раньше, чем полезет
/// дальше, а очаг растёт кольцами.
fn next_cell(sites: &SiteRules, blights: &Blights, part: &[Hex], root: Hex) -> Option<(Hex, Hex)> {
    let radius = board_radius(sites);
    let near = |c: Hex| (hex_distance(root, c), c);
    let to = part
        .iter()
        .flat_map(|at| HEX_DIRS.iter().map(move |d| [at[0] + d[0], at[1] + d[1]]))
        .filter(|&c| open_ground(sites, blights, radius, c))
        .min_by_key(|&c| near(c))?;
    let from = part
        .iter()
        .copied()
        .filter(|&c| hex_distance(c, to) == 1)
        .min_by_key(|&c| near(c))?;
    Some((from, to))
}

/// Через сколько тиков край дозреет до своего предела (§12.496); ноль — уже.
fn edge_ripens_in(rules: &BlightRules, blight: Blight) -> u64 {
    let Some(rule) = rules.0.get(blight.def) else {
        return 0;
    };
    let short = (rules.edge_stage(blight.def) - blight.stage).max(0) as u64;
    (short * rule.grows).saturating_sub(blight.age)
}

/// Гексы области всех очагов с породой каждого (§12.494, §12.495): едут в снимок, и вид только
/// рисует их. Выжженная земля в область не входит — она чиста. С §12.497 в неё
/// входит и гекс базы — вход зарос.
pub(crate) fn blight_area(blights: &Blights) -> Vec<(Hex, usize)> {
    blights.cells.iter().map(|(&at, b)| (at, b.def)).collect()
}

/// Зарос ли вход (§12.497): на гексе базы сидит очаг.
pub(crate) fn home_overgrown(sites: &SiteRules, blights: &Blights) -> bool {
    blights.at(sites.1).is_some()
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
    let part = rooted(blights, root);
    let Some((from, to)) = next_cell(sites, blights, &part, root) else {
        return Some((Step::Held, left));
    };
    // Наружу корень шагает, только когда дозрели все его края: дальше, чем
    // успел вырасти, очаг не тянется, и сбитый или свежий край держит весь
    // фронт (§12.496).
    let ripe = part
        .iter()
        .filter(|&&c| c != root)
        .filter_map(|&c| blights.at(c))
        .map(|b| edge_ripens_in(rules, b))
        .max()
        .unwrap_or(0);
    let hits = (0..sites.0.len())
        .filter(|&j| sites.0[j].at == to)
        .collect();
    Some((Step::Spread { from, to, hits }, left.max(ripe)))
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

/// Растит очаги, гонит их по гексам и гасит сирот — единственная система
/// модуля.
///
/// Стоит после `run_timeline` (§12.198): расписание сеет, карта растит, и
/// посеянный в этом тике очаг начинает свой счёт со следующего.
///
/// Обход — **по порядку корней** (гексов), и это не вкус: два очага, ползущие
/// на один гекс, делят его по этому порядку — первый садится, второй видит
/// занятое. Порядок — единственное, что делает результат воспроизводимым (§11).
///
/// У корня сперва растут края, потом сам корень решает шаг: дозревший в этот
/// тик последний край пускает корень тем же тиком — ровно так, как прогноз
/// (`next_step`) считает срок. Заражённый в этот тик гекс свой счёт начинает
/// со следующего: цепочки за тик не бывает.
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
        // Края растут до своего предела и там стоят на нуле: копить тики
        // дозревшему краю незачем, а сбитый начнёт счёт заново (§12.496).
        let edge_top = rules.edge_stage(blight.def);
        for at in rooted(&blights, root) {
            if at == root {
                continue;
            }
            let Some(edge) = blights.cells.get_mut(&at) else {
                continue;
            };
            if edge.stage >= edge_top {
                edge.age = 0;
                continue;
            }
            edge.age += 1;
            if edge.age >= rule.grows {
                edge.stage += 1;
                edge.age = 0;
            }
        }
        // Счёт корня вверх, до порога и не дальше: очаг, которому некуда расти,
        // стоит на пороге, а не копит тики в пустоту.
        blight.age = (blight.age + 1).min(rule.grows);
        blights.cells.insert(root, blight);
        if blight.age < rule.grows {
            continue;
        }
        match next_step(&rules, &sites, &blights, root) {
            Some((Step::Grow(stage), _)) => {
                blight.stage = stage;
                blight.age = 0;
            }
            Some((Step::Spread { to, .. }, 0)) => {
                blights.spread_to(to, blight.def, root);
                blight.age = 0;
            }
            // Дальше некуда или края не дозрели — счётчик стоит на пороге.
            // Остынет выжженная земля, дозреет край — и фронт тронется тем же
            // тиком.
            _ => {}
        }
        blights.cells.insert(root, blight);
    }
    fade_orphans(&rules, &mut blights);
}

/// Сироты угасают (§12.496): край, не связанный с живым корнем, — корень
/// выжгли или просека отрезала, — теряет ступень за `grows` тиков и сходит на
/// нет. Земля под угасшим не выжжена: её никто не жёг, и ближний очаг вправе
/// сесть на неё. Очаг без роста (`grows: 0`) не угасает — у него нет часов.
fn fade_orphans(rules: &BlightRules, blights: &mut Blights) {
    let live: BTreeSet<Hex> = blights
        .roots()
        .into_iter()
        .flat_map(|r| rooted(blights, r))
        .collect();
    let mut gone = Vec::new();
    for (&at, cell) in blights.cells.iter_mut() {
        if live.contains(&at) {
            continue;
        }
        let grows = rules.0.get(cell.def).map_or(0, |r| r.grows);
        if grows == 0 {
            continue;
        }
        cell.age += 1;
        if cell.age >= grows {
            cell.age = 0;
            cell.stage -= 1;
            if cell.stage <= 0 {
                gone.push(at);
            }
        }
    }
    for at in gone {
        blights.cells.remove(&at);
    }
}

/// Насколько тяжелее зачистка заражённого гекса (§12.198).
///
/// Прибавка к сложности заказа, а не множитель: множитель на `danger: 0`
/// не значил бы ничего. Край дорастает до ступени на одну ниже корня, корень —
/// до предела: корень тяжелее, и в этом весь выбор «сдержать дёшево или убить
/// дорого» (§12.495, §12.496).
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
fn site_is_clear(sites: &SiteRules, blights: &Blights, site: Option<usize>) -> bool {
    match site {
        Some(s) => on_site(sites, blights, s).is_none(),
        None => true,
    }
}

/// Открыт ли заказ по месту (§12.198, §12.497) — одно выражение на заявку и
/// снимок. Заросший вход закрывает **всё**, кроме «Расчистить вход»: наружу
/// не выйти никому, а расчистить его может один кот, так что тупика нет —
/// ни у дороги назад (§12.349), ни у плена (§12.40). Иначе заказ со своим
/// участком закрывает заражённый участок; зачистка и вылазка за своим местом
/// не закрываются — у зачистки цель, а не место.
///
/// `outside` — спрашивает отряд, который уже снаружи (§12.498): заросший вход
/// его не держит, выходить ему не надо.
pub(crate) fn order_is_clear(
    sites: &SiteRules,
    blights: &Blights,
    rule: &MissionRule,
    outside: bool,
) -> bool {
    if rule.entrance() {
        return true;
    }
    if !outside && home_overgrown(sites, blights) {
        return false;
    }
    rule.targeted() || site_is_clear(sites, blights, rule.site())
}

/// Гексы, куда можно пойти этим заказом на зачистку (§12.495), — от самого
/// тяжёлого к самому лёгкому: по ступени, при равной корень раньше края, дальше
/// по порядку гексов.
///
/// Порядок здесь не украшение: по нему правило автовылазки выбирает цель
/// (§12.198). Считается **одним выражением** на правило и снимок, иначе правило
/// ушло бы не туда, куда показала карта (инвариант 14).
///
/// У заказа на места (§12.631) цели свои и порядок обратный — `open_places`.
///
/// Гекс базы (§12.497) — цель только заказа с целью `entrance` («Расчистить вход»), и
/// только он: вход разгребает один кот, а не выжигает отряд.
pub(crate) fn targets_of(
    rules: &MissionRules,
    sites: &SiteRules,
    blights: &Blights,
    places: &MapPlaces,
    def: usize,
) -> Vec<Hex> {
    let Some(rule) = rules.0.get(def) else {
        return Vec::new();
    };
    if let Some(kind) = rule.place() {
        return open_places(places, blights, kind);
    }
    let mut found: Vec<(i32, bool, Hex)> = blights
        .cells
        .iter()
        .filter(|(at, b)| rule.burns(b.def) && (**at == sites.1) == rule.entrance())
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
    places: &MapPlaces,
    def: usize,
    asked: Option<Hex>,
) -> Option<(Option<usize>, Option<Hex>)> {
    let rule = rules.0.get(def)?;
    if !rule.targeted() {
        return Some((rule.site(), None));
    }
    let targets = targets_of(rules, sites, blights, places, def);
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
///
/// Заросший вход (§12.497) надбавки не даёт: его разгребают, а не берут
/// боем, и одиночка, проспавший очаг, обязан суметь его расчистить.
pub(crate) fn spot_danger(
    rules: &BlightRules,
    sites: &SiteRules,
    blights: &Blights,
    spot: Option<Hex>,
) -> i32 {
    match spot {
        Some(c) if c == sites.1 => 0,
        Some(c) => stage_danger(rules, blights.at(c)),
        None => 0,
    }
}
