//! Карта штаба: участки, очаги и места (§12.631).

use super::Reserve;
use crate::ground::Ground;
use crate::hex::Hex;
use crate::ruleset::PartialEnd;
use bevy_ecs::prelude::Resource;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Участки внешнего мира, разведанные хоть раз (§12.320). Дословно `RaidsMet`:
/// монотонна, как `Seen`, отмечает её наблюдатель `note_news`, едет в снимок.
///
/// Разведан участок, на котором открылся заказ (известностью и технологией —
/// доверие не спрашивается: строку «нужна репутация» игрок обязан увидеть), или
/// до которого дотянулся очаг — сам он **и его соседи**: туда очаг поползёт, и
/// прогноз «расползётся на …» не вправе называть место, которого игрок не знает.
/// Неразведанный участок вид рисует силуэтом без имени и знака.
#[derive(Resource, Default)]
pub(crate) struct SitesMet(pub(crate) Vec<bool>);

impl SitesMet {
    pub(crate) fn met(&self, site: usize) -> bool {
        self.0.get(site).copied().unwrap_or(false)
    }

    /// Отметить. Растёт, если палитра длиннее, — как `RaidsMet::mark`.
    pub(crate) fn mark(&mut self, site: usize) {
        if self.0.len() <= site {
            self.0.resize(site + 1, false);
        }
        self.0[site] = true;
    }
}

/// Участки внешнего мира по индексу записи `sites:` (§12.198).
///
/// Пустой ресурс = карты в мире нет: заказы живут списком, очагам негде расти,
/// и это состояние всех синтетических схем — ровно как пустой `MissionRules`
/// означает мир без вылазок.
///
/// Второе поле — гекс базы (§12.491, §12.494): от него область очага держится
/// на шаг в стороне, потому что дальше начинается сама база.
///
/// Третье — цена гексов (§12.602): по ней отряды выбирают путь.
#[derive(Resource, Default, Clone)]
pub(crate) struct SiteRules(pub(crate) Vec<SiteRule>, pub(crate) Hex, pub(crate) Ground);

/// В правиле — **гекс участка** (§12.494): с ним ядро считает, докуда
/// дотянулась область очага. Соседства по рёбрам (`links`, §12.198) больше нет:
/// очаг ползёт по гексам, и сосед — это тот, до кого ближе. Подпись ядро не
/// читает — она подача и едет виду палитрой (`MapMeta::sites`); `id` здесь
/// нет по общему правилу палитр: имя живёт в YAML, по коду ходит индекс (§12.21).
#[derive(Default, Clone)]
pub(crate) struct SiteRule {
    /// Гекс участка на карте штаба, осевые координаты (§12.491).
    pub(crate) at: Hex,
    /// Гексы дороги за ним (§12.292); пусто — участок точка. Заказ ведут по ним
    /// до конца и там заканчивают (`missions::order_way`, §12.601).
    pub(crate) road: Vec<Hex>,
}

/// Виды мест на карте штаба: правила из `places:` рулсета (§12.631). Пусто = мест в
/// мире нет.
#[derive(Resource, Default, Clone)]
pub(crate) struct PlaceRules(pub(crate) Vec<PlaceKind>);

impl PlaceRules {
    /// Под каким номером о месте говорит лента (`NewsKind::Place`): у вида со
    /// стоянками — стоянка, у прочих — ступень, сквозным счётом по видам. Двух мест с
    /// одним номером разом не бывает. `None` — место стоит мимо стоянок.
    pub(crate) fn slot_of(&self, place: &MapPlace) -> Option<usize> {
        let base: usize = self.0.iter().take(place.kind).map(PlaceKind::slots).sum();
        let kind = self.0.get(place.kind).filter(|k| k.settles())?;
        let own = match kind.spots.is_empty() {
            true => usize::try_from(place.rank - 1).ok()?,
            false => kind.spots.iter().position(|&s| s == place.at)?,
        };
        Some(base + own)
    }

    /// Сколько всего номеров у ленты.
    pub(crate) fn slots(&self) -> usize {
        self.0.iter().map(PlaceKind::slots).sum()
    }
}

