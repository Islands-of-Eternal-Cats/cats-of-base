//! WASM-интерфейс: всё, что видит воркер.
//!
//! Наружу отдаём:
//!   * `map_meta()`      — размеры и палитра тайлов (один раз, для рендера);
//!   * `map_version()`   — счётчик изменений карты (для отправки base_map по требованию);
//!   * `base_map()`      — текущее состояние тайлов базы;
//!   * `buildable()`     — маска правила доступа для превью рамки (§12.111);
//!   * `*_rect()`        — чертежи, ластик, разбор завала рамкой (клетка — рамка 1×1);
//!     решение — на всю рамку сразу, выполняют коты, по тикам;
//!   * `command_at()`    — приказ коту с карты: действие с вещью или «иди туда»;
//!   * `mark_to_store_rect()` — пометить кучи «на склад» (или снять пометку);
//!   * `set_auto_tidy()` — убирать ли лом с пола без приказа;
//!   * `set_auto_rest()` — бросает ли кот работу на критической бодрости;
//!   * `launch_nodes()`  — отправить на вылазку группы и свободных котов одним отрядом;
//!   * `cancel_mission()`— распустить отряд, пока он ещё не ушёл с базы;
//!   * `hire()`          — нанять кандидата: известность открывает, склад платит;
//!   * `teach()`         — отправить кота за парту: обучение адресно (§12.18);
//!   * `start_research()`— взяться за тему: склад платит образцами, сядет допущенный;
//!   * `cancel_research()` — бросить тему (образцы не возвращаются);
//!   * `start_craft()`   — заказать штуки по рецепту: склад платит за каждую;
//!   * `cancel_craft()`  — отменить заказ (материал начатой штуки не вернётся);
//!   * `tick()`          — один фиксированный шаг симуляции;
//!   * `snapshot()`      — сущности, чертежи и кучи лома (каждый кадр).
//!
//! Здесь — только сам `Sim` и `tick`; методы разложены по темам в `src/sim/`
//! (§12.576). `Sim` один, поля у него общие, поэтому метод ищут по теме, а
//! соседям он открыт как `pub(super)`.

use crate::components::*;
use crate::hex::Hex;
use crate::ruleset::{
    AbilityDef, ActionDef, BlightDef, EventDef, FactionDef, GoalDef, ItemDef, MeterDef, MissionDef,
    OutskirtsDef, PerkDef, PlaceDef, RecipeDef, RecruitDef, ResearchDef, SiteDef, SkillDef,
    StatDef, TileDef,
};
use crate::snapshot::StructureSnap;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[cfg(test)]
mod bots;
mod build;
mod cats;
mod chain;
mod craft;
mod field;
mod forecast;
mod gates;
mod gear;
mod init;
mod orders;
mod party;
mod probe;
mod raids;
mod relay;
mod repeat;
mod science;
mod scout;
mod snapshot;
mod squads;
mod stock;
mod study;
mod trade;
mod tuning;
mod watch;

#[cfg(test)]
pub(crate) use cats::spawn_cat;
#[cfg(test)]
pub(crate) use snapshot::work_cell;

/// Клетка-заглушка прогноза «Пошарить рядом» (§12.349): за пределами любой
/// карты, так что ни стола, ни приписки, ни правила на ней не бывает.
pub(crate) const NEARBY_AT: (i32, i32) = (-1000, -1000);

/// Выбор игрока, кому работать на заказе (§12.522): коты и отряд, для которого
/// их выбирали.
pub(crate) struct WorkerPick {
    pub(crate) units: Vec<String>,
    pub(crate) crew: Vec<String>,
}

