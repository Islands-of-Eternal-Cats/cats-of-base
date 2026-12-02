//! Участки внешнего мира и очаги на них (§12.198).
//!
//! Это **второй источник событий без инициатора** после таймлайна (§12.28), и
//! разница между ними одна: у события есть дата, а у очага — соседи.
//! Расписание называет, **когда**; очаг — **куда**. До §12.198 бездействие
//! игрока не стоило ничего: вылазка была добровольным доходом, и мир, пока его
//! не трогали, стоял.
//!
//! Механики здесь три, и все они видны игроку вперёд:
//!   * **рост** — каждые `grows` тиков ступень очага поднимается до предела;
//!   * **расползание** — на пределе тот же счётчик раздвигает **область** очага
//!     на шаг по гексам карты штаба (§12.494), и участок, до которого она
//!     дотянулась, заражается той же породой: ближний раньше дальнего;
//!   * **цена бездействия** — заражённый участок закрывает свои заказы.
//!
//! Ни одна из трёх не бросает кубик и ничего не прячет: «станет ступенью 3
//! через 240» и «расползётся на Старые шахты» обязаны быть написаны **до**
//! того, как игрок решил не идти, — иначе планируемая игра превращается в
//! наказание за незнание (§12.23, §12.44, §12.80).
//!
//! Своей сущности у очага нет: ни позиции на карте базы, ни компонентов, ни
//! владельца — это состояние мира по индексу участка, ресурс `Blights`. Тот же
//! довод, по которому его не получили `Fame`, `Techs` и `Standing`.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::hex::{Hex, hex_disc, hex_distance};

/// Что случится с очагом на следующем шаге счётчика (§12.198, §12.494).
///
/// Считается **ядром и одним выражением** на снимок и на саму систему роста:
/// разойдись они, карта обещала бы «расползётся на Свалку», а очаг сел бы на
/// Ржавую дорогу — ровно то, что запрещает инвариант 14.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum Step {
    /// Поднимется до этой ступени.
    Grow(i32),
    /// Область раздвинется до этого радиуса и заразит эти участки — пустой
    /// список значит, что фронт просто подползёт ближе.
    Spread(i32, Vec<usize>),
    /// Дальше некуда: предел ступени, а расползаться нечем или некуда.
    Held,
}

/// Дотянулась ли область очага на `focus` до гекса `cell`.
fn covers(sites: &SiteRules, focus: usize, blight: Blight, cell: Hex) -> bool {
    sites
        .0
        .get(focus)
        .is_some_and(|f| hex_distance(f.at, cell) <= blight.reach)
}

/// Гексы области всех очагов (§12.494): объединение кругов радиуса `reach`
/// вокруг каждого заражённого участка, **кроме гекса базы** — дальше
/// начинается сама база — и **кроме выжженных участков** (§12.323): земля там
/// чиста и защищена, и закрашенная она врала бы игроку, что зачистка не
/// удалась. Остынет — область накроет её снова, и тем же тиком `grow_blights`
/// посадит туда очаг. Отсортированы, без повторов: едут в снимок, и вид только
/// рисует их, не пересчитывая круги.
pub(crate) fn blight_area(sites: &SiteRules, blights: &Blights) -> Vec<Hex> {
    let scorched: Vec<Hex> = (0..sites.0.len())
        .filter(|&i| blights.at(i).is_none() && blights.ward_at(i) > 0)
        .map(|i| sites.0[i].at)
        .collect();
    let mut cells: Vec<Hex> = (0..sites.0.len())
        .filter_map(|i| Some((sites.0[i].at, blights.at(i)?)))
        .flat_map(|(at, b)| hex_disc(at, b.reach))
        .filter(|&c| c != sites.1 && !scorched.contains(&c))
        .collect();
    cells.sort_unstable();
    cells.dedup();
    cells
}

