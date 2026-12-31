//! Карта штаба: участки, очаги, места и окрестности базы.

use crate::ground::PLAIN_STEP;
use crate::hex::Hex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Тики проложенной дороги без троп: каждая половина целыми вверх, как её
/// пройдёт отряд.
pub(crate) fn laid_ticks((there, back): (i32, i32)) -> i32 {
    let ticks = |leg: i32| (leg + PLAIN_STEP - 1) / PLAIN_STEP;
    ticks(there) + ticks(back)
}

/// База на карте внешнего мира и масштаб этой карты (§12.292).
///
/// С §12.491 это механика: база — гекс, откуда считается дорога до каждого
/// участка (`Ruleset::lay_roads`), а `pace` — цена шага по гексу.
#[derive(Debug, Deserialize, Clone, Serialize, Default)]
pub(crate) struct OutskirtsDef {
    /// Гекс базы на карте штаба — в тех же осевых координатах, что `at`.
    #[serde(default)]
    pub(crate) home: Hex,
    /// Сколько тиков пути в одну сторону стоит шаг по гексу. Ноль — масштаба
    /// нет, и дороги у участков нулевые (синтетические схемы карты не имеют).
    #[serde(default)]
    pub(crate) pace: i32,
    /// Цена гекса дороги в процентах от обычного (§12.602): 50 — вдвое быстрее.
    /// Ноль — дорога как обычный гекс.
    #[serde(default)]
    pub(crate) road: i32,
    /// `id` заказа, после **выполнения** которого база стоит на карте штаба
    /// своим значком (§12.422); до того — силуэт «?», как неразведанный
    /// участок (§12.320). Журнал `Raids`, монотонно. Пусто — разведана сразу.
    #[serde(default)]
    pub(crate) raided: String,
    /// Ячеек пояса у кота (§12.499, §12.660). Ноль — пояса нет.
    #[serde(default)]
    pub(crate) pack: usize,
}

/// Участок внешнего мира — узел графа мест (§12.198).
///
/// Порядок записей `sites:` — индекс палитры, ровно как у тайлов и заказов: он
/// уходит в снимок, приходит обратно в заявке на зачистку и лежит в состоянии
/// очагов. Переставить записи = переназначить смысл записанных индексов.
///
/// Участок **вечен**, а заказ на нём — событие, которое с ним случилось. В этом
/// вся разница между картой и списком: список хранил заказы, карта хранит
/// места, и заказы у мест приходят и уходят.
#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SiteDef {
    pub(crate) id: String,
    #[serde(default)]
    pub(crate) label: String,
    /// Гекс участка на карте штаба (§12.491), осевые координаты `[q, r]`.
    /// Механика, а не подача: от него считается дорога (`Ruleset::lay_roads`).
    #[serde(default)]
    pub(crate) at: Hex,
    /// Участок-дорога (§12.292): гексы после `at`, клетка за клеткой, вдоль
    /// которых отряд ведёт заказ. Пусто — участок точка. Заказ начинается в `at`,
    /// а кончается в последнем гексе: домой или по новому приказу отряд идёт
    /// оттуда, к началу не возвращаясь (§12.601).
    #[serde(default)]
    pub(crate) road: Vec<Hex>,
    /// Дорога туда и обратно, в тиках: путь `route` и самый быстрый путь
    /// домой от его конца. Не пишется в рулсете — выводится из гексов (`Ruleset::lay_roads`,
    /// §12.491).
    #[serde(skip_deserializing, default)]
    pub(crate) travel: i32,
    /// Её половины, туда и домой (`MissionRule::legs`).
    #[serde(skip, default)]
    pub(crate) legs: (i32, i32),
    /// Весь путь по гексам от базы до конца дороги, концы включительно.
    /// Выводится вместе с `travel` и едет виду в `meta`: путь отряда на карте —
    /// ровно те клетки, по которым посчитан срок.
    #[serde(skip_deserializing, default)]
    pub(crate) route: Vec<Hex>,
    /// Очаг, который сидит здесь **с самого начала партии**: `id` породы. Пусто
    /// = участок чист. Тот же приём, что и стартовая застройка (`build:`): мир
    /// не обязан начинаться пустым, иначе первые часы игры не про что.
    #[serde(default)]
    pub(crate) blight: String,
}