#[wasm_bindgen]
pub struct Sim {
    pub(crate) world: World,
    pub(crate) schedule: Schedule,
    pub(crate) palette: Vec<TileDef>,
    pub(crate) structures: Vec<StructureSnap>,
    pub(crate) items: Vec<ItemDef>,
    pub(crate) skills: Vec<SkillDef>,
    pub(crate) stats: Vec<StatDef>,
    pub(crate) perks: Vec<PerkDef>,
    pub(crate) factions: Vec<FactionDef>,
    pub(crate) missions: Vec<MissionDef>,
    /// Палитры карты внешнего мира (§12.198): участки и породы очагов. Держим
    /// их здесь, а не только в ресурсах, по той же причине, что и остальные
    /// палитры, — `map_meta` отдаёт их виду один раз, целиком из рулсета.
    pub(crate) sites: Vec<SiteDef>,
    /// База на карте и масштаб карты (§12.292) — только для вида.
    pub(crate) outskirts: OutskirtsDef,
    /// Палитра возможностей отряда (§12.260): едет виду ради слова.
    pub(crate) abilities: Vec<AbilityDef>,
    pub(crate) blights: Vec<BlightDef>,
    pub(crate) meters: Vec<MeterDef>,
    /// Действия на месте (§12.640) — в порядке `ActionRules`.
    pub(crate) actions: Vec<ActionDef>,
    pub(crate) places: Vec<PlaceDef>,
    pub(crate) recruits: Vec<RecruitDef>,
    pub(crate) research: Vec<ResearchDef>,
    pub(crate) recipes: Vec<RecipeDef>,
    pub(crate) timeline: Vec<EventDef>,
    pub(crate) goals: Vec<GoalDef>,
    pub(crate) width: i32,
    pub(crate) height: i32,
    /// Сколько тиков в сутках (§12.46). Лежит рядом с размерами карты и по той
    /// же причине: это описание мира для вида, а не правило — ни одна система
    /// его не читает.
    pub(crate) day: u64,
    /// Сколько тиков висит тикер новости (§12.120). Здесь по тому же доводу,
    /// что и `day`: подача, а не механика.
    pub(crate) news: u64,
    /// Отпечаток рулсета, на котором собран этот мир (§12.45). Лежит здесь, а
    /// не в ресурсах, ровно потому, что миру он не нужен: он нужен снимку —
    /// чтобы тот не загрузился в мир, собранный по другим правилам.
    pub(crate) ruleset: u64,
    /// Аддоны, на которых собран мир (§12.639): по ним сохранение соберёт тот же рулсет.
    pub(crate) addons: Vec<String>,
    /// Кого игрок отметил в «Пошарить рядом» (§12.349) — состояние вида,
    /// миру не нужно и в снимок партии не идёт. По нему ядро считает прогноз
    /// карточки тем же `node_snap`, что у отряда.
    pub(crate) nearby_pick: Vec<String>,
    /// Кого игрок поставил работать на заказ (§12.522), по номеру заказа. Состояние вида: читают его прогноз и заявка — одним выражением
    /// (`workers_of`), — и ушедшая вылазка запись забирает.
    pub(crate) worker_pick: std::collections::BTreeMap<usize, WorkerPick>,
    /// Что взять первым, если всё не влезет (§12.662), по номеру заказа: предмет. Живёт
    /// и уходит, как `worker_pick`.
    pub(crate) loot_pick: std::collections::BTreeMap<usize, usize>,
    /// Кто из выбранных групп остаётся дома (§12.524) — состояние вида, как
    /// `worker_pick`: разовое, из группы кот не выходит. Читает его
    /// `roster_of` — то есть прогноз, сбор и заявка разом, — а ушедшая вылазка
    /// список забирает. Автоправило его не видит.
    pub(crate) stay_pick: Vec<String>,
    /// Подмена состава на время сборки прогноза «Пошарить» (§12.349):
    /// клетка-заглушка и коты. Прогноз отряда считают помощники по клетке
    /// стола (`roster_of`, `unfit_of`), и чтобы не заводить второй экземпляр
    /// этой арифметики, состав подменяется. Вне `nearby_snaps` всегда пусто.
    pub(crate) crew_view: Option<((i32, i32), Vec<String>)>,
    /// Ведущий отряд заявки, которую сейчас оформляет `launch_at` (§12.469):
    /// живёт на время одного вызова, как `crew_view` — на время прогноза.
    pub(crate) crew_key: Option<(i32, i32)>,
    /// Какие отряды игрок выбрал в штабе разом (§12.364) — состояние вида,
    /// как `nearby_pick`: по нему ядро считает прогноз общей вылазки.
    pub(crate) squad_pick: Vec<(i32, i32)>,
    /// Кто выбран в штабе — отряд по адресу — и гекс, если выбран (§12.509):
    /// состояние вида, как `squad_pick`; по нему ядро считает досягаемые гексы и
    /// карточку «Дойти сюда».
    pub(crate) go_aim: Option<((i32, i32), Option<Hex>)>,
}