/// Вид места (§12.631). Ноль и пусто в любом поле — «этого вид не умеет».
#[derive(Default, Clone)]
pub(crate) struct PlaceKind {
    /// Имя записи: от него считаются броски сида, на экран оно не выходит.
    pub(crate) id: String,
    /// Индекс заказа, которым место берут (`place` у заказа). Без него вид спит.
    pub(crate) order: Option<usize>,
    /// Ступени снизу вверх.
    pub(crate) ranks: Vec<PlaceRank>,
    /// Возможные стоянки, по порядку рулсета. Пусто — место выбирает сид.
    pub(crate) spots: Vec<Hex>,
    /// Сколько мест появляется само, без высылки.
    pub(crate) keeps: usize,
    /// Сколько мест вида стоит на карте разом.
    pub(crate) max: usize,
    /// Тиков на ступень.
    pub(crate) grows: u64,
    /// Тиков между местами, которые высылает предельная ступень.
    pub(crate) sends: u64,
    /// Тиков затишья: после снятого места и между появившимися самими.
    pub(crate) lull: u64,
    /// Доверие заказчика, с которого он сам раскрывает места.
    pub(crate) tips: i32,
    /// Новое место не раскрыто: заказа на него ещё нет.
    pub(crate) hidden: bool,
    /// Просто дойти на гекс нельзя: отряд встаёт рядом.
    pub(crate) guarded: bool,
    /// Что с местом делает неполная доля.
    pub(crate) partial: PartialEnd,
    /// Вид, которым становится взятое место: в нём ждёт то, что не унесли (§12.662).
    pub(crate) leaves: Option<usize>,
}

impl PlaceKind {
    /// Появляется ли место само: оставшееся от другого новостью не бывает.
    fn settles(&self) -> bool {
        self.keeps > 0 || !self.spots.is_empty()
    }

    /// Предельная ступень.
    pub(crate) fn top(&self) -> i32 {
        self.ranks.len().max(1) as i32
    }

    /// Сколько мест карта держит сама.
    pub(crate) fn floor(&self) -> usize {
        self.keeps.min(self.max)
    }

    fn slots(&self) -> usize {
        if !self.settles() {
            return 0;
        }
        match self.spots.is_empty() {
            true => self.ranks.len(),
            false => self.spots.len(),
        }
    }
}

/// Ступень места: чем она отличает заказ и, без стоянок, где ложится.
#[derive(Default, Clone)]
pub(crate) struct PlaceRank {
    pub(crate) danger: i32,
    pub(crate) fame: i32,
    pub(crate) standing: i32,
    pub(crate) loot: Vec<(usize, i32)>,
    /// Ближний и дальний край кольца вокруг базы, в гексах.
    pub(crate) ring: [i32; 2],
    /// Доля ступени в жребии.
    pub(crate) weight: u64,
}

/// Место на гексе карты штаба (§12.631).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct MapPlace {
    pub(crate) at: Hex,
    /// Вид — индекс `places:`.
    pub(crate) kind: usize,
    /// Ступень, от 1.
    pub(crate) rank: i32,
    /// Тиков на нынешней ступени; у предельной — с последней высылки.
    pub(crate) age: u64,
    /// Тик, когда место появилось: «видели рейдеров, 1 день назад».
    pub(crate) since: u64,
    /// Раскрыто ли: только на раскрытое есть заказ. Монотонно.
    pub(crate) known: bool,
    /// Кто раскрыл (§12.554): новость называет источник словом. Пусто — ещё
    /// никто или стояло раскрытым с самого начала.
    pub(crate) by: Option<Found>,
    /// Что отсюда уже вынесли (§12.651); у места без запаса пусто. Счёт лежит у места,
    /// а не у заказа: разобрать его сможет и не только база.
    #[serde(default)]
    pub(crate) dug: Reserve,
}

/// Как нашлось место (§12.554).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum Found {
    /// Отряд подошёл на соседний гекс.
    Squad,
    /// Место назвал заказчик.
    Patron,
    /// Доросло до предельной ступени: такое не спрячешь.
    Grown,
}

/// Места на карте — состояние партии (§12.631). Не сущности, по доводу
/// `Blights`: ни клетки базы, ни владельца у них нет.
#[derive(Resource, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct MapPlaces {
    /// По порядку гексов: он доходит до роста и списка целей (§11). На гексе — не
    /// больше одного места, какого бы вида оно ни было.
    pub(crate) cells: Vec<MapPlace>,
    /// Часы видов, по индексу `places:`; короче палитры — остальные не заводились.
    pub(crate) clocks: Vec<PlaceClock>,
}

/// Часы одного вида мест.
#[derive(Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct PlaceClock {
    /// Сколько тиков затишья осталось.
    pub(crate) lull: u64,
    /// Сколько мест появилось за партию: номер следующего броска.
    pub(crate) born: u64,
    /// Тик последнего прохода отряда рядом, по индексу стоянки.
    pub(crate) visits: Vec<u64>,
    /// Пошли ли часы: заказ хоть раз открывался.
    pub(crate) awake: bool,
}

impl MapPlaces {
    pub(crate) fn at(&self, at: Hex) -> Option<&MapPlace> {
        self.cells.iter().find(|p| p.at == at)
    }

