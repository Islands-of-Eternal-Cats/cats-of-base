//! Рулсет (YAML) — data-driven контент в стиле OpenXcom Extended.
//!
//! Порядок записей `tiles:` — это индекс палитры: он уходит в рендер, приходит
//! обратно в командах постройки и лежит в клетках карты. Переставить записи в
//! рулсете = переназначить смысл всех уже записанных индексов.
//!
//! Здесь — сам `Ruleset`, записи разделов — по темам в `ruleset/`. Наружу всё отдаётся
//! отсюда: соседи берут `crate::ruleset::*` (§12.645).

use crate::components::PaceRules;
use serde::Deserialize;

mod build;
mod cats;
mod goods;
mod load;
mod market;
mod meters;
mod outer;
mod raids;
mod story;
mod work;

pub(crate) use build::*;
pub(crate) use cats::*;
pub(crate) use goods::*;
pub(crate) use market::*;
pub(crate) use meters::*;
pub(crate) use outer::*;
pub(crate) use raids::*;
pub(crate) use story::*;
pub(crate) use work::*;

#[derive(Debug, Deserialize)]
pub(crate) struct Ruleset {
    /// Какие аддоны вписаны в этот текст (§12.639). В `core.yaml` раздела нет: его
    /// ставит склейка (`addons::merge`), и отсюда набор берёт сохранение.
    #[serde(default)]
    pub(crate) addons: Vec<String>,
    pub(crate) grid: GridDef,
    #[serde(default)]
    pub(crate) items: Vec<ItemDef>,
    #[serde(default)]
    pub(crate) tiles: Vec<TileDef>,
    #[serde(default)]
    pub(crate) structures: Vec<StructureDef>,
    #[serde(default)]
    pub(crate) build: Vec<BuildRect>,
    #[serde(default)]
    pub(crate) stock: Vec<StockDef>,
    #[serde(default)]
    pub(crate) units: Vec<UnitDef>,
    #[serde(default)]
    pub(crate) skills: Vec<SkillDef>,
    #[serde(default)]
    pub(crate) stats: Vec<StatDef>,
    #[serde(default)]
    pub(crate) perks: Vec<PerkDef>,
    #[serde(default)]
    pub(crate) factions: Vec<FactionDef>,
    #[serde(default)]
    pub(crate) missions: Vec<MissionDef>,
    /// Возможности отряда (§12.260): что отряд **умеет в поле**, потому что
    /// кто-то в нём несёт нужную вещь. Дают их предметы (`grants`), требуют —
    /// заказы (`abilities`) и добыча (`collected`). Пусто = возможностей в
    /// рулсете нет, и так живут все синтетические схемы.
    #[serde(default)]
    pub(crate) abilities: Vec<AbilityDef>,
    /// Где на карте стоит база и сколько тиков стоит единица карты (§12.292).
    #[serde(default)]
    pub(crate) outskirts: OutskirtsDef,
    /// Где кончается пролог (§12.501): заказ, после выполнения которого идут
    /// часы испытания и по которому автопилот «обжитой базы» отдаёт партию
    /// игроку. Пусто — пролога нет.
    #[serde(default)]
    pub(crate) prologue: PrologueDef,
    /// Участки внешнего мира — граф мест, на которых стоят заказы и растут
    /// очаги (§12.198). Пусто = карты нет вовсе: заказы живут списком, как жили
    /// до §12.198, и все синтетические схемы остаются в этом состоянии.
    #[serde(default)]
    pub(crate) sites: Vec<SiteDef>,
    /// Породы очагов: что именно растёт на участках и по каким правилам
    /// (§12.198). Пусто = мир сам ничего не порождает.
    #[serde(default)]
    pub(crate) blights: Vec<BlightDef>,
    /// Свои шкалы кота (§12.634): мана и подобные. Пусто = только бодрость, сытость и
    /// здоровье.
    #[serde(default)]
    pub(crate) meters: Vec<MeterDef>,
    /// Действия на месте (§12.640): медитация. Пусто = только те, что даёт `fills` тайла.
    #[serde(default)]
    pub(crate) actions: Vec<ActionDef>,
    /// Как шкалы меняются сами (§12.640), сверх того, что умеет игра.
    #[serde(default)]
    pub(crate) drifts: Vec<DriftDef>,
    /// Виды мест на карте штаба (§12.631): логова, жилы. Пусто = мест нет.
    #[serde(default)]
    pub(crate) places: Vec<PlaceDef>,
    #[serde(default)]
    pub(crate) recruits: Vec<RecruitDef>,
    #[serde(default)]
    pub(crate) research: Vec<ResearchDef>,
    #[serde(default)]
    pub(crate) recipes: Vec<RecipeDef>,
    #[serde(default)]
    pub(crate) timeline: Vec<EventDef>,
    #[serde(default)]
    pub(crate) goals: Vec<GoalDef>,
    /// Какая технология открывает какое правило игрока (§12.93). Пусто — правило
    /// доступно с первого тика.
    #[serde(default)]
    pub(crate) automation: AutomationDef,
    /// Сколько лома кот уносит за одну ходку. Ноль = без предела (правило
    /// выключено), как `cost: 0` у тайла. Перк «Носильщик» удваивает (§12.17).
    #[serde(default)]
    pub(crate) carry: i32,
    /// Верхние границы слов об остатке места, по возрастанию (`UnitRules::amount`,
    /// §12.698). Пусто — слово одно.
    #[serde(default)]
    pub(crate) amounts: Vec<i32>,
    /// Сколько тиков в сутках (§12.4, §12.46) — **подача, а не механика**.
    /// Ядро о календаре не знает и ни одна система это число не читает: оно
    /// уходит в `meta` и разворачивается в «день 12» на стороне вида. Второй
    /// сущности времени не заводится (§12.28), тик остаётся единственными
    /// часами мира. Ноль = календаря нет, вид покажет сырой тик.
    #[serde(default)]
    pub(crate) day: u64,
    /// Сколько тиков новость об открытии считается новостью (§12.120) — **подача,
    /// а не механика**, ровно как `day`. Ядро ленту не гасит и это число не
    /// читает: оно уходит в `meta`, а вид по нему решает, когда убрать тикер.
    /// Меряется в тиках намеренно — на паузе мир стоит, значит и стопка стоит, и
    /// игрок разбирает её неспеша. Ноль = новости не гаснут сами, только вручную.
    #[serde(default)]
    pub(crate) news: u64,
    #[serde(default)]
    pub(crate) energy: EnergyDef,
    #[serde(default)]
    pub(crate) food: FoodDef,
    /// Темп игры (§12.703): скорость работы, шага, опыта.
    #[serde(default)]
    pub(crate) pace: PaceRules,
    #[serde(default)]
    pub(crate) health: HealthDef,
}