/// Что будет на следующем шаге и через сколько тиков.
///
/// `None` — очага нет или он не растёт вовсе (`grows: 0`): у стоячего очага
/// следующего шага не существует, и показывать таймер, который никогда не
/// дотикает, значило бы обещать событие.
///
/// Область растёт, **пока за её краем есть чистый участок** — иначе фронт
/// полз бы в пустоту вечно, а прогноз обещал бы шаг, после которого ничего не
/// меняется. Заражает расширение чистые и не выжженные участки ровно на новом
/// краю; выжженный (§12.323) область накроет, а сядет очаг на него, когда земля
/// остынет (`grow_blights`).
pub(crate) fn next_step(
    rules: &BlightRules,
    sites: &SiteRules,
    blights: &Blights,
    site: usize,
) -> Option<(Step, u64)> {
    let blight = blights.at(site)?;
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
    let from = sites.0.get(site)?.at;
    let clean = |j: usize| blights.at(j).is_none();
    let beyond =
        (0..sites.0.len()).any(|j| clean(j) && hex_distance(from, sites.0[j].at) > blight.reach);
    if !beyond {
        return Some((Step::Held, left));
    }
    let reach = blight.reach + 1;
    let hits = (0..sites.0.len())
        .filter(|&j| {
            clean(j) && blights.ward_at(j) == 0 && hex_distance(from, sites.0[j].at) == reach
        })
        .collect();
    Some((Step::Spread(reach, hits), left))
}

/// Растит очаги и раздвигает их области — единственная система модуля.
///
/// Стоит после `run_timeline` (§12.198): расписание сеет, карта растит, и
/// посеянный в этом тике очаг начинает свой счёт со следующего — как заказ,
/// заведённый `plan_craft`, получает мастера тем же тиком, но работу считает со
/// следующего.
///
/// Обход — **по индексу участка**, и это не вкус: заражение идёт вторым
/// проходом, по индексу участка, и порода берётся у первого по индексу очага,
/// чья область его накрыла. Порядок — единственное, что делает результат
/// воспроизводимым (§11).
///
/// Цепочки за один тик не бывает: у посеянного очага `age == 0` и `reach == 0`,
/// а второй проход один. Фронт идёт по шагу за круг `grows`, а не мгновенно.
pub(crate) fn grow_blights(
    rules: Res<BlightRules>,
    sites: Res<SiteRules>,
    mut blights: ResMut<Blights>,
) {
    // Выжженная земля остывает первой (§12.323): участок под областью
    // заражается в тот тик, когда счёт дошёл до нуля.
    for ward in &mut blights.1 {
        *ward = ward.saturating_sub(1);
    }
    for site in 0..blights.0.len() {
        let Some(mut blight) = blights.at(site) else {
            continue;
        };
        let Some(rule) = rules.0.get(blight.def) else {
            continue;
        };
        if rule.grows == 0 {
            continue;
        }
        // Счёт вверх, до порога и не дальше: очаг, которому некуда расти,
        // стоит на пороге, а не копит тики в пустоту. Иначе `next_step`
        // показывал бы отрицательный срок у застрявшего очага.
        blight.age = (blight.age + 1).min(rule.grows);
        if blight.age >= rule.grows {
            match next_step(&rules, &sites, &blights, site).map(|(step, _)| step) {
                Some(Step::Grow(stage)) => {
                    blight.stage = stage;
                    blight.age = 0;
                }
                Some(Step::Spread(reach, _)) => {
                    blight.reach = reach;
                    blight.age = 0;
                }
                // Дальше некуда — счётчик стоит на пороге. Появится чистый
                // участок за краем, и фронт тронется тем же тиком.
                _ => {}
            }
        }
        blights.0[site] = Some(blight);
    }
    // Заражение — то, до чего область уже дотянулась: и новый край, и
    // остывшая выжженная земля под старой областью.
    for target in 0..blights.0.len().min(sites.0.len()) {
        if blights.at(target).is_some() || blights.ward_at(target) > 0 {
            continue;
        }
        let cell = sites.0[target].at;
        let by = (0..blights.0.len()).find_map(|focus| {
            let b = blights.at(focus)?;
            covers(&sites, focus, b, cell).then_some(b.def)
        });
        if let Some(def) = by {
            blights.seed(target, def);
        }
    }
}