    pub(crate) fn at_mut(&mut self, at: Hex) -> Option<&mut MapPlace> {
        self.cells.iter_mut().find(|p| p.at == at)
    }

    /// Места одного вида.
    pub(crate) fn of(&self, kind: usize) -> impl Iterator<Item = &MapPlace> {
        self.cells.iter().filter(move |p| p.kind == kind)
    }

    pub(crate) fn clock(&self, kind: usize) -> Option<&PlaceClock> {
        self.clocks.get(kind)
    }

    pub(crate) fn clock_mut(&mut self, kind: usize) -> &mut PlaceClock {
        if self.clocks.len() <= kind {
            self.clocks.resize_with(kind + 1, PlaceClock::default);
        }
        &mut self.clocks[kind]
    }

    /// Поставить место на свободный гекс.
    pub(crate) fn settle(&mut self, kind: usize, at: Hex, rank: i32, since: u64, known: bool) {
        if self.at(at).is_some() {
            return;
        }
        self.cells.push(MapPlace {
            at,
            kind,
            rank,
            age: 0,
            since,
            known,
            by: None,
            dug: Reserve::default(),
        });
        self.cells.sort_by_key(|p| p.at);
    }
}

/// Сид партии (§12.619): число, от которого считается вся её случайность
/// (`chance::roll`). Даёт его вид, один раз; дальше оно не меняется.
#[derive(Resource, Default, Clone, Copy)]
pub(crate) struct Seed(pub(crate) u64);

/// Породы очагов по индексу записи `blights:` (§12.198).
#[derive(Resource, Default)]
pub(crate) struct BlightRules(pub(crate) Vec<BlightRule>);

/// Подписи здесь тоже нет: она едет виду палитрой (`MapMeta::blights`).
#[derive(Default, Clone)]
pub(crate) struct BlightRule {
    /// Тиков на ступень. Ноль = не растёт (общее правило нулей).
    pub(crate) grows: u64,
    /// Предел ступени; ноль читается как единица (см. `BlightDef::stages`).
    pub(crate) stages: i32,
    pub(crate) spreads: bool,
    /// Насколько ступень тяжелее для зачистки.
    pub(crate) danger: i32,
    /// Сколько тиков выжженный гекс не принимает заражение (§12.323).
    pub(crate) ward: u64,
    /// Что с гексом делает неполная доля.
    pub(crate) partial: PartialEnd,
}

impl BlightRules {
    /// Предел ступени, каким его видят все: ноль в рулсете значит одну ступень,
    /// а не ноль ступеней. Выражение одно, потому что читают его четверо — рост,
    /// расползание, снимок и сложность зачистки, — и разойдись они, очаг рос бы
    /// до одной ступени, а полз с другой.
    pub(crate) fn top_stage(&self, def: usize) -> i32 {
        self.0.get(def).map_or(1, |b| b.stages.max(1))
    }

    /// Предел ступени у края (§12.496): на одну ниже корня, но не ниже первой.
    /// Корень — единственный гекс предельной ступени, и в этом весь выбор
    /// «сдержать дёшево или убить дорого». Своего поля в рулсете у предела нет:
    /// число, которое всегда «на одну ниже», полем было бы приглашением
    /// поставить край выше корня.
    pub(crate) fn edge_stage(&self, def: usize) -> i32 {
        (self.top_stage(def) - 1).max(1)
    }

    /// Ударить по заражённому гексу удачей с этой долей (§12.633): полная выжигает его и
    /// бережёт землю `ward` тиков, неполная — по `partial` породы. Одно выражение на
    /// `clear` заказа и на отряд, что прорубается домой.
    pub(crate) fn strike(&self, blights: &mut Blights, at: Hex, share: i32) {
        let Some(rule) = blights.at(at).and_then(|b| self.0.get(b.def)) else {
            return;
        };
        if share < 100 && rule.partial == PartialEnd::Rank {
            blights.knock(at);
        } else {
            blights.scorch(at, rule.ward);
        }
    }
}