#[wasm_bindgen]
impl Sim {
    fn in_bounds(&self, x: i32, y: i32) -> bool {
        x >= 0 && y >= 0 && x < self.width && y < self.height
    }

    /// Номер клетки в маске; `None` — за картой.
    fn cell_index(&self, x: i32, y: i32) -> Option<usize> {
        self.in_bounds(x, y).then(|| (y * self.width + x) as usize)
    }

    /// Один фиксированный шаг симуляции.
    pub fn tick(&mut self) {
        // Правило автовылазки — **до** цепочки и в фасаде, а не в ней (§12.67):
        // оно повторяет клик игрока по кнопке заказа, а кнопка живёт здесь.
        // Перед тиком, потому что игрок нажал бы её между тиками, и заявка
        // обязана застать `gather_squad` этого же тика — иначе отряд теряет тик
        // на ровном месте.
        self.drop_orphan_crews();
        self.run_auto_raids();
        // Кот выходит сам (§12.435) — там же и по тому же доводу: это заявка
        // `launch_at`, а не изменение данных.
        self.run_auto_outings();
        // Автопродажа — там же и по той же причине (§12.87): она повторяет клик
        // по кнопке «Продать», а у кнопки трое ворот, второй экземпляр которых
        // открыл бы неотменяемую сделку. Перед тиком, чтобы заявку застал
        // `assign_hauls` этого же тика — иначе носильщик теряет тик впустую.
        self.run_auto_sales();
        // Дежурный собирающегося отряда бросает дело (§12.286) — до цепочки,
        // чтобы его не перехватил раздатчик подвоза.
        // Столы по порядку клетки (§11): дежурного связиста (§12.468) при
        // нехватке получает первый, а порядок обхода ECS недетерминирован.
        let mut gathering: Vec<((i32, i32), bool)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .filter(|m| !m.gone)
                .map(|m| (m.key(), m.solo))
                .collect()
        };
        gathering.sort_unstable_by_key(|&((x, y), _)| (y, x));
        for (node, solo) in gathering {
            // Вылазке без стола дежурного не зовут (§12.468).
            if !solo {
                self.summon_operators(node);
            }
        }
        // Подхват (§12.515) — после сбора: новой вылазке дежурный нужнее.
        self.pick_up_links();
        self.schedule.run(&mut self.world);
        // Сторож вещей (§12.317): на каждом тике каждого теста вещи сходятся со
        // счётом. Сверка в цепочке это обеспечивает, так что ловится система,
        // поменявшая счёт **после** неё и не тронувшая вещи.
        #[cfg(test)]
        {
            let off = crate::things::mismatches(&mut self.world);
            assert!(off.is_empty(), "вещи разошлись со счётом: {off:?}");
        }
        // Коты-находки (§12.367) — после цепочки и до ленты: кот собирается
        // одним `spawn_cat` (инвариант 21), а тому нужен весь мир, не система.
        self.spawn_found();
        // Конец пролога (§12.501) — наблюдатель после цепочки, как лента: он
        // читает сложившийся тик и только ставит отметку.
        self.note_prologue();
        // Лента новостей — **после** цепочки (§12.120): новость читает
        // сложившийся тик и мир не меняет, дословно `check_goals`.
        self.note_news();
    }
}
