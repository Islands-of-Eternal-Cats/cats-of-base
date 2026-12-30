//! Файл сохранения: из каких записей он состоит.
//!
//! ⚠️ Меняешь здесь что угодно — это форма снимка: подними `FORMAT` или впиши
//! новый `SHAPE` (`save.rs`), число назовёт сторож (§12.604). Новое поле допиши
//! и в образец `test_maps/full_save.json` (§12.624).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::components::*;
use crate::hex::Hex;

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
    /// Сид партии (§12.619).
    #[serde(default)]
    pub(crate) seed: u64,
    /// Места на карте и часы их видов (§12.631). `FORMAT` 74.
    #[serde(default)]
    pub(crate) places: MapPlaces,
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
    /// Уровни своих шкал (§12.634) и какую кот восполняет: шкала и клетка.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) meters: Option<Vec<i32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) refilling: Option<(usize, (i32, i32))>,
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

/// Ноль в снимок не пишется — поле необязательное.
fn is_zero(n: &i32) -> bool {
    *n == 0
}