/// Заражённый гекс карты штаба (§12.198, §12.495).
///
/// Не сущность, а запись в ресурсе — по тому же доводу, что `Standing` и
/// `Techs` (см. «Как растить фичи»): у очага нет ни позиции на карте базы, ни
/// компонентов, ни владельца. С §12.495 запись — на **гекс**, а не на участок:
/// всё, что на карте красное, заражено и выжигается само по себе.
///
/// Гексы одного очага держатся за **корень** (`root`) — гекс, где очаг сел
/// (посев рулсета или таймлайна). Корень растёт ступенями и, дозрев, гонит
/// заражение **по гексу за шаг** (§12.496); края растут до ступени на одну
/// ниже корня. Выжег край — дыра, и корень её затянет первой; выжег корень —
/// края осиротели и угасают по ступени за круг.
#[derive(Default, Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct Blight {
    /// Порода — индекс записи `blights:`.
    pub(crate) def: usize,
    /// Ступень, от 1 до предела породы. Нулевой ступени не бывает: очаг либо
    /// есть, либо его нет, и «есть ступени 0» было бы третьим состоянием.
    /// У края — до `BlightRules::edge_stage` (§12.496).
    pub(crate) stage: i32,
    /// Сколько тиков прошло с последнего шага этого гекса: у корня — роста или
    /// расползания, у края — роста, у сироты — угасания (§12.496). Считается
    /// вверх, а не вниз, чтобы смена правил контента не оставила висеть
    /// таймер, отсчитывающий по старому числу.
    pub(crate) age: u64,
    /// Корень очага, к которому принадлежит гекс; у самого корня — он сам.
    pub(crate) root: Hex,
}

impl Blight {
    /// Корень ли это — гекс, откуда очаг растёт.
    pub(crate) fn is_root(&self, at: Hex) -> bool {
        self.root == at
    }
}

/// Что где растёт: заражённые гексы карты штаба (§12.495).
///
/// `cells` — гекс → запись; `BTreeMap`, а не `HashMap`: порядок гексов доходит
/// до роста и до списка целей, и он обязан быть детерминированным (§11).
/// `wards` — **выжженная земля** (§12.323): сколько тиков ещё гекс, очищенный
/// зачисткой, не принимает заражение. Пустой ресурс = ничего не горит.
#[derive(Resource, Default)]
pub(crate) struct Blights {
    pub(crate) cells: BTreeMap<Hex, Blight>,
    pub(crate) wards: BTreeMap<Hex, u64>,
}

impl Blights {
    pub(crate) fn at(&self, cell: Hex) -> Option<Blight> {
        self.cells.get(&cell).copied()
    }

    /// Сколько тиков гекс ещё выжжен (§12.323); ноль — не выжжен.
    pub(crate) fn ward_at(&self, cell: Hex) -> u64 {
        self.wards.get(&cell).copied().unwrap_or(0)
    }

    /// Корни всех очагов, по порядку гексов.
    pub(crate) fn roots(&self) -> Vec<Hex> {
        self.cells
            .iter()
            .filter(|(at, b)| b.is_root(**at))
            .map(|(at, _)| *at)
            .collect()
    }

    /// Посеять корень очага. **На занятый гекс не садится**: два очага на
    /// одном месте — это второе состояние там, где игрок видит одно пятно, и
    /// «зачистил, а он остался» читалось бы поломкой. Уже горящий гекс посев
    /// не усиливает: расти — работа `grow_blights`, а не события.
    pub(crate) fn seed(&mut self, cell: Hex, def: usize) -> bool {
        if self.cells.contains_key(&cell) {
            return false;
        }
        self.cells.insert(
            cell,
            Blight {
                def,
                stage: 1,
                age: 0,
                root: cell,
            },
        );
        true
    }

    /// Заразить край очага с корнем `root`: первая ступень, часы с нуля.
    pub(crate) fn spread_to(&mut self, cell: Hex, def: usize, root: Hex) {
        self.cells.entry(cell).or_insert(Blight {
            def,
            stage: 1,
            age: 0,
            root,
        });
    }

    /// Выжечь гекс полной зачисткой (§12.323): уходит **только он** — и корень
    /// тоже (§12.496). Края выжженного корня осиротели и угасают сами
    /// (`grow_blights`): победа полная, но не мгновенная, и участки под
    /// остатками ещё круг-другой закрыты. Гекс выжжен на `ticks` — иначе
    /// соседний очаг сел бы на очищенную землю тем же тиком, и работа отряда
    /// не значила бы ничего.
    pub(crate) fn scorch(&mut self, cell: Hex, ticks: u64) {
        self.cells.remove(&cell);
        self.wards.insert(cell, ticks);
    }

    /// Сбить ступень на одну — цена неполной зачистки (§12.198).
    ///
    /// Возвращает `true`, если ступень и правда упала. **Ниже первой не
    /// опускается**: очистка — это полный успех, и свежее пятно, снятое неполным
    /// исходом, стёрло бы разницу между «справился» и «почти справился». Край
    /// первой ступени неполный успех поэтому не сбивает.
    ///
    /// Счётчик роста при этом обнуляется: отряд отработал, значит купил базе
    /// время — иначе накопленный `age` вернул бы ступень тем же тиком.
    pub(crate) fn knock(&mut self, cell: Hex) -> bool {
        match self.cells.get_mut(&cell) {
            Some(b) if b.stage > 1 => {
                b.stage -= 1;
                b.age = 0;
                true
            }
            _ => false,
        }
    }
}