/// Насколько тяжелее зачистка заражённого участка (§12.198).
///
/// Прибавка к сложности заказа, а не множитель: множитель на `danger: 0`
/// не значил бы ничего — а «уборка мусора, но заражённая» обязана быть тяжелее
/// уборки мусора. Общее правило нулей при этом цело: `danger: 0` у **породы**
/// выключает лестницу.
pub(crate) fn stage_danger(rules: &BlightRules, blight: Option<Blight>) -> i32 {
    match blight {
        Some(b) => rules.0.get(b.def).map_or(0, |r| r.danger * b.stage),
        None => 0,
    }
}

/// Открыт ли заказ по своему месту (§12.198): участок, на котором он стоит,
/// не заражён.
///
/// Заказ **без места** не закрывается никогда: вылазка за своим идёт за котом,
/// а не в точку, и запирать её картой значило бы сделать плен необратимым
/// (§12.40).
pub(crate) fn site_is_clear(blights: &Blights, site: Option<usize>) -> bool {
    match site {
        Some(s) => blights.at(s).is_none(),
        None => true,
    }
}

/// Участки, на которых стоит этот заказ на зачистку, — от самого запущенного к
/// самому свежему, при равной ступени по порядку участков.
///
/// Порядок здесь не украшение: по нему правило автовылазки выбирает цель
/// (§12.198), а панель показывает список. Считается **одним выражением** на
/// обоих, иначе правило ушло бы не туда, куда показала карта (инвариант 14).
pub(crate) fn targets_of(rules: &MissionRules, blights: &Blights, def: usize) -> Vec<usize> {
    let Some(cleanses) = rules.0.get(def).and_then(|m| m.cleanses) else {
        return Vec::new();
    };
    let mut found: Vec<(i32, usize)> = blights
        .0
        .iter()
        .enumerate()
        .filter_map(|(site, slot)| match slot {
            Some(b) if b.def == cleanses => Some((-b.stage, site)),
            _ => None,
        })
        .collect();
    found.sort_unstable();
    found.into_iter().map(|(_, site)| site).collect()
}

/// Куда пойдёт заявка: названный игроком участок, а если он не назван — место
/// самого заказа (§12.198).
///
/// Одно выражение на заявку игрока, на правило автовылазки и на прогноз в
/// панели: «куда идёт этот отряд» обязано отвечаться одинаково всем троим.
/// `site < 0` в команде значит «не назван» — заказ на зачистку в этом случае
/// сам берёт самый запущенный очаг, обычный заказ идёт к себе домой.
pub(crate) fn aim_of(
    rules: &MissionRules,
    blights: &Blights,
    def: usize,
    asked: Option<usize>,
) -> Option<usize> {
    let rule = rules.0.get(def)?;
    if rule.cleanses.is_none() {
        return rule.site;
    }
    let targets = targets_of(rules, blights, def);
    match asked {
        Some(site) if targets.contains(&site) => Some(site),
        Some(_) => None,
        None => targets.first().copied(),
    }
}

/// Насколько тяжелее будет **этому заказу** там, куда он пойдёт (§12.198).
///
/// Одно выражение на три вызывающих: возвращение отряда (`run_missions`),
/// прогноз узла в штабе и снимок. Разойдись они — панель обещала бы сложность
/// свежего очага, а отряд встретил бы запущенный (инвариант 14).
///
/// У идущей вылазки цель **заморожена** (`Mission::site`), а ступень берётся
/// свежая: отряд встретит то, что успело вырасти, пока он шёл, — в этом и
/// состоит цена промедления.
pub(crate) fn aim_danger(
    missions: &MissionRules,
    rules: &BlightRules,
    blights: &Blights,
    def: usize,
    asked: Option<usize>,
) -> i32 {
    let site = aim_of(missions, blights, def, asked);
    stage_danger(rules, site.and_then(|s| blights.at(s)))
}
