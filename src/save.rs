//! Сохранение партии: полный снимок мира (§12.45).
//!
//! Сохраняется **то, что изменилось с начала партии**; правила не сохраняются,
//! потому что они и есть рулсет — их целиком пересобирает `Sim::new`. Отсюда
//! ровно две части снимка: тайловая карта плюс ресурсы состояния, и компоненты
//! на сущностях.
//!
//! Формат привязан к рулсету **отпечатком** (`fingerprint`): индексы палитр
//! (тайлы, предметы, навыки, фракции, миссии, рецепты, темы) лежат в снимке
//! числами, а имена — только в YAML, поэтому правка рулсета молча меняет смысл
//! старого снимка. Несовпадение = отказ грузить, а не «поехавший» мир.
//!
//! Систем модуль не заводит: сохранение не происходит каждый тик, у него нет
//! ни сущности-владельца, ни расписания — только данные и арифметика в момент
//! события. Это то же исключение из «фича = данные + система», что у
//! шкал-ворот (§12.43).
//!
//! # Чем держится полнота
//!
//! Главный риск формата: новый компонент не попадёт в снимок, и мир после
//! загрузки будет тихо другим. Это природа пропущенного `Without<…>`
//! (инвариант 7), но там хотя бы ломается поведение, а тут не ломается ничего.
//! Поэтому у снимка есть сторож — `every_component_is_either_saved_or_skipped`:
//! он сверяет реестр `bevy_ecs` (компоненты и ресурсы лежат в нём вместе) с
//! двумя списками ниже. Тип, не попавший ни в один, роняет тест.
//!
//! Списки — единственное место, где перечислено «что вообще есть в мире»;
//! обновлять их вместе с `components.rs`, а не вместо.

use std::collections::{BTreeMap, HashMap};

use bevy_ecs::prelude::*;
use bevy_ecs::resource::IsResource;
use serde::{Deserialize, Serialize};

use crate::components::*;
use crate::hex::Hex;
use crate::map::BaseMap;

/// Версия формата снимка. Растёт, когда старый файл перестаёт читаться новым
/// кодом; несовпадение — отказ грузить, а не попытка догадаться.
///
/// # ⚠️ Поднимать руками, напомнит сторож
///
/// **Меняешь любой DTO ниже — подними число.** Разбор снисходителен: у
/// `EntityDto` на каждом поле `#[serde(default)]` (у кота нет чертежа, у кучи
/// нет бодрости), а лишние поля serde игнорирует. Значит **снимок с
/// разъехавшейся схемой загрузился бы молча**: переименуй `energy` — и коты
/// приедут без бодрости вовсе, то есть не устанут никогда.
///
/// Держит это `the_save_shape_matches_its_format` (§12.604): отпечаток формы
/// записан в `SHAPE`, и правка DTO без правки `SHAPE` роняет тест.
pub(crate) const FORMAT: u32 = 73;

/// Форма снимка, снятая с исходников: `FORMAT` и отпечаток всех типов, которые
/// он тянет за собой. Новое число называет сам упавший сторож.
#[cfg(test)]
pub(crate) const SHAPE: (u32, u64) = (73, 0xc551_31e0_06f7_2da6);

/// Метка сборки ядра (§12.467): `src:<хеш исходников> git:<коммит>[+dirty]`,
/// её считает `build.rs`. В снимок пишется ради разбора присланного сейва —
/// по ней видно, на каком коде он снят. Загрузку она **не проверяет**: снимок
/// от другой сборки того же формата и рулсета законен.
pub(crate) const BUILD: &str = env!("SP_BUILD");

/// Что уходит в снимок. Порядок — как в `components.rs`: сперва компоненты,
/// потом ресурсы состояния.
///
/// Список — оснастка сторожа, а не рабочие данные: `capture` и `restore`
/// перечисляют компоненты кодом, и в боевую сборку он не едет.
#[cfg(test)]
pub(crate) const SAVED: &[&str] = &[
    // Кот и его тело.
    "Position",
    "Renderable",
    "UnitId",
    "Path",
    "Stride",
    "Carry",
    "Energy",
    "Fed",
    "Health",
    "Skills",
    "Stats",
    // След последнего начисления опыта (§12.17). Идёт в снимок, а не в
    // `SKIPPED` вслед за `Worked`: партия открывается на паузе (§12.45), и без
    // него панель кота осталась бы без строки навыка до первого тика, которого
    // может не быть долго.
    "Trained",
    // Личное дело (§12.N): наём, вылазки, раны, плен, доученные домены. Забудь
    // его — и загруженная партия объявит всех котов новобранцами без прошлого,
    // причём молча: пустое дело от настоящего не отличить.
    "Record",
    "Perks",
    "Gear",
    "Carrying",
    // Двенадцать задач общего слоя плюс приказ игрока и приписка к узлу.
    "Order",
    "Assignment",
    "Haul",
    "Rest",
    "Study",
    "Researching",
    "Crafting",
    "Equipping",
    "Eating",
    "Healing",
    "Treating",
    "Squad",
    "OnDuty",
    // Приписка к узлу — конфигурация, а не задача (§12.60), но состояние мира:
    // без неё загруженная партия забыла бы, кого игрок посадил на связь.
    "Posted",
    // Снятие с дежурства связиста (§12.468) — той же природы: без неё
    // загруженная партия вернула бы в пул связи того, кого игрок из него вывел.
    "Role",
    // Состав отряда на узле (§12.61) — той же природы: конфигурация, но
    // состояние мира. Без неё загруженная партия распустила бы все отряды.
    "Enlisted",
    "Outfit",
    // Рюкзак (§12.499): приписка и содержимое — та же пара, что `Outfit` и `Gear`.
    "Kit",
    "Pack",
    // Приписка к парте (§12.84) — третья конфигурация того же рода: без неё
    // загруженная партия забыла бы, кого игрок отправил учиться, и ученик,
    // спавший в момент сохранения, за парту больше не вернулся бы.
    "Enrolled",
    // Правило «учёба в простое» (§12.314) — конфигурация игрока на коте.
    "SelfStudy",
    // Состояния кота, которые не задачи.
    "Away",
    "Captive",
    // Объекты мира: разметка работы, кучи и сделки.
    "Blueprint",
    "Structure",
    "Stack",
    "ToStore",
    "Research",
    "Craft",
    "Deal",
    "Mission",
    // Вещи (§12.317): сущность, место и параметры штуки.
    "Thing",
    "Place",
    "Wear",
    "Charges",
    // Ресурсы состояния. Карта живёт в `map.rs`, остальные — в `components.rs`.
    "BaseMap",
    "SimTime",
    "AutoTidy",
    "AutoRest",
    // Пороги автопроизводства — правило игрока, а не правило рулсета (§12.65):
    // без них загруженная партия забыла бы, что база держит запас деталей.
    "Stocking",
    // Автовылазки — то же правило игрока, только про узел связи (§12.67).
    "AutoRaids",
    // Отряды (§12.469): имя и номер — решения игрока, состав держат коты.
    "Teams",
    // Автопродажа излишков — третье правило того же рода (§12.87). Забыть его
    // тише всех: партия грузится, база копит лом, и не происходит ничего.
    "Selling",
    // Наборы ящиков — четвёртое (§12.195). Забыть его ещё тише: ящики остаются
    // на карте и продолжают работать, только принимают снова всё, и разложенная
    // игроком база молча перемешивается за десяток тиков.
    "Bins",
    // Очаги на карте (§12.198) — состояние мира, а не правило: рулсет знает
    // только стартовый посев. Забыть его тише всех: загруженная партия
    // встретила бы игрока чистой картой вместо кольца пожаров.
    "Blights",
    // Логова рейдеров (§12.552) — той же природы: рулсет знает только первое.
    "Lairs",
    // Сид партии (§12.619): без него загруженная партия увидела бы другое будущее.
    "Seed",
    // Жилы на карте (§12.620): что лежит и какой по счёту будет следующая.
    "Veins",
    // Закладки игрока в окне «Склад» (§12.100). Не правила — сами по себе они
    // ничего не делают, — но состояние партии: игрок решил, что держать на
    // виду, и после загрузки это решение обязано быть на месте. Держать их в JS
    // уже пробовали с «Убирать сам», и зеркало врало (§12.96).
    "Favorites",
    "Tickers",
    // Скрытые строки «Ресурсов» (§12.418) — та же закладка игрока.
    "Hidden",
    "Fame",
    "Money",
    // Отметки по условиям связки (§12.159): с какого тика держится каждое.
    // Не журнал и не правило — состояние мира, и без него поздравление
    // соврало бы датами.
    "GoalHolds",
    "Standing",
    "Techs",
    // Что база уже видела своими глазами (§12.131). Без этого загруженная
    // партия спрятала бы строки склада, которые игрок уже читал, — то есть
    // забыла бы половину своей истории тише, чем любой другой пропуск.
    "Seen",
    // Заказы, открытые хоть раз (§12.246): без этого загруженная партия
    // спрятала бы в строку «нужна репутация» заказ, который игрок уже видел.
    "RaidsMet",
    // Разведанные участки (§12.320): без этого загруженная партия снова
    // спрятала бы участок, чьи заказы с тех пор закрылись.
    "SitesMet",
    "RecruitsMet",
    // До какого уровня дорастали коты базы (§12.257): без этого загруженная
    // партия закрыла бы парту, если учёный сейчас в плену.
    "Mastery",
    // До каких тайлов кот хоть раз мог дойти (§12.376): без этого загруженная
    // партия убрала бы шлюз из палитры, если путь к руине с тех пор перекрыт.
    "Reached",
    // Разбирали ли завал хоть раз (§12.449): без этого загруженная партия
    // снова спрятала бы инструмент «Расчистить».
    "RubbleMet",
    // Режим партии (§12.465): без него загруженное испытание стало бы
    // свободной игрой или наоборот.
    "GameMode",
    // Конец пролога (§12.501): без него у загруженного испытания часы
    // встали бы заново — или пошли бы с нулевого тика.
    "PrologueEnd",
    "Chronicle",
    "Goals",
    "Raids",
    // Сколько раз выполнен каждый заказ (§12.349): по нему истощаются
    // окрестности, и без него загруженная партия снова нашла бы их полными.
    "RaidTally",
    // Сколько вынесли с мест, которые разбирают по кускам (§12.546).
    "Reserves",
    "Crafted",
    "Earned",
    // Лента новостей (§12.120). В снимке она ради **базовой линии**: без неё
    // загруженная партия объявила бы новостью всё, что у базы и так открыто, —
    // и стопка тикеров встретила бы игрока на первом же тике.
    "News",
    "Trace",
];