/// Порода очага: что растёт на участках и по каким правилам (§12.198).
///
/// Это **второй источник событий без инициатора** после таймлайна (§12.28), и
/// разница между ними ровно одна: у события есть дата, а у очага — соседи.
/// Расписание называет, **когда**, очаг — **куда**.
///
/// Чего в записи нет, того порода не умеет; опечатка в имени поля — ошибка разбора.
#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BlightDef {
    pub(crate) id: String,
    #[serde(default)]
    pub(crate) label: String,
    /// Сколько тиков стоит одна ступень. Ноль = очаг не растёт вовсе (сидит на
    /// той ступени, какой сел) — общее правило нулей, им же механика
    /// выключается в синтетических схемах.
    #[serde(default)]
    pub(crate) grows: u64,
    /// Предел ступени. Ноль читается как единица: очаг без ступеней — это очаг
    /// одной ступени, а не очаг, которого нет.
    #[serde(default)]
    pub(crate) stages: i32,
    /// Расползается ли с предельной ступени к соседям (§12.198). Тот же
    /// переключатель-свойство, что `once` у заказа: `false` — угроза растёт,
    /// но остаётся дома, и картой её мерить незачем.
    #[serde(default)]
    pub(crate) spreads: bool,
    /// Насколько каждая ступень тяжелее для зачистки. Складывается со
    /// сложностью самого заказа: `danger` заказа + это × ступень (§12.198).
    /// Отсюда весь выбор игрока — ходить рано дёшево, поздно дорого.
    #[serde(default)]
    pub(crate) danger: i32,
    /// Сколько тиков выжженный гекс не принимает заражение (§12.323). Ноль — очаг
    /// вправе вернуться сразу.
    #[serde(default)]
    pub(crate) ward: u64,
    /// Что с гексом делает неполная доля — тем же словом, что у места (§12.631).
    #[serde(default)]
    pub(crate) partial: PartialEnd,
    /// Как очаг выглядит и каким словом зовётся — только для вида.
    #[serde(default)]
    pub(crate) look: BlightLookDef,
}

/// Подача породы очага (§12.633): ядро её не читает. Пустое слово вид заменяет общим.
#[derive(Debug, Deserialize, Clone, Serialize, Default)]
#[serde(deny_unknown_fields, default)]
pub(crate) struct BlightLookDef {
    /// Цвет гексов, стрелки и участка под очагом.
    pub(crate) tint: String,
    /// Гекс-корень; живой край; край, отрезанный от корня.
    pub(crate) root: String,
    pub(crate) edge: String,
    pub(crate) cut: String,
    /// «через 240 …» — шагнёт на пустой гекс; на вход базы; на участок (за словом — имя).
    pub(crate) creeps: String,
    pub(crate) reaches: String,
    pub(crate) spreads: String,
    /// Почему закрыт заказ: очаг на входе; на участке (за словом — имя).
    pub(crate) entrance: String,
    pub(crate) closes: String,
    /// Почему не взять заказ на эту породу: её нигде нет.
    pub(crate) none: String,
}