/// Что в снимок не уходит — и почему. Причина обязательна: список без причин
/// через полгода неотличим от списка забытого. Как и `SAVED` — оснастка
/// сторожа.
#[cfg(test)]
pub(crate) const SKIPPED: &[(&str, &str)] = &[
    (
        "Worked",
        "живёт внутри одного тика: вешает система работы, снимает `train_skills` \
         в конце цепочки — между тиками его не существует (§12.17)",
    ),
    // Ниже — ресурсы-правила: разобранный YAML. Сохранять их значит завести
    // второй источник правды рядом с рулсетом, который к тому же разойдётся с
    // ним при первой же правке контента.
    ("SkillRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("StatRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("TileRules", "правила: пересобирает `Sim::new` из рулсета"),
    (
        "StructureRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    ("ItemRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("PerkRules", "правила: пересобирает `Sim::new` из рулсета"),
    (
        "AbilityRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    (
        "MissionRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    ("FoundRules", "правила: пересобирает `Sim::new` из рулсета"),
    (
        "FactionRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    (
        "ResearchRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    ("CraftRules", "правила: пересобирает `Sim::new` из рулсета"),
    (
        "TimelineRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    ("SiteRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("FieldRules", "правила: пересобирает `Sim::new` из рулсета"),
    (
        "BlightRules",
        "правила: пересобирает `Sim::new` из рулсета — как растёт очаг, знает          контент, а где он сидит сейчас, помнит `Blights` (§12.198)",
    ),
    ("LairRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("VeinRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("GoalRules", "правила: пересобирает `Sim::new` из рулсета"),
    (
        "PrologueRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    (
        "AutoRules",
        "правила: пересобирает `Sim::new` из рулсета — это имена технологий, \
         открывающих автоматику (§12.93), а не состояние партии",
    ),
    (
        "RecruitRules",
        "правила: пересобирает `Sim::new` из рулсета",
    ),
    ("UnitRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("NeedRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("FoodRules", "правила: пересобирает `Sim::new` из рулсета"),
    ("HealthRules", "правила: пересобирает `Sim::new` из рулсета"),
];

/// Потолок отладочного журнала. Команд игрока за партию — сотни, а не сотни
/// тысяч, но журнал единственное, что росло бы неограниченно, поэтому предел
/// есть: старое вытесняется, «как игрок дошёл» остаётся про последнее.
pub(crate) const TRACE_MAX: usize = 5000;

// ── Файл сохранения ───────────────────────────────────────────────────────

/// Снимок партии целиком.
#[derive(Serialize, Deserialize)]
pub(crate) struct SaveFile {
    pub(crate) version: u32,
    /// Отпечаток рулсета, при котором снимок снят (`fingerprint`).
    pub(crate) ruleset: u64,
    /// Метка сборки, снявшей снимок (`BUILD`, §12.467). Пусто — снимок старше
    /// метки. Поле необязательно, поэтому `FORMAT` не двигается: форма мира та
    /// же, а метка в загрузке не участвует.
    #[serde(default)]
    pub(crate) build: String,
    pub(crate) map: MapDto,
    pub(crate) state: StateDto,
    /// Сущности в порядке возрастания их `Entity::index()`. Порядок значим:
    /// ссылки внутри — это номера в этом списке, и он же задаёт порядок,
    /// в котором сущности пересоздаются при загрузке.
    pub(crate) entities: Vec<EntityDto>,
    pub(crate) trace: Vec<TraceDto>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct MapDto {
    pub(crate) width: i32,
    pub(crate) height: i32,
    pub(crate) cells: Vec<i16>,
    pub(crate) version: u64,
    /// Журнал застройки: какие тайлы на карте когда-либо стояли (§12.220).
    ///
    /// Идёт в снимок, потому что из `cells` не выводится: снесённая
    /// лаборатория ворота парты уже открыла, а на карте её нет. Старый снимок
    /// журнала не вёз — там он собирается из самой карты, и это честная
    /// база: закрыть уже открытую ступень такая сборка не может, а вспомнить
    /// снесённое до сохранения — не может тоже.
    #[serde(default)]
    pub(crate) ever: Vec<bool>,
}

/// Ресурсы состояния — всё, что меняется по ходу партии и не выводится из
/// рулсета.
#[derive(Serialize, Deserialize)]
pub(crate) struct StateDto {
    pub(crate) tick: u64,
    pub(crate) auto_tidy: bool,
    pub(crate) auto_rest: bool,
    /// Пороги автопроизводства по индексу рецепта (§12.65).
    #[serde(default)]
    pub(crate) stocking: Vec<i32>,
    /// Отряды на автоповторе (§12.67, §12.525).
    #[serde(default)]
    pub(crate) auto_raids: Vec<AutoSquad>,
    /// Отряды (§12.469): номер, имя, стол-псевдоним. Необязательное: старый
    /// снимок отрядов не знает, и `Sim::adopt_tables` заводит их по столам.
    #[serde(default)]
    pub(crate) teams: Vec<(u32, String, Option<(i32, i32)>)>,
    #[serde(default)]
    pub(crate) teams_issued: u32,
    /// Наборы ящиков: клетка и что игрок велел в ней держать (§12.195). Пустых
    /// наборов здесь не бывает — «принимает всё» это отсутствие записи.
    #[serde(default)]
    pub(crate) bins: Vec<(i32, i32, Vec<usize>)>,
    /// Очаги на карте (§12.198, §12.495): запись на заражённый гекс —
    /// `(гекс, порода, ступень, часы, корень)`, по порядку гексов (`FORMAT` 60).
    /// Состояние мира, а не правило: рулсет знает только стартовый посев, а
    /// где очаг сидит сейчас и докуда дорос — история партии.
    ///
    /// Забыть его тише всего: карта после загрузки вычистилась бы сама собой,
    /// и партия, которую игрок оставил в кольце пожаров, встретила бы его
    /// нетронутой.
    #[serde(default)]
    pub(crate) blights: Vec<(Hex, usize, i32, u64, Hex)>,
    /// Выжженная земля (§12.323): гекс и сколько тиков ещё он не принимает
    /// заражение. `default` безопасен: пусто — ничего не выжжено.
    #[serde(default)]
    pub(crate) wards: Vec<(Hex, u64)>,
    /// Логова рейдеров, затишье и память о проходах (§12.552, `FORMAT` 70);
    /// кто раскрыл — `Lair::by` (§12.554, `FORMAT` 71).
    #[serde(default)]
    pub(crate) lairs: Lairs,
    /// Сид партии (§12.619) и жилы (§12.620). `FORMAT` 73.
    #[serde(default)]
    pub(crate) seed: u64,
    #[serde(default)]
    pub(crate) veins: Veins,
    /// Правило излишка: предмет, **куда** его девать и сколько штук база
    /// придерживает (§12.87, §12.88, §12.115).
    ///
    /// Адресат едет как `Option<фракция>`: `None` — разбор. Не число со
    /// значением-маркером (`usize::MAX`) намеренно — маркер разобрался бы у
    /// старого снимка молча и продал бы лом несуществующей стороне.
    ///
    /// Порядок полей уже менялся (было «фракция, предмет»), а теперь сменился и
    /// тип: старый снимок разобрался бы **молча и наизнанку**. Это и есть тот
    /// случай, ради которого `FORMAT` поднимают руками.
    #[serde(default)]
    pub(crate) selling: Vec<(usize, Option<usize>, i32)>,
    /// Избранные предметы: их строки стоят наверху окна «Склад» (§12.100).
    #[serde(default)]
    pub(crate) favorites: Vec<usize>,
    /// Скрытые строки окна «Ресурсы» (§12.418).
    #[serde(default)]
    pub(crate) hidden: Vec<usize>,
    /// Тикеры: предмет и сторона, с которой по нему торгуют в один клик
    /// (§12.100). Пара, а не тройка: порога у тикера нет — он не правило.
    #[serde(default)]
    pub(crate) tickers: Vec<(usize, usize)>,
    pub(crate) fame: i32,
    pub(crate) money: i32,
    pub(crate) standing: Vec<i32>,
    pub(crate) techs: Vec<String>,
    /// Что база уже видела (§12.131). Позиционно по палитре `items:`.
    ///
    /// `default` тут безопасен ровно потому, что `restore` не доверяет ему
    /// молча: пустую линию он тут же добирает по самому миру и по закладкам —
    /// иначе старый снимок спрятал бы весь склад до первого `note_seen`.
    #[serde(default)]
    pub(crate) seen: Vec<bool>,
    /// Заказы, открытые целиком хоть раз (§12.246). Позиционно по `missions:`.
    #[serde(default)]
    pub(crate) raids_met: Vec<bool>,
    /// Разведанные участки (§12.320). Позиционно по `sites:`. `default` тут
    /// безопасен по доводу `seen`: `load_from` добирает пустую линию по миру.
    #[serde(default)]
    pub(crate) sites_met: Vec<bool>,
    /// Кандидаты, открытые целиком хоть раз (§12.272). Позиционно по `recruits:`.
    #[serde(default)]
    pub(crate) recruits_met: Vec<bool>,
    /// Лучший уровень по домену, когда-либо бывший у кота базы (§12.257).
    /// Позиционно по `skills:`.
    #[serde(default)]
    pub(crate) mastery: Vec<i32>,
    /// До клеток каких тайлов кот хоть раз мог дойти (§12.376). Позиционно по
    /// `tiles:`. `FORMAT` 54.
    #[serde(default)]
    pub(crate) reached: Vec<bool>,
    /// Разбирали ли завал хоть раз (§12.449). `FORMAT` 57.
    #[serde(default)]
    pub(crate) rubble_met: bool,
    /// Режим партии (§12.465). `FORMAT` 58.
    pub(crate) mode: GameMode,
    /// Тик конца пролога (§12.501): с него идут часы испытания. `FORMAT` 63.
    #[serde(default)]
    pub(crate) prologue_end: Option<u64>,
    /// Журнал сработавших событий: `(индекс события, была ли база готова)`.
    pub(crate) chronicle: Vec<(usize, bool)>,
    /// Взятые цели: `(индекс цели, тик взятия)` (§12.58).
    #[serde(default)]
    pub(crate) goals: Vec<(usize, u64, Vec<u64>)>,
    /// Живые отметки: с какого тика держится каждое условие каждой невзятой цели
    /// (§12.159). Без них загруженная партия сказала бы в поздравлении, что всё
    /// сошлось в день загрузки.
    #[serde(default)]
    pub(crate) goal_holds: Vec<Vec<Option<u64>>>,
    /// Три журнала совершённого. Без них цель, уже взятая игроком, после
    /// загрузки открылась бы заново — а `Goals` их и так переживёт, так что
    /// расхождение было бы тихим: панель права, а условие «ещё не было».
    #[serde(default)]
    pub(crate) raids: Vec<usize>,
    /// Номера выполнений по заказам (§12.349). `FORMAT` 51.
    #[serde(default)]
    pub(crate) raid_tally: Vec<u32>,
    /// Взятое с мест с запасом (§12.546). `FORMAT` 67.
    #[serde(default)]
    pub(crate) reserves: BTreeMap<usize, Reserve>,
    #[serde(default)]
    pub(crate) crafted: Vec<usize>,
    #[serde(default)]
    pub(crate) earned: i32,
    /// Лента новостей (§12.120): базовая линия «что было открыто» и сама лента.
    /// Линия — по виду и записи палитры, в порядке `NewsKind::ALL`.
    ///
    /// ⚠️ **Новый вид новости — это подъём `FORMAT`** (так `Tile` довела его до
    /// 21 — §12.126, `Item` до 24 — §12.136, а `Rule` до 33 — §12.202): состав
    /// строк здесь позиционный, и снимок с четырьмя видами
    /// разобрался бы молча, объявив новостью всю палитру разом.
    #[serde(default)]
    pub(crate) news_open: Vec<Vec<bool>>,
    /// `(вид, запись, открылось ли, тик)`.
    #[serde(default)]
    pub(crate) news: Vec<(usize, usize, bool, u64)>,
    /// Базовая линия уже снята. Отдельным флагом, а не «`news_open` не пуст»:
    /// мир без заказов, кандидатов и тем — законный (все синтетические такие), и
    /// без флага он снимал бы линию заново каждый тик.
    #[serde(default)]
    pub(crate) news_started: bool,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct TraceDto {
    pub(crate) tick: u64,
    pub(crate) cmd: String,
}

/// Одна сущность: набор её компонентов. Пустые поля в файл не пишутся —
/// у кота нет чертежа, у кучи нет бодрости, и таких «нет» большинство.
#[derive(Serialize, Deserialize, Default)]
pub(crate) struct EntityDto {
    // Кот и его тело.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) pos: Option<(i32, i32)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sprite: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) unit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) path: Option<Vec<(i32, i32)>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    /// Шаг, который кот делает прямо сейчас (§12.140): куда, сколько тиков
    /// осталось, сколько занимает целиком. До §12.140 здесь стоял обратный
    /// отсчёт `MoveCooldown`.
    pub(crate) stride: Option<((i32, i32), u8, u8)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) carry: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) energy: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) fed: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) health: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) skills: Option<Vec<i32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) stats: Option<Vec<i32>>,
    /// Домен последнего начисления опыта и тик, когда это было (§12.17).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) trained: Option<(usize, u64)>,
    /// Личное дело (§12.N): наём, вылазки по заказам, раны, плен, доученное.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) record: Option<RecordDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) perks: Option<Vec<String>>,
    /// Надетое — предметы (§12.268). Сколько выходов осталось, знает сама вещь
    /// (`thing`, §12.317); `FORMAT` 50.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) gear: Option<Vec<usize>>,
    /// Приписка снаряжения (§12.268).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) outfit: Option<Vec<usize>>,
    /// Приписка рюкзака и его содержимое (§12.499); `FORMAT` 62.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) kit: Option<Vec<(usize, i32)>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) pack: Option<Vec<(usize, i32)>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) carrying: Option<(usize, i32)>,

    // Приказ игрока и одиннадцать задач общего слоя.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) order: Option<(i32, i32, Option<u64>)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) assignment: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) haul: Option<HaulDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) aim: Option<AimDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) rest: Option<RestDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) study: Option<StudyDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) researching: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) crafting: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) equipping: Option<(usize, u32)>,
    /// Сколько кладёт в рюкзак идущий за вещью (§12.499); ноль — надевает.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub(crate) equipping_pack: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) eating: Option<(usize, u32)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) healing: Option<HealingDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) treating: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) squad: Option<u32>,
    /// Дежурство на узле связи и приписка к нему (§12.60). Обе — клетки, а не
    /// ссылки на сущности: узел это тайл карты, и раскладывать вторым проходом
    /// тут нечего.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) on_duty: Option<(i32, i32)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) posted: Option<(i32, i32)>,
    /// Приписка временная — дежурный одолжен отряду на вылазку (§12.468).
    /// Необязательное: у старого снимка все приписки свои, и `false` — ровно
    /// это, поэтому `FORMAT` не двигается.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) lent: bool,
    /// Дежурный подхватил отряд уже в поле (§12.515). Необязательное по тому же
    /// доводу, что `lent`: в старом снимке подхвата не бывает.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) picked: bool,
    /// Специализация, выбранная игроком (§12.475): ключ `Spec::key`, `None` —
    /// не выбирал, действует умолчание. Необязательное, поэтому `FORMAT` не
    /// двигается: старый снимок её не знает, и действует умолчание.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) role: Option<String>,
    /// Бывшая отметка «снят с дежурства» (§12.468) — только читается: это
    /// выбор «без специализации» (§12.475). Пишется теперь `role`.
    #[serde(default, skip_serializing)]
    pub(crate) off_call: bool,
    /// В отряде какого узла кот числится (§12.61) — тоже клетка, а не ссылка.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) enlisted: Option<(i32, i32)>,
    /// Чему кот приписан учиться (§12.84) — домен, а не клетка: парту он
    /// выбирает сам, любую свободную.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) enrolled: Option<usize>,
    /// Чему кот учится в простое (§12.314).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) self_study: Option<Vec<usize>>,

    // Состояния кота, которые не задачи.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) away: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) captive: bool,
    /// Где держат пленного (§12.397); `None` — заказ был без участка.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) held_at: Option<usize>,

    // Объекты мира.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) blueprint: Option<BlueprintDto>,
    /// Объект-штамп (§12.160). Ссылок на сущности в нём нет: клетки объект
    /// считает сам по якорю и повороту, а чертежи его не знают — связь идёт
    /// в обратную сторону, через карту.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) structure: Option<StructureDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) stack: Option<(usize, i32)>,
    /// Пометка «на склад» — чистый флаг: носильщика она не держит (§12.48).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) to_store: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) research: Option<ResearchDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) craft: Option<CraftDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) deal: Option<DealDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) mission: Option<MissionDto>,
    /// Вещь (§12.317): предмет, место и параметры штуки.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) thing: Option<ThingDto>,
}

/// Вещь в снимке (§12.317). Место с котом или контейнером — номером сущности.
#[derive(Serialize, Deserialize)]
pub(crate) struct ThingDto {
    pub(crate) item: usize,
    pub(crate) place: PlaceDto,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) wear: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) charges: Option<i32>,
}

/// Где вещь (§12.317). Ссылки — номера сущностей в списке снимка.
#[derive(Serialize, Deserialize)]
pub(crate) enum PlaceDto {
    Floor(i32, i32),
    Paws(u32),
    Worn(u32),
    Held(u32),
    /// В рюкзаке (§12.499).
    Packed(u32),
}

/// Куда кот несёт груз. Ссылки — номера сущностей в списке снимка.
#[derive(Serialize, Deserialize)]
pub(crate) enum HaulDto {
    Site(u32),
    Sale(u32),
    Shop(u32),
    Lab(u32),
    Store(Option<u32>),
    Hand(Option<u32>, u16),
    Put(i32, i32),
}

/// Наводка носильщика: за какой кучей и за каким типом он пошёл (§12.49).
/// Куча — номер сущности, как и все ссылки снимка.
#[derive(Serialize, Deserialize)]
pub(crate) struct AimDto {
    pub(crate) pile: u32,
    pub(crate) item: usize,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct RestDto {
    pub(crate) spot: Option<(i32, i32)>,
}

/// Личное дело кота (§12.N) — целиком, поле в поле: ссылок на сущности внутри
/// нет, поэтому второй проход разбора его не касается.
#[derive(Serialize, Deserialize)]
pub(crate) struct RecordDto {
    pub(crate) joined: u64,
    pub(crate) raids: Vec<(usize, i32)>,
    pub(crate) wounds: i32,
    pub(crate) captures: i32,
    pub(crate) schooled: Vec<usize>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct StudyDto {
    pub(crate) skill: usize,
    pub(crate) spot: (i32, i32),
    /// Учитель, а не ученик (§12.258).
    #[serde(default)]
    pub(crate) teacher: bool,
    /// Сел по правилу «учёба в простое» (§12.314).
    #[serde(default)]
    pub(crate) auto: bool,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct HealingDto {
    pub(crate) spot: Option<(i32, i32)>,
    pub(crate) medic: Option<u32>,
    pub(crate) kit: i32,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct StructureDto {
    pub(crate) def: usize,
    pub(crate) anchor: (i32, i32),
    pub(crate) rot: u8,
    /// Порядок постановки (§12.284): по нему номера отрядов.
    #[serde(default)]
    pub(crate) serial: u32,
    /// Имя отряда (§12.300); пусто — отряд называется номером.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) name: String,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct BlueprintDto {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) tile: i16,
    pub(crate) progress: i32,
    pub(crate) assignee: Option<u32>,
    pub(crate) delivered: Vec<(usize, i32)>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct ResearchDto {
    pub(crate) def: usize,
    pub(crate) progress: i32,
    /// Учёные над темой (§12.163). Список, а не один: `#[serde(default)]` тут
    /// уместен — снимок формата до §12.163 разберётся в тему без исполнителей,
    /// и раздатчик посадит их заново тем же тиком. Это не то же, что `cell`
    /// ниже: там пропавшее поле молча убивало оплаченную тему.
    #[serde(default)]
    pub(crate) assignees: Vec<u32>,
    /// Ячейка лаборатории, в которой стоит тема (§12.132).
    ///
    /// ⚠️ **`#[serde(default)]` тут ставить нельзя.** Снимок формата до §12.132
    /// разобрался бы молча, положив все темы в (0, 0) — клетку, которая почти
    /// наверняка не лаборатория, — и раздатчик снёс бы их первым же тиком как
    /// «лабораторию снесли». Оплаченная тема пропадала бы без единого слова.
    /// Отсутствие `default` даёт честный отказ разбора, а `FORMAT` — причину.
    pub(crate) cell: (i32, i32),
    /// Что уже привезли на вскрытие (§12.133).
    #[serde(default)]
    pub(crate) delivered: Vec<(usize, i32)>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct CraftDto {
    pub(crate) def: usize,
    pub(crate) left: i32,
    pub(crate) progress: i32,
    /// Что уже завезли на станок (§12.102). До него здесь был `paid: bool`:
    /// материал списывался со склада мгновенно, и хранить было нечего.
    #[serde(default)]
    pub(crate) delivered: Vec<(usize, i32)>,
    pub(crate) assignee: Option<u32>,
    /// Ячейка станка, в которой стоит заказ (§12.96). Не `Option`: заказ
    /// рождается в ней и держит её до последней штуки, как сделка — ячейку
    /// поста.
    pub(crate) cell: (i32, i32),
    /// Заказ ведёт правило-порог (§12.65). Без него загруженная партия отдала бы
    /// автозаказ игроку: правило перестало бы его вести, а «Отменить» появилась
    /// бы там, где её быть не должно.
    #[serde(default)]
    pub(crate) auto: bool,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct DealDto {
    pub(crate) faction: usize,
    pub(crate) item: usize,
    pub(crate) count: i32,
    pub(crate) unit: i32,
    pub(crate) buying: bool,
    pub(crate) left: i32,
    pub(crate) delivered: i32,
    pub(crate) cell: (i32, i32),
}

#[derive(Serialize, Deserialize)]
pub(crate) struct MissionDto {
    pub(crate) def: usize,
    /// Клетка гаража: и дверь, и слот вылазки (§12.152). До §12.152 полей было
    /// два — `gate` (шлюз, подобранный автоматом, оттого `Option`) и `node`
    /// (рация, державшая слот), — и §12.152 схлопнула их в одно. Старый снимок
    /// разобрался бы **молча и наполовину**: `node` пропал бы, а `gate` приехал
    /// бы `None`, то есть отряд без двери. Это и есть тот случай, ради которого
    /// `FORMAT` поднимают руками, — поднят до 26.
    ///
    /// С §12.279 поля снова два, но другие: `node` — место брифинга, держащее
    /// слот, и `exit` — шлюз, выбранный, когда все сели. `FORMAT` поднят до 45.
    pub(crate) node: (i32, i32),
    #[serde(default)]
    pub(crate) exit: Option<(i32, i32)>,
    /// Сколько отряд уже просидел на брифинге (§12.280).
    #[serde(default)]
    pub(crate) brief: i32,
    /// Отряд за шлюзом (§12.530).
    #[serde(default)]
    pub(crate) gone: bool,
    /// Набежавшая связь (§12.60). Состояние вылазки, а не правило: без него
    /// загруженная партия теряла бы накопленный бонус.
    #[serde(default)]
    pub(crate) covered: i32,
    /// Срезанные связью тики (§12.277). Поле прибавилось — `FORMAT` 46; с
    /// §12.285 `Posted` называет стол отряда, а не рацию, — `FORMAT` 47.
    #[serde(default)]
    pub(crate) saved: i32,
    /// Замороженный на уходе срок вылазки (§12.70). Состояние, а не правило:
    /// он посчитан по числу дошедших лап, и из рулсета его уже не вывести.
    #[serde(default)]
    pub(crate) span: i32,
    /// Куда отряд ушёл — индекс участка (§12.198). Состояние, а не правило:
    /// цель заморожена в момент заявки, и из рулсета её не вывести — заказ на
    /// зачистку ходит по очагам, а не стоит на месте.
    #[serde(default)]
    pub(crate) site: Option<usize>,
    /// Гекс-цель зачистки (§12.495), заморожен в заявке.
    #[serde(default)]
    pub(crate) spot: Option<Hex>,
    /// Ступень логова (§12.552): после победы его на карте уже нет.
    #[serde(default)]
    pub(crate) rank: i32,
    /// Исход, посчитанный на конце работы (§12.244): доля и провал. Состояние,
    /// а не правило: без него загруженный на дороге домой отряд посчитал бы
    /// исход второй раз — с очагом, известностью и ранами. Поднят `FORMAT`
    /// до 35: у старого снимка отряд в поле приехал бы с `None` и сделал ровно
    /// это.
    #[serde(default)]
    pub(crate) verdict: Option<(i32, bool)>,
    /// Дорога и прибор сбора, замороженные на уходе (§12.256). Состояние, а не
    /// правило: посчитаны по составу, из рулсета их не вывести. Поднят `FORMAT`
    /// до 37: у старого снимка отряд в поле приехал бы с нулевой дорогой, то
    /// есть сразу «работают», и без образцов.
    #[serde(default)]
    pub(crate) cut: i32,
    #[serde(default)]
    pub(crate) toll: i32,
    /// Возможности ушедшего отряда (§12.260), маской.
    #[serde(default)]
    pub(crate) abilities: u64,
    /// Доля сбора образцов (§12.264); `FORMAT` 42.
    #[serde(default)]
    pub(crate) gather: i32,
    /// Одиночка (§12.349). `FORMAT` 51.
    #[serde(default)]
    pub(crate) solo: bool,
    /// Присоединённые столы (§12.364). `FORMAT` 52.
    #[serde(default)]
    pub(crate) joined: Vec<(i32, i32)>,
    /// Остаток группы вторым отрядом (§12.616). Необязательное: у старого
    /// снимка таких вылазок нет, поэтому `FORMAT` не двигается.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) part: Option<((i32, i32), u32)>,
    /// Ведущий отряд (§12.469); у старого снимка — нет, и `adopt_tables`
    /// узнает его по столу.
    #[serde(default)]
    pub(crate) crew: Option<(i32, i32)>,
    /// Кто работает на заказе (§12.522). `FORMAT` 64.
    #[serde(default)]
    pub(crate) workers: Vec<String>,
    /// Уже снятые бодрость и здоровье (§12.369). `FORMAT` 53.
    #[serde(default)]
    pub(crate) drained: i32,
    #[serde(default)]
    pub(crate) harmed: i32,
    /// Уже начисленная за работу известность (§12.547). `FORMAT` 68.
    #[serde(default)]
    pub(crate) fame: i32,
    /// Уже собранное на заказе (§12.548). `FORMAT` 69.
    #[serde(default)]
    pub(crate) got: Vec<(usize, i32)>,
    /// Отряд снаружи (§12.498); с `FORMAT` 66 — у каждой вылазки (§12.530).
    #[serde(default)]
    pub(crate) field: FieldDto,
}

/// Отряд снаружи как фигура на карте (§12.498) — `Field` один в один.
#[derive(Serialize, Deserialize, Default)]
pub(crate) struct FieldDto {
    pub(crate) at: Hex,
    #[serde(default)]
    pub(crate) route: Vec<Hex>,
    #[serde(default)]
    pub(crate) step: i32,
    /// Сколько последних гексов ведут караван (§12.602). `FORMAT` 72.
    #[serde(default)]
    pub(crate) led: usize,
    /// `stand` · `work` · `home` — тег, как в снимке.
    #[serde(default)]
    pub(crate) goal: String,
    /// Подход к месту заказа и приказ «выполни и вернись» (§12.530).
    #[serde(default)]
    pub(crate) spur: i32,
    #[serde(default)]
    pub(crate) off: i32,
    #[serde(default)]
    pub(crate) back: bool,
    #[serde(default)]
    pub(crate) work: i32,
    #[serde(default)]
    pub(crate) work_span: i32,
    #[serde(default)]
    pub(crate) carried: Vec<(usize, i32)>,
    #[serde(default)]
    pub(crate) rescued: bool,
    #[serde(default)]
    pub(crate) turned: bool,
    /// Привал (§12.499).
    #[serde(default)]
    pub(crate) camp: bool,
}

// ── Снять снимок ──────────────────────────────────────────────────────────

/// Собрать снимок мира.
///
/// Сущности обходятся **в порядке `Entity::index()`**, а не в порядке архетипов:
/// обход ECS зависит от истории вставок, а файл обязан получаться один и тот же
/// (§11). Этот же порядок задаёт номера ссылок и порядок пересоздания при
/// загрузке. Сущности ресурсов (`IsResource`, bevy_ecs 0.19) в обход не идут:
/// ресурсы едут в снимке своими полями, а номера остаются плотными, как прежде.
pub(crate) fn capture(world: &World, ruleset: u64) -> SaveFile {
    let mut ids: Vec<Entity> = world
        .try_query_filtered::<Entity, Without<IsResource>>()
        .expect("`IsResource` регистрирует сам `World`")
        .iter(world)
        .collect();
    ids.sort_by_key(|e| e.index());
    let number: HashMap<Entity, u32> = ids
        .iter()
        .enumerate()
        .map(|(i, &e)| (e, i as u32))
        .collect();
    let at = |e: Entity| number.get(&e).copied();

    let map = world.resource::<BaseMap>();
    let chronicle = world.resource::<Chronicle>();

    let entities = ids
        .iter()
        .map(|&id| {
            let e = world.entity(id);
            EntityDto {
                pos: e.get::<Position>().map(|p| (p.x, p.y)),
                sprite: e.get::<Renderable>().map(|r| r.sprite.clone()),
                unit: e.get::<UnitId>().map(|u| u.0.clone()),
                path: e.get::<Path>().map(|p| p.steps.clone()),
                stride: e.get::<Stride>().map(|s| (s.to, s.left, s.span)),
                carry: e.get::<Carry>().map(|c| c.0),
                energy: e.get::<Energy>().map(|c| c.0),
                fed: e.get::<Fed>().map(|c| c.0),
                health: e.get::<Health>().map(|c| c.0),
                skills: e.get::<Skills>().map(|s| s.xp.clone()),
                stats: e.get::<Stats>().map(|s| s.0.clone()),
                perks: e.get::<Perks>().map(|p| p.0.clone()),
                gear: e.get::<Gear>().map(|g| g.0.clone()),
                outfit: e.get::<Outfit>().map(|o| o.0.clone()),
                kit: e.get::<Kit>().map(|k| k.0.clone()),
                pack: e.get::<Pack>().map(|p| p.0.clone()),
                carrying: e.get::<Carrying>().map(|c| (c.item, c.count)),

                order: e.get::<Order>().map(|o| (o.x, o.y, o.tried_version)),
                assignment: e.get::<Assignment>().and_then(|a| at(a.0)),
                haul: e.get::<Haul>().map(|h| match h.to {
                    HaulTo::Site(t) => HaulDto::Site(at(t).unwrap_or(u32::MAX)),
                    HaulTo::Sale(t) => HaulDto::Sale(at(t).unwrap_or(u32::MAX)),
                    HaulTo::Shop(t) => HaulDto::Shop(at(t).unwrap_or(u32::MAX)),
                    HaulTo::Lab(t) => HaulDto::Lab(at(t).unwrap_or(u32::MAX)),
                    HaulTo::Store(t) => HaulDto::Store(t.and_then(at)),
                    HaulTo::Hand(t, wait) => HaulDto::Hand(t.and_then(at), wait),
                    HaulTo::Put(x, y) => HaulDto::Put(x, y),
                }),
                aim: e
                    .get::<Haul>()
                    .and_then(|h| h.aim)
                    .and_then(|a| at(a.pile).map(|pile| AimDto { pile, item: a.item })),
                rest: e.get::<Rest>().map(|r| RestDto { spot: r.spot }),
                study: e.get::<Study>().map(|s| StudyDto {
                    skill: s.skill,
                    spot: s.spot,
                    teacher: s.teacher,
                    auto: s.auto,
                }),
                researching: e.get::<Researching>().and_then(|r| at(r.0)),
                crafting: e.get::<Crafting>().and_then(|c| at(c.0)),
                equipping: e
                    .get::<Equipping>()
                    .map(|q| (q.item, at(q.pile).unwrap_or(u32::MAX))),
                equipping_pack: e.get::<Equipping>().map_or(0, |q| q.pack),
                eating: e
                    .get::<Eating>()
                    .map(|q| (q.item, at(q.pile).unwrap_or(u32::MAX))),
                healing: e.get::<Healing>().map(|h| HealingDto {
                    spot: h.spot,
                    medic: h.medic.and_then(at),
                    kit: h.kit,
                }),
                treating: e.get::<Treating>().and_then(|t| at(t.0)),
                squad: e.get::<Squad>().and_then(|s| at(s.0)),
                on_duty: e.get::<OnDuty>().map(|d| d.spot),
                posted: e.get::<Posted>().map(|p| p.spot),
                lent: e.get::<Posted>().is_some_and(|p| p.lent),
                picked: e.get::<Posted>().is_some_and(|p| p.picked),
                role: e.get::<Role>().map(|r| r.0.key().to_string()),
                off_call: false,
                enlisted: e.get::<Enlisted>().map(|c| c.spot),
                enrolled: e.get::<Enrolled>().map(|c| c.skill),
                self_study: e.get::<SelfStudy>().map(|s| s.0.clone()),
                trained: e.get::<Trained>().map(|t| (t.skill, t.at)),
                record: e.get::<Record>().map(|r| RecordDto {
                    joined: r.joined,
                    raids: r.raids.clone(),
                    wounds: r.wounds,
                    captures: r.captures,
                    schooled: r.schooled.clone(),
                }),

                away: e.contains::<Away>(),
                captive: e.contains::<Captive>(),
                held_at: e.get::<Captive>().and_then(|c| c.site),

                blueprint: e.get::<Blueprint>().map(|b| BlueprintDto {
                    x: b.x,
                    y: b.y,
                    tile: b.tile,
                    progress: b.progress,
                    assignee: b.assignee.and_then(at),
                    delivered: b.delivered.clone(),
                }),
                structure: e.get::<Structure>().map(|s| StructureDto {
                    def: s.def,
                    anchor: s.anchor,
                    rot: s.rot,
                    serial: s.serial,
                    name: s.name.clone(),
                }),
                stack: e.get::<Stack>().map(|s| (s.item, s.count)),
                to_store: e.contains::<ToStore>(),
                research: e.get::<Research>().map(|r| ResearchDto {
                    def: r.def,
                    progress: r.progress,
                    assignees: r.assignees.iter().filter_map(|&e| at(e)).collect(),
                    cell: r.cell,
                    delivered: r.delivered.clone(),
                }),
                craft: e.get::<Craft>().map(|c| CraftDto {
                    def: c.def,
                    left: c.left,
                    progress: c.progress,
                    delivered: c.delivered.clone(),
                    assignee: c.assignee.and_then(at),
                    cell: c.cell,
                    auto: c.auto,
                }),
                deal: e.get::<Deal>().map(|d| DealDto {
                    faction: d.faction,
                    item: d.item,
                    count: d.count,
                    unit: d.unit,
                    buying: d.buying,
                    left: d.left,
                    delivered: d.delivered,
                    cell: d.cell,
                }),
                mission: e.get::<Mission>().map(|m| MissionDto {
                    def: m.def,
                    node: m.node,
                    exit: m.exit,
                    brief: m.brief,
                    gone: m.gone,
                    span: m.span,
                    covered: m.covered,
                    saved: m.saved,
                    verdict: m.verdict.map(|v| (v.share, v.failed)),
                    site: m.site,
                    spot: m.spot,
                    rank: m.rank,
                    cut: m.cut,
                    toll: m.toll,
                    abilities: m.abilities,
                    gather: m.gather,
                    solo: m.solo,
                    joined: m.joined.clone(),
                    part: m.part,
                    crew: m.crew,
                    workers: m.workers.clone(),
                    drained: m.drained,
                    harmed: m.harmed,
                    fame: m.fame,
                    got: m.got.clone(),
                    field: FieldDto {
                        at: m.field.at,
                        route: m.field.route.clone(),
                        step: m.field.step,
                        led: m.field.led,
                        spur: m.field.spur,
                        off: m.field.off,
                        back: m.field.back,
                        goal: m.field.goal.tag().to_string(),
                        work: m.field.work,
                        work_span: m.field.work_span,
                        carried: m.field.carried.clone(),
                        rescued: m.field.rescued,
                        turned: m.field.turned,
                        camp: m.field.camp,
                    },
                }),
                thing: match (e.get::<Thing>(), e.get::<Place>()) {
                    (Some(t), Some(p)) => {
                        let place = match *p {
                            Place::Floor(x, y) => Some(PlaceDto::Floor(x, y)),
                            Place::Paws(c) => at(c).map(PlaceDto::Paws),
                            Place::Worn(c) => at(c).map(PlaceDto::Worn),
                            Place::Held(c) => at(c).map(PlaceDto::Held),
                            Place::Packed(c) => at(c).map(PlaceDto::Packed),
                        };
                        place.map(|place| ThingDto {
                            item: t.item,
                            place,
                            wear: e.get::<Wear>().map(|w| w.0),
                            charges: e.get::<Charges>().map(|c| c.0),
                        })
                    }
                    _ => None,
                },
            }
        })
        .collect();

    SaveFile {
        version: FORMAT,
        ruleset,
        build: BUILD.to_string(),
        map: MapDto {
            width: map.width,
            height: map.height,
            cells: map.cells.clone(),
            version: map.version,
            ever: map.ever.clone(),
        },
        state: StateDto {
            tick: world.resource::<SimTime>().tick,
            auto_tidy: world.resource::<AutoTidy>().0,
            auto_rest: world.resource::<AutoRest>().0,
            stocking: world.resource::<Stocking>().0.clone(),
            auto_raids: world.resource::<AutoRaids>().0.clone(),
            teams: world
                .resource::<Teams>()
                .list
                .iter()
                .map(|t| (t.serial, t.name.clone(), t.alias))
                .collect(),
            teams_issued: world.resource::<Teams>().issued,
            bins: world.resource::<Bins>().0.clone(),
            blights: world
                .resource::<Blights>()
                .cells
                .iter()
                .map(|(&at, b)| (at, b.def, b.stage, b.age, b.root))
                .collect(),
            wards: world
                .resource::<Blights>()
                .wards
                .iter()
                .map(|(&at, &w)| (at, w))
                .collect(),
            lairs: world.resource::<Lairs>().clone(),
            seed: world.resource::<Seed>().0,
            veins: world.resource::<Veins>().clone(),
            selling: world
                .resource::<Selling>()
                .0
                .iter()
                .map(|&(item, dest, keep)| {
                    let side = match dest {
                        Surplus::Sell(faction) => Some(faction),
                        Surplus::Salvage => None,
                    };
                    (item, side, keep)
                })
                .collect(),
            favorites: world.resource::<Favorites>().0.clone(),
            hidden: world.resource::<Hidden>().0.clone(),
            tickers: world.resource::<Tickers>().0.clone(),
            fame: world.resource::<Fame>().0,
            money: world.resource::<Money>().0,
            standing: world.resource::<Standing>().0.clone(),
            techs: world.resource::<Techs>().0.clone(),
            seen: world.resource::<Seen>().0.clone(),
            raids_met: world.resource::<RaidsMet>().0.clone(),
            sites_met: world.resource::<SitesMet>().0.clone(),
            recruits_met: world.resource::<RecruitsMet>().0.clone(),
            mastery: world.resource::<Mastery>().0.clone(),
            reached: world.resource::<Reached>().0.clone(),
            rubble_met: world.resource::<RubbleMet>().0,
            mode: *world.resource::<GameMode>(),
            prologue_end: world.resource::<PrologueEnd>().0,
            chronicle: chronicle.0.iter().map(|h| (h.def, h.ready)).collect(),
            goals: world
                .resource::<Goals>()
                .0
                .iter()
                .map(|t| (t.def, t.at, t.parts.clone()))
                .collect(),
            goal_holds: world.resource::<GoalHolds>().0.clone(),
            raids: world.resource::<Raids>().0.clone(),
            raid_tally: world.resource::<RaidTally>().0.clone(),
            reserves: world.resource::<Reserves>().0.clone(),
            crafted: world.resource::<Crafted>().0.clone(),
            earned: world.resource::<Earned>().0,
            news_open: world.resource::<News>().open.clone(),
            news: world
                .resource::<News>()
                .feed
                .iter()
                .map(|n| (n.kind.index(), n.def, n.opened, n.at))
                .collect(),
            news_started: world.resource::<News>().started,
        },
        entities,
        trace: world
            .resource::<Trace>()
            .0
            .iter()
            .map(|e| TraceDto {
                tick: e.tick,
                cmd: e.cmd.clone(),
            })
            .collect(),
    }
}

// ── Восстановить мир ──────────────────────────────────────────────────────

/// Разложить снимок в мир, собранный `Sim::new` из того же рулсета.
///
/// Стартовая застройка и стартовые коты к этому моменту уже есть — их сносим:
/// снимок описывает мир целиком, а не поверх чего-то.
///
/// Загрузка в два прохода. Сначала сущности создаются пустыми, чтобы номер из
/// файла получил свой `Entity`; только потом вставляются компоненты, потому что
/// ссылаться они могут на кого угодно, в том числе вперёд.
/// Поднять шкалу «что база видела» (§12.131).
///
/// Читает не только `state.seen`, но и сам снимок — кучи, лапы и надетое, — а
/// заодно закладки игрока. Причина в том, что `default` у поля снисходителен:
/// снимок формата до §12.131 везёт пустую линию, и партия, у которой в шапке
/// закреплён паёк, а на складе лежат тонны лома, встретила бы игрока пустым
/// складом. Добор по миру делает это невозможным: то, что база держит в лапах,
/// она заведомо видела.
///
/// Из `file`, а не из мира: компоненты сущностей вставляются **после** этого
/// места, и мир на момент вызова ещё пуст.
///
/// Тикер — второй источник и не менее надёжный: поставить его можно только у
/// предмета, чья строка была на экране. **Избранное источником не служит**:
/// его кладёт ещё и рулсет (`favorite:` у предмета, §12.112), то есть оно
/// стоит у новой партии раньше, чем база что-либо видела, — и добор по нему
/// объявлял после первой же загрузки «новый ресурс — Лом» на пустой базе.
fn restore_seen(world: &mut World, file: &SaveFile) {
    let s = &file.state;
    let mut seen = world.resource_mut::<Seen>();
    for (item, &saw) in s.seen.iter().enumerate() {
        if saw {
            seen.mark(item);
        }
    }
    for dto in &file.entities {
        if let Some((item, count)) = dto.stack
            && count > 0
        {
            seen.mark(item);
        }
        if let Some((item, count)) = dto.carrying
            && count > 0
        {
            seen.mark(item);
        }
        if let Some(gear) = &dto.gear {
            for &item in gear {
                seen.mark(item);
            }
        }
    }
    for &(item, _) in &s.tickers {
        seen.mark(item);
    }
    // Личная вещь ресурсом не бывает (§12.256): снимок, снятый до этого правила,
    // уже держит отметку анализатора, и без снятия она вернулась бы строкой в
    // окне «Ресурсы». Ворота только растут, но эта отметка ошибочная с рождения.
    let personal: Vec<usize> = {
        let items = world.resource::<ItemRules>();
        (0..items.0.len()).filter(|&i| items.personal(i)).collect()
    };
    let mut seen = world.resource_mut::<Seen>();
    for item in personal {
        if let Some(saw) = seen.0.get_mut(item) {
            *saw = false;
        }
    }
}

pub(crate) fn restore(world: &mut World, file: &SaveFile) {
    // С bevy_ecs 0.19 ресурсы — тоже сущности (`IsResource`). Сносить их
    // нельзя: ресурсы восстанавливаются ниже на месте, а снесённая сущность
    // ресурса роняет его хуки паникой.
    let old: Vec<Entity> = world
        .query_filtered::<Entity, Without<IsResource>>()
        .iter(world)
        .collect();
    for id in old {
        world.despawn(id);
    }

    let ids: Vec<Entity> = (0..file.entities.len())
        .map(|_| world.spawn_empty().id())
        .collect();
    let at = |n: u32| ids.get(n as usize).copied();

    {
        let mut map = world.resource_mut::<BaseMap>();
        map.width = file.map.width;
        map.height = file.map.height;
        map.cells = file.map.cells.clone();
        map.ever = file.map.ever.clone();
        // Завал в снимок не идёт — его пересчитает первый же тик из куч.
        map.set_drag([]);
        // Клетки подменены мимо `set` — обходы прежней карты забываем сами.
        map.walks.forget();
        // Снимок до §12.220 журнала не вёз: собираем его по самой карте —
        // всё, что стоит сейчас, стояло хоть раз.
        for &tile in &file.map.cells {
            map.note_erected(tile);
        }
        // Версия карты — единственный сигнал «карта изменилась» (инвариант 3).
        // Ставим её заведомо новой, а не из файла: рендер по ту сторону
        // протокола помнит версию **прошлого** мира, и совпадение номеров
        // означало бы, что карту ему не пришлют вовсе.
        map.version = file.map.version + 1;
    }

    let s = &file.state;
    world.resource_mut::<SimTime>().tick = s.tick;
    world.resource_mut::<AutoTidy>().0 = s.auto_tidy;
    world.resource_mut::<AutoRest>().0 = s.auto_rest;
    world.resource_mut::<Stocking>().0 = s.stocking.clone();
    world.resource_mut::<AutoRaids>().0 = s.auto_raids.clone();
    world.resource_mut::<Bins>().0 = s.bins.clone();
    {
        let mut teams = world.resource_mut::<Teams>();
        teams.issued = s.teams_issued;
        teams.list = s
            .teams
            .iter()
            .map(|(serial, name, alias)| Team {
                serial: *serial,
                name: name.clone(),
                alias: *alias,
            })
            .collect();
    }
    // Очаги — состояние партии целиком (§12.495): стартовый посев рулсета
    // снимок заменяет, а не дополняет.
    {
        let mut blights = world.resource_mut::<Blights>();
        blights.cells = s
            .blights
            .iter()
            .map(|&(at, def, stage, age, root)| {
                (
                    at,
                    Blight {
                        def,
                        stage,
                        age,
                        root,
                    },
                )
            })
            .collect();
        blights.wards = s.wards.iter().copied().collect();
    }
    *world.resource_mut::<Lairs>() = s.lairs.clone();
    *world.resource_mut::<Seed>() = Seed(s.seed);
    *world.resource_mut::<Veins>() = s.veins.clone();
    world.resource_mut::<Selling>().0 = s
        .selling
        .iter()
        .map(|&(item, side, keep)| {
            let dest = side.map_or(Surplus::Salvage, Surplus::Sell);
            (item, dest, keep)
        })
        .collect();
    world.resource_mut::<Favorites>().0 = s.favorites.clone();
    world.resource_mut::<Hidden>().0 = s.hidden.clone();
    world.resource_mut::<Tickers>().0 = s.tickers.clone();
    world.resource_mut::<Fame>().0 = s.fame;
    world.resource_mut::<Money>().0 = s.money;
    world.resource_mut::<Standing>().0 = s.standing.clone();
    world.resource_mut::<Techs>().0 = s.techs.clone();
    {
        let mut mastery = world.resource_mut::<Mastery>();
        for (skill, &level) in s.mastery.iter().enumerate() {
            mastery.raise(skill, level);
        }
    }
    world.resource_mut::<RubbleMet>().0 = s.rubble_met;
    *world.resource_mut::<GameMode>() = s.mode;
    world.resource_mut::<PrologueEnd>().0 = s.prologue_end;
    {
        let mut reached = world.resource_mut::<Reached>();
        for (tile, &r) in s.reached.iter().enumerate() {
            if r {
                reached.mark(tile as i16);
            }
        }
    }
    {
        let mut met = world.resource_mut::<RaidsMet>();
        for (def, &m) in s.raids_met.iter().enumerate() {
            if m {
                met.mark(def);
            }
        }
    }
    {
        let mut met = world.resource_mut::<SitesMet>();
        for (site, &m) in s.sites_met.iter().enumerate() {
            if m {
                met.mark(site);
            }
        }
    }
    {
        let mut met = world.resource_mut::<RecruitsMet>();
        for (def, &m) in s.recruits_met.iter().enumerate() {
            if m {
                met.mark(def);
            }
        }
    }
    restore_seen(world, file);
    world.resource_mut::<Chronicle>().0 = s
        .chronicle
        .iter()
        .map(|&(def, ready)| Happened { def, ready })
        .collect();
    world.resource_mut::<Goals>().0 = s
        .goals
        .iter()
        .map(|(def, at, parts)| Taken {
            def: *def,
            at: *at,
            parts: parts.clone(),
        })
        .collect();
    world.resource_mut::<GoalHolds>().0 = s.goal_holds.clone();
    world.resource_mut::<Raids>().0 = s.raids.clone();
    world.resource_mut::<RaidTally>().0 = s.raid_tally.clone();
    world.resource_mut::<Reserves>().0 = s.reserves.clone();
    world.resource_mut::<Crafted>().0 = s.crafted.clone();
    world.resource_mut::<Earned>().0 = s.earned;
    {
        let mut news = world.resource_mut::<News>();
        news.open = s.news_open.clone();
        news.started = s.news_started;
        news.feed = s
            .news
            .iter()
            .filter_map(|&(kind, def, opened, at)| {
                NewsKind::from_index(kind).map(|kind| Note {
                    kind,
                    def,
                    opened,
                    at,
                })
            })
            .collect();
    }
    world.resource_mut::<Trace>().0 = file
        .trace
        .iter()
        .map(|t| TraceEntry {
            tick: t.tick,
            cmd: t.cmd.clone(),
        })
        .collect();

    for (dto, &id) in file.entities.iter().zip(&ids) {
        let mut e = world.entity_mut(id);

        if let Some((x, y)) = dto.pos {
            e.insert(Position { x, y });
        }
        if let Some(sprite) = &dto.sprite {
            e.insert(Renderable {
                sprite: sprite.clone(),
            });
        }
        if let Some(unit) = &dto.unit {
            e.insert(UnitId(unit.clone()));
        }
        if let Some(steps) = &dto.path {
            e.insert(Path {
                steps: steps.clone(),
            });
        }
        if let Some((to, left, span)) = dto.stride {
            e.insert(Stride { to, left, span });
        }
        if let Some(c) = dto.carry {
            e.insert(Carry(c));
        }
        if let Some(c) = dto.energy {
            e.insert(Energy(c));
        }
        if let Some(c) = dto.fed {
            e.insert(Fed(c));
        }
        if let Some(c) = dto.health {
            e.insert(Health(c));
        }
        if let Some(xp) = &dto.skills {
            e.insert(Skills { xp: xp.clone() });
        }
        if let Some(v) = &dto.stats {
            e.insert(Stats(v.clone()));
        }
        if let Some(v) = &dto.perks {
            e.insert(Perks(v.clone()));
        }
        if let Some(v) = &dto.gear {
            e.insert(Gear(v.clone()));
        }
        if let Some(v) = &dto.outfit {
            e.insert(Outfit(v.clone()));
        }
        if let Some(v) = &dto.kit {
            e.insert(Kit(v.clone()));
        }
        if let Some(v) = &dto.pack {
            e.insert(Pack(v.clone()));
        }
        if let Some((item, count)) = dto.carrying {
            e.insert(Carrying { item, count });
        }

        if let Some((x, y, tried_version)) = dto.order {
            e.insert(Order {
                x,
                y,
                tried_version,
            });
        }
        if let Some(n) = dto.assignment.and_then(at) {
            e.insert(Assignment(n));
        }
        if let Some(h) = &dto.haul {
            let to = match *h {
                HaulDto::Site(n) => at(n).map(HaulTo::Site),
                HaulDto::Sale(n) => at(n).map(HaulTo::Sale),
                HaulDto::Shop(n) => at(n).map(HaulTo::Shop),
                HaulDto::Lab(n) => at(n).map(HaulTo::Lab),
                HaulDto::Store(n) => Some(HaulTo::Store(n.and_then(at))),
                HaulDto::Hand(n, wait) => Some(HaulTo::Hand(n.and_then(at), wait)),
                HaulDto::Put(x, y) => Some(HaulTo::Put(x, y)),
            };
            // Наводка без кучи — не беда: кот дойдёт и возьмёт что под ногами,
            // а раздатчик пересчитает обещания (§12.49).
            let aim = dto
                .aim
                .as_ref()
                .and_then(|a| at(a.pile).map(|pile| Aim { pile, item: a.item }));
            if let Some(to) = to {
                e.insert(Haul { to, aim });
            }
        }
        if let Some(r) = &dto.rest {
            e.insert(Rest { spot: r.spot });
        }
        if let Some(s) = &dto.study {
            e.insert(Study {
                skill: s.skill,
                spot: s.spot,
                teacher: s.teacher,
                auto: s.auto,
            });
        }
        if let Some(n) = dto.researching.and_then(at) {
            e.insert(Researching(n));
        }
        if let Some(n) = dto.crafting.and_then(at) {
            e.insert(Crafting(n));
        }
        if let Some((item, pile)) = dto.equipping
            && let Some(pile) = at(pile)
        {
            e.insert(Equipping {
                item,
                pile,
                pack: dto.equipping_pack,
            });
        }
        if let Some((item, pile)) = dto.eating
            && let Some(pile) = at(pile)
        {
            e.insert(Eating { item, pile });
        }
        if let Some(h) = &dto.healing {
            e.insert(Healing {
                spot: h.spot,
                medic: h.medic.and_then(at),
                kit: h.kit,
            });
        }
        if let Some(n) = dto.treating.and_then(at) {
            e.insert(Treating(n));
        }
        if let Some(n) = dto.squad.and_then(at) {
            e.insert(Squad(n));
        }
        if let Some(spot) = dto.on_duty {
            e.insert(OnDuty { spot });
        }
        if let Some(spot) = dto.posted {
            e.insert(Posted {
                spot,
                lent: dto.lent,
                picked: dto.picked,
            });
        }
        if let Some(spec) = dto.role.as_deref().and_then(Spec::from_key) {
            e.insert(Role(spec));
        } else if dto.off_call {
            e.insert(Role(Spec::Free));
        }
        if let Some(skill) = dto.enrolled {
            e.insert(Enrolled { skill });
        }
        if let Some(v) = &dto.self_study {
            e.insert(SelfStudy(v.clone()));
        }
        if let Some((skill, at)) = dto.trained {
            e.insert(Trained { skill, at });
        }
        if let Some(r) = &dto.record {
            e.insert(Record {
                joined: r.joined,
                raids: r.raids.clone(),
                wounds: r.wounds,
                captures: r.captures,
                schooled: r.schooled.clone(),
            });
        }
        if let Some(spot) = dto.enlisted {
            e.insert(Enlisted { spot });
        }

        if dto.away {
            e.insert(Away);
        }
        if dto.captive {
            e.insert(Captive { site: dto.held_at });
        }

        if let Some(b) = &dto.blueprint {
            e.insert(Blueprint {
                x: b.x,
                y: b.y,
                tile: b.tile,
                progress: b.progress,
                assignee: b.assignee.and_then(at),
                delivered: b.delivered.clone(),
            });
        }
        if let Some(s) = &dto.structure {
            e.insert(Structure {
                def: s.def,
                anchor: s.anchor,
                rot: s.rot,
                serial: s.serial,
                name: s.name.clone(),
            });
        }
        if let Some((item, count)) = dto.stack {
            e.insert(Stack { item, count });
        }
        if let Some(t) = &dto.thing {
            let place = match t.place {
                PlaceDto::Floor(x, y) => Some(Place::Floor(x, y)),
                PlaceDto::Paws(n) => at(n).map(Place::Paws),
                PlaceDto::Worn(n) => at(n).map(Place::Worn),
                PlaceDto::Held(n) => at(n).map(Place::Held),
                PlaceDto::Packed(n) => at(n).map(Place::Packed),
            };
            // Место, которого в снимке нет, — вещь уходит: сверка после загрузки
            // родит на нужном месте свежую.
            if let Some(place) = place {
                e.insert((Thing { item: t.item }, place));
                if let Some(w) = t.wear {
                    e.insert(Wear(w));
                }
                if let Some(c) = t.charges {
                    e.insert(Charges(c));
                }
            }
        }
        if dto.to_store {
            e.insert(ToStore);
        }
        if let Some(r) = &dto.research {
            e.insert(Research {
                def: r.def,
                progress: r.progress,
                assignees: r.assignees.iter().filter_map(|&n| at(n)).collect(),
                cell: r.cell,
                delivered: r.delivered.clone(),
            });
        }
        if let Some(c) = &dto.craft {
            e.insert(Craft {
                def: c.def,
                left: c.left,
                progress: c.progress,
                delivered: c.delivered.clone(),
                assignee: c.assignee.and_then(at),
                cell: c.cell,
                auto: c.auto,
            });
        }
        if let Some(d) = &dto.deal {
            e.insert(Deal {
                faction: d.faction,
                item: d.item,
                count: d.count,
                unit: d.unit,
                buying: d.buying,
                left: d.left,
                delivered: d.delivered,
                cell: d.cell,
            });
        }
        if let Some(m) = &dto.mission {
            e.insert(Mission {
                covered: m.covered,
                saved: m.saved,
                def: m.def,
                node: m.node,
                exit: m.exit,
                brief: m.brief,
                gone: m.gone,
                span: m.span,
                site: m.site,
                spot: m.spot,
                rank: m.rank,
                verdict: m.verdict.map(|(share, failed)| Verdict { share, failed }),
                cut: m.cut,
                toll: m.toll,
                abilities: m.abilities,
                gather: m.gather,
                solo: m.solo,
                crew: m.crew,
                joined: m.joined.clone(),
                part: m.part,
                workers: m.workers.clone(),
                drained: m.drained,
                harmed: m.harmed,
                fame: m.fame,
                got: m.got.clone(),
                // Прогноз сбора (§12.370) пересчитает следующий тик.
                due: 0,
                rest: Vec::new(),
                field: Field {
                    at: m.field.at,
                    route: m.field.route.clone(),
                    step: m.field.step,
                    led: m.field.led,
                    spur: m.field.spur,
                    off: m.field.off,
                    back: m.field.back,
                    goal: match m.field.goal.as_str() {
                        "work" => Goal::Work,
                        "home" => Goal::Home,
                        _ => Goal::Stand,
                    },
                    work: m.field.work,
                    work_span: m.field.work_span,
                    carried: m.field.carried.clone(),
                    rescued: m.field.rescued,
                    turned: m.field.turned,
                    camp: m.field.camp,
                },
            });
        }
    }
}

/// Записать команду игрока в отладочный журнал (§12.45).
///
/// Зовётся из фасада, и только оттуда: команда игрока — это вызов фасада, а
/// второе место записи означало бы журнал, расходящийся с тем, что игрок делал.
pub(crate) fn note(world: &mut World, cmd: impl Into<String>) {
    let tick = world.resource::<SimTime>().tick;
    let mut trace = world.resource_mut::<Trace>();
    if trace.0.len() >= TRACE_MAX {
        trace.0.pop_front();
    }
    trace.0.push_back(TraceEntry {
        tick,
        cmd: cmd.into(),
    });
}

/// Короткое имя типа из полного пути `bevy_ecs` (`sp_sim::components::Position`
/// → `Position`). Нужно только сторожу — реестр он читает сам.
#[cfg(test)]
pub(crate) fn short_name(full: &str) -> &str {
    full.rsplit("::").next().unwrap_or(full)
}

/// Отпечаток рулсета — FNV-1a по тексту YAML.
///
/// Своя реализация вместо зависимости: хэш обязан быть **детерминирован между
/// запусками** (§11), а `DefaultHasher` этого не обещает и от версии к версии
/// меняется. Криптостойкость здесь не нужна — отпечаток ловит правку контента,
/// а не подделку.
pub(crate) fn fingerprint(ruleset_yaml: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in ruleset_yaml.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x1000_0000_01b3);
    }
    h
}

/// Ноль в снимок не пишется — поле необязательное.
fn is_zero(n: &i32) -> bool {
    *n == 0
}