/// Вид места на карте штаба (§12.631): логово, жила. Чего в записи нет, того вид не
/// умеет; опечатка в имени поля — ошибка разбора, а не молчание.
#[derive(Debug, Deserialize, Clone, Serialize, Default)]
#[serde(deny_unknown_fields)]
pub(crate) struct PlaceDef {
    pub(crate) id: String,
    /// Имя места, у ступени которого своего нет.
    pub(crate) label: String,
    /// Ступени снизу вверх. Высылает новые только последняя, а места от сида
    /// начинаются с первой.
    pub(crate) ranks: Vec<PlaceRankDef>,
    /// Стоянки, гексы: новое место садится туда, где отрядов дольше не было, при
    /// равенстве — по порядку списка. Пусто — место выбирает сид по `ring` ступени.
    #[serde(default)]
    pub(crate) spots: Vec<Hex>,
    /// Место, с которым начинается партия: гекс и ступень. Раскрыто сразу.
    #[serde(default)]
    pub(crate) first: Option<PlaceSeedDef>,
    /// Сколько мест появляется само, по одному за `lull`.
    #[serde(default)]
    pub(crate) keeps: usize,
    /// Сколько мест стоит на карте разом.
    pub(crate) max: usize,
    /// Тиков на ступень.
    #[serde(default)]
    pub(crate) grows: u64,
    /// Тиков между высылками предельной ступени. Нужны `spots`.
    #[serde(default)]
    pub(crate) sends: u64,
    /// Тиков затишья: после снятого места (предельной ступени или когда на карте
    /// меньше `keeps`) и между появившимися самими.
    #[serde(default)]
    pub(crate) lull: u64,
    /// Доверие заказчика, с которого он раскрывает места сам.
    #[serde(default)]
    pub(crate) tips: i32,
    /// Новое место — метка «?»: раскрывают отряд рядом, заказчик и последняя ступень.
    #[serde(default)]
    pub(crate) hidden: bool,
    /// Просто дойти на гекс нельзя: отряд встаёт рядом (§12.554).
    #[serde(default)]
    pub(crate) guarded: bool,
    /// Что с местом делает неполная доля.
    #[serde(default)]
    pub(crate) partial: PartialEnd,
    /// Во что превращается взятое место, если вынесли не всё (§12.662): `id` вида с теми
    /// же ступенями и добычей. Пусто — пропадает.
    #[serde(default)]
    pub(crate) leaves: String,
    /// Как место выглядит и каким словом зовётся — только для вида.
    #[serde(default)]
    pub(crate) look: PlaceLookDef,
}

/// Чем для места или гекса очага кончается неполная доля (§12.631). Провал не трогает их
/// никогда.
#[derive(Debug, Deserialize, Clone, Copy, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PartialEnd {
    /// Снято, как и полной долей: чего отряд не вынес, пропало.
    #[default]
    Gone,
    /// Сбита ступень, но не ниже первой.
    Rank,
}

/// Ступень вида мест (§12.631).
#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PlaceRankDef {
    #[serde(default)]
    pub(crate) label: String,
    pub(crate) danger: i32,
    #[serde(default)]
    pub(crate) loot: BTreeMap<String, i32>,
    #[serde(default)]
    pub(crate) fame: i32,
    #[serde(default)]
    pub(crate) standing: i32,
    /// Кольцо вокруг базы, `[ближний, дальний]` край в гексах; нужно виду без `spots`.
    #[serde(default)]
    pub(crate) ring: [i32; 2],
    /// Доля в жребии: чем меньше, тем реже.
    #[serde(default)]
    pub(crate) weight: u64,
}

#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PlaceSeedDef {
    pub(crate) at: Hex,
    pub(crate) rank: i32,
}

/// Подача вида мест (§12.631): ядро её не читает. Пустое слово вид заменяет общим.
#[derive(Debug, Deserialize, Clone, Serialize, Default)]
#[serde(deny_unknown_fields, default)]
pub(crate) struct PlaceLookDef {
    /// Глиф из `SITE_GLYPHS`; пусто — общий.
    pub(crate) glyph: String,
    /// Цвет; пусто — цвет первого предмета добычи.
    pub(crate) tint: String,
    /// Добычу называем сразу: имя места её уже выдало, и «??» нечего прятать.
    pub(crate) named: bool,
    /// Метка нераскрытого места.
    pub(crate) unknown: String,
    /// Новость: место появилось; раскрыто отрядом; названо заказчиком («Полиция …»);
    /// доросло до последней ступени.
    pub(crate) seen: String,
    pub(crate) found: String,
    pub(crate) tipped: String,
    pub(crate) grown: String,
    /// Гекс зарос; отряд на месте.
    pub(crate) held: String,
    pub(crate) busy: String,
    /// «через 2 дня …» — вышлет новое.
    pub(crate) sends: String,
    /// Не высылает: мест уже предел (за словом — сколько); садиться негде.
    pub(crate) full: String,
    pub(crate) cramped: String,
    /// Карта пуста, идёт затишье (за словом — срок).
    pub(crate) lull: String,
    /// Почему заказ не взять: мест нет.
    pub(crate) none: String,
}
