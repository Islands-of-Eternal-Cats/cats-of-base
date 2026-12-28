//! WASM-интерфейс: всё, что видит воркер.
//!
//! Наружу отдаём:
//!   * `map_meta()`      — размеры и палитра тайлов (один раз, для рендера);
//!   * `map_version()`   — счётчик изменений карты (для отправки base_map по требованию);
//!   * `base_map()`      — текущее состояние тайлов базы;
//!   * `add_blueprint()` — поставить чертёж (задачу); выполняют коты, по тикам;
//!   * `plan_demolish()` — ластик: отменить чертёж либо запланировать снос тайла;
//!   * `buildable()`     — маска правила доступа для превью рамки (§12.111);
//!   * `*_rect()`        — те же инструменты на рамку; решение — на всю рамку сразу;
//!   * `mark_to_store_rect()` — пометить кучи «на склад» (или снять пометку);
//!   * `set_auto_tidy()` — убирать ли лом с пола без приказа;
//!   * `set_auto_rest()` — бросает ли кот работу на критической бодрости;
//!   * `launch()`        — отправить названных котов на вылазку;
//!   * `cancel_mission()`— распустить отряд, пока он ещё не ушёл с базы;
//!   * `hire()`          — нанять кандидата: известность открывает, склад платит;
//!   * `teach()`         — отправить кота за парту: обучение адресно (§12.18);
//!   * `start_research()`— взяться за тему: склад платит образцами, сядет допущенный;
//!   * `cancel_research()` — бросить тему (образцы не возвращаются);
//!   * `start_craft()`   — заказать штуки по рецепту: склад платит за каждую;
//!   * `cancel_craft()`  — отменить заказ (материал начатой штуки не вернётся);
//!   * `demolish()`      — мгновенный снос без котов (тесты/отладка);
//!   * `set_target()`    — приказ коту идти в тайл (движение по тикам, отменяет его задачу);
//!   * `tick()`          — один фиксированный шаг симуляции;
//!   * `snapshot()`      — сущности, чертежи и кучи лома (каждый кадр).

use crate::things::Pick;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

use bevy_ecs::system::RunSystemOnce;

use crate::components::*;
use crate::gear::OutfitPlan;
use crate::goals::{WorldFacts, built_counts, one_progress, progress_of};
use crate::hauling::{
    HAND_HOLD, best_tiers, bin_pulls, free_space, plan_spend, stock_grid, stored_counts,
};
use crate::hex::{Hex, spot_code, spot_of};
use crate::jobs::{BUILD_WORK, Plan, build_spot, may_build, site_clutter, work_spot};
use crate::lairs::lair_step_in;
use crate::map::{BaseMap, DIRS, rect_cells};
use crate::missions::{
    Crew, FIELD_STAY_MAX, Readiness, Stamina, crew_danger, crew_force, crew_traits, drop_order,
    duration, exit_cells, faction_is_met, field_lack, field_phase, field_road, field_route,
    field_stay, field_way, field_work, gather_squad, guide_cut, guide_of, guide_value, hex_len,
    nearest_exit, node_cells, node_count, numbered_as, order_hex, order_spur, outcome, readiness,
    squad_label, squad_name_gate, stamina_of, sway, take_order, tidy_squad_name, travel, trip_left,
    turn_home, way, way_back,
};
use crate::movement::note_clutter;
use crate::movement::{Busy, is_stuck};
use crate::needs::class_load;
use crate::path::{Reach, find_path};
use crate::relay::road_boost;
use crate::ruleset::{
    AbilityDef, BlightDef, EventDef, FactionDef, GoalDef, ItemDef, LairsDef, MissionDef,
    OutskirtsDef, PerkDef, RecipeDef, RecruitDef, ResearchDef, Ruleset, SLOT, SiteDef, SkillDef,
    StatDef, TileDef,
};
use crate::save::{FORMAT, SaveFile, capture, fingerprint, note, restore};
use crate::schedule::build_schedule;
use crate::seen::note_seen;
use crate::sites::{Step, aim_of, on_site, order_is_clear, site_step, spot_danger, targets_of};
use crate::skills::{
    Desk, Gone, SKILL_RAID, SKILL_SCIENCE, Tutor, class_sizes, desk_cap, desk_gate, lectern_of,
    lesson_bars, level_cap_of, level_of, tutor_cap, tutor_for, xp_ceiling,
};
use crate::slots::{Owners, seats_at, slot_cells};
use crate::snapshot::{
    AimSnap, AutoGateName, BaseMapDto, BinSnap, BlueprintSnap, CellSnap, ClassSnap, CraftSnap,
    DealSnap, EntitySnap, FieldAim, FieldCast, FieldShort, FieldSnap, GoSnap, GoalSnap, LairSnap,
    MapMeta, MissionSnap, NearbySnap, NeedSnap, NewsSnap, NodeSnap, NoteSnap, PriceSnap, RaidGates,
    RaidSnap, RecipeSnap, RecruitSnap, ResearchSnap, ReserveSnap, RuleSnap, SaleSnap, SiteSnap,
    SkillSnap, Snapshot, StackSnap, StockSnap, StructureSnap, TallySnap, TickerSnap, TopicSnap,
};
use crate::timeline::{ready_for, revealed};

/// Что значит приказ на этой клетке (§12.303); вектор — маршрут до места работы.
enum HandVerb {
    Take(Entity, Vec<(i32, i32)>),
    Put(Vec<(i32, i32)>),
    Site(Entity, Vec<(i32, i32)>),
    Shop(Entity, Vec<(i32, i32)>),
    Refuse(&'static str),
}

/// Клетка-заглушка прогноза «Пошарить рядом» (§12.349): за пределами любой
/// карты, так что ни стола, ни приписки, ни правила на ней не бывает.
pub(crate) const NEARBY_AT: (i32, i32) = (-1000, -1000);

/// Дальше скольких гексов снимок не перебирает досягаемое полевого отряда
/// (§12.498): круг растёт квадратом, а карта штаба и так меньше.
const FIELD_REACH: i32 = 10;

/// Есть ли в наборе `(предмет, сколько)` положительная запись на этот предмет.
fn need_has(miss: &[(usize, i32)], item: usize) -> bool {
    miss.iter().any(|&(i, n)| i == item && n > 0)
}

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
    pub(crate) lairs: LairsDef,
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
    /// Кого игрок отметил в «Пошарить рядом» (§12.349) — состояние вида,
    /// миру не нужно и в снимок партии не идёт. По нему ядро считает прогноз
    /// карточки тем же `node_snap`, что у отряда.
    pub(crate) nearby_pick: Vec<String>,
    /// Кого игрок поставил работать на заказ (§12.522), по номеру заказа. Состояние вида: читают его прогноз и заявка — одним выражением
    /// (`workers_of`), — и ушедшая вылазка запись забирает.
    pub(crate) worker_pick: std::collections::BTreeMap<usize, WorkerPick>,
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
    /// Гекс, выбранный на карте штаба при выбранном отряде (§12.509): отряд по
    /// адресу и гекс — состояние вида, как `squad_pick`; по нему ядро считает
    /// карточку «Дойти сюда».
    pub(crate) go_aim: Option<((i32, i32), Hex)>,
}

/// Недостача `short` в процентах шкалы `max`, вверх и не меньше процента
/// (§12.506): «не хватит на 0 %» читалось бы как «хватит».
fn short_pct(short: i32, max: i32) -> i32 {
    match max {
        m if m > 0 => ((short as i64 * 100 + m as i64 - 1) / m as i64).max(1) as i32,
        _ => 0,
    }
}

/// План «дойти до гекса и встать» (§12.509): ворота тегом, кто не тянет,
/// дорога туда и домой и сколько отряд простоит на месте.
struct GoPlan {
    why: &'static str,
    shorts: Vec<FieldShort>,
    sleeps: Vec<String>,
    road: i32,
    back: i32,
    stay: i32,
}

impl GoSnap {
    /// Перенести план в карточку (§12.509).
    fn fill(&mut self, plan: GoPlan, walk_rate: i32) {
        self.road = plan.road;
        self.back = plan.back;
        self.stay = plan.stay;
        self.shorts = plan.shorts;
        self.sleeps = plan.sleeps;
        self.road_toll = walk_rate * (plan.road + plan.back);
        self.link();
    }

    /// Дорога со связью (§12.551) — тем же `linked_span`, что срок заказа.
    fn link(&mut self) {
        let linked = |road| crate::missions::linked_span(road, road, self.boost);
        (self.linked_road, self.linked_back) = (linked(self.road), linked(self.back));
    }
}

impl Sim {
    /// Собрать мир из снимка — с ошибкой обычной строкой.
    ///
    /// Отделено от `load` намеренно: `JsValue` вне wasm не собирается вовсе
    /// (паника прямо в конструкторе), поэтому отказы, которые нужно уметь
    /// проверять тестами, обязаны существовать до превращения в него.
    pub(crate) fn load_from(ruleset_yaml: &str, save_json: &str) -> Result<Sim, String> {
        let file: SaveFile =
            serde_json::from_str(save_json).map_err(|e| format!("save parse error: {e}"))?;
        if file.version != FORMAT {
            return Err(format!(
                "сохранение от другой версии игры (формат {}, нужен {FORMAT})",
                file.version
            ));
        }
        let mut sim = Sim::new(ruleset_yaml).map_err(|_| "рулсет не читается".to_string())?;
        if file.ruleset != sim.ruleset {
            return Err("сохранение снято на другом рулсете: правила изменились, \
                        и старая партия в них уже не та"
                .to_string());
        }
        restore(&mut sim.world, &file);
        // Снимок старше §12.376 шкалы «дошли» не везёт — добираем по миру.
        let _ = sim.world.run_system_once(crate::seen::note_reached);
        // Завал в снимок не идёт (`BaseMap::drag`) — считаем его из
        // восстановленных куч, как конструктор из стартовых.
        let _ = sim.world.run_system_once(note_clutter);
        // Вещи едут в снимке своими сущностями (§12.317); сверка тут ничего не
        // меняет, пока снимок цел, и чинит его, если он снят с расхождением.
        crate::things::reconcile_world(&mut sim.world);
        // Снимок старше §12.320 разведанных участков не везёт (`#[serde(default)]`):
        // добираем их по самому миру — открытым заказам и очагам. Историю
        // («был открыт, а теперь закрыт») старый снимок не знает и знать не может.
        sim.note_sites();
        // Старый снимок (до §12.469) отрядов не знает: заводим их по столам.
        sim.adopt_tables();
        Ok(sim)
    }

    /// Поставить режим партии (§12.465). Зовут конструктор новой партии и
    /// тесты — до первого тика: на середине партии смена режима означала бы
    /// срок, отсчитанный от тика, которого игрок не видел.
    pub(crate) fn set_mode(&mut self, mode: GameMode) {
        *self.world.resource_mut::<GameMode>() = mode;
    }

    fn in_bounds(&self, x: i32, y: i32) -> bool {
        x >= 0 && y >= 0 && x < self.width && y < self.height
    }

    /// Сущность-чертёж на клетке (x, y), если есть.
    pub(crate) fn blueprint_at(&mut self, x: i32, y: i32) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Blueprint)>();
        for (e, bp) in q.iter(&self.world) {
            if bp.x == x && bp.y == y {
                return Some(e);
            }
        }
        None
    }

    /// Снять чертёж с клетки, освободить строителя с носильщиком и **вернуть
    /// завезённое** (§12.31).
    ///
    /// Материал ложится кучей на клетку самой площадки — тем же правилом, что
    /// возврат от сноса и добыча с вылазки: вещь появляется там, где была
    /// работа. Площадка обычно ещё пустота, и куча оказывается в яме — оттуда её
    /// штатно сдвинет `settle_stacks` (§12.15), отдельного случая не нужно.
    ///
    /// Груз **в лапах** носильщика при этом остаётся у него: ношу посреди базы
    /// не бросают, он донесёт её следующей доставкой (§12.16).
    fn cancel_blueprint(&mut self, x: i32, y: i32) -> bool {
        let Some(e) = self.blueprint_at(x, y) else {
            return false;
        };
        let bp = self.world.get::<Blueprint>(e);
        let assignee = bp.and_then(|b| b.assignee);
        let delivered: Vec<(usize, i32)> = bp.map(|b| b.delivered.clone()).unwrap_or_default();
        for (item, count) in delivered {
            self.drop_stack(x, y, item, count, Some(Place::Held(e)));
        }
        if let Some(cat) = assignee {
            self.world
                .entity_mut(cat)
                .remove::<(Assignment, Path, Stride)>();
        }
        // Носильщиков у площадки может быть несколько, и записаны они не у неё,
        // а у себя (§12.48): разворачиваем всех, кто вёз сюда.
        let mut q = self.world.query::<(Entity, &Haul)>();
        let going: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, haul)| matches!(haul.to, HaulTo::Site(bp_e) if bp_e == e))
            .map(|(cat, _)| cat)
            .collect();
        for cat in going {
            self.world.entity_mut(cat).remove::<(Haul, Path, Stride)>();
        }
        self.world.entity_mut(e).despawn();
        true
    }

    /// Положить кучу на клетку, слив с уже лежащей там кучей того же типа.
    ///
    /// Фасадный двойник `hauling::spill`: тот работает в системе (`Commands` +
    /// `Query`), этот — по миру. Правило одно: кучи одного типа на клетке
    /// сливаются, разных — лежат рядом (§12.21).
    ///
    /// `from` — откуда штуки пришли, если они были где-то в мире (лапы, кот,
    /// контейнер): вещи переезжают оттуда со своим состоянием (§12.317).
    /// `None` — штуки рождаются здесь, и вещи им родит сверка.
    fn drop_stack(&mut self, x: i32, y: i32, item: usize, count: i32, from: Option<Place>) {
        if count <= 0 {
            return;
        }
        if let Some(from) = from {
            crate::things::shift_world(
                &mut self.world,
                from,
                Place::Floor(x, y),
                item,
                count,
                Pick::Spent,
            );
        }
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let found = q
            .iter(&self.world)
            .find(|(_, p, s)| (p.x, p.y) == (x, y) && s.item == item)
            .map(|(e, ..)| e);
        match found.and_then(|e| self.world.get_mut::<Stack>(e)) {
            Some(mut stack) => stack.count += count,
            None => {
                self.world.spawn((Position { x, y }, Stack { item, count }));
            }
        }
    }

    /// Сколько вылазок идёт прямо сейчас (§12.59: их столько, сколько узлов
    /// связи). Слот занимает сама миссия, а не кто-то за неё. Близнецов у неё
    /// больше нет: у торговли слот стал местом (`free_post_cell`, §12.68), у
    /// производства — тоже (`free_shop_cell`, §12.96), а вылазка осталась
    /// последней, кто считает работы, а не ячейки.
    fn raids_running(&mut self) -> usize {
        // Одиночка (§12.349) слота не занимает: стола у него нет.
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).map(Mission::slots).sum()
    }

    /// Сколько столов занято: вылазками и отрядами на автоповторе, которые
    /// держат стол и дома (§12.525).
    fn tables_busy(&mut self) -> usize {
        let raids = self.raids_running();
        let out: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .filter(|m| !m.solo)
                .map(|m| m.node)
                .collect()
        };
        let rules = &self.world.resource::<AutoRaids>().0;
        let held = rules
            .iter()
            .filter_map(|r| r.table)
            .filter(|t| !out.contains(t))
            .count();
        raids + held
    }

    /// Вылазка по этому заказу, если она уже идёт, — и та, что несёт добычу
    /// домой: ещё не отработавшая первой, такая одна (§12.59, §12.563). По нему
    /// же её и отменяют, потому что порядок обхода сущностей
    /// ECS недетерминирован (§11). У заказа мастерской ключ с §12.96 другой —
    /// клетка (`order_at`): заказов на один рецепт бывает несколько.
    pub(crate) fn mission_of(&mut self, def: usize) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .filter(|(_, m)| m.def == def)
            .min_by_key(|(_, m)| (m.done(), m.gone, m.node))
            .map(|(e, _)| e)
    }

    /// Гексы, куда по этому заказу уже идёт отряд (§12.315, §12.495).
    fn spots_taken(&mut self, def: usize) -> Vec<Hex> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world)
            .filter(|m| m.def == def && !m.done())
            .filter_map(|m| m.spot)
            .collect()
    }

    /// Есть ли кого спасать: хоть один кот остался в плену (§12.40).
    ///
    /// Кого уже ведут домой, спасать не надо (§12.563): свободны пленные станут
    /// только на базе, а заказ спасатели отпустили сразу.
    fn has_captive(&mut self) -> bool {
        let mut q = self.world.query::<&Mission>();
        if q.iter(&self.world).any(|m| m.field.rescued) {
            return false;
        }
        let mut q = self.world.query_filtered::<Entity, With<Captive>>();
        q.iter(&self.world).next().is_some()
    }

    /// Открыта ли вылазка и есть ли у неё цель — то, что решает ядро, а не
    /// интерфейс (§12.24).
    ///
    /// Ровно те же две проверки, что и в `launch`: известность как ворота и
    /// «есть ли кого спасать» у вылазки за своим. Третьего экземпляра этих
    /// правил в JS быть не должно — он однажды разойдётся с ядром и покажет
    /// кнопку, которую заявка отклонит.
    ///
    /// Состав отряда здесь не проверяется: кого выбрал игрок, знает только
    /// интерфейс, и спрашивать об этом снапшот каждый кадр незачем.
    pub(crate) fn raid_gates(&mut self, def: usize) -> RaidGates {
        let Some(rule) = self.order_now(def) else {
            return RaidGates::default();
        };
        // Куда пойдёт этот заказ (§12.198). У зачистки список целей и есть
        // ответ на «есть ли он вообще»: нет очага — нет и заказа.
        let targets = targets_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<Lairs>(),
            def,
        );
        RaidGates {
            // Известность и технология — одно выражение (§12.260): заявка
            // спрашивает его же.
            unlocked: rule.unlocked(
                self.world.resource::<Fame>().0,
                self.world.resource::<Techs>(),
                self.world.resource::<BaseMap>(),
                self.world.resource::<Raids>(),
            ),
            welcome: self.world.resource::<Standing>().covers(&rule.needs),
            met: self.world.resource::<RaidsMet>().met(def),
            // **Есть ли у вылазки цель вообще** (§12.199). Вопрос один на два
            // вида заказов без своего места: за своим идут, пока есть кого
            // спасать (§12.40), на зачистку — пока есть что тушить (§12.198).
            // Оба **прячутся** из списка, когда цели нет, и это не «пока
            // нельзя», а «сейчас такого не существует»: ждать нечего и целиться
            // не во что.
            //
            // Третий такой заказ — однократный (§12.260): урок, пройденный
            // успехом (журнал `Raids`), больше не существует.
            possible: (!rule.rescue || self.has_captive())
                && (!rule.targeted() || !targets.is_empty())
                && !self.raid_is_idle(def, &rule),
            // Место заказа не заражено (§12.198). Только про заказ **со своим
            // местом**: у зачистки места нет, у неё цель, — и разводить эти два
            // вопроса пришлось ровно потому, что прячется один, а второй обязан
            // остаться видимым с причиной словом (§12.79).
            reachable: order_is_clear(
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                &rule,
            ),
            targets: targets.into_iter().map(spot_code).collect(),
            // Медленный край срока — свойство заказа, а не отряда (§12.71): тем
            // же `duration`, каким срок замёрзнет на уходе. Нужен там, где
            // отряда ещё нет и считать не на кого.
            span_slow: duration(&rule, rule.squad, Crew::default()),
            road: travel(&rule, Crew::default()),
            drops: self.raid_drops(def),
            left: rule
                .yields
                .len()
                .saturating_sub(self.world.resource::<RaidTally>().of(def)),
            // Круг словами — только когда до него дошли (§12.406): пока идут
            // `yields`, порция названа как есть и убывает на глазах.
            circle: if self.world.resource::<RaidTally>().of(def) >= rule.yields.len() {
                rule.floor_mix()
            } else {
                Vec::new()
            },
            room: self.nearby_room(def),
            road_toll: self.walk_rate() * travel(&rule, Crew::default()),
            shared: self.raid_is_shared(def, &rule, None),
            reserve: self.reserve_snap(def, &rule),
        }
    }

    /// Заказа больше нет и не будет: однократный выполнен (§12.260) или место
    /// вычищено до дна (§12.546). Спрашивают его автоправило и `raid_is_idle`.
    pub(crate) fn raid_is_over(&self, def: usize, rule: &MissionRule) -> bool {
        (rule.once && self.world.resource::<Raids>().0.contains(&def))
            || self.world.resource::<Reserves>().spent(
                def,
                rule,
                self.world.resource::<ItemRules>(),
            )
    }

    /// Идти сейчас не за чем: заказа больше нет или место ещё не набралось
    /// (§12.550). Одно выражение на снимок, заявку и полевой приказ; правило
    /// автовылазки спрашивает `raid_is_over` — пустое место оно пережидает.
    fn raid_is_idle(&self, def: usize, rule: &MissionRule) -> bool {
        self.raid_is_over(def, rule)
            || self.world.resource::<Reserves>().empty(
                def,
                rule,
                self.world.resource::<ItemRules>(),
            )
    }

    /// Заказ глазами цели: дорога — до её гекса (`aimed`, §12.508), а у логова
    /// и числа — по его ступени (§12.552).
    pub(crate) fn rule_at(&self, def: usize, spot: Option<Hex>) -> Option<MissionRule> {
        let rule = self.world.resource::<MissionRules>().0.get(def)?;
        let rank = self.world.resource::<Lairs>().rank_at(spot);
        let ranked = crate::lairs::ranked(rule, self.world.resource::<LairRules>(), rank);
        let (sites, field) = (
            self.world.resource::<SiteRules>(),
            self.world.resource::<FieldRules>(),
        );
        Some(crate::missions::aimed(&ranked, sites, field, spot).into_owned())
    }

    /// Заказ глазами цели, которую взяла бы заявка без названной (`aim_of`).
    fn order_now(&self, def: usize) -> Option<MissionRule> {
        let aim = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<Lairs>(),
            def,
            None,
        );
        self.rule_at(def, aim.and_then(|(_, spot)| spot))
    }

    /// `order_now` по всем заказам: по ним считаются прогнозы карточек.
    fn orders_now(&self) -> Vec<MissionRule> {
        (0..self.world.resource::<MissionRules>().0.len())
            .filter_map(|def| self.order_now(def))
            .collect()
    }

    /// Порция следующего выполнения при полной доле (§12.349, §12.546) — то же
    /// `Reserves::portion`, что и в `run_missions`.
    ///
    /// Что обещано отрядам, которые место уже разбирают, сюда не входит
    /// (§12.564).
    pub(crate) fn raid_portion(&self, def: usize, rule: &MissionRule) -> Vec<(usize, i32)> {
        let turn = self.world.resource::<RaidTally>().of(def);
        let mut portion = rule.loot_for(turn).to_vec();
        if rule.reserve > 0 {
            for (item, left) in self.raid_claims(def, rule, None).rest {
                for p in portion.iter_mut().filter(|p| p.0 == item) {
                    p.1 = p.1.min(left);
                }
            }
        }
        portion
    }

    /// Кому сколько обещано на месте с запасом (§12.564); `but` — ключ вылазки,
    /// которую не считать.
    fn raid_claims(
        &self,
        def: usize,
        rule: &MissionRule,
        but: Option<(i32, i32)>,
    ) -> crate::missions::Claims {
        let mut q = self.world.try_query::<&Mission>();
        let missions: Vec<&Mission> = q
            .as_mut()
            .map(|q| q.iter(&self.world).collect())
            .unwrap_or_default();
        crate::missions::claims(
            def,
            rule,
            self.world.resource::<RaidTally>().of(def),
            self.world.resource::<Reserves>(),
            self.world.resource::<ItemRules>(),
            self.world.resource::<FieldRules>().step(),
            self.world.resource::<SiteRules>().1,
            missions
                .into_iter()
                .filter(|m| but.is_none_or(|k| m.key() != k)),
        )
    }

    /// Можно ли разбирать место вместе с теми, кто там уже есть (§12.564): у
    /// него есть запас, и после них что-то останется. Одно выражение на заявку,
    /// полевой приказ и снимок.
    fn raid_is_shared(&self, def: usize, rule: &MissionRule, me: Option<(i32, i32)>) -> bool {
        rule.reserve > 0
            && Reserves::worth(
                &self.raid_claims(def, rule, me).rest,
                rule,
                self.world.resource::<ItemRules>(),
            )
    }

    /// Занят ли заказ другим отрядом (§12.59); `me` — вылазка, которая
    /// спрашивает. У зачистки и логова ключ — пара (заказ, гекс): в один гекс
    /// двое не идут, в разные — идут (§12.315, §12.495).
    ///
    /// Отработавший отряд заказа не держит (§12.563), а место с запасом
    /// разбирают вместе, пока на нём есть что обещать следующему (§12.564).
    fn order_taken(
        &mut self,
        def: usize,
        rule: &MissionRule,
        spot: Option<Hex>,
        me: Option<Entity>,
    ) -> bool {
        let per_site = rule.targeted();
        let mut q = self.world.query::<(Entity, &Mission)>();
        let held = q.iter(&self.world).any(|(e, m)| {
            Some(e) != me && m.def == def && !m.done() && (!per_site || m.spot == spot)
        });
        let key = me
            .and_then(|e| self.world.get::<Mission>(e))
            .map(Mission::key);
        held && !self.raid_is_shared(def, rule, key)
    }

    /// Порция идущей вылазки — та, с которой отряд начинал: остаток места
    /// вместе с уже собранным (§12.548).
    fn mission_portion(&self, m: &Mission, rule: &MissionRule) -> Vec<(usize, i32)> {
        if rule.reserve > 0
            && let Some(mine) = self.raid_claims(m.def, rule, None).of(m.key())
        {
            return mine.clone();
        }
        let turn = self.world.resource::<RaidTally>().of(m.def);
        self.world
            .resource::<Reserves>()
            .portion(m.def, rule, turn, &m.got)
    }

    /// Запас места для карточки и карты (§12.546).
    fn reserve_snap(&self, def: usize, rule: &MissionRule) -> Option<ReserveSnap> {
        if rule.reserve <= 0 {
            return None;
        }
        let reserves = self.world.resource::<Reserves>();
        let left = reserves.left(def, rule);
        let (now, whole) = reserves.lying(def, rule, self.world.resource::<ItemRules>());
        let topped = rule
            .loot
            .iter()
            .all(|l| left.contains(&(l.0, l.1 * rule.reserve)));
        let age = reserves.0.get(&def).map_or(0, |r| r.age);
        Some(ReserveSnap {
            portion: self.raid_portion(def, rule),
            share: (now * 100 / whole.max(1)).max(i32::from(now > 0)),
            next: match !topped {
                true => rule.regrows.saturating_sub(age),
                false => 0,
            },
            left,
        })
    }

    /// Базовая ставка ходьбы за тик дороги (§12.507): без «Выносливости» и
    /// сытый — потолок, который прогноз пишет «до −N». Тот же `road_toll`,
    /// которым дорогу оплачивает уход.
    pub(crate) fn walk_rate(&self) -> i32 {
        crate::missions::road_toll(
            self.world.resource::<NeedRules>(),
            self.world.resource::<FoodRules>(),
            self.world.resource::<StatRules>(),
            None,
            None,
        )
    }

    /// Сколько котов ещё возьмёт заказ без своего места (§12.363): предел
    /// `squad_max` минус все, кто записан в идущие по нему вылазки. На
    /// «Пошарить рядом» ходят разом и отряды, и свободные коты, сколько угодно
    /// вылазок, — лишь бы котов в них вместе было не больше предела заказа.
    /// Одно выражение на заявку (`launch_at`) и снимок (`RaidSnap::room`);
    /// у прочих заказов `None` — там вылазка одна на заказ (§12.59).
    pub(crate) fn nearby_room(&mut self, def: usize) -> Option<usize> {
        let rule = self.world.resource::<MissionRules>().0.get(def)?;
        if !rule.nearby {
            return None;
        }
        let most = rule.squad_max;
        // С §12.522 места занимают работники: ждущих рядом заказ не считает.
        let mut q = self.world.query::<(&Squad, &UnitId)>();
        let taken = q
            .iter(&self.world)
            .filter(|(s, id)| {
                self.world
                    .get::<Mission>(s.0)
                    .is_some_and(|m| m.def == def && !m.done() && m.works(&id.0))
            })
            .count();
        Some(most.saturating_sub(taken))
    }

    /// Кто из отряда `cats` работает на заказе (§12.522), по `id`. **Одно
    /// выражение на прогноз и заявку** (инвариант 14).
    ///
    /// Выбор игрока действует, пока отряд тот же и названных не больше
    /// предела; иначе выбирает ядро (`missions::pick_workers`). Предел —
    /// `squad_max`, у «Пошарить рядом» — сколько мест осталось (§12.363). Мест
    /// нет вовсе — считаем по пределу: прогноз нужен и погашенной кнопке, а
    /// заявку отклонит `launch_at`.
    ///
    /// `walk` — сколько отряду идти туда и домой; `None` — дорога с базы.
    fn workers_of(&mut self, cats: &[Entity], def: usize, walk: Option<i32>) -> Vec<Entity> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return cats.to_vec();
        };
        let most = match rule.squad_max {
            0 => usize::MAX,
            n => n,
        };
        let limit = match self.nearby_room(def) {
            Some(room) if room > 0 => room.min(most),
            _ => most,
        };
        if let Some(pick) = self.worker_pick.get(&def)
            && pick.units.len() <= limit
            && {
                let mut crew = self.names_of(cats);
                crew.sort_unstable();
                crew == pick.crew
            }
        {
            let named: Vec<Entity> = cats
                .iter()
                .copied()
                .filter(|&e| {
                    self.world
                        .get::<UnitId>(e)
                        .is_some_and(|u| pick.units.contains(&u.0))
                })
                .collect();
            if named.len() == pick.units.len() {
                return named;
            }
        }
        if cats.len() <= limit {
            return cats.to_vec();
        }
        let walk = walk.unwrap_or_else(|| travel(&rule, self.traits_of(cats)));
        let ready = self.readiness_on(cats, walk, |_, _| rule.toll);
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let skills = self.world.resource::<SkillRules>();
        let items = self.world.resource::<ItemRules>();
        let stats = self.world.resource::<StatRules>();
        let hands = cats
            .iter()
            .filter_map(|&cat| {
                let id = self.world.get::<UnitId>(cat)?.0.clone();
                let gear = self.world.get::<Gear>(cat);
                Some(crate::missions::Hand {
                    cat,
                    force: 1
                        + raid.map_or(0, |s| level_of(skills, self.world.get::<Skills>(cat), s))
                        + items.force_of_gear(gear),
                    guide: guide_of(stats, self.world.get::<Stats>(cat)),
                    abilities: items.grants_of_gear(gear),
                    collects: items.collects_any(gear),
                    tired: ready
                        .iter()
                        .find(|(u, _)| *u == id)
                        .map_or(0, |(_, r)| match r {
                            Readiness::Ready => 0,
                            Readiness::Sleep => 1,
                            Readiness::Never(_) => 2,
                        }),
                    id,
                })
            })
            .collect();
        let samples = self
            .raid_portion(def, &rule)
            .iter()
            .any(|&(i, n)| n > 0 && items.collected(i).is_some());
        let picked = crate::missions::pick_workers(&rule, samples, limit, hands);
        cats.iter()
            .copied()
            .filter(|e| picked.contains(e))
            .collect()
    }

    /// Имена котов по порядку списка.
    fn names_of(&self, cats: &[Entity]) -> Vec<String> {
        cats.iter()
            .filter_map(|&e| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
            .collect()
    }

    /// Работники для записи в вылазку (§12.522): работают все — список пуст.
    fn workers_field(&self, cats: &[Entity], workers: &[Entity]) -> Vec<String> {
        if workers.len() == cats.len() {
            return Vec::new();
        }
        let mut ids = self.names_of(workers);
        ids.sort_unstable();
        ids
    }

    /// Свёртка отряда на заказе (§12.522): приборы работников, тропы любого.
    fn order_traits(&self, cats: &[Entity], workers: &[Entity]) -> Crew {
        crate::missions::order_crew(self.traits_of(workers), self.traits_of(cats))
    }

    /// Состав узла для прогноза и работники на каждый заказ палитры (§12.522).
    fn order_crews(&mut self, x: i32, y: i32) -> (Vec<Entity>, Vec<Vec<Entity>>) {
        let roster = self.roster_of(x, y);
        let cats: Vec<Entity> = self
            .node_crew(&roster)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let count = self.world.resource::<MissionRules>().0.len();
        let workers = (0..count)
            .map(|def| self.workers_of(&cats, def, None))
            .collect();
        (cats, workers)
    }

    /// Чей найм закроет полный успех этого заказа (§12.272): кандидаты, открытые
    /// сейчас, которым сдвинутая репутация перестанет доверять. Сдвиг считает
    /// тот же `sway`, что и конец работы отряда, — с полной долей, потому что
    /// это и есть край, к которому игрок целится.
    pub(crate) fn raid_drops(&mut self, def: usize) -> Vec<usize> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Vec::new();
        };
        if rule.against.is_none() || rule.standing <= 0 {
            return Vec::new();
        }
        let mut after = self.world.resource::<Standing>().clone();
        sway(
            &mut after,
            self.world.resource::<FactionRules>(),
            &rule,
            100,
        );
        let needs: Vec<_> = self
            .world
            .resource::<RecruitRules>()
            .0
            .iter()
            .map(|r| r.needs.clone())
            .collect();
        (0..needs.len())
            .filter(|&r| self.recruit_is_open(r) && !self.recruit_is_hired(r))
            .filter(|&r| !after.covers(&needs[r]))
            .collect()
    }

    /// Открыт ли кандидат — то же выражение, что и в снимке (`RecruitSnap`).
    ///
    /// «Открыт» здесь значит **«его можно позвать»**, а не «его можно оплатить»:
    /// известность и доверие фракции — это ворота, а пустой склад — «пока
    /// нечем». Ровно так же делит причины и панель, пряча нанятого и запертого и
    /// оставляя остальных с причиной словом (§12.94).
    ///
    /// Нанятый в счёт не идёт **намеренно**: найм закрыл бы кандидата, и лента
    /// объявила бы новостью то, что игрок только что сделал сам.
    pub(crate) fn recruit_is_open(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<RecruitRules>().0.get(def).cloned() else {
            return false;
        };
        self.world.resource::<Fame>().0 >= rule.requires
            && self.world.resource::<Standing>().covers(&rule.needs)
    }

    /// Нанят ли кандидат — тем же вопросом, что и `hire`: спрашиваем у самого
    /// кота в мире, а не у отдельного списка нанятых.
    pub(crate) fn recruit_is_hired(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<RecruitRules>().0.get(def).cloned() else {
            return false;
        };
        let mut units = self.world.query::<&UnitId>();
        units.iter(&self.world).any(|u| u.0 == rule.id)
    }

    /// Изучена ли тема — тем же вопросом, что и `start_research`: у темы и
    /// технологии одно имя, и знает его `Techs`, а не отдельный список
    /// изученных.
    pub(crate) fn topic_is_learned(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def).cloned() else {
            return false;
        };
        self.world.resource::<Techs>().knows(&rule.id)
    }

    /// Открыта ли тема для **ленты**: предыдущие технологии на месте, образец,
    /// если он ей нужен, база хоть раз видела (§12.143), **и на карте стоит хотя
    /// бы одна лаборатория** (§12.222).
    ///
    /// Первые двое — те же, что у строки окна и у двери (§12.143): считай их
    /// лента иначе, и новость «новая тема» пришла бы нулевым тиком, когда
    /// показывать ещё нечего, — то есть разошлась бы с экраном ровно так, как
    /// запрещает инвариант 14.
    ///
    /// Третьи — **только у ленты, и это не расхождение, а разные вопросы**
    /// (§12.222). Окно отвечает «чего ждать» и потому обязано показать тему
    /// раньше постройки — иначе пропадёт единственный ответ на «зачем мне
    /// лаборатория». Лента же **предлагает действовать** (§12.120), и её строка
    /// прямо говорит «лаборатория готова к теме»: без единой лаборатории это
    /// неправда, а вместе с пятью другими новостями первой вылазки — ещё и шум.
    /// Ворота эти умеют закрываться (лабораторию сносят), и это правда о мире:
    /// «тема закрылась» лента уже умеет сказать.
    ///
    /// Изученность в счёт не идёт по тому же доводу, что и найм: тема, доведённая
    /// до конца, закрылась бы новостью о собственной победе. Обе шкалы только
    /// растут (технологии не забываются, §12.18; `Seen` не забывает предмет,
    /// §12.131), значит тема умеет открыться и не умеет закрыться — и это
    /// правда о мире, а не упущение.
    pub(crate) fn topic_is_open(&mut self, def: usize) -> bool {
        self.topic_awaits_lab(def) && self.has_lab()
    }

    /// Тема готова ко всему, кроме места: технологии, находка и учёный —
    /// первые трое ворот `topic_is_open` (§12.222). Отдельно её спрашивает
    /// сторож (§12.462): «темы есть, а лаборатории нет» — ровно этот случай.
    pub(crate) fn topic_awaits_lab(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def).cloned() else {
            return false;
        };
        if !self.world.resource::<Techs>().covers(&rule.requires) {
            return false;
        }
        let seen = self.world.resource::<Seen>();
        if !rule.specimen.iter().all(|&(item, _)| seen.saw(item)) {
            return false;
        }
        self.topic_mastered(def)
    }

    /// Дорастал ли хоть кто-то до уровней, которых ждёт тема (§12.259). Одно
    /// выражение на ленту, заявку и снимок (инвариант 14); шкала монотонная,
    /// поэтому открывшаяся тема не закрывается.
    pub(crate) fn topic_mastered(&self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def) else {
            return false;
        };
        let mastery = self.world.resource::<Mastery>();
        rule.mastered
            .iter()
            .all(|&(skill, level)| mastery.reached(skill, level))
    }

    /// Открыт ли рецепт — то же выражение, что и `unlocked` в снимке
    /// (`RecipeSnap`): технология изучена.
    ///
    /// Мастерская и склад в счёт не идут по тому же доводу, что лаборатория у
    /// темы: это «пока нечем», а не «пока нельзя» — и чинится оно стройкой,
    /// про которую окно «Склад» и так говорит красной строкой (§12.100).
    ///
    /// Закрыться рецепт не умеет: технологии не забываются (§12.18). См. шапку
    /// `NewsKind`.
    pub(crate) fn recipe_is_open(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<CraftRules>().0.get(def).cloned() else {
            return false;
        };
        self.world.resource::<Techs>().covers(&rule.requires)
    }

    /// Открыт ли тайл палитры — то же выражение, что и ворота разметки
    /// (`tech_allows`, §12.27), и то же, по которому вид решает, показывать ли
    /// кнопку (§12.126).
    ///
    /// Цена и место в счёт не идут по тому же доводу, что мастерская у рецепта:
    /// «нечем платить» — это «пока нечем», а не «пока нельзя». Закрыться тайл
    /// не умеет: технологии не забываются (§12.18). См. шапку `NewsKind`.
    pub(crate) fn tile_is_open(&mut self, def: usize) -> bool {
        if def >= self.world.resource::<TileRules>().0.len() {
            return false;
        }
        self.tech_allows(def as i16)
    }

    /// Открыт ли заказ вылазки **для ленты** — то есть виден ли он игроку в
    /// штабе. Ровно те же ворота, по которым решает `hiddenRaid` в виде: рост
    /// известности (§12.79), **есть ли у заказа цель** — кого спасать у
    /// вылазки за своим (§12.40), что тушить у зачистки (§12.199), — и **не
    /// горит ли его место** (`reachable`, §12.242, §12.324): с §12.242 заказ
    /// заражённого участка из колонки прячется, а лента об этом не знала и
    /// объявляла «открыт заказ „Логово рейдеров“», когда известность доросла
    /// до заказа, сидящего под очагом.
    ///
    /// Второе выражено одним полем (`possible`) намеренно: вопрос у обоих один
    /// — «существует ли сейчас то, за чем идут», — и оба заказа при отрицании
    /// прячутся. Разными их делает только слово в причине, и то живёт в виде.
    ///
    /// **Доверие фракции сюда не входит, и это не упущение.** Заказ, закрытый
    /// репутацией, из списка не пропадает (§12.79): он остаётся карточкой с
    /// причиной словом — «Полиция +30, у базы −40», — потому что это цель, к
    /// которой игрок идёт. Считай ленту по всем трём воротам разом, и она
    /// разойдётся с экраном в обе стороны: «Логово рейдеров» появляется в
    /// списке по одной известности **молча** (заказчик пока не жалует), а
    /// просевшая репутация объявляет «заказ больше не откликается» про
    /// карточку, которая на экране осталась, — та же ошибка, что новость про
    /// уже нанятого кота.
    ///
    /// Правило общее: **лента говорит о появлении и пропаже, а не о воротах.**
    /// Ворота называет словом сама карточка (§12.53).
    /// Первый открытый заказ, который привезёт невиданный образец (§12.263).
    /// Собираемый предмет (`collected`, §12.260) до освоения сбора (§12.261)
    /// везёт только вылазка-урок, требующая эту возможность: в добыче прочих
    /// он стоит, но без освоенного прибора не упадёт. Порядок — палитра.
    pub(crate) fn raid_bringing(&mut self, specimen: &[(usize, i32)]) -> Option<usize> {
        let on = self.abilities_active();
        let want: Vec<(usize, u64)> = {
            let seen = self.world.resource::<Seen>();
            let items = self.world.resource::<ItemRules>();
            specimen
                .iter()
                .map(|&(i, _)| i)
                .filter(|&i| !seen.saw(i))
                .map(|i| (i, items.collected(i).map_or(0, |a| 1u64 << a) & !on))
                .collect()
        };
        let raids: Vec<(Vec<usize>, u64)> = self
            .world
            .resource::<MissionRules>()
            .0
            .iter()
            .map(|m| (m.loot_items(), m.abilities))
            .collect();
        (0..raids.len()).find(|&def| {
            let (loot, asks) = &raids[def];
            want.iter()
                .any(|&(i, need)| loot.contains(&i) && asks & need == need)
                && self.raid_is_open(def)
        })
    }

    pub(crate) fn raid_is_open(&mut self, def: usize) -> bool {
        let g = self.raid_gates(def);
        g.unlocked && g.possible && g.reachable
    }

    /// Открыт ли предмет — **то же выражение, каким `syncStockWindow` решает,
    /// показывать ли строку** (§12.131): база его видела (`Seen`) или умеет
    /// сделать открытым рецептом. Второй экземпляр этого правила в JS уже есть
    /// и не может не быть (строку прячет вид), поэтому расходиться им нельзя:
    /// новость обязана называть появление строки, а не то, что за ней стоит.
    ///
    /// Умение при этом объявляет **рецепт** («теперь умеем делать …»), и второй
    /// новости о том же в тот же тик не бывает — см. `note_news`.
    pub(crate) fn item_is_open(&mut self, def: usize) -> bool {
        if self.world.resource::<Seen>().saw(def) {
            return true;
        }
        let rules = self.world.resource::<CraftRules>().0.clone();
        let techs = self.world.resource::<Techs>();
        rules
            .iter()
            .any(|r| r.gives.iter().any(|&(i, _)| i == def) && techs.covers(&r.requires))
    }

    /// Открыто ли правило игрока — **та же `opens`, какой считает ворота
    /// снимок** (§12.93, §12.202), и тот же порядок `def`, каким едут ярлыки в
    /// `meta.auto_gates`: и то и другое берётся из `AutoRules::gates`.
    ///
    /// Второй перечень трёх правил рядом с первым — это ровно то «приглашение
    /// перепутать их местами», ради которого §12.93 развела флаги по именованным
    /// полям; здесь у ленты выбора нет (`def` — число), поэтому порядок и живёт
    /// в одном месте.
    ///
    /// Закрытий не бывает: ворота — одна технология, а технологии не
    /// забываются (§12.18), — как у рецепта и у тайла.
    pub(crate) fn rule_is_open(&self, def: usize) -> bool {
        let techs = self.world.resource::<Techs>();
        self.world.resource::<AutoRules>().open_at(def, techs)
    }

    /// Наблюдатель ленты новостей (§12.120): что открылось и что закрылось за
    /// этот тик.
    ///
    /// Стоит в `Sim::tick` **после** цепочки, а не системой в ней, по той же
    /// причине, по которой там же стоят автовылазка и автопродажа (§12.67,
    /// §12.87): ворота считает фасад (`raid_gates`, `recruit_is_open`,
    /// `topic_is_open`), а второй их экземпляр однажды разойдётся с первым —
    /// инвариант 14. После цепочки — потому что новость читает **сложившийся**
    /// тик, дословно `check_goals` (§12.58).
    ///
    /// Крючков в местах, где ворота проверяются (`launch`, `hire`,
    /// `start_research`), нет ни одного и заводить их нельзя: ворота открывает
    /// не команда игрока, а выросшая шкала, — и десять крючков вместо одного
    /// наблюдателя это девять мест, где однажды забудут.
    fn note_news(&mut self) {
        let at = self.world.resource::<SimTime>().tick;
        let counts = [
            self.world.resource::<MissionRules>().0.len(),
            self.world.resource::<RecruitRules>().0.len(),
            self.world.resource::<ResearchRules>().0.len(),
            self.world.resource::<CraftRules>().0.len(),
            self.world.resource::<TileRules>().0.len(),
            self.items.len(),
            // Правила автоматики: палитра у них не из рулсета, а сама
            // `automation:` — три записи, и число живёт рядом с воротами
            // (§12.202).
            AutoRules::COUNT,
            self.world.resource::<LairRules>().camps.len(),
            self.world.resource::<LairRules>().camps.len(),
        ];
        // Базовая линия снимается молча: партия начинается с открытой первой
        // ступени, и объявлять её новостью не о чем. У загруженной партии линия
        // приезжает из снимка, поэтому здесь не пересчитывается.
        let first = !self.world.resource::<News>().started;
        for kind in NewsKind::ALL {
            for def in 0..counts[kind.index()] {
                // **Нанятый — не кандидат вовсе** (§12.120), поэтому наблюдатель
                // не смотрит на него совсем: ни ворот, ни новости, ни отметки
                // состояния. `recruit_is_open` про найм не знает намеренно
                // (иначе найм закрывал бы кандидата сам), но отвечает он на
                // вопрос, которого больше нет: кот на базе, и ни репутация, ни
                // известность про него ничего не решают, а в списке найма его
                // не показывают (§12.94). Спроси тут ворота — и упавшая
                // репутация пострадавшего (§12.43) стала бы новостью про того,
                // кого игрок уже нанял.
                if kind == NewsKind::Recruit && self.recruit_is_hired(def) {
                    continue;
                }
                // **Изученная — не тема вовсе**, по тому же доводу: ей нечего
                // ни открыться, ни закрыться. Ворота лаборатории (§12.222)
                // умеют закрываться, и без этого среза снесённая после
                // последней темы лаборатория объявляла «тема закрылась» по
                // каждой уже пройденной — столбик из двух десятков тикеров
                // про то, чего у игрока никто не отнял.
                if kind == NewsKind::Topic && self.topic_is_learned(def) {
                    continue;
                }
                let open = match kind {
                    NewsKind::Raid => {
                        // Открытый целиком заказ запоминается навсегда
                        // (§12.246): наблюдатель уже здесь и ворота уже
                        // посчитаны, второго прохода не заводим.
                        let open = self.raid_is_open(def);
                        if open && self.raid_gates(def).welcome {
                            self.world.resource_mut::<RaidsMet>().mark(def);
                        }
                        open
                    }
                    NewsKind::Recruit => self.recruit_is_open(def),
                    NewsKind::Topic => self.topic_is_open(def),
                    NewsKind::Recipe => self.recipe_is_open(def),
                    NewsKind::Tile => self.tile_is_open(def),
                    // Ворота предмета — **то же выражение, каким окно «Склад»
                    // решает, показывать ли строку** (§12.131, §12.136): он
                    // «открыт», если побывал в мире базы (`Seen`) **или** его
                    // умеет сделать открытый рецепт. Второе не украшение: по
                    // §12.131 открытый рецепт делает строку видимой заранее —
                    // кнопка «Произвести» живёт в строке выхода, — и без него
                    // лента объявляла «новый ресурс — Аптечка» в тот момент,
                    // когда первая аптечка легла под ноги мастеру, то есть про
                    // строку, которая на экране стояла с нулём уже давно
                    // (§12.145). Закрытий тут не бывает по обеим сторонам:
                    // `Seen` только растёт, технологии не забываются (§12.18).
                    NewsKind::Item => self.item_is_open(def),
                    // Правило игрока (§12.202): изученная автоматика не кладёт
                    // на карту ничего, и без ленты её появление невидимо
                    // целиком — довод §12.126 и §12.136 в третий раз.
                    NewsKind::Rule => self.rule_is_open(def),
                    // Рейдеры сели на стоянку (§12.552), раскрыты они или нет.
                    NewsKind::Lair => {
                        let camp = self.world.resource::<LairRules>().camps[def];
                        self.world.resource::<Lairs>().at(camp).is_some()
                    }
                    NewsKind::LairFound => self.lair_is_found(def),
                };
                let was = self.world.resource::<News>().was_open(kind, def);
                // **Открывшийся рецепт объявляет себя сам** (§12.145): он
                // открывает и свой выход, и в тот же тик рядом встали бы две
                // строки об одном — «теперь умеем делать: Аптечка» и «новый
                // ресурс: Аптечка», обе ведущие в «Склад». Состояние при этом
                // отмечается молча (`set_open` ниже), поэтому приезд самой вещи
                // новостью уже не станет: строка на экране была.
                let dup = kind == NewsKind::Item && open && !self.world.resource::<Seen>().saw(def);
                // **Кандидат звучит один раз за партию** (§12.272): открылся
                // впервые — новость, закрылся или открылся снова — молча.
                // Репутация знаковая (§12.43), и у порога она ходит туда-сюда
                // каждой вылазкой; игрок, держащийся от фракции подальше
                // намеренно, читал бы «не откликается» упрёком. Потерю он
                // видит до решения — в карточке заказа (`RaidSnap::drops`), —
                // а после — строкой причины в «Найме».
                // Уход рейдеров молчит: логово игрок снял сам (§12.552).
                // Севшее и тут же раскрытое (его назвал заказчик) объявляет одна
                // строка — о находке (§12.554).
                let mut quiet = match kind {
                    NewsKind::Lair => !open || self.lair_is_found(def),
                    NewsKind::LairFound => !open,
                    _ => false,
                };
                if kind == NewsKind::Recruit {
                    let mut met = self.world.resource_mut::<RecruitsMet>();
                    quiet = !open || met.met(def);
                    if open {
                        met.mark(def);
                    }
                }
                let mut news = self.world.resource_mut::<News>();
                if !first && open != was && !dup && !quiet {
                    news.push(kind, def, open, at);
                }
                news.set_open(kind, def, open);
            }
        }
        self.world.resource_mut::<News>().started = true;
        self.note_sites();
    }

    /// Стоит ли на этой стоянке раскрытое логово (§12.554).
    fn lair_is_found(&self, camp: usize) -> bool {
        let at = self.world.resource::<LairRules>().camps[camp];
        self.world
            .resource::<Lairs>()
            .at(at)
            .is_some_and(|l| l.known)
    }

    /// Отметить разведанные участки (§12.320) — часть того же наблюдателя,
    /// что лента: ворота заказа считает фасад, и второго их экземпляра не
    /// заводим. Разведан участок с заказом, открытым известностью и
    /// технологией (`raid_is_open`; доверие не спрашивается — строку «нужна
    /// репутация» игрок обязан увидеть на карте), и участок с очагом вместе с
    /// теми, кого заразит следующий шаг его области (§12.494): прогноз называет
    /// их по имени.
    fn note_sites(&mut self) {
        let count = self.world.resource::<SiteRules>().0.len();
        let missions = self.world.resource::<MissionRules>().0.len();
        let mut found: Vec<usize> = Vec::new();
        for def in 0..missions {
            let site = self.world.resource::<MissionRules>().0[def].site;
            if let Some(site) = site
                && self.raid_is_open(def)
            {
                found.push(site);
            }
        }
        {
            let rules = self.world.resource::<SiteRules>();
            let brules = self.world.resource::<BlightRules>();
            let blights = self.world.resource::<Blights>();
            for i in 0..count {
                if on_site(rules, blights, i).is_some() {
                    found.push(i);
                    // Куда поползёт (§12.494) — те же участки, что прогноз
                    // назовёт по имени: тем же `next_step`.
                    if let Some((Step::Spread { hits, .. }, _)) =
                        site_step(brules, rules, blights, i)
                    {
                        found.extend(hits);
                    }
                }
            }
        }
        // Отряд дошёл — место разведано (§12.565), есть там дело или нет.
        let mut q = self.world.query::<&Mission>();
        let scouts: Vec<Hex> = q
            .iter(&self.world)
            .filter(|m| m.gone)
            .map(|m| m.field.at)
            .collect();
        let sites = &self.world.resource::<SiteRules>().0;
        found.extend((0..count).filter(|&i| scouts.contains(&sites[i].at)));
        let mut met = self.world.resource_mut::<SitesMet>();
        for site in found {
            met.mark(site);
        }
    }

    /// Отряд миссии: кто в нём и ушёл ли он уже с базы.
    fn crew_of(&mut self, mission: Entity) -> Vec<(Entity, bool)> {
        let mut q = self.world.query::<(Entity, &Squad, Option<&Away>)>();
        q.iter(&self.world)
            .filter(|(_, squad, _)| squad.0 == mission)
            .map(|(e, _, away)| (e, away.is_some()))
            .collect()
    }

    /// Снять миссию и освободить весь её отряд. Зовётся и по кнопке «Отозвать»,
    /// и когда игрок уводит бойца приказом: состав выбран поимённо, заменить
    /// выбывшего некем, а молча зависшая вылазка хуже честного роспуска.
    fn disband(&mut self, mission: Entity) {
        for (cat_e, _) in self.crew_of(mission) {
            self.world
                .entity_mut(cat_e)
                .remove::<(Squad, Path, Stride)>();
        }
        self.world.entity_mut(mission).despawn();
    }

    /// Что лежит на складе: кучи на клетках с ёмкостью, в порядке обхода карты.
    ///
    /// Порядок задан явно, а не порядком сущностей: обход ECS зависит от истории
    /// вставок, а любой недетерминизм ломает и тесты, и модель времени (§11).
    fn storage_piles(&mut self) -> Vec<(Entity, usize, i32)> {
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let mut piles: Vec<(i32, i32, Entity, usize, i32)> = q
            .iter(&self.world)
            .filter(|(_, p, _)| rules.capacity_of(map.tile_at(p.x, p.y)) > 0)
            .map(|(e, p, s)| (p.y, p.x, e, s.item, s.count))
            .collect();
        piles.sort_unstable_by_key(|&(y, x, ..)| (y, x));
        piles.into_iter().map(|(_, _, e, i, n)| (e, i, n)).collect()
    }

    /// Сколько предмета лежит на складе — им и платят (§12.24).
    fn in_storage(&mut self, item: usize) -> i32 {
        self.storage_piles()
            .iter()
            .filter(|&&(_, i, _)| i == item)
            .map(|&(_, _, n)| n)
            .sum()
    }

    /// Имущество базы по типам, разложенное на три числа (§12.53).
    ///
    /// Одним числом это врало бы: платит **склад** (§12.24), из складского ещё
    /// вычитается обещанное покупателю (§12.50), а кучи на полу и груз в лапах
    /// у базы есть, но заплатить ими нельзя, пока их не убрали. Игрок, который
    /// видит сумму всего, не понимает, почему найм отклонён.
    ///
    /// Считается **здесь**, а не в панели: то же правило вторым экземпляром в
    /// JS однажды разойдётся с `plan_spend` (§12.26).
    ///
    /// **Бронь берётся сырой (`owed`), а груз под сделку числится складским**, а
    /// не валяющимся (§12.69). Причина не в бухгалтерии, а в том, что игрок
    /// видит: товар для продажи кот берёт со склада, и при обычном счёте он на
    /// время ходки перетекал из главного числа в серое — то прыгало вверх, то
    /// падало обратно, да ещё и утверждало про уже проданное, что оно «валяется
    /// и годится на стройку». Здесь эти штуки остаются там, где были: учтёнными.
    /// Главное число тогда падает **один раз, в момент заявки**, и держится до
    /// отгрузки.
    ///
    /// Арифметика от перекладывания не меняется: `(склад + лапы под сделку) −
    /// owed` — это ровно `in_storage − booked`, то есть те же ворота, что у
    /// `Sim::trade` и у `plan_spend`.
    pub(crate) fn stock(&mut self) -> Vec<StockSnap> {
        let booked = self.owed_for_sale();
        let mut loose = vec![0; self.items.len()];
        let mut stored = vec![0; self.items.len()];
        {
            let mut q = self.world.query::<(&Position, &Stack)>();
            let map = self.world.resource::<BaseMap>();
            let rules = self.world.resource::<TileRules>();
            // Складское считает `stored_counts` — одно место на фасад и на цели
            // (§12.53). Пол остаётся здесь: он нужен только панели.
            // `stored_counts` растёт под встреченные типы и короче палитры,
            // если чего-то на складе нет вовсе.
            for (item, n) in stored_counts(q.iter(&self.world), map, rules)
                .into_iter()
                .enumerate()
            {
                if let Some(slot) = stored.get_mut(item) {
                    *slot += n;
                }
            }
            for (p, s) in q.iter(&self.world) {
                if rules.capacity_of(map.tile_at(p.x, p.y)) == 0
                    && let Some(n) = loose.get_mut(s.item)
                {
                    *n += s.count;
                }
            }
            // Груз в лапах — тоже имущество базы, и считать его надо: без него
            // счётчик проседает, пока кот несёт кучу, а это читается как
            // потеря материала. Куда его записать, решает адресат: везомое к
            // посту уже учтено и забронировано, всё прочее поднято с пола или
            // идёт на стройку — то есть неучтённое.
            let mut paws = self.world.query::<(&Carrying, Option<&Haul>)>();
            for (load, haul) in paws.iter(&self.world) {
                let sold = haul.is_some_and(|h| matches!(h.to, HaulTo::Sale(_)));
                let side = match sold {
                    true => &mut stored,
                    false => &mut loose,
                };
                if let Some(n) = side.get_mut(load.item) {
                    *n += load.count;
                }
            }
        }
        let seen = self.world.resource::<Seen>();
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        (0..self.items.len())
            .map(|item| {
                let owed = booked
                    .iter()
                    .find(|&&(i, _)| i == item)
                    .map_or(0, |&(_, n)| n);
                StockSnap {
                    seen: seen.saw(item),
                    understood: items.understood(item, techs),
                    stored: stored[item],
                    loose: loose[item],
                    booked: owed,
                    // `stored + loose` — это ровно `on_base_counts`: обе ветки
                    // выше раскладывают по этим двум числам **все** кучи и
                    // **все** лапы, а куда именно — решает адресат. Минус
                    // `owed` — и получается то самое, что меряет порог
                    // производства (`crafting::pieces_needed`, §12.65).
                    on_base: stored[item] + loose[item] - owed,
                }
            })
            .collect()
    }

    /// Цели партии так, как их видит панель (§12.58).
    ///
    /// Считается **здесь**, а не в JS, по той же причине, что и разбивка склада
    /// (§12.53): счётчик «74 / 100» обязан считаться тем же выражением, каким
    /// цель засчитывается (`goals::progress_of`). Второй экземпляр правила в
    /// панели однажды разойдётся с системой, и игрок увидит полную полоску у
    /// незакрытой цели.
    pub(crate) fn goals(&mut self) -> Vec<GoalSnap> {
        let rules = self.world.resource::<GoalRules>().0.clone();
        let stored = {
            let mut q = self.world.query::<(&Position, &Stack)>();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            stored_counts(q.iter(&self.world), map, tiles)
        };
        let built = built_counts(self.world.resource::<BaseMap>());
        let cats = self.world.query::<&UnitId>().iter(&self.world).count() as i32;
        let facts = WorldFacts {
            techs: self.world.resource::<Techs>(),
            raids: self.world.resource::<Raids>(),
            crafted: self.world.resource::<Crafted>(),
            earned: self.world.resource::<Earned>(),
            standing: self.world.resource::<Standing>(),
            money: self.world.resource::<Money>(),
            cats,
            stored,
            built,
        };
        let tick = self.world.resource::<SimTime>().tick;
        let mode = *self.world.resource::<GameMode>();
        let clock = self.clock_start();
        let taken = self.world.resource::<Goals>();
        rules
            .iter()
            .enumerate()
            .filter_map(|(def, rule)| {
                let done = taken.taken(def);
                // Скрытая и невзятая наружу не уходит вовсе: прятать её в JS
                // значит объявить её в devtools (§12.28).
                if rule.kind == GoalKind::Hidden && done.is_none() {
                    return None;
                }
                // Та же дверь у цели, ждущей своей очереди (§12.209): пока
                // предшественник не взят, цели нет ни в панели, ни в счётчике
                // взятых — ровно так же, как её нет для `check_goals`.
                // Взятая показывается всегда — как и скрытая: игрок её уже
                // видел, и спрятать её обратно значило бы отнять сделанное.
                if done.is_none() && rule.after.is_some_and(|prev| taken.taken(prev).is_none()) {
                    return None;
                }
                // Цели со сроком в свободной игре нет (§12.465) — тем же
                // выражением, каким её не берёт `check_goals`.
                if !mode.keeps(rule) {
                    return None;
                }
                let (have, need) = progress_of(&rule.tests, &facts);
                Some(GoalSnap {
                    def,
                    done: done.is_some(),
                    at: done.map_or(0, |t| t.at),
                    have,
                    need,
                    kind: match rule.kind {
                        GoalKind::Required => "required",
                        GoalKind::Optional => "optional",
                        GoalKind::Hidden => "hidden",
                    },
                    // Абсолютный тик (§12.501): в рулсете срок — длительность
                    // от конца пролога, а панели нужен день, когда он выйдет.
                    before: crate::goals::last_tick(rule, clock).unwrap_or(0),
                    // Часы ещё стоят: срок есть, но не начался (§12.501).
                    waiting: rule.before.is_some() && clock.is_none(),
                    // Просрочку считает ядро, а не панель: то же выражение, каким
                    // `check_goals` перестаёт цель брать (инвариант 14).
                    expired: done.is_none() && crate::goals::expired(rule, clock, tick),
                    parts: done.map(|t| t.parts.clone()).unwrap_or_default(),
                    // Счёт по каждому условию связки (§12.465): итог испытания
                    // называет, чего и сколько не хватило, тем же `one_progress`,
                    // из которого складывается узкое место выше.
                    steps: rule
                        .tests
                        .iter()
                        .map(|test| one_progress(test, &facts))
                        .collect(),
                })
            })
            .collect()
    }

    /// Хватает ли на складе на весь набор — **за вычетом брони** (§12.50).
    ///
    /// Считает то же, что и `plan_spend` при самой оплате: разойдись они, и
    /// панель показывала бы живую кнопку, которую фасад отклоняет молча.
    fn storage_covers(&mut self, cost: &[(usize, i32)]) -> bool {
        let booked = self.booked_for_sale();
        cost.iter().all(|&(item, need)| {
            let reserved = booked
                .iter()
                .find(|&&(i, _)| i == item)
                .map_or(0, |&(_, n)| n);
            self.in_storage(item) - reserved >= need
        })
    }

    /// Списать набор со склада. Либо снимается всё, либо ничего: половинчатая
    /// оплата оставила бы игрока и без предметов, и без кота.
    ///
    /// Сам расчёт живёт в `plan_spend` и общий с производством, которое платит
    /// из системы (§12.30): две арифметики списания однажды разошлись бы на
    /// порядке обхода куч.
    fn spend_from_storage(&mut self, cost: &[(usize, i32)]) -> bool {
        let piles = self.storage_piles();
        let booked = self.booked_for_sale();
        let Some(takes) = plan_spend(&piles, cost, &booked) else {
            return false;
        };
        for (pile_e, taken) in takes {
            let count = self.world.get::<Stack>(pile_e).map_or(0, |s| s.count);
            if taken >= count {
                self.world.entity_mut(pile_e).despawn();
            } else if let Some(mut stack) = self.world.get_mut::<Stack>(pile_e) {
                stack.count -= taken;
            }
        }
        true
    }

    /// Снять с кота текущую задачу, освободив всё, что она держала.
    ///
    /// Одно место на всех, кто задачу отбирает — приказ игрока и заявка на
    /// вылазку. Забыть освободить чертёж можно ровно однажды, и площадка после
    /// этого навсегда останется за котом, который давно занят другим (§12.15).
    fn release_task(&mut self, cat: Entity) {
        if let Some(bp_e) = self.world.get::<Assignment>(cat).map(|a| a.0)
            && let Some(mut bp) = self.world.get_mut::<Blueprint>(bp_e)
        {
            bp.assignee = None;
        }
        // Подвоз освобождать нечего: носильщиков у адресата столько, сколько
        // котов к нему идёт, и записаны они у себя, а не у него (§12.48). Снять
        // с кота `Haul` (ниже) — и есть всё освобождение.
        if let Some(topic_e) = self.world.get::<Researching>(cat).map(|r| r.0)
            && let Some(mut topic) = self.world.get_mut::<Research>(topic_e)
        {
            topic.assignees.retain(|&e| e != cat);
        }
        // У заказа освобождаем **только исполнителя**: ячейка станка — свойство
        // самого заказа, а не задачи кота (§12.96), и снятая здесь потеряла бы
        // станок вместе с оплаченным материалом.
        if let Some(order_e) = self.world.get::<Crafting>(cat).map(|c| c.0)
            && let Some(mut order) = self.world.get_mut::<Craft>(order_e)
        {
            order.assignee = None;
        }
        // Груз кот при этом не бросает: донесёт, когда снова возьмётся за
        // доставку (§12.15). Сон и учёба снимаются — это осознанные действия
        // (§12.20, §12.18); парту при этом отпускает сам снятый `Study`, а
        // пациента — `assign_treat`, заметив пропажу `Treating` (§12.37).
        //
        // А вот **лечение приказом не отменяется**: раненый не «занят делом»,
        // которое можно бросить, он не может работать. Игрок волен увести его
        // куда угодно — лечиться кот будет и там, просто без койки (§12.37).
        // `OnDuty` снимается приказом наравне со всеми: «иди туда» уводит кота
        // и от рации. **Приписку (`Posted`) приказ не снимает** (§12.60) — она
        // конфигурация, и кот вернётся на узел, как только освободится, ровно
        // как тема исследования переживает уход учёного спать. Без отдельной
        // команды отмены это дало бы кота-йо-йо, поэтому она и есть (`unpost`).
        self.world.entity_mut(cat).remove::<(
            Assignment,
            Haul,
            Rest,
            Study,
            Researching,
            Crafting,
            Equipping,
            Eating,
            Treating,
            OnDuty,
            Path,
            Stride,
        )>();
    }

    /// Карта с наложенными чертежами — то, по чему считает правило доступа
    /// (§12.111): разметка обещает тайл, и обещанное правило видеть обязано.
    fn plan(&mut self) -> Plan {
        let mut q = self.world.query::<&Blueprint>();
        let planned: Vec<(i32, i32, i16)> = q
            .iter(&self.world)
            .map(|bp| (bp.x, bp.y, bp.tile))
            .collect();
        let mut plan = Plan::of(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            planned.into_iter(),
        );
        // Свободные слоты стоящих объектов (§12.283): на них не строят, а
        // соседям они шумят тем же, что сам объект.
        let mut q = self.world.query::<&Structure>();
        let placed: Vec<(usize, (i32, i32), u8)> = q
            .iter(&self.world)
            .map(|s| (s.def, s.anchor, s.rot))
            .collect();
        let rules = self.world.resource::<StructureRules>();
        for (def, anchor, rot) in placed {
            let Some(rule) = rules.0.get(def) else {
                continue;
            };
            let zone = rule.slot_zone();
            for (x, y) in rule.slots_at(anchor, rot) {
                plan.reserve(x, y, zone);
            }
        }
        plan
    }

    /// Разметка карты по объектам (§12.161). Близнец `plan()`: тот собирает
    /// «как будет» по чертежам, этот — «чьё это» по штампам.
    pub(crate) fn owners(&mut self) -> Owners {
        let mut q = self.world.query::<&Structure>();
        let list: Vec<(usize, (i32, i32), u8, u32)> = q
            .iter(&self.world)
            .map(|s| (s.def, s.anchor, s.rot, s.serial))
            .collect();
        Owners::of(
            self.world.resource::<BaseMap>(),
            self.world.resource::<StructureRules>(),
            list.into_iter(),
        )
    }

    /// Видела ли база предмет — для ворот находки (`sighted`, §12.210).
    ///
    /// Личную вещь (§12.256) `note_seen` в `Seen` не пишет намеренно: она не
    /// ресурс базы, и строка «Анализатор 0» в «Ресурсах» с новостью «новый
    /// ресурс» говорили бы о том, чем база не располагает. Но ворота находки
    /// спрашивают другое — «пришло ли это на базу», — и лабораторию открывает
    /// именно анализатор Антенны (§12.434). Поэтому личная вещь считается
    /// виденной, пока её носит кот базы. Монотонность не страдает: личную вещь
    /// не снять, не сносить и не потерять (§12.256), а котов игра не теряет —
    /// пленный тоже кот базы, и вещь при нём.
    fn sighted(&mut self, item: usize) -> bool {
        if self.world.resource::<Seen>().saw(item) {
            return true;
        }
        if !self.world.resource::<ItemRules>().personal(item) {
            return false;
        }
        self.world
            .query::<&Gear>()
            .iter(&self.world)
            .any(|gear| gear.has(item))
    }

    /// Открыта ли постройка этого тайла. **Одно выражение на все ворота**
    /// (§12.27, §12.210): его зовут разметка, маска превью, лента новостей и
    /// палитра вида, и второй экземпляр показал бы кнопку, которую фасад
    /// отклонит (инвариант 14).
    ///
    /// Ворот трое, и каждые отвечают на своё. **Технология** — «база доросла»
    /// (§12.27). **Находка** — «база эту вещь видела» (§12.210): наукой такое
    /// не выразить, потому что сама наука стоит за лабораторией. **Постройка**
    /// — «на базе уже есть то, к чему это ответ»: парта приезжает после
    /// лаборатории, которой некому работать.
    ///
    /// Ни одни из трёх не умеют закрываться обратно: технологии не забываются
    /// (§12.18), `Seen` только растёт (§12.131), а снесённая постройка… умеет,
    /// и это единственное исключение — но снос обратим тем же кликом, а
    /// закрывшийся тайл в палитре игрок прочтёт как ответ на свой же снос.
    fn tech_allows(&mut self, tile: i16) -> bool {
        let rules = self.world.resource::<TileRules>();
        let tech_ok = match rules.tech_of(tile) {
            Some(tech) => self.world.resource::<Techs>().knows(tech),
            None => true,
        };
        if !tech_ok {
            return false;
        }
        let sighted = rules.sighted_of(tile).to_vec();
        if !sighted.iter().all(|&item| self.sighted(item)) {
            return false;
        }
        let rules = self.world.resource::<TileRules>();
        // Учёный, до которого дорос хоть кто-то (§12.257; с §12.259 так закрыта тема, а не парта): нужен тот,
        // кому есть чему учить. Шкала монотонная — плен учёного парту не уносит.
        let mastery = self.world.resource::<Mastery>();
        if !rules
            .mastered_of(tile)
            .iter()
            .all(|&(skill, level)| mastery.reached(skill, level))
        {
            return false;
        }
        // Выполненный заказ (§12.349) — журнал `Raids`, только растёт.
        if let Some(def) = rules.raided_of(tile)
            && !self.world.resource::<Raids>().0.contains(&def)
        {
            return false;
        }
        let rules = self.world.resource::<TileRules>();
        // Дошёл ли кот хоть раз до названного тайла (§12.376) — шкала `Reached`.
        if let Some(target) = rules.reached_of(tile)
            && !self.world.resource::<Reached>().has(target)
        {
            return false;
        }
        match rules.after_of(tile) {
            // «Стоял ли такой тайл хоть раз» — журнал застройки, а не текущая
            // карта (§12.220): открывшаяся ступень палитры не закрывается, как
            // не забываются технологии (§12.18) и находки. Снос лаборатории
            // ради детали иначе уносил бы парту вместе с новостью о ней.
            Some(prev) => self.tile_was_built(prev),
            None => true,
        }
    }

    /// Можно ли разобрать то, что стоит на клетке (§12.372): тайл палитры —
    /// только когда он открыт для стройки; клетку вне палитры (`internal`:
    /// завал, детали штампов) — всегда.
    ///
    /// Без этого на старте, где не строится ничего, ластик снимал бы пол
    /// комнаты и единственный шлюз, а вернуть их было бы нечем — партия
    /// запиралась бы одним мазком. Ворота стройки монотонны (технологии,
    /// находки, журналы), поэтому однажды открытое разбирается всегда — как
    /// и до §12.372.
    pub(crate) fn may_dismantle(&mut self, x: i32, y: i32) -> bool {
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        // Руина (§12.376) не сносится никогда: сломанный шлюз — основа выхода.
        if self.world.resource::<TileRules>().is_fixed(tile) {
            return false;
        }
        if tile < 0 || self.world.resource::<TileRules>().is_internal(tile) {
            return true;
        }
        self.tech_allows(tile)
    }

    /// Стоял ли на карте хоть раз такой тайл (§12.210, §12.220).
    ///
    /// Не то же, что `GoalTest::Tile`: цель меряет мир **сейчас** (её можно
    /// потерять сносом), ворота палитры — память мира о случившемся.
    fn tile_was_built(&self, tile: i16) -> bool {
        self.world.resource::<BaseMap>().was_erected(tile)
    }

    /// Сущность темы по индексу записи; `None` — эту тему сейчас не изучают.
    ///
    /// Спрашивают **по `def`**, а не «идёт ли хоть какая-то тема» (§12.132):
    /// тем теперь столько, сколько лабораторий. Ключ при этом однозначен, в
    /// отличие от заказа: двух тем на один `def` не бывает никогда — тема
    /// одноразова и необратима (§12.18), и `cancel_research` поэтому осталась
    /// адресуемой темой, а не клеткой.
    fn topic_of(&mut self, def: usize) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Research)>();
        q.iter(&self.world)
            .find(|(_, t)| t.def == def)
            .map(|(e, _)| e)
    }

    /// Есть ли на базе клетка лаборатории — без неё работать негде.
    fn has_lab(&mut self) -> bool {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .any(|(x, y)| rules.is_lab(map.tile_at(x, y)))
    }

    /// Есть ли на базе кот с таким уровнем «Науки» — это допуск, а не скорость
    /// (§12.18): без него тему не возьмёт никто и никогда.
    fn has_scientist(&mut self, level: i32) -> bool {
        self.count_scientists(level, false) > 0
    }

    /// То же, но **только среди тех, кто на базе** (§12.135): ушедший в поле не
    /// возьмётся за тему, и `assign_research` его не видит (`Without<Away>`).
    ///
    /// Два вопроса, а не один: «есть ли у базы такой кот» решает заявку —
    /// отказывать из-за того, что учёный сейчас в поле, значило бы отменять
    /// решение игрока по временной причине, — а «есть ли он **сейчас**»
    /// объясняет, почему заведённая тема стоит. Второе без первого читается как
    /// «допуска нет», хотя он есть.
    pub(crate) fn has_scientist_home(&mut self, level: i32) -> bool {
        self.count_scientists(level, true) > 0
    }

    fn count_scientists(&mut self, level: i32, home_only: bool) -> usize {
        let Some(science) = self.world.resource::<SkillRules>().index_of(SKILL_SCIENCE) else {
            // Домена нет вовсе — тему без допуска возьмёт кто угодно, а с
            // допуском не возьмёт никто.
            return match level <= 0 {
                true => 1,
                false => 0,
            };
        };
        let mut q = self
            .world
            .query_filtered::<(Option<&Skills>, Option<&Away>), With<UnitId>>();
        let rules = self.world.resource::<SkillRules>();
        q.iter(&self.world)
            .filter(|(_, away)| !(home_only && away.is_some()))
            .filter(|(skills, _)| level_of(rules, *skills, science) >= level)
            .count()
    }

    /// Клетки торговых постов в порядке обхода карты — он фиксирован, значит
    /// выбор ячейки детерминирован (§11), как и выбор узла связи в
    /// `relay_cells`.
    fn post_cells(&mut self) -> Vec<(i32, i32)> {
        let owners = self.owners();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        slot_cells(map, rules, &owners, TileRules::is_trade_post)
    }

    /// Сколько на базе торговых постов — **счёт, а не факт** (§12.55).
    ///
    /// С §12.68 пост — **место, а не лицензия**: ячейка занята сделкой от клика
    /// до вывоза. Но счётность осталась ровно та же, и второй пост по-прежнему
    /// даёт второе окно, — иначе он остаётся декорацией, как бездонный склад до
    /// того, как `capacity` дал складской комнате смысл (§12.16). Рабочим местом
    /// пост при этом не стал: коты к нему **возят**, а возить не значит работать.
    fn trade_posts(&mut self) -> usize {
        self.post_cells().len()
    }

    /// Свободная ячейка под новую сделку — первая по обходу карты, или `None`.
    ///
    /// Ячейка занята, если на ней уже стоит сделка **или** на ней лежит куча:
    /// привезённое покупателю освобождает пост только вывозом (§12.68), и это
    /// то самое давление на логистику, ради которого гараж и заведён. Ленивый
    /// подвоз затыкает торговлю — обратимо и своими силами.
    fn free_post_cell(&mut self) -> Option<(i32, i32)> {
        let taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Deal>();
            q.iter(&self.world).map(|d| d.cell).collect()
        };
        let piles: Vec<(i32, i32)> = {
            let mut q = self.world.query_filtered::<&Position, With<Stack>>();
            q.iter(&self.world).map(|p| (p.x, p.y)).collect()
        };
        self.post_cells()
            .into_iter()
            .find(|c| !taken.contains(c) && !piles.contains(c))
    }

    /// Сколько влезает в контейнер этой клетки; ноль — без предела (§12.90).
    ///
    /// Спрашивается **по клетке, а не вообще**: посты могут быть разными, и
    /// предел у сделки — свойство той ячейки, в которую она ляжет.
    fn lot_at(&mut self, (x, y): (i32, i32)) -> i32 {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        rules.lot_of(map.tile_at(x, y))
    }

    /// Открыта ли автоматика — по правилу на каждое: `(сбыт, производство,
    /// вылазки, учёба, уборка)`, §12.93, §12.314, §12.401.
    ///
    /// Одно место на снимок и на тесты: снапшот на хосте не собрать, а три
    /// почти одинаковых флага рядом — приглашение перепутать их местами, и
    /// заметить это можно было бы только по молча не работающей строке.
    pub(crate) fn auto_gates_open(&self) -> (bool, bool, bool, bool, bool) {
        let gates = self.world.resource::<AutoRules>();
        let techs = self.world.resource::<Techs>();
        (
            gates.sales_open(techs),
            gates.crafting_open(techs),
            gates.raids_open(techs),
            gates.study_open(techs),
            gates.tidy_open(techs),
        )
    }

    /// Убирают ли коты сами прямо сейчас — тумблер и ворота (§12.401).
    pub(crate) fn tidies(&self) -> bool {
        self.world.resource::<AutoRules>().tidies(
            self.world.resource::<AutoTidy>(),
            self.world.resource::<Techs>(),
        )
    }

    /// Предел одной сделки прямо сейчас — контейнер той ячейки, которую займёт
    /// следующая заявка (§12.90). Ноль — предела нет.
    ///
    /// Свободной ячейки может не быть вовсе; тогда берём первый пост, чтобы
    /// интерфейсу было чем подписать кнопку. Это **не** ворота: ворота считает
    /// `trade` по той клетке, которую и займёт, — второй их экземпляр в JS
    /// однажды разойдётся с фасадом (§12.26).
    fn post_lot(&mut self) -> i32 {
        let cell = self
            .free_post_cell()
            .or_else(|| self.post_cells().into_iter().next());
        cell.map_or(0, |c| self.lot_at(c))
    }

    /// Сколько на базе мест брифинга — потолок одновременных вылазок (§12.279).
    ///
    /// Третье применение «комната = слот» после мастерской и поста. До §12.279
    /// счёт вёл гараж (§12.152), а ещё раньше рация (§12.59); теперь отряд
    /// принадлежит столу, за которым собирается, а шлюз — только дверь.
    fn node_count(&mut self) -> usize {
        self.node_cells_of().len()
    }

    /// Места брифинга в порядке обхода карты — он фиксирован, значит и номер
    /// отряда, и очередь заявок детерминированы (§11). Список один на фасад и
    /// на систему: считает его `missions::node_cells`.
    pub(crate) fn node_cells_of(&mut self) -> Vec<(i32, i32)> {
        let owners = self.owners();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        node_cells(map, rules, &owners)
    }

    /// Шлюзы поклеточно в порядке обхода карты (§12.279): двери, а не слоты.
    pub(crate) fn exit_cells_of(&mut self) -> Vec<(i32, i32)> {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        exit_cells(map, rules)
    }

    /// Клетки раций в порядке обхода карты. С §12.152 они больше не считают
    /// слоты и не держат состав — только связь (§12.60), — но список нужен
    /// снимку: панель говорит, сколько раций есть и сколько из них с дежурным.
    pub(crate) fn relay_cells(&mut self) -> Vec<(i32, i32)> {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        crate::relay::relay_cells(map, rules).collect()
    }

    /// Место брифинга, за которым сейчас нет вылазки. Занятость держит сама `Mission`
    /// (`Mission::node`), отдельного реестра нет — ровно как ячейку станка
    /// держит `Craft::cell`, а лежанку `Rest::spot` (§12.55, §12.96, §12.152).
    ///
    /// **Куча добычи на гараже занятостью не считается** (§12.152). Проверка
    /// «клетка пуста» есть ровно у торгового поста (§12.98) и заведена под его
    /// контейнер; здесь она заперла бы вылазки насмерть при полном складе —
    /// уборке некуда везти, а команды «выбросить» в игре нет.
    ///
    /// С §12.469 стол берёт **вылазка**, а не отряд: ближайший к `from` (к
    /// составу), при равенстве — раньше построенный (порядок `node_cells`).
    /// `from` не назван — первый свободный.
    fn free_node_cell(&mut self, from: Option<(i32, i32)>) -> Option<(i32, i32)> {
        let taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .filter(|m| !m.solo)
                .map(|m| m.node)
                .collect()
        };
        let free: Vec<(i32, i32)> = self
            .node_cells_of()
            .into_iter()
            .filter(|cell| !taken.contains(cell))
            // Стол отряда на автоповторе занят и между вылазками (§12.525).
            .filter(|&cell| !self.world.resource::<AutoRaids>().holds(cell))
            .collect();
        let Some(from) = from else {
            return free.first().copied();
        };
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let reach = Reach::all(map, tiles, from);
        free.iter()
            .enumerate()
            .min_by_key(|&(i, c)| (reach.dist_at(c.0, c.1).unwrap_or(i32::MAX), i))
            .map(|(_, &c)| c)
    }

    /// Ключи отрядов по номерам (§12.469).
    pub(crate) fn squad_keys(&mut self) -> Vec<(i32, i32)> {
        self.world.resource::<Teams>().keys()
    }

    /// Ключ отряда по адресу (§12.469). Адрес — ключ отряда или, как до
    /// §12.469, клетка стола: тогда это отряд, которого звали этим столом
    /// (`Team::alias`); `create` заводит такой, если его нет. Старые сейвы и
    /// тесты адресуют отряд столом, а выбор стола для вылазки от этого не
    /// зависит.
    pub(crate) fn squad_at(&mut self, x: i32, y: i32, create: bool) -> Option<(i32, i32)> {
        if x == TEAM_X {
            return self.world.resource::<Teams>().get((x, y)).map(|_| (x, y));
        }
        if !self.node_cells_of().contains(&(x, y)) {
            return None;
        }
        if let Some(key) = self.world.resource::<Teams>().by_alias((x, y)) {
            return Some(key);
        }
        create.then(|| self.world.resource_mut::<Teams>().add(Some((x, y))))
    }

    /// Старый сейв (до §12.469) отрядов не знает: стол, на котором что-то
    /// висит, — состав, радист, правило или имя, — становится отрядом, и всё
    /// это вместе с его вылазкой переезжает со стола на отряд (ушедший отряд
    /// стол помнит составом: `Enlisted` вылазку переживает). Вылазку саму по
    /// себе признаком не берём: у нового снимка без отрядов это свободные
    /// коты за столом, и отряда у неё нет. По той же причине не в счёт её
    /// дежурный — приписка с `lent` (§12.533): старый сейв таких не знал.
    /// Пустой стол отряда не приводит (§12.470): отряды заводит игрок, а пустой «Отряд 1» в штабе только
    /// загораживал свободных котов. Зовёт его одна загрузка.
    fn adopt_tables(&mut self) {
        if self.world.resource::<Teams>().issued > 0 {
            return;
        }
        let cells = self.node_cells_of();
        for cell in cells {
            let name = self
                .node_structure(cell.0, cell.1)
                .and_then(|e| self.world.get::<Structure>(e))
                .map(|s| s.name.clone())
                .unwrap_or_default();
            let held = !name.is_empty()
                || self
                    .world
                    .query::<&Enlisted>()
                    .iter(&self.world)
                    .any(|e| e.spot == cell)
                || self
                    .world
                    .query::<&Posted>()
                    .iter(&self.world)
                    .any(|p| !p.lent && p.spot == cell)
                || self
                    .world
                    .resource::<AutoRaids>()
                    .of(cell.0, cell.1)
                    .is_some();
            if !held {
                continue;
            }
            let key = self.world.resource_mut::<Teams>().add(Some(cell));
            if let Some(t) = self.world.resource_mut::<Teams>().get_mut(key) {
                t.name = name;
            }
            {
                let mut q = self.world.query::<&mut Enlisted>();
                for mut e in q.iter_mut(&mut self.world) {
                    if e.spot == cell {
                        e.spot = key;
                    }
                }
            }
            {
                let mut q = self.world.query::<&mut Posted>();
                for mut p in q.iter_mut(&mut self.world) {
                    if p.spot == cell {
                        p.spot = key;
                    }
                }
            }
            {
                let mut q = self.world.query::<&mut Mission>();
                for mut m in q.iter_mut(&mut self.world) {
                    if m.solo {
                        continue;
                    }
                    if m.node == cell && m.crew.is_none() {
                        m.crew = Some(key);
                    }
                    for j in m.joined.iter_mut() {
                        if *j == cell {
                            *j = key;
                        }
                    }
                }
            }
            for r in self.world.resource_mut::<AutoRaids>().0.iter_mut() {
                for t in r.teams.iter_mut().filter(|t| **t == cell) {
                    *t = key;
                }
            }
        }
    }

    /// Адрес отряда, данный клеткой стола, — в ключ (§12.469), без заведения
    /// нового. Прочее (ключ, `NEARBY_AT`) — как есть.
    pub(crate) fn alias(&mut self, x: i32, y: i32) -> (i32, i32) {
        if x == TEAM_X {
            return (x, y);
        }
        self.world
            .resource::<Teams>()
            .by_alias((x, y))
            .unwrap_or((x, y))
    }

    /// Есть ли отряд с этим ключом (§12.469).
    fn is_squad(&self, key: (i32, i32)) -> bool {
        self.world.resource::<Teams>().get(key).is_some()
    }

    /// Объект-стол, держащий отряд этой клетки (§12.300). Отряд адресуется
    /// первой клеткой объекта, а объект узнаётся по номеру постановки: он у
    /// стоящих объектов уникален (§12.284). Одиночная клетка без объекта
    /// (`set_gate` в тестах) объекта не имеет — и имени тоже.
    fn node_structure(&mut self, x: i32, y: i32) -> Option<Entity> {
        let serial = self.owners().serial_at(x, y)?;
        let mut q = self.world.query::<(Entity, &Structure)>();
        q.iter(&self.world)
            .find(|(_, s)| s.serial == serial)
            .map(|(e, _)| e)
    }

    /// Имена отрядов, как их видит игрок, в порядке отрядов (§12.300):
    /// данное игроком или номерное. Одно выражение на снимок и ворота имени.
    pub(crate) fn squad_labels(&mut self) -> Vec<String> {
        self.world
            .resource::<Teams>()
            .list
            .iter()
            .map(|t| squad_label(t.serial as usize, &t.name))
            .collect()
    }

    /// Свободно ли **это** место брифинга: вылазки за ним сейчас нет.
    ///
    /// С §12.469 по ключу отряда — «дома ли отряд», по клетке стола — «свободен
    /// ли стол».
    fn node_is_free(&mut self, x: i32, y: i32) -> bool {
        let team = x == TEAM_X;
        let mut q = self.world.query::<&Mission>();
        !q.iter(&self.world).any(|m| {
            if team {
                m.carries((x, y))
            } else {
                m.holds((x, y))
            }
        })
    }

    /// Кто из группы идёт, по `id` (§12.524): её состав без тех, кого игрок
    /// оставил дома (`stay_pick`), а у группы в деле — те, кого она отправила.
    /// Одно выражение на прогноз, сбор и заявку.
    pub(crate) fn roster_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let mut crew = self.members_of(x, y);
        let key = self.alias(x, y);
        let viewed = self.crew_view.as_ref().is_some_and(|(at, _)| *at == (x, y));
        let out = !viewed && {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world).any(|m| m.carries(key))
        };
        if out {
            let mut q = self.world.query_filtered::<&UnitId, With<Squad>>();
            let gone: Vec<String> = q.iter(&self.world).map(|id| id.0.clone()).collect();
            crew.retain(|id| gone.contains(id));
        } else {
            crew.retain(|id| !self.stay_pick.contains(id));
        }
        crew
    }

    /// Постоянный состав отряда этого узла, по `id` (§12.61).
    ///
    /// Порядок — по `id` кота, а не по обходу сущностей: тот зависит от истории
    /// вставок и недетерминирован (§11, инвариант 9), а состав едет и в панель,
    /// и в `launch`, где длина списка сверяется с заказом.
    fn members_of(&mut self, x: i32, y: i32) -> Vec<String> {
        // Прогноз «Пошарить рядом» (§12.349): состав подменён.
        if let Some((at, ids)) = &self.crew_view
            && *at == (x, y)
        {
            return ids.clone();
        }
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<(&UnitId, &Enlisted)>();
        let mut crew: Vec<String> = q
            .iter(&self.world)
            .filter(|(_, e)| e.spot == (x, y))
            .map(|(id, _)| id.0.clone())
            .collect();
        crew.sort_unstable();
        crew
    }

    /// Клетки мастерских в порядке обхода карты — он фиксирован, значит выбор
    /// ячейки детерминирован (§11), как у постов и узлов связи.
    fn shop_cells(&mut self) -> Vec<(i32, i32)> {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .filter(|&(x, y)| rules.is_shop(map.tile_at(x, y)))
            .collect()
    }

    /// Сколько на базе мастерских. Тоже счёт: станок — слот заказа (§12.55).
    fn shops(&mut self) -> usize {
        self.shop_cells().len()
    }

    /// Свободная ячейка лаборатории под новую тему — первая по обходу карты.
    ///
    /// Близнец `free_shop_cell` (§12.132): с §12.132 тема, как заказ и сделка,
    /// живёт **в ячейке** и держит её до последнего очка работы. Считает это
    /// одно место на фасад и снимок — `research::free_lab`; правила-порога у
    /// науки нет, так что третьего зова не появится.
    fn free_lab_cell(&mut self) -> Option<(i32, i32)> {
        let taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Research>();
            q.iter(&self.world).map(|t| t.cell).collect()
        };
        let owners = self.owners();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        crate::research::free_lab(map, rules, &owners, &taken)
    }

    /// Свободная ячейка под новый заказ — первая по обходу карты, или `None`.
    ///
    /// Близнец `free_post_cell` (§12.68): с §12.96 заказ живёт **в ячейке**, а
    /// не ищет себе станок, и занимает её от заявки до последней штуки. Кучи,
    /// в отличие от поста, ячейку не занимают: готовое ложится под ноги мастеру
    /// и уезжает уборкой, а работать он продолжает там же (§12.30).
    ///
    /// Считает это одно место на фасад, правило и снимок — `crafting::free_shop`.
    fn free_shop_cell(&mut self) -> Option<(i32, i32)> {
        let taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Craft>();
            q.iter(&self.world).map(|c| c.cell).collect()
        };
        let owners = self.owners();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        crate::crafting::free_shop(map, rules, &owners, &taken)
    }

    /// Ячейка, в которую встанет **ручной** заказ: свободная, а если свободных
    /// нет — занятая неоплаченным заказом правила, вместе с ним самим.
    ///
    /// **Приказ игрока удаляет приказ автопроизводства** (§12.97). Иначе за
    /// починку храповика платили бы кнопки рецептов: правило теперь занимает все
    /// станки, и `RecipeSnap::shop` гас бы почти всегда — а решение игрока
    /// важнее правила, тем более что правило доберёт своё, как только ячейка
    /// освободится. Оплаченный заказ не вытесняется никогда: материал за штуку
    /// уже списан (§12.26).
    ///
    /// Вытесняется **последний по карте** — симметрия срезанию с конца в
    /// `plan_craft`; порядок обхода ECS в выбор не просачивается (§11).
    ///
    /// Считает это одно место на фасад и снимок, как `crafting::free_shop` и
    /// `trade::quote`: разойдись они — кнопка гасла бы там, где клик сработал бы.
    fn spare_shop_cell(&mut self) -> Option<((i32, i32), Option<Entity>)> {
        if let Some(cell) = self.free_shop_cell() {
            return Some((cell, None));
        }
        let mut q = self.world.query::<(Entity, &Craft)>();
        let mut spare: Vec<(Entity, (i32, i32))> = q
            .iter(&self.world)
            .filter(|(_, c)| c.auto && c.delivered.is_empty())
            .map(|(e, c)| (e, c.cell))
            .collect();
        spare.sort_unstable_by_key(|&(_, (x, y))| (y, x));
        spare.pop().map(|(e, cell)| (cell, Some(e)))
    }

    /// Заказ, стоящий в этой ячейке. **Ключ у заказа — клетка, а не рецепт**
    /// (§12.96): заказов на один рецепт бывает несколько, а в одной ячейке —
    /// ровно один.
    fn order_at(&mut self, x: i32, y: i32) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Craft)>();
        q.iter(&self.world)
            .find(|(_, c)| c.cell == (x, y))
            .map(|(e, _)| e)
    }

    /// Заказы на этот рецепт, отсортированные по клетке: обход ECS зависит от
    /// истории вставок (§11), а «первый по карте» — нет.
    fn orders_of(&mut self, def: usize) -> Vec<Entity> {
        let mut q = self.world.query::<(Entity, &Craft)>();
        let mut found: Vec<(Entity, (i32, i32))> = q
            .iter(&self.world)
            .filter(|(_, c)| c.def == def)
            .map(|(e, c)| (e, c.cell))
            .collect();
        found.sort_unstable_by_key(|&(_, (x, y))| (y, x));
        found.into_iter().map(|(e, _)| e).collect()
    }

    /// Клетки, занятые учениками: и та, за которой сидят, и та, к которой идут.
    fn taken_desks(&mut self) -> Vec<(i32, i32)> {
        let mut q = self.world.query::<&Study>();
        q.iter(&self.world).map(|s| s.spot).collect()
    }

    /// Идущие уроки: `(место учителя, домен)` — тем же `lessons_of`, что у
    /// раздатчика (§12.326).
    fn lessons(&mut self) -> Vec<((i32, i32), usize)> {
        let mut q = self.world.query::<&Study>();
        crate::skills::lessons_of(q.iter(&self.world))
    }
}

/// Собрать кота по правилам рулсета.
///
/// Одно место на стартовую тройку и на любого новичка с найма (§12.24): иначе
/// нанятый однажды приедет с лапами другого размера или без бодрости, и понять
/// это можно будет только по странному поведению.
///
/// Перк превращается в числа здесь, один раз: расти ему всё равно некуда
/// (§12.17). Опыт — стартовый багаж кандидата, у стартовой тройки он пуст.
pub(crate) fn spawn_cat(
    world: &mut World,
    id: &str,
    sprite: &str,
    at: (i32, i32),
    perks: &[String],
    skills: &[(usize, i32)],
    stats: &[(usize, i32)],
    gear: &[usize],
    role: Option<Spec>,
) -> Entity {
    let carry = world.resource::<UnitRules>().carry;
    let energy_max = world.resource::<NeedRules>().max;
    let fed_max = world.resource::<FoodRules>().max;
    let health_max = world.resource::<HealthRules>().max;
    // Врождённое собирается первым: потолок стартового опыта зависит от него
    // (§12.42), а не наоборот.
    let born = {
        let mut born = Stats::default();
        for &(stat, value) in stats {
            born.set(stat, value);
        }
        born
    };
    let caps: Vec<(usize, i32)> = {
        let rules = world.resource::<SkillRules>();
        skills
            .iter()
            .map(|&(s, _)| (s, xp_ceiling(rules, Some(&born), s)))
            .collect()
    };

    let paws = world.resource::<PerkRules>().carry_of(perks);
    // Дело заводится здесь и только здесь — по тому же доводу, по которому
    // здесь же собирается сам кот (инвариант 21): второе место сборки дало бы
    // кота без дела, а заметить это можно было бы только по пустой карточке.
    let joined = world.resource::<SimTime>().tick;
    let mut cat = world.spawn((
        UnitId(id.to_string()),
        Renderable {
            sprite: sprite.to_string(),
        },
        Position { x: at.0, y: at.1 },
        Perks(perks.to_vec()),
        Record {
            joined,
            ..Default::default()
        },
    ));
    // Ни одного параметра — компоненты тоже нет: так живут коты из ASCII-схем,
    // в мире которых палитры параметров не существует. А вот нулевое значение
    // — это уже свойство кота, и оно видно в карточке (§12.42).
    if !born.0.is_empty() {
        cat.insert(born);
    }
    if carry > 0 {
        cat.insert(Carry(carry * paws));
    }
    if energy_max > 0 {
        cat.insert(Energy(energy_max));
    }
    // Новичок приходит сытым, как и бодрым: голодать он начнёт на общих
    // основаниях, а не с порога (§12.36).
    if fed_max > 0 {
        cat.insert(Fed(fed_max));
    }
    // И целым: раны приходят только из поля, а нанятый в поле ещё не был
    // (§12.37).
    if health_max > 0 {
        cat.insert(Health(health_max));
    }
    if !skills.is_empty() {
        let mut xp = Skills::default();
        for (&(skill, amount), &(_, cap)) in skills.iter().zip(&caps) {
            xp.add_xp(skill, amount, cap.max(amount));
        }
        cat.insert(xp);
    }
    // С чем кот пришёл (§12.256): личная вещь другого пути в мир не имеет — ни
    // кучей, ни рецептом, — поэтому надевается прямо здесь, в единственном
    // месте сборки (инвариант 21).
    //
    // Неличная вещь заодно становится припиской (§12.268): пришёл в комбинезоне
    // и потерял его — сходит за новым. Личная в приписку не идёт никогда.
    if !gear.is_empty() {
        // Сами вещи с полной прочностью родит сверка (§12.317): здесь
        // только счёт — что надето.
        let (worn, outfit): (Vec<usize>, Vec<usize>) = {
            let items = cat.world().resource::<ItemRules>();
            (
                gear.to_vec(),
                gear.iter()
                    .copied()
                    .filter(|&i| !items.personal(i))
                    .collect(),
            )
        };
        cat.insert(Gear(worn));
        if !outfit.is_empty() {
            cat.insert(Outfit(outfit));
        }
    }
    // Специализация, с которой кот приходит (§12.478): тот же выбор, что
    // делает игрок слотом, только поставленный контентом.
    if let Some(spec) = role {
        cat.insert(Role(spec));
    }
    cat.id()
}

#[wasm_bindgen]
impl Sim {
    /// Создать симуляцию из текста YAML-рулсета.
    #[wasm_bindgen(constructor)]
    pub fn new(ruleset_yaml: &str) -> Result<Sim, JsValue> {
        console_error_panic_hook::set_once();

        let mut rs: Ruleset = serde_yaml::from_str(ruleset_yaml)
            .map_err(|e| JsValue::from_str(&format!("ruleset parse error: {e}")))?;
        // Дорогу участка считают гексы (§12.491), а заказ на участке берёт её
        // у участка (§12.292): прокладываем до того, как заказ прочтут правила
        // и палитра `meta`, — иначе вид и ядро увидели бы разные числа.
        rs.lay_roads()
            .map_err(|e| JsValue::from_str(&format!("ruleset roads: {e}")))?;

        let (w, h) = (rs.grid.width, rs.grid.height);
        let tile_index = |id: &str| rs.tiles.iter().position(|t| t.id == id).map(|i| i as i16);
        let item_index = |id: &str| rs.items.iter().position(|i| i.id == id);
        // Участки и породы очагов — такие же палитры по индексу записи
        // (§12.198). Стоят здесь, а не у сборки самой карты, потому что первым
        // на них ссылается расписание: событие сеет очаг по адресу.
        let site_index = |id: &str| rs.sites.iter().position(|s| s.id == id);
        let blight_index = |id: &str| rs.blights.iter().position(|b| b.id == id);
        // Возможности отряда (§12.260): от записи остаётся бит маски, а маска
        // вмещает 64 — пропавший `id` и лишняя запись схлопываются в ноль.
        let ability_index = |id: &str| {
            rs.abilities
                .iter()
                .position(|a| a.id == id)
                .filter(|&i| i < 64)
        };
        let ability_mask = |ids: &[String]| {
            ids.iter()
                .filter_map(|id| ability_index(id))
                .fold(0u64, |m, i| m | (1 << i))
        };

        let mut map = BaseMap::empty(w, h);
        for b in &rs.build {
            if let Some(idx) = tile_index(&b.tile) {
                map.fill_rect(b.rect, idx);
            }
        }

        let mut world = World::new();
        world.insert_resource(map);
        world.insert_resource(SimTime { tick: 0 });
        // Навыки заводим до тайлов: парта ссылается на домен по имени, а в
        // правилах остаётся его индекс — как цена ссылается на предмет.
        let skill_index = |id: &str| rs.skills.iter().position(|s| s.id == id);
        // Параметр навык тоже держит индексом: имена живут в рулсете, по коду
        // ходят номера палитры (§12.42).
        let stat_index = |id: &str| rs.stats.iter().position(|s| s.id == id);
        // Ступени параметров (§12.70): что параметр делает **прямо сейчас**, в
        // отличие от `demands` у навыка, который задаёт его потолок (§12.42).
        world.insert_resource(StatRules(
            rs.stats
                .iter()
                .map(|s| StatRule {
                    id: s.id.clone(),
                    steps: s.steps.clone(),
                })
                .collect(),
        ));
        world.insert_resource(SkillRules(
            rs.skills
                .iter()
                .map(|s| SkillRule {
                    id: s.id.clone(),
                    levels: s.levels.clone(),
                    taught: s.taught,
                    tutor: s.tutor,
                    stat: stat_index(&s.stat),
                    demands: s.demands.clone(),
                })
                .collect(),
        ));
        // Цена из рулсета — имена предметов; в правилах остаются индексы палитры.
        // Порядок пар задан `BTreeMap` (по имени), то есть детерминирован (§12.21).
        // Ворота по находке и по постройке (§12.210). Предшественник ищется
        // **выше по палитре** — цепочка идёт вперёд, поэтому цикл невыразим по
        // построению; пропавшее имя даёт `None`, то есть открытый тайл:
        // испорченный контент обязан показывать лишнее, а не запирать партию
        // молча (стережёт `the_shipped_ruleset_chains_its_palette_forward`).
        let tile_index_of = |id: &str| rs.tiles.iter().position(|t| t.id == id);
        world.insert_resource(TileRules(
            rs.tiles
                .iter()
                .enumerate()
                .map(|(def, t)| TileRule {
                    cost: t
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    capacity: t.capacity,
                    priority: t.priority,
                    rest: t.rest,
                    wake: t.wake,
                    heal: t.heal,
                    gate: t.gate,
                    muster: t.muster,
                    brief: t.brief,
                    teaches: t.teaches.iter().filter_map(|k| skill_index(k)).collect(),
                    lectern: t.lectern,
                    lab: t.lab,
                    shop: t.shop,
                    solid: t.solid,
                    base: t.base,
                    trade: t.trade,
                    lot: t.lot,
                    relay: t.relay,
                    comms: t.comms,
                    tech: t.tech.clone(),
                    sighted: t.sighted.iter().filter_map(|id| item_index(id)).collect(),
                    mastered: t
                        .mastered
                        .iter()
                        .filter_map(|(id, &lvl)| skill_index(id).map(|s| (s, lvl)))
                        .collect(),
                    // Предшественник выше по палитре (§12.209) — или вне её
                    // (§12.418): руину чинят, а не строят, и у починенного
                    // тайла (`internal`) своих ворот в очереди палитры нет, так
                    // что цикла через него не сложить. Индексы при этом растут
                    // только в конец, и выше починенный стол не встать.
                    // Сам себя тайл называть вправе (§12.425): «такой хоть раз
                    // стоял» — значит его починили или откопали, и палитра
                    // открывается находкой (лежанка, склад).
                    after: tile_index_of(&t.after)
                        .filter(|&prev| prev <= def || rs.tiles[prev].internal)
                        .map(|prev| prev as i16),
                    raided: (!t.raided.is_empty())
                        .then(|| rs.missions.iter().position(|m| m.id == t.raided))
                        .flatten(),
                    on: tile_index_of(&t.on)
                        .filter(|&prev| prev < def)
                        .map(|prev| prev as i16),
                    reached: tile_index_of(&t.reached).map(|t| t as i16),
                    holds: t
                        .holds
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    keeps: t.keeps.iter().filter_map(|id| item_index(id)).collect(),
                    examine: tile_index_of(&t.examine).map(|t| t as i16),
                    repair: tile_index_of(&t.repair).map(|t| t as i16),
                    repair_cost: t
                        .repair_cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    skill: skill_index(&t.skill),
                    fixed: t.fixed,
                    internal: t.internal,
                    quiet: t.quiet,
                    noisy: t.noisy,
                    clean: t.clean,
                    dirty: t.dirty,
                    surface: t.surface,
                })
                .collect(),
        ));
        // Штампы (§12.160). Пропавший id тайла схлопывается в `None`, то есть
        // «эту клетку штамп не трогает», — ровно как `filter_map` глотает
        // пропавшие id в других палитрах; сторож дерева на это и заведён.
        world.insert_resource(StructureRules(
            rs.structures
                .iter()
                .map(|d| StructureRule {
                    cells: d
                        .cells
                        .iter()
                        .map(|row| {
                            row.iter()
                                .map(|c| c.as_deref().and_then(tile_index))
                                .collect()
                        })
                        .collect(),
                    // Свободные слоты (§12.283): ячейка `slot` в сетке. Это не
                    // тайл, поэтому в `cells` она `None` — штамп её не строит.
                    slots: d
                        .cells
                        .iter()
                        .enumerate()
                        .flat_map(|(row, line)| {
                            line.iter().enumerate().filter_map(move |(col, c)| {
                                (c.as_deref() == Some(SLOT)).then_some((col as i32, row as i32))
                            })
                        })
                        .collect(),
                    tech: d.tech.clone(),
                    internal: d.internal,
                    grows: Vec::new(),
                })
                .collect(),
        ));
        // Рост клеток штампов (§12.420): раскопка и ремонт — не разборка.
        {
            let tiles = world.resource::<TileRules>();
            let n = tiles.0.len() as i16;
            let grows: Vec<Vec<(i16, i16)>> = world
                .resource::<StructureRules>()
                .0
                .iter()
                .map(|r| {
                    let mut out = Vec::new();
                    for t in r.cells.iter().flatten().flatten().copied() {
                        for to in (0..n).filter(|&to| to != t && tiles.grows_into(t, to)) {
                            if !out.contains(&(t, to)) {
                                out.push((t, to));
                            }
                        }
                    }
                    out
                })
                .collect();
            for (r, g) in world
                .resource_mut::<StructureRules>()
                .0
                .iter_mut()
                .zip(grows)
            {
                r.grows = g;
            }
        }
        // Стартовые объекты-штампы (§12.279) — после правил штампов, потому
        // что сетку берут у них, и поверх прямоугольников застройки. Ставятся
        // готовыми, как и вся стартовая застройка: это уже стоящая база.
        for (serial, b) in (1..).zip(rs.build.iter().filter(|b| !b.structure.is_empty())) {
            let Some(def) = rs.structures.iter().position(|d| d.id == b.structure) else {
                continue;
            };
            let anchor = (b.at[0], b.at[1]);
            let cells = world.resource::<StructureRules>().0[def].stamp(anchor, 0);
            let mut map = world.resource_mut::<BaseMap>();
            for ((x, y), tile) in cells {
                map.set(x, y, tile);
            }
            world.spawn(Structure {
                def,
                anchor,
                rot: 0,
                serial,
                name: String::new(),
            });
        }
        world.insert_resource(ResearchRules(
            rs.research
                .iter()
                .map(|r| ResearchRule {
                    id: r.id.clone(),
                    level: r.level,
                    work: r.work,
                    cost: r
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    specimen: r
                        .specimen
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    gives: r
                        .gives
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    requires: r.requires.clone(),
                    mastered: r
                        .mastered
                        .iter()
                        .filter_map(|(id, &lvl)| skill_index(id).map(|sk| (sk, lvl)))
                        .collect(),
                })
                .collect(),
        ));
        world.insert_resource(CraftRules(
            rs.recipes
                .iter()
                .map(|r| CraftRule {
                    id: r.id.clone(),
                    work: r.work,
                    cost: r
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    gives: r
                        .gives
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    requires: r.requires.clone(),
                    salvage: r.salvage,
                })
                .collect(),
        ));
        world.insert_resource(Techs::default());
        world.insert_resource(TimelineRules(
            rs.timeline
                .iter()
                .map(|e| EventRule {
                    at: e.at,
                    reveal: e.reveal,
                    requires: e.requires.clone(),
                    gift: e
                        .gift
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    fame: e.fame,
                    toll: e.toll,
                    seeds: e
                        .seeds
                        .iter()
                        .filter_map(|(site, blight)| {
                            Some((site_index(site)?, blight_index(blight)?))
                        })
                        .collect(),
                })
                .collect(),
        ));
        world.insert_resource(Chronicle::default());
        // Цели партии (§12.58). Индексы палитр — те же, что везде: тайл, миссия
        // и рецепт адресуются номером записи, технология — именем.
        let tile_index = |id: &str| rs.tiles.iter().position(|t| t.id == id);
        let mission_index = |id: &str| rs.missions.iter().position(|m| m.id == id);
        let recipe_index = |id: &str| rs.recipes.iter().position(|r| r.id == id);
        let goal_faction = |id: &str| rs.factions.iter().position(|f| f.id == id);
        // Цель может ждать другую (§12.209), и адресуется предшественник именем.
        // Индекс считается по **выжившим** правилам: цель без условия отсеяна
        // ниже, и номер записи в YAML с номером правила не совпадает.
        let goal_rules: Vec<(String, GoalRule)> = rs
            .goals
            .iter()
            .filter_map(|g| {
                // Условий столько, сколько заполненных полей (§12.158), и
                // выполнены обязаны быть все. Порядок здесь — порядок показа
                // в подсказке, а не приоритет: приоритета между условиями
                // одной цели не бывает.
                let mut tests = Vec::new();
                if let Some(id) = &g.tile {
                    tests.push(GoalTest::Tile(tile_index(id)?, g.count.max(1)));
                }
                // Набор раскладывается **по предмету на условие** (§12.159):
                // у каждого своя дата, а лом и образцы приходят на базу в
                // разное время. Счёт от этого не меняется — `progress_of`
                // берёт узкое место что по набору, что по списку условий, —
                // а поздравлению есть что сказать про каждую строку.
                // Порядок детерминирован: `BTreeMap` отсортирован по `id`.
                for (id, &n) in &g.stored {
                    if let Some(item) = item_index(id) {
                        tests.push(GoalTest::Stored(vec![(item, n)]));
                    }
                }
                if let Some(id) = &g.tech {
                    tests.push(GoalTest::Tech(id.clone()));
                }
                if g.cats > 0 {
                    tests.push(GoalTest::Cats(g.cats));
                }
                if let Some(id) = &g.raid {
                    tests.push(GoalTest::Raid(mission_index(id)?));
                }
                if let Some(id) = &g.craft {
                    tests.push(GoalTest::Craft(recipe_index(id)?));
                }
                if g.earned > 0 {
                    tests.push(GoalTest::Earned(g.earned));
                }
                if g.money > 0 {
                    tests.push(GoalTest::Money(g.money));
                }
                // По фракции на условие — по тому же доводу, что и склад:
                // до одной стороны доходят раньше, чем до другой.
                for (id, &n) in &g.standing {
                    if let Some(faction) = goal_faction(id) {
                        tests.push(GoalTest::Standing(vec![(faction, n)]));
                    }
                }
                if tests.is_empty() {
                    return None; // цель без условия — не цель
                }
                // Скрытость сильнее необязательности: у скрытой цели «в счёт
                // не идёт» и так, а видимой она от `optional` не станет.
                let kind = if g.hidden {
                    GoalKind::Hidden
                } else if g.optional {
                    GoalKind::Optional
                } else {
                    GoalKind::Required
                };
                Some((
                    g.id.clone(),
                    GoalRule {
                        tests,
                        kind,
                        before: (g.before > 0).then_some(g.before),
                        after: None, // разрешается вторым проходом, ниже
                    },
                ))
            })
            .collect();
        // Второй проход: имя предшественника — в индекс. Смотрим только **выше
        // по списку**, поэтому цикл невыразим, а забытое имя открывает цель
        // сразу, а не запирает навсегда.
        let goal_ids: Vec<&str> = goal_rules.iter().map(|(id, _)| id.as_str()).collect();
        let goal_after: Vec<Option<usize>> = rs
            .goals
            .iter()
            .filter(|g| goal_ids.contains(&g.id.as_str()))
            .enumerate()
            .map(|(def, g)| {
                (!g.after.is_empty())
                    .then(|| goal_ids.iter().position(|id| *id == g.after))
                    .flatten()
                    .filter(|&prev| prev < def)
            })
            .collect();
        world.insert_resource(GoalRules(
            goal_rules
                .into_iter()
                .zip(goal_after)
                .map(|((_, rule), after)| GoalRule { after, ..rule })
                .collect(),
        ));
        world.insert_resource(Goals::default());
        world.insert_resource(GoalHolds::default());
        world.insert_resource(GameMode::default());
        // Пролог (§12.501): заказ по `id`, тем же поиском, что `raided`.
        world.insert_resource(PrologueRules(
            (!rs.prologue.until.is_empty())
                .then(|| rs.missions.iter().position(|m| m.id == rs.prologue.until))
                .flatten(),
        ));
        world.insert_resource(PrologueEnd::default());
        world.insert_resource(Raids::default());
        world.insert_resource(RaidTally::default());
        world.insert_resource(Reserves::default());
        world.insert_resource(Crafted::default());
        world.insert_resource(Earned::default());
        // Фракции — такая же палитра, как предметы и параметры: в правилах от
        // фракции остаётся индекс записи (§12.43).
        let faction_index = |id: &str| rs.factions.iter().position(|f| f.id == id);
        world.insert_resource(FactionRules(
            rs.factions
                .iter()
                .map(|f| FactionRule {
                    span: f.span,
                    lead: f.lead,
                    spread: f.spread,
                    favor: f.favor,
                    period: f.period,
                    // Прайс упорядочен по индексу предмета, а не по имени: он
                    // доходит до раздачи задач и до цены на кнопке, а
                    // недетерминированный обход ломает и тесты, и модель
                    // времени (§11, §12.21).
                    prices: {
                        let mut list: Vec<(usize, PriceLine)> = f
                            .prices
                            .iter()
                            .filter_map(|(id, def)| {
                                item_index(id).map(|i| {
                                    // `needs` упорядочен по индексу фракции —
                                    // дословно `needs` у вылазки и кандидата.
                                    let mut needs: Vec<(usize, i32)> = def
                                        .needs
                                        .iter()
                                        .filter_map(|(id, &n)| faction_index(id).map(|f| (f, n)))
                                        .collect();
                                    needs.sort_unstable_by_key(|&(f, _)| f);
                                    let line = PriceLine {
                                        phases: def.phases.clone(),
                                        requires: def.requires,
                                        needs,
                                        sell_only: rs.items.get(i).is_some_and(|it| it.unique),
                                    };
                                    (i, line)
                                })
                            })
                            .collect();
                        list.sort_unstable_by_key(|(i, _)| *i);
                        list
                    },
                })
                .collect(),
        ));
        world.insert_resource(Standing::default());
        world.insert_resource(Money::default());
        // Карта внешнего мира (§12.198). Собирается до заказов: заказ ссылается
        // на участок, а участок на заказ — нет.
        world.insert_resource(BlightRules(
            rs.blights
                .iter()
                .map(|b| BlightRule {
                    grows: b.grows,
                    stages: b.stages,
                    spreads: b.spreads,
                    danger: b.danger,
                })
                .collect(),
        ));
        // Участок в правилах — его гекс (§12.494): по гексам ползёт очаг.
        world.insert_resource(SiteRules(
            rs.sites.iter().map(|s| SiteRule { at: s.at }).collect(),
            rs.outskirts.home,
        ));
        // Шаг по гексу для полевого отряда (§12.498, §12.530).
        world.insert_resource(FieldRules {
            pace: rs.outskirts.pace,
            pack: rs.outskirts.pack,
        });
        // Стартовый посев (§12.198): мир не обязан начинаться чистым, ровно как
        // база не начинается голым полом (`build:`).
        // Корень садится на гекс участка (§12.495).
        let mut blights = Blights::default();
        for s in &rs.sites {
            if let Some(def) = blight_index(&s.blight) {
                blights.seed(s.at, def);
            }
        }
        world.insert_resource(blights);
        // Логова (§12.552): ступени и стоянки — правила, первое логово — состояние.
        world.insert_resource(LairRules {
            order: rs.missions.iter().position(|m| m.hunts).unwrap_or(0),
            ranks: rs
                .lairs
                .ranks
                .iter()
                .map(|r| LairRank {
                    danger: r.danger,
                    fame: r.fame,
                    standing: r.standing,
                    loot: r
                        .loot
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                })
                .collect(),
            camps: rs.lairs.camps.clone(),
            max: rs.lairs.max,
            grows: rs.lairs.grows,
            sends: rs.lairs.sends,
            lull: rs.lairs.lull,
            tips: rs.lairs.tips,
        });
        let mut lairs = Lairs::default();
        if let Some(first) = &rs.lairs.first {
            lairs.settle(first.at, first.rank, 0, true);
        }
        world.insert_resource(lairs);
        world.insert_resource(MissionRules(
            rs.missions
                .iter()
                .map(|m| MissionRule {
                    squad: m.squad.bounds().0,
                    squad_max: m.squad.bounds().1,
                    stealth: m.stealth,
                    travel: m.travel,
                    work: m.work,
                    danger: m.danger,
                    toll: m.toll,
                    harm: m.harm,
                    loot: m
                        .loot
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    fame: m.fame,
                    requires: m.requires,
                    rescue: m.rescue,
                    patron: faction_index(&m.patron),
                    against: faction_index(&m.against),
                    standing: m.standing,
                    needs: m
                        .needs
                        .iter()
                        .filter_map(|(id, &n)| faction_index(id).map(|f| (f, n)))
                        .collect(),
                    site: site_index(&m.site),
                    cleanses: blight_index(&m.cleanses),
                    home: m.home,
                    hunts: m.hunts,
                    tech: (!m.tech.is_empty()).then(|| m.tech.clone()),
                    once: m.once,
                    auto: m.auto,
                    raided: (!m.raided.is_empty())
                        .then(|| rs.missions.iter().position(|o| o.id == m.raided))
                        .flatten(),
                    alone: (!m.alone.is_empty()).then(|| m.alone.clone()),
                    partial: m.partial,
                    reserve: m.reserve,
                    regrows: m.regrows,
                    nearby: m.nearby,
                    after: (!m.after.is_empty())
                        .then(|| rs.tiles.iter().position(|t| t.id == m.after))
                        .flatten()
                        .map(|i| i as i16),
                    abilities: ability_mask(&m.abilities),
                    yields: m
                        .yields
                        .iter()
                        .map(|set| {
                            set.iter()
                                .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                                .collect()
                        })
                        .collect(),
                    floor: m
                        .floor
                        .iter()
                        .map(|set| {
                            set.iter()
                                .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                                .collect()
                        })
                        .collect(),
                })
                .collect(),
        ));
        world.insert_resource(RecruitRules(
            rs.recruits
                .iter()
                .map(|r| RecruitRule {
                    id: r.id.clone(),
                    sprite: r.sprite.clone(),
                    requires: r.requires,
                    cost: r
                        .cost
                        .iter()
                        .filter_map(|(id, &n)| item_index(id).map(|i| (i, n)))
                        .collect(),
                    skills: r
                        .skills
                        .iter()
                        .filter_map(|(id, &xp)| skill_index(id).map(|i| (i, xp)))
                        .collect(),
                    stats: r
                        .stats
                        .iter()
                        .filter_map(|(id, &v)| stat_index(id).map(|i| (i, v)))
                        .collect(),
                    perks: r.perks.clone(),
                    needs: r
                        .needs
                        .iter()
                        .filter_map(|(id, &n)| faction_index(id).map(|f| (f, n)))
                        .collect(),
                    gear: r.gear.iter().filter_map(|id| item_index(id)).collect(),
                    role: Spec::from_key(&r.role).filter(|&s| s != Spec::Free),
                })
                .collect(),
        ));
        world.insert_resource(Fame::default());
        // Снаряжение — свойство предмета, а шаблон ссылается на предметы по
        // имени: в правилах, как и в цене тайла, остаются индексы палитры.
        world.insert_resource(ItemRules(
            rs.items
                .iter()
                .map(|i| ItemRule {
                    force: i.force,
                    nutrition: i.nutrition,
                    mends: i.mends,
                    collects: i.collects,
                    sweeps: i.sweeps,
                    grants: ability_mask(&i.grants),
                    collected: ability_index(&i.collected),
                    personal: i.personal,
                    wear: i.wear,
                    uses: i.uses,
                    slot: i.slot.clone(),
                    skills: i
                        .skills
                        .iter()
                        .filter_map(|(id, &n)| {
                            rs.skills.iter().position(|s| &s.id == id).map(|k| (k, n))
                        })
                        .collect(),
                    requires: i.requires.clone(),
                    pack: i.pack,
                    patch: i.patch,
                    camp: i.camp,
                    wake: i.wake,
                })
                .collect(),
        ));
        world.insert_resource(UnitRules { carry: rs.carry });
        // Какой вылазкой осваивается возможность отряда (§12.261). Пропавший
        // `id` вылазки значит «освоена с начала» — как пустое поле.
        world.insert_resource(AbilityRules(
            rs.abilities
                .iter()
                .map(|a| rs.missions.iter().position(|m| m.id == a.after))
                .collect(),
        ));
        world.insert_resource(PerkRules(
            rs.perks
                .iter()
                .map(|p| PerkRule {
                    id: p.id.clone(),
                    road: p.road,
                    carry: p.carry,
                })
                .collect(),
        ));
        world.insert_resource(AutoTidy(true));
        world.insert_resource(AutoRest(true));
        // Порогов автопроизводства в новой партии нет ни одного: правило — это
        // решение игрока, а не стартовая настройка (§12.65).
        world.insert_resource(Stocking::default());
        // И автовылазок тоже: узел, только что построенный, никуда сам не ходит
        // (§12.67). Правило — решение игрока, а не свойство рации.
        world.insert_resource(AutoRaids::default());
        world.insert_resource(Teams::default());
        // И наборов у ящиков: свежий ящик принимает всё, потому что «принимает
        // всё» и «не выбрано ничего» — одно состояние (§12.195). Пустой список
        // здесь значит именно это, а не «ни один ящик ничего не берёт».
        world.insert_resource(Bins::default());
        // И автопродажи: база, которая с первого тика сбывает «излишки», сама
        // решала бы, что излишек, — а сделка не отменяется (§12.44, §12.87).
        world.insert_resource(Selling::default());
        // Закладки игрока в окне «Склад» (§12.100): что стоит наверху списка и
        // что вынесено лентой на главный экран. Тикеры пустые — новая база сама
        // ничего на ленту не выносит, и та прячется, как любая пустая панель.
        // А вот избранное начинается не с нуля (§12.112): им же отобраны строки
        // шапки, и пустой список показал бы там всю палитру. Кто в нём стоит —
        // контент (`favorite:` у предмета), а не число в коде.
        world.insert_resource(Favorites(
            rs.items
                .iter()
                .enumerate()
                .filter(|(_, it)| it.favorite)
                .map(|(i, _)| i)
                .collect(),
        ));
        world.insert_resource(Tickers::default());
        world.insert_resource(Hidden::default());
        // Что база уже видела своими глазами (§12.131). Пустой заводится, а
        // наполняется ниже — одним прогоном наблюдателя по собранному миру:
        // стартовый склад база видела заведомо, и ждать первого тика тут
        // нельзя. Партия открывается **на паузе**, то есть тика может не быть
        // ещё долго, и шапка успела бы сказать «ресурсы не выбраны» про
        // выбранные рулсетом.
        world.insert_resource(Seen(vec![false; rs.items.len()]));
        world.insert_resource(RaidsMet(vec![false; rs.missions.len()]));
        world.insert_resource(SitesMet(vec![false; rs.sites.len()]));
        world.insert_resource(RecruitsMet(vec![false; rs.recruits.len()]));
        world.insert_resource(Mastery::default());
        world.insert_resource(Reached::default());
        world.insert_resource(RubbleMet::default());
        // Лента новостей (§12.120). Базовой линии у неё пока нет: снимет её
        // первый же `note_news`, и стартовая доступность новостью не станет.
        world.insert_resource(News::default());
        // Ворота автоматики — контент, а не состояние (§12.93): пустое имя
        // технологии значит «правило доступно сразу», и так живут все
        // синтетические миры тестов.
        world.insert_resource(AutoRules {
            sales: rs.automation.sales.clone(),
            crafting: rs.automation.crafting.clone(),
            raids: rs.automation.raids.clone(),
            study: rs.automation.study.clone(),
            tidy: rs.automation.tidy.clone(),
        });
        world.insert_resource(Trace::default());
        world.insert_resource(NeedRules {
            max: rs.energy.max,
            drain: rs.energy.drain,
            walk: rs.energy.walk,
            idle: rs.energy.idle,
            tired: rs.energy.tired,
            critical: rs.energy.critical,
            floor: rs.energy.floor,
            floor_wake: rs.energy.floor_wake,
            class: rs.energy.class,
        });
        world.insert_resource(FoodRules {
            max: rs.food.max,
            hungry: rs.food.hungry,
            starve: rs.food.starve,
        });
        world.insert_resource(HealthRules {
            max: rs.health.max,
            hurt: rs.health.hurt,
            mend: rs.health.mend,
        });

        // Стартовый запас. Стартовая застройка (`build`) при этом бесплатна —
        // это уже существующая база, а не работа котов.
        for s in &rs.stock {
            let Some(item) = item_index(&s.item) else {
                continue; // предмета нет в палитре — запись контента мимо
            };
            world.spawn((
                Position {
                    x: s.at[0],
                    y: s.at[1],
                },
                Stack {
                    item,
                    count: s.count,
                },
            ));
        }

        let mut found = FoundRules::default();
        for u in &rs.units {
            let stats: Vec<(usize, i32)> = u
                .stats
                .iter()
                .filter_map(|(id, &v)| stat_index(id).map(|i| (i, v)))
                .collect();
            let gear: Vec<usize> = u.gear.iter().filter_map(|id| item_index(id)).collect();
            // Кот-находка (§12.367) на старте не стоит: он придёт с вылазки.
            if !u.found.is_empty() {
                if let Some(mission) = rs.missions.iter().position(|m| m.id == u.found) {
                    found.0.push(FoundCat {
                        id: u.id.clone(),
                        sprite: u.sprite.clone(),
                        perks: u.perks.clone(),
                        stats,
                        gear,
                        mission,
                        pos: (u.pos[0], u.pos[1]),
                    });
                }
                continue;
            }
            let cat = spawn_cat(
                &mut world,
                &u.id,
                &u.sprite,
                (u.pos[0], u.pos[1]),
                &u.perks,
                &[],
                &stats,
                &gear,
                None,
            );
            // Стартовый отряд (§12.207): приписка та же, что ставит игрок в
            // штабе, — просто поставленная контентом. Задачи за ней нет
            // (`Enlisted` — конфигурация), значит цепочка о ней и не узнает,
            // пока игрок не отправит отряд.
            if let Some([x, y]) = u.garage {
                let key = match world.resource::<Teams>().by_alias((x, y)) {
                    Some(key) => key,
                    None => world.resource_mut::<Teams>().add(Some((x, y))),
                };
                world.entity_mut(cat).insert(Enlisted { spot: key });
            }
        }

        world.insert_resource(found);

        // Стартовый склад база видела заведомо (§12.131). Прогоняем наблюдателя
        // сразу, а не ждём первого тика: партия открывается на паузе, и тика
        // может не быть ещё долго. Тот же наблюдатель, что в цепочке, — второй
        // экземпляр этого обхода разошёлся бы с первым на первой же правке.
        let _ = world.run_system_once(note_seen);
        // И до чего уже дошли (§12.376) — по тому же доводу: ворота палитры
        // спрашивают на паузе.
        let _ = world.run_system_once(crate::seen::note_reached);
        // И завал по клеткам — по тому же доводу (§12.249): первый приказ
        // игрока на паузе ищет путь по карте, и без этого прогона он шёл бы
        // сквозь стартовые кучи, как будто их нет.
        let _ = world.run_system_once(note_clutter);
        // И вещи стартового склада и стартового снаряжения (§12.317): на паузе
        // панель клетки уже спрашивает, сколько выходов у лежащего комбинезона.
        crate::things::reconcile_world(&mut world);

        // Описание условий уезжает в `meta` **разобранным ядром** (§12.159): вид
        // называет каждое словом и ставит напротив дату, а порядок остаётся один
        // — тот, в котором стоят `GoalRule::tests`. Позиции сходятся по индексу,
        // как и везде в протоколе (`GoalSnap::def` адресует ровно этот список);
        // расхождение длин бывает только у сбитого рулсета и ловится сторожем
        // `the_shipped_ruleset_keeps_every_goal`.
        let mut goals = rs.goals;
        for (def, rule) in world.resource::<GoalRules>().0.iter().enumerate() {
            if let Some(g) = goals.get_mut(def) {
                g.parts = rule.tests.clone();
            }
        }

        let structures = {
            // Силуэты считаются **один раз, здесь**, всеми четырьмя
            // четвертями сразу (§12.162): поворот — правило, и второй его
            // экземпляр в JS однажды нарисует рамку, которую фасад
            // отклонит (инвариант 14).
            let rules = world.resource::<StructureRules>();
            let tiles = world.resource::<TileRules>();
            rs.structures
                .iter()
                .enumerate()
                .map(|(i, d)| {
                    let rule = &rules.0[i];
                    // Якорь — левый верхний угол занятого прямоугольника,
                    // поэтому силуэт нормализуется к нулю: у повёрнутой сетки
                    // смещения бывают отрицательными. Свободные слоты (§12.283)
                    // входят в прямоугольник наравне с клетками: стол стоит
                    // посередине, и без них угол съехал бы на сам стол.
                    let corner = |rot: u8| {
                        let cells = rule.stamp((0, 0), rot);
                        let slots = rule.slots_at((0, 0), rot);
                        let xs = cells
                            .iter()
                            .map(|&((x, _), _)| x)
                            .chain(slots.iter().map(|s| s.0));
                        let ys = cells
                            .iter()
                            .map(|&((_, y), _)| y)
                            .chain(slots.iter().map(|s| s.1));
                        (xs.min().unwrap_or(0), ys.min().unwrap_or(0))
                    };
                    let shapes = (0..4)
                        .map(|rot| {
                            let (minx, miny) = corner(rot);
                            rule.stamp((0, 0), rot)
                                .into_iter()
                                .map(|((x, y), t)| (x - minx, y - miny, t))
                                .collect()
                        })
                        .collect();
                    let slots = (0..4)
                        .map(|rot| {
                            let (minx, miny) = corner(rot);
                            rule.slots_at((0, 0), rot)
                                .into_iter()
                                .map(|(x, y)| (x - minx, y - miny))
                                .collect()
                        })
                        .collect();
                    let mut cost: Vec<(usize, i32)> = Vec::new();
                    for (_, _, t) in rule.stamp((0, 0), 0).iter().map(|&((x, y), t)| (x, y, t)) {
                        for &(item, n) in tiles.cost_of(t) {
                            match cost.iter_mut().find(|(i, _)| *i == item) {
                                Some(slot) => slot.1 += n,
                                None => cost.push((item, n)),
                            }
                        }
                    }
                    cost.sort_unstable();
                    StructureSnap {
                        id: d.id.clone(),
                        label: d.label.clone(),
                        tech: d.tech.clone(),
                        cost,
                        shapes,
                        slots,
                    }
                })
                .collect()
        };
        let schedule = build_schedule();
        let mut sim = Sim {
            world,
            schedule,
            structures,
            palette: rs.tiles,
            items: rs.items,
            skills: rs.skills,
            stats: rs.stats,
            perks: rs.perks,
            factions: rs.factions,
            missions: rs.missions,
            abilities: rs.abilities,
            sites: rs.sites,
            outskirts: rs.outskirts,
            blights: rs.blights,
            lairs: rs.lairs,
            recruits: rs.recruits,
            research: rs.research,
            recipes: rs.recipes,
            timeline: rs.timeline,
            goals,
            width: w,
            height: h,
            day: rs.day,
            news: rs.news,
            ruleset: fingerprint(ruleset_yaml),
            nearby_pick: Vec::new(),
            worker_pick: std::collections::BTreeMap::new(),
            stay_pick: Vec::new(),
            crew_view: None,
            crew_key: None,
            squad_pick: Vec::new(),
            go_aim: None,
        };
        // Разведанные участки (§12.320) — сразу, по доводу `note_seen` выше:
        // партия открывается на паузе, и карта штаба до первого тика
        // показала бы одни силуэты.
        sim.note_sites();
        Ok(sim)
    }

    /// Новая партия в выбранном режиме (§12.465): `challenge` — испытание
    /// «месяц изобилия», иначе свободная игра. Режим ставится до первого тика
    /// и дальше не меняется — команды для этого нет намеренно.
    pub fn new_game(ruleset_yaml: &str, challenge: bool) -> Result<Sim, JsValue> {
        let mut sim = Sim::new(ruleset_yaml)?;
        sim.set_mode(if challenge {
            GameMode::Challenge
        } else {
            GameMode::Free
        });
        Ok(sim)
    }

    /// Новая партия «с обжитой базы» (§12.501): тот же `new_game`, а пролог
    /// проходит автопилот — порциями по `ticks` через `settle_step`.
    /// Возвращает `true`, когда база отдана игроку.
    pub fn settle_step(&mut self, ticks: u32) -> bool {
        self.settle_ticks(ticks)
    }

    /// Доля пройденного прогона автопилота (§12.501), для полоски
    /// «Обживаемся…»: тик против потолка `SETTLE_LIMIT`. Подача, а не механика.
    pub fn settle_share(&self) -> f64 {
        let tick = self.world.resource::<SimTime>().tick;
        (tick as f64 / crate::prologue::SETTLE_LIMIT as f64).min(1.0)
    }

    /// Метка сборки ядра (§12.467): из какого кода собран этот WASM. Та же
    /// строка уходит в снимок партии полем `build`.
    pub fn build_id() -> String {
        crate::save::BUILD.to_string()
    }

    /// Снять снимок партии (§12.45). Наружу — JSON-текст: главный поток кладёт
    /// его в `localStorage` или отдаёт файлом, воркеру хранить нечем.
    pub fn save(&self) -> Result<String, JsValue> {
        let file = capture(&self.world, self.ruleset);
        serde_json::to_string(&file)
            .map_err(|e| JsValue::from_str(&format!("save serialize error: {e}")))
    }

    /// Собрать мир из снимка. Правила берутся из рулсета — в снимке их нет и
    /// быть не должно (§12.45), — поэтому текст YAML нужен и здесь.
    ///
    /// Два отказа, и оба явные: чужая версия формата и чужой рулсет. Индексы
    /// палитр лежат в снимке числами, а имена — только в YAML, поэтому загрузка
    /// снимка от другого контента дала бы не ошибку, а тихо другой мир.
    pub fn load(ruleset_yaml: &str, save_json: &str) -> Result<Sim, JsValue> {
        Sim::load_from(ruleset_yaml, save_json).map_err(|e| JsValue::from_str(&e))
    }

    /// Отладочный журнал команд — «как игрок дошёл до такого состояния»
    /// (§12.45). Партию он не восстанавливает и источником правды не является.
    pub fn trace(&self) -> String {
        self.world
            .resource::<Trace>()
            .0
            .iter()
            .map(|e| format!("{}\t{}", e.tick, e.cmd))
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Размеры и палитра тайлов — отдаём один раз для настройки рендера.
    pub fn map_meta(&self) -> Result<JsValue, JsValue> {
        let meta = MapMeta {
            width: self.width,
            height: self.height,
            day: self.day,
            news: self.news,
            squad_name_max: crate::missions::SQUAD_NAME_MAX,
            palette: self.palette.clone(),
            structures: self.structures.clone(),
            sites: self.sites.clone(),
            outskirts: self.outskirts.clone(),
            blights: self.blights.clone(),
            lairs: self.lairs.clone(),
            abilities: self.abilities.clone(),
            items: self.items.clone(),
            skills: self.skills.clone(),
            stats: self.stats.clone(),
            // Какой параметр ведёт отряд — знание ядра, и наружу оно уходит
            // номером (§12.71): панель называет реакцию по имени и показывает
            // её значение, а искать `reflex` строкой в JS — второй экземпляр
            // правила.
            guide_stat: self
                .world
                .resource::<StatRules>()
                .index_of(crate::missions::STAT_GUIDE)
                .map_or(-1, |i| i as i32),
            // Тем же номером и по той же причине едет домен силы в поле.
            raid_skill: self
                .world
                .resource::<SkillRules>()
                .index_of(crate::skills::SKILL_RAID)
                .map_or(-1, |i| i as i32),
            // Ярлыки тем-ворот (§12.93): вид обязан назвать отказ по имени темы,
            // а не «нужна какая-то наука». Ищем тему по `id` из рулсета — имён
            // технологий в ядре нет, они контент.
            roles: self
                .offered_roles()
                .into_iter()
                .map(|r| crate::snapshot::RoleDef {
                    id: r.key(),
                    skill: r
                        .skill()
                        .and_then(|k| self.world.resource::<SkillRules>().index_of(k))
                        .map_or(-1, |i| i as i32),
                })
                .collect(),
            auto_gates: {
                // Порядок — из `AutoRules::gates`, и он же `def` новости о
                // правиле (§12.202): второй список из трёх строк в JS увёл бы
                // клик по новости не в ту дверь.
                let gates = self.world.resource::<AutoRules>().gates();
                let name = |id: &str| {
                    if id.is_empty() {
                        return String::new();
                    }
                    self.research
                        .iter()
                        .find(|t| t.id == id)
                        .map_or_else(|| id.to_string(), |t| t.label.clone())
                };
                gates
                    .iter()
                    .map(|&(kind, gate)| AutoGateName {
                        kind,
                        tech: name(gate),
                    })
                    .collect()
            },
            perks: self.perks.clone(),
            factions: self.factions.clone(),
            missions: self.missions.clone(),
            recruits: self.recruits.clone(),
            research: self.research.clone(),
            recipes: self.recipes.clone(),
            goals: self.goals.clone(),
        };
        serde_wasm_bindgen::to_value(&meta).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Счётчик изменений карты (воркер шлёт base_map, когда он вырос).
    pub fn map_version(&self) -> f64 {
        self.world.resource::<BaseMap>().version as f64
    }

    /// Текущее состояние тайлов базы.
    pub fn base_map(&self) -> Result<JsValue, JsValue> {
        let map = self.world.resource::<BaseMap>();
        let dto = BaseMapDto {
            width: map.width,
            height: map.height,
            cells: &map.cells,
        };
        serde_wasm_bindgen::to_value(&dto).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Маска ворот разметки (§12.111, §12.157) для превью: по байту на клетку, `1` —
    /// тайл здесь поставить можно, `0` — нельзя. **Пустой вектор значит
    /// «правило к этому тайлу не применимо»**, и рендер не красит ничего.
    ///
    /// Считает ядро, а не вид: второй экземпляр правила в JS однажды разойдётся
    /// с этим и покажет клетку, которую фасад отклонит (§12.53). Зовётся маска
    /// каждым кадром — она зависит от чертежей, а те меняются между кадрами, —
    /// и стоит это прохода по карте, то есть меньше самого снапшота.
    ///
    /// `(rx, ry, rw, rh)` — рамка, которую игрок тянет прямо сейчас; нулевая
    /// ширина значит «рамки нет». Клетки внутри неё считаются **по порядку и с
    /// накоплением**, ровно как их разметит `add_blueprint_rect`: каждая
    /// принятая меняет ответ для следующих. Без этого превью обещало бы девять
    /// полок из мазка три на три, а разметилось бы восемь — то самое молчаливое
    /// расхождение, ради которого маска и заводится.
    pub fn buildable(&mut self, tile: i32, rx: i32, ry: i32, rw: i32, rh: i32) -> Vec<u8> {
        let t = tile as i16;
        if !self.gated_by_placement(t) {
            return Vec::new();
        }
        // Вне рамки маска отвечает по плану **без** рамки (§12.302): рамка ещё
        // не размечена, и клетка, загоревшаяся оттого, что её сосед в рамке
        // будто бы уже стоит, обещала бы то, чего мира нет. Выход наверх
        // (§12.348) это и вскрыл: наведённый шлюз служил подходом соседней
        // клетке, и та вспыхивала зелёным под рукой.
        let plan = self.plan();
        let mut framed = plan.clone();
        let rules = self.world.resource::<TileRules>();
        let mut mask = vec![0u8; (self.width * self.height) as usize];
        let mut done = vec![false; mask.len()];
        for (cx, cy) in rect_cells(rx, ry, rw, rh) {
            let ok = may_build(&framed, rules, (cx, cy), t);
            if ok {
                framed.set(cx, cy, t);
            }
            if let Some(i) = self.cell_index(cx, cy) {
                mask[i] = u8::from(ok);
                done[i] = true;
            }
        }
        for y in 0..self.height {
            for x in 0..self.width {
                let i = (y * self.width + x) as usize;
                if !done[i] {
                    mask[i] = u8::from(may_build(&plan, rules, (x, y), t));
                }
            }
        }
        // Разбор — те же ворота, что у `add_blueprint` (§12.372).
        if t < 0 {
            for y in 0..self.height {
                for x in 0..self.width {
                    let i = (y * self.width + x) as usize;
                    if mask[i] == 1 && !self.may_dismantle(x, y) {
                        mask[i] = 0;
                    }
                }
            }
        }
        mask
    }

    /// Подчиняется ли тайл воротам разметки вообще: полка (§12.111), клетка
    /// со свойством зонирования (§12.157), любой тайл при выходе наверх в палитре
    /// (§12.348 — верхний ряд только для выходов) или слой (§12.237 — с основанием в
    /// палитре ворота есть у **любого** тайла: пол не ложится на пол, прочее не
    /// ложится на пустоту). Одно выражение на маску, потому что «правило
    /// неприменимо» — это её пустой вектор, и ошибиться здесь значит не
    /// показать креста там, где фасад откажет.
    fn gated_by_placement(&self, tile: i16) -> bool {
        let rules = self.world.resource::<TileRules>();
        rules.base().is_some()
            || rules.is_solid(tile)
            || rules.is_quiet(tile)
            || rules.is_noisy(tile)
            || rules.is_clean(tile)
            || rules.is_dirty(tile)
            || rules.has_surface()
    }

    /// Номер клетки в маске; `None` — за картой.
    fn cell_index(&self, x: i32, y: i32) -> Option<usize> {
        self.in_bounds(x, y).then(|| (y * self.width + x) as usize)
    }

    /// Поставить чертёж (джоб) `tile` на клетку (x, y). Выполняют коты, по тикам.
    /// `tile = -1` — чертёж сноса: кот придёт на соседнюю клетку и уберёт пол.
    /// Вернёт true, если чертёж добавлен/обновлён.
    pub fn add_blueprint(&mut self, x: i32, y: i32, tile: i32) -> bool {
        note(&mut self.world, format!("build {x} {y} {tile}"));
        if !self.in_bounds(x, y) {
            return false;
        }
        let t = tile as i16;
        // Технология — ворота палитры (§12.27). Проверяем в момент разметки, а
        // не в момент работы: чертёж, который никто никогда не возьмёт, игрок
        // прочтёт как поломку, а не как «сперва изучите».
        if !self.tech_allows(t) {
            return false;
        }
        // У разбора ворота зеркальные (§12.372): что нельзя построить, того
        // нельзя и разобрать, — кроме завала и прочих клеток вне палитры.
        if t < 0 && !self.may_dismantle(x, y) {
            return false;
        }
        // Внутренность объекта поодиночке не ставится (§12.163): сама по себе
        // она не постройка, а деталь другой постройки. В палитре её нет, но
        // ворота обязаны быть здесь — правило, которое держит только вид, это
        // правило, которого нет (инвариант 14). Штампа это не касается: он
        // кладёт свои клетки сам, через `place_structure`.
        if self.world.resource::<TileRules>().is_internal(t) {
            return false;
        }
        // Правило доступа (§12.111) и зонирование (§12.157) — вторые ворота
        // разметки и по тому же доводу: у полки обязан быть проход, а лежанка
        // вплотную к цеху — это спальня, в которой не спят. Считается по плану,
        // то есть с учётом уже размеченного, — иначе одна рамка соберёт монолит.
        let plan = self.plan();
        if !may_build(&plan, self.world.resource::<TileRules>(), (x, y), t) {
            return false;
        }
        let rubble = t < 0 && self.rubble_at(x, y);
        let placed = self.spawn_blueprint(x, y, t);
        // Первый разбор завала открывает инструмент «Расчистить» (§12.449).
        if placed && rubble {
            self.world.resource_mut::<RubbleMet>().0 = true;
        }
        placed
    }

    /// Чертёж на клетке без единых ворот: уже стоящий тайл не размечается, а
    /// чертёж на клетке перезаписывается.
    fn spawn_blueprint(&mut self, x: i32, y: i32, t: i16) -> bool {
        if self.world.resource::<BaseMap>().tile_at(x, y) == t {
            return false; // уже построено этим тайлом
        }
        if let Some(e) = self.blueprint_at(x, y) {
            let mut bp = self.world.get_mut::<Blueprint>(e).unwrap();
            if bp.tile != t {
                bp.tile = t;
                bp.progress = 0;
            }
            return true;
        }
        self.world.spawn(Blueprint {
            x,
            y,
            tile: t,
            progress: 0,
            assignee: None,
            delivered: Vec::new(),
        });
        true
    }

    /// Обследовать или починить руину (§12.379) — кнопка в панели клетки:
    /// работу возьмёт любой свободный кот, как у чертежа. Руина сама говорит,
    /// что с ней делать (`examine`, потом `repair`), поэтому команда одна, а
    /// ворот палитры у неё нет: шлюз чинят, а не строят.
    pub fn fix_at(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("fix {x} {y}"));
        self.fix_blueprint(x, y).is_some()
    }

    /// Во что обернётся работа над руиной в клетке (§12.379): обследование,
    /// если руину ещё не обследовали, иначе ремонт. `None` — клетка не руина.
    pub(crate) fn fix_target(&self, x: i32, y: i32) -> Option<(i16, bool)> {
        if !self.in_bounds(x, y) {
            return None;
        }
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        let rules = self.world.resource::<TileRules>();
        rules
            .examine_of(tile)
            .map(|t| (t, true))
            .or_else(|| rules.repair_of(tile).map(|t| (t, false)))
    }

    /// Чего не хватает базе на ремонт руины в клетке (§12.419): цена ремонта
    /// минус всё, что у базы есть (кучи где угодно и лапы — ремонт это чертёж,
    /// а чертёж берёт и с пола, §12.130), минус обещанное покупателю.
    /// Пусто — материал есть (или это обследование: у него цены нет).
    ///
    /// Одно выражение на кнопку «Починить», приказ коту по руине и подсказку
    /// в панели: разойдись они — кнопка горела бы там, где клик не сработает.
    fn fix_lacks(&mut self, x: i32, y: i32) -> Vec<(usize, i32)> {
        let Some((t, false)) = self.fix_target(x, y) else {
            return Vec::new();
        };
        let below = self.world.resource::<BaseMap>().tile_at(x, y);
        let cost = self
            .world
            .resource::<TileRules>()
            .site_cost(below, t)
            .to_vec();
        if cost.is_empty() {
            return cost;
        }
        let have = {
            let mut piles = self.world.query::<&Stack>();
            let mut loads = self.world.query::<&Carrying>();
            crate::hauling::on_base_counts(piles.iter(&self.world), loads.iter(&self.world))
        };
        let owed = self.owed_for_sale();
        cost.into_iter()
            .filter_map(|(item, need)| {
                let reserved = owed
                    .iter()
                    .find(|&&(i, _)| i == item)
                    .map_or(0, |&(_, n)| n);
                let free = have.get(item).copied().unwrap_or(0) - reserved;
                (free < need).then_some((item, need - free.max(0)))
            })
            .collect()
    }

    /// Почему руину в клетке не починить (§12.419), тегом для панели клетки:
    /// `lacks` — у базы нет материала на ремонт; `built` (§12.424) — нет, но
    /// недостающее стоит в постройке на карте, и снос её вернёт (снос
    /// возвращает цену, `work_jobs`). Пусто — можно (или клетка не руина, или
    /// ремонт уже размечен).
    ///
    /// `built` — это не отказ мягче, а отказ с дорогой назад: единственную
    /// деталь дебюта можно поставить в склад раньше шлюза, и «нет материала»
    /// без слова о складе было бы причиной наполовину (§12.53).
    ///
    /// Раньше обоих — **знакомство** (§12.426): `unseen` — база не видела ни
    /// одного предмета из цены ремонта (кнопки нет вовсе: чем чинить, пока
    /// неясно), `unknown` — видела не все (кнопка погашена, незнакомое — «??»).
    /// Шкала та же, что у строки склада, `Seen` (§12.131): цена руины — тоже
    /// находка, и называть деталь раньше, чем её принесли, — спойлер.
    pub fn fix_why(&mut self, x: i32, y: i32) -> String {
        if self.blueprint_at(x, y).is_some() {
            return String::new();
        }
        if let Some((t, false)) = self.fix_target(x, y) {
            let below = self.world.resource::<BaseMap>().tile_at(x, y);
            let cost = self
                .world
                .resource::<TileRules>()
                .site_cost(below, t)
                .to_vec();
            let seen = self.world.resource::<Seen>();
            let known = cost.iter().filter(|&&(i, _)| seen.saw(i)).count();
            if !cost.is_empty() && known == 0 {
                return "unseen".to_string();
            }
            if known < cost.len() {
                return "unknown".to_string();
            }
        }
        let lacks = self.fix_lacks(x, y);
        if lacks.is_empty() {
            String::new()
        } else if self.held_in_buildings(&lacks) {
            "built".to_string()
        } else {
            "lacks".to_string()
        }
    }

    /// Вернёт ли снос стоящих построек хоть что-то из недостающего (§12.424):
    /// клетка, которую можно разобрать (`may_dismantle` — те же ворота, что у
    /// ластика), и в цене её тайла есть нужный предмет.
    fn held_in_buildings(&mut self, lacks: &[(usize, i32)]) -> bool {
        let (w, h) = {
            let map = self.world.resource::<BaseMap>();
            (map.width, map.height)
        };
        for y in 0..h {
            for x in 0..w {
                let tile = self.world.resource::<BaseMap>().tile_at(x, y);
                if tile < 0 {
                    continue;
                }
                let holds = self
                    .world
                    .resource::<TileRules>()
                    .cost_of(tile)
                    .iter()
                    .any(|&(item, _)| lacks.iter().any(|&(l, _)| l == item));
                if holds && self.may_dismantle(x, y) {
                    return true;
                }
            }
        }
        false
    }

    /// Чертёж работы над руиной: уже размеченный или новый (§12.379).
    /// Новый ремонт без материала на базе не размечается (§12.419): работа,
    /// которую нечем сделать, висела бы молча — та же молчащая кнопка.
    pub(crate) fn fix_blueprint(&mut self, x: i32, y: i32) -> Option<Entity> {
        if self.blueprint_at(x, y).is_none() && !self.fix_lacks(x, y).is_empty() {
            return None;
        }
        let (t, _) = self.fix_target(x, y)?;
        // Руина стоит, где стоит: доступ, зонирование и верхний ряд — ворота
        // **новой** постройки, а не работы над старой. Спросить их значило бы
        // отказать «?» за шахтой, ещё заваленной, — без причины, которую
        // игрок мог бы понять (§12.53): работа просто ждёт, пока до руины
        // докопаются, как любой чертёж. Слой тоже не спрашиваем (§12.425): что
        // во что превращается, руина уже сказала сама (`examine` · `repair`), а
        // `on` у тайла про **стройку** — сломанная лежанка чинится в обычную,
        // которую строят на полу, и с `on: broken_bed` её нельзя было бы
        // поставить из палитры.
        if !self.spawn_blueprint(x, y, t) {
            return None;
        }
        self.blueprint_at(x, y)
    }

    /// Приказ коту по руине (§12.379): работу над ней берёт **этот** кот, а не
    /// ближайший свободный. Сейчас это ярлык — исход от кота не зависит, — но
    /// тем же жестом потом пойдут руины, которые по силам не каждому.
    ///
    /// Чертёж, которому не хватает материала, кот не возьмёт: сперва подвоз
    /// (§12.15). Тогда приказ только размечает работу, и её возьмёт кто угодно.
    /// `None` — клетка не руина, и приказ обычный.
    fn fix_order(&mut self, unit_id: &str, x: i32, y: i32) -> Option<bool> {
        self.fix_target(x, y)?;
        let mut cats = self.world.query::<(Entity, &UnitId, &Position)>();
        let (cat, from) = cats
            .iter(&self.world)
            .find(|(_, id, _)| id.0 == unit_id)
            .map(|(e, _, p)| (e, (p.x, p.y)))?;
        if self.world.get::<Away>(cat).is_some() {
            return Some(false);
        }
        let Some(bp_e) = self.fix_blueprint(x, y) else {
            return Some(false);
        };
        Some(self.take_blueprint(cat, from, bp_e, x, y))
    }

    /// Завал ли на клетке (§12.395): клетка вне палитры (`internal`), не
    /// руина, не деталь объекта-штампа и снимается до пола, а не до ямы, —
    /// значит волна сноса (инвариант 4) её не касается, и разбирать её можно
    /// с любой стороны.
    fn rubble_at(&mut self, x: i32, y: i32) -> bool {
        if !self.in_bounds(x, y) {
            return false;
        }
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        let rules = self.world.resource::<TileRules>();
        if tile < 0 || !rules.is_internal(tile) || rules.is_fixed(tile) || rules.stripped(tile) < 0
        {
            return false;
        }
        self.structure_at(x, y).is_none()
    }

    /// Приказ коту по завалу (§12.395): разбор берёт **этот** кот, как работу
    /// над руиной (§12.379). Снос размечается тем же чертежом, что у кнопки
    /// «Разобрать» и у ластика; уже размеченный не отменяется, а отдаётся коту.
    /// `None` — клетка не завал, и приказ обычный.
    fn clear_order(&mut self, unit_id: &str, x: i32, y: i32) -> Option<bool> {
        if !self.rubble_at(x, y) {
            return None;
        }
        let mut cats = self.world.query::<(Entity, &UnitId, &Position)>();
        let (cat, from) = cats
            .iter(&self.world)
            .find(|(_, id, _)| id.0 == unit_id)
            .map(|(e, _, p)| (e, (p.x, p.y)))?;
        if self.world.get::<Away>(cat).is_some() {
            return Some(false);
        }
        let planned = self
            .blueprint_at(x, y)
            .filter(|&e| self.world.get::<Blueprint>(e).is_some_and(|bp| bp.tile < 0));
        let bp_e = match planned {
            Some(e) => e,
            None => {
                if !self.add_blueprint(x, y, -1) {
                    return Some(false);
                }
                self.blueprint_at(x, y)?
            }
        };
        Some(self.take_blueprint(cat, from, bp_e, x, y))
    }

    /// Отдать размеченную работу именно этому коту — общее у приказа по руине
    /// и по завалу. Работу без материала кот не возьмёт (сперва подвоз,
    /// §12.15), спящего приказ не будит (§12.51): тогда работа только
    /// размечена, и её возьмёт кто угодно.
    fn take_blueprint(
        &mut self,
        cat: Entity,
        from: (i32, i32),
        bp_e: Entity,
        x: i32,
        y: i32,
    ) -> bool {
        let Some((tile, supplied, other)) = ({
            let rules = self.world.resource::<TileRules>();
            self.world.get::<Blueprint>(bp_e).map(|bp| {
                (
                    bp.tile,
                    missing(rules, self.world.resource::<BaseMap>(), bp).is_empty(),
                    bp.assignee,
                )
            })
        }) else {
            return false;
        };
        if !supplied || other == Some(cat) {
            return true;
        }
        if self.world.resource::<AutoRest>().0 && self.world.get::<Rest>(cat).is_some() {
            return true;
        }
        let steps = {
            let map = self.world.resource::<BaseMap>();
            let rules = self.world.resource::<TileRules>();
            let reach = Reach::all(map, rules, from);
            let Some((spot, _)) = build_spot(map, rules, &reach, (x, y), tile, None, &[]) else {
                return true;
            };
            reach.path_to(spot.0, spot.1).unwrap_or_default()
        };
        if let Some(prev) = other {
            self.world
                .entity_mut(prev)
                .remove::<(Assignment, Path, Stride)>();
        }
        self.release_task(cat);
        if let Some(mission_e) = self.world.get::<Squad>(cat).map(|s| s.0) {
            self.disband(mission_e);
        }
        if let Some(mut bp) = self.world.get_mut::<Blueprint>(bp_e) {
            bp.assignee = Some(cat);
        }
        self.world
            .entity_mut(cat)
            .remove::<Order>()
            .insert((Assignment(bp_e), Path { steps }));
        true
    }

    /// Поставить чертежи `tile` на весь прямоугольник — один жест рамкой.
    /// Вернёт true, если хоть одна клетка изменилась.
    pub fn add_blueprint_rect(&mut self, x: i32, y: i32, w: i32, h: i32, tile: i32) -> bool {
        note(
            &mut self.world,
            format!("build_rect {x} {y} {w} {h} {tile}"),
        );
        let mut changed = false;
        for (cx, cy) in rect_cells(x, y, w, h) {
            changed |= self.add_blueprint(cx, cy, tile);
        }
        changed
    }

    /// Клетки штампа `def`, поставленного якорем в `(x, y)` с поворотом `rot`.
    /// `None` — такого штампа нет или он вылезает за карту.
    ///
    /// Одно выражение на всех потребителей — постановку, маску превью и снос
    /// (инвариант 14): второй экземпляр геометрии в JS однажды покажет зелёной
    /// рамку, которую фасад отклонит.
    fn stamp_cells(&self, def: usize, x: i32, y: i32, rot: u8) -> Option<Vec<((i32, i32), i16)>> {
        let rule = self.world.resource::<StructureRules>().0.get(def)?;
        let cells = rule.stamp((x, y), rot);
        cells
            .iter()
            .all(|&((cx, cy), _)| self.in_bounds(cx, cy))
            .then_some(cells)
    }

    /// Влезает ли штамп сюда целиком: ворота те же, что у одиночного тайла
    /// (§12.27, §12.111, §12.157), но спрашиваются **по всему штампу разом**.
    ///
    /// План собирается со **всеми** клетками штампа сразу, и только потом
    /// каждая проверяется. Иначе результат зависел бы от порядка обхода: глухой
    /// ряд лаборатории отнимал бы подход сам у себя, пока ряд мест под ним ещё
    /// не размечен, — и штамп отклонялся бы в зависимости от того, с какого
    /// угла его собирать.
    ///
    /// **Свободные слоты** (§12.283) требуют свободного пола: в карте, без
    /// постройки поверх (`solid` или нет — неважно, слот это место работы, а
    /// не проход) и не под чужим слотом. Отмечаются они в плане **до** проверки
    /// клеток: построенная клетка штампа на собственный слот не встанет, а
    /// лежанка рядом со слотом получит отказ зонирования, как рядом со столом.
    fn stamp_fits(
        &mut self,
        def: usize,
        anchor: (i32, i32),
        rot: u8,
        cells: &[((i32, i32), i16)],
    ) -> bool {
        if cells.is_empty() {
            return false;
        }
        if !self.structure_is_open(def) {
            return false;
        }
        let Some(rule) = self.world.resource::<StructureRules>().0.get(def).cloned() else {
            return false;
        };
        let slots = rule.slots_at(anchor, rot);
        let zone = rule.slot_zone();
        let mut plan = self.plan();
        let floor = self.world.resource::<TileRules>().base();
        for &(sx, sy) in &slots {
            if !self.in_bounds(sx, sy) || plan.slot_at(sx, sy).is_some() {
                return false;
            }
            let t = plan.tile_at(sx, sy);
            let free = match floor {
                Some(f) => t == f,
                None => t >= 0 && !self.world.resource::<TileRules>().is_solid(t),
            };
            if !free {
                return false;
            }
        }
        for &((cx, cy), t) in cells {
            plan.set(cx, cy, t);
        }
        for &(sx, sy) in &slots {
            plan.reserve(sx, sy, zone);
        }
        let (map, rules) = (
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
        );
        // Клетка, где этот тайл уже стоит, штамп не держит: `place_structure`
        // её пропускает, а спросить её воротами значило бы спросить «можно ли
        // лабораторию на лабораторию» — и получить отказ слоя (§12.237).
        //
        // Свободные слоты спрашиваются зонированием тайла, чей шум они несут:
        // поставить стол брифинга так, что слот ляжет вплотную к лежанке,
        // нельзя по тому же доводу, что и наоборот.
        cells
            .iter()
            .all(|&((cx, cy), t)| map.tile_at(cx, cy) == t || may_build(&plan, rules, (cx, cy), t))
            && slots
                .iter()
                .all(|&at| crate::jobs::zoning_ok(&plan, rules, at, zone))
    }

    /// Открыт ли объект-штамп (§12.160, §12.258): одно выражение на постановку и
    /// на палитру (`structures_open` в снимке).
    ///
    /// Ворота у объекта **двое**: своя технология и ворота каждого тайла
    /// штампа. Первая — то, ради чего лаборатория на три места вообще стоит в
    /// дереве науки; вторые — чтобы штамп не протащил в мир закрытый тайл в
    /// обход §12.27, и ими же парта ждёт темы «Наставничество» (§12.259).
    pub(crate) fn structure_is_open(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<StructureRules>().0.get(def).cloned() else {
            return false;
        };
        // Штамп стартовой застройки (§12.418) не строится вовсе: пыльный стол
        // чинят картой, а новые столы ставят обычным местом брифинга.
        if rule.internal {
            return false;
        }
        if !rule.tech.is_empty() && !self.world.resource::<Techs>().knows(&rule.tech) {
            return false;
        }
        rule.cells
            .iter()
            .flatten()
            .flatten()
            .all(|&t| self.tech_allows(t))
    }

    /// Маска превью для штампа: влезает ли он якорем в каждую клетку карты.
    ///
    /// Байт на клетку, как у `buildable`, но отвечает он не «можно ли сюда
    /// тайл», а «встанет ли отсюда весь штамп»: у объекта запрещённой бывает
    /// только постановка целиком, и красить половину рамки было бы враньём.
    ///
    /// Считается **по всей карте**, а не по рамке под курсором (§12.302): из неё
    /// вид красит, куда объект вообще встанет, ещё до того, как игрок повёл
    /// мышь. Рамки у штампа нет и накопления тоже — штамп ставится одним
    /// кликом, и ответ по якорю от соседних якорей не зависит. Дорого (штамп
    /// на каждую клетку), поэтому воркер зовёт её не каждым кадром, а только
    /// когда ответ мог измениться.
    pub fn structure_buildable(&mut self, def: i32, rot: i32) -> Vec<u8> {
        let (def, rot) = (def.max(0) as usize, rot.rem_euclid(4) as u8);
        if def >= self.world.resource::<StructureRules>().0.len() {
            return Vec::new();
        }
        let mut out = vec![0u8; (self.width * self.height) as usize];
        for cy in 0..self.height {
            for cx in 0..self.width {
                let ok = self
                    .stamp_cells(def, cx, cy, rot)
                    .is_some_and(|cells| self.stamp_fits(def, (cx, cy), rot, &cells));
                out[(cy * self.width + cx) as usize] = u8::from(ok);
            }
        }
        out
    }

    /// Поставить объект-штамп якорем в `(x, y)` с поворотом `rot` (§12.160).
    ///
    /// Решение **атомарно**: либо весь штамп размечен, либо не поставлено
    /// ничего. Это единственное, чем штамп отличается от рамки тайлов, где
    /// частичный успех — норма: рамка это N решений игрока, а штамп одно.
    ///
    /// Чертежей заводится по одному на клетку, поэтому стройку, подвоз и снос
    /// ведёт вся прежняя машинерия; сущность `Structure` нужна ровно затем,
    /// чтобы объект можно было снести целиком и посчитать слотом.
    pub fn place_structure(&mut self, def: i32, x: i32, y: i32, rot: i32) -> bool {
        note(&mut self.world, format!("place {def} {x} {y} {rot}"));
        if def < 0 {
            return false;
        }
        let (d, rot) = (def as usize, rot.rem_euclid(4) as u8);
        let Some(cells) = self.stamp_cells(d, x, y, rot) else {
            return false;
        };
        if !self.stamp_fits(d, (x, y), rot, &cells) {
            return false;
        }
        for &((cx, cy), t) in &cells {
            if self.world.resource::<BaseMap>().tile_at(cx, cy) == t {
                continue; // эта клетка уже такая — чертежу нечего делать
            }
            if let Some(e) = self.blueprint_at(cx, cy) {
                let mut bp = self.world.get_mut::<Blueprint>(e).unwrap();
                if bp.tile != t {
                    bp.tile = t;
                    bp.progress = 0;
                }
                continue;
            }
            self.world.spawn(Blueprint {
                x: cx,
                y: cy,
                tile: t,
                progress: 0,
                assignee: None,
                delivered: Vec::new(),
            });
        }
        let serial = self.next_serial();
        self.world.spawn(Structure {
            def: d,
            anchor: (x, y),
            rot,
            serial,
            name: String::new(),
        });
        true
    }

    /// Следующий порядковый номер постановки (§12.284): после наибольшего из
    /// стоящих объектов. Счётчика-ресурса нет — номер едет в снимке у самого
    /// объекта, и второй источник «сколько поставлено» разошёлся бы с миром.
    pub(crate) fn next_serial(&mut self) -> u32 {
        let mut q = self.world.query::<&Structure>();
        q.iter(&self.world).map(|s| s.serial).max().unwrap_or(0) + 1
    }

    /// Штамп, которому принадлежит клетка: `(сущность, его клетки)`.
    ///
    /// Линейный поиск по `Structure`, как `blueprint_at` по чертежам: объектов
    /// на базе десятки, а второй реестр «клетка → объект» разошёлся бы с картой
    /// на первом же сносе.
    fn structure_at(&mut self, x: i32, y: i32) -> Option<(Entity, Vec<((i32, i32), i16)>)> {
        let mut q = self.world.query::<(Entity, &Structure)>();
        let found: Vec<(Entity, usize, (i32, i32), u8)> = q
            .iter(&self.world)
            .map(|(e, s)| (e, s.def, s.anchor, s.rot))
            .collect();
        for (e, def, anchor, rot) in found {
            let cells = self.stamp_cells(def, anchor.0, anchor.1, rot)?;
            if cells.iter().any(|&(xy, _)| xy == (x, y)) {
                return Some((e, cells));
            }
        }
        None
    }

    /// Ластик игрока: отменить чертёж, либо запланировать снос построенного тайла.
    ///
    /// Отмена плана мгновенна — строить ещё не начинали, и большая часть «ой, не
    /// туда» приходится именно на неё. Снос готового тайла идёт через ту же
    /// очередь, что и стройка: чертёж с `tile = -1`, кот приходит на соседнюю
    /// клетку и работает. Повторный ластик по клетке с чертежом сноса отменяет
    /// его. Вернёт true, если что-то изменилось.
    pub fn plan_demolish(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("erase {x} {y}"));
        self.plan_demolish_rect(x, y, 1, 1)
    }

    /// Ластик по прямоугольнику. Решение принимается на всю рамку сразу: сперва
    /// снимаем чертежи, и только если снимать было нечего — планируем снос пола.
    ///
    /// Потайловый переключатель на рамке дал бы кашу: там, где часть клеток уже
    /// запланирована, один жест половину снял бы, а половину поставил, и результат
    /// зависел бы от того, что игрок делал раньше. Порядок «сначала отмена» ещё и
    /// безопаснее — отмена ничего не разрушает.
    /// Инструмент «Разбор завала» (§12.432): ластик, который берёт **только
    /// завал** (`TileRules::is_rubble`), — постройку им не снести, сколько рамкой
    /// ни задень. Работает переключателем: есть в рамке неразмеченный завал —
    /// размечаются все такие; весь уже размечен — разметка снимается. Снос тот
    /// же, что у ластика и кнопки «Разобрать» (`add_blueprint(.., -1)`).
    pub fn clear_rubble_rect(&mut self, x: i32, y: i32, w: i32, h: i32) -> bool {
        note(&mut self.world, format!("clear_rubble {x} {y} {w} {h}"));
        let rubble: Vec<(i32, i32)> = {
            let (map, rules) = (
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
            );
            rect_cells(x, y, w, h)
                .filter(|&(cx, cy)| rules.is_rubble(map.tile_at(cx, cy)))
                .collect()
        };
        let (marked, fresh): (Vec<_>, Vec<_>) = rubble
            .into_iter()
            .partition(|&(cx, cy)| self.demolish_planned(cx, cy));
        let mut changed = false;
        if fresh.is_empty() {
            for (cx, cy) in marked {
                changed |= self.cancel_blueprint(cx, cy);
            }
        } else {
            for (cx, cy) in fresh {
                changed |= self.add_blueprint(cx, cy, -1);
            }
        }
        changed
    }

    /// Маска инструмента «Разбор завала» (§12.432): 1 там, где завал ещё не
    /// размечен на разбор. Вид красит её теми же зелёными клетками, что маску
    /// постройки (§12.302).
    pub fn rubble_mask(&mut self) -> Vec<u8> {
        let (w, h) = (self.width, self.height);
        // Размеченный снос собираем разом: маска считается каждым кадром, пока
        // инструмент в руке, и опрос чертежей на каждую клетку стоил бы
        // клетки × чертежи.
        let planned: std::collections::HashSet<(i32, i32)> = {
            let mut q = self.world.query::<&Blueprint>();
            q.iter(&self.world)
                .filter(|bp| bp.tile < 0)
                .map(|bp| (bp.x, bp.y))
                .collect()
        };
        let (map, rules) = (
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
        );
        let mut mask = vec![0u8; (w * h) as usize];
        for y in 0..h {
            for x in 0..w {
                if rules.is_rubble(map.tile_at(x, y)) && !planned.contains(&(x, y)) {
                    mask[(y * w + x) as usize] = 1;
                }
            }
        }
        mask
    }

    /// Размечен ли на клетке снос (чертёж с тайлом `-1`).
    pub(crate) fn demolish_planned(&mut self, x: i32, y: i32) -> bool {
        self.blueprint_at(x, y)
            .is_some_and(|e| self.world.get::<Blueprint>(e).is_some_and(|bp| bp.tile < 0))
    }

    pub fn plan_demolish_rect(&mut self, x: i32, y: i32, w: i32, h: i32) -> bool {
        note(&mut self.world, format!("erase_rect {x} {y} {w} {h}"));
        // Объект убирается **целиком и одним решением** (§12.160): половина
        // лаборатории — не лаборатория на полтора места, а мусор.
        //
        // ⚠️ Правило «сперва отмена, и если было что отменять — выходим» к нему
        // не применяется, и это не мелочь. У недостроенного объекта часть клеток
        // стоит чертежами, а часть уже построена: отмена сняла бы первые и
        // вышла, оставив вторые стоять, — а сущность объекта к тому моменту уже
        // despawn'нута, и каждый следующий ластик работал бы поклеточно. Ровно
        // так лаборатория и разбиралась по кусочкам.
        //
        // Поэтому у объекта отмена и снос — не альтернативы, а две половины
        // одного решения: спланированные клетки снимаются, построенные встают в
        // снос, и после жеста от объекта не остаётся ничего.
        let mut done: Vec<(i32, i32)> = Vec::new();
        let mut changed = false;
        for (cx, cy) in rect_cells(x, y, w, h) {
            if done.contains(&(cx, cy)) {
                continue;
            }
            let Some((e, whole)) = self.structure_at(cx, cy) else {
                continue;
            };
            // Стартовый штамп (`internal`, §12.418) целиком не сносится: его
            // клетки лежат под завалом, и ластик снимает с них по слою, как с
            // любого завала (§12.420). Объект при этом живёт —
            // `prune_structures` считает раскопку и ремонт ростом клетки.
            let internal = self
                .world
                .get::<Structure>(e)
                .and_then(|s| self.world.resource::<StructureRules>().0.get(s.def))
                .is_some_and(|r| r.internal);
            if internal {
                continue;
            }
            self.world.despawn(e);
            for (xy, tile) in whole {
                changed |= self.cancel_blueprint(xy.0, xy.1);
                // Снос планируется только тому, что объект **успел построить**:
                // клетка, до которой стройка не дошла, так и осталась полом, и
                // сносить под ней нечего — жест отменяет постройку, а не
                // выкапывает яму на её месте.
                if self.world.resource::<BaseMap>().tile_at(xy.0, xy.1) == tile {
                    changed |= self.add_blueprint(xy.0, xy.1, -1);
                }
                done.push(xy);
            }
        }

        // Остальная рамка — прежним правилом: сперва отмена, и только если
        // снимать было нечего, планируем снос.
        //
        // Выход наверх (`surface`: шлюз и его руины) рамка не трогает вовсе
        // (§12.411): без него нет ни вылазок, ни новых котов, и сносят его
        // только кликом по одной клетке — осознанно, а не заодно с завалом.
        // Завал над шлюзом (§12.418) — не выход, а завал: он `surface` лишь
        // потому, что лежит в верхнем ряду, и рамка берёт его, как любой
        // другой. Отличает его то же, что любой завал: вне палитры и не
        // `fixed` (шлюз и руины `fixed`).
        let single = w.abs() <= 1 && h.abs() <= 1;
        let cells: Vec<(i32, i32)> = {
            let (map, rules) = (
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
            );
            rect_cells(x, y, w, h)
                .filter(|c| !done.contains(c))
                .filter(|&(cx, cy)| {
                    let t = map.tile_at(cx, cy);
                    single || !rules.is_surface(t) || (rules.is_internal(t) && !rules.is_fixed(t))
                })
                .collect()
        };
        let mut cancelled = false;
        for &(cx, cy) in &cells {
            cancelled |= self.cancel_blueprint(cx, cy);
        }
        if cancelled {
            return true;
        }
        // Ластик снимает **верхний слой рамки** (§12.237, §12.238): стираются
        // только клетки самого высокого уровня под ней — улучшения, если они
        // есть, иначе постройки, иначе пол. Поклеточное «каждой клетке по
        // слою» оставило бы там, где постройки соседят с голым полом, рваный
        // край ям, которого никто не просил. Без основания в палитре уровень у
        // всего построенного один — ровно как раньше.
        let targets: Vec<(i32, i32)> = {
            let (map, rules) = (
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
            );
            // Завал (`internal` и `solid`, §12.372) — всегда верхний слой,
            // сколько бы под ним ни лежало (§12.408): завал над найденным ящиком
            // (§12.404) на уровень выше голого завала, и рамка по всей базе
            // брала только его. Только завал (§12.411): шлюз тоже `internal`,
            // но он постройка, а не обломки. Неснимаемое (`fixed`: пыльный и
            // починенный стол, §12.418) завалом не считается — иначе рамка
            // целилась бы в него и не снимала больше ничего.
            let level = |&(cx, cy): &(i32, i32)| {
                let t = map.tile_at(cx, cy);
                if rules.is_rubble(t) {
                    usize::MAX
                } else {
                    rules.level(t)
                }
            };
            let top = cells.iter().map(level).max().unwrap_or(0);
            cells.iter().copied().filter(|c| level(c) == top).collect()
        };
        let mut planned = changed;
        for &(cx, cy) in &targets {
            planned |= self.add_blueprint(cx, cy, -1);
        }
        planned
    }

    /// Убирать ли лом с пола без приказа игрока.
    ///
    /// Выключение снимает все пометки и разворачивает котов, которые шли за
    /// кучей: иначе переключатель выглядел бы сломанным — коты продолжали бы
    /// разбирать помеченное. Кот, уже несущий груз, свою ходку доводит до
    /// конца: бросать лом посреди базы хуже, чем донести (§12.16).
    pub fn set_auto_tidy(&mut self, on: bool) {
        note(&mut self.world, format!("auto_tidy {on}"));
        self.world.resource_mut::<AutoTidy>().0 = on;
        if on {
            return;
        }

        let mut marked = self.world.query_filtered::<Entity, With<ToStore>>();
        for e in marked.iter(&self.world).collect::<Vec<_>>() {
            self.world.entity_mut(e).remove::<ToStore>();
        }

        let mut q = self.world.query::<(Entity, &Haul, Option<&Carrying>)>();
        let going: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, haul, load)| matches!(haul.to, HaulTo::Store(_)) && load.is_none())
            .map(|(e, ..)| e)
            .collect();
        for e in going {
            self.world.entity_mut(e).remove::<(Haul, Path, Stride)>();
        }
    }

    /// Бросает ли кот начатое, когда бодрость ушла ниже критического порога
    /// (§12.33). Выключено — коты работают до нуля и валятся где стоят, как до
    /// второго порога.
    ///
    /// В отличие от `set_auto_tidy`, выключение **никого не будит**: уже
    /// спящий кот — это состояние, а не пометка игрока, и снимать её значило бы
    /// поднимать котов на нуле бодрости, чтобы они тут же упали снова.
    pub fn set_auto_rest(&mut self, on: bool) {
        note(&mut self.world, format!("auto_rest {on}"));
        self.world.resource_mut::<AutoRest>().0 = on;
    }

    /// Пометить кучи под рамкой «на склад» — или снять пометку.
    ///
    /// Решение принимается на всю рамку сразу, по правилу ластика (§12.13):
    /// есть под рамкой хоть одна помеченная куча — снимаем все пометки, нет —
    /// помечаем все. Кота выбирать не нужно: как и чертёж, это разметка работы,
    /// а возьмёт её любой свободный.
    ///
    /// Вернёт true, если что-то изменилось.
    pub fn mark_to_store_rect(&mut self, x: i32, y: i32, w: i32, h: i32) -> bool {
        note(&mut self.world, format!("store_rect {x} {y} {w} {h}"));
        let cells: Vec<(i32, i32)> = rect_cells(x, y, w, h).collect();
        let mut q = self
            .world
            .query::<(Entity, &Position, Option<&ToStore>, &Stack)>();
        let under: Vec<(Entity, bool)> = q
            .iter(&self.world)
            .filter(|(_, p, ..)| cells.contains(&(p.x, p.y)))
            .map(|(e, _, mark, _)| (e, mark.is_some()))
            .collect();
        if under.is_empty() {
            return false;
        }

        let unmark = under.iter().any(|&(_, marked)| marked);
        for (e, marked) in under {
            match (unmark, marked) {
                (true, true) => {
                    self.world.entity_mut(e).remove::<ToStore>();
                }
                (false, false) => {
                    self.world.entity_mut(e).insert(ToStore);
                }
                _ => {}
            }
        }
        true
    }

    /// Включить предмет в набор ящика на клетке `(x, y)` или выключить (§12.195).
    ///
    /// **Ящик — обычный тайл с ненулевым `priority`**, и в этом всё правило:
    /// материал ходит только вверх по ярусам, а набор говорит, какой именно
    /// материал сюда пускают. Записи нет — ящик не принимает ничего (§12.402):
    /// что в нём держать, решает игрок, а снятие последнего предмета
    /// возвращает ящик в это состояние.
    ///
    /// Ворота одни — **у клетки должен быть ярус**. Настроить склад нельзя
    /// намеренно: он и так вместительнее (20 против 10), и адресный склад побил
    /// бы ящик разом по всем осям, а развилка «плотность против близости»
    /// исчезла бы вместе с ним. Технологических ворот у команды нет: их
    /// заменяет `tech` самого тайла — нет ящика, нечего и настраивать (тем же
    /// доводом §12.96 обошёлся без проверки «заказов не больше, чем
    /// мастерских»). Под `automation:` (§12.93) правило не идёт: там то, что
    /// база делает без присмотра, а набор лишь перенаправляет идущую уборку.
    ///
    /// Вернёт false, если в клетке не ящик или предмета такого нет.
    pub fn set_bin(&mut self, x: i32, y: i32, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("bin {x} {y} {item} {on}"));
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        if self.world.resource::<TileRules>().priority_of(tile) <= 0 {
            return false;
        }
        // Палитра, а не `ItemRules`: индекс приезжает из вида, и мерить его надо
        // тем же списком, по которому вид его и назвал. Молчаливая запись
        // несуществующего типа пережила бы сохранение — ящик принимал бы ничто.
        if self.items.len() <= item {
            return false;
        }
        self.world.resource_mut::<Bins>().set(x, y, item, on);
        // Сменили назначение — то, чего ящик больше не принимает, помечено на
        // вывоз тем же кликом (§12.402): это решение игрока, и ждать
        // «Автоуборки» ему незачем. Дальше всё делает обычная уборка — везёт
        // туда, где примут, а некуда — выносит на пол рядом (`unload_spot`).
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let bins = self.world.resource::<Bins>();
        let evicted: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, p, s)| (p.x, p.y) == (x, y) && !bins.accepts(true, x, y, s.item))
            .map(|(e, ..)| e)
            .collect();
        for e in evicted {
            self.world.entity_mut(e).insert(ToStore);
        }
        true
    }

    /// Отправить названных котов на миссию `def` (индекс в палитре `map_meta`).
    ///
    /// **Отряд выбирает игрок, поимённо** — единственная работа, где исполнитель
    /// не раздаётся симуляцией (§12.23). Причина одна: от состава зависит исход.
    /// Недокомплект разрешён (§12.113): минимум вилки — рекомендация, а не
    /// допуск, и платит за него сам игрок — долей добычи и сроком. Безусловный
    /// минимум остался у вылазки за своим: им меряется обратимость плена.
    ///
    /// Заявка снимает с выбранных текущие задачи — как приказ игрока (§12.15):
    /// решение отправить кота в поле весомее начатой им стройки. **Кроме сна**
    /// (§12.51): пока включено «Беречь себя», спящий боец досыпает своё, а
    /// отряд его ждёт — ровно так же, как ждёт истощённого (§12.23). Иначе
    /// выключатель отменял бы только второй порог, а вылазка поднимала бы кота
    /// с лежанки в обход обоих.
    ///
    /// **Вылазок идёт столько, сколько узлов связи** (§12.59): узел — это слот,
    /// как мастерская для заказа и пост для сделки (§12.55). Ноль узлов — ноль
    /// вылазок, исключения «одна всегда бесплатна» нет: она сделала бы первый
    /// узел бесполезным, а правило — правилом с оговоркой.
    ///
    /// **Двух вылазок по одному заказу не бывает.** Отменять их пришлось бы по
    /// номеру в списке, а порядок обхода сущностей ECS недетерминирован (§11) —
    /// та же причина, по которой заказ отменяется по рецепту (§12.55). Читается
    /// это и без кода: заказ у фракции уже взят.
    ///
    /// Вернёт false, если миссии нет, все узлы заняты, эта вылазка уже идёт,
    /// состав не тот или до общего шлюза дойдут не все.
    ///
    /// **Наружу эта форма не ходит** (§12.61): в интерфейсе состав живёт на узле,
    /// и `launch_node` — единственная кнопка. Здесь она осталась примитивом, на
    /// котором стоят тесты механики: «этот отряд, любой свободный узел».
    #[cfg(test)]
    pub(crate) fn launch(&mut self, def: usize, units: Vec<String>) -> bool {
        note(&mut self.world, format!("launch {def} {}", units.join(",")));
        self.launch_legacy(def, units, None)
    }

    /// То же, но на гекс названного участка (§12.198, §12.495) — для тестов
    /// зачистки.
    #[cfg(test)]
    pub(crate) fn launch_to(&mut self, def: usize, units: Vec<String>, site: usize) -> bool {
        note(&mut self.world, format!("launch_to {def} {site}"));
        let spot = crate::sites::site_hex(self.world.resource::<SiteRules>(), site);
        self.launch_legacy(def, units, spot.or(Some([i32::MIN / 2, 0])))
    }

    /// То же, но на любой гекс карты (§12.495).
    #[cfg(test)]
    pub(crate) fn launch_spot(&mut self, def: usize, units: Vec<String>, spot: Hex) -> bool {
        self.launch_legacy(def, units, Some(spot))
    }

    /// Тестовая форма заявки (§12.469): стол — первый свободный, а отряд —
    /// тот, которого звали этим столом (`Team::alias`), заведённый, если его
    /// нет: тесты до §12.469 сажали радиста «к столу» и отправляли котов
    /// списком, то есть отрядом стола. Сам стол с §12.470 отряда не приводит.
    #[cfg(test)]
    fn launch_legacy(&mut self, def: usize, units: Vec<String>, site: Option<Hex>) -> bool {
        self.crew_key = self
            .free_node_cell(None)
            .and_then(|t| self.squad_at(t.0, t.1, true));
        let ok = self.launch_at(def, units, None, site, false);
        self.crew_key = None;
        ok
    }

    /// Кого игрок отметил в «Окрестностях» штаба (§12.349): только для
    /// прогноза карточек, мир не меняет.
    pub fn set_nearby_pick(&mut self, units: Vec<String>) {
        self.nearby_pick = units;
    }

    /// Поставить котов работать на заказ (§12.522) — выбор игрока в карточке;
    /// пустой список возвращает выбор ядру. `crew` — отряд, для которого
    /// выбирали: сменился состав — выбор больше не действует, иначе взятый в
    /// подмогу кот молча вставал бы в ждущие. Мир не меняет.
    pub fn set_workers(&mut self, def: usize, units: Vec<String>, mut crew: Vec<String>) {
        note(
            &mut self.world,
            format!("set_workers {def} {}", units.join(",")),
        );
        if units.is_empty() {
            self.worker_pick.remove(&def);
        } else {
            crew.sort_unstable();
            self.worker_pick.insert(def, WorkerPick { units, crew });
        }
    }

    /// Кто из выбранных групп остаётся дома на эту вылазку (§12.524). Разовый
    /// выбор: читают его прогноз и заявка (`roster_of`), группа не меняется.
    pub fn set_stay_pick(&mut self, units: Vec<String>) {
        note(&mut self.world, format!("set_stay {}", units.join(",")));
        self.stay_pick = units;
    }

    /// Отправить **свободных** котов (§12.349) — не записанных ни в один
    /// отряд и не взятых на вылазку — на **любой** заказ без стола брифинга и
    /// без слота вылазки, прямо к ближайшему шлюзу. Ворота заказа те же, что
    /// у отряда (`launch_at`); радиста у них нет — он приписан к столу.
    /// `site` — куда идти у зачистки, `-1` — «не назван», как у `launch_node`.
    pub fn scavenge(&mut self, def: usize, units: Vec<String>, site: i32) -> bool {
        note(
            &mut self.world,
            format!("scavenge {def} {} {site}", units.join(",")),
        );
        // Кот отряда на автоповторе занят им (§12.525).
        let rules = self.world.resource::<AutoRaids>();
        if units.iter().any(|id| rules.has_unit(id)) {
            return false;
        }
        self.launch_at(def, units, None, spot_of(site), true)
    }

    /// Отправить в вылазку отряд, приписанный к гаражу `(x, y)` (§12.61,
    /// §12.152).
    ///
    /// **Гараж заменяет выбор отряда**, и это вся суть этапа: состав хранится на
    /// клетке (`Enlisted`), а не собирается кликами перед каждым уходом. Отсюда и
    /// адресация по клетке, а не по отряду: гаражей может быть несколько, и
    /// кнопка вылазки обязана знать, чей отряд идёт. Отвергнуто «оба способа
    /// разом» (выделенные коты перекрывают приписку): два источника правды о
    /// том, кто идёт, — и игрок не знает, какой сработает.
    ///
    /// Слот берётся **именно этот**, а не первый свободный: гараж, который игрок
    /// нажал, и дверь, из которой отряд уйдёт, обязаны совпадать. До §12.152
    /// слот брала рация, а дверь подбирал `pick_gate` — и совпадать им было
    /// нечем.
    ///
    /// Вернёт false, если в клетке не гараж, гараж уже занят вылазкой или его
    /// отряд не подходит заказу — всё то же, что и у `launch`.
    /// `site` — куда идти (§12.198): индекс участка, `-1` = «не назван».
    /// Обычному заказу называть нечего — место у него своё; у заказа на
    /// зачистку это и есть решение игрока, а «не назван» значит «на самый
    /// запущенный очаг» (`aim_of`), то есть ровно то, что делает правило
    /// автовылазки.
    pub fn launch_node(&mut self, def: usize, x: i32, y: i32, site: i32) -> bool {
        note(&mut self.world, format!("launch_node {def} {x} {y} {site}"));
        let Some((x, y)) = self.squad_at(x, y, true) else {
            return false;
        };
        if !self.node_is_free(x, y) {
            return false;
        }
        // Отряд на автомиссии расписан (§12.400, отменяет автопаузу §12.72):
        // на **другой** заказ его не отпускают, пока игрок сам не снял правило
        // (паузы у правила с §12.440 нет). Прежде приказ усыплял правило
        // молча, и рутина вставала без решения игрока — вернувшийся отряд
        // оставался дома, и об этом говорил только приглушённый значок.
        // Свой заказ правила не держит: правило уходит через эту же кнопку.
        let ruled = self.world.resource::<AutoRaids>().of(x, y);
        if ruled.is_some_and(|d| d != def) {
            return false;
        }
        // **Заказ назначается отряду, а не готовым лапам** (§12.191, сужает
        // §12.148). Ворот «все готовы» здесь больше нет: неготовый кот не
        // отменяет решение игрока, а откладывает уход. Отряд записывается в
        // вылазку целиком, спящие и раненые ждут своего часа у себя, и сбор
        // кончается ровно тогда, когда последний из состава встал на шлюз
        // (`run_missions`).
        //
        // §12.148 при этом цел: узел по-прежнему уходит **всем составом или
        // никак**, — изменилось только то, что «никак» стало «пока никак».
        // Правило автовылазки ждёт готовности по-прежнему (`squad_is_fit` в
        // `run_auto_raids`): оно принимает решение без присмотра и занимало бы
        // слот на всё время сна.
        let aim = spot_of(site);
        // Группа на автоповторе уходит со своим отрядом и своим столом
        // (§12.525): «сходите прямо сейчас» состава не меняет.
        if let Some(rule) = self.world.resource::<AutoRaids>().rule(x, y).cloned() {
            return self.launch_rule(&rule, aim);
        }
        let units = self.roster_of(x, y);
        self.launch_crew(def, units, vec![(x, y)], aim, None)
    }

    /// Заявка вылазки отрядами `teams` (первый — ведущий) и котами `units`
    /// (§12.469): стол берёт сама вылазка — свободный, ближайший к составу.
    /// Без отрядов — вылазка свободных котов на дальний заказ (этап 3).
    fn launch_crew(
        &mut self,
        def: usize,
        units: Vec<String>,
        teams: Vec<(i32, i32)>,
        aim: Option<Hex>,
        table: Option<(i32, i32)>,
    ) -> bool {
        // Рядом с базой стол не нужен и группе (§12.541): прямо к шлюзу.
        let table = if self.order_needs_table(def) {
            let from = self.node_crew(&units).first().map(|&(_, at)| at);
            // Отряд на автоповторе садится за свой стол, прочие — за свободный.
            let Some(table) = table.or_else(|| self.free_node_cell(from)) else {
                return false;
            };
            Some(table)
        } else {
            None
        };
        self.crew_key = teams.first().copied();
        let ok = self.launch_at(def, units, table, aim, table.is_none());
        self.crew_key = None;
        if ok && teams.len() > 1 {
            let mut q = self.world.query::<&mut Mission>();
            if let Some(mut m) = q
                .iter_mut(&mut self.world)
                .find(|m| m.crew == Some(teams[0]))
            {
                m.joined = teams[1..].to_vec();
            }
        }
        if ok {
            self.stay_pick.clear();
        }
        ok
    }

    /// Садится ли отряд с этим заказом за стол брифинга (§12.541).
    fn order_needs_table(&self, def: usize) -> bool {
        self.world
            .resource::<MissionRules>()
            .0
            .get(def)
            .is_none_or(MissionRule::needs_table)
    }

    /// Какие отряды выбраны в штабе разом (§12.364): только для прогноза
    /// общей вылазки, мир не меняет. Клетки столов плоским списком `x, y, …`.
    pub fn set_squad_pick(&mut self, cells: Vec<i32>) {
        self.squad_pick = cells
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&[x, y]| (x, y))
            .collect();
    }

    /// Отправить **одной вылазкой** несколько отрядов (§12.364) и свободных
    /// котов с ними (§12.365, `units` — по `id`; свободный не приписывается к
    /// столу и после возвращения остаётся свободным). Клетки столов
    /// плоским списком `x, y, …`; первый — ведущий: за его столом брифинг, его
    /// радист держит связь, через ближайший к нему шлюз уходят все. Слоты
    /// держатся у каждого стола, а предел заказа меряет объединённый состав —
    /// тем же `launch_at`, что у одного отряда. Один стол — то же, что
    /// `launch_node`.
    pub fn launch_nodes(
        &mut self,
        def: usize,
        cells: Vec<i32>,
        units: Vec<String>,
        site: i32,
    ) -> bool {
        note(
            &mut self.world,
            format!("launch_nodes {def} {cells:?} {} {site}", units.join(",")),
        );
        let pick: Vec<(i32, i32)> = cells
            .as_chunks::<2>()
            .0
            .iter()
            .filter_map(|&[x, y]| self.squad_at(x, y, true))
            .collect();
        let Some((cells, extra)) = self.combo_of(&pick, &units) else {
            return units.is_empty()
                && pick
                    .iter()
                    .find(|&&(x, y)| !self.roster_of(x, y).is_empty())
                    .is_some_and(|&(x, y)| self.launch_node(def, x, y, site));
        };
        // Названный свободный кот, которого свободным уже нет (ушёл, зачислен),
        // отклоняет заявку целиком — подрезать список значило бы решать за
        // игрока, кто пойдёт (как у `scavenge`).
        if extra.len() != units.len() || cells.iter().any(|&(x, y)| !self.node_is_free(x, y)) {
            return false;
        }
        // Отряд на автомиссии в общую вылазку не берут (§12.400), как и в
        // одиночную (`launch_node`).
        if cells
            .iter()
            .any(|&(x, y)| self.world.resource::<AutoRaids>().of(x, y).is_some())
        {
            return false;
        }
        let mut units = self.rosters_of(&cells);
        units.extend(extra);
        units.sort_unstable();
        units.dedup();
        let aim = spot_of(site);
        self.launch_crew(def, units, cells, aim, None)
    }

    /// Кто из списка уйдёт прямо сейчас — сущность и клетка (§12.70).
    ///
    /// **Одно место на кнопку и на панель.** Цена решения обязана быть видна до
    /// нажатия (сколько лап уйдёт → срок и доля), а второй экземпляр правила
    /// «кто готов» однажды разошёлся бы с фасадом, и панель обещала бы состав,
    /// которого вылазка не увидит, — та же болезнь, из-за которой свободу
    /// ячейки поста считает одно выражение (§12.68).
    ///
    /// Дубликаты отсекаются по сущности: «три раза excellent» — это один кот,
    /// а не отряд.
    fn ready_crew(&mut self, units: &[String]) -> Vec<(Entity, (i32, i32))> {
        let spare = self.world.resource::<AutoRest>().0;
        let hurt = self.world.resource::<HealthRules>().hurt;
        let mut crew: Vec<(Entity, (i32, i32))> = Vec::new();
        let mut q = self.world.query::<(
            Entity,
            &UnitId,
            &Position,
            Option<&Away>,
            Option<&Health>,
            Option<&Rest>,
        )>();
        for id in units {
            let found = q
                .iter(&self.world)
                .find(|(_, u, _, away, health, rest)| {
                    u.0 == *id
                        && away.is_none()
                        && !(spare && rest.is_some())
                        && health.is_none_or(|h: &Health| h.0 > hurt)
                })
                .map(|(e, _, p, ..)| (e, (p.x, p.y)));
            if let Some(cat) = found
                && !crew.iter().any(|&(e, _)| e == cat.0)
            {
                crew.push(cat);
            }
        }
        crew
    }

    /// Состав узла для **прогноза** — сущность и клетка (§12.184).
    ///
    /// Не то же, что `ready_crew`. С §12.148 узел уходит **всем составом или
    /// никак**, значит уйдёт ровно `roster_of`, и прогноз обязан считаться по
    /// нему: сила, проводник и срок — те самые числа, которые игрок получит,
    /// когда спящие проснутся. Считанный по готовым, он говорил «идут 0 из 4 ·
    /// проводника нет · в отряде никого» про полный отряд, прилёгший поспать,
    /// — то есть описывал вылазку, которой не бывает: наполовину узел не ходит.
    ///
    /// Фильтр остаётся один — `Away`: кота нет на базе вовсе, и вернуть его в
    /// расчёт значило бы обещать силу пленного. Сбор при этом всё равно не
    /// состоится (`squad_is_fit`), и причина названа словом отдельно.
    fn node_crew(&mut self, units: &[String]) -> Vec<(Entity, (i32, i32))> {
        let mut crew: Vec<(Entity, (i32, i32))> = Vec::new();
        let mut q = self
            .world
            .query::<(Entity, &UnitId, &Position, Option<&Away>)>();
        for id in units {
            let found = q
                .iter(&self.world)
                .find(|(_, u, _, away)| u.0 == *id && away.is_none())
                .map(|(e, _, p, _)| (e, (p.x, p.y)));
            if let Some(cat) = found
                && !crew.iter().any(|&(e, _)| e == cat.0)
            {
                crew.push(cat);
            }
        }
        crew
    }

    /// Срок каждого заказа для отряда этого узла (§12.70) — цена до нажатия.
    /// Тем же выражением, каким срок замёрзнет на уходе.
    pub(crate) fn node_spans(&mut self, x: i32, y: i32) -> Vec<i32> {
        let (cats, workers) = self.order_crews(x, y);
        let active = self.abilities_active();
        self.orders_now()
            .iter()
            .zip(&workers)
            .map(|(r, w)| {
                let traits = self.order_traits(&cats, w);
                duration(r, w.len(), traits.fielded(r.abilities, active))
            })
            .collect()
    }

    /// Слагаемые срока по каждому заказу для отряда этого узла (§12.256):
    /// `(дорога, работа)` **уже с тропами и сбором** — теми же `travel` и
    /// `work`, из которых `duration` сложил `spans`. Вид пишет формулу срока, и
    /// сырые числа рулсета в ней не сходились бы с итогом.
    pub(crate) fn node_terms(&mut self, x: i32, y: i32) -> (Vec<i32>, Vec<i32>) {
        let (cats, workers) = self.order_crews(x, y);
        let all = self.traits_of(&cats);
        let active = self.abilities_active();
        let orders = self.orders_now();
        (
            orders.iter().map(|r| travel(r, all)).collect(),
            orders
                .iter()
                .zip(&workers)
                .map(|(r, w)| {
                    crate::missions::work(r, self.traits_of(w).fielded(r.abilities, active))
                })
                .collect(),
        )
    }

    /// Освоенные базой возможности отряда маской (§12.261).
    pub(crate) fn abilities_active(&self) -> u64 {
        self.world
            .resource::<AbilityRules>()
            .active(self.world.resource::<Raids>())
    }

    /// Тропы и прибор сбора у этих котов (§12.256) — тем же `crew_traits`,
    /// каким `run_missions` заморозит их на уходе.
    /// Что будет на коте, когда он доберёт приписанное (§12.293), — в форме
    /// `Gear`, чтобы прогноз «станет» шёл **теми же** выражениями, что и прогноз
    /// по надетому (инвариант 14): `force_of_gear`, `crew_traits`, `outcome`.
    /// Износ здесь не важен — прогноз его не читает.
    fn gear_as_planned(&self, e: Entity, plan: &OutfitPlan) -> Option<Gear> {
        // Только то, что коту **достанется** (§12.293): приписанное, на которое
        // не хватило запаса, «станет» не обещает.
        let planned = crate::gear::planned_gear(
            self.world.resource::<ItemRules>(),
            self.world.get::<Gear>(e),
            plan.coming(e),
        );
        (!planned.is_empty()).then_some(Gear(planned))
    }

    /// Надетое или будущее (§12.293): одна развилка на все прогнозы узла.
    fn gear_for(&self, e: Entity, plan: Option<&OutfitPlan>) -> Option<Gear> {
        match plan {
            Some(plan) => self.gear_as_planned(e, plan),
            None => self.world.get::<Gear>(e).cloned(),
        }
    }

    /// Раздача свободного запаса по приписанным (§12.293) — `gear::OutfitPlan`
    /// по тем же данным, что видит `assign_equip`. Считается один раз на снимок.
    pub(crate) fn outfit_plan(&mut self) -> OutfitPlan {
        let spare = self.spare();
        self.outfit_plan_with(&spare)
    }

    /// Свободный запас для одевания и рюкзака (§12.293, §12.499) — по тем же
    /// данным, что видит `assign_equip`.
    fn spare(&mut self) -> crate::gear::Spare {
        {
            let mut stacks = self.world.query::<&Stack>();
            let mut deals = self.world.query::<&Deal>();
            let mut paws = self.world.query::<(&Haul, &Carrying)>();
            let mut topics = self.world.query::<&Research>();
            let booked = crate::trade::booked(deals.iter(&self.world), paws.iter(&self.world));
            let rules = self.world.resource::<ResearchRules>();
            crate::gear::Spare::new(
                self.world.resource::<ItemRules>().0.len(),
                stacks.iter(&self.world),
                &booked,
                topics
                    .iter(&self.world)
                    .flat_map(|t| topic_missing(rules, t))
                    .collect::<Vec<_>>()
                    .into_iter(),
                paws.iter(&self.world)
                    .filter(|(h, _)| matches!(h.to, HaulTo::Lab(_)))
                    .map(|(_, c)| (c.item, c.count)),
            )
        }
    }

    fn outfit_plan_with(&mut self, spare: &crate::gear::Spare) -> OutfitPlan {
        let mut q = self.world.query_filtered::<(
            Entity,
            &UnitId,
            Option<&Gear>,
            &Outfit,
            Option<&Skills>,
            Option<&Carrying>,
            Option<&Haul>,
        ), Without<Away>>();
        let cats: Vec<crate::gear::Wanting> = q
            .iter(&self.world)
            .map(
                |(cat, id, gear, outfit, skills, load, haul)| crate::gear::Wanting {
                    cat,
                    id: &id.0,
                    gear,
                    outfit: &outfit.0,
                    skills,
                    own_load: load
                        .filter(|_| crate::gear::own_load(haul))
                        .map(|c| (c.item, c.count)),
                },
            )
            .collect();
        OutfitPlan::new(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<SkillRules>(),
            spare,
            cats,
        )
    }

    /// Рюкзаки котов для снимка (§12.499): `(id, приписка по ячейкам,
    /// содержимое, чего не добрать)`. Свободный запас раздаётся по `id` — тем
    /// же порядком, каким `assign_equip` шлёт котов, — по `gear::kit_missing`.
    #[allow(clippy::type_complexity)]
    fn kit_plan(
        &mut self,
    ) -> Vec<(
        String,
        Vec<(i32, i32)>,
        Vec<(usize, i32)>,
        Vec<(usize, i32)>,
    )> {
        let spare = self.spare();
        let slots = self.world.resource::<FieldRules>().pack;
        let mut q = self
            .world
            .query::<(&UnitId, Option<&Kit>, Option<&Pack>, Option<&Away>)>();
        let mut cats: Vec<(String, Option<Kit>, Option<Pack>, bool)> = q
            .iter(&self.world)
            .filter(|(_, k, p, _)| k.is_some() || p.is_some())
            .map(|(id, k, p, away)| (id.0.clone(), k.cloned(), p.cloned(), away.is_some()))
            .collect();
        cats.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        let mut left: Vec<i32> = (0..items.0.len()).map(|i| spare.count(i)).collect();
        cats.into_iter()
            .map(|(id, kit, pack, away)| {
                let mut short = Vec::new();
                // Ушедшему добрать нечего — он в поле; предупреждать не о чем.
                if !away {
                    for (item, n) in
                        crate::gear::kit_missing(items, techs, kit.as_ref(), pack.as_ref())
                    {
                        let got = left.get(item).copied().unwrap_or(0).min(n);
                        if let Some(l) = left.get_mut(item) {
                            *l -= got;
                        }
                        if n > got {
                            short.push((item, n - got));
                        }
                    }
                }
                let mut slots_out: Vec<(i32, i32)> = kit
                    .map(|k| {
                        k.0.iter()
                            .map(|&(i, n)| match n > 0 {
                                true => (i as i32, n),
                                false => (-1, 0),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                slots_out.resize(slots, (-1, 0));
                (id, slots_out, pack.map(|p| p.0).unwrap_or_default(), short)
            })
            .collect()
    }

    /// `traits_of` по будущему снаряжению (§12.293).
    fn traits_planned(&self, cats: &[Entity], plan: &OutfitPlan) -> Crew {
        let gears: Vec<Option<Gear>> = cats
            .iter()
            .map(|&e| self.gear_as_planned(e, plan))
            .collect();
        crew_traits(
            self.world.resource::<ItemRules>(),
            self.world.resource::<PerkRules>(),
            cats.iter()
                .zip(&gears)
                .map(|(&e, g)| (self.world.get::<Perks>(e), g.as_ref())),
        )
    }

    /// Длина шага по гексу у этих котов в сотых тика (§12.514): `outskirts.pace`,
    /// ускоренный тропами лучшего в отряде (`missions::hex_len`) — тот же, каким
    /// полевой отряд шагает (`field_step`).
    fn hex_pace(&self, cats: &[Entity]) -> i32 {
        let rules = self.world.resource::<FieldRules>();
        crate::missions::hex_len(rules.step(), self.traits_of(cats).road_cut)
    }

    /// Готовность котов к заказу с базы (§12.514): дорога туда и обратно этим
    /// составом (с тропами, до названной цели) и плата заказа — тем же
    /// `missions::readiness`, каким `run_missions` решает, кому сперва
    /// выспаться. Пусто — заказа нет. По `id`.
    fn sortie_readiness(
        &mut self,
        cats: &[Entity],
        def: usize,
        spot: Option<Hex>,
        // Мерить всех работниками: потянет ли ждущий, если поставить (§12.555).
        as_workers: bool,
    ) -> Vec<(String, Readiness)> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Vec::new();
        };
        let workers = self.workers_of(cats, def, None);
        let traits = self
            .order_traits(cats, &workers)
            .fielded(rule.abilities, self.abilities_active());
        let walk = travel(
            &crate::missions::aimed(
                &rule,
                self.world.resource::<SiteRules>(),
                self.world.resource::<FieldRules>(),
                spot,
            ),
            traits,
        );
        // Ждущий рядом платит простоем, а не платой заказа (§12.522).
        let work = field_work(&rule, workers.len(), traits);
        let names = self.names_of(&workers);
        self.readiness_on(cats, walk, |id, c| {
            let works = as_workers || names.iter().any(|n| n == id);
            crate::missions::stay_toll(works, rule.toll, c.idle, work)
        })
    }

    /// `readiness` по котам: пройти `walk` тиков и отработать плату, свою у
    /// каждого (§12.514, §12.522).
    fn readiness_on(
        &mut self,
        cats: &[Entity],
        walk: i32,
        toll: impl Fn(&str, &Stamina) -> i32,
    ) -> Vec<(String, Readiness)> {
        let crew = self.stamina_of_cats(cats);
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        crew.into_iter()
            .map(|(id, c)| {
                let toll = toll(&id, &c);
                (id, readiness(needs, hurts, c, walk, toll))
            })
            .collect()
    }

    /// По каждому заказу — кому сперва выспаться и кто не дотянет и выспавшись
    /// (§12.514), для карточек штаба. Цель зачистки — та, куда пошёл бы отряд
    /// без выбора (`aim_of`), как у прогноза срока.
    ///
    /// Третьим — ждущие рядом, кто не дотянет **работником** (§12.555): уйти они
    /// не мешают, но ставить их вместо слабого незачем.
    #[allow(clippy::type_complexity)]
    pub(crate) fn node_rests(
        &mut self,
        x: i32,
        y: i32,
    ) -> (Vec<Vec<String>>, Vec<Vec<FieldShort>>, Vec<Vec<FieldShort>>) {
        let roster = self.roster_of(x, y);
        let cats: Vec<Entity> = self
            .node_crew(&roster)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let max = self.world.resource::<NeedRules>().max;
        let count = self.world.resource::<MissionRules>().0.len();
        let (mut sleeps, mut nevers) = (Vec::with_capacity(count), Vec::with_capacity(count));
        let mut weaks = Vec::with_capacity(count);
        let short_of = |unit, short| FieldShort {
            unit,
            why: "tired".to_string(),
            pct: short_pct(short, max),
        };
        for def in 0..count {
            let spot = aim_of(
                self.world.resource::<MissionRules>(),
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                self.world.resource::<Lairs>(),
                def,
                None,
            )
            .and_then(|(_, spot)| spot);
            let (mut sleep, mut never) = (Vec::new(), Vec::new());
            for (unit, r) in self.sortie_readiness(&cats, def, spot, false) {
                match r {
                    Readiness::Ready => {}
                    Readiness::Sleep => sleep.push(unit),
                    Readiness::Never(short) => never.push(short_of(unit, short)),
                }
            }
            let weak: Vec<FieldShort> = self
                .sortie_readiness(&cats, def, spot, true)
                .into_iter()
                .filter_map(|(unit, r)| match r {
                    Readiness::Never(short) => Some(short_of(unit, short)),
                    _ => None,
                })
                .filter(|w| never.iter().all(|n| n.unit != w.unit))
                .collect();
            weaks.push(weak);
            sleeps.push(sleep);
            nevers.push(never);
        }
        (sleeps, nevers, weaks)
    }

    /// Шаг по гексу у отряда вылазки (`hex_pace`).
    fn mission_pace(&mut self, mission_e: Entity) -> i32 {
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        self.hex_pace(&cats)
    }

    fn traits_of(&self, cats: &[Entity]) -> Crew {
        crew_traits(
            self.world.resource::<ItemRules>(),
            self.world.resource::<PerkRules>(),
            cats.iter()
                .map(|&e| (self.world.get::<Perks>(e), self.world.get::<Gear>(e))),
        )
    }

    /// Опасность каждого заказа для отряда этого узла (§12.70): уже урезанная
    /// проводником, тем же выражением, что и на возвращении.
    pub(crate) fn node_dangers(&mut self, x: i32, y: i32) -> Vec<i32> {
        let (cats, workers) = self.order_crews(x, y);
        let guides: Vec<i32> = workers.iter().map(|w| self.guide_step_of(w)).collect();
        // Число лап нужно разведке (§12.113): у неё опасность растёт с составом,
        // и прогноз обязан показать этот рост до нажатия.
        let paws = cats.len();
        let orders = self.orders_now();
        let rules = self.world.resource::<MissionRules>();
        let lairs = self.world.resource::<Lairs>();
        let sites = self.world.resource::<SiteRules>();
        let blights = self.world.resource::<Blights>();
        let brules = self.world.resource::<BlightRules>();
        // Надбавка за очаг — там, куда **пошёл бы** этот заказ (§12.198): у
        // зачистки это самый тяжёлый гекс, у обычного заказа — его
        // собственное место. То же выражение, каким цель выберет заявка, иначе
        // прогноз считался бы по одному гексу, а отряд ушёл бы на другой.
        orders
            .iter()
            .enumerate()
            .map(|(def, r)| {
                let spot =
                    aim_of(rules, sites, blights, lairs, def, None).and_then(|(_, spot)| spot);
                crew_danger(
                    r,
                    spot_danger(brules, sites, blights, spot),
                    guides[def],
                    paws,
                )
            })
            .collect()
    }

    /// Вклад каждого готового кота в силу отряда, в порядке `ready_roster_of`
    /// (§12.71): сам кот стоит единицу, уровень «Вылазки» — сверху, надетое —
    /// ещё сверху. Ровно то же выражение, что в `run_missions` и в прогнозе
    /// идущей вылазки, — второй экземпляр в JS однажды пообещал бы игроку не ту
    /// силу, с которой отряд уйдёт (инвариант 14).
    fn node_forces(&mut self, x: i32, y: i32) -> Vec<i32> {
        self.node_forces_by(x, y, None)
    }

    /// Вклады в силу по надетому или по будущему снаряжению (§12.293).
    pub(crate) fn node_forces_by(&mut self, x: i32, y: i32, plan: Option<&OutfitPlan>) -> Vec<i32> {
        let roster = self.roster_of(x, y);
        let crew = self.node_crew(&roster);
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let skill_rules = self.world.resource::<SkillRules>();
        let items = self.world.resource::<ItemRules>();
        crew.iter()
            .map(|&(e, _)| {
                1 + raid.map_or(0, |s| level_of(skill_rules, self.world.get::<Skills>(e), s))
                    + items.force_of_gear(self.gear_for(e, plan).as_ref())
            })
            .collect()
    }

    /// Сила **на каждом заказе** — по его работникам (§12.522). Свёртка вкладов
    /// своя у заказа (§12.113): на разведке сила это лучший, а не сумма.
    fn node_powers_by(&mut self, x: i32, y: i32, plan: Option<&OutfitPlan>) -> Vec<i32> {
        let (cats, workers) = self.order_crews(x, y);
        let forces = self.node_forces_by(x, y, plan);
        let rules = self.world.resource::<MissionRules>();
        rules
            .0
            .iter()
            .zip(&workers)
            .map(|(r, w)| {
                let mine = cats.iter().zip(&forces).filter(|(e, _)| w.contains(e));
                crew_force(r, mine.map(|(_, &f)| f))
            })
            .collect()
    }

    /// Прогноз исхода по каждому заказу для отряда этого узла (§12.71): доля
    /// добычи и провал, теми же `outcome`/`raid_danger`, какими они посчитаются
    /// на возвращении. Связь в силу здесь не входит намеренно: она копится за
    /// время вылазки и на уходе равна нулю (§12.60).
    fn node_outcomes(&mut self, x: i32, y: i32) -> (Vec<i32>, Vec<bool>) {
        self.node_outcomes_by(x, y, None)
    }

    /// Прогноз исхода по надетому или по будущему снаряжению (§12.293).
    pub(crate) fn node_outcomes_by(
        &mut self,
        x: i32,
        y: i32,
        plan: Option<&OutfitPlan>,
    ) -> (Vec<i32>, Vec<bool>) {
        let powers = self.node_powers_by(x, y, plan);
        let dangers = self.node_dangers(x, y);
        let out: Vec<crate::missions::Outcome> = powers
            .iter()
            .zip(&dangers)
            .map(|(&f, &d)| outcome(d, f))
            .collect();
        (
            out.iter().map(|o| o.share).collect(),
            out.iter().map(|o| o.failed).collect(),
        )
    }

    /// Прогноз по **каждой цели** заказа на зачистку (§12.198).
    ///
    /// Заведён потому, что у такого заказа целей несколько, а сложность у них
    /// разная — она растёт со ступенью очага. Один прогноз на карточку обещал
    /// бы исход самого запущенного очага и на кнопке свежего: игрок читал бы
    /// «провал» там, где отряд справится. Инвариант 14 требует не «одно число
    /// на заказ», а **одно выражение**: `outcome` здесь тот же, каким исход
    /// посчитается на возвращении, просто спрошенный по каждой цели.
    ///
    /// Порядок целей задаёт ядро (`targets_of`) — от запущенного к свежему.
    pub(crate) fn node_aims(&mut self, x: i32, y: i32) -> Vec<AimSnap> {
        let powers = self.node_powers_by(x, y, None);
        let (cats, workers) = self.order_crews(x, y);
        let rules = self.world.resource::<MissionRules>().0.clone();
        let active = self.abilities_active();
        let rate = self.walk_rate();
        let mut out = Vec::new();
        for (def, rule) in rules.iter().enumerate() {
            if !rule.targeted() {
                continue;
            }
            let guide = self.guide_step_of(&workers[def]);
            let traits = self.order_traits(&cats, &workers[def]);
            let targets = targets_of(
                self.world.resource::<MissionRules>(),
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                self.world.resource::<Lairs>(),
                def,
            );
            for spot in targets {
                let Some(rule) = self.rule_at(def, Some(spot)) else {
                    continue;
                };
                let extra = spot_danger(
                    self.world.resource::<BlightRules>(),
                    self.world.resource::<SiteRules>(),
                    self.world.resource::<Blights>(),
                    Some(spot),
                );
                let danger = crew_danger(&rule, extra, guide, cats.len());
                let o = outcome(danger, powers[def]);
                let aimed = crate::missions::aimed(
                    &rule,
                    self.world.resource::<SiteRules>(),
                    self.world.resource::<FieldRules>(),
                    Some(spot),
                );
                let crew = traits.fielded(rule.abilities, active);
                let road = travel(&aimed, crew);
                out.push(AimSnap {
                    def,
                    spot: spot_code(spot),
                    danger,
                    share: o.share,
                    failed: o.failed,
                    span: duration(&aimed, workers[def].len(), crew),
                    road,
                    work: crate::missions::work(&aimed, crew),
                    slow: duration(&aimed, rule.squad, Crew::default()),
                    road_toll: rate * road,
                });
            }
        }
        out
    }

    /// Ступень проводника среди этих котов — лучшая «Реакция» (§12.70).
    fn guide_step_of(&self, cats: &[Entity]) -> i32 {
        let stats = self.world.resource::<StatRules>();
        cats.iter()
            .map(|&e| guide_of(stats, self.world.get::<Stats>(e)))
            .max()
            .unwrap_or(0)
    }

    /// Кто ведёт этих котов: лучшая ступень, ничья — по `id` (§11).
    fn guide_among(&self, cats: &[Entity]) -> String {
        let step = self.guide_step_of(cats);
        if step <= 0 {
            return String::new();
        }
        let stats = self.world.resource::<StatRules>();
        // Ничью по ступени решает **сырая реакция**, и только потом `id`
        // (§11, §12.70): ступень грубая, у реакции 5 и 7 она одна, и назвать
        // ведущим того, у кого реакция ниже, — заведомо неверное объяснение
        // при верной механике.
        cats.iter()
            .filter(|&&e| guide_of(stats, self.world.get::<Stats>(e)) == step)
            .filter_map(|&e| {
                let raw = guide_value(stats, self.world.get::<Stats>(e));
                self.world.get::<UnitId>(e).map(|u| (-raw, u.0.clone()))
            })
            .min()
            .map(|(_, id)| id)
            .unwrap_or_default()
    }

    /// Прогноз и состояние отряда стола `(x, y)` для снимка (§12.71, §12.184).
    fn node_snap(
        &mut self,
        x: i32,
        y: i32,
        name: String,
        named: bool,
        plan: &OutfitPlan,
    ) -> NodeSnap {
        let (x, y) = self.alias(x, y);
        // Отряду на автоправиле работников ставит ядро (§12.522), а кто из
        // группы остаётся дома, помнит само правило (§12.524, §12.525): разовый
        // выбор игрока его прогноза не касается.
        let home = self.world.resource::<AutoRaids>().rule(x, y);
        if let Some(home) = home.map(|r| r.home.clone())
            && !(self.worker_pick.is_empty() && self.stay_pick == home)
        {
            let pick = std::mem::take(&mut self.worker_pick);
            let stay = std::mem::replace(&mut self.stay_pick, home);
            let snap = self.node_snap(x, y, name, named, plan);
            self.worker_pick = pick;
            self.stay_pick = stay;
            return snap;
        }
        let forces = self.node_forces(x, y);
        let (shares, fails) = self.node_outcomes(x, y);
        // «Станет», когда отряд доберёт приписанное (§12.293).
        let forces_next = self.node_forces_by(x, y, Some(plan));
        let (shares_next, fails_next) = self.node_outcomes_by(x, y, Some(plan));
        // Почему правило стоит (§12.116). Два разных ответа, и
        // считает их ядро теми же выражениями, что и сам
        // `run_auto_raids`: «состав не в сборе» чинится временем,
        // «людей меньше минимума» — решением игрока.
        let auto = self.world.resource::<AutoRaids>().of(x, y);
        let (auto_share, auto_fail) = auto.map_or((0, false), |def| self.auto_forecast(x, y, def));
        // Собран ли отряд целиком (§12.148). Ворота у кнопки и у
        // правила одни, поэтому и поле одно — `auto_fit` разошёлся
        // бы с кнопкой на первом же спящем.
        let fit = self.squad_is_fit(x, y);
        let (roads, works) = self.node_terms(x, y);
        // Приборы и возможности — работников каждого заказа (§12.522), в шапке
        // отряда — всего состава.
        let (cats, workers) = self.order_crews(x, y);
        let node_traits = self.traits_of(&cats);
        let order_traits: Vec<Crew> = workers
            .iter()
            .map(|w| self.order_traits(&cats, w))
            .collect();
        let next_traits: Vec<Crew> = workers
            .iter()
            .map(|w| self.traits_planned(w, plan))
            .collect();
        let powers = self.node_powers_by(x, y, None);
        let powers_next = self.node_powers_by(x, y, Some(plan));
        let active = self.abilities_active();
        let (sleeps, nevers, weaks) = self.node_rests(x, y);
        let orders = self.orders_now();
        NodeSnap {
            x,
            y,
            name,
            named,
            crew: self.members_of(x, y),
            seats: {
                let owners = self.owners();
                seats_at(
                    self.world.resource::<BaseMap>(),
                    self.world.resource::<TileRules>(),
                    &owners,
                    (x, y),
                    TileRules::is_muster,
                )
            },
            ready: self.ready_roster_of(x, y),
            spans: self.node_spans(x, y),
            road_tolls: {
                let rate = self.walk_rate();
                roads.iter().map(|&r| rate * r).collect()
            },
            roads,
            works,
            dangers: self.node_dangers(x, y),
            aims: self.node_aims(x, y),
            workers: workers.iter().map(|w| self.names_of(w)).collect(),
            powers,
            powers_next,
            leads: workers.iter().map(|w| self.guide_among(w)).collect(),
            force: forces.iter().sum(),
            forces,
            shares,
            fails,
            force_next: forces_next.iter().sum(),
            shares_next,
            fails_next,
            loots_next: {
                let items = self.world.resource::<ItemRules>();
                orders
                    .iter()
                    .enumerate()
                    .map(|(def, r)| {
                        let crew = next_traits[def].fielded(r.abilities, active);
                        // Добыча **следующего** выполнения (§12.349): у
                        // истощаемого заказа она убывает — тем же
                        // `Reserves::portion`, что положит возвращение.
                        self.raid_portion(def, r)
                            .into_iter()
                            .map(|(i, n)| {
                                (
                                    i,
                                    crate::missions::loot_count(items, crew, i, n, r.squad_max),
                                )
                            })
                            .collect()
                    })
                    .collect()
            },
            guide: self.guide_among(&cats),
            trails: node_traits.road_cut,
            // Сбор в шапке отряда — каким он выйдет на обычный
            // заказ (§12.261): неосвоенный прибор цены не берёт.
            samples: node_traits.fielded(0, active).work_toll,
            samples_for: self
                .world
                .resource::<MissionRules>()
                .0
                .iter()
                .zip(&order_traits)
                .map(|(r, t)| t.fielded(r.abilities, active).work_toll)
                .collect(),
            gathers: self
                .world
                .resource::<MissionRules>()
                .0
                .iter()
                .zip(&order_traits)
                .map(|(r, t)| crate::missions::gather(t.fielded(r.abilities, active), r.squad_max))
                .collect(),
            loots: {
                let items = self.world.resource::<ItemRules>();
                orders
                    .iter()
                    .enumerate()
                    .map(|(def, r)| {
                        let crew = order_traits[def].fielded(r.abilities, active);
                        // Добыча **следующего** выполнения (§12.349): у
                        // истощаемого заказа она убывает — тем же
                        // `Reserves::portion`, что положит возвращение.
                        self.raid_portion(def, r)
                            .into_iter()
                            .map(|(i, n)| {
                                (
                                    i,
                                    crate::missions::loot_count(items, crew, i, n, r.squad_max),
                                )
                            })
                            .collect()
                    })
                    .collect()
            },
            fames: {
                let items = self.world.resource::<ItemRules>();
                orders
                    .iter()
                    .enumerate()
                    .map(|(def, r)| {
                        let crew = order_traits[def].fielded(r.abilities, active);
                        crate::missions::order_fame(items, crew, r, &self.raid_portion(def, r))
                    })
                    .collect()
            },
            lacks: self
                .world
                .resource::<MissionRules>()
                .0
                .iter()
                .zip(&order_traits)
                .map(|(r, t)| bits(r.abilities & !t.abilities))
                .collect(),
            busy: !self.node_is_free(x, y),
            auto: auto.map_or(-1, |def| def as i32),
            auto_share,
            auto_fail,
            fit,
            unfit: self.unfit_of(x, y),
            operator: self.operator_of(x, y),
            operator_lent: self.operator_lent_at(x, y),
            boost: self.boost_at(x, y),
            operator_boost: self.operator_boost_at(x, y),
            linked_spans: self.node_linked_spans(x, y),
            undressed: self.undressed_of(x, y),
            teaching: self.teaching_of(x, y),
            sleeps,
            nevers,
            weaks,
        }
    }

    /// «Пошарить рядом» для снимка (§12.349): строка на каждый заказ без
    /// отряда. Кто свободен идти — тем же правилом, что у заявки (`launch_at`:
    /// не в отряде, не на вылазке, на базе); добыча следующего выхода — тем же
    /// `loot_for`, что положит возвращение; срок по числу лап — тем же
    /// `duration`, что замёрзнет на уходе (инвариант 14).
    pub(crate) fn nearby_snaps(&mut self) -> Vec<NearbySnap> {
        let rules = self.world.resource::<MissionRules>().0.clone();
        let mut free: Vec<String> = {
            let mut q = self
                .world
                .query::<(&UnitId, Has<Enlisted>, Has<Squad>, Has<Away>)>();
            q.iter(&self.world)
                .filter(|(_, enlisted, squad, away)| !enlisted && !squad && !away)
                .map(|(u, ..)| u.0.clone())
                .filter(|id| !self.world.resource::<AutoRaids>().has_unit(id))
                .collect()
        };
        free.sort_unstable();
        let mut out = Vec::new();
        for (def, rule) in rules.iter().enumerate().filter(|(_, r)| r.nearby) {
            if !rule.unlocked(
                self.world.resource::<Fame>().0,
                self.world.resource::<Techs>(),
                self.world.resource::<BaseMap>(),
                self.world.resource::<Raids>(),
            ) {
                continue;
            }
            let tally = self.world.resource::<RaidTally>().of(def);
            // Вылазок по заказу бывает несколько (§12.363): отряды и свободные
            // коты разом. Состав — все, срок — самой долгой.
            let missions: Vec<(Entity, i32)> = {
                let pace = self.world.resource::<FieldRules>().step();
                let home = self.world.resource::<SiteRules>().1;
                let mut q = self.world.query::<(Entity, &Mission)>();
                q.iter(&self.world)
                    .filter(|(_, m)| m.def == def)
                    .map(|(e, m)| (e, trip_left(m, hex_len(pace, m.cut), home)))
                    .collect()
            };
            let running = !missions.is_empty();
            let out_left = missions.iter().map(|&(_, l)| l).max().unwrap_or(0);
            let mut crew: Vec<String> = {
                let mut q = self.world.query::<(&UnitId, &Squad)>();
                q.iter(&self.world)
                    .filter(|(_, s)| missions.iter().any(|&(e, _)| e == s.0))
                    .map(|(u, _)| u.0.clone())
                    .collect()
            };
            crew.sort_unstable();
            out.push(NearbySnap {
                def,
                free: free.clone(),
                crew,
                running,
                out_left,
                loot: self.raid_portion(def, rule),
                spans: (1..=rule.squad_max.max(1))
                    .map(|paws| duration(rule, paws, Crew::default()))
                    .collect(),
                left: rule.yields.len().saturating_sub(tally),
            });
        }
        out
    }

    /// Свободные коты на базе (§12.349) — не в отряде, не на вылазке, по `id`.
    /// Те же, кого пускает заявка без стола (`launch_at`).
    pub(crate) fn free_cats(&mut self) -> Vec<String> {
        let mut q = self.world.query::<(
            Entity,
            &UnitId,
            Has<Enlisted>,
            Has<Squad>,
            Has<Away>,
            Option<&Posted>,
        )>();
        // Радист — свой или одолженный на вылазку (§12.468) — не свободен:
        // он держит связь отряду и в вылазку бойцом не идёт. Подхвативший
        // отряд по дороге (§12.515) свободен: его никому не обещали.
        let cats: Vec<(Entity, String)> = q
            .iter(&self.world)
            .filter(|(.., enlisted, squad, away, posted)| {
                !enlisted && !squad && !away && posted.is_none_or(|p| p.picked)
            })
            .map(|(e, u, ..)| (e, u.0.clone()))
            .collect();
        // Специалист в списке есть (§12.480): на одну вылазку его берёт явный
        // выбор игрока. Не берёт его автоматика — `run_auto_outings`.
        // Кот отряда на автоповторе занят им и дома (§12.525).
        let rules = self.world.resource::<AutoRaids>();
        let mut ids: Vec<String> = cats
            .into_iter()
            .map(|(_, id)| id)
            .filter(|id| !rules.has_unit(id))
            .collect();
        ids.sort_unstable();
        ids
    }

    /// Прогноз «Окрестностей» (§12.349): тот же `NodeSnap`, что у отряда
    /// стола, по отмеченным свободным котам — на все заказы разом. Состав на
    /// время сборки подменяется клеткой-заглушкой (`crew_view`).
    pub(crate) fn outskirts_snap(&mut self) -> NodeSnap {
        let free = self.free_cats();
        let picked: Vec<String> = self
            .nearby_pick
            .iter()
            .filter(|id| free.contains(id))
            .cloned()
            .collect();
        self.crew_view = Some((NEARBY_AT, picked));
        let plan = self.outfit_plan();
        let node = self.node_snap(NEARBY_AT.0, NEARBY_AT.1, String::new(), false, &plan);
        self.crew_view = None;
        node
    }

    /// Прогноз общей вылазки выбранных отрядов (§12.364): тот же `node_snap`
    /// по объединённому составу на клетке ведущего стола — как у «Окрестностей»
    /// (`crew_view`), чтобы не заводить второй экземпляр арифметики исхода.
    /// Кто держит сбор, — объединение тех же `unfit_of` по каждому столу: его
    /// считают без подмены, по настоящим отрядам.
    pub(crate) fn combo_snap(&mut self) -> Option<NodeSnap> {
        let (cells, extra) = self.combo_of(&self.squad_pick.clone(), &self.nearby_pick.clone())?;
        // Смесь без отрядов (§12.469) прогнозом не бывает: одних свободных
        // котов считает «Окрестности» (`outskirts_snap`).
        let &lead = cells.first()?;
        let mut units = self.rosters_of(&cells);
        units.extend(extra.iter().cloned());
        units.sort_unstable();
        units.dedup();
        let unfit = self.mixed_unfit(&cells, &extra);
        let busy = cells.iter().any(|&(x, y)| !self.node_is_free(x, y));
        self.crew_view = Some((lead, units));
        let plan = self.outfit_plan();
        let mut node = self.node_snap(lead.0, lead.1, String::new(), false, &plan);
        self.crew_view = None;
        node.fit = unfit.is_empty();
        node.unfit = unfit;
        node.busy = busy;
        Some(node)
    }

    /// Кто держит сбор смеси: группы — по `unfit_of`, свободный — тем же, что
    /// не пускает его в заявку (§12.349): не на базе, ранен, спит при «Беречь
    /// себя».
    fn mixed_unfit(&mut self, teams: &[(i32, i32)], free: &[String]) -> Vec<String> {
        let ready: Vec<String> = self
            .ready_crew(free)
            .into_iter()
            .filter_map(|(e, _)| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
            .collect();
        let mut unfit: Vec<String> = teams
            .iter()
            .flat_map(|&(x, y)| self.unfit_of(x, y))
            .chain(free.iter().filter(|id| !ready.contains(id)).cloned())
            .collect();
        unfit.sort_unstable();
        unfit.dedup();
        unfit
    }

    /// Состав общей вылазки (§12.364, §12.365): выбранные столы — только
    /// настоящие, без повторов, в порядке выбора, первый ведущий — и свободные
    /// коты, взятые с ними (не в отряде и не на вылазке, по `id`). `None` —
    /// это не общая вылазка: стола нет вовсе или он один и без свободных.
    fn combo_of(
        &mut self,
        cells: &[(i32, i32)],
        units: &[String],
    ) -> Option<(Vec<(i32, i32)>, Vec<String>)> {
        let mut out: Vec<(i32, i32)> = Vec::new();
        for &c in cells {
            let c = self.alias(c.0, c.1);
            // Пустой отряд в вылазку не берётся: вести ему некого, а ведущим
            // он увёл бы с собой своего радиста и стол.
            if self.is_squad(c) && !out.contains(&c) && !self.roster_of(c.0, c.1).is_empty() {
                out.push(c);
            }
        }
        let free = self.free_cats();
        let mut extra: Vec<String> = units
            .iter()
            .filter(|id| free.contains(id))
            .cloned()
            .collect();
        extra.sort_unstable();
        extra.dedup();
        // Вылазка из одних свободных котов на дальний заказ (§12.469, этап 3)
        // тоже смесь: отрядов ноль.
        (out.len() >= 2 || !extra.is_empty()).then_some((out, extra))
    }

    /// Объединённый состав нескольких отрядов, по `id` (§12.364).
    fn rosters_of(&mut self, cells: &[(i32, i32)]) -> Vec<String> {
        let mut units: Vec<String> = cells
            .iter()
            .flat_map(|&(x, y)| self.roster_of(x, y))
            .collect();
        units.sort_unstable();
        units.dedup();
        units
    }

    /// Кто из отряда узла уйдёт прямо сейчас, по `id` (§12.70) — для панели.
    /// Порядок тот же, что у состава: игрок читает оба списка рядом.
    fn ready_roster_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let roster = self.roster_of(x, y);
        let ready = self.node_crew(&roster);
        ready
            .into_iter()
            .filter_map(|(e, _)| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
            .collect()
    }

    pub(crate) fn launch_at(
        &mut self,
        def: usize,
        units: Vec<String>,
        node: Option<(i32, i32)>,
        asked: Option<Hex>,
        solo: bool,
    ) -> bool {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return false;
        };
        // **Без стола — только рядом с базой** (§12.367): свободные коты идут на
        // заказы рядом с базой, сюжетный «один» — названный кот; дальние —
        // только отрядом из-за стола брифинга. И наоборот: на «приходи один»
        // отряд не ведут.
        if solo && !rule.free_may_go(&units) {
            return false;
        }
        if !solo && rule.alone.is_some() {
            return false;
        }
        // Куда идём (§12.198). Одно выражение на заявку игрока, на правило
        // автовылазки и на прогноз в панели: «куда пойдёт этот отряд» обязано
        // отвечаться одинаково всем троим (инвариант 14).
        let mut aim = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<Lairs>(),
            def,
            asked,
        );
        // Цель не названа (правило автовылазки, §12.67) — зачистка берёт
        // самый тяжёлый гекс **из тех, куда ещё никто не идёт** (§12.315):
        // иначе два отряда с одним правилом упирались бы в один гекс, и второй
        // не уходил бы никогда.
        if asked.is_none() && rule.targeted() {
            let taken = self.spots_taken(def);
            let free = targets_of(
                self.world.resource::<MissionRules>(),
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                self.world.resource::<Lairs>(),
                def,
            )
            .into_iter()
            .find(|s| !taken.contains(s));
            if let Some(spot) = free {
                let site = crate::sites::site_at(self.world.resource::<SiteRules>(), spot);
                aim = Some((site, Some(spot)));
            }
        }
        // Ворота места, и их двое — по одному на каждый вид заказа (§12.198).
        // Заказ на зачистку без цели — это заказ, которого нет: очаг зачистили,
        // пока отряд собирался, и идти больше некуда. Обычный заказ на
        // заражённом участке закрыт, и это вся цена бездействия: игрок теряет
        // возможности, а не котов.
        let Some((aim, spot)) = aim else {
            return false;
        };
        if !order_is_clear(
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            &rule,
        ) {
            return false;
        }
        // Отряд идёт любого размера (§12.522): предел заказа меряет работников,
        // а прочие ждут рядом.
        // Одиночка (§12.349) слота не просит: стола у него нет. Второй на тот же
        // заказ разом не уходит — двух вылазок по одному заказу не бывает (§12.59).
        //
        // **Кроме «Пошарить рядом»** (§12.363): туда ходят разом и отряды, и
        // свободные коты, сколько угодно вылазок, — предел у заказа один на
        // всех, по сумме **работников** (`nearby_room`, §12.522): мест нет —
        // отказ, осталось меньше отряда — прочие подождут рядом.
        // Названный стол выбран раньше — своим отрядом на правиле он и занят.
        let taken = if node.is_some() {
            self.raids_running()
        } else {
            self.tables_busy()
        };
        if !solo && taken >= self.node_count() {
            return false;
        }
        match self.nearby_room(def) {
            Some(0) => return false,
            Some(_) => {}
            None if self.order_taken(def, &rule, spot, None) => return false,
            None => {}
        }
        // Известность — ворота: за дело, о котором ещё не слышали, не берутся,
        // сколько бы сильным ни был отряд (§12.24). Технология — тем же
        // выражением (§12.260).
        if !rule.unlocked(
            self.world.resource::<Fame>().0,
            self.world.resource::<Techs>(),
            self.world.resource::<BaseMap>(),
            self.world.resource::<Raids>(),
        ) {
            return false;
        }
        // Однократный заказ после успеха больше не существует (§12.260), как и
        // вычищенное место (§12.546).
        if self.raid_is_idle(def, &rule) {
            return false;
        }
        // Вторые ворота: заказчик должен с базой разговаривать (§12.43).
        // Известность решает, дорос ли ты вообще; репутация — станут ли с тобой
        // говорить именно эти. Отказ молчаливый, как и на нехватку известности:
        // причину игрок читает в панели, где её называет словом `RaidSnap`.
        if !self.world.resource::<Standing>().covers(&rule.needs) {
            return false;
        }
        // За своим идут, только пока есть за кем (§12.40). Вылазка с `rescue`
        // без пленного — это вылазка без цели: добычи у неё нет, а вернуть ей
        // некого. Пленных в отряд при этом не берут — но отдельной проверки на
        // это нет и не нужно: пленный `Away`, а ушедших список уже отсекает.
        if rule.rescue && !self.has_captive() {
            return false;
        }

        // **Идут все, кто готов; неготовые остаются дома** (§12.70). До §12.70
        // список требовалось иметь ровно по составу, и любой неготовый отменял
        // вылазку целиком — то есть один невыносливый кот держал свою бригаду на
        // приколе всё время своего сна. Ожидание при этом не ротация, а простой:
        // подменить его в бригаде некем.
        //
        // Не готов — это три случая, и все они видны игроку в строке отряда:
        //   * `Away` — кот в поле или в плену, его вообще нет на базе;
        //   * ниже `hurt` — выбывший, и это вся цена провала (§12.37); отправить
        //     его добирать урон значило бы её отменить;
        //   * спит, **пока включено «Беречь себя»** — будить его заявка не имеет
        //     права (§12.51), а ждать его теперь незачем. С выключенным
        //     «Беречь себя» игрок сказал котов не жалеть: спящего поднимают и
        //     уводят, как и до §12.70, — простоя от этого не возникает, он идёт
        //     к шлюзу сразу.
        //
        // Дубликаты в списке отсекаются по сущности: «три раза excellent» — это
        // один кот, а не отряд.
        // **Кнопка узла берёт весь состав, а не только готовых** (§12.191).
        // Спящий, раненый и вымотанный уход откладывают, а не отменяют: они
        // числятся в отряде и идут к шлюзу, как только встанут (`gather_squad`).
        // Форма `launch` (тест, «этот отряд, любой свободный узел») остаётся
        // прежней (§12.70): состав там назван списком, и ждать в нём некого.
        // Группа без стола (§12.541) идёт так же целиком: отличие только в столе.
        let grouped = self.crew_key.is_some();
        let crew = if node.is_some() || solo && grouped {
            self.node_crew(&units)
        } else {
            self.ready_crew(&units)
        };
        // Без группы «Пошарить» ходят только **свободные** (§12.349): кот из
        // группы ходит с ней, кот, уже взятый на вылазку, — на неё. Названный занятый
        // отклоняет заявку целиком: подрезать список значило бы решать за
        // игрока, кто пойдёт.
        if solo
            && crew.iter().any(|&(e, _)| {
                !grouped && self.world.get::<Enlisted>(e).is_some()
                    || self.world.get::<Squad>(e).is_some()
            })
        {
            return false;
        }
        // Кого трогать нельзя: спящего заявка не будит (§12.51), раненого не
        // поднимает (§12.37). Им хватает записи в отряд — маршрут проложит
        // `gather_squad` в тик, когда кот встанет сам.
        let ready: Vec<Entity> = self.ready_crew(&units).iter().map(|&(e, _)| e).collect();
        // **Недокомплект — решение игрока, а не отказ** (§12.113). Минимум вилки
        // перестал быть допуском: цена меньшего состава уже посчитана дважды —
        // линейной силой в `outcome` и делением срока на лапы в `duration`, — а
        // третьим её считать значило бы завести пятую арифметику исхода
        // (инвариант 14) поверх уже посчитанного.
        //
        // Исключение одно: **вылазка за своим**. Её минимумом меряется
        // обратимость плена (`rescue_is_possible`), и отпустить туда кого
        // угодно значило бы обещать возврат, не проверив его.
        let need = if rule.rescue { rule.squad } else { 1 };
        let cats: Vec<Entity> = crew.iter().map(|&(e, _)| e).collect();
        let workers = self.workers_of(&cats, def, None);
        if workers.len() < need {
            return false;
        }
        // Возможности отряда (§12.260): заказ спрашивает не кота по имени, а
        // то, что отряд несёт, — тем же `crew_traits`, каким снимок называет
        // недостающее.
        if !self.traits_of(&workers).covers(rule.abilities) {
            return false;
        }
        // Бодрость (§12.514): кому не хватит на дорогу и плату заказа, сперва
        // выспится — отряд подождёт (`Mission::rest`); а кому не хватит и
        // полной, того заявка не пустит — тем же `readiness`, что у сбора и
        // у полевого отряда.
        if self
            .sortie_readiness(&cats, def, spot, false)
            .iter()
            .any(|(_, r)| matches!(r, Readiness::Never(_)))
        {
            return false;
        }

        // Место брифинга, которое держит этот слот, — дом отряда (§12.279).
        // Свободное берётся в порядке обхода карты, то есть детерминированно
        // (§11); это путь для теста и для `launch`, а игрок называет его сам.
        // Дверь здесь не выбирается: её выберет `gather_squad`, когда все
        // сядут за стол, — ближайшую к столу.
        let node = match node {
            Some(spot) => spot,
            // Заказ без отряда (§12.349): дом заявки — шлюз, ближайший к
            // первому коту; стола нет, и рассаживаться негде.
            None if solo => {
                let map = self.world.resource::<BaseMap>();
                let tiles = self.world.resource::<TileRules>();
                match nearest_exit(map, tiles, crew[0].1) {
                    Some(gate) => gate,
                    None => return false,
                }
            }
            None => match self.free_node_cell(None) {
                Some(spot) => spot,
                None => return false,
            },
        };
        let workers = self.workers_field(&cats, &workers);
        self.worker_pick.remove(&def);
        let mission_e = self.world.spawn(Mission {
            def,
            node,
            // У заказа без отряда дверь известна сразу (§12.349).
            exit: solo.then_some(node),
            brief: 0,
            site: aim,
            spot,
            rank: 0,
            // Срок пока неизвестен: он зависит от того, сколько лап дойдёт до
            // шлюза, и замерзает в момент ухода (§12.70).
            gone: false,
            span: 0,
            covered: 0,
            saved: 0,
            verdict: None,
            cut: 0,
            leg: 0,
            toll: 0,
            abilities: 0,
            gather: 0,
            solo,
            crew: self.crew_key,
            joined: Vec::new(),
            workers,
            drained: 0,
            harmed: 0,
            fame: 0,
            got: Vec::new(),
            due: 0,
            rest: Vec::new(),
            field: Field::default(),
        });
        let mission_e = mission_e.id();
        // Спящие в `crew` теперь есть (§12.191) — их отсекает `ready` ниже, и
        // будить их никто не будет. Заснуть по дороге к шлюзу кот тоже может:
        // тогда его ждёт `gather_squad`, который спящего не трогает, потому что
        // истощение из отряда не выводит (§12.23, §12.51).
        self.muster_crew(mission_e, crew, &ready);
        // Без стола дежурного не зовут (§12.468), но своего радиста группы
        // сбор ждёт и там (§12.541).
        let key = self.crew_key.unwrap_or(node);
        if !solo || self.has_operator(key) {
            self.summon_operators(key);
        }
        // Маршрут к месту за столом прокладывает та же система, что держит
        // сбор дальше (§12.279): место зависит от номера кота во **всём**
        // составе, и второй экземпляр этого правила здесь разошёлся бы с ней.
        // Прогоняется сразу, а не следующим тиком: без маршрута взятый кот
        // выглядел бы свободным для раздатчиков, стоящих в цепочке раньше.
        let _ = self.world.run_system_once(gather_squad);
        true
    }

    /// Записать котов в вылазку (§12.191, §12.498): всех — в отряд, готовых —
    /// снять с дела и разгрузить. Одно место на заявку по заказу и на выход
    /// наружу.
    fn muster_crew(
        &mut self,
        mission_e: Entity,
        crew: Vec<(Entity, (i32, i32))>,
        ready: &[Entity],
    ) {
        for (cat_e, from) in crew {
            // Подхваченный отряд (§12.515) бойца не держит: игрок взял его в поле.
            if self.world.get::<Posted>(cat_e).is_some_and(|p| p.picked) {
                self.drop_post(cat_e);
            }
            self.world.entity_mut(cat_e).insert(Squad(mission_e));
            // Неготовый ждёт у себя: ни задачи с него не снимаем, ни маршрута
            // не даём (§12.191). Разбудить его здесь значило бы отменить
            // «Беречь себя» кнопкой вылазки (§12.51).
            if !ready.contains(&cat_e) {
                continue;
            }
            self.release_task(cat_e);
            // Ношу кот кладёт под ноги — прямо здесь и сейчас (§12.38). Уехать
            // с ней в поле значит вынуть лом из мира на сотни тиков: сумма
            // сходится, но кучу не видно, её не взять на стройку и не
            // разметить (§12.16) — тот же случай, что вещь, оставшаяся в
            // пустоте (§12.15). Роняем **до** маршрута: к шлюзу кот идёт налегке.
            //
            // Это единственное исключение из «ношу посреди базы не бросают», и
            // граница у него ровная: приказ игрока груз не роняет (кот вернётся
            // к работе и донесёт), а заявка на вылазку убирает кота с базы
            // надолго. Куча ложится там, где он вёз, то есть по дороге к
            // площадке, ради которой лом и подняли, — оттуда её подхватит
            // следующий носильщик.
            if let Some(load) = self.world.get::<Carrying>(cat_e) {
                let (item, count) = (load.item, load.count);
                self.drop_stack(from.0, from.1, item, count, Some(Place::Paws(cat_e)));
                self.world.entity_mut(cat_e).remove::<Carrying>();
            }
        }
    }

    // ── Полевой отряд (§12.498) ─────────────────────────────────────────

    /// Вылазка по адресу отряда в штабе: стол вылазки или отряд в ней — тот же
    /// адрес, что у «Отменить» (`cancel_mission_at`).
    fn mission_at(&mut self, x: i32, y: i32) -> Option<Entity> {
        // Сперва точный ключ: вылазка без отрядов зовётся своим столом
        // (§12.523), а этим же столом старый сейв мог звать отряд
        // (`Team::alias`), который сейчас на другой вылазке.
        let team = self.alias(x, y);
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .find(|(_, m)| !m.solo && m.key() == (x, y))
            .or_else(|| {
                q.iter(&self.world)
                    .find(|(_, m)| m.holds((x, y)) || m.carries(team) || m.key() == (x, y))
            })
            .map(|(e, _)| e)
    }

    /// Отряд вылазки как адресат приказа снаружи (§12.498, §12.530).
    ///
    /// Отказ — тег: `home` (отряд ещё на базе), `free` («Пошарить рядом» без
    /// стола: приказы снаружи идут тому, кто занял стол, — иначе в поле ходило
    /// бы больше вылазок, чем столов). Состав любой: отряд, смесь, свободные коты (§12.523).
    /// Работающий на месте приказ слышит тоже (§12.545): начатое он бросает.
    fn field_of(&mut self, mission_e: Entity) -> Result<Field, &'static str> {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return Err("home");
        };
        if !m.gone {
            return Err("home");
        }
        if m.solo {
            return Err("free");
        }
        Ok(m.field.clone())
    }

    /// Шкалы котов вылазки для запаса хода (§12.498), по `id`.
    fn field_stamina(&mut self, mission_e: Entity) -> Vec<Stamina> {
        self.field_crew(mission_e)
            .into_iter()
            .map(|(_, c)| c)
            .collect()
    }

    /// Запас отряда по котам с их `id`, по `id` (§12.498): кого назвать в
    /// строке «не потянет».
    fn field_crew(&mut self, mission_e: Entity) -> Vec<(String, Stamina)> {
        let mut q = self.world.query::<(Entity, &Squad)>();
        let cats: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, squad)| squad.0 == mission_e)
            .map(|(e, _)| e)
            .collect();
        self.stamina_of_cats(&cats)
    }

    /// Запас по этим котам с их `id`, по `id` (§12.498, §12.509): отряд снаружи
    /// и отряд дома, который только собирается выйти, меряются одним разбором.
    fn stamina_of_cats(&mut self, cats: &[Entity]) -> Vec<(String, Stamina)> {
        let mut q = self.world.query::<(
            &UnitId,
            Option<&Energy>,
            Option<&Health>,
            Option<&Stats>,
            Option<&Fed>,
            Option<&Pack>,
        )>();
        let needs = self.world.resource::<NeedRules>();
        let food = self.world.resource::<FoodRules>();
        let items = self.world.resource::<ItemRules>();
        let stats = self.world.resource::<StatRules>();
        let mut out: Vec<(String, Stamina)> = cats
            .iter()
            .filter_map(|&e| q.get(&self.world, e).ok())
            .map(|(id, energy, health, cat, fed, pack)| {
                (
                    id.0.clone(),
                    stamina_of(needs, food, items, stats, energy, health, cat, fed, pack),
                )
            })
            .collect();
        out.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        out
    }

    /// Хватит ли отряду пройти `walk`, пробыть снаружи `total` и отработать
    /// `toll` (§12.498) — первый отказ по котам, тегом `field_lack`, и все,
    /// кто не тянет, с недостачей в процентах шкалы (`field_gap`).
    fn field_fits(
        &mut self,
        mission_e: Entity,
        walk: i32,
        total: i32,
        toll: i32,
        workers: &[String],
    ) -> (&'static str, Vec<FieldShort>) {
        let cats = self.field_crew(mission_e);
        // Ждущий рядом платит простоем (§12.522).
        self.fits_of(cats, walk, total, |id, c| {
            crate::missions::stay_toll(workers.iter().any(|w| w == id), toll, c.idle, total - walk)
        })
    }

    /// `field_fits` по готовому списку котов (§12.509): тот же `field_gap` у
    /// отряда снаружи и у отряда дома.
    fn fits_of(
        &self,
        cats: Vec<(String, Stamina)>,
        walk: i32,
        total: i32,
        toll: impl Fn(&str, &Stamina) -> i32,
    ) -> (&'static str, Vec<FieldShort>) {
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        let food = self.world.resource::<FoodRules>();
        let pct = short_pct;
        let mut tag = "";
        let mut shorts = Vec::new();
        for (unit, c) in cats {
            let toll = toll(&unit, &c);
            let (why, short) = crate::missions::field_gap(needs, hurts, c, walk, total, toll);
            let share = match why {
                "" => continue,
                "tired" => pct(short, needs.max),
                "hungry" => pct(short, food.max),
                _ => 0,
            };
            if tag.is_empty() {
                tag = why;
            }
            shorts.push(FieldShort {
                unit,
                why: why.to_string(),
                pct: share,
            });
        }
        (tag, shorts)
    }

    /// Ворота приказа «иди на этот гекс и стой» (§12.498): пусто — можно.
    /// Хватит ли запаса дойти туда и вернуться домой — тем же `field_lack`, каким
    /// система поворачивает отряд домой (инвариант 14).
    pub(crate) fn field_go_gate(&mut self, mission_e: Entity, to: Hex) -> &'static str {
        let field = match self.field_of(mission_e) {
            Ok(f) => f,
            Err(t) => return t,
        };
        if self.field_ruled(mission_e) {
            return "auto";
        }
        let cats = self.field_stamina(mission_e);
        let pace = self.mission_pace(mission_e);
        self.field_go_lack(&field, &cats, to, pace)
    }

    /// Хватит ли запаса полевому отряду дойти до гекса и вернуться домой
    /// (§12.498) — арифметика `field_go_gate` без проверок состояния: снимок
    /// зовёт её по сотне гексов, посчитав отряд один раз.
    fn field_go_lack(&self, field: &Field, cats: &[Stamina], to: Hex, pace: i32) -> &'static str {
        let home = self.world.resource::<SiteRules>().1;
        // Дорога от точки на ребре (`field_way`, §12.514) — та же, что у
        // автоповорота: шага запаса больше нет, автоповорот точен.
        let walk = field_way(pace, field, to, 0).1 + field_road(pace, to, home);
        let needs = self.world.resource::<NeedRules>();
        let hurts = self.world.resource::<HealthRules>();
        cats.iter()
            .map(|&c| field_lack(needs, hurts, c, walk, walk, 0))
            .find(|t| !t.is_empty())
            .unwrap_or("")
    }

    /// Отряд вылазки на автоправиле (§12.400): он расписан, полевых приказов
    /// ему нет.
    fn field_ruled(&mut self, mission_e: Entity) -> bool {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return false;
        };
        // Правило держит вылазку, у кого бы из её отрядов оно ни стояло; отряд
        // без групп узнаётся по своему столу (§12.525).
        let auto = self.world.resource::<AutoRaids>();
        !m.solo && auto.holds(m.node)
            || m.crew
                .into_iter()
                .chain(m.joined.iter().copied())
                .any(|(x, y)| auto.of(x, y).is_some())
    }

    /// Ворота приказа «иди и выполни заказ» (§12.498) и срок звена — дорога
    /// до места плюс работа. Пусто — можно; иначе тег: `home` · `same`
    /// (этот заказ отряд сейчас и делает: приказ начал бы работу заново) ·
    /// `auto` · `story` (сюжетный заказ или «Расчистить вход») · `base` (заказ
    /// рядом с базой берут только с базы, §12.559) · `closed` (ворота заказа:
    /// известность, репутация, технология, место) · `taken` · `lacks` · `hurt` · `tired` · `hungry`.
    ///
    /// Ворота заказа — те же, что у заявки с базы (`launch_at`), кроме
    /// заросшего входа: отряд уже снаружи. Запас — «дойти, сделать, вернуться
    /// домой» тем же `field_lack`, каким система поворачивает отряд (инвариант
    /// 14): штаб не разрешит заказ, с которого отряд повернёт домой.
    pub(crate) fn field_gate(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
    ) -> (&'static str, i32) {
        let (why, span, ..) = self.field_gate_full(mission_e, def, asked);
        (why, span)
    }

    /// `field_gate` вместе с тем, кто из отряда не тянет и насколько (§12.498):
    /// одно выражение на приказ и на строку причины в карточке. Последними —
    /// ждущие рядом, кто не потянет **работником** (§12.555): отряду они уйти не
    /// мешают, но ставить их вместо слабого незачем. Срок берётся нынешний:
    /// замена его не меняет.
    pub(crate) fn field_gate_full(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
    ) -> (&'static str, i32, Vec<FieldShort>, Vec<FieldShort>) {
        let (walk, total, toll, span, workers) = match self.field_gate_open(mission_e, def, asked) {
            Ok(plan) => plan,
            Err(why) => return (why, 0, Vec::new(), Vec::new()),
        };
        let (lack, shorts) = self.field_fits(mission_e, walk, total, toll, &workers);
        let cats = self.field_crew(mission_e);
        let (_, mut weak) = self.fits_of(cats, walk, total, |_, _| toll);
        weak.retain(|w| !workers.contains(&w.unit) && shorts.iter().all(|s| s.unit != w.unit));
        (lack, span, shorts, weak)
    }

    /// Ворота `field_gate` до запаса хода: отказ тегом или план — сколько
    /// идти, сколько пробыть снаружи, какая плата, и срок звена.
    fn field_gate_open(
        &mut self,
        mission_e: Entity,
        def: usize,
        asked: Option<Hex>,
    ) -> Result<(i32, i32, i32, i32, Vec<String>), &'static str> {
        let field = self.field_of(mission_e)?;
        if self.field_ruled(mission_e) {
            return Err("auto");
        }
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Err("closed");
        };
        if rule.home || rule.auto || rule.alone.is_some() {
            return Err("story");
        }
        if rule.nearby {
            return Err("base");
        }
        let Some((site, spot)) = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<Lairs>(),
            def,
            asked,
        ) else {
            return Err("closed");
        };
        if field.working()
            && self
                .world
                .get::<Mission>(mission_e)
                .is_some_and(|m| m.def == def && m.spot == spot)
        {
            return Err("same");
        }
        let open = (rule.targeted()
            || crate::sites::site_is_clear(
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                rule.site,
            ))
            && rule.unlocked(
                self.world.resource::<Fame>().0,
                self.world.resource::<Techs>(),
                self.world.resource::<BaseMap>(),
                self.world.resource::<Raids>(),
            )
            && !self.raid_is_idle(def, &rule)
            && self.world.resource::<Standing>().covers(&rule.needs)
            && !(rule.rescue && !self.has_captive());
        if !open {
            return Err("closed");
        }
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        // Двух вылазок по одному заказу не бывает (§12.59). Отряд больше предела
        // отказом не бывает: лишние ждут рядом (§12.522).
        if self.order_taken(def, &rule, spot, Some(mission_e)) {
            return Err("taken");
        }
        let pace = self.hex_pace(&cats);
        let sites = self.world.resource::<SiteRules>();
        let (home, target) = (sites.1, order_hex(sites, site, spot));
        let spur = self.spur_of(&rule, &cats, spot, target, pace);
        let there = field_way(pace, &field, target, spur).1;
        let back = way_back(pace, target, spur, home);
        let workers = self.workers_of(&cats, def, Some(there + back));
        if rule.rescue && workers.len() < rule.squad {
            return Err("few");
        }
        let traits = self.order_traits(&cats, &workers);
        if !traits.covers(rule.abilities) {
            return Err("lacks");
        }
        let traits = traits.fielded(rule.abilities, self.abilities_active());
        let work = field_work(&rule, workers.len(), traits);
        Ok((
            there + back,
            there + work + back,
            rule.toll,
            there + work,
            self.names_of(&workers),
        ))
    }

    /// Подход к месту заказа для этих котов (§12.530) — тем же `order_spur`,
    /// каким приказ проложит путь: одно выражение на ворота и прогноз.
    fn spur_of(
        &self,
        rule: &MissionRule,
        cats: &[Entity],
        spot: Option<Hex>,
        target: Hex,
        len: i32,
    ) -> i32 {
        let sites = self.world.resource::<SiteRules>();
        let rule = crate::missions::aimed(rule, sites, self.world.resource::<FieldRules>(), spot);
        order_spur(&rule, sites, len, self.traits_of(cats).road_cut, target)
    }

    /// Где встанет отряд, посланный на гекс `to` (§12.554): у логова — рядом.
    /// `from` пуст — идут от базы. Одно выражение на оба приказа, подсветку
    /// досягаемого и карточку «Дойти сюда» (инвариант 14).
    fn go_stop(&self, from: Option<(&Field, i32)>, to: Hex) -> Hex {
        let lairs = self.world.resource::<Lairs>();
        if lairs.at(to).is_none() {
            return to;
        }
        let way = match from {
            Some((field, pace)) => {
                let (way, _) = field_way(pace, field, to, 0);
                std::iter::once(way.at).chain(way.route).collect()
            }
            None => crate::hex::hex_line(self.world.resource::<SiteRules>().1, to),
        };
        crate::lairs::stand_off(lairs, &way, to)
    }

    /// Приказ отряду снаружи: идти на гекс и стоять (§12.498). Заказ,
    /// к которому шли, бросается, а добыча отработанного — с собой. Адрес — отряд, как у «Отменить».
    pub fn field_go(&mut self, x: i32, y: i32, code: i32) -> bool {
        note(&mut self.world, format!("field_go {x} {y} {code}"));
        let (Some(mission_e), Some(to)) = (self.mission_at(x, y), spot_of(code)) else {
            return false;
        };
        let Ok(field) = self.field_of(mission_e) else {
            return false;
        };
        let pace = self.mission_pace(mission_e);
        let to = self.go_stop(Some((&field, pace)), to);
        if !self.field_go_gate(mission_e, to).is_empty() {
            return false;
        }
        self.quit_field(mission_e);
        let (mut field, _) = field_way(pace, &field, to, 0);
        field.goal = Goal::Stand;
        field.turned = false;
        if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
            drop_order(&mut field, &mut m);
            m.field = field;
        }
        true
    }

    /// Приказ отряду снаружи: идти к заказу и выполнить его (§12.498).
    /// `site` — гекс-цель зачистки ключом (`spot_code`), `-1` — «не назван»,
    /// как у `launch_node`. Ворота — `field_gate`.
    pub fn field_order(&mut self, x: i32, y: i32, def: usize, site: i32) -> bool {
        note(&mut self.world, format!("field_order {x} {y} {def} {site}"));
        let Some(mission_e) = self.mission_at(x, y) else {
            return false;
        };
        let asked = spot_of(site);
        if !self.field_gate(mission_e, def, asked).0.is_empty() {
            return false;
        }
        let Some((site, spot)) = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<Lairs>(),
            def,
            asked,
        ) else {
            return false;
        };
        let Ok(mut field) = self.field_of(mission_e) else {
            return false;
        };
        self.quit_field(mission_e);
        // Приказ снаружи назад не ведёт: отработал — жди следующего.
        field.back = false;
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return false;
        };
        let target = order_hex(self.world.resource::<SiteRules>(), site, spot);
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let pace = self.hex_pace(&cats);
        let home = self.world.resource::<SiteRules>().1;
        let spur = self.spur_of(&rule, &cats, spot, target, pace);
        let walk = field_way(pace, &field, target, spur).1 + way_back(pace, target, spur, home);
        let hands = self.workers_of(&cats, def, Some(walk));
        let workers = self.workers_field(&cats, &hands);
        self.worker_pick.remove(&def);
        let traits = self
            .order_traits(&cats, &hands)
            .fielded(rule.abilities, self.abilities_active());
        let sites = self.world.resource::<SiteRules>().clone();
        let field_rules = *self.world.resource::<FieldRules>();
        let aimed = crate::missions::aimed(&rule, &sites, &field_rules, spot);
        if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
            m.def = def;
            m.site = site;
            m.spot = spot;
            m.workers = workers;
            take_order(
                &mut m,
                &field,
                &aimed,
                &sites,
                &field_rules,
                traits,
                hands.len(),
            );
        }
        true
    }

    /// Приказ отряду снаружи: домой (§12.498). Работающий бросает работу —
    /// исхода у неё не будет, плата за отработанное уже взята, а добыча — по
    /// отработанному, если заказ это позволяет (`field_kept`, §12.545). Обычная
    /// вылазка на дороге домой и так идёт домой: ей приказ не нужен.
    pub fn field_home(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("field_home {x} {y}"));
        let Some(mission_e) = self.mission_at(x, y) else {
            return false;
        };
        if self.field_ruled(mission_e) {
            return false;
        }
        let Ok(mut field) = self.field_of(mission_e) else {
            return false;
        };
        let home = self.world.resource::<SiteRules>().1;
        let pace = self.mission_pace(mission_e);
        if field.goal == Goal::Home {
            return true;
        }
        self.quit_field(mission_e);
        if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
            turn_home(&mut field, &mut m, home, pace);
            m.field = field;
        }
        true
    }

    /// Вывести отряд наружу без заказа (§12.498): отряд собирается и уходит
    /// через шлюз, как на вылазку, а снаружи стоит на гексе базы или идёт к
    /// гексу `code` (`spot_code`, `-1` — стоять у порога). Стол держится так
    /// же, как у вылазки (§12.59): отряд снаружи — отряд в деле.
    ///
    /// Состав — любой (§12.523): отряды `cells` (первый ведущий) и свободные
    /// коты `units`, вместе или порознь; стол у них один, как у `launch_nodes`.
    /// Свободный идёт составом (`Squad` без `Enlisted`), а на возвращении
    /// снова свободен.
    pub fn sortie(&mut self, cells: Vec<i32>, units: Vec<String>, code: i32) -> bool {
        note(
            &mut self.world,
            format!("sortie {cells:?} {} {code}", units.join(",")),
        );
        let mut teams: Vec<(i32, i32)> = Vec::new();
        for &[x, y] in cells.as_chunks::<2>().0 {
            let Some(key) = self.squad_at(x, y, true) else {
                return false;
            };
            if !self.node_is_free(key.0, key.1)
                || self
                    .world
                    .resource::<AutoRaids>()
                    .of(key.0, key.1)
                    .is_some()
            {
                return false;
            }
            // Пустой отряд вести некого — как в `combo_of`.
            if !teams.contains(&key) && !self.roster_of(key.0, key.1).is_empty() {
                teams.push(key);
            }
        }
        // Названный свободный кот обязан быть свободным: подрезать список
        // значило бы решать за игрока, кто пойдёт (как у `scavenge`).
        let free = self.free_cats();
        if units.iter().any(|id| !free.contains(id)) {
            return false;
        }
        let mut all = self.rosters_of(&teams);
        all.extend(units);
        all.sort_unstable();
        all.dedup();
        if self.tables_busy() >= self.node_count() {
            return false;
        }
        let crew = self.node_crew(&all);
        let Some(&(_, first)) = crew.first() else {
            return false;
        };
        let ready: Vec<Entity> = self.ready_crew(&all).iter().map(|&(e, _)| e).collect();
        // «Дойти сюда» с базы (§12.509): тот же запас, что у приказа снаружи, —
        // иначе отряд повернул бы домой, не дойдя.
        let to = spot_of(code).map(|to| self.go_stop(None, to));
        if let Some(to) = to {
            let cats: Vec<Entity> = crew.iter().map(|&(e, _)| e).collect();
            if !self.go_plan(&cats, None, to).why.is_empty() {
                return false;
            }
        }
        let Some(node) = self.free_node_cell(Some(first)) else {
            return false;
        };
        let home = self.world.resource::<SiteRules>().1;
        let route = to.map_or_else(Vec::new, |to| field_route(home, to));
        let mission_e = self
            .world
            .spawn(Mission {
                def: NO_ORDER,
                node,
                exit: None,
                brief: 0,
                site: None,
                spot: None,
                rank: 0,
                gone: false,
                span: 0,
                covered: 0,
                saved: 0,
                verdict: None,
                cut: 0,
                leg: 0,
                toll: 0,
                abilities: 0,
                gather: 0,
                solo: false,
                crew: teams.first().copied(),
                joined: teams.iter().skip(1).copied().collect(),
                workers: Vec::new(),
                drained: 0,
                harmed: 0,
                fame: 0,
                got: Vec::new(),
                due: 0,
                rest: Vec::new(),
                field: Field {
                    at: home,
                    route,
                    ..Field::default()
                },
            })
            .id();
        self.muster_crew(mission_e, crew, &ready);
        self.stay_pick.clear();
        let _ = self.world.run_system_once(gather_squad);
        true
    }

    /// Карточка «Дойти сюда» (§12.509): выбранный отряд и гекс — состояние
    /// вида, мир не меняет. `x == i32::MIN` — гекс не выбран.
    pub fn set_go_aim(&mut self, x: i32, y: i32, q: i32, r: i32) {
        self.go_aim = (x != i32::MIN).then_some(((x, y), [q, r]));
    }

    /// План «дойти до гекса и встать» (§12.509) для этих котов: от гекса
    /// `from` (`None` — отряд дома, идёт от базы). Ворота, кто не тянет и
    /// сколько простоят — **одним `field_lack`**, как у автоповорота
    /// и у `field_go_gate` (инвариант 14).
    fn go_plan(&mut self, cats: &[Entity], from: Option<&Field>, to: Hex) -> GoPlan {
        let pace = self.hex_pace(cats);
        let home = self.world.resource::<SiteRules>().1;
        let road = from.map_or(field_road(pace, home, to), |f| field_way(pace, f, to, 0).1);
        let back = field_road(pace, to, home);
        let walk = road + back;
        let mut crew = self.stamina_of_cats(cats);
        // Отряд дома (§12.514): кому не хватит, сперва выспится до полной —
        // ворота и «простоит» считаются по тому, с чем он уйдёт.
        let mut sleeps = Vec::new();
        if from.is_none() {
            let max = self.world.resource::<NeedRules>().max;
            let ready = self.readiness_on(cats, walk, |_, _| 0);
            // Не дотянет и выспавшись — недостачу называем тоже при полной.
            for (unit, c) in &mut crew {
                match ready.iter().find(|(u, _)| u == unit).map(|(_, r)| *r) {
                    Some(Readiness::Sleep) => sleeps.push(unit.clone()),
                    Some(Readiness::Never(_)) => {}
                    _ => continue,
                }
                c.energy = c.energy.map(|_| max);
            }
        }
        let stay = {
            let needs = self.world.resource::<NeedRules>();
            let hurts = self.world.resource::<HealthRules>();
            crew.iter()
                .map(|&(_, c)| field_stay(needs, hurts, c, road, back))
                .min()
                .unwrap_or(FIELD_STAY_MAX)
        };
        let (why, shorts) = self.fits_of(crew, walk, walk, |_, _| 0);
        GoPlan {
            why,
            shorts,
            sleeps,
            road,
            back,
            stay,
        }
    }

    /// Карточка «Дойти сюда» в снимке (§12.509). Отряд снаружи идёт от своего
    /// гекса (`field_go_gate`), а гекс базы для него — «Домой»; отряд дома
    /// выходит за шлюз (`sortie`). Ворота словом — теги; прогноз считается и у
    /// погашенной кнопки: что было бы.
    pub(crate) fn go_snap(&mut self) -> Option<GoSnap> {
        let ((x, y), to) = self.go_aim?;
        let home = self.world.resource::<SiteRules>().1;
        let walk_rate = self.walk_rate();
        let mut snap = GoSnap {
            x,
            y,
            at: to,
            code: spot_code(to),
            home: to == home,
            ..GoSnap::default()
        };
        if let Some(mission_e) = self.mission_at(x, y) {
            let field = match self.field_of(mission_e) {
                Ok(f) => f,
                Err("home") => {
                    snap.why = "gathering".to_string();
                    return Some(snap);
                }
                Err(why) => {
                    snap.why = why.to_string();
                    return Some(snap);
                }
            };
            snap.field = true;
            // Путь — от точки на ребре (§12.514): тем же `field_way`, каким
            // отряд пойдёт.
            let pace = self.mission_pace(mission_e);
            let aim = to;
            let to = self.go_stop(Some((&field, pace)), aim);
            snap.beside = to != aim;
            snap.here = field.at == to && !field.moving();
            let (way, road) = field_way(pace, &field, to, 0);
            snap.route = std::iter::once(way.at).chain(way.route).collect();
            let cats: Vec<Entity> = self
                .crew_of(mission_e)
                .into_iter()
                .map(|(e, _)| e)
                .collect();
            snap.crew = self.names_of(&cats);
            snap.crew.sort_unstable();
            snap.trails = self.traits_of(&cats).road_cut;
            let key = self.world.get::<Mission>(mission_e).map(Mission::key);
            snap.boost = road_boost(
                self.links()
                    .iter()
                    .filter(|(at, ..)| Some(*at) == key)
                    .map(|(.., gain)| gain)
                    .sum(),
            );
            if snap.home {
                // Гекс базы у отряда снаружи — «Домой»: ворота `field_home`.
                snap.road = road;
                snap.road_toll = walk_rate * snap.road;
                snap.link();
                snap.why = match self.field_ruled(mission_e) {
                    true => "auto",
                    false if field.goal == Goal::Home => "going",
                    false => "",
                }
                .to_string();
                return Some(snap);
            }
            let plan = self.go_plan(&cats, Some(&field), to);
            snap.why = match self.field_go_gate(mission_e, to) {
                "" if snap.here => "here",
                why => why,
            }
            .to_string();
            snap.fill(plan, walk_rate);
            return Some(snap);
        }
        // Дома (§12.523): ведущий отряд, взятые с ним (`squad_pick`) и
        // отмеченные свободные — тот же состав, что уйдёт в `sortie`. Без
        // отрядов адрес — заглушка «Окрестностей». Ворота словом.
        let teams: Vec<(i32, i32)> = if (x, y) == NEARBY_AT {
            Vec::new()
        } else {
            let lead = self.squad_at(x, y, false)?;
            let mut teams = vec![lead];
            let picks = self.squad_pick.clone();
            if picks.first().is_some_and(|c| self.alias(c.0, c.1) == lead) {
                for c in picks {
                    let c = self.alias(c.0, c.1);
                    if self.is_squad(c) && !teams.contains(&c) {
                        teams.push(c);
                    }
                }
            }
            teams
        };
        let aim = to;
        let to = self.go_stop(None, aim);
        snap.beside = to != aim;
        snap.route = crate::hex::hex_line(home, to);
        let mut all = self.rosters_of(&teams);
        all.extend(
            self.free_cats()
                .into_iter()
                .filter(|id| self.nearby_pick.contains(id)),
        );
        all.sort_unstable();
        all.dedup();
        let cats: Vec<Entity> = self.node_crew(&all).into_iter().map(|(e, _)| e).collect();
        snap.crew = self.names_of(&cats);
        snap.crew.sort_unstable();
        snap.trails = self.traits_of(&cats).road_cut;
        // Связь — тем же выражением, что в прогнозе заказа. Состав подменён,
        // как там: дежурный, идущий сам, вылазку не ведёт (§12.472).
        self.crew_view = Some(((x, y), snap.crew.clone()));
        snap.boost = self.operator_boost_at(x, y);
        self.crew_view = None;
        let plan = self.go_plan(&cats, None, to);
        let why = if cats.is_empty() {
            "empty"
        } else if teams
            .iter()
            .any(|&(x, y)| self.world.resource::<AutoRaids>().of(x, y).is_some())
        {
            "auto"
        } else if teams.iter().any(|&(x, y)| !self.node_is_free(x, y)) {
            "gathering"
        } else if self.node_count() == 0 {
            "notable"
        } else if self.tables_busy() >= self.node_count() {
            "tables"
        } else {
            plan.why
        };
        snap.why = why.to_string();
        snap.fill(plan, walk_rate);
        Some(snap)
    }

    /// Прогноз полевого приказа «выполни заказ» (§12.508): исход и срок **от
    /// гекса, где отряд стоит**, по составу, который снаружи. Сила, проводник
    /// и опасность — теми же выражениями, какими `run_missions` посчитает
    /// конец работы (инвариант 14); дорога — `field_road`, как у самого
    /// приказа. От ворот не зависит: погашенная кнопка тоже обязана показать,
    /// что было бы. `None` — заказа нет или цели у него нет.
    pub(crate) fn field_forecast(
        &mut self,
        mission_e: Entity,
        field: &Field,
        def: usize,
        asked: Option<Hex>,
    ) -> Option<FieldCast> {
        let (site, spot) = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<Lairs>(),
            def,
            asked,
        )?;
        let rule = self.rule_at(def, spot)?;
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let pace = self.hex_pace(&cats);
        let sites = self.world.resource::<SiteRules>();
        let (home, target) = (sites.1, order_hex(sites, site, spot));
        let spur = self.spur_of(&rule, &cats, spot, target, pace);
        let road = field_way(pace, field, target, spur).1;
        let back = way_back(pace, target, spur, home);
        let workers = self.workers_of(&cats, def, Some(road + back));
        let (danger, force, out) = self.field_outcome(&rule, spot, &workers, cats.len());
        let traits = self
            .order_traits(&cats, &workers)
            .fielded(rule.abilities, self.abilities_active());
        Some(FieldCast {
            road,
            back,
            work: field_work(&rule, workers.len(), traits),
            workers: self.names_of(&workers),
            danger,
            force,
            share: out.share,
            failed: out.failed,
            road_toll: self.walk_rate() * (road + back),
        })
    }

    /// Приказ на каждое логово, которое можно взять, для отряда снаружи
    /// (§12.552): ворота и прогноз — теми же выражениями, что у приказа.
    pub(crate) fn field_aims(&mut self, mission_e: Entity, field: &Field) -> Vec<FieldAim> {
        let def = self.world.resource::<LairRules>().order;
        if !self
            .world
            .resource::<MissionRules>()
            .0
            .get(def)
            .is_some_and(|r| r.hunts)
        {
            return Vec::new();
        }
        let spots = crate::lairs::open_lairs(
            self.world.resource::<Lairs>(),
            self.world.resource::<Blights>(),
        );
        spots
            .into_iter()
            .filter_map(|at| {
                let cast = self.field_forecast(mission_e, field, def, Some(at))?;
                let (why, span, short, weak) = self.field_gate_full(mission_e, def, Some(at));
                Some(FieldAim {
                    def,
                    spot: spot_code(at),
                    why: why.to_string(),
                    span,
                    short,
                    weak,
                    cast,
                })
            })
            .collect()
    }

    /// Исход заказа работниками `hands` из отряда в `crew` котов — сложность,
    /// сила и сам `outcome` (инвариант 14). Одно на прогноз полевого приказа и
    /// на добычу брошенной работы.
    fn field_outcome(
        &mut self,
        rule: &MissionRule,
        spot: Option<Hex>,
        hands: &[Entity],
        crew: usize,
    ) -> (i32, i32, crate::missions::Outcome) {
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let skill_rules = self.world.resource::<SkillRules>();
        let items = self.world.resource::<ItemRules>();
        let forces: Vec<i32> = hands
            .iter()
            .map(|&e| {
                1 + raid.map_or(0, |s| level_of(skill_rules, self.world.get::<Skills>(e), s))
                    + items.force_of_gear(self.world.get::<Gear>(e))
            })
            .collect();
        let guide = self.guide_step_of(hands);
        let extra = spot_danger(
            self.world.resource::<BlightRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            spot,
        );
        let danger = crew_danger(rule, extra, guide, crew);
        let force = crew_force(rule, forces.iter().copied());
        (danger, force, outcome(danger, force))
    }

    /// Бросить начатую работу по приказу игрока (§12.545, §12.546): репутация
    /// — одним `Quit::settle`, что и у автоповорота; собранное уже в рюкзаках
    /// (§12.548). Не работали или заказ доли не даёт — ничего.
    fn quit_field(&mut self, mission_e: Entity) {
        let Some(quit) = self.field_quit(mission_e) else {
            return;
        };
        let factions = self.world.resource::<FactionRules>().clone();
        let Some(rule) = self
            .world
            .resource::<MissionRules>()
            .0
            .get(quit.def)
            .cloned()
        else {
            return;
        };
        self.world
            .resource_scope(|world, mut reserves: Mut<Reserves>| {
                let mut standing = world.resource_mut::<Standing>();
                quit.settle(&rule, &mut reserves, &mut standing, &factions);
            });
    }

    /// Что отряд уже собрал на нынешнем заказе (§12.548).
    #[cfg(test)]
    pub(crate) fn field_kept(&mut self, mission_e: Entity) -> Vec<(usize, i32)> {
        self.world
            .get::<Mission>(mission_e)
            .expect("вылазка")
            .got
            .clone()
    }

    /// Чем кончится отзыв с работы прямо сейчас — `quit_work` по тем, кто
    /// работает. `None` — не работает или заказ доли не даёт.
    pub(crate) fn field_quit(&mut self, mission_e: Entity) -> Option<crate::missions::Quit> {
        let m = self.world.get::<Mission>(mission_e)?;
        let (def, spot, field) = (m.def, m.spot, m.field.clone());
        let rule = self.rule_at(def, spot)?;
        if !rule.partial || !field.working() {
            return None;
        }
        let cats: Vec<Entity> = self
            .crew_of(mission_e)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let hands: Vec<Entity> = cats
            .iter()
            .copied()
            .filter(|&e| {
                let id = self.world.get::<UnitId>(e);
                let m = self.world.get::<Mission>(mission_e);
                id.zip(m).is_some_and(|(id, m)| m.works(&id.0))
            })
            .collect();
        let (.., out) = self.field_outcome(&rule, spot, &hands, cats.len());
        let m = self.world.get::<Mission>(mission_e)?;
        crate::missions::quit_work(m, &field, &rule, out, true)
    }

    /// Полевой отряд в снимке (§12.498): состояние, запас хода, ворота по
    /// каждому заказу и досягаемые гексы — теми же `field_gate` и
    /// `field_go_gate`, что примут приказ (инвариант 14).
    fn field_snap(&mut self, mission_e: Entity) -> (Entity, Option<FieldSnap>, String) {
        let field = match self.field_of(mission_e) {
            Ok(f) => f,
            Err(why) => return (mission_e, None, why.to_string()),
        };
        if self.field_ruled(mission_e) {
            return (mission_e, None, "auto".to_string());
        }
        // Отряд с приказом «выполни и вернись» штаб показывает вылазкой.
        let live = !field.back;
        let work = self
            .world
            .get::<Mission>(mission_e)
            .map_or(0, crate::missions::field_done);
        let pace = self.mission_pace(mission_e);
        let home = self.world.resource::<SiteRules>().1;
        let reserve = {
            let cats = self.field_stamina(mission_e);
            let needs = self.world.resource::<NeedRules>();
            let hurts = self.world.resource::<HealthRules>();
            cats.into_iter()
                .map(|c| crate::missions::field_reserve(needs, hurts, c))
                .min()
                .unwrap_or(0)
        };
        let count = self.world.resource::<MissionRules>().0.len();
        let mut orders = Vec::with_capacity(count);
        let mut spans = Vec::with_capacity(count);
        let mut shorts = Vec::with_capacity(count);
        let mut weaks = Vec::with_capacity(count);
        let mut casts = Vec::with_capacity(count);
        for def in 0..count {
            let (why, span, short, weak) = self.field_gate_full(mission_e, def, None);
            orders.push(why.to_string());
            spans.push(span);
            shorts.push(short);
            weaks.push(weak);
            casts.push(
                self.field_forecast(mission_e, &field, def, None)
                    .unwrap_or_default(),
            );
        }
        let aims = self.field_aims(mission_e, &field);
        // Досягаемое — круг, который запас хода покрывает туда и обратно,
        // вдобавок к дороге домой; дальше `field_go_gate` режет точно.
        let radius = (reserve * crate::missions::STRIDE / pace).clamp(0, FIELD_REACH);
        let cats = self.field_stamina(mission_e);
        let mut reach = Vec::new();
        for dq in -radius..=radius {
            for dr in (-radius).max(-dq - radius)..=radius.min(-dq + radius) {
                let to = [field.at[0] + dq, field.at[1] + dr];
                let stop = self.go_stop(Some((&field, pace)), to);
                if self.field_go_lack(&field, &cats, stop, pace).is_empty() {
                    reach.push((to, spot_code(to)));
                }
            }
        }
        let quit = self.field_quit(mission_e).unwrap_or_default();
        let kept = self
            .world
            .get::<Mission>(mission_e)
            .map_or_else(Vec::new, |m| m.got.clone());
        let snap = FieldSnap {
            live,
            at: field.at,
            code: spot_code(field.at),
            route: field.route.clone(),
            step: field.step,
            pace,
            goal: field.goal.tag().to_string(),
            work,
            carried: field.carried.clone(),
            kept,
            quit_patron: quit.patron,
            quit_against: quit.against,
            turned: field.turned,
            camp: field.camp,
            reserve,
            home: field_way(pace, &field, home, 0).1,
            orders,
            spans,
            shorts,
            weaks,
            casts,
            aims,
            reach,
        };
        (mission_e, Some(snap), String::new())
    }

    /// Распустить отряд и снять миссию.
    ///
    /// Работает, только пока отряд на базе: ушедших не отзывают — что там
    /// происходит, симуляция не знает, вылазка считается разом по возвращении.
    /// Адресуется **по заказу**, а не по номеру в списке: вылазок теперь идёт
    /// столько, сколько узлов связи (§12.59), а порядок обхода сущностей ECS
    /// недетерминирован — по номеру отзывался бы то один отряд, то другой. Двух
    /// вылазок по одному заказу не бывает, заказ их и различает (§12.55).
    ///
    /// Отзыв **снимает правило автовылазки** этого узла (§12.440; до неё
    /// усыплял, §12.77): без этого «Отозвать» у автоматического отряда не
    /// значит ничего — правило заводит заявку заново тем же тиком, и кнопка
    /// читается как сломанная.
    ///
    /// Вернёт false, если такой вылазки нет или отряд уже ушёл.
    pub fn cancel_mission(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("cancel_mission {def}"));
        // На «Пошарить рядом» вылазок бывает несколько (§12.363), и по заказу
        // отзывают свободных котов — у отрядов адрес свой, стол
        // (`cancel_mission_at`). Отзываются все ещё не ушедшие группы.
        let solo: Vec<Entity> = {
            let mut q = self.world.query::<(Entity, &Mission)>();
            q.iter(&self.world)
                .filter(|(_, m)| m.def == def && m.solo && m.crew.is_none())
                .map(|(e, _)| e)
                .collect()
        };
        if !solo.is_empty() {
            let mut any = false;
            for e in solo {
                any |= self.recall(e);
            }
            return any;
        }
        let Some(mission_e) = self.mission_of(def) else {
            return false;
        };
        self.recall(mission_e)
    }

    /// Отозвать вылазку **отряда с этого места брифинга** (§12.315). Кнопка
    /// «Отменить» стоит у отряда, и адрес у неё — его стол: по заказу две
    /// зачистки разных очагов не различить, а у стола вылазка всегда одна.
    pub fn cancel_mission_at(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("cancel_mission_at {x} {y}"));
        // Адрес — стол вылазки или отряд в ней (§12.469).
        let Some(mission_e) = self.mission_at(x, y) else {
            return false;
        };
        self.recall(mission_e)
    }

    fn recall(&mut self, mission_e: Entity) -> bool {
        if self.crew_of(mission_e).iter().any(|&(_, away)| away) {
            return false;
        }
        // Отзыв автоотряда снимает правило (§12.440, до него — усыплял,
        // §12.77): оставленное, оно завело бы заявку заново тем же тиком.
        if let Some(m) = self.world.get::<Mission>(mission_e) {
            let teams: Vec<(i32, i32)> =
                m.crew.into_iter().chain(m.joined.iter().copied()).collect();
            let table = (!m.solo).then_some(m.node);
            // Отряд правила без групп и без стола (§12.541) узнаётся по котам.
            let cats: Vec<Entity> = self
                .crew_of(mission_e)
                .into_iter()
                .map(|(e, _)| e)
                .collect();
            let names = self.names_of(&cats);
            self.world.resource_mut::<AutoRaids>().0.retain(|r| {
                !(table.is_some() && r.table == table)
                    && !r.teams.iter().any(|t| teams.contains(t))
                    && !r.units.iter().any(|u| names.contains(u))
            });
        }
        self.disband(mission_e);
        true
    }

    /// Нанять кандидата `def` (индекс в палитре из `map_meta`).
    ///
    /// **Известность открывает, платят предметами** (§12.24). Одна шкала и
    /// ворота, и валюта была бы ловушкой: наняв кота, игрок обнаружил бы, что
    /// у него закрылась вылазка, — и прочитал бы это как поломку.
    ///
    /// Платит **склад**: то, что валяется на полу, ещё не сосчитано, а склад —
    /// учтённое имущество базы. Это третий смысл клетки с `capacity` после
    /// ёмкости и места назначения, и первая причина убираться не из аккуратности.
    ///
    /// Новичок появляется у шлюза: гараж — точка контакта базы с миром (§12.22).
    /// Вернёт false, если кандидата нет, известности не хватает, он уже нанят,
    /// на складе нет цены или на базе нет шлюза.
    pub fn hire(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("hire {def}"));
        let Some(rule) = self.world.resource::<RecruitRules>().0.get(def).cloned() else {
            return false;
        };
        if self.world.resource::<Fame>().0 < rule.requires {
            return false;
        }
        // Вторые ворота: кандидата присылают те, кто базе доверяет (§12.43).
        // Репутация при этом **не тратится** — она открывает, а платит склад:
        // найм это покупка, а не поступок, и списывать за него доверие значило
        // бы сделать репутацию валютой, то есть ловушку §12.24.
        if !self.world.resource::<Standing>().covers(&rule.needs) {
            return false;
        }
        // Нанят ли — спрашиваем у самого кота: список нанятых был бы вторым
        // источником правды, который однажды разойдётся с миром.
        let mut units = self.world.query::<&UnitId>();
        if units.iter(&self.world).any(|u| u.0 == rule.id) {
            return false;
        }

        // Первый шлюз по обходу карты — детерминированно (§11), и этого
        // достаточно: новичок просто приходит, отряда за ним нет.
        let Some(gate) = self.exit_cells_of().into_iter().next() else {
            return false; // шлюза нет — новичку неоткуда взяться
        };
        if !self.spend_from_storage(&rule.cost) {
            return false;
        }
        spawn_cat(
            &mut self.world,
            &rule.id,
            &rule.sprite,
            gate,
            &rule.perks,
            &rule.skills,
            &rule.stats,
            &rule.gear,
            rule.role,
        );
        // Новичок меняет память базы сразу (`Seen`, `Mastery`): найм идёт и на
        // паузе, а наблюдатель в цепочке ждал бы первого тика — и лаборатория,
        // которую открывает пришедший учёный, открылась бы только со снятием
        // паузы. Прогон тот же, что в `Sim::new`.
        let _ = self.world.run_system_once(note_seen);
        // Снаряжение новичка — вещи с полной прочностью (§12.317), тоже сразу.
        crate::things::reconcile_world(&mut self.world);
        // ⚠️ И лента — тем же движением: открытая на паузе постройка без
        // новости всплывала статьёй-модалом, а меткой «новое» в палитре — только
        // со снятием паузы, то есть два ответа на одно событие расходились.
        // Это не крючок по воротам: наблюдатель прогоняется целиком, как в тике.
        self.note_news();
        true
    }

    /// Взяться за тему `def` (индекс в палитре из `map_meta`).
    ///
    /// **Тема — разметка работы, а исполнителя берёт симуляция** (§12.16): игрок
    /// решает, что изучать, а сядет за это ближайший кот, которому хватает
    /// «Науки». Уровень — допуск (§12.18), а не скорость: без него не медленнее,
    /// а никак.
    ///
    /// Платят **образцами со склада**, разом при заявке, — как за найм (§12.24):
    /// работа котов начнётся потом, а решение принято сейчас.
    ///
    /// **У темы-вскрытия плата другая** (§12.133): вместо `cost` у неё
    /// `specimen`, и это не плата, а материал — коты везут его в лабораторию
    /// ногами, как на станок (§12.102). Ворот у него **двое** (§12.139): шкала
    /// `Seen` («предмет хоть раз побывал на базе», §12.131) открывает саму тему,
    /// а склад — заявку. Списания при этом нет: образец приезжает подвозом.
    ///
    /// Одного `Seen`, как было до §12.139, мало: база, чьи коты разобрали по
    /// себе все привезённые комбинезоны, заводила тему, которая **не ждёт
    /// образец, а стоит намертво**, — и держала при этом ячейку лаборатории и
    /// учёного. «Ждёт материал» законно у заказа (§12.30), потому что материал
    /// на базе есть; надетое же со склада не вернётся никогда.
    ///
    /// Тема одна за раз: на POC второй некого посадить, а очередь тем — механика,
    /// которую не на чем проверить. Вернёт false, если темы нет, она уже изучена
    /// или идёт, не хватает предыдущих технологий, образец ещё не попадался
    /// базе, на базе нет лаборатории, некому взяться или на складе нечем
    /// заплатить.
    pub fn start_research(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("research {def}"));
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def).cloned() else {
            return false;
        };
        if self.topic_of(def).is_some() {
            return false;
        }
        let techs = self.world.resource::<Techs>();
        // Уже изученное не изучают снова, а без предыдущих технологий темы
        // просто не существует — это дерево из §4.3.
        if techs.knows(&rule.id) || !techs.covers(&rule.requires) {
            return false;
        }
        // Образец база должна была **повидать** (§12.131, §12.133) — это ворота
        // самой темы: невиданное не вскрывают, и в реестре такая тема стоит
        // витриной (§12.137).
        {
            let seen = self.world.resource::<Seen>();
            if !rule.specimen.iter().all(|&(item, _)| seen.saw(item)) {
                return false;
            }
        }
        // Учёный, до которого база должна была дорасти (§12.259): без него
        // тема стоит витриной, как невиданный образец.
        if !self.topic_mastered(def) {
            return false;
        }
        // …а лежать он обязан **на складе прямо сейчас** (§12.139): везут его
        // ногами и берут со складской кучи (§12.130), поэтому тема, заведённая
        // над надетыми по котам комбинезонами, не ждёт образец, а стоит
        // намертво — держа ячейку лаборатории и учёного. Спрашиваем тем же
        // выражением, что и плату (`storage_covers`): списания тут нет,
        // материал приедет подвозом, но обещать работу без материала нельзя.
        if !self.storage_covers(&rule.specimen) {
            return false;
        }
        // Свободная ячейка лаборатории (§12.132) — не «есть ли лаборатория
        // вообще»: тем теперь идёт столько, сколько комнат, и вторая тема при
        // одной комнате отклоняется, а не встаёт в очередь.
        let Some(cell) = self.free_lab_cell() else {
            return false;
        };
        // Некому взяться — отказываем **до** оплаты: тема, за которую заплачено
        // образцами и которую никто не возьмёт, читается как потерянный ресурс,
        // а не как «подождите, пока кто-нибудь доучится».
        if !self.has_scientist(rule.level) {
            return false;
        }
        if !self.spend_from_storage(&rule.cost) {
            return false;
        }
        self.world.spawn(Research {
            def,
            progress: 0,
            assignees: Vec::new(),
            cell,
            delivered: Vec::new(),
        });
        true
    }

    /// Бросить тему `def` и освободить исполнителя.
    ///
    /// Адресуется **темой, а не клеткой** (§12.132), в отличие от заказа
    /// (§12.96): двух тем на один `def` не бывает никогда, потому что тема
    /// одноразова и необратима (§12.18), — значит ключ однозначен, и заводить
    /// второй незачем.
    ///
    /// Плата (`cost`) при этом **не возвращается**: образцы уже разобрали на
    /// опыты — та же цена поспешной разметки, что и у отменённого чертежа.
    /// А вот **завезённый образец** (`specimen`, §12.133) роняется кучей на
    /// клетку: он ещё лежит в лаборатории целым, и материал не горит никогда
    /// (инвариант 8). Вернёт false, если такой темы не изучают.
    pub fn cancel_research(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("cancel_research {def}"));
        let Some(topic_e) = self.topic_of(def) else {
            return false;
        };
        // Тема бросается целиком, значит расходятся **все** её учёные (§12.163).
        let crew: Vec<Entity> = self
            .world
            .get::<Research>(topic_e)
            .map(|t| t.assignees.clone())
            .unwrap_or_default();
        for cat_e in crew {
            self.world
                .entity_mut(cat_e)
                .remove::<(Researching, Path, Stride)>();
        }
        // Завезённый образец возвращается кучей на клетку лаборатории (§12.133,
        // §12.31) — дословно как материал со снятого заказа. Плата (`cost`) при
        // этом не возвращается: её разобрали на опыты. Разница ровно та же, что
        // между платой и материалом у мастерской (§12.102).
        let spill = self
            .world
            .get::<Research>(topic_e)
            .map(|t| (t.cell, t.delivered.clone()))
            .unwrap_or_default();
        self.world.entity_mut(topic_e).despawn();
        for (item, count) in spill.1 {
            if count > 0 {
                self.drop_stack(
                    spill.0.0,
                    spill.0.1,
                    item,
                    count,
                    Some(Place::Held(topic_e)),
                );
            }
        }
        true
    }

    /// Заказать `count` штук по рецепту `def` (индекс в палитре из `map_meta`).
    ///
    /// **Заказ — разметка работы, как чертёж** (§12.16): игрок решает, что и
    /// сколько сделать, а к верстаку встанет ближайший свободный кот. Допуска по
    /// навыку здесь нет — рецепт открывает технология, «Ремесло» лишь ускоряет
    /// (§12.30).
    ///
    /// **Вперёд не платят.** Материал списывается за штуку и в тот момент, когда
    /// за неё берутся: заказ на десять штук, оплаченный сразу, заморозил бы склад
    /// под работу, которая начнётся через полтысячи тиков. Поэтому и пустой склад
    /// заявку не отклоняет — заказ ждёт материала, как чертёж ждёт лом (§12.15).
    ///
    /// **Заказ живёт в ячейке станка** (§12.96) — дословно как сделка живёт в
    /// ячейке торгового поста (§12.68). Ячейку выбирает **ядро**, первую
    /// свободную по обходу карты, а не игрок мышью: §12.16 держится тем, что
    /// разметка не зависит ни от исполнителя, ни от того, какую комнату игрок
    /// нашёл курсором. Слот по-прежнему занимает сам заказ, а не кот за ним.
    ///
    /// **Отсюда и параллельность одного рецепта:** повторная заявка занимает
    /// следующий свободный станок, и пятнадцать деталей на трёх мастерских
    /// делаются втрое быстрее, а не по очереди. Свободных ячеек не осталось —
    /// штуки добавляются к первому по карте заказу того же рецепта, ровно как
    /// было до §12.96; на базе с одной мастерской поведение не изменилось вовсе.
    ///
    /// **Приказ игрока удаляет приказ автопроизводства** (§12.97): свободной
    /// ячейки нет — заявка забирает её у неоплаченного заказа правила
    /// (`spare_shop_cell`), и только если вытеснять некого, добирает свой. Заказ,
    /// которого коснулся игрок, становится ручным: правило его больше не ведёт,
    /// но в счёт порога он идёт — это тот же будущий запас.
    ///
    /// Вернёт false, если рецепта нет, счётчик неположителен, не хватает
    /// технологий или ячейки нет, вытеснять некого и добавить штуки некуда.
    pub fn start_craft(&mut self, def: usize, count: i32) -> bool {
        note(&mut self.world, format!("craft {def} {count}"));
        let Some(rule) = self.world.resource::<CraftRules>().0.get(def).cloned() else {
            return false;
        };
        if count <= 0 {
            return false;
        }
        if !self.world.resource::<Techs>().covers(&rule.requires) {
            return false;
        }
        // **Заказать можно только то, на что есть материал** (§12.129, до него
        // §12.114d — про один разбор). Заявка режется наличным: сколько склад
        // потянет, столько и закажут.
        //
        // До §12.129 обычный заказ ждал материала законно (§12.30): лом придёт
        // сам, с уборки и с вылазок. Но ждущий заказ **держит станок** (§12.96)
        // и **расписывает на себя будущий лом** (§12.128) — то есть отнимает
        // ровно то, чем игрок расплатился бы за следующий заказ, и делает это
        // молча. Правило-порог этим воротам не подчиняется и подчиняться не
        // должно: оно как раз и говорит «дозакажи, когда появится».
        let count = count.min(self.craft_room(&rule.cost));
        if count <= 0 {
            return false;
        }
        // Ячейка есть — заказ встаёт в неё, и это главное, ради чего §12.96 и
        // писалась: второй заказ на тот же рецепт занимает второй станок, а не
        // ждёт первого. Свободной нет — забираем у неоплаченного заказа правила
        // (§12.97): вытеснение стоит **перед** добором, чтобы три клика по трём
        // станкам дали три заказа, а не один разбухший.
        let Some((cell, evicted)) = self.spare_shop_cell() else {
            // Ячеек не осталось и вытеснять некого. Добавляем штук к своему
            // первому по карте заказу — так работала любая повторная заявка до
            // §12.96, и на базе с одной мастерской это по-прежнему обычная
            // ветка. Заказ правила, доживший сюда, оплачен: переворачиваем его
            // в ручной, а не отбираем — начатая штука доделается, а вести её
            // дальше будет игрок.
            let Some(order_e) = self.orders_of(def).into_iter().next() else {
                return false; // и добавить некуда: все станки заняты чужим
            };
            let Some(mut order) = self.world.get_mut::<Craft>(order_e) else {
                return false;
            };
            order.left += count;
            order.auto = false;
            return true;
        };
        if let Some(order_e) = evicted {
            // Кота с вытесненного заказа отпускаем сами: заказа сейчас не
            // станет, а `Crafting` на коте пережил бы его на тик.
            if let Some(cat_e) = self.world.get::<Craft>(order_e).and_then(|c| c.assignee) {
                self.world
                    .entity_mut(cat_e)
                    .remove::<(Crafting, Path, Stride)>();
            }
            self.world.entity_mut(order_e).despawn();
        }
        self.world.spawn(Craft {
            def,
            left: count,
            progress: 0,
            delivered: Vec::new(),
            assignee: None,
            cell,
            auto: false,
        });
        true
    }

    /// Сколько штук база потянет прямо сейчас (§12.114d, §12.129): **учтённое** —
    /// склад минус бронь продажи, — минус обещанное открытым заказам.
    ///
    /// Считается по складу, потому что станок так и снабжается (§12.130):
    /// материал к нему возят ногами и берут **только со складских куч**, как к
    /// торговому посту. Валяющееся не пропадает — его увезёт уборка, и число
    /// вырастет само.
    ///
    /// Это то же число, которое игрок видит главным в строке окна (§12.53), и
    /// то же, каким платят найм, наука и аптечка: «чем можно платить» в игре
    /// один ответ, а не два.
    ///
    /// **Надетое и везомое в счёт не идут** (`Gear` и `Carrying` — не кучи), и
    /// это не побочность запроса: заказ на разбор, считающий надетое, раздевал
    /// бы отряд перед вылазкой. Стережёт `a_worn_suit_is_not_salvage_material`.
    ///
    /// Обещанное вычитается по **всем** заказам, а не только по разборам: тот,
    /// что стоит и ждёт лом, съест его, когда лом появится, — и два разбора по
    /// одному комбинезону иначе прошли бы оба.
    ///
    /// Считает общее с правилом-порогом выражение `crafting::craft_free`
    /// (§12.239): с тех пор правило тоже заказывает только то, что база может
    /// оплатить.
    fn craft_room(&mut self, cost: &[(usize, i32)]) -> i32 {
        let free = self.craft_free_now();
        crate::crafting::pieces_affordable(&free, cost)
    }

    /// Что база ещё может пообещать станкам, по предметам (`craft_free`,
    /// §12.239): одно число на заявку, на правило и на слово «ждёт» в снимке.
    fn craft_free_now(&mut self) -> Vec<(usize, i32)> {
        let rules = CraftRules(self.world.resource::<CraftRules>().0.clone());
        let mut stored: Vec<(usize, i32)> = Vec::new();
        for (_, item, n) in self.storage_piles() {
            match stored.iter_mut().find(|(i, _)| *i == item) {
                Some((_, v)) => *v += n,
                None => stored.push((item, n)),
            }
        }
        let booked = self.booked_for_sale();
        let mut paws = self.world.query::<(&Haul, &Carrying)>();
        let to_shops = crate::crafting::to_shops(paws.iter(&self.world));
        let mut orders = self.world.query::<&Craft>();
        crate::crafting::craft_free(
            &stored,
            &booked,
            &to_shops,
            &rules,
            orders.iter(&self.world),
        )
    }

    /// Держать на базе не меньше `min` штук того, что даёт рецепт `def`
    /// (§12.65). Ноль снимает порог.
    ///
    /// **Это правило, а не заказ** (§12.64): команда только пишет число, а мир
    /// приводит в соответствие `plan_craft` — каждым тиком, а не один раз.
    /// Отсюда и то, что снятие порога ничего здесь не отменяет: заказ, который
    /// правило вело, оно же и уберёт, доделав оплаченную штуку.
    ///
    /// Порог живёт на **рецепте**, а не на предмете: два рецепта могут давать
    /// одно и то же, и выбор между ними — решение игрока, а не «первый по
    /// палитре».
    ///
    /// Вернёт false, если такого рецепта нет или число отрицательное. Пустой
    /// склад, занятый станок и неоткрытая технология отказом **не** являются:
    /// правило ждёт, как ждёт заказ без материала (§12.30).
    pub fn set_stock(&mut self, def: usize, min: i32) -> bool {
        note(&mut self.world, format!("stock {def} {min}"));
        if min < 0 || self.world.resource::<CraftRules>().0.len() <= def {
            return false;
        }
        // Порога у разбора нет (§12.114). Правило «держать ткани до N» рвало бы
        // надетые комбинезоны без спроса, а решение необратимо, — поэтому вид
        // такой полоски не рисует, а фасад отказывает: команда приезжает и из
        // старого трейса, где вид был другим.
        if self.world.resource::<CraftRules>().0[def].salvage {
            return false;
        }
        // Ворота автоматики (§12.93). Проверяются только при **постановке**:
        // снятие обязано проходить всегда, иначе правило, поставленное до
        // изучения, стало бы несбрасываемым.
        if min > 0
            && !self
                .world
                .resource::<AutoRules>()
                .crafting_open(self.world.resource::<Techs>())
        {
            return false;
        }
        self.world.resource_mut::<Stocking>().set(def, min);
        true
    }

    /// Велеть узлу `(x, y)` ходить на заказ `def` самому — или снять правило
    /// (`def < 0`), §12.67.
    ///
    /// **Это правило, а не заявка**, ровно как порог у производства (§12.64):
    /// команда пишет заказ на клетку, а в поле отряд отправляет `run_auto_raids`
    /// — каждым тиком, пока правило стоит. Отсюда и отсутствие пары «отменить»:
    /// снятое правило новых вылазок не заводит, но **идущую не отзывает** —
    /// отряд уже в поле, и отзыва оттуда не бывает вовсе (§12.22).
    ///
    /// Правило висит на **гараже**, а не на отряде: состав и так приписан к
    /// клетке (§12.61), а слот вылазки — это сам гараж (§12.152). Один гараж —
    /// один заказ: очередь заказов это уже план, который база выполняет за
    /// игрока, а не повторение его решения (§12.64).
    ///
    /// Вернёт false, если в клетке не гараж или такого заказа нет. Отряд не
    /// в сборе, закрытые ворота и раненый боец отказом **не** являются: правило
    /// ждёт готовности, как порог ждёт материала (§12.30).
    pub fn set_auto_raid(&mut self, def: i32, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("auto_raid {def} {x} {y}"));
        let Some((x, y)) = self.squad_at(x, y, def >= 0) else {
            return false;
        };
        // Ворота автоматики (§12.93); снятие (`def < 0`) проходит всегда.
        if def >= 0
            && !self
                .world
                .resource::<AutoRules>()
                .raids_open(self.world.resource::<Techs>())
        {
            return false;
        }
        if def < 0 {
            self.world.resource_mut::<AutoRaids>().clear(x, y);
            return true;
        }
        let def = def as usize;
        if self.world.resource::<MissionRules>().0.len() <= def {
            return false;
        }
        self.set_rule(def, vec![(x, y)], Vec::new());
        true
    }

    /// Поставить на автоповтор **весь отряд** (§12.525): группы `cells`
    /// (клетками подряд, первая ведущая) и свободных котов `units`. Кого из
    /// групп оставили дома (`stay_pick`), правило запоминает: повторяется тот
    /// отряд, который игрок собрал.
    ///
    /// Вернёт false, если технология не изучена, заказа нет, идти некому или
    /// названный кот не свободен.
    pub fn set_auto_squad(&mut self, def: usize, cells: Vec<i32>, units: Vec<String>) -> bool {
        note(
            &mut self.world,
            format!("auto_squad {def} {cells:?} {}", units.join(",")),
        );
        let open = self
            .world
            .resource::<AutoRules>()
            .raids_open(self.world.resource::<Techs>());
        if !open || self.world.resource::<MissionRules>().0.len() <= def {
            return false;
        }
        let mut teams: Vec<(i32, i32)> = Vec::new();
        for &[x, y] in cells.as_chunks::<2>().0 {
            let Some(key) = self.squad_at(x, y, true) else {
                return false;
            };
            if !teams.contains(&key) && !self.roster_of(key.0, key.1).is_empty() {
                teams.push(key);
            }
        }
        // Группа в деле ставится со всем своим отрядом: повторять будут те, кто
        // сейчас на вылазке.
        if let Some(out) = self.rule_mission(&AutoSquad {
            id: 0,
            def,
            teams: teams.clone(),
            units: Vec::new(),
            home: Vec::new(),
            table: None,
        }) {
            self.set_rule_of_raid(def, out.0);
            return true;
        }
        let free = self.free_cats();
        if units.iter().any(|id| !free.contains(id)) || (teams.is_empty() && units.is_empty()) {
            return false;
        }
        self.set_rule(def, teams, units);
        true
    }

    /// Правило на отряд идущей вылазки: её группы, её свободные, а оставшиеся
    /// дома остаются дома и дальше.
    fn set_rule_of_raid(&mut self, def: usize, mission_e: Entity) {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return;
        };
        let teams: Vec<(i32, i32)> = m.crew.into_iter().chain(m.joined.iter().copied()).collect();
        let cats: Vec<(String, bool, bool)> = {
            let mut q = self
                .world
                .query::<(&UnitId, Option<&Enlisted>, Option<&Squad>)>();
            q.iter(&self.world)
                .map(|(id, group, squad)| {
                    let out = squad.is_some_and(|s| s.0 == mission_e);
                    (id.0.clone(), group.is_some(), out)
                })
                .collect()
        };
        let pick = |group: bool, out: bool| -> Vec<String> {
            cats.iter()
                .filter(|(_, g, o)| (*g, *o) == (group, out))
                .map(|(id, ..)| id.clone())
                .collect()
        };
        // Чужих групп в `home` не останется: `set_rule` режет его по составу.
        self.stay_pick = pick(true, false);
        self.set_rule(def, teams, pick(false, true));
    }

    fn set_rule(&mut self, def: usize, teams: Vec<(i32, i32)>, mut units: Vec<String>) {
        units.sort_unstable();
        units.dedup();
        let members: Vec<String> = teams
            .iter()
            .flat_map(|&(x, y)| self.members_of(x, y))
            .collect();
        let mut home = std::mem::take(&mut self.stay_pick);
        home.retain(|id| members.contains(id));
        home.sort_unstable();
        self.world.resource_mut::<AutoRaids>().set(AutoSquad {
            id: 0,
            def,
            teams,
            units,
            home,
            table: None,
        });
        self.settle_rules();
    }

    /// Снять правило по номеру (§12.525): отряд распускается и отдаёт стол.
    /// Идущую вылазку это не отзывает (§12.22).
    pub fn drop_auto_squad(&mut self, id: u32) -> bool {
        note(&mut self.world, format!("drop_auto_squad {id}"));
        let mut rules = self.world.resource_mut::<AutoRaids>();
        let before = rules.0.len();
        rules.0.retain(|r| r.id != id);
        rules.0.len() < before
    }

    /// Правила в порядке очереди: по номеру ведущей группы (§12.284), отряды
    /// без групп — после, по номеру правила.
    fn rules_in_order(&self) -> Vec<AutoSquad> {
        let mut rules = self.world.resource::<AutoRaids>().0.clone();
        rules.sort_by_key(|r| (r.teams.first().map_or(i32::MAX, |t| t.1), r.id));
        rules
    }

    /// Прибрать правила и раздать им столы (§12.525): удалённая группа и
    /// зачисленный кот из отряда выпадают, пустой отряд и навсегда выполненный
    /// заказ правило снимают, снесённый стол заменяется свободным.
    fn settle_rules(&mut self) {
        if self.world.resource::<AutoRaids>().0.is_empty() {
            return;
        }
        let loose: Vec<String> = {
            let mut q = self.world.query_filtered::<&UnitId, Without<Enlisted>>();
            q.iter(&self.world).map(|id| id.0.clone()).collect()
        };
        let tables = self.node_cells_of();
        let keys = self.squad_keys();
        let spent: Vec<bool> = {
            let rules = &self.world.resource::<MissionRules>().0;
            let over = |(def, r)| self.raid_is_over(def, r);
            rules.iter().enumerate().map(over).collect()
        };
        let seated: Vec<bool> = {
            let rules = &self.world.resource::<MissionRules>().0;
            rules.iter().map(MissionRule::needs_table).collect()
        };
        {
            let mut rules = self.world.resource_mut::<AutoRaids>();
            for r in &mut rules.0 {
                r.teams.retain(|t| keys.contains(t));
                r.units.retain(|id| loose.contains(id));
                // Заказ рядом с базой стола не держит (§12.541) — и отдаёт тот,
                // что держал в старом сейве.
                r.table = r
                    .table
                    .filter(|t| tables.contains(t) && seated.get(r.def).copied().unwrap_or(true));
            }
            rules.0.retain(|r| {
                !(r.teams.is_empty() && r.units.is_empty())
                    && !spent.get(r.def).copied().unwrap_or(true)
            });
        }
        for rule in self.rules_in_order() {
            if rule.table.is_some() || !seated[rule.def] {
                continue;
            }
            // Отряд уже в деле — стол у него есть (если это не вылазка без
            // стола: там `node` — шлюз); иначе ближайший свободный.
            let now = self
                .rule_mission(&rule)
                .filter(|&(e, _)| self.world.get::<Mission>(e).is_some_and(|m| !m.solo))
                .map(|(_, node)| node);
            let units = self.rule_view(&rule, |s, _, units| s.node_crew(units));
            let table = match now {
                Some(node) if !self.world.resource::<AutoRaids>().holds(node) => Some(node),
                Some(_) => None,
                None => self.free_node_cell(units.first().map(|&(_, at)| at)),
            };
            let mut rules = self.world.resource_mut::<AutoRaids>();
            if let Some(r) = rules.0.iter_mut().find(|r| r.id == rule.id) {
                r.table = table;
            }
        }
    }

    /// Вылазка, в которой сейчас кто-то из этого отряда: сущность и её стол.
    fn rule_mission(&mut self, rule: &AutoSquad) -> Option<(Entity, (i32, i32))> {
        let busy: Vec<Entity> = {
            let mut q = self.world.query::<(&UnitId, &Squad)>();
            q.iter(&self.world)
                .filter(|(id, _)| rule.units.contains(&id.0))
                .map(|(_, s)| s.0)
                .collect()
        };
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .filter(|(e, m)| busy.contains(e) || rule.teams.iter().any(|&t| m.carries(t)))
            .map(|(e, m)| (e, m.node))
            .min_by_key(|&(_, node)| (node.1, node.0))
    }

    /// Посмотреть на отряд правила: группы, в которых есть кому идти, и весь
    /// состав по `id`. На это время разовые выборы игрока (`worker_pick`,
    /// `stay_pick`) подменены: работников правилу ставит ядро, а кто остаётся
    /// дома, помнит оно само.
    fn rule_view<T>(
        &mut self,
        rule: &AutoSquad,
        look: impl FnOnce(&mut Self, &[(i32, i32)], &[String]) -> T,
    ) -> T {
        let pick = std::mem::take(&mut self.worker_pick);
        let stay = std::mem::replace(&mut self.stay_pick, rule.home.clone());
        let mut teams = rule.teams.clone();
        teams.retain(|&(x, y)| !self.roster_of(x, y).is_empty());
        let mut units = self.rosters_of(&teams);
        units.extend(rule.units.iter().cloned());
        units.sort_unstable();
        units.dedup();
        let out = look(self, &teams, &units);
        self.worker_pick = pick;
        self.stay_pick = stay;
        out
    }

    /// Прогноз и причины простоя отряда правила — одно выражение на
    /// `run_auto_raids` и на снимок (инвариант 14).
    fn rule_node(&mut self, rule: &AutoSquad, plan: &OutfitPlan) -> NodeSnap {
        let busy = self.rule_mission(rule).is_some();
        self.rule_view(rule, |s, teams, units| {
            let mut unfit = s.mixed_unfit(teams, &rule.units);
            // Уставшего свободного правило ждёт, как бойца группы.
            unfit.extend(s.worn_out(&rule.units));
            unfit.sort_unstable();
            unfit.dedup();
            let lead = teams.first().copied().unwrap_or(NEARBY_AT);
            s.crew_view = Some((lead, units.to_vec()));
            let mut node = s.node_snap(lead.0, lead.1, String::new(), false, plan);
            s.crew_view = None;
            node.auto = rule.def as i32;
            node.auto_share = node.shares.get(rule.def).copied().unwrap_or(0);
            node.auto_fail = node.fails.get(rule.def).copied().unwrap_or(true);
            node.fit = !units.is_empty() && unfit.is_empty();
            node.unfit = unfit;
            node.busy = busy;
            node
        })
    }

    /// Кто из котов спит или устал: правило их дождётся, а кнопка игрока — нет.
    fn worn_out(&mut self, units: &[String]) -> Vec<String> {
        let tired = self.world.resource::<NeedRules>().tired;
        let mut q = self
            .world
            .query::<(&UnitId, Option<&Rest>, Option<&Energy>)>();
        q.iter(&self.world)
            .filter(|(id, rest, energy)| {
                units.contains(&id.0) && (rest.is_some() || energy.is_some_and(|e| e.0 <= tired))
            })
            .map(|(id, ..)| id.0.clone())
            .collect()
    }

    /// Нечего нести отряду правила (§12.546). Место, которое набирается само,
    /// ждут до целой ходки — иначе отряд ходил бы за крохами каждый круг; то,
    /// что не наберётся, добирают, пока этот отряд уносит хоть штуку. Одно
    /// выражение на `run_auto_raids` и снимок.
    fn raid_is_dry(&self, node: &NodeSnap) -> bool {
        let def = node.auto as usize;
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def) else {
            return false;
        };
        if rule.reserve <= 0 {
            return false;
        }
        if rule.regrows > 0 {
            return self.raid_portion(def, rule) != rule.loot;
        }
        node.loots
            .get(def)
            .is_none_or(|l| l.iter().all(|&(_, n)| n == 0))
    }

    /// Есть ли отряду правила где собраться: свой стол, а рядом с базой он и
    /// не нужен (§12.541). Одно выражение на заявку, правило и снимок.
    fn rule_seated(&self, rule: &AutoSquad) -> bool {
        rule.table.is_some() || !self.order_needs_table(rule.def)
    }

    /// Отправить отряд правила: весь состав, свой стол.
    fn launch_rule(&mut self, rule: &AutoSquad, aim: Option<Hex>) -> bool {
        if !self.rule_seated(rule) || self.rule_mission(rule).is_some() {
            return false;
        }
        self.rule_view(rule, |s, teams, units| {
            s.launch_crew(rule.def, units.to_vec(), teams.to_vec(), aim, rule.table)
        })
    }

    /// Отряды на автоповторе для снимка (§12.525).
    pub(crate) fn rule_snaps(&mut self) -> Vec<RuleSnap> {
        let plan = self.outfit_plan();
        self.rules_in_order()
            .into_iter()
            .map(|r| {
                let node = self.rule_node(&r, &plan);
                RuleSnap {
                    dry: self.raid_is_dry(&node),
                    node,
                    seated: self.rule_seated(&r),
                    id: r.id,
                    def: r.def,
                    teams: r.teams,
                    units: r.units,
                    home: r.home,
                    table: r.table.is_some(),
                }
            })
            .collect()
    }

    /// Назвать отряд стола `(x, y)` (§12.300). Имя — подача, а не механика:
    /// ни одна система его не читает, и исход вылазки от него не зависит.
    ///
    /// Пустое имя, как и своё номерное («Отряд 2» у второго), возвращает
    /// умолчание: второго представления у безымянного отряда нет. Вернёт тег
    /// отказа (`missions::squad_name_gate`) или `nonode`, если в клетке не
    /// отряд; пустая строка — имя принято.
    pub fn rename_squad(&mut self, x: i32, y: i32, name: &str) -> String {
        note(&mut self.world, format!("rename_squad {x} {y} {name}"));
        let Some(key) = self.squad_at(x, y, true) else {
            return "nonode".into();
        };
        let keys = self.squad_keys();
        let Some(i) = keys.iter().position(|&c| c == key) else {
            return "nonode".into();
        };
        let serial = key.1 as usize;
        let mut name = tidy_squad_name(name);
        if numbered_as(&name) == Some(serial) {
            name.clear();
        }
        if !name.is_empty() {
            let mut others = self.squad_labels();
            others.remove(i);
            let why = squad_name_gate(&name, &others);
            if !why.is_empty() {
                return why.into();
            }
        }
        if let Some(t) = self.world.resource_mut::<Teams>().get_mut(key) {
            t.name = name;
        }
        String::new()
    }

    /// Правило автовылазки: повторить за игроком клик по кнопке заказа (§12.67).
    ///
    /// **Стоит в фасаде, а не в цепочке систем** — и это единственное правило,
    /// которое там стоит. Причина не в удобстве: заявка на вылазку это не
    /// изменение данных, а оркестровка на `&mut World` (снять задачи, уронить
    /// ношу, проложить маршруты, занять именной слот), и живёт она в
    /// `launch_at`. Система, повторившая бы её, стала бы **вторым** способом
    /// уйти в поле — то есть ровно тем, чего §12.64 велит не заводить. Поэтому
    /// правило зовёт ту же кнопку, что и игрок, и стоит там же, где стоял бы он:
    /// перед тиком.
    ///
    /// **Отряд уходит, только когда он готов целиком**: все на базе, никто не
    /// ранен, никто не спит и ни у кого бодрость не ниже порога усталости.
    /// `launch_node` принял бы и спящего (§12.51: отряд его подождёт), но
    /// правило повторяется каждый тик — и заявка, поданная над спящим, заняла бы
    /// узел на всё время его сна. Игрок в этом месте подождал бы сам, поэтому
    /// ждёт и правило.
    ///
    /// Ворот здесь нет ни одной: известность, репутацию, занятый слот и уже
    /// идущий заказ проверяет `launch_at` — второй экземпляр этих проверок
    /// однажды разошёлся бы с кнопкой (§12.24).
    ///
    /// Правило на снесённом гараже **убирает за собой само**: двери нет — нет и
    /// строки. Это та же оговорка, из-за которой §12.65 пришлось убирать заказ
    /// снятого порога: у быстрого выхода обязана быть уборка.
    fn run_auto_raids(&mut self) {
        self.settle_rules();
        let rules = self.rules_in_order();
        if rules.is_empty() {
            return;
        }
        for rule in rules {
            // Стола нет или отряд ещё в деле. Группа могла уйти и не по
            // правилу: тогда её дождутся.
            if !self.rule_seated(&rule) || self.rule_mission(&rule).is_some() {
                continue;
            }
            let plan = self.outfit_plan();
            let node = self.rule_node(&rule, &plan);
            // Собран целиком (§12.70): все дома, целы, не спят и не устали.
            // Приписанной вещи нет на базе (§12.270) или кто-то ведёт урок
            // (§12.346) — правило ждёт: оно решает без присмотра.
            if !node.fit || !node.undressed.is_empty() || !node.teaching.is_empty() {
                continue;
            }
            // Правило берётся за заказ, **только когда прогноз обещает полную
            // долю** (§12.117): справится ли отряд, считает `outcome`, а
            // недобор — это разовое решение игрока (§12.113).
            // Порог — полная доля, а не «не провал»: частичная добыча без
            // присмотра — тихая утечка каждый круг, и соглашаются на неё руками.
            if node.auto_fail || node.auto_share < 100 {
                continue;
            }
            // Место пусто (§12.546): правило ждёт, а не гоняет отряд впустую.
            if self.raid_is_dry(&node) {
                continue;
            }
            // Участок не назван (§12.198): обычный заказ идёт к себе домой, а
            // зачистка — на **самый запущенный очаг**.
            self.launch_rule(&rule, None);
        }
    }

    /// Сюжетный выход кота (§12.435): заказ с `auto` уходит сам — первый
    /// свободный и готовый кот по `id` берётся за него, как только может дойти
    /// до шлюза.
    ///
    /// Это **не правило игрока**, а поступок кота: починили шлюз — кот сам
    /// выглянул наружу. Поэтому ни тумблера, ни ворот технологии у него нет, а
    /// заказ обязан быть однократным: выполненный, он перестаёт существовать, и
    /// правило замолкает навсегда (сторож
    /// `the_shipped_ruleset_sends_out_only_harmless_one_off_outings`).
    ///
    /// Стоит в фасаде рядом с `run_auto_raids` по тому же доводу (§12.67):
    /// заявка — это `launch_at`, и второго способа уйти в поле нет. Ворота —
    /// все у `launch_at`: выход, свободный кот, готовность (спящего не будит,
    /// раненого не поднимает — правило просто ждёт), предел состава. Через
    /// `scavenge` не идёт, чтобы не писать журнал команд каждый тик: поступок
    /// кота выводится из мира, и при воспроизведении журнала случится сам.
    fn run_auto_outings(&mut self) {
        let defs: Vec<usize> = {
            let rules = self.world.resource::<MissionRules>();
            let raids = self.world.resource::<Raids>();
            rules
                .0
                .iter()
                .enumerate()
                .filter(|(d, r)| r.auto && !(r.once && raids.0.contains(d)))
                .map(|(d, _)| d)
                .collect()
        };
        for def in defs {
            if self.mission_of(def).is_some() {
                continue;
            }
            // Специалиста автоматика не уводит (§12.480): его роль на базе —
            // решение игрока, и снять её может только явный выбор.
            let hands: Vec<String> = self
                .free_cats()
                .into_iter()
                .filter(|id| {
                    self.unit_on_base(id)
                        .is_some_and(|e| !self.is_specialist(e))
                })
                .collect();
            for cat in hands {
                if self.launch_at(def, vec![cat], None, None, true) {
                    break;
                }
            }
        }
    }

    /// Прогноз исхода заказа для готовых лап узла: `(доля, провал)` (§12.117).
    ///
    /// Та же пара, что уже едет в штаб (`NodeSnap::shares`/`fails`), и тот же
    /// `outcome`, каким исход посчитается на возвращении (инвариант 14).
    pub(crate) fn auto_forecast(&mut self, x: i32, y: i32, def: usize) -> (i32, bool) {
        let (shares, fails) = self.node_outcomes(x, y);
        (
            shares.get(def).copied().unwrap_or(0),
            fails.get(def).copied().unwrap_or(true),
        )
    }

    /// Готов ли отряд узла уйти прямо сейчас: **все** на базе, целы и не спят.
    ///
    /// Состав здесь **не считается** — его длину сверит `launch_node`: «сколько
    /// нужно» знает заказ, а правило про заказ ничего не решает.
    ///
    /// «Все» — это половина запрета некомплекта у автовылазки (§12.70, §12.113);
    /// вторая половина — минимум вилки, который `run_auto_raids` спрашивает сам,
    /// потому что `launch_node` спрашивать перестал. Игрок,
    /// нажимая кнопку, соглашается на просевшую долю осознанно и разово: он
    /// видит цену в строке отряда до нажатия. Автомат принимал бы это решение за
    /// него на каждом круге и гонял бы полупустые отряды — то есть делал бы
    /// выбор, которого у него не просили. Ровно поэтому правило ждёт полного
    /// состава, хотя кнопка ждать перестала.
    pub(crate) fn squad_is_fit(&mut self, x: i32, y: i32) -> bool {
        let (x, y) = self.alias(x, y);
        !self.roster_of(x, y).is_empty() && self.unfit_of(x, y).is_empty()
    }

    /// Кто из состава не может надеть приписанное (§12.268), по `id` (§12.270).
    ///
    /// С §12.293 — по той же раздаче запаса, что «станет» и «нет на базе» в
    /// штабе (`outfit_plan`): кот, которому из свободного запаса (склад и пол
    /// минус бронь продажи и долг теме-вскрытию, плюс своя ноша) ничего не
    /// досталось. Кот, уже идущий за вещью (`Equipping`), в счёт не идёт — он её
    /// получит. Невыполнимую приписку (не понята, не умеет, слот держит личная
    /// вещь) раздача не считает вовсе, и ждать её правилу незачем.
    ///
    /// Держит только **правило автовылазки**: кнопка игрока решение принимает
    /// разово и видит голых котов в штабе, а правило гоняло бы их без
    /// комбинезонов на каждом круге.
    pub(crate) fn undressed_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        let crew = self.roster_of(x, y);
        let plan = self.outfit_plan();
        let mut q = self.world.query::<(&UnitId, Option<&Equipping>)>();
        let mut out: Vec<String> = q
            .iter(&self.world)
            .filter(|(id, going)| crew.contains(&id.0) && going.is_none())
            .filter(|(id, ..)| !plan.short_of(&id.0).is_empty())
            .map(|(id, ..)| id.0.clone())
            .collect();
        out.sort_unstable();
        out
    }

    /// Кто из отряда сейчас ведёт урок (§12.346), по `id`: учит класс за
    /// кафедрой или идёт к ней. Бойцы отряда и его радист — тот уходит со
    /// сбором за стол брифинга, то есть урок обрывается так же.
    ///
    /// Держит только **правило автовылазки**, как `undressed_of`: урок конечен
    /// («Учить» — один уровень, §12.269), и правило подождёт его конца, а не
    /// оборвёт посередине. Кнопка игрока не ждёт — это прямой приказ, и
    /// учителя снимает с кафедры `launch_at`, как с любой работы.
    pub(crate) fn teaching_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        let crew = self.roster_of(x, y);
        let mut q = self.world.query::<(&UnitId, Option<&Posted>, &Study)>();
        let mut out: Vec<String> = q
            .iter(&self.world)
            .filter(|(id, posted, study)| {
                study.teacher && (crew.contains(&id.0) || posted.is_some_and(|p| p.spot == (x, y)))
            })
            .map(|(id, ..)| id.0.clone())
            .collect();
        out.sort_unstable();
        out
    }

    /// Во сколько процентов ускорит дорогу радист этого отряда, когда сядет
    /// (§12.278, §12.285): тот же `duty_gain` и `road_boost`, что в поле. Сидит
    /// он уже — по своей рации; ещё нет — по лучшей на базе: какую он займёт,
    /// решит дорога, а обещать меньше, чем рация даст, незачем.
    pub(crate) fn operator_boost_at(&mut self, x: i32, y: i32) -> i32 {
        let (x, y) = self.alias(x, y);
        // Своего радиста нет — того дежурного, кого позовёт сбор (§12.468).
        if !self.has_operator((x, y)) {
            let Some(e) = self.on_call_pick() else {
                return 0;
            };
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let skills = self.world.resource::<SkillRules>();
            let sk = self.world.get::<Skills>(e);
            return road_boost(
                crate::relay::relay_cells(map, tiles)
                    .map(|r| crate::relay::duty_gain(tiles, map, skills, sk, r))
                    .max()
                    .unwrap_or(0),
            );
        }
        let mut q = self
            .world
            .query::<(&Posted, Option<&OnDuty>, Option<&Skills>, Option<&Away>)>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let skills = self.world.resource::<SkillRules>();
        let radios: Vec<(i32, i32)> = crate::relay::relay_cells(map, tiles).collect();
        let gain: i32 = q
            .iter(&self.world)
            .filter(|(p, _, _, away)| p.spot == (x, y) && away.is_none())
            .map(|(_, duty, sk, _)| match duty {
                // Сидит за рацией — по ней; за столом брифинга (§12.286) или ещё
                // не сел — по лучшей на базе.
                Some(d) if tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)) => {
                    crate::relay::duty_gain(tiles, map, skills, sk, d.spot)
                }
                _ => radios
                    .iter()
                    .map(|&r| crate::relay::duty_gain(tiles, map, skills, sk, r))
                    .max()
                    .unwrap_or(0),
            })
            .sum();
        road_boost(gain)
    }

    /// Сроки заказов для отряда этой рации с её радистом (§12.278).
    fn node_linked_spans(&mut self, x: i32, y: i32) -> Vec<i32> {
        let boost = self.operator_boost_at(x, y);
        let spans = self.node_spans(x, y);
        let (roads, _) = self.node_terms(x, y);
        // Вылазку без стола дежурный не ведёт (§12.468, §12.541) — и обещать ей
        // связь нельзя; свой радист группы ведёт и её. Условие то же, каким
        // заявка решает, что стола не нужно.
        let loose: Option<Vec<String>> = ((x, y) == NEARBY_AT).then(|| self.nearby_pick.clone());
        let lent = self.operator_lent_at(x, y);
        let rules = self.world.resource::<MissionRules>();
        spans
            .iter()
            .zip(roads.iter())
            .enumerate()
            .map(|(def, (&span, &road))| {
                let solo = rules.0.get(def).is_some_and(|rule| match &loose {
                    Some(units) => rule.free_may_go(units),
                    None => lent && !rule.needs_table(),
                });
                if solo {
                    span
                } else {
                    crate::missions::linked_span(road, span, boost)
                }
            })
            .collect()
    }

    /// Дежурный ли кот связист (§12.468): умеет «Связь», не выбрал игрок ему
    /// другую специализацию (§12.475: «без специализации» или «учёный»), не
    /// боец отряда и не привязанный радист. Одолженный — по-прежнему дежурный.
    /// Одно выражение на зов и на снимок.
    pub(crate) fn on_call(&self, cat: Entity) -> bool {
        crate::relay::may_operate(
            self.world.resource::<SkillRules>(),
            self.world.get::<Skills>(cat),
        ) && self
            .world
            .get::<Role>(cat)
            .is_none_or(|r| r.0 == Spec::Radio)
            && self.world.get::<Enlisted>(cat).is_none()
            && self.world.get::<Posted>(cat).is_none_or(|p| p.lent)
            // Кот отряда на автоповторе — боец (§12.525).
            && !self
                .world
                .get::<UnitId>(cat)
                .is_some_and(|id| self.world.resource::<AutoRaids>().has_unit(&id.0))
    }

    /// Специализация кота (§12.475): выбранная игроком (`Role`), а без выбора —
    /// по умолчанию: привязанный радист и умеющий «Связь» — радисты, боец
    /// отряда — без специализации.
    ///
    /// Умолчание действует, только когда «Связь» есть в рулсете: в синтетических
    /// схемах навыков нет, `may_operate` там правда у каждого, и умолчание
    /// сделало бы специалистами всех котов разом. Дежурный там по-прежнему
    /// каждый (`on_call`) — как до §12.475.
    pub(crate) fn role_of(&self, cat: Entity) -> Spec {
        if let Some(r) = self.world.get::<Role>(cat) {
            return r.0;
        }
        let rules = self.world.resource::<SkillRules>();
        if rules.index_of(crate::skills::SKILL_RELAY).is_none() {
            return Spec::Free;
        }
        if self.world.get::<Posted>(cat).is_some_and(|p| !p.lent) {
            return Spec::Radio;
        }
        if self.world.get::<Enlisted>(cat).is_some() {
            return Spec::Free;
        }
        if crate::relay::may_operate(rules, self.world.get::<Skills>(cat)) {
            Spec::Radio
        } else {
            Spec::Free
        }
    }

    /// Специалист остаётся на базе, пока игрок его не выбрал (§12.475,
    /// §12.480, §12.484): автоматика без отряда (автоосмотр) его не уводит, а
    /// отметка на вылазку и зачисление в отряд — уводят, и роль сохраняется.
    pub(crate) fn is_specialist(&self, cat: Entity) -> bool {
        self.role_of(cat) != Spec::Free
    }

    /// Специализации, которые есть в этом рулсете (§12.475): те, чей домен в
    /// нём заведён, по порядку `Spec::ALL`. Одно выражение на `meta.roles` и
    /// порядок `EntitySnap::role_gates`.
    pub(crate) fn offered_roles(&self) -> Vec<Spec> {
        let rules = self.world.resource::<SkillRules>();
        Spec::ALL
            .into_iter()
            .filter(|r| r.skill().is_some_and(|k| rules.index_of(k).is_some()))
            .collect()
    }

    /// Можно ли сейчас дать коту специализацию (§12.475): пустая строка —
    /// можно; `away` — в заявке или вне базы (состав ушедшего не переигрывают);
    /// `lent` — держит связь вылазке, которая уже идёт (§12.479); `unskilled` —
    /// не умеет её домен. Первые двое закрывают и «без специализации»: кот в
    /// деле вылазки роль не меняет. Одно выражение на команду и снимок
    /// (`EntitySnap::role_gates`, `role_lock`).
    pub(crate) fn role_gate(&self, cat: Entity, spec: Spec) -> &'static str {
        if self.world.get::<Squad>(cat).is_some() || self.world.get::<Away>(cat).is_some() {
            return "away";
        }
        // Радист, взятый вылазкой (одолженный) или сидящий за рацией своего
        // отряда в поле: смена роли сняла бы связь посреди дела (§12.479).
        if let Some(p) = self.world.get::<Posted>(cat)
            && !p.picked
            && (p.lent || self.world.get::<OnDuty>(cat).is_some())
        {
            return "lent";
        }
        if spec == Spec::Free {
            return "";
        }
        if !crate::roles::may_hold(
            self.world.resource::<SkillRules>(),
            self.world.get::<Skills>(cat),
            spec,
        ) {
            return "unskilled";
        }
        ""
    }

    /// Есть ли на базе рация, за которой дежурство что-то даёт: без неё
    /// дежурного не зовут — срывать кота с дела ради стула за столом незачем.
    pub(crate) fn useful_radio(&self) -> bool {
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        crate::relay::relay_cells(map, tiles).any(|(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
    }

    /// Сколько раций с толком свободно (§12.518): все, кроме обещанных тем, кто
    /// уже ведёт живую вылазку — на сборе или в поле.
    pub(crate) fn free_radios(&mut self) -> usize {
        let raids: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world).map(|m| m.key()).collect()
        };
        let claimed = {
            let mut q = self.world.query::<&Posted>();
            q.iter(&self.world)
                .filter(|p| raids.contains(&p.spot))
                .count()
        };
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        crate::relay::relay_cells(map, tiles)
            .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
            .count()
            .saturating_sub(claimed)
    }

    /// Дежурный связист, которого отряд позвал бы **сейчас** (§12.468):
    /// дежурный (`on_call`), на базе, без приписки и не в заявке, готовый идти
    /// тем же правилом, что боец (`ready_crew`: не ранен, не спит при «Беречь
    /// себя»); при равенстве — первый по `id` (инвариант 9). Подхвативший
    /// отряд в поле (§12.515) не годится: он ведёт его до возвращения
    /// (§12.518). И нет свободной рации — звать некого: сесть ему негде.
    ///
    /// **Одно выражение на зов и на прогноз** (инвариант 14): штаб обещает
    /// связь ровно того кота, которого позовёт заявка.
    pub(crate) fn on_call_pick(&mut self) -> Option<Entity> {
        if self.free_radios() == 0 {
            return None;
        }
        let cats: Vec<(Entity, String)> = {
            let mut q = self
                .world
                .query_filtered::<(Entity, &UnitId), (Without<Posted>, Without<Squad>, Without<Away>)>();
            q.iter(&self.world)
                .map(|(e, id)| (e, id.0.clone()))
                .collect()
        };
        // Прогноз по отмеченным (`crew_view`, §12.349, §12.364): кто идёт
        // бойцом, радистом не сядет — заявка даст ему `Squad` раньше зова, и
        // прогноз без этого среза обещал бы связь, которой не будет (§12.472).
        let going: Vec<String> = self
            .crew_view
            .as_ref()
            .map(|(_, units)| units.clone())
            .unwrap_or_default();
        let mut ids: Vec<String> = cats
            .into_iter()
            .filter(|&(e, _)| self.on_call(e))
            .map(|(_, id)| id)
            .filter(|id| !going.contains(id))
            .collect();
        ids.sort_unstable();
        self.ready_crew(&ids).first().map(|&(e, _)| e)
    }

    /// Есть ли у стола **свой** радист на базе (§12.468): привязанный или уже
    /// одолженный. Пленного не считаем — его не дождаться.
    fn has_operator(&mut self, node: (i32, i32)) -> bool {
        let mut q = self.world.query_filtered::<&Posted, Without<Away>>();
        q.iter(&self.world).any(|p| p.spot == node)
    }

    /// Одолжить отряду дежурного связиста, если своего нет (§12.468).
    ///
    /// Одолженный, который до ухода отряда уснул, ранен или ушёл из базы,
    /// приписку теряет: дежурного не ждут, а спящий держал бы сбор чужого
    /// отряда. Вместо него зовётся следующий свободный.
    fn lend_on_call(&mut self, node: (i32, i32)) {
        let lent: Vec<String> = {
            let mut q = self.world.query::<(&UnitId, &Posted)>();
            q.iter(&self.world)
                .filter(|(_, p)| p.lent && p.spot == node)
                .map(|(id, _)| id.0.clone())
                .collect()
        };
        let fit: Vec<Entity> = self.ready_crew(&lent).into_iter().map(|(e, _)| e).collect();
        let gone: Vec<Entity> = {
            let mut q = self.world.query::<(Entity, &Posted)>();
            q.iter(&self.world)
                .filter(|(e, p)| p.lent && p.spot == node && (p.picked || !fit.contains(e)))
                .map(|(e, _)| e)
                .collect()
        };
        for e in gone {
            self.drop_post(e);
        }
        if self.has_operator(node) {
            return;
        }
        if let Some(e) = self.on_call_pick() {
            self.world.entity_mut(e).insert(Posted {
                spot: node,
                lent: true,
                picked: false,
            });
        }
    }

    /// Снять приписку радиста вместе с дежурством и дорогой к рации.
    fn drop_post(&mut self, cat_e: Entity) {
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<Posted>();
        if on_duty {
            cat.remove::<(OnDuty, Path, Stride)>();
        }
    }

    /// **Автоподхват связи и смены радистов** (§12.515): свободный дежурный
    /// сам ведёт отряд, который идёт без связи.
    ///
    /// Приписка обычная (`Posted::lent`), но с отметкой (`picked`): новая
    /// вылазка её не снимает (§12.518), а снимают выбор игрока и бодрость ниже `PICK_UNTIL`. Работа на месте
    /// подхвата не прерывает (§12.516): отряд ведут до возвращения. Смена выходит сама: одолженный, ушедший
    /// спать, возвращается в пул, а отряд без связи подхватывает следующий.
    /// Двое на одном отряде не сидят никогда.
    ///
    /// Живёт в фасаде, рядом с зовом дежурного на сбор: кто дежурный, решает
    /// `on_call`, и второго экземпляра этого правила в системе быть не должно.
    fn pick_up_links(&mut self) {
        let pace = self.world.resource::<FieldRules>().step();
        let home = self.world.resource::<SiteRules>().1;
        // Живые вылазки: ключ, ушли ли, сколько ещё снаружи и сколько дороги.
        type Road = ((i32, i32), bool, Option<(i32, i32)>);
        let mut raids: Vec<Road> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .filter(|m| !m.solo)
                .map(|m| {
                    let road = crate::missions::time_ahead(m, pace, home);
                    (m.key(), m.gone, road)
                })
                .collect()
        };
        if raids.is_empty() {
            return;
        }
        // Сперва те, у кого дороги впереди больше; ничью решает ключ (§11).
        raids.sort_unstable_by_key(|&((x, y), _, road)| (-road.map_or(0, |(_, all)| all), y, x));

        // Одолженный, уснувший или раненый, пока отряд в поле, свободен от
        // него: выспится — подхватит снова, если отряд ещё без связи.
        // Привязанный игроком (`!lent`) вернётся сам, его лишь подменяют.
        let posts: Vec<(Entity, Posted, bool)> = {
            let mut q = self
                .world
                .query::<(Entity, &Posted, Has<Rest>, Has<Healing>, Has<Away>)>();
            q.iter(&self.world)
                .map(|(e, p, rest, ill, away)| (e, *p, !rest && !ill && !away))
                .collect()
        };
        let mut leads: Vec<(i32, i32)> = Vec::new();
        let mut picks: Vec<(Entity, (i32, i32))> = Vec::new();
        for (e, post, able) in posts {
            let Some(&(_, out, _)) = raids.iter().find(|(key, ..)| *key == post.spot) else {
                continue;
            };
            if post.picked {
                picks.push((e, post.spot));
            } else if able {
                leads.push(post.spot);
            } else if post.lent && out {
                self.drop_post(e);
            }
        }

        // Приписанные и одолженные садятся первыми, подхват — на оставшиеся
        // рации. Уступает он только радисту, которого приписал игрок:
        // дежурного без свободной рации не зовут вовсе (`free_radios`).
        let radios: Vec<(i32, i32)> = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            crate::relay::relay_cells(map, tiles)
                .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
                .collect()
        };
        let mut room = radios.len().saturating_sub(leads.len());
        let mut bare: Vec<((i32, i32), i32)> = Vec::new();
        for &(key, _, road) in &raids {
            let mine: Vec<Entity> = picks
                .iter()
                .filter(|(_, spot)| *spot == key)
                .map(|&(e, _)| e)
                .collect();
            let wanted = road.filter(|_| !leads.contains(&key));
            let mut held = false;
            for e in mine {
                let fit = self.on_call(e)
                    && self.world.get::<Rest>(e).is_none()
                    && self.world.get::<Healing>(e).is_none()
                    && crate::relay::has_reserve(
                        self.world.resource::<NeedRules>(),
                        self.world.get::<Energy>(e),
                        crate::relay::PICK_UNTIL,
                    );
                if wanted.is_some() && fit && !held && room > 0 {
                    held = true;
                    room -= 1;
                } else {
                    self.drop_post(e);
                }
            }
            if let Some((leg, _)) = wanted
                && !held
            {
                bare.push((key, leg));
            }
        }
        if bare.is_empty() || room == 0 {
            return;
        }

        let mut idle = self.idle_on_call();
        let mut seated = false;
        for (key, leg) in bare {
            if room == 0 {
                break;
            }
            let busy: Vec<(i32, i32)> = {
                let mut q = self.world.query::<&OnDuty>();
                q.iter(&self.world).map(|d| d.spot).collect()
            };
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            // Дойти он обязан раньше, чем отряд вернётся, иначе ходил зря.
            let Some(i) = idle.iter().position(|&(_, at)| {
                let reach = Reach::all(map, tiles, at);
                radios
                    .iter()
                    .filter(|r| !busy.contains(r))
                    .filter_map(|r| reach.dist_at(r.0, r.1))
                    .any(|d| d < leg)
            }) else {
                continue;
            };
            let (e, _) = idle.remove(i);
            // Дремлющий бредёт к лежанке — этот маршрут больше не нужен.
            self.release_task(e);
            self.world.entity_mut(e).insert(Posted {
                spot: key,
                lent: true,
                picked: true,
            });
            room -= 1;
            seated = true;
        }
        // Сажаем сразу, как `summon_operators`: раздатчики подвоза и стройки
        // стоят в цепочке раньше и увели бы его тем же тиком.
        if seated {
            let _ = self.world.run_system_once(crate::relay::assign_relay);
        }
    }

    /// Дежурные, которым сейчас нечем заняться, по `id` (§12.515): подхват
    /// никого не будит, не отрывает от дела, еды и учёбы и не перебивает приказ
    /// игрока. Голодного не берёт: из-за рации он за пайком не встанет.
    fn idle_on_call(&mut self) -> Vec<(Entity, (i32, i32))> {
        let hungry = self.world.resource::<FoodRules>().hungry;
        let cats: Vec<(String, Entity)> = {
            let mut q = self.world.query_filtered::<(
                Entity,
                &UnitId,
                Option<&Energy>,
                Option<&Fed>,
                Has<Order>,
                Has<Path>,
            ), (
                (
                    Without<Assignment>,
                    Without<Haul>,
                    Without<Rest>,
                    Without<Study>,
                    Without<Researching>,
                    Without<Crafting>,
                    Without<Equipping>,
                    Without<Eating>,
                    Without<Healing>,
                    Without<Treating>,
                ),
                (
                    Without<Squad>,
                    Without<OnDuty>,
                    Without<Away>,
                    Without<Posted>,
                    Without<Enrolled>,
                    Without<Carrying>,
                ),
            )>();
            let needs = self.world.resource::<NeedRules>();
            q.iter(&self.world)
                .filter(|(_, _, energy, fed, order, walks)| {
                    crate::relay::has_reserve(needs, *energy, crate::relay::PICK_FROM)
                        && fed.is_none_or(|f| f.0 > hungry)
                        && !(*order && *walks)
                })
                .map(|(e, id, ..)| (id.0.clone(), e))
                .collect()
        };
        let mut ids: Vec<String> = cats
            .into_iter()
            .filter(|&(_, e)| self.on_call(e))
            .map(|(id, _)| id)
            .collect();
        ids.sort_unstable();
        self.ready_crew(&ids)
    }

    /// Кто приписан радистом к этой рации (§12.278); пусто — никто.
    ///
    /// Своего нет — дежурный, которого позовёт сбор (§12.468), тем же
    /// `on_call_pick`; признак «не свой» — `operator_lent`.
    pub(crate) fn operator_of(&mut self, x: i32, y: i32) -> String {
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<(&UnitId, &Posted)>();
        let mut ids: Vec<String> = q
            .iter(&self.world)
            .filter(|(_, p)| p.spot == (x, y))
            .map(|(id, _)| id.0.clone())
            .collect();
        ids.sort_unstable();
        if let Some(id) = ids.into_iter().next() {
            return id;
        }
        if !self.has_operator((x, y))
            && let Some(e) = self.on_call_pick()
        {
            return self
                .world
                .get::<UnitId>(e)
                .map(|u| u.0.clone())
                .unwrap_or_default();
        }
        String::new()
    }

    /// Связь отряду даёт дежурный, а не привязанный радист (§12.468): уже
    /// одолженный или тот, кого позовёт сбор. Виду — чтобы назвать её не своей.
    pub(crate) fn operator_lent_at(&mut self, x: i32, y: i32) -> bool {
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<&Posted>();
        let own: Vec<bool> = q
            .iter(&self.world)
            .filter(|p| p.spot == (x, y))
            .map(|p| p.lent)
            .collect();
        if own.is_empty() {
            return self.on_call_pick().is_some();
        }
        own.iter().all(|&l| l)
    }

    /// Ускорение дороги у отряда этой рации прямо сейчас (§12.278): вклады
    /// дошедших дежурных **на этой клетке**, тем же `duty_gain` и `road_boost`,
    /// какими копит `run_missions` (инвариант 14).
    pub(crate) fn boost_at(&mut self, x: i32, y: i32) -> i32 {
        let (x, y) = self.alias(x, y);
        let mut q = self
            .world
            .query_filtered::<(&OnDuty, &Posted, Option<&Skills>), Without<Path>>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let skills = self.world.resource::<SkillRules>();
        road_boost(
            q.iter(&self.world)
                .filter(|(_, p, _)| p.spot == (x, y))
                .map(|(d, _, sk)| crate::relay::duty_gain(tiles, map, skills, sk, d.spot))
                .sum(),
        )
    }

    /// Кто держит связь прямо сейчас, по `id`: ключ вылазки, кот и вклад за тик
    /// (§12.515). Сидит за рацией, без маршрута; стул брифинга — не эфир
    /// (§12.286). Тот же признак и тот же `duty_gain`, по которым копит
    /// `run_missions` (инвариант 14).
    pub(crate) fn links(&mut self) -> Vec<((i32, i32), String, i32)> {
        let mut q = self
            .world
            .query_filtered::<(&OnDuty, &Posted, &UnitId, Option<&Skills>), Without<Path>>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let skills = self.world.resource::<SkillRules>();
        let mut out: Vec<((i32, i32), String, i32)> = q
            .iter(&self.world)
            .filter(|(d, ..)| tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)))
            .map(|(d, p, id, sk)| {
                let gain = crate::relay::duty_gain(tiles, map, skills, sk, d.spot);
                (p.spot, id.0.clone(), gain)
            })
            .collect();
        out.sort_unstable();
        out
    }

    /// Кто из состава держит сбор, по `id` и по алфавиту (§12.184).
    ///
    /// **То же выражение, что и ворота** (`squad_is_fit` считается по нему):
    /// панель обязана называть поимённо ровно тех, из-за кого кнопка погашена,
    /// а второй перечень «кто не готов» разошёлся бы с ней на первом же новом
    /// состоянии — та же болезнь, из-за которой исход считает одно место
    /// (инвариант 14). До §12.184 вид выводил его вычитанием `ready` из
    /// состава, и с прогнозом по всему составу такое вычитание даёт пусто.
    pub(crate) fn unfit_of(&mut self, x: i32, y: i32) -> Vec<String> {
        let (x, y) = self.alias(x, y);
        // «Пошарить рядом» (§12.349): держит кота то же, что не пускает
        // заявку, — `ready_crew` (не на базе, ранен, спит при «Беречь себя»).
        if let Some((at, ids)) = self.crew_view.clone()
            && at == (x, y)
        {
            let ready: Vec<String> = self
                .ready_crew(&ids)
                .into_iter()
                .filter_map(|(e, _)| self.world.get::<UnitId>(e).map(|u| u.0.clone()))
                .collect();
            return ids.into_iter().filter(|id| !ready.contains(id)).collect();
        }
        // Оставленный дома сбора не держит (§12.524).
        let going = self.roster_of(x, y);
        let hurt = self.world.resource::<HealthRules>().hurt;
        let tired = self.world.resource::<NeedRules>().tired;
        let mut q = self.world.query::<(
            &UnitId,
            &Enlisted,
            Option<&Away>,
            Option<&Health>,
            Option<&Rest>,
            Option<&Energy>,
        )>();
        let mut out: Vec<String> = q
            .iter(&self.world)
            .filter(|(id, spot, ..)| spot.spot == (x, y) && going.contains(&id.0))
            .filter(|(_, _, away, health, rest, energy)| {
                !(away.is_none()
                    && health.is_none_or(|h: &Health| h.0 > hurt)
                    && rest.is_none()
                    // Порога усталости может не быть вовсе (`NeedRules` пуст в
                    // синтетических схемах) — тогда бодрость никого не держит.
                    && energy.is_none_or(|e: &Energy| e.0 > tired))
            })
            .map(|(id, ..)| id.0.clone())
            .collect();
        // Радист отряда держит сбор тем же правилом (§12.278): спит, ранен или
        // устал — отряд без него не уйдёт. Пленного не ждут (`run_missions`).
        let mut ops = self.world.query::<(
            &UnitId,
            &Posted,
            Option<&Away>,
            Option<&Health>,
            Option<&Rest>,
            Option<&Energy>,
        )>();
        for (id, post, away, health, rest, energy) in ops.iter(&self.world) {
            if post.spot != (x, y) || away.is_some() {
                continue;
            }
            let fit = health.is_none_or(|h: &Health| h.0 > hurt)
                && rest.is_none()
                && energy.is_none_or(|e: &Energy| e.0 > tired);
            if !fit {
                out.push(id.0.clone());
            }
        }
        out.sort_unstable();
        out
    }

    /// Отменить заказ на рецепт `def`, освободить мастера и станок.
    ///
    /// Отменяют **по клетке** (§12.96). Довод тот же, по которому до §12.96
    /// отменяли по рецепту: порядок обхода ECS недетерминирован, а номер строки
    /// уедет под курсором, как только закроется соседний заказ. Но рецепт
    /// заказы больше не различает — их на него бывает несколько, — а ячейка
    /// различает полностью: двух заказов в одной не бывает.
    ///
    /// **Кнопка живёт в панели этой самой клетки** (§12.95): решение про заказ
    /// на конкретном станке принимают там, где написано, что за заказ и докуда
    /// он дошёл. §12.80 это не нарушает — он запрещает панели клетки решения,
    /// **чью цену она не может показать**, а тут цена написана строкой выше.
    ///
    /// Материал уже начатой штуки **не возвращается** — та же цена поспешной
    /// разметки, что у брошенной темы и у отменённого чертежа с завезённым ломом
    /// (§12.26). Неоплаченные штуки не стоили ничего и просто исчезают.
    ///
    /// **Заказ, который ведёт правило, этой командой не отменяется** (§12.65):
    /// правило завело бы его обратно тем же тиком, и отмена оказалась бы
    /// командой, которая ничего не делает. Отменяют такой заказ снятием порога
    /// (`set_stock(def, 0)`) — источник у разметки один, и отменять надо его.
    ///
    /// Вернёт false, если в этой клетке заказа нет или он не ручной.
    pub fn cancel_craft(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("cancel_craft {x} {y}"));
        let Some(order_e) = self.order_at(x, y) else {
            return false;
        };
        if self.world.get::<Craft>(order_e).is_some_and(|o| o.auto) {
            return false;
        }
        if let Some(cat_e) = self.world.get::<Craft>(order_e).and_then(|o| o.assignee) {
            self.world
                .entity_mut(cat_e)
                .remove::<(Crafting, Path, Stride)>();
        }
        // Привезённое на станок возвращается кучей на его клетку (§12.102,
        // §12.31): материал не исчезает никогда, а дальше его увозит обычная
        // уборка. До §12.102 возвращать было нечего — материал списывался со
        // склада, и отмена его молча сжигала.
        let spill = self
            .world
            .get::<Craft>(order_e)
            .map(|o| (o.cell, o.delivered.clone()))
            .unwrap_or_default();
        self.world.entity_mut(order_e).despawn();
        for (item, count) in spill.1 {
            if count > 0 {
                self.drop_stack(
                    spill.0.0,
                    spill.0.1,
                    item,
                    count,
                    Some(Place::Held(order_e)),
                );
            }
        }
        true
    }

    /// Заключить сделку с фракцией: купить или продать `count` штук предмета
    /// `item` (§12.44).
    ///
    /// **Курс фиксируется здесь и сейчас** и дальше живёт в самой сделке. Цена
    /// обязана быть видна до клика, а показать в панели одно и списать другое
    /// запрещает та же дисциплина, что и у прогноза вылазки (§12.23): курс
    /// считает `trade::quote`, и это единственное место, где он считается.
    ///
    /// **Покупка платится сразу и целиком**, а товар едет `lead` тиков — за это
    /// время расписание успеет уйти, и в том и смысл: решение принимается
    /// вперёд. **Продажа не платится вовсе**, пока коты не набьют контейнер:
    /// деньги приходят разом по отгрузке, и считает их `run_trade` (§12.68).
    ///
    /// Сделок идёт столько, сколько ячеек у постов (§12.68), и **отменить их
    /// нельзя** — команды для этого нет намеренно: иначе это бесплатный опцион.
    ///
    /// Отсюда же вторые ворота: **продать можно только то, что на складе есть**
    /// (§12.50). Слот торговли один и не отменяется, поэтому заявка на пять
    /// ломов при трёх занимала бы его навсегда — коты донесли бы три, сделка не
    /// закрылась бы никогда, и торговля кончилась бы на этом.
    ///
    /// Считается **склад, а не всё добро базы** (§12.69): учтённым база платит
    /// и торгует, неучтённое (пол, лапы, ячейки постов) годится только на
    /// стройку внутри базы. До §12.69 продажа брала откуда угодно — и у игрока
    /// появлялся третий смысл слова «есть», не выводимый из двух чисел в шапке.
    /// **Из складского вычитается забронированное** соседними сделками: с
    /// §12.68 постов много, и ворота, считающие каждую заявку в одиночку,
    /// пропускали бы продажу одного и того же лома с двух постов сразу.
    ///
    /// Вернёт false, если счётчик неположителен, свободной ячейки поста нет,
    /// фракция этим не торгует, на покупку не хватает денег или на продажу не
    /// хватает товара.
    pub fn trade(&mut self, faction: usize, item: usize, count: i32, buying: bool) -> bool {
        note(
            &mut self.world,
            format!("trade {faction} {item} {count} {buying}"),
        );
        if count <= 0 {
            return false;
        }
        // Сделок столько, сколько постов (§12.55), и с §12.68 счёт этот стал
        // местом: сделка занимает **ячейку** — от клика до вывоза. Отмены у
        // сделки по-прежнему нет (§12.44), но теперь занятый пост объясняет
        // себя сам и разгребается котами, а не только таймером.
        let Some(cell) = self.free_post_cell() else {
            return false;
        };
        // **В контейнер влезает столько, сколько влезает** (§12.90). Без этого
        // пост ограничивал бы число сделок, но не объём: одна заявка на пятьсот
        // штук проезжала бы через единственную ячейку, и второй пост терял
        // смысл — счётность §12.55 держалась бы только на терпении игрока,
        // который кликает по пять. Предел берётся у **той клетки**, которую
        // сделка займёт: посты бывают разные.
        let lot = self.lot_at(cell);
        if lot > 0 && count > lot {
            return false;
        }
        let Some(unit) = crate::trade::quote(
            self.world.resource::<FactionRules>(),
            self.world.resource::<Standing>(),
            faction,
            item,
            self.world.resource::<SimTime>().tick,
            buying,
        ) else {
            return false; // фракция этим предметом не торгует
        };
        // **Ворота на товар закрывают только покупку** (§12.150). Ассортимент —
        // это что продавец предлагает: дорос ли ты до этой вещи (известность) и
        // станут ли с тобой о ней говорить (репутация). Сдать ему лом можно
        // всегда — репутация умеет падать (§12.43), и ворота на продажу однажды
        // сломали бы уже поставленное правило автопродажи.
        if buying {
            let gates = crate::trade::offer_gates(
                self.world.resource::<FactionRules>(),
                self.world.resource::<Fame>(),
                self.world.resource::<Standing>(),
                faction,
                item,
            );
            match gates {
                Some(g) if g.unlocked && g.welcome => {}
                _ => return false,
            }
        }
        let lead = self
            .world
            .resource::<FactionRules>()
            .0
            .get(faction)
            .map_or(0, |f| f.lead);
        if buying {
            let total = unit * count;
            if self.world.resource::<Money>().0 < total {
                return false;
            }
            self.world.resource_mut::<Money>().0 -= total;
        } else {
            // **Продаётся учтённое — то же, чем платят** (§12.69): склад минус
            // бронь. Пол, лапы и ячейки постов сюда не входят: они годятся на
            // стройку внутри базы, но наружу база распоряжается только тем, что
            // убрано. Одно выражение на плату и на торговлю — и третьего смысла
            // слова «есть» у игрока больше нет.
            //
            // Форма брони здесь ровно одна и та же, что у платы (`booked`, со
            // скидкой на лапы): товар уезжает **со склада**, значит кот, взявший
            // его, склад уже уменьшил. Развилки `owed`/`booked`, на которой
            // ядро дважды ошиблось, для продажи больше не существует (§12.50).
            let reserved = self
                .booked_for_sale()
                .iter()
                .find(|&&(i, _)| i == item)
                .map_or(0, |&(_, n)| n);
            if self.in_storage(item) - reserved < count {
                return false; // на складе нечего продать — слот не занимаем
            }
        }
        self.world.spawn(Deal {
            faction,
            item,
            count,
            unit,
            buying,
            // У продажи таймер стоит на нуле до тех пор, пока контейнер не
            // набьют целиком: заводит его `run_trade` (§12.68).
            left: if buying { lead.max(1) } else { 0 },
            delivered: 0,
            cell,
        });
        true
    }

    /// Продавать этой фракции всё, что сверх `keep` штук предмета (§12.87).
    /// Ноль снимает правило.
    ///
    /// **Это правило, а не сделка** (§12.64): команда только пишет число, а
    /// заявки подаёт `run_auto_sales` — каждым тиком, пока есть излишек. Замыкает
    /// набор автоматики: «убирать сам», «беречь себя», порог производства
    /// (§12.65) и автовылазка (§12.67) уже были, а торговля до сих пор делалась
    /// руками на каждый мешок лома.
    ///
    /// **Правило на предмет только одно, а покупатель — его поле** (§12.88).
    /// Адресата называет игрок: «продать тому, кто даёт больше» ядру вычислить
    /// нетрудно — курс чистая функция тика (§12.44), — но такое правило
    /// обыгрывало бы игрока на его же расписании и торговало бы с той стороной,
    /// от которой он держится подальше (§12.43). А вот **двух правил на один
    /// предмет не бывает**: на паре «фракция + предмет» их выходило по два на
    /// лом, и излишек молча доставался первому по палитре. Поэтому команда
    /// перезаписывает правило предмета целиком, вместе с покупателем.
    ///
    /// Ноль — это «правила нет», а не «продавать всё до нуля», ровно как у
    /// порога производства. Второе выразить нечем намеренно: сделка не
    /// отменяется (§12.44), и база, продавшая себя в ноль, не откатывается.
    ///
    /// Вернёт false, если фракция этим предметом не торгует или число
    /// отрицательное. Занятые ячейки и пустой склад отказом **не** являются:
    /// правило ждёт излишка, как порог ждёт материала (§12.30).
    pub fn set_sale(&mut self, faction: usize, item: usize, keep: i32) -> bool {
        note(&mut self.world, format!("sale {faction} {item} {keep}"));
        if keep < 0 {
            return false;
        }
        // Ворота автоматики (§12.93); снятие (`keep == 0`) проходит всегда.
        if keep > 0
            && !self
                .world
                .resource::<AutoRules>()
                .sales_open(self.world.resource::<Techs>())
        {
            return false;
        }
        // Ворота ровно те же, по которым `quote` вернул бы `None`: чем фракция
        // не торгует, на то и порога нет — иначе правило молча не работало бы.
        if self
            .world
            .resource::<FactionRules>()
            .0
            .get(faction)
            .and_then(|rule| rule.price_of(item))
            .is_none()
        {
            return false;
        }
        self.world
            .resource_mut::<Selling>()
            .set(Surplus::Sell(faction), item, keep);
        true
    }

    /// Отдавать в разбор всё, что сверх `keep` штук предмета (§12.115). Ноль
    /// снимает правило.
    ///
    /// **Это второй адресат того же правила, а не второе правило** (§12.115):
    /// команда пишет в тот же слот, что и `set_sale`, поэтому «разбирать
    /// сверх N» стирает «продавать сверх K» вместе с покупателем — ровно как
    /// смена покупателя стирает прежнего (§12.88). Иначе два правила мерили бы
    /// один и тот же излишек одного склада, и предмет сверх обоих чисел
    /// доставался бы тому, кто раньше вызван в `Sim::tick`.
    ///
    /// Ворота — технология **производства** (§12.93), а не сбыта: разбор это
    /// заказ мастерской, и правило открывается тем же, чем порог у станка.
    ///
    /// Вернёт false, если предмет никакой рецепт не разбирает (зеркало ворот
    /// `set_sale`: чем сторона не торгует, на то и порога нет) или число
    /// отрицательное. Пустой склад и занятые станки отказом **не** являются:
    /// правило ждёт излишка, как порог ждёт материала (§12.30).
    pub fn set_salvage_rule(&mut self, item: usize, keep: i32) -> bool {
        note(&mut self.world, format!("salvage {item} {keep}"));
        if keep < 0 {
            return false;
        }
        // Ворота автоматики (§12.93); снятие (`keep == 0`) проходит всегда.
        if keep > 0
            && !self
                .world
                .resource::<AutoRules>()
                .crafting_open(self.world.resource::<Techs>())
        {
            return false;
        }
        if keep > 0 && self.salvage_recipe(item).is_none() {
            return false;
        }
        self.world
            .resource_mut::<Selling>()
            .set(Surplus::Salvage, item, keep);
        true
    }

    /// Рецепт, который разбирает этот предмет, — **первый по палитре**
    /// (§12.115).
    ///
    /// Разборов на один предмет бывает несколько (одну вещь можно раскроить
    /// по-разному), но правило у предмета одно, и выбирать рецепт правилу
    /// нечем: «какой выгоднее» — это решение игрока, а не арифметика (§12.43,
    /// §12.88). Поэтому берём первый и говорим об этом вслух: порядок записей
    /// в рулсете это контент, и автор ставит основной разбор первым. Руками
    /// заказать любой другой по-прежнему можно — правило заменяет клик, а не
    /// запрещает его.
    fn salvage_recipe(&self, item: usize) -> Option<usize> {
        self.world
            .resource::<CraftRules>()
            .0
            .iter()
            .position(|r| r.salvage && r.cost.iter().any(|&(i, per)| i == item && per > 0))
    }

    /// Избранное: поднять строку предмета наверх списка в окне «Склад»
    /// (§12.100).
    ///
    /// **Ворот нет вовсе**, и это не недосмотр: порядок строк — не механика.
    /// Закрепить можно и то, чем не торгует никто (аптечку под порогом
    /// производства), потому что избранное отвечает на «где эта строка», а не
    /// на «с кем по ней торгуют». За второе отвечает `set_ticker`, и вот у
    /// него сторона обязательна.
    pub fn set_favorite(&mut self, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("favorite {item} {on}"));
        self.world.resource_mut::<Favorites>().set(item, on);
        true
    }

    /// Скрыть строку предмета в окне «Ресурсы» или вернуть её (§12.418).
    ///
    /// Ворот нет по доводу избранного: это порядок и видимость строк, а не
    /// механика. Правила на скрытом предмете продолжают работать.
    pub fn set_hidden(&mut self, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("hide {item} {on}"));
        if item >= self.world.resource::<Seen>().0.len() {
            return false;
        }
        self.world.resource_mut::<Hidden>().set(item, on);
        true
    }

    /// Тикер: вынести предмет лентой на главный экран и назвать сторону, с
    /// которой по нему торгуют в один клик (§12.100).
    ///
    /// **Ворота одни, и те же, что у порога автопродажи** (§12.87): сторона
    /// обязана торговать этим предметом. Иначе в ленте встала бы строка с
    /// кнопками, которые фасад отклонит, — а молчащая кнопка читается как
    /// поломка (§12.53). Ворот автоматики (`AutoRules`) здесь нет: тикер не
    /// правило, он ничего не делает сам.
    ///
    /// Снятие (`on == false`) ворот не спрашивает — по тому же доводу, по
    /// которому их не спрашивает снятие правила (§12.93): запертая отмена
    /// оставила бы тикер несбрасываемым.
    pub fn set_ticker(&mut self, item: usize, faction: usize, on: bool) -> bool {
        note(&mut self.world, format!("ticker {item} {faction} {on}"));
        if !on {
            self.world
                .resource_mut::<Tickers>()
                .set(item, faction, false);
            return true;
        }
        if self
            .world
            .resource::<FactionRules>()
            .0
            .get(faction)
            .and_then(|rule| rule.price_of(item))
            .is_none()
        {
            return false;
        }
        self.world
            .resource_mut::<Tickers>()
            .set(item, faction, true);
        true
    }

    /// Правило автопродажи: повторить за игроком клик по кнопке «Продать»
    /// (§12.87, §12.88).
    ///
    /// **Стоит в фасаде, а не в цепочке систем**, и это второй случай после
    /// автовылазки (§12.67). Довод здесь свой и сильнее: у заявки на продажу
    /// трое ворот — свободная ячейка поста (`free_post_cell`), прайс фракции и
    /// складское за вычетом брони, — и все три уже посчитаны в `trade`. Система
    /// считала бы их второй раз, а разошедшийся счёт открыл бы сделку, которую
    /// **нечем закрыть**: отмены у сделки нет (§12.44), и ошибка правила стала
    /// бы вечно занятой ячейкой. Поэтому правило зовёт ту же кнопку, что и
    /// игрок, и стоит там же, где стоял бы он, — перед тиком.
    ///
    /// **Считает оно ровно одно — сколько лишнего, — и меряет это складом**
    /// (§12.91): `in_storage` минус `booked_for_sale`, то самое выражение,
    /// которым отвечает `trade`. Одно число, а не два: «сколько сверх порога» и
    /// «сколько можно выставить» здесь один и тот же вопрос.
    ///
    /// До §12.91 порог считал **всё добро базы** (кучи и лапы) по аналогии с
    /// порогом производства, и это была ошибка: правило меряло одним, а тратило
    /// другим. База с четырьмя сотнями на складе и тремя на полу считалась
    /// стоящей на семистах — и при пороге в пятьсот правило сливало склад до
    /// двухсот, оставляя базе то, чем она наружу распоряжаться не может
    /// (§12.69). Порог обязан меряться в той валюте, которой правило платит.
    ///
    /// С порогом производства это не расходится, а дополняет его: тот **кладёт**
    /// на базу (готовое ложится под ноги мастеру, и склад узнаёт о нём после
    /// уборки), а этот **снимает** со склада. Каждый меряет тот запас, который
    /// сам двигает.
    ///
    /// **Уборки за собой у правила нет** — и это единственное правило, у
    /// которого её нет вовсе (ср. §12.65, где снятый порог обязан убрать свой
    /// заказ). Причина та же, по которой правило живёт в фасаде: сделка
    /// необратима, снятое правило открытую сделку не отзывает, а закроет её
    /// обычная отгрузка.
    fn run_auto_sales(&mut self) {
        let rules = self.world.resource::<Selling>().0.clone();
        if rules.is_empty() {
            return;
        }
        // Правило на предмет одно (§12.88), поэтому спорить за излишек тут
        // некому — но порядок всё равно значим: два **разных** предмета делят
        // последнюю свободную ячейку поста, и решает это сортировка (§11).
        // Ячейки кончились — **продажи** дальше не подаём: `trade` отклонил бы
        // всех подряд, а трейс наполнился бы отказами (§12.45). Разборы при
        // этом идут своим чередом: у них не пост и не сделка, а заказ
        // мастерской, и выход из цикла глушил бы правило, которому поста не
        // надо вовсе, — на этом трофеи копились втрое сверх порога, пока
        // единственная ячейка стояла под продажей лома.
        let mut posts_full = false;
        for (item, dest, keep) in rules {
            // Разбор — второй адресат того же правила (§12.115), и уходит он
            // своей дорогой.
            if dest == Surplus::Salvage {
                self.run_auto_salvage(item, keep);
                continue;
            }
            let Surplus::Sell(faction) = dest else {
                continue;
            };
            if posts_full {
                continue;
            }
            let Some(cell) = self.free_post_cell() else {
                posts_full = true;
                continue;
            };
            // **Излишек считается по складу** (§12.91) — тем же выражением,
            // которым ответит `trade`: учтённое минус бронь соседних сделок.
            // Пол и лапы сюда не входят: наружу база отдаёт только убранное
            // (§12.69), и порог, считающий неубранное своим, сливал бы склад
            // ниже собственного числа.
            let booked = self
                .booked_for_sale()
                .iter()
                .find(|&&(i, _)| i == item)
                .map_or(0, |&(_, n)| n);
            let mut count = self.in_storage(item) - booked - keep;
            // **Правило грузит контейнер, а не вагон** (§12.90): больше, чем
            // влезает, `trade` не примет, а молча отклонённая заявка означала бы
            // правило, которое при большом излишке не работает вовсе. Остаток
            // подождёт свободной ячейки — своей или следующего поста, и это та
            // самая причина строить второй.
            let lot = self.lot_at(cell);
            if lot > 0 {
                count = count.min(lot);
            }
            if count <= 0 {
                continue; // на складе нет ничего сверх порога
            }
            self.trade(faction, item, count, false);
        }
    }

    /// Отдать излишек предмета в разбор (§12.115) — заводя обычный заказ той же
    /// кнопкой, которой его завёл бы игрок.
    ///
    /// Правило зовёт кнопку, а не системy, по доводу §12.87: у `start_craft`
    /// свои ворота (склад, свободная ячейка станка, срез по наличию §12.114d),
    /// и второй их экземпляр однажды завёл бы заказ, которого фасад не примет.
    ///
    /// **Порциями, как `plan_craft`** (§12.97): по одному заказу за тик, пятёрка
    /// или остаток. Один заказ на весь излишек занял бы один станок и сползался
    /// бы в одну ячейку, а порция расходится по свободным.
    ///
    /// **Разбор уступает шаблону снаряжения** (§12.115): комбинезон это ещё и
    /// вещь, за которой кот идёт сам (§12.29), и два автомата на один дефицит
    /// оставили бы отряд голым. Поэтому из излишка вычитается по штуке на
    /// каждого неодетого кота на базе — число, а не запрет: одетой базе разбор
    /// не мешает ничем.
    fn run_auto_salvage(&mut self, item: usize, keep: i32) {
        let Some(def) = self.salvage_recipe(item) else {
            return; // рецепт унесли из рулсета — правило молчит, а не падает
        };
        // Свободное считается **тем же выражением, что и ворота кнопки**
        // (§12.129): склад минус бронь продажи минус обещанное открытым
        // заказам. Голый склад врал бы дважды за одну ходку — материал уходит
        // из кучи только когда носильщик до неё дошёл, а шаг длится тики
        // (§12.140), — и правило заказывало бы поверх собственного заказа,
        // сливая запас ниже своего же порога.
        let free = self.craft_room(&[(item, 1)]);
        let surplus = free - keep - self.unequipped_need(item);
        if surplus <= 0 {
            return;
        }
        // Размеры те же, что у кнопки и у порога производства: правило
        // повторяет клик игрока, значит и порции у него те же (§12.97).
        let count = surplus.min(crate::crafting::RULE_BATCH);
        self.start_craft(def, count);
    }

    /// Сколько штук предмета база обязана придержать под приписки снаряжения
    /// (§12.115, §12.268): по одной на каждого кота **на базе**, кому вещь
    /// приписана, а надета ещё нет.
    ///
    /// Ушедших не считаем: они уже одеты или уже нет, и склад им сейчас не
    /// поможет (§12.22). Считается по `Gear`, то есть по надетому, — везомое к
    /// коту в счёт не идёт, и это осознанный перебор в пользу отряда: лишняя
    /// придержанная штука дешевле голого бойца.
    fn unequipped_need(&mut self, item: usize) -> i32 {
        let mut cats = self
            .world
            .query_filtered::<(&Outfit, Option<&Gear>), (With<UnitId>, Without<Away>)>();
        cats.iter(&self.world)
            .filter(|(outfit, gear)| outfit.0.contains(&item) && !gear.is_some_and(|g| g.has(item)))
            .count() as i32
    }

    /// Сколько открытые продажи ещё **должны** — по предметам, **без скидки на
    /// лапы** (§12.50).
    ///
    /// Половина брони, и половина осмысленная сама по себе: её спрашивает тот,
    /// кто считает добро базы **вместе с лапами**, — а это ровно шапка (§12.69),
    /// где груз под сделку числится учтённым. Скидка на лапы там засчитала бы
    /// носильщика дважды: раз как «есть на базе», раз как «уже не обещано». Тем
    /// и отличается от `booked_for_sale`: та отвечает на вопрос «сколько нельзя
    /// брать **из куч**», и лапы из неё вычтены потому, что из куч это уже
    /// взято. Порог автопродажи с §12.91 берёт вторую: он меряет склад.
    pub(crate) fn owed_for_sale(&mut self) -> Vec<(usize, i32)> {
        let mut deals = self.world.query::<&Deal>();
        let mut out: Vec<(usize, i32)> = Vec::new();
        for deal in deals.iter(&self.world).filter(|d| !d.buying) {
            let left = deal.count - deal.delivered;
            if left <= 0 {
                continue;
            }
            match out.iter_mut().find(|(item, _)| *item == deal.item) {
                Some((_, n)) => *n += left,
                None => out.push((deal.item, left)),
            }
        }
        out
    }

    /// Что забронировано под открытую продажу **в кучах** (§12.50). Один расчёт
    /// на всех, кто снимает предметы с базы, — здесь он собирается из мира.
    ///
    /// Это `owed_for_sale` минус то, что уже в лапах: из куч эти штуки взяты, и
    /// запирать их второй раз значило бы держать базе лишнее. Кто считает лапы
    /// наравне с кучами — берёт `owed_for_sale`, а не эту.
    pub(crate) fn booked_for_sale(&mut self) -> Vec<(usize, i32)> {
        let mut out = self.owed_for_sale();
        let mut paws = self.world.query::<(&Haul, &Carrying)>();
        let carried: Vec<(HaulTo, usize, i32)> = paws
            .iter(&self.world)
            .map(|(h, c)| (h.to, c.item, c.count))
            .collect();
        for (to, item, count) in carried {
            if !matches!(to, HaulTo::Sale(_)) {
                continue;
            }
            if let Some(slot) = out.iter_mut().find(|(i, _)| *i == item) {
                slot.1 -= count;
            }
        }
        out.retain(|&(_, n)| n > 0);
        out
    }

    /// Отправить кота `unit_id` учиться домену `skill_id`.
    ///
    /// **Обучение адресно** (§12.18) — как приказ «иди туда» и как заявка на
    /// вылазку: правило §12.16 «игрок размечает работу, исполнителя берёт
    /// симуляция» здесь не нарушается, а получает вторую границу. Обучение —
    /// не работа над базой, а решение о судьбе конкретного кота: это он
    /// перестанет строить на ближайшие пару сотен тиков.
    ///
    /// Команда снимает с кота текущую задачу и распускает его вылазку — ровно
    /// как приказ игрока (§12.23). Вернёт false, если кота нет, домену не
    /// учат, коту уже нечему учиться за партой или парты нет. Кота в поле с
    /// §12.343 не отклоняет, а **записывает в очередь**: сядет, вернувшись.
    ///
    /// **С §12.84 это ещё и приписка** (`Enrolled`), а не только разовая
    /// посадка: ученик, которого увели голод, сон или рана, возвращается за
    /// парту сам — сажает его обратно `assign_study`. До §12.84 он не
    /// возвращался никогда, и игрок узнавал об этом только по не растущему
    /// уровню. Сажать сразу здесь, а не ждать раздатчика, всё равно нужно:
    /// иначе свободный кот трогался бы с места на тик позже, чем нажали, — а
    /// заодно здесь же и отказ, когда все парты заняты (молчащая кнопка
    /// читается как сломанная, §12.53).
    /// Ворота обучения этого кота этому домену — одно выражение на фасад,
    /// снимок и кнопку «Учить» в «Личном деле» (инвариант 14).
    ///
    /// Пропавшего кота ворота называют ушедшим: учить его так же некому, а
    /// седьмого тега ради случая, которого в игре не бывает, заводить нечего.
    pub(crate) fn desk_gate_of(&mut self, unit_id: &str, skill: usize) -> Desk {
        let found = {
            let mut q = self
                .world
                .query::<(Entity, &UnitId, &Position, Option<&Away>)>();
            q.iter(&self.world)
                .find(|(_, id, ..)| id.0 == unit_id)
                .map(|(e, _, p, away)| (e, (p.x, p.y), away.is_some()))
        };
        let Some((cat_e, from, away)) = found else {
            return Desk::Away;
        };
        // Своя парта коту не помеха (§12.314): севший по правилу «Учить» жмёт,
        // чтобы учиться вперёд работы, и «все парты заняты» про его же парту
        // было бы враньём.
        let own = self
            .world
            .get::<Study>(cat_e)
            .filter(|s| !s.teacher)
            .map(|s| s.spot);
        let taken: Vec<(i32, i32)> = self
            .taken_desks()
            .into_iter()
            .filter(|&c| Some(c) != own)
            .collect();
        let reach = Reach::all(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            from,
        );
        let owners = self.owners();
        let lessons = self.lessons();
        desk_gate(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
            self.world.resource::<SkillRules>(),
            &reach,
            self.world.get::<Skills>(cat_e),
            self.world.get::<Stats>(cat_e),
            skill,
            away,
            &taken,
            &lessons,
        )
    }

    pub fn teach(&mut self, unit_id: &str, skill_id: &str) -> bool {
        note(&mut self.world, format!("teach {unit_id} {skill_id}"));
        // Индекс домена — это протокол, а не состояние мира: имени, которого
        // нет в палитре, ворота ответить не могут, потому что не про что.
        let Some(skill) = self.world.resource::<SkillRules>().index_of(skill_id) else {
            return false;
        };
        // Пять отказов подряд, которые тут стояли россыпью, живут теперь одним
        // выражением — тем же, каким кнопка в «Личном деле» называет причину
        // словом (инвариант 14).
        let spot = match self.desk_gate_of(unit_id, skill) {
            Desk::Open(spot) => spot,
            // Парты заняты или кот в поле (§12.325, §12.343): ставим запись,
            // сядет он сам, когда освободится парта или вернётся он.
            Desk::Taken | Desk::Away => return self.enqueue_study(unit_id, skill),
            _ => return false,
        };
        // Открытые ворота уже сказали, что кот на базе.
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        // Парта свободна, а учителю не прийти (§12.344) — та же очередь:
        // сядет, когда учитель освободится, а пока работает. Парта без
        // кафедры учит сама.
        let lectern = {
            let owners = self.owners();
            lectern_of(
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
                &owners,
                spot,
            )
        };
        if lectern.is_some() && self.tutor_of(cat_e, skill, lectern) != Tutor::Comes {
            return self.enqueue_study(unit_id, skill);
        }
        let from = self
            .world
            .get::<Position>(cat_e)
            .map_or((0, 0), |p| (p.x, p.y));

        self.release_task(cat_e);
        if let Some(mission_e) = self.world.get::<Squad>(cat_e).map(|s| s.0) {
            self.disband(mission_e);
        }
        // Старый приказ «иди туда» снимается: обучение — такое же адресное
        // распоряжение этим котом, и два противоречащих друг другу висеть не
        // должны. Иначе кот, доучившись, ушёл бы «доисполнять» забытый приказ.
        let path = find_path(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            from,
            spot,
        )
        .unwrap_or_default();
        self.world.entity_mut(cat_e).remove::<Order>().insert((
            Enrolled { skill },
            Study {
                skill,
                spot,
                teacher: false,
                auto: false,
            },
            Path { steps: path },
        ));
        true
    }

    /// Записать кота в очередь к партам (§12.325): свободной нет, но до них
    /// дойти можно. Ставится одна приписка (`Enrolled`) — без `Study`, без
    /// маршрута и **без снятия с дела**: запись это конфигурация, а не задача
    /// (инвариант 7), и пока парты заняты, кот работает как работал. Посадит
    /// его `assign_study`, когда парта освободится, — тем же путём, каким
    /// возвращает за парту ученика, которого увели сон или рана (§12.84).
    ///
    /// Сеанс **другого** домена, который кот сейчас сидит учеником, снимается:
    /// игрок сказал «учись этому», и `train_skills`, подняв кота по старому
    /// домену, снял бы вместе с ним и новую запись. Учителя не трогаем —
    /// отпустит класс, тогда и сядет.
    ///
    /// Записать можно и ушедшего (§12.343): `Study` с него снят на уходе, а
    /// `assign_study` посадит его, когда вернётся.
    fn enqueue_study(&mut self, unit_id: &str, skill: usize) -> bool {
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        let other_lesson = self
            .world
            .get::<Study>(cat_e)
            .is_some_and(|s| !s.teacher && s.skill != skill);
        let mut cat = self.world.entity_mut(cat_e);
        if other_lesson {
            cat.remove::<(Study, Path, Stride)>();
        }
        cat.insert(Enrolled { skill });
        true
    }

    /// Если в клетке парта и коту есть чему за ней научиться — записать его
    /// именно за эту парту (§12.85). Иначе `false`, и приказ идёт как обычно.
    ///
    /// Парта **именно эта**, а не ближайшая свободная, как у `teach`: игрок
    /// ткнул в клетку, и посадить его за другую значило бы ответить не на тот
    /// жест. Два кота за одной партой не сидят (§12.20).
    ///
    /// **Занята — садится за свободную парту того же объекта** (§12.287): у
    /// большой парты мест три, и выбранных котов игрок посылает одним кликом
    /// в одну клетку, — второму и третьему жест значит «за эту парту», а не
    /// «за эту клетку». Свободной в объекте нет — «иди туда» остаётся приказом.
    fn teach_at(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        let domains: Vec<usize> = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            tiles.teaches_of(map.tile_at(x, y)).to_vec()
        };
        if domains.is_empty() {
            return false;
        }
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        // Чему учиться (§12.290): парта учит нескольким доменам, а клик один.
        // Приписан кот к одному из них — ему и учится, иначе клик менял бы
        // решение, принятое в «Личном деле». Нет — первому по списку парты,
        // где парта ему ещё что-то даст; не даст ни в одном — приказ.
        let skill = {
            let enrolled = self.world.get::<Enrolled>(cat_e).map(|e| e.skill);
            let skills = self.world.get::<Skills>(cat_e);
            let stats = self.world.get::<Stats>(cat_e);
            let rules = self.world.resource::<SkillRules>();
            let gives = |k: usize| skills.map_or(0, |s| s.xp_of(k)) < desk_cap(rules, stats, k);
            match enrolled.filter(|k| domains.contains(k)) {
                Some(k) => k,
                None => match domains.iter().copied().find(|&k| gives(k)) {
                    Some(k) => k,
                    None => return false,
                },
            }
        };
        // Клик по своей же парте — как и раньше, просто приказ. А при поиске
        // соседней своя не в счёт, иначе кот пересел бы с неё на другую.
        let own = self.world.get::<Study>(cat_e).map(|s| s.spot);
        if own == Some((x, y)) {
            return false;
        }
        let taken: Vec<(i32, i32)> = self
            .taken_desks()
            .into_iter()
            .filter(|&c| Some(c) != own)
            .collect();
        // Кафедру держит учитель другого домена (§12.326): за этой партой
        // сейчас чужой урок, и клик остаётся приказом «иди туда».
        let lessons = self.lessons();
        let barred = {
            let owners = self.owners();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            lesson_bars(map, tiles, &owners, (x, y), skill, &lessons)
        };
        if barred {
            return false;
        }
        let (x, y) = if taken.contains(&(x, y)) {
            let owners = self.owners();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let free = seats_at(map, tiles, &owners, (x, y), TileRules::is_desk)
                .into_iter()
                .find(|&(sx, sy)| {
                    !taken.contains(&(sx, sy))
                        && tiles.teaches(map.tile_at(sx, sy), skill)
                        && owners.finished_at(sx, sy)
                });
            match free {
                Some(spot) => spot,
                None => return false,
            }
        } else {
            (x, y)
        };
        // Доучившемуся парта не поможет: приказ остаётся приказом, кот дойдёт и
        // займётся своими делами. Молчаливой записи, которая ничего не даёт,
        // тут быть не должно — причину игрок читает на кнопке (§12.84).
        let (xp, cap) = {
            let skills = self
                .world
                .get::<Skills>(cat_e)
                .map_or(0, |s| s.xp_of(skill));
            let stats = self.world.get::<Stats>(cat_e);
            let rules = self.world.resource::<SkillRules>();
            (skills, desk_cap(rules, stats, skill))
        };
        if xp >= cap {
            return false;
        }
        let id = unit_id.to_string();
        note(&mut self.world, format!("teach_at {id} {x} {y}"));

        let from = self
            .world
            .get::<Position>(cat_e)
            .map_or((0, 0), |p| (p.x, p.y));
        self.release_task(cat_e);
        if let Some(mission_e) = self.world.get::<Squad>(cat_e).map(|s| s.0) {
            self.disband(mission_e);
        }
        let path = find_path(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            from,
            (x, y),
        )
        .unwrap_or_default();
        self.world.entity_mut(cat_e).remove::<Order>().insert((
            Enrolled { skill },
            Study {
                skill,
                spot: (x, y),
                teacher: false,
                auto: false,
            },
            Path { steps: path },
        ));
        true
    }

    /// Снять кота с учёбы — и приписку, и текущую задачу (§12.84).
    ///
    /// Зеркало `unpost_relay`, и снимать задачу тут обязательно по той же
    /// причине: иначе кот досидел бы за партой до потолка, и игрок решил бы,
    /// что кнопка не сработала.
    ///
    /// **Приказ «иди туда» приписку не снимает** — как не снимает приписку к
    /// рации (§12.60). Один день он её снимал, и это было прямой поломкой:
    /// клетка парты — ровно то место, куда игрок кликает, чтобы отправить кота
    /// учиться, а клик по клетке это приказ. Кот доходил до парты и уходил
    /// работать, потому что тем же кликом учёбу и отменили. Отмена обязана быть
    /// названной кнопкой, а не побочным действием чего-то другого.
    ///
    /// Вернёт false, если кота нет или он ничему не приписан.
    pub fn unteach(&mut self, unit_id: &str) -> bool {
        note(&mut self.world, format!("unteach {unit_id}"));
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        if self.world.get::<Enrolled>(cat_e).is_none() {
            return false;
        }
        self.world
            .entity_mut(cat_e)
            .remove::<(Enrolled, Study, Path, Stride)>();
        true
    }

    /// Отметить или снять галочку «учиться в простое» (§12.314): кот `unit_id`
    /// учится домену `skill_id` за партой, когда ему больше нечем заняться.
    ///
    /// **Правило, а не запись**: сажает по нему `assign_self_study`, последним
    /// перед дремотой, и учителя берёт только свободного. Ворота — технология
    /// (`automation: study`, §12.93) и домен, которому учат за партой; снятие
    /// ворот не спрашивает. Снятая галочка снимает и идущий сеанс этого навыка:
    /// иначе кот досидел бы урок, и игрок решил бы, что клик не сработал.
    ///
    /// Вернёт false, если кота нет, домена нет, ворота закрыты или менять нечего.
    pub fn set_self_study(&mut self, unit_id: &str, skill_id: &str, on: bool) -> bool {
        note(
            &mut self.world,
            format!("set_self_study {unit_id} {skill_id} {on}"),
        );
        let Some(skill) = self.world.resource::<SkillRules>().index_of(skill_id) else {
            return false;
        };
        if on {
            let techs = self.world.resource::<Techs>();
            if !self.world.resource::<AutoRules>().study_open(techs)
                || self.world.resource::<SkillRules>().taught_cap(skill) <= 0
            {
                return false;
            }
        }
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        let mut own = self
            .world
            .get::<SelfStudy>(cat_e)
            .map(|s| s.0.clone())
            .unwrap_or_default();
        if own.contains(&skill) == on {
            return false;
        }
        if on {
            own.push(skill);
            own.sort_unstable();
        } else {
            own.retain(|&k| k != skill);
            let session = self
                .world
                .get::<Study>(cat_e)
                .is_some_and(|s| s.auto && !s.teacher && s.skill == skill);
            if session {
                self.world
                    .entity_mut(cat_e)
                    .remove::<(Study, Path, Stride)>();
            }
        }
        if own.is_empty() {
            self.world.entity_mut(cat_e).remove::<SelfStudy>();
        } else {
            self.world.entity_mut(cat_e).insert(SelfStudy(own));
        }
        true
    }

    /// Приписать коту вещь или снять приписку (§12.268): «этот кот носит
    /// комбинезон». Приписка — конфигурация, а не задача: за вещью кот сходит
    /// сам (`assign_equip`), а потерянную провалом или износом доберёт снова.
    ///
    /// **Снятие роняет надетое кучей под ноги** тем же вызовом — как заявка на
    /// вылазку роняет ношу (инвариант 8); дальше её увозит уборка. Личную вещь
    /// (§12.256) не снимает и не приписывает ничто: ворота одни на фасад и снимок
    /// (`gear::outfit_gate`).
    ///
    /// Вернёт false, если кота нет или ворота закрыты.
    pub fn set_outfit(&mut self, unit_id: &str, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("set_outfit {unit_id} {item} {on}"));
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        if item >= self.world.resource::<ItemRules>().0.len() {
            return false;
        }
        let gate = crate::gear::outfit_gate(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<Seen>(),
            self.world.resource::<SkillRules>(),
            item,
            on,
            self.world.get::<Away>(cat_e).is_some(),
            self.world.get::<Gear>(cat_e),
            self.world.get::<Skills>(cat_e),
        );
        if !gate.is_empty() {
            return false;
        }
        if !on {
            self.unoutfit(cat_e, item);
            return true;
        }
        // В слоте одна вещь (§12.293): новая приписка заменяет прежнюю — и
        // приписку, и надетое (оно ляжет под ноги). Отказывать было бы хуже:
        // игрок выбрал вещь в слот, и «сперва снимите старую» — второй клик
        // без второго решения.
        let rivals: Vec<usize> = {
            let items = self.world.resource::<ItemRules>();
            let outfit = self.world.get::<Outfit>(cat_e);
            let gear = self.world.get::<Gear>(cat_e);
            outfit
                .into_iter()
                .flat_map(|o| o.0.iter().copied())
                .chain(gear.into_iter().flat_map(|g| g.items()))
                .filter(|&i| items.same_slot(i, item))
                .collect()
        };
        for rival in rivals {
            self.unoutfit(cat_e, rival);
        }
        let mut outfit = self.world.get::<Outfit>(cat_e).cloned().unwrap_or_default();
        if !outfit.0.contains(&item) {
            outfit.0.push(item);
            self.world.entity_mut(cat_e).insert(outfit);
        }
        true
    }

    /// Положить в ячейку рюкзака (§12.499): `item` и сколько штук (не больше
    /// `pack` предмета). Отрицательный `item` или ноль штук — очистить ячейку.
    /// **Приписка, а не выдача**, как `set_outfit` (§12.268): за вещами кот
    /// сходит сам, потраченное в поле доберёт, вернувшись. Лишнее в рюкзаке —
    /// под ноги. Ворота — `gear::kit_gate`.
    pub fn set_kit(&mut self, unit_id: &str, slot: usize, item: i32, count: i32) -> bool {
        note(
            &mut self.world,
            format!("set_kit {unit_id} {slot} {item} {count}"),
        );
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        let slots = self.world.resource::<FieldRules>().pack;
        if slot >= slots {
            return false;
        }
        let on = item >= 0 && count > 0;
        let item = item.max(0) as usize;
        if on && item >= self.world.resource::<ItemRules>().0.len() {
            return false;
        }
        let gate = crate::gear::kit_gate(
            self.world.resource::<ItemRules>(),
            self.world.resource::<Techs>(),
            self.world.resource::<Seen>(),
            item,
            on,
            self.world.get::<Away>(cat_e).is_some(),
        );
        if !gate.is_empty() {
            return false;
        }
        let mut kit = self.world.get::<Kit>(cat_e).cloned().unwrap_or_default();
        kit.0.resize(slots, (0, 0));
        kit.0[slot] = match on {
            true => (
                item,
                count.min(self.world.resource::<ItemRules>().pack_of(item)),
            ),
            false => (0, 0),
        };
        // Идущий добирать рюкзак — переберёт заново по новой приписке.
        if self
            .world
            .get::<Equipping>(cat_e)
            .is_some_and(|j| j.pack > 0)
        {
            self.world
                .entity_mut(cat_e)
                .remove::<(Equipping, Path, Stride)>();
        }
        // Лишнее в рюкзаке — под ноги, со своим состоянием (§12.317).
        let extra: Vec<(usize, i32)> = self
            .world
            .get::<Pack>(cat_e)
            .map(|p| {
                p.0.iter()
                    .map(|&(i, n)| (i, n - kit.want(i)))
                    .filter(|&(_, n)| n > 0)
                    .collect()
            })
            .unwrap_or_default();
        if !extra.is_empty() {
            let mut pack = self.world.get::<Pack>(cat_e).cloned().unwrap_or_default();
            for &(i, n) in &extra {
                pack.take(i, n);
            }
            match pack.0.is_empty() {
                true => self.world.entity_mut(cat_e).remove::<Pack>(),
                false => self.world.entity_mut(cat_e).insert(pack),
            };
            let at = self.world.get::<Position>(cat_e).map(|p| (p.x, p.y));
            if let Some((x, y)) = at {
                for (i, n) in extra {
                    self.drop_stack(x, y, i, n, Some(Place::Packed(cat_e)));
                }
            }
        }
        match kit.0.iter().all(|&(_, n)| n <= 0) {
            true => self.world.entity_mut(cat_e).remove::<Kit>(),
            false => self.world.entity_mut(cat_e).insert(kit),
        };
        true
    }

    /// Снять приписку вещи (§12.268): идущий за ней больше не идёт, надетое —
    /// под ноги. Повторный вызов ничего не делает.
    fn unoutfit(&mut self, cat_e: Entity, item: usize) {
        let mut outfit = self.world.get::<Outfit>(cat_e).cloned().unwrap_or_default();
        outfit.0.retain(|&i| i != item);
        match outfit.0.is_empty() {
            true => self.world.entity_mut(cat_e).remove::<Outfit>(),
            false => self.world.entity_mut(cat_e).insert(outfit),
        };
        // Идущий за этой вещью — больше не идёт.
        if self
            .world
            .get::<Equipping>(cat_e)
            .is_some_and(|j| j.item == item)
        {
            self.world
                .entity_mut(cat_e)
                .remove::<(Equipping, Path, Stride)>();
        }
        // Надетое — под ноги.
        let worn = self.world.get::<Gear>(cat_e).map(|g| g.0.clone());
        if let Some(worn) = worn
            && worn.contains(&item)
        {
            let kept: Vec<usize> = worn.into_iter().filter(|&w| w != item).collect();
            match kept.is_empty() {
                true => self.world.entity_mut(cat_e).remove::<Gear>(),
                false => self.world.entity_mut(cat_e).insert(Gear(kept)),
            };
            let at = self.world.get::<Position>(cat_e).map(|p| (p.x, p.y));
            if let Some((x, y)) = at {
                // Снятая вещь ложится со своей прочностью (§12.317): это и
                // закрывает лазейку §12.268 «снять и надеть».
                self.drop_stack(x, y, item, 1, Some(Place::Worn(cat_e)));
            }
        }
    }

    /// Приписать кота к узлу связи (§12.60): пока идёт вылазка этого узла, он
    /// садится к рации и держит связь.
    ///
    /// **Приписка — конфигурация, а не задача.** Приписанный работает как все;
    /// на узел его сажает раздатчик, и только когда там нужна связь. Голод и сон
    /// снимают дежурство, но не приписку — кот вернётся сам. Разовая посадка
    /// повторила бы дыру парты: игрок кликнул, кот поел и больше не вернулся, а
    /// пропажу связи видно только просевшим бонусом на возвращении.
    ///
    /// **Узел держит одного связиста**, как парта и лежанка: новая приписка
    /// снимает прежнюю молча — и саму приписку, и текущее дежурство. Отказывать
    /// было бы хуже: кнопка молчала бы при занятом узле, а молчащая кнопка
    /// читается как сломанная (§12.53). Это зеркало правила «кот числится не
    /// более чем в одном отряде» (§12.61), только с другой стороны: там одна
    /// приписка на кота, здесь — одна на узел.
    ///
    /// С §12.76 сам по себе к рации никто не садится, поэтому «уступает» тут
    /// всегда такой же приписанный, а не самосевший.
    ///
    /// Вернёт false, если кота нет, он не на базе или в клетке не узел связи.
    pub fn post_relay(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("post_relay {unit_id} {x} {y}"));
        // Радист приписан к **отряду** (§12.285, §12.469), а рацию выберет
        // сам, свободную и ближайшую.
        let Some((x, y)) = self.squad_at(x, y, true) else {
            return false;
        };
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        // Допуск (§12.291) — до того, как прежний радист уступит место: отказ
        // не должен стоить отряду связи.
        if !crate::relay::may_operate(
            self.world.resource::<SkillRules>(),
            self.world.get::<Skills>(cat_e),
        ) {
            return false;
        }
        self.leave_rule(cat_e);
        // Прежний связист этого узла уступает: решение игрока свежее. Идущему к
        // рации снимаем и маршрут — иначе он дошагает до чужого места и встанет
        // там без дела, как это делает `unpost_relay`.
        let others: Vec<(Entity, bool, bool)> = {
            let mut q = self
                .world
                .query::<(Entity, Option<&OnDuty>, Option<&Posted>)>();
            q.iter(&self.world)
                .filter(|(e, _, post)| *e != cat_e && post.is_some_and(|p| p.spot == (x, y)))
                .map(|(e, duty, post)| (e, duty.is_some(), post.is_some_and(|p| p.lent)))
                .collect()
        };
        for (e, on_duty, lent) in others {
            let mut cat = self.world.entity_mut(e);
            cat.remove::<(Posted, OnDuty)>();
            if on_duty {
                cat.remove::<(Path, Stride)>();
            }
            // Уступивший рацию остаётся в отряде бойцом (§12.354); одолженный
            // дежурный (§12.468) в отряде не числился — он возвращается в пул.
            if !lent {
                self.back_to_squad(e, (x, y));
            }
        }
        // Радист и боец — роли взаимоисключающие (§12.278): радист остаётся
        // на базе, и числиться заодно в отряде, который уходит, ему нельзя.
        // Поданного в заявку не трогаем — состав ушедшего не переигрывают.
        if self.world.get::<Squad>(cat_e).is_some() {
            return false;
        }
        // Отряд уже в деле — радиста ему берут только из свободных: боец или
        // радист другого отряда перешёл бы сюда посреди чужой вылазки.
        let node_busy = !self.node_is_free(x, y);
        if node_busy
            && (self.world.get::<Enlisted>(cat_e).is_some()
                || self
                    .world
                    .get::<Posted>(cat_e)
                    .is_some_and(|p| p.spot != (x, y)))
        {
            return false;
        }
        // Привязанный — бронь своего стола (§12.468): в общий пул он не идёт
        // уже потому, что привязан (`on_call`). Выбранная игроком другая
        // специализация уступает радисту (§12.475): посадить за рацию — то же
        // решение, что назвать радистом.
        let chosen = self.world.get::<Role>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<Enlisted>().insert(Posted {
            spot: (x, y),
            lent: false,
            picked: false,
        });
        if chosen {
            cat.insert(Role(Spec::Radio));
        }
        true
    }

    /// Завести отряд кнопкой «Новый отряд» (§12.469): пустой, с номером по
    /// порядку. Постройки отряду не нужно. Вернёт ключ новым отряда.
    pub fn new_squad(&mut self) -> Vec<i32> {
        note(&mut self.world, String::from("new_squad"));
        let key = self.world.resource_mut::<Teams>().add(None);
        vec![key.0, key.1]
    }

    /// Отряд из отмеченных котов (§12.504): кнопка «+ Отряд» собирает его
    /// из свободных — пустой заготовки не заводит. В отряд идут коты на базе,
    /// не ушедшие и ни в каком отряде не числящиеся; прочие пропускаются молча.
    /// Ни одного годного — отряда нет и вернётся пустой ключ. Зачисление то же,
    /// что у `enlist`, но одной командой: в журнале команд это одно решение.
    pub fn new_squad_of(&mut self, units: Vec<String>) -> Vec<i32> {
        note(&mut self.world, format!("new_squad_of {}", units.join(" ")));
        let mut cats = Vec::new();
        for id in &units {
            let Some(e) = self.unit_on_base(id) else {
                continue;
            };
            let w = &self.world;
            if w.get::<Squad>(e).is_some() || w.get::<Enlisted>(e).is_some() || cats.contains(&e) {
                continue;
            }
            cats.push(e);
        }
        if cats.is_empty() {
            return Vec::new();
        }
        let key = self.world.resource_mut::<Teams>().add(None);
        for e in cats {
            self.enlist_cat(e, key);
        }
        vec![key.0, key.1]
    }

    /// Удалить отряд (§12.469): только дома. Его коты становятся свободными,
    /// свой радист — дежурным, правило снимается. Вернёт false, если отряда
    /// нет или он на вылазке.
    pub fn delete_squad(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("delete_squad {x} {y}"));
        let Some(key) = self.squad_at(x, y, false) else {
            return false;
        };
        if !self.node_is_free(key.0, key.1) {
            return false;
        }
        self.world
            .resource_mut::<Teams>()
            .list
            .retain(|t| Teams::key(t.serial) != key);
        self.drop_orphan_crews();
        // Отряд на автоповторе идёт дальше без этой группы (§12.525).
        self.settle_rules();
        true
    }

    /// Выбрать коту специализацию (§12.475): `""` — без специализации,
    /// `radio` — радист, `science` — учёный.
    ///
    /// Состав отряда роль не трогает (§12.484): отряд — выбор игрока, и он
    /// сильнее роли. Учёный и «без специализации» снимают
    /// привязку радиста к столу вместе с дежурством; одолженного дежурного с
    /// идущей вылазки не снимают — связь ей уже обещана, кот вернётся домой
    /// обычным путём (как прежнее «снять с дежурства», §12.468). Радист
    /// привязку сохраняет: привязанный и есть радист.
    ///
    /// Ворота — `role_gate`; «без специализации» ворот не имеет, как снятие
    /// правил (§12.93). Вернёт false, если кота нет, ключ чужой или ворота
    /// закрыты.
    pub fn set_role(&mut self, unit_id: &str, role: &str) -> bool {
        note(&mut self.world, format!("set_role {unit_id} {role}"));
        let Some(spec) = Spec::from_key(role) else {
            return false;
        };
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        if !self.role_gate(cat_e, spec).is_empty() {
            return false;
        }
        let pinned = self.world.get::<Posted>(cat_e).is_some_and(|p| !p.lent);
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        // Состав роль не трогает (§12.484): боец отряда с ролью остаётся
        // бойцом, а роль говорит, что он делает, когда его не выбрали.
        let mut cat = self.world.entity_mut(cat_e);
        if spec != Spec::Radio && pinned {
            cat.remove::<Posted>();
            if on_duty {
                cat.remove::<(OnDuty, Path, Stride)>();
            }
        }
        cat.insert(Role(spec));
        true
    }

    /// Снять приписку к узлу — и вместе с ней текущее дежурство (§12.60).
    ///
    /// Снимать дежурство обязательно: иначе связист досидит до конца вылазки, и
    /// игрок решит, что кнопка не сработала. Это единственное место, где отмена
    /// трогает мир, а не только конфигурацию.
    ///
    /// Во время вылазки отменять **можно**: связь считается за тик, накопленное
    /// уже накоплено, и бесплатного опциона тут нет — в отличие от сделки
    /// (§12.44) и отзыва ушедшего отряда.
    pub fn unpost_relay(&mut self, unit_id: &str) -> bool {
        note(&mut self.world, format!("unpost_relay {unit_id}"));
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        let Some((spot, lent)) = self.world.get::<Posted>(cat_e).map(|p| (p.spot, p.lent)) else {
            return false;
        };
        self.world
            .entity_mut(cat_e)
            .remove::<(Posted, OnDuty, Path, Stride)>();
        if !lent {
            self.back_to_squad(cat_e, spot);
        }
        true
    }

    /// Снятый радист остаётся в отряде бойцом (§12.354): радист — роль
    /// внутри отряда, и снятие роли не значит ухода из него. Стол снесли или
    /// кот уже подан в заявку — остаётся свободным.
    fn back_to_squad(&mut self, cat_e: Entity, spot: (i32, i32)) {
        if self.is_squad(spot) && self.world.get::<Squad>(cat_e).is_none() {
            self.world.entity_mut(cat_e).insert(Enlisted { spot });
        }
    }

    /// Зачислить кота в отряд гаража (§12.61, §12.152).
    ///
    /// Состав хранится на клетке и **переживает вылазку**: вернувшийся отряд
    /// остаётся отрядом, и второй раз его собирать не надо. Это конфигурация, а
    /// не задача, — как приписка связиста (§12.60): зачисленный работает как все,
    /// пока не подана заявка.
    ///
    /// Кот числится **не более чем в одном отряде**: зачисление ко второму
    /// гаражу снимает первое молча. Отказывать было бы хуже — игрок не видит,
    /// где кот числился раньше, и кнопка молчала бы без объяснения (§12.53).
    ///
    /// Вернёт false, если в клетке не гараж, кота нет на базе или он уже подан в
    /// заявку (`Squad`): состав вышедшего отряда не переигрывают — для этого
    /// есть отзыв (`cancel_mission`).
    pub fn enlist(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("enlist {unit_id} {x} {y}"));
        let Some((x, y)) = self.squad_at(x, y, true) else {
            return false;
        };
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        if self.world.get::<Squad>(cat_e).is_some() {
            return false;
        }
        self.enlist_cat(cat_e, (x, y));
        true
    }

    /// Свободный кот, которого зачислили в группу или посадили за рацию, из
    /// отряда на автоповторе выходит (§12.525): решение игрока свежее.
    fn leave_rule(&mut self, cat_e: Entity) {
        if let Some(id) = self.world.get::<UnitId>(cat_e).map(|u| u.0.clone()) {
            self.world.resource_mut::<AutoRaids>().drop_unit(&id);
        }
    }

    /// Зачислить кота в отряд по ключу — одно выражение на `enlist` и
    /// `new_squad_of`.
    fn enlist_cat(&mut self, cat_e: Entity, key: (i32, i32)) {
        self.leave_rule(cat_e);
        // Специалиста зачисляют тоже (§12.484): отряд — явный выбор игрока, и
        // он сильнее роли. Роль сохраняется: вычеркнутый снова специалист.
        // Боец не сидит у рации (§12.278): зачисление снимает приписку радиста
        // вместе с дежурством, как это делает `unpost_relay`.
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<Posted>();
        if on_duty {
            cat.remove::<(OnDuty, Path, Stride)>();
        }
        cat.insert(Enlisted { spot: key });
    }

    /// Вычеркнуть кота из отряда узла (§12.61).
    ///
    /// Мир это не трогает: `Enlisted` — конфигурация, задачи за ней нет, и
    /// вычёркивать посреди вылазки нечего (ушедшего держит `Squad`). Тем
    /// `dismiss` и отличается от `unpost_relay`, который обязан снять ещё и
    /// дежурство.
    ///
    /// Вернёт false, если кота нет или он ни в каком отряде не числился.
    pub fn dismiss(&mut self, unit_id: &str) -> bool {
        note(&mut self.world, format!("dismiss {unit_id}"));
        let found = {
            let mut q = self.world.query::<(Entity, &UnitId)>();
            q.iter(&self.world)
                .find(|(_, id)| id.0 == unit_id)
                .map(|(e, _)| e)
        };
        let Some(cat_e) = found else {
            return false;
        };
        // Радист тоже член отряда (§12.354): вычеркнутый уходит из отряда
        // целиком — и с рации, вместе с дежурством, как в `unpost_relay`.
        let enlisted = self.world.get::<Enlisted>(cat_e).is_some();
        let posted = self.world.get::<Posted>(cat_e).is_some();
        if !enlisted && !posted {
            return false;
        }
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<(Enlisted, Posted)>();
        if on_duty {
            cat.remove::<(OnDuty, Path, Stride)>();
        }
        true
    }

    /// Кот на базе по `id`: ушедших и пленных не берём — их тут нет (§12.40).
    /// Придёт ли к этому ученику учитель (§12.344) — `skills::tutor_for` над
    /// всем миром. `lectern` — кафедра, к которой зовут; `None` — любая, и
    /// тогда учащий за любой кафедрой считается занятым.
    pub(crate) fn tutor_of(
        &mut self,
        cat_e: Entity,
        skill: usize,
        lectern: Option<(i32, i32)>,
    ) -> Tutor {
        let studies: Vec<(Entity, (i32, i32), bool)> = {
            let mut q = self.world.query::<(Entity, &Study)>();
            q.iter(&self.world)
                .map(|(e, s)| (e, s.spot, s.teacher))
                .collect()
        };
        let teaching: Vec<(Entity, (i32, i32))> = studies
            .iter()
            .filter(|(.., teacher)| *teacher)
            .map(|&(e, spot, _)| (e, spot))
            .collect();
        let owners = self.owners();
        let learning = crate::skills::in_lesson(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            &owners,
            &studies,
        );
        let mut q = self
            .world
            .query::<(Entity, &UnitId, Option<&Skills>, crate::skills::TutorFlags)>();
        let world = &self.world;
        let xp = world.get::<Skills>(cat_e).map_or(0, |s| s.xp_of(skill));
        let cands = q.iter(world).filter_map(|(e, id, sk, flags)| {
            let at = teaching.iter().find(|(t, _)| *t == e).map(|(_, s)| *s);
            let gone = Gone::of(flags, at, learning.contains(&e), lectern);
            Some((e, id.0.as_str(), sk?, gone))
        });
        tutor_for(world.resource::<SkillRules>(), skill, cat_e, xp, cands)
    }

    pub(crate) fn unit_on_base(&mut self, unit_id: &str) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &UnitId, Option<&Away>)>();
        q.iter(&self.world)
            .find(|(_, id, away)| id.0 == unit_id && away.is_none())
            .map(|(e, ..)| e)
    }

    /// Мгновенно снести тайл вместе с чертежом, без участия котов.
    ///
    /// Ластик игрока ходит через `plan_demolish`; этот путь оставлен для тестов
    /// и отладки. Вернёт true при изменении.
    pub fn demolish(&mut self, x: i32, y: i32) -> bool {
        let mut changed = self.cancel_blueprint(x, y);
        if self.world.resource_mut::<BaseMap>().set(x, y, -1) {
            changed = true;
        }
        changed
    }

    /// Приказ коту `unit_id` идти в тайл (x, y). Отменяет его джоб постройки, если был.
    /// Приказ сохраняется, даже если путь пока не найден — маршрут будет
    /// перепроложен автоматически, как только карта изменится (см. `retry_orders`).
    /// Вернёт true, если приказ принят (цель проходима), false — если цель не тайл-пол
    /// или юнит не найден.
    ///
    /// **Клетка с ролью отвечает на приказ своей ролью** (§12.85): послать кота
    /// на парту и значит записать его учиться, отдельного шага для этого нет.
    /// Это и есть жест, которым игрок пользуется, — «кликнул кота, кликнул
    /// парту», — а «иди туда» на парте не значит ничего: кот постоит и уйдёт
    /// работать. Кнопка в тулбаре остаётся вторым путём для тех, кто не хочет
    /// искать клетку глазами.
    pub fn set_target(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        // Парта и рация разбираются до всего остального: это не приказ с
        // довеском, а другие команды, и `note` о них пишут они сами.
        if self.teach_at(unit_id, x, y) {
            return true;
        }
        note(&mut self.world, format!("move {unit_id} {x} {y}"));
        let mut found = None;
        {
            let mut q = self.world.query::<(Entity, &UnitId, &Position)>();
            for (e, id, p) in q.iter(&self.world) {
                if id.0 == unit_id {
                    found = Some((e, p.x, p.y));
                    break;
                }
            }
        }
        let Some((entity, sx, sy)) = found else {
            return false;
        };
        // Кота нет на базе — приказывать некому: его позиция это шлюз, с
        // которого он ушёл, а сам он вернётся туда же (§12.22).
        if self.world.get::<Away>(entity).is_some() {
            return false;
        }

        if !self
            .world
            .resource::<BaseMap>()
            .walkable(self.world.resource::<TileRules>(), x, y)
        {
            return false;
        }
        let map_version = self.world.resource::<BaseMap>().version;
        let path = find_path(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            (sx, sy),
            (x, y),
        );

        // Приказ забирает кота у любой задачи — стройки, переноса, учёбы
        // (§12.15, §12.20). Груз он при этом не бросает: донесёт, когда снова
        // возьмётся за доставку.
        //
        // **Кроме сна, пока включено «Беречь себя»** (§12.51): спящий досыпает
        // своё, а приказ ждёт его — `Order` остаётся висеть, и маршрут проложит
        // `retry_orders` тем же тиком, каким кот проснулся. Тот же выключатель,
        // что и у вылазки, и та же причина: сон — это состояние, а не пометка
        // игрока (§12.33). Выключенный — будит, как будил всегда.
        let asleep =
            self.world.resource::<AutoRest>().0 && self.world.get::<Rest>(entity).is_some();
        if !asleep {
            self.release_task(entity);
        }

        // А вылазку приказ **распускает целиком**: состав выбран поимённо,
        // заменить выбывшего некем, и отряд, который никогда не соберётся,
        // хуже честного роспуска (§12.23). Ушедшего это не касается — такого
        // кота нет в мире базы, и приказ ему отклонён выше.
        if let Some(mission_e) = self.world.get::<Squad>(entity).map(|s| s.0) {
            self.disband(mission_e);
        }

        // Приказ сохраняется даже без пути прямо сейчас — `retry_orders`
        // перепроложит маршрут при следующем изменении карты (например, после
        // постройки коридора, открывающего доступ к цели).
        // Отметку ставим только на неудаче: приказ с найденным маршрутом ещё
        // ничего не пробовал безуспешно, и если маршрут потом потеряется (сон,
        // рана, вылазка), `retry_orders` обязан проложить его заново тем же
        // тиком, не дожидаясь смены карты.
        self.world.entity_mut(entity).insert(Order {
            x,
            y,
            tried_version: path.is_none().then_some(map_version),
        });
        // Спящему маршрут не трогаем вовсе: `Path` при `Rest` значит «идёт к
        // лежанке» (§12.20), и выданный к цели он остановил бы сам сон, а
        // снятый — оставил бы кота стоять на полдороге. Приказ подхватит
        // `retry_orders`, как только `Rest` снимется.
        if asleep {
            return true;
        }
        match path {
            Some(p) => {
                self.world.entity_mut(entity).insert(Path { steps: p });
            }
            None => {
                self.world.entity_mut(entity).remove::<(Path, Stride)>();
            }
        }
        true
    }

    /// Приказ игрока с карты (§12.303): куча и ячейка отвечают действием с вещью,
    /// остальное — обычное «иди туда». Парта отвечает первой, как и в `set_target`.
    pub fn command_at(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        if self.teach_at(unit_id, x, y) {
            return true;
        }
        if let Some(done) = self.fix_order(unit_id, x, y) {
            return done;
        }
        if let Some(done) = self.clear_order(unit_id, x, y) {
            return done;
        }
        match self.hand_verb(unit_id, x, y) {
            Some(HandVerb::Refuse(_)) => false,
            Some(verb) => self.give_hand(unit_id, x, y, verb),
            None => self.set_target(unit_id, x, y),
        }
    }

    /// Что сделает приказ этому коту на этой клетке (§12.303), тегом: `take` ·
    /// `put` · `site` · `shop` или причина отказа `full` · `refuses` · `unneeded` ·
    /// `booked` · `unreachable` · `asleep`. Пустая строка — обычное «иди туда».
    /// Вид по тегу подбирает слово, а решает одно выражение на клик и панель.
    pub fn hand_tag(&mut self, unit_id: &str, x: i32, y: i32) -> String {
        // Шлюз — дверь в штаб (§12.349): свободного кота второй клик ведёт в
        // окрестности, кота из отряда — на его отряд. Решает вид:
        // команды в мир этот клик не шлёт.
        if let Some(tag) = self.gate_door(unit_id, x, y) {
            return tag.to_string();
        }
        // Руина отвечает работой над собой (§12.379): `examine` · `repair`.
        // Ремонт без материала на базе — отказ (§12.419): тем же `fix_why`,
        // что гасит кнопку «Починить».
        if let Some((_, examine)) = self.fix_target(x, y) {
            let why = self.fix_why(x, y);
            if !why.is_empty() {
                return why;
            }
            return if examine { "examine" } else { "repair" }.to_string();
        }
        // Завал отвечает разбором (§12.395): пойдёт именно этот кот.
        if self.rubble_at(x, y) {
            return "dismantle".to_string();
        }
        match self.hand_verb(unit_id, x, y) {
            None => "",
            Some(HandVerb::Take(..)) => "take",
            Some(HandVerb::Put(_)) => "put",
            Some(HandVerb::Site(..)) => "site",
            Some(HandVerb::Shop(..)) => "shop",
            Some(HandVerb::Refuse(why)) => why,
        }
        .to_string()
    }

    /// Чем шлюз отвечает коту (§12.349): `nearby` — свободный кот пойдёт
    /// шарить рядом (штаб откроется на окрестностях с ним отмеченным), `squad` — у кота
    /// свой отряд, и окно откроется на нём. `None` — клетка не шлюз, заказов в
    /// рулсете нет или кота нет на базе: тогда приказ обычный.
    fn gate_door(&mut self, unit_id: &str, x: i32, y: i32) -> Option<&'static str> {
        if self.world.resource::<MissionRules>().0.is_empty() {
            return None;
        }
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        if !self.world.resource::<TileRules>().is_gate(tile) {
            return None;
        }
        let mut q = self.world.query::<(Entity, &UnitId)>();
        let cat = q
            .iter(&self.world)
            .find(|(_, id)| id.0 == unit_id)
            .map(|(e, _)| e)?;
        if self.world.get::<Away>(cat).is_some() {
            return None;
        }
        if self.world.get::<Enlisted>(cat).is_some() {
            return Some("squad");
        }
        // Свободного ждут «Окрестности» штаба (§12.349): без стола он ходит
        // на любой заказ.
        Some("nearby")
    }

    fn hand_verb(&mut self, unit_id: &str, x: i32, y: i32) -> Option<HandVerb> {
        let mut cats = self.world.query::<(Entity, &UnitId, &Position)>();
        let (cat, from) = cats
            .iter(&self.world)
            .find(|(_, id, _)| id.0 == unit_id)
            .map(|(e, _, p)| (e, (p.x, p.y)))?;
        if self.world.get::<Away>(cat).is_some() {
            return None;
        }
        let load = self.world.get::<Carrying>(cat).map(|c| c.item);
        let verb = match load {
            Some(item) => self.hand_put(item, x, y)?,
            None => self.hand_take(x, y)?,
        };
        if matches!(verb, HandVerb::Refuse(_)) {
            return Some(verb);
        }
        if self.world.resource::<AutoRest>().0 && self.world.get::<Rest>(cat).is_some() {
            return Some(HandVerb::Refuse("asleep"));
        }
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let reach = Reach::all(map, rules, from);
        let spot = match verb {
            HandVerb::Site(..) | HandVerb::Shop(..) => {
                build_spot(map, rules, &reach, (x, y), map.tile_at(x, y), None, &[])
            }
            _ => work_spot(map, rules, &reach, (x, y), &[]),
        };
        let Some((spot, _)) = spot else {
            return Some(HandVerb::Refuse("unreachable"));
        };
        let steps = reach.path_to(spot.0, spot.1).unwrap_or_default();
        Some(match verb {
            HandVerb::Take(pile, _) => HandVerb::Take(pile, steps),
            HandVerb::Put(_) => HandVerb::Put(steps),
            HandVerb::Site(e, _) => HandVerb::Site(e, steps),
            HandVerb::Shop(e, _) => HandVerb::Shop(e, steps),
            refuse => refuse,
        })
    }

    /// Адресат груза на клетке: площадка и станок раньше склада — на клетке
    /// чертежа кот несёт материал чертежу (§12.303).
    fn hand_put(&mut self, item: usize, x: i32, y: i32) -> Option<HandVerb> {
        let mut sites = self.world.query::<(Entity, &Blueprint)>();
        let site = sites
            .iter(&self.world)
            .find(|(_, bp)| (bp.x, bp.y) == (x, y) && bp.tile >= 0)
            .map(|(e, bp)| {
                (
                    e,
                    need_has(
                        &missing(
                            self.world.resource::<TileRules>(),
                            self.world.resource::<BaseMap>(),
                            bp,
                        ),
                        item,
                    ),
                )
            });
        if let Some((e, needed)) = site {
            return Some(if needed {
                HandVerb::Site(e, Vec::new())
            } else {
                HandVerb::Refuse("unneeded")
            });
        }
        let mut crafts = self.world.query::<(Entity, &Craft)>();
        let shop = crafts
            .iter(&self.world)
            .find(|(_, c)| c.cell == (x, y))
            .map(|(e, c)| {
                let miss = craft_missing(self.world.resource::<CraftRules>(), c);
                (e, need_has(&miss, item))
            });
        if let Some((e, needed)) = shop {
            return Some(if needed {
                HandVerb::Shop(e, Vec::new())
            } else {
                HandVerb::Refuse("unneeded")
            });
        }
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        if rules.capacity_of(map.tile_at(x, y)) <= 0 {
            return None;
        }
        let tiered = rules.priority_of(map.tile_at(x, y)) > 0;
        if !self.world.resource::<Bins>().accepts(tiered, x, y, item) {
            return Some(HandVerb::Refuse("refuses"));
        }
        let mut stacks = self.world.query::<(&Position, &Stack)>();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let stock = stock_grid(
            map,
            stacks.iter(&self.world).map(|(p, s)| ((p.x, p.y), s.count)),
        );
        let bins = self.world.resource::<Bins>();
        Some(if free_space(map, rules, bins, &stock, (x, y), item) > 0 {
            HandVerb::Put(Vec::new())
        } else {
            HandVerb::Refuse("full")
        })
    }

    /// Куча, которую кот возьмёт с клетки: первая по палитре со свободным от
    /// брони запасом (§12.50, §12.303). Выбирать тип игрока не просим: лишний тип
    /// разберёт следующая ходка.
    fn hand_take(&mut self, x: i32, y: i32) -> Option<HandVerb> {
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let mut here: Vec<(usize, Entity)> = q
            .iter(&self.world)
            .filter(|(_, p, s)| (p.x, p.y) == (x, y) && s.count > 0)
            .map(|(e, _, s)| (s.item, e))
            .collect();
        here.sort_unstable_by_key(|&(item, e)| (item, e.index()));
        if here.is_empty() {
            return None;
        }
        let free: Vec<(usize, i32)> = {
            let mut piles = self.world.query::<&Stack>();
            let mut deals = self.world.query::<&Deal>();
            let mut paws = self.world.query::<(&Haul, &Carrying)>();
            here.iter()
                .map(|&(item, _)| {
                    let n = crate::trade::free_to_spend(
                        piles.iter(&self.world),
                        deals.iter(&self.world),
                        paws.iter(&self.world),
                        item,
                    );
                    (item, n)
                })
                .collect()
        };
        Some(
            here.iter()
                .find(|&&(item, _)| need_has(&free, item))
                .map_or(HandVerb::Refuse("booked"), |&(_, pile)| {
                    HandVerb::Take(pile, Vec::new())
                }),
        )
    }

    fn give_hand(&mut self, unit_id: &str, x: i32, y: i32, verb: HandVerb) -> bool {
        note(&mut self.world, format!("hand {unit_id} {x} {y}"));
        let mut cats = self.world.query::<(Entity, &UnitId)>();
        let Some(cat) = cats
            .iter(&self.world)
            .find(|(_, id)| id.0 == unit_id)
            .map(|(e, _)| e)
        else {
            return false;
        };
        let (to, steps) = match verb {
            HandVerb::Take(pile, steps) => (HaulTo::Hand(Some(pile), HAND_HOLD), steps),
            HandVerb::Put(steps) => (HaulTo::Put(x, y), steps),
            HandVerb::Site(e, steps) => (HaulTo::Site(e), steps),
            HandVerb::Shop(e, steps) => (HaulTo::Shop(e), steps),
            HandVerb::Refuse(_) => return false,
        };
        self.release_task(cat);
        if let Some(mission_e) = self.world.get::<Squad>(cat).map(|s| s.0) {
            self.disband(mission_e);
        }
        self.world
            .entity_mut(cat)
            .remove::<Order>()
            .insert((Haul { to, aim: None }, Path { steps }));
        true
    }

    /// Почему куча на клетке никуда не едет (§12.303): `untidy` — уборка
    /// выключена, `nostore` — склада нет, `noroom` — некуда положить этот тип,
    /// `waiting` — ждёт свободного кота. Пусто — лежит на своём месте.
    pub fn pile_why(&mut self, x: i32, y: i32) -> String {
        let mut q = self.world.query::<(&Position, &Stack, Option<&ToStore>)>();
        let all: Vec<((i32, i32), usize, i32, bool)> = q
            .iter(&self.world)
            .map(|(p, s, m)| ((p.x, p.y), s.item, s.count, m.is_some()))
            .collect();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let bins = self.world.resource::<Bins>();
        let stock = stock_grid(map, all.iter().map(|&(at, _, n, _)| (at, n)));
        let mut items: Vec<usize> = all
            .iter()
            .filter(|&&(at, ..)| at == (x, y))
            .map(|&(_, item, ..)| item)
            .collect();
        items.sort_unstable();
        items.dedup();
        let best = best_tiers(map, rules, bins, &stock, &items);
        let tile = map.tile_at(x, y);
        let tier = rules.priority_of(tile);
        for (item, top) in best {
            let misplaced = rules.capacity_of(tile) <= 0
                || !bins.accepts(tier > 0, x, y, item)
                || top.is_some_and(|t| t > tier);
            if !misplaced {
                continue;
            }
            let marked = all
                .iter()
                .any(|&(at, i, _, m)| at == (x, y) && i == item && m);
            let any_store = map.cells.iter().any(|&c| rules.capacity_of(c) > 0);
            // Выселенное из ящика (§12.402) уезжает и без места на складе: его
            // выносят на пол рядом.
            let evicted = tier > 0 && !bins.accepts(true, x, y, item);
            return if !marked && !self.tidies() && !bin_pulls(tier, top) {
                "untidy"
            } else if !any_store {
                "nostore"
            } else if top.is_none() && !evicted {
                "noroom"
            } else {
                "waiting"
            }
            .to_string();
        }
        String::new()
    }

    /// **Снесённый стол распускает свой состав** — приписки `Enlisted` и
    /// `Posted` к клетке, где места брифинга больше нет. Та же уборка, что у
    /// правила автовылазки на снесённом столе (`run_auto_raids`): иначе коты
    /// числились бы в отряде, которого нет, — ни в составе, ни среди свободных,
    /// то есть пропадали бы из штаба вовсе, а новый стол их не видел.
    ///
    /// Ушедших (`Squad`) не трогаем: вылазка держит свой стол сама (§12.22), и
    /// приписку снимет следующий тик после их возвращения.
    fn drop_orphan_crews(&mut self) {
        let nodes = self.squad_keys();
        let orphans: Vec<(Entity, bool, bool)> = {
            let mut q = self.world.query_filtered::<
                (Entity, Option<&Enlisted>, Option<&Posted>),
                (Without<Squad>, Or<(With<Enlisted>, With<Posted>)>),
            >();
            q.iter(&self.world)
                .map(|(e, en, po)| {
                    (
                        e,
                        en.is_some_and(|c| !nodes.contains(&c.spot)),
                        po.is_some_and(|c| !c.lent && !nodes.contains(&c.spot)),
                    )
                })
                .filter(|&(_, en, po)| en || po)
                .collect()
        };
        for (e, en, po) in orphans {
            let mut cat = self.world.entity_mut(e);
            if en {
                cat.remove::<Enlisted>();
            }
            if po {
                // Дежурство за приписку держалось — снимаем вместе с ней, как
                // `unpost_relay`; маршрут — только если он вёл к дежурству.
                if cat.contains::<OnDuty>() {
                    cat.remove::<(OnDuty, Path, Stride)>();
                }
                cat.remove::<Posted>();
            }
        }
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
        // Радист собирающегося отряда бросает дело (§12.286) — до цепочки,
        // чтобы его посадил `gather_squad` этого же тика, а не перехватил
        // раздатчик подвоза.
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
            // Вылазке без стола — только её же радист (§12.541).
            if !solo || self.has_operator(node) {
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

    /// База разведана (§12.422): выполнен заказ `outskirts.raided`. Пока нет,
    /// вид рисует её на карте штаба силуэтом «?» — первая вылазка («Осмотреть
    /// вход снаружи») иначе не меняла на карте ничего. Монотонно: журнал `Raids`.
    /// Руины, с которыми ничего нельзя сделать (§12.427): ремонт, цену которого
    /// база ещё не видела целиком (`unseen` и, с §12.428, `unknown`), — тем же
    /// `fix_why`, каким панель прячет и гасит «Починить». Индексы клеток
    /// row-major.
    pub(crate) fn ruins_mute(&mut self) -> Vec<u32> {
        let (w, h) = {
            let map = self.world.resource::<BaseMap>();
            (map.width, map.height)
        };
        let mut out = Vec::new();
        for y in 0..h {
            for x in 0..w {
                let tile = self.world.resource::<BaseMap>().tile_at(x, y);
                if self.world.resource::<TileRules>().repair_of(tile).is_some()
                    && matches!(self.fix_why(x, y).as_str(), "unseen" | "unknown")
                {
                    out.push((y * w + x) as u32);
                }
            }
        }
        out
    }

    /// Клетки, до которых сейчас не дотянется ни один кот на базе (§12.431):
    /// ни сама клетка, ни сосед с полом не достижимы тем же `Reach`, каким
    /// раздатчики ищут место работы (`work_spot`). Вид не пульсирует рамкой над
    /// такой руиной или «?» — приглашение звало бы туда, куда не дойти. Пустота
    /// в список не идёт. Индексы клеток row-major.
    pub(crate) fn cells_far(&mut self) -> Vec<u32> {
        let cats: Vec<(i32, i32)> = {
            let mut q = self
                .world
                .query_filtered::<&Position, (With<UnitId>, Without<Away>)>();
            q.iter(&self.world).map(|p| (p.x, p.y)).collect()
        };
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let (w, h) = (map.width, map.height);
        let mut reached = vec![false; (w * h) as usize];
        for at in cats {
            let reach = Reach::all(map, rules, at);
            for y in 0..h {
                for x in 0..w {
                    if reach.dist_at(x, y).is_some() {
                        reached[(y * w + x) as usize] = true;
                    }
                }
            }
        }
        let mut out = Vec::new();
        for y in 0..h {
            for x in 0..w {
                if !map.has_floor(x, y) {
                    continue;
                }
                let near = std::iter::once((x, y))
                    .chain(DIRS.iter().map(|(dx, dy)| (x + dx, y + dy)))
                    .any(|(cx, cy)| {
                        cx >= 0
                            && cy >= 0
                            && cx < w
                            && cy < h
                            && reached[(cy * w + cx) as usize]
                            && map.walkable(rules, cx, cy)
                    });
                if !near {
                    out.push((y * w + x) as u32);
                }
            }
        }
        out
    }

    /// Сторож (§12.462): тревоги для панели справа. Каждая — уже существующий
    /// отказ ядра тем же выражением, каким его считает работа (`watch.rs`).
    pub(crate) fn watch(&mut self) -> Vec<crate::snapshot::WatchSnap> {
        use crate::snapshot::WatchSnap;
        let mut out = Vec::new();

        // Склад полон: помеченное на склад, которому нигде нет места.
        let piles: Vec<((i32, i32), usize, i32, bool)> = {
            let mut q = self.world.query::<(&Position, &Stack, Option<&ToStore>)>();
            q.iter(&self.world)
                .map(|(p, s, mark)| ((p.x, p.y), s.item, s.count, mark.is_some()))
                .collect()
        };
        let short = crate::watch::store_short(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            self.world.resource::<Bins>(),
            &piles,
        );
        if short > 0 {
            out.push(WatchSnap {
                kind: "store_full".into(),
                count: short,
                units: Vec::new(),
                defs: Vec::new(),
            });
        }

        // Лежанки нет: свободной лежанки ни одной, а кто-то спит на полу или
        // устал и лечь ему некуда. Есть свободная — раздатчик уложит сам.
        let tired = self.world.resource::<NeedRules>().tired;
        let cats: Vec<(String, (i32, i32), i32, Option<Option<(i32, i32)>>)> = {
            let mut q = self.world.query_filtered::<
                (&UnitId, &Position, &Energy, Option<&Rest>),
                (Without<Away>, Without<Healing>),
            >();
            q.iter(&self.world)
                .map(|(id, p, e, r)| (id.0.clone(), (p.x, p.y), e.0, r.map(|r| r.spot)))
                .collect()
        };
        let lying: Vec<((i32, i32), Option<(i32, i32)>)> = cats
            .iter()
            .filter_map(|(_, pos, _, rest)| rest.map(|spot| (*pos, spot)))
            .collect();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        if crate::watch::free_beds(map, rules, &lying).is_empty() {
            let mut units: Vec<String> = cats
                .iter()
                .filter(|(_, pos, energy, rest)| match rest {
                    // Упал где стоял и не на лежанку.
                    Some(spot) => spot.is_none() && rules.rest_of(map.tile_at(pos.0, pos.1)) <= 0,
                    None => tired > 0 && *energy <= tired,
                })
                .map(|(id, ..)| id.clone())
                .collect();
            units.sort();
            if !units.is_empty() {
                let beds = map.cells.iter().any(|&t| rules.rest_of(t) > 0);
                out.push(WatchSnap {
                    kind: if beds { "beds_taken" } else { "no_bed" }.into(),
                    count: units.len() as i32,
                    units,
                    defs: Vec::new(),
                });
            }
        }
        // Лаборатории нет, а темы ждут (§12.462): тема готова ко всему, кроме
        // места, и лаборатория уже в палитре. Пока её нет в палитре, сторож
        // молчит — иначе он называл бы постройку, о которой игра ещё не
        // говорила (§12.126, §12.211).
        if !self.has_lab() {
            let lab_open = (0..self.world.resource::<TileRules>().0.len()).any(|t| {
                self.world.resource::<TileRules>().is_lab(t as i16) && self.tile_is_open(t)
            });
            if lab_open {
                let rules = self.world.resource::<ResearchRules>().0.clone();
                let mut topics: Vec<usize> = Vec::new();
                for (def, rule) in rules.iter().enumerate() {
                    if !self.world.resource::<Techs>().knows(&rule.id) && self.topic_awaits_lab(def)
                    {
                        topics.push(def);
                    }
                }
                if !topics.is_empty() {
                    out.push(WatchSnap {
                        kind: "no_lab".into(),
                        count: topics.len() as i32,
                        units: Vec::new(),
                        defs: topics,
                    });
                }
            }
        }
        out
    }

    /// Разбирали ли завал хоть раз (§12.449) — то, что едет в снимок.
    pub(crate) fn rubble_met(&self) -> bool {
        self.world.resource::<RubbleMet>().0
    }

    pub(crate) fn home_met(&self) -> bool {
        let id = &self.outskirts.raided;
        if id.is_empty() {
            return true;
        }
        self.missions
            .iter()
            .position(|m| &m.id == id)
            .is_none_or(|def| self.world.resource::<Raids>().0.contains(&def))
    }

    /// Выход открыт (§12.367): хоть один кот на базе может дойти до шлюза —
    /// тем же `nearest_exit`, каким заявка без стола выбирает дверь.
    pub(crate) fn exit_open(&mut self) -> bool {
        let cats: Vec<(i32, i32)> = {
            let mut q = self
                .world
                .query_filtered::<&Position, (With<UnitId>, Without<Away>)>();
            q.iter(&self.world).map(|p| (p.x, p.y)).collect()
        };
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        cats.into_iter()
            .any(|at| nearest_exit(map, tiles, at).is_some())
    }

    /// Привести котов-находок (§12.367): заказ, на котором кот ждёт, выполнен
    /// (журнал `Raids`) и отряд по нему вернулся — кот встаёт у первого шлюза,
    /// как новичок из найма. «Уже пришёл» спрашивается у самого кота в мире
    /// (инвариант 21), поэтому своего журнала и поля в снимке нет.
    fn spawn_found(&mut self) {
        // Схемы тестов (`sim_from`) правил находок не заводят — значит, их нет.
        let found = self
            .world
            .get_resource::<FoundRules>()
            .map(|f| f.0.clone())
            .unwrap_or_default();
        if found.is_empty() {
            return;
        }
        let mut came = false;
        for cat in found {
            if !self.world.resource::<Raids>().0.contains(&cat.mission) {
                continue;
            }
            let (here, out) = {
                let mut units = self.world.query::<&UnitId>();
                let here = units.iter(&self.world).any(|u| u.0 == cat.id);
                let mut missions = self.world.query::<&Mission>();
                let out = missions.iter(&self.world).any(|m| m.def == cat.mission);
                (here, out)
            };
            if here || out {
                continue;
            }
            let Some(gate) = self.exit_cells_of().into_iter().next() else {
                continue;
            };
            spawn_cat(
                &mut self.world,
                &cat.id,
                &cat.sprite,
                gate,
                &cat.perks,
                &[],
                &cat.stats,
                &cat.gear,
                None,
            );
            came = true;
        }
        if came {
            // Тем же путём, что найм: память базы и вещи — сразу.
            let _ = self.world.run_system_once(note_seen);
            crate::things::reconcile_world(&mut self.world);
        }
    }

    /// Снять с дела радистов, приписанных к собирающемуся отряду (§12.286).
    ///
    /// Брифинг ждал, пока радист освободится сам, но стройка и подвоз идут
    /// сплошняком, и свободного тика, в который `gather_squad` успел бы его
    /// посадить, не случалось — отряд стоял за столом бесконечно. Зовут его и
    /// заявка, и каждый тик сбора: радиста могли приписать уже после заявки,
    /// и сбор мог приехать из снимка. Неготового (спит, ранен) не трогаем по
    /// тем же доводам, что бойца; севшего — тоже: его стул держит `OnDuty`.
    ///
    /// **Идущего за приписанной вещью — тоже** (§12.296): бойца сбор одевает
    /// и на маршруте (§12.34), а радиста срывал. Сорванного `assign_equip`
    /// (он в цепочке раньше `gather_squad`) тем же тиком слал за вещью снова,
    /// и кот дрожал на месте — ни одет, ни за столом; а со стулом, выданным
    /// заявкой, уходил в поле голым. Поход короткий, брифинг его ждёт.
    ///
    /// **Идущего поесть — тоже** (§12.439), по тому же доводу: `assign_eat`
    /// стоит в цепочке ещё раньше и тем же тиком слал сорванного к пайку снова.
    /// Бойца сбор отпускает есть с §12.370, радиста — теперь тоже.
    ///
    /// **Одолженного дежурного снимают позже** (§12.519): за стол он не
    /// садится, и пока отряд собирается (бойцы могут и отсыпаться), он обещан
    /// вылазке, но работает как работал.
    fn summon_operators(&mut self, node: (i32, i32)) {
        self.lend_on_call(node);
        let on_air = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .any(|m| m.key() == node && m.calls_on_air())
        };
        let ops: Vec<String> = {
            let mut q = self.world.query_filtered::<(&Posted, &UnitId), (
                Without<OnDuty>,
                Without<Away>,
                Without<Equipping>,
                Without<Eating>,
            )>();
            q.iter(&self.world)
                .filter(|(p, _)| p.spot == node && (on_air || !p.lent))
                .map(|(_, id)| id.0.clone())
                .collect()
        };
        let ready = self.ready_crew(&ops);
        for &(cat_e, from) in &ready {
            self.release_task(cat_e);
            if let Some(load) = self.world.get::<Carrying>(cat_e) {
                let (item, count) = (load.item, load.count);
                self.drop_stack(from.0, from.1, item, count, Some(Place::Paws(cat_e)));
                self.world.entity_mut(cat_e).remove::<Carrying>();
            }
        }
        // Когда отряд уже выбрал дверь, к рации радиста ведёт `assign_relay`,
        // а он стоит в цепочке после подвоза и стройки — те перехватили бы
        // снятого тем же тиком. Прогоняем его сразу, как заявка `gather_squad`.
        if !ready.is_empty() {
            let _ = self.world.run_system_once(crate::relay::assign_relay);
        }
    }

    /// Рендерабельные сущности + чертежи (для PixiJS).
    pub fn snapshot(&mut self) -> Result<JsValue, JsValue> {
        let tick = self.world.resource::<SimTime>().tick;

        // Площадки сноса: `Busy` знает, что кот занят чертежом, но не тем, во что
        // тот обернётся, — а «строит» и «разбирает» игрок читает по-разному
        // (§12.41). Собирается до котов, потому что чертёж читают по `Assignment`.
        // Там же — клетка площадки: кот работает с соседней (инвариант 4), и
        // вид без неё не знает, куда кивает строитель и где сыпать искры.
        let sites: std::collections::HashMap<Entity, (i32, i32, bool)> = {
            let mut q = self.world.query::<(Entity, &Blueprint)>();
            q.iter(&self.world)
                .map(|(e, bp)| (e, (bp.x, bp.y, bp.tile < 0)))
                .collect()
        };

        // Палитра параметров живёт рядом с палитрой тайлов, а не в мире: у кота
        // лежат только значения, и длину списка задаёт рулсет (§12.42).
        let stat_count = self.stats.len();
        let mut entities = Vec::new();
        {
            // Задачи кота собраны вложенным кортежем: их ровно столько, сколько
            // берёт `Busy::of`, и растут они вместе — а плоский запрос упёрся бы
            // в предел арности `QueryData`.
            let mut q = self.world.query::<(
                &UnitId,
                &Renderable,
                &Position,
                Option<&Carrying>,
                Option<&Carry>,
                Option<&Skills>,
                Option<&Stats>,
                Option<&Perks>,
                Option<&Energy>,
                Option<&Fed>,
                Option<&Gear>,
                Option<&Health>,
                Option<&Captive>,
                Option<&Posted>,
                (
                    Option<&Order>,
                    Option<&Path>,
                    Option<&Assignment>,
                    Option<&Haul>,
                    Option<&Rest>,
                    Option<&Study>,
                    Option<&Researching>,
                    Option<&Crafting>,
                    Option<&Equipping>,
                    Option<&Eating>,
                    Option<&Healing>,
                    Option<&Treating>,
                    Option<&Squad>,
                    Option<&OnDuty>,
                    Option<&Away>,
                ),
            )>();
            // Зачисление в отряд узла спрашивается отдельным запросом, а не
            // шестнадцатым полем в кортеже: тот уже упёрся в предел арности
            // `QueryData` и потому собран вложенным.
            let crews: Vec<(String, (i32, i32))> = {
                let mut q = self.world.query::<(&UnitId, &Enlisted)>();
                q.iter(&self.world)
                    .map(|(id, e)| (id.0.clone(), e.spot))
                    .collect()
            };
            // Специализация (§12.475) и её ворота — теми же `role_of` и
            // `role_gate`, что у команды; ворота по порядку `meta.roles`.
            let roles: Vec<(String, Spec, &'static str, Vec<&'static str>)> = {
                let cats: Vec<(Entity, String)> = {
                    let mut q = self.world.query::<(Entity, &UnitId)>();
                    q.iter(&self.world)
                        .map(|(e, id)| (e, id.0.clone()))
                        .collect()
                };
                let offered = self.offered_roles();
                cats.into_iter()
                    .map(|(e, id)| {
                        let gates = offered.iter().map(|&r| self.role_gate(e, r)).collect();
                        (id, self.role_of(e), self.role_gate(e, Spec::Free), gates)
                    })
                    .collect()
            };
            // Дежурные связисты (§12.468) — тем же выражением, что и зов.
            let on_call: Vec<String> = {
                let cats: Vec<(Entity, String)> = {
                    let mut q = self.world.query::<(Entity, &UnitId)>();
                    q.iter(&self.world)
                        .map(|(e, id)| (e, id.0.clone()))
                        .collect()
                };
                cats.into_iter()
                    .filter(|&(e, _)| self.on_call(e))
                    .map(|(_, id)| id)
                    .collect()
            };
            // Шаг, который кот делает прямо сейчас (§12.140), — тем же отдельным
            // запросом и по той же причине: кортеж выше уже упёрся в предел
            // арности `QueryData`.
            let strides: Vec<(String, ((i32, i32), u8, u8))> = {
                let mut q = self.world.query::<(&UnitId, &Stride)>();
                q.iter(&self.world)
                    .map(|(id, s)| (id.0.clone(), (s.to, s.left, s.span)))
                    .collect()
            };
            // Приписка снаряжения (§12.268) — тем же отдельным запросом и по той
            // же причине, что и зачисление в отряд.
            let outfits: Vec<(String, Vec<usize>)> = {
                let mut q = self.world.query::<(&UnitId, &Outfit)>();
                q.iter(&self.world)
                    .map(|(id, o)| (id.0.clone(), o.0.clone()))
                    .collect()
            };
            // Кому что достанется из приписанного (§12.293): «нет на базе» и
            // «станет» считаются по раздаче запаса, а не по «есть ли хоть одна
            // куча» — иначе две штуки обещались бы четверым.
            let plan = self.outfit_plan();
            // Рюкзаки (§12.499): приписка, содержимое и что не добрать.
            let kits = self.kit_plan();
            let pack_slots = self.world.resource::<FieldRules>().pack;
            // Приписка к парте (§12.84) — тем же отдельным запросом и по той же
            // причине, что и зачисление в отряд.
            let enrolled: Vec<(String, usize)> = {
                let mut q = self.world.query::<(&UnitId, &Enrolled)>();
                q.iter(&self.world)
                    .map(|(id, e)| (id.0.clone(), e.skill))
                    .collect()
            };
            // Кого ждёт приписанный ученик (§12.344): учителю не прийти — тег
            // причины и имя. Тем же `tutor_for`, каким решают рассадка и
            // `teach`. Только для доменов, чьи парты учат с учителем: парта
            // без кафедры учит сама.
            let tutor_waits: Vec<(String, Tutor)> = {
                let owners = self.owners();
                let list: Vec<(String, Entity, usize, Option<(i32, i32)>)> = {
                    let mut q = self
                        .world
                        .query::<(Entity, &UnitId, &Enrolled, Option<&Study>)>();
                    let map = self.world.resource::<BaseMap>();
                    let tiles = self.world.resource::<TileRules>();
                    q.iter(&self.world)
                        .filter(|(.., en, _)| {
                            crate::skills::desk_cells(map, tiles, &owners, en.skill)
                                .any(|d| lectern_of(map, tiles, &owners, d).is_some())
                        })
                        .map(|(e, id, en, st)| {
                            let lectern = st
                                .filter(|s| !s.teacher)
                                .and_then(|s| lectern_of(map, tiles, &owners, s.spot));
                            (id.0.clone(), e, en.skill, lectern)
                        })
                        .collect()
                };
                list.into_iter()
                    .map(|(id, e, skill, lectern)| (id, self.tutor_of(e, skill, lectern)))
                    .collect()
            };
            // Галочки «учиться в простое» (§12.314) — тем же боковым запросом.
            let self_studies: Vec<(String, Vec<usize>)> = {
                let mut q = self.world.query::<(&UnitId, &SelfStudy)>();
                q.iter(&self.world)
                    .map(|(id, s)| (id.0.clone(), s.0.clone()))
                    .collect()
            };
            // Занятые парты — тем же боковым запросом: ворота обучения
            // спрашивают их у каждого кота, а `Study::spot` держит и ту клетку,
            // к которой ученик ещё только идёт (§12.20).
            let desks_taken: Vec<(i32, i32)> = {
                let mut q = self.world.query::<&Study>();
                q.iter(&self.world)
                    .filter(|s| !s.teacher)
                    .map(|s| s.spot)
                    .collect()
            };
            let lessons = self.lessons();
            // Кто сидит за партой без учителя (§12.258): причина простоя
            // словом (§12.53) — игрок приписал ученика сам и обязан видеть,
            // почему тот сидит без дела. Тем же `lectern_of` и тем же `tutor_cap`,
            // какими решает `study`.
            // Разметка по объектам: ею же ворота обучения отсекают
            // недостроенные парты (§12.282).
            let owners = self.owners();
            let (waiting, lonely): (Vec<String>, Vec<String>) = {
                let mut q = self
                    .world
                    .query::<(&UnitId, &Position, &Study, Option<&Path>, Option<&Skills>)>();
                let all: Vec<_> = q
                    .iter(&self.world)
                    .map(|(id, p, s, path, k)| {
                        let here = path.is_none() && (p.x, p.y) == s.spot;
                        let xp = k.map_or(0, |k| k.xp_of(s.skill));
                        (id.0.clone(), s.spot, s.skill, s.teacher, here, xp)
                    })
                    .collect();
                let map = self.world.resource::<BaseMap>();
                let tiles = self.world.resource::<TileRules>();
                let rules = self.world.resource::<SkillRules>();
                let waiting = all
                    .iter()
                    .filter(|(_, _, _, teacher, here, _)| !teacher && *here)
                    .filter(|(_, spot, skill, _, _, xp)| {
                        lectern_of(map, tiles, &owners, *spot).is_some_and(|at| {
                            !all.iter().any(|(_, t_spot, _, t, t_here, t_xp)| {
                                *t && *t_here
                                    && *t_spot == at
                                    && tutor_cap(rules, *skill, *t_xp) > *xp
                            })
                        })
                    })
                    .map(|(id, ..)| id.clone())
                    .collect();
                // Учитель на месте, а ученика за партой нет — ещё идёт, ушёл
                // поесть или спит (§12.258). Учить некого, и «учит» про него
                // было бы враньём: вид по этому слову качает кота у доски.
                let lonely = all
                    .iter()
                    .filter(|(_, _, _, teacher, here, _)| *teacher && *here)
                    .filter(|(_, t_spot, ..)| {
                        !all.iter().any(|(_, spot, _, t, here, _)| {
                            !*t && *here && lectern_of(map, tiles, &owners, *spot) == Some(*t_spot)
                        })
                    })
                    .map(|(id, ..)| id.clone())
                    .collect();
                (waiting, lonely)
            };
            // След последнего начисления опыта (§12.17) — тем же боковым
            // запросом и по той же причине арности.
            let trainings: Vec<(String, Trained)> = {
                let mut q = self.world.query::<(&UnitId, &Trained)>();
                q.iter(&self.world)
                    .map(|(id, t)| (id.0.clone(), *t))
                    .collect()
            };
            // Прочность надетого (§12.317) живёт на самих вещах: кот, предмет,
            // сколько выходов осталось.
            let worn_left: Vec<(String, usize, i32)> = {
                let mut q = self.world.query::<(&Thing, &Place, &Wear)>();
                q.iter(&self.world)
                    .filter_map(|(t, p, w)| match *p {
                        Place::Worn(cat) => self
                            .world
                            .get::<UnitId>(cat)
                            .map(|id| (id.0.clone(), t.item, w.0)),
                        _ => None,
                    })
                    .collect()
            };
            // Личное дело (§12.N) — тем же боковым запросом и по той же
            // причине арности.
            let records: Vec<(String, Record)> = {
                let mut q = self.world.query::<(&UnitId, &Record)>();
                q.iter(&self.world)
                    .map(|(id, r)| (id.0.clone(), r.clone()))
                    .collect()
            };
            let map = self.world.resource::<BaseMap>();
            let rules = self.world.resource::<SkillRules>();
            let tiles = self.world.resource::<TileRules>();
            let needs = self.world.resource::<NeedRules>();
            let food = self.world.resource::<FoodRules>();
            let hurts = self.world.resource::<HealthRules>();
            // Каков этот кот **в поле** (§12.71). Раньше это знал только узел, и
            // только про уже зачисленных (`NodeSnap::forces`), — про кота,
            // которого игрок ещё не взял, окно не знало ничего, и состав
            // подбирался перебором. Считается здесь, потому что это свойство
            // кота, а не узла: то же число объясняет карточку кота на карте.
            let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
            let items = self.world.resource::<ItemRules>();
            let techs = self.world.resource::<Techs>();
            let seen = self.world.resource::<Seen>();
            let stat_rules = self.world.resource::<StatRules>();
            // Рации базы — на вклад кандидата в радисты (§12.357): по лучшей,
            // как `operator_boost_at` у ещё не севшего.
            let radios: Vec<(i32, i32)> = crate::relay::relay_cells(map, tiles).collect();
            for (
                id,
                r,
                p,
                load,
                carry,
                skills,
                stats,
                perks,
                energy,
                fed,
                gear,
                health,
                captive,
                post,
                tasks,
            ) in q.iter(&self.world)
            {
                let (
                    order,
                    path,
                    assignment,
                    haul,
                    rest,
                    study,
                    researching,
                    crafting,
                    equipping,
                    eating,
                    healing,
                    treating,
                    squad,
                    duty,
                    away,
                ) = tasks;
                let outfit: Vec<usize> = outfits
                    .iter()
                    .find(|(who, _)| who == &id.0)
                    .map(|(_, o)| o.clone())
                    .unwrap_or_default();
                // Место для сна под лапами — то, из чего `Busy::of` соберёт
                // «дремлет», если задач у кота не нашлось (§12.52). Считается
                // здесь, потому что карта и правила тайлов в `Busy` не ходят.
                //
                // Полную бодрость сюда **не подмешиваем**, хотя `doze` на ней и
                // останавливается: кот на потолке теряет очко в `tire` и
                // добирает его обратно следующим тиком, так что подпись мигала
                // бы «дремлет / без дела» каждый кадр.
                let bed = tiles.rest_of(map.tile_at(p.x, p.y)) > 0;
                // Слагаемые силы в поле (§12.71): считаются здесь, чтобы сама
                // сила ниже сложилась **из них**, а не рядом с ними.
                let raid_skill = raid.map_or(0, |s| level_of(rules, skills, s));
                let gear_force = items.force_of_gear(gear);
                let busy = Busy::of(
                    order,
                    path,
                    assignment,
                    haul,
                    rest,
                    study,
                    researching,
                    crafting,
                    equipping,
                    eating,
                    healing,
                    treating,
                    squad,
                    duty,
                    away,
                    bed,
                );
                // Шаг ищется по `id` тем же перебором, что и отряд ниже: котов
                // на базе десяток, и словарь ради этого не заводится.
                let stride = strides
                    .iter()
                    .find(|(who, _)| *who == id.0)
                    .map(|(_, s)| *s);
                let trained = trainings
                    .iter()
                    .find(|(who, _)| *who == id.0)
                    .map(|(_, t)| *t);
                let record = records.iter().find(|(who, _)| *who == id.0).map(|(_, r)| r);
                // Обход карты от кота — **один на кота, а не на домен**: ворота
                // обучения спрашиваются по всей палитре навыков, а `Reach::all`
                // это два вектора на всю карту.
                let reach = Reach::all(map, tiles, (p.x, p.y));
                entities.push(EntitySnap {
                    id: id.0.clone(),
                    sprite: r.sprite.clone(),
                    x: p.x,
                    y: p.y,
                    stuck: is_stuck(map, tiles, p, busy),
                    away: away.is_some(),
                    // Пленный тоже `away` — на карте его нет. Но пропавший кот
                    // обязан быть объясним: «ушёл на вылазку» видно в панели
                    // миссии, а «остался там» — только здесь (§12.40).
                    captive: captive.is_some(),
                    held_at: captive.and_then(|c| c.site).map_or(-1, |s| s as i32),
                    // Куда уже послан (§12.86): панель клетки этим отличает
                    // «пойдут» от «уже идёт».
                    order_x: order.map_or(-1, |o| o.x),
                    order_y: order.map_or(-1, |o| o.y),
                    post_x: post.filter(|p| !p.picked).map_or(-1, |p| p.spot.0),
                    post_y: post.filter(|p| !p.picked).map_or(-1, |p| p.spot.1),
                    post_lent: post.is_some_and(|p| p.lent && !p.picked),
                    pick_x: post.filter(|p| p.picked).map_or(-1, |p| p.spot.0),
                    pick_y: post.filter(|p| p.picked).map_or(-1, |p| p.spot.1),
                    on_call: on_call.contains(&id.0),
                    role: roles
                        .iter()
                        .find(|(who, ..)| *who == id.0)
                        .map_or("", |(_, r, ..)| r.key()),
                    role_lock: roles
                        .iter()
                        .find(|(who, ..)| *who == id.0)
                        .map_or("", |(.., lock, _)| lock),
                    role_gates: roles
                        .iter()
                        .find(|(who, ..)| *who == id.0)
                        .map(|(.., g)| g.clone())
                        .unwrap_or_default(),
                    // В каком отряде числится (§12.61). Отдельно от дежурства:
                    // это разные решения игрока об одном и том же узле — «идёт
                    // отсюда» и «сидит здесь».
                    crew_x: crews
                        .iter()
                        .find(|(who, _)| *who == id.0)
                        .map_or(-1, |(_, s)| s.0),
                    crew_y: crews
                        .iter()
                        .find(|(who, _)| *who == id.0)
                        .map_or(-1, |(_, s)| s.1),
                    energy: energy.map_or(0, |e| e.0),
                    energy_max: needs.max,
                    energy_tired: needs.tired,
                    energy_critical: needs.critical,
                    fed: fed.map_or(0, |f| f.0),
                    fed_max: food.max,
                    // Порог голода уходит наружу вместе со шкалой: без него
                    // панель не отличит «наелся минуту назад» от «уже идёт
                    // есть», а второй экземпляр числа в JS однажды разойдётся
                    // с рулсетом (§12.26 — считает ядро, а не интерфейс).
                    fed_hungry: food.hungry,
                    health: health.map_or(0, |h| h.0),
                    health_max: hurts.max,
                    health_hurt: hurts.hurt,
                    // Чем занят — разобрано в `Busy` вместе с самой занятостью
                    // (§12.41); здесь чертёж только уточняется до сноса.
                    job: match busy.job {
                        "study" if !busy.moving && waiting.contains(&id.0) => "wait_teacher",
                        "teach" if !busy.moving && lonely.contains(&id.0) => "wait_pupil",
                        // Радист за столом брифинга (§12.286): `OnDuty` на стуле,
                        // а не у рации, — он слушает, а не держит связь.
                        "relay"
                            if duty.is_some_and(|d| {
                                !tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1))
                            }) =>
                        {
                            "brief"
                        }
                        "build"
                            if assignment.is_some_and(|a| sites.get(&a.0).is_some_and(|s| s.2)) =>
                        {
                            "demolish"
                        }
                        job => job,
                    },
                    // Клетка, над которой кот работает прямо сейчас: только
                    // дошедший, идущий ещё не стучит.
                    work_x: work_cell(assignment, &sites, busy.moving).0,
                    work_y: work_cell(assignment, &sites, busy.moving).1,
                    moving: busy.moving,
                    // Стоящий кот «идёт» в свою же клетку: нулевой `step_span`
                    // и есть признак, что рисовать нечего.
                    to_x: stride.map_or(p.x, |(to, _, _)| to.0),
                    to_y: stride.map_or(p.y, |(to, _, _)| to.1),
                    step_left: stride.map_or(0, |(_, left, _)| left),
                    step_span: stride.map_or(0, |(_, _, span)| span),
                    step_drag: stride.map_or(0, |(_, _, span)| crate::movement::step_drag(span)),
                    carrying: load.map_or(0, |c| c.count),
                    carrying_item: load.map_or(-1, |c| c.item as i32),
                    carry_max: carry.map_or(0, |c| c.0),
                    skills: (0..rules.0.len())
                        .map(|i| {
                            let xp = skills.map_or(0, |s| s.xp_of(i));
                            // Своя парта не занята — тем же правилом, что в
                            // `desk_gate_of` (инвариант 14).
                            let own = study.filter(|s| !s.teacher).map(|s| s.spot);
                            let taken: Vec<(i32, i32)> = desks_taken
                                .iter()
                                .copied()
                                .filter(|&c| Some(c) != own)
                                .collect();
                            SkillSnap {
                                level: rules.level(i, xp),
                                xp,
                                next: rules.next_threshold(i, xp),
                                cap: level_cap_of(rules, stats, i),
                                desk: desk_cap(rules, stats, i),
                                teach: desk_gate(
                                    map,
                                    tiles,
                                    &owners,
                                    rules,
                                    &reach,
                                    skills,
                                    stats,
                                    i,
                                    away.is_some(),
                                    &taken,
                                    &lessons,
                                )
                                .tag(),
                                self_study: self_studies
                                    .iter()
                                    .any(|(who, own)| who == &id.0 && own.contains(&i)),
                            }
                        })
                        .collect(),
                    perks: perks.map(|p| p.0.clone()).unwrap_or_default(),
                    // Врождённое: полоска опыта, упёршаяся в предел, объясняется
                    // только здесь — без этой строки игрок читает застрявший
                    // навык как поломку, а не как свойство кота (§12.42).
                    stats: (0..stat_count)
                        .map(|i| stats.map_or(0, |s| s.value_of(i)))
                        .collect(),
                    // Надетое видно в панели кота: снаряжение молча прибавляет
                    // отряду силы, и без этого игрок не свяжет пропавший со
                    // склада комбинезон с выросшим прогнозом вылазки (§12.29).
                    gear: gear.map(|g| g.items().collect()).unwrap_or_default(),
                    // Сколько выходов осталось каждой надетой вещи (§12.268),
                    // той же длины, что `gear`; ноль — не изнашивается.
                    gear_left: gear
                        .map(|g| {
                            g.items()
                                .map(|item| {
                                    worn_left
                                        .iter()
                                        .find(|(who, i, _)| *who == id.0 && *i == item)
                                        .map_or(0, |&(.., left)| left)
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                    // Приписка и ворота на каждую вещь палитры (§12.268): тег
                    // считает `gear::outfit_gate`, то же выражение, что у фасада.
                    outfit: outfit.clone(),
                    outfit_gates: (0..items.0.len())
                        .map(|i| {
                            let on = !outfit.contains(&i);
                            crate::gear::outfit_gate(
                                items,
                                techs,
                                seen,
                                rules,
                                i,
                                on,
                                away.is_some(),
                                gear,
                                skills,
                            )
                            .to_string()
                        })
                        .collect(),
                    outfit_short: plan.short_of(&id.0).to_vec(),
                    kit: kits
                        .iter()
                        .find(|k| k.0 == id.0)
                        .map(|k| k.1.clone())
                        .unwrap_or_else(|| vec![(-1, 0); pack_slots]),
                    pack: kits
                        .iter()
                        .find(|k| k.0 == id.0)
                        .map(|k| k.2.clone())
                        .unwrap_or_default(),
                    kit_short: kits
                        .iter()
                        .find(|k| k.0 == id.0)
                        .map(|k| k.3.clone())
                        .unwrap_or_default(),
                    kit_gates: (0..items.0.len())
                        .map(|i| {
                            crate::gear::kit_gate(items, techs, seen, i, true, away.is_some())
                                .to_string()
                        })
                        .collect(),
                    // Приписка, а не задача: `study` в `job` уже есть, но он
                    // молчит про кота, которого увёл сон (§12.84).
                    study: enrolled
                        .iter()
                        .find(|(who, _)| who == &id.0)
                        .map_or(-1, |(_, skill)| *skill as i32),
                    lesson: study.map_or(-1, |s| s.skill as i32),
                    tutor_wait: match tutor_waits.iter().find(|(who, _)| who == &id.0) {
                        Some((_, Tutor::Nobody)) => "none",
                        Some((_, Tutor::Gone(_, gone))) => gone.tag(),
                        _ => "",
                    },
                    tutor_name: match tutor_waits.iter().find(|(who, _)| who == &id.0) {
                        Some((_, Tutor::Gone(name, _))) => name.clone(),
                        _ => String::new(),
                    },
                    // Какой домен растёт и растёт ли сейчас (§12.17): панель
                    // кота показывает один навык, и выбирает его ядро.
                    training: trained.map_or(-1, |t| t.skill as i32),
                    training_now: trained.is_some_and(|t| t.at == tick),
                    // Личное дело (§12.N). Дела может не быть вовсе — так живут
                    // коты из ASCII-схем, собранные мимо `spawn_cat`.
                    joined: record.map_or(0, |r| r.joined),
                    raids_done: record
                        .map(|r| {
                            r.raids
                                .iter()
                                .map(|&(def, count)| TallySnap { def, count })
                                .collect()
                        })
                        .unwrap_or_default(),
                    wounds: record.map_or(0, |r| r.wounds),
                    captures: record.map_or(0, |r| r.captures),
                    schooled: record.map(|r| r.schooled.clone()).unwrap_or_default(),
                    // Тем же выражением, каким сила отряда сложится на уходе
                    // (§12.23, инвариант 14): сам кот стоит единицу, уровень
                    // «Вылазки» — сверху, надетое — ещё сверху. Складывать их
                    // в JS значило бы завести второй экземпляр правила силы,
                    // поэтому наружу едет **и** сумма, и слагаемые, а сумма
                    // считается из них же: «+4 силы» само по себе не говорит,
                    // опытный это боец или одетый новичок, а разойтись с
                    // подписью она теперь не может.
                    raid_force: raid_skill + gear_force + 1,
                    raid_force_next: raid_skill
                        + crate::gear::planned_force(items, gear, plan.coming_of(&id.0))
                        + 1,
                    raid_skill,
                    gear_force,
                    abilities: bits(items.grants_of_gear(gear)),
                    // Проводник: ступень — чтобы сравнить кандидата с нынешним
                    // ведущим (считается по лучшему, а не по сумме), процент —
                    // чтобы панель называла следствие реакции, а не её шкалу
                    // (§12.71). Какая из ступеней делает проводника, знает ядро:
                    // искать `reflex` по имени в JS — второй экземпляр правила.
                    guide_step: guide_of(stat_rules, stats),
                    guide_cut: guide_cut(guide_of(stat_rules, stats)),
                    may_relay: crate::relay::may_operate(rules, skills),
                    relay_boost: crate::relay::road_boost(
                        radios
                            .iter()
                            .map(|&r| crate::relay::duty_gain(tiles, map, rules, skills, r))
                            .max()
                            .unwrap_or(0),
                    ),
                });
            }
        }

        let mut blueprints = Vec::new();
        {
            // Заваленные площадки (§12.237) — тем же выражением, каким
            // `assign_jobs` решает, ждать ли стройке уборки.
            let mut piles = self.world.query::<(&Position, &Stack)>();
            let piled: Vec<((i32, i32), usize, i32)> = piles
                .iter(&self.world)
                .map(|(p, s)| ((p.x, p.y), s.item, s.count))
                .collect();
            let cluttered = site_clutter(
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
                self.world.resource::<Bins>(),
                self.tidies(),
                &piled,
            );
            let mut q = self.world.query::<&Blueprint>();
            let rules = self.world.resource::<TileRules>();
            for bp in q.iter(&self.world) {
                blueprints.push(BlueprintSnap {
                    x: bp.x,
                    y: bp.y,
                    tile: bp.tile,
                    clutter: if bp.tile >= 0 {
                        cluttered
                            .iter()
                            .find(|&&(c, _)| c == (bp.x, bp.y))
                            .map_or(0, |&(_, n)| n)
                    } else {
                        0
                    },
                    progress: bp.progress,
                    total: BUILD_WORK,
                    // Полоска подвоза показывает набор целиком: сколько всего
                    // штук нужно и сколько уже лежит на площадке.
                    need: rules
                        .site_cost(
                            self.world.resource::<BaseMap>().tile_at(bp.x, bp.y),
                            bp.tile,
                        )
                        .iter()
                        .map(|&(_, n)| n)
                        .sum(),
                    delivered: bp.delivered.iter().map(|&(_, n)| n).sum(),
                    // А панель клетки называет недостачу поимённо: цена
                    // упорядочена по имени предмета (инвариант 12), значит и
                    // список детерминирован.
                    missing: rules
                        .site_cost(
                            self.world.resource::<BaseMap>().tile_at(bp.x, bp.y),
                            bp.tile,
                        )
                        .iter()
                        .filter_map(|&(item, n)| {
                            let got = bp
                                .delivered
                                .iter()
                                .find(|&&(i, _)| i == item)
                                .map(|&(_, c)| c)
                                .unwrap_or(0);
                            (n - got > 0).then_some(NeedSnap {
                                item,
                                left: n - got,
                            })
                        })
                        .collect(),
                });
            }
        }

        let mut stacks = Vec::new();
        {
            // Состояние вещей пола (§12.317): клетка и предмет — ключ кучи.
            // Списки от свежей штуки к потраченной; у ресурса они пусты.
            let mut floor: std::collections::BTreeMap<((i32, i32), usize), (Vec<i32>, Vec<i32>)> =
                std::collections::BTreeMap::new();
            {
                let mut q = self
                    .world
                    .query::<(&Thing, &Place, Option<&Wear>, Option<&Charges>)>();
                for (t, p, w, c) in q.iter(&self.world) {
                    if let Place::Floor(x, y) = *p {
                        let slot = floor.entry(((x, y), t.item)).or_default();
                        slot.0.extend(w.map(|w| w.0));
                        slot.1.extend(c.map(|c| c.0));
                    }
                }
            }
            for (wears, charges) in floor.values_mut() {
                wears.sort_unstable_by(|a, b| b.cmp(a));
                charges.sort_unstable_by(|a, b| b.cmp(a));
            }
            let mut q = self.world.query::<(&Position, &Stack, Option<&ToStore>)>();
            for (p, s, mark) in q.iter(&self.world) {
                stacks.push(StackSnap {
                    x: p.x,
                    y: p.y,
                    item: s.item,
                    count: s.count,
                    marked: mark.is_some(),
                    wears: floor
                        .get(&((p.x, p.y), s.item))
                        .map(|f| f.0.clone())
                        .unwrap_or_default(),
                    charges: floor
                        .get(&((p.x, p.y), s.item))
                        .map(|f| f.1.clone())
                        .unwrap_or_default(),
                });
            }
        }

        // Имущество базы по типам, разложенное на «чем можно платить» и «что
        // ещё надо убрать» (§12.53). Одним числом это врало бы: платит склад,
        // а игрок читал бы сумму всего, что валяется по базе, и не понимал,
        // почему найм отклонён.
        let stock = self.stock();

        // Полевой отряд (§12.498) — до основного блока: ворота считают
        // методы фасада, а там живые заёмы ресурсов.
        let fields: Vec<(Entity, Option<FieldSnap>, String)> = {
            let mut q = self.world.query_filtered::<Entity, With<Mission>>();
            let all: Vec<Entity> = q.iter(&self.world).collect();
            all.into_iter().map(|e| self.field_snap(e)).collect()
        };
        let mut missions = Vec::new();
        {
            let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
            let mut crew = self.world.query::<(
                &UnitId,
                &Squad,
                Option<&Away>,
                Option<&Skills>,
                Option<&Gear>,
                Option<&Rest>,
                Option<&Stats>,
                Option<&Perks>,
            )>();
            let skill_rules = self.world.resource::<SkillRules>();
            let stat_rules = self.world.resource::<StatRules>();
            let items = self.world.resource::<ItemRules>();
            let perk_rules = self.world.resource::<PerkRules>();
            // Надбавка за очаг по каждому участку — снятая **числами**, а не
            // ссылкой: дальше идут `world.query`, а живой заём ресурса не даёт
            // взять мир мутабельно. Тем же выражением, что и на возвращении.
            let spot_extra: Vec<(Hex, i32)> = {
                let brules = self.world.resource::<BlightRules>();
                let sites = self.world.resource::<SiteRules>();
                let blights = self.world.resource::<Blights>();
                blights
                    .cells
                    .keys()
                    .map(|&at| (at, spot_danger(brules, sites, blights, Some(at))))
                    .collect()
            };
            let home = self.world.resource::<SiteRules>().1;
            // Вклад кота в силу отряда считается ровно как в `run_missions`:
            // сам он стоит единицу, уровень «Вылазки» — сверху, надетое — ещё
            // сверху. Прогноз и результат обязаны быть одним выражением (§12.23).
            let mut members: Vec<(Entity, String, bool, i32, bool, i32, i32, Crew)> = crew
                .iter(&self.world)
                .map(|(id, squad, away, skills, gear, rest, stats, perks)| {
                    let force = 1
                        + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                        + items.force_of_gear(gear);
                    (
                        squad.0,
                        id.0.clone(),
                        away.is_some(),
                        force,
                        rest.is_some(),
                        guide_of(stat_rules, stats),
                        guide_value(stat_rules, stats),
                        // Тропы и прибор — тем же `crew_traits`, что на уходе
                        // (§12.256); у отряда они складываются «или».
                        crew_traits(items, perk_rules, [(perks, gear)]),
                    )
                })
                .collect();
            // Порядок состава — по `id`: обход ECS меняется, когда кот получает
            // или теряет компонент, и имена отряда переставлялись бы в подписи.
            members.sort_unstable_by(|a, b| a.1.cmp(&b.1));
            // Кто прямо сейчас держит связь: дошедший дежурный, без маршрута
            // (§12.60). Ровно тот же признак, по которому копит `run_missions`.
            // С §12.285 ключ — стол отряда из приписки, а не клетка рации; стул
            // за столом брифинга (§12.286) эфиром не считается.
            let manned = self.links();
            let active = self.abilities_active();
            let mut q = self.world.query::<(Entity, &Mission)>();
            let rules = self.world.resource::<MissionRules>();
            let sites = self.world.resource::<SiteRules>();
            let field_rules = self.world.resource::<FieldRules>();
            let lair_rules = self.world.resource::<LairRules>();
            let lairs = self.world.resource::<Lairs>();
            for (e, m) in q.iter(&self.world) {
                // Ступень логова — та же, по какой посчитает `run_missions`.
                let ranked = rules.0.get(m.def).map(|r| {
                    let rank = crate::lairs::mission_rank(m, lairs);
                    crate::lairs::ranked(r, lair_rules, Some(rank))
                });
                // Дорога зачистки — до её гекса (§12.508), как на уходе.
                let aimed_rule = ranked
                    .as_deref()
                    .map(|r| crate::missions::aimed(r, sites, field_rules, m.spot));
                let rule = aimed_rule.as_deref();
                let mine = || members.iter().filter(move |&&(owner, ..)| owner == e);
                // Опасность, какой её встретит **этот** отряд: проводник режет
                // её тем же выражением, что и на возвращении (§12.70,
                // инвариант 14). Наружу едет уже урезанная — игрок должен
                // видеть то, с чем коты столкнутся, а исходную рядом показывает
                // панель по `danger_base`.
                // Надбавка за очаг: цель у идущей вылазки заморожена
                // (§12.198), а ступень берётся свежая — отряд встретит то, что
                // выросло, пока он шёл.
                let extra = m
                    .spot
                    .and_then(|c| spot_extra.iter().find(|(at, _)| *at == c))
                    .map_or(0, |&(_, e)| e);
                let base = rule.map_or(0, |r| r.danger + extra);
                // Исход — по работникам (§12.522), тропы — по всему отряду.
                let hands = || mine().filter(|(_, id, ..)| m.works(id));
                let guide = hands().map(|&(.., g, _, _)| g).max().unwrap_or(0);
                // Тропы и прибор отряда (§12.256). Перки не меняются, а вот
                // прибор провал ломает на конце работы — поэтому у ушедшего
                // признак сбора берётся замороженный, как и дорога.
                let road_cut = mine().map(|(.., c)| c.road_cut).max().unwrap_or(0);
                let joined = hands().fold(Crew::default(), |a, &(.., c)| Crew {
                    road_cut,
                    work_toll: a.work_toll.max(c.work_toll),
                    abilities: a.abilities | c.abilities,
                    toll_grants: a.toll_grants | c.toll_grants,
                    collectors: a.collectors + c.collectors,
                    paws: a.paws + c.paws,
                    sweep: a.sweep || c.sweep,
                });
                let traits = match m.gone {
                    false => joined.fielded(rule.map_or(0, |r| r.abilities), active),
                    true => Crew {
                        road_cut,
                        work_toll: m.toll,
                        abilities: m.abilities,
                        toll_grants: 0,
                        collectors: m.gather,
                        paws: 100,
                        sweep: false,
                    },
                };
                let paws = mine().count();
                let danger = rule.map_or(0, |r| crew_danger(r, extra, guide, paws));
                // Связь входит в **ту же** силу, что и отряд, и считается тем же
                // выражением, что на возвращении (§12.60, инвариант 14). Число
                // это «что будет, если связь оборвётся прямо сейчас»: она копится
                // за тик, поэтому прогноз честно растёт вместе с ней.
                // Полный срок до ухода ещё не посчитан (`span` = 0): прогноз
                // берёт его по тому составу, который сейчас в отряде, — тем же
                // выражением, каким срок замёрзнет на уходе (§12.70).
                let span = match m.span {
                    0 => rule.map_or(0, |r| duration(r, hands().count(), traits)),
                    frozen => frozen,
                };
                let len = hex_len(field_rules.step(), m.cut);
                // С §12.277 связь в силу не входит: она режет дорогу, и
                // в снимок едет числом уже срезанных тиков (`comms`).
                let comms = m.saved;
                let raw = hands().map(|&(.., force, _, _, _, _)| force);
                let force: i32 = match rule {
                    Some(r) => crew_force(r, raw),
                    None => raw.sum(),
                };
                let mut out = outcome(danger, force);
                // Отработавший отряд несёт домой уже посчитанный исход
                // (§12.244): прогноз тут больше не прогноз, а факт, и очаг,
                // выросший за дорогу назад, его не двигает.
                if let Some(v) = m.verdict {
                    out.share = v.share;
                    out.failed = v.failed;
                }
                let (field, field_why) = fields
                    .iter()
                    .find(|(f, ..)| *f == e)
                    .map(|(_, f, why)| (f.clone(), why.clone()))
                    .unwrap_or_default();
                missions.push(MissionSnap {
                    field,
                    field_why,
                    def: i32::try_from(m.def).unwrap_or(-1),
                    // Ключ вылазки (§12.469): ведущий отряд, а без отрядов — стол.
                    // По нему вид узнаёт вылазку отряда и радиста на брифинге.
                    x: m.key().0,
                    y: m.key().1,
                    left: trip_left(m, len, home),
                    total: span,
                    squad: mine().map(|(_, id, ..)| id.clone()).collect(),
                    workers: hands().map(|(_, id, ..)| id.clone()).collect(),
                    size: rule.map_or(0, |r| r.squad),
                    away: mine().any(|&(_, _, away, ..)| away),
                    march: m.exit.is_some() && !mine().any(|&(_, _, away, ..)| away),
                    briefing: m.exit.is_none() && m.brief > 0,
                    // Куда ушли (§12.199): цель заморожена в заявке, и по ней
                    // карта в штабе метит участок. `-1` — заказ без места.
                    site: m.site.map_or(-1, |s| s as i32),
                    spot: m.spot.map_or(-1, spot_code),
                    spot_route: m
                        .spot
                        .map(|c| crate::hex::hex_line(home, c))
                        .unwrap_or_default(),
                    // Стадия — только у ушедшего отряда: пока он собирается у
                    // шлюза, никакой дороги ещё нет, а «идут к месту» под
                    // стоящей на базе бригадой читается как поломка — ровно та
                    // же, из-за которой рядом живёт `resting`.
                    // Одно выражение на все вылазки — по делу отряда (§12.529, §12.530).
                    phase: match m.gone {
                        true => field_phase(&m.field).map_or("", |p| p.tag()),
                        false => "",
                    },
                    // Где отряд на карте (§12.292): доля пути от базы к месту.
                    way: match m.gone {
                        true => way(m, len, home),
                        false => 0,
                    },
                    // Докуда сделана работа (§12.397).
                    work: match m.gone {
                        true => crate::missions::field_done(m),
                        false => 0,
                    },
                    // Ждать отряд может только на базе: за шлюзом не спят.
                    resting: mine().any(|&(.., resting, _, _, _)| resting),
                    strength: out.strength,
                    danger,
                    danger_base: base,
                    // Проводник — кот с лучшей ступенью; ничью решает `id`,
                    // потому что порядок обхода ECS недетерминирован (§11).
                    // Ничью решает сырая реакция, потом `id` — то же правило,
                    // что у `node_guide` (§12.70).
                    guide: hands()
                        .filter(|&&(.., g, _, _)| g > 0 && g == guide)
                        .map(|(_, id, .., raw, _)| (-raw, id.clone()))
                        .min()
                        .map(|(_, id)| id)
                        .unwrap_or_default(),
                    share: out.share,
                    failed: out.failed,
                    patron: rule.and_then(|r| r.patron).map_or(-1, |f| f as i32),
                    against: rule.and_then(|r| r.against).map_or(-1, |f| f as i32),
                    // Той же долей, что и добыча: прогноз и результат — одно
                    // выражение, иначе игрок увидит одно, а получит другое.
                    standing: rule.map_or(0, |r| r.standing) * out.share / 100,
                    // Вылазка за своим возвращает не добычу, а кота, и панель
                    // обязана говорить об этом иначе: «добыча 50 %» под именем
                    // спасательной вылазки читается как «половина кота» (§12.40).
                    rescue: rule.is_some_and(|r| r.rescue),
                    solo: m.solo && m.crew.is_none(),
                    joined: m.joined.clone(),
                    comms,
                    manned: manned.iter().any(|(key, ..)| *key == m.key()),
                    operator: manned
                        .iter()
                        .find(|(key, ..)| *key == m.key())
                        .map(|(_, id, _)| id.clone())
                        .unwrap_or_default(),
                    boost: road_boost(
                        manned
                            .iter()
                            .filter(|(key, ..)| *key == m.key())
                            .map(|(.., gain)| gain)
                            .sum(),
                    ),
                    trails: traits.road_cut,
                    samples: traits.work_toll,
                    gather: rule.map_or(100, |r| crate::missions::gather(traits, r.squad_max)),
                    // Отработали — место уже убыло, и итог это выплаченное.
                    fame: rule.map_or(0, |r| match m.verdict {
                        Some(_) => m.fame,
                        None => {
                            let items = self.world.resource::<ItemRules>();
                            let portion = self.mission_portion(m, r);
                            crate::missions::order_fame(items, traits, r, &portion) * out.share
                                / 100
                        }
                    }),
                    fame_paid: m.fame,
                    loot: rule.map_or_else(Vec::new, |r| {
                        let items = self.world.resource::<ItemRules>();
                        // Отработали — порция уже взята с места (§12.546), и
                        // добыча это сама ноша: доля в ней сосчитана.
                        if m.verdict.is_some() {
                            return m.field.carried.clone();
                        }
                        self.mission_portion(m, r)
                            .into_iter()
                            .map(|(i, n)| {
                                (
                                    i,
                                    crate::missions::loot_count(items, traits, i, n, r.squad_max),
                                )
                            })
                            .collect()
                    }),
                });
            }
        }

        let raids: Vec<RaidSnap> = {
            let count = self.world.resource::<MissionRules>().0.len();
            (0..count).map(|def| self.raid_gates(def)).collect()
        };

        // Карта внешнего мира (§12.198). Прогноз считает ядро — тем же
        // `next_step`, каким шагает система роста: посчитай его вид, и карта
        // однажды пообещает одно, а очаг сядет в другое место (инвариант 14).
        let sites: Vec<SiteSnap> = {
            let rules = self.world.resource::<SiteRules>();
            let brules = self.world.resource::<BlightRules>();
            let blights = self.world.resource::<Blights>();
            let met = self.world.resource::<SitesMet>();
            rules
                .0
                .iter()
                .enumerate()
                .map(|(i, r)| {
                    let blight = blights.at(r.at);
                    let step = site_step(brules, rules, blights, i);
                    SiteSnap {
                        met: met.met(i),
                        code: spot_code(r.at),
                        blight: blight.map(|b| b.def),
                        stage: blight.map_or(0, |b| b.stage),
                        top: blight.map_or(0, |b| brules.top_stage(b.def)),
                        root: blight.is_some_and(|b| b.is_root(r.at)),
                        step: match step.as_ref().map(|(s, _)| s) {
                            Some(Step::Grow(_)) => "grow".into(),
                            Some(Step::Spread { hits, .. }) if hits.is_empty() => "creep".into(),
                            Some(Step::Spread { .. }) => "spread".into(),
                            Some(Step::Held) => "held".into(),
                            None => String::new(),
                        },
                        step_in: step.as_ref().map_or(0, |(_, t)| *t),
                        step_path: match &step {
                            Some((Step::Spread { from, to, .. }, _)) => vec![*from, *to],
                            _ => Vec::new(),
                        },
                        step_to: match step {
                            Some((Step::Spread { hits, .. }, _)) => hits,
                            _ => Vec::new(),
                        },
                        ward: blights.ward_at(r.at),
                    }
                })
                .collect()
        };
        // Заражённые гексы подробно (§12.495): что ни красное, то цель.
        let blight_cells: Vec<CellSnap> = {
            let blights = self.world.resource::<Blights>();
            let home = self.world.resource::<SiteRules>().1;
            let roots: Vec<(Hex, Vec<Hex>)> = blights
                .roots()
                .into_iter()
                .map(|r| (r, crate::sites::rooted(blights, r)))
                .collect();
            blights
                .cells
                .iter()
                .filter(|(at, _)| **at != home)
                .map(|(&at, b)| CellSnap {
                    at,
                    code: spot_code(at),
                    blight: b.def,
                    stage: b.stage,
                    root: b.is_root(at),
                    from: b.root,
                    cut: !roots
                        .iter()
                        .any(|(r, part)| *r == b.root && part.contains(&at)),
                })
                .collect()
        };

        // Логова (§12.552): о нераскрытом — только место и как давно видели.
        let (lairs, lair_lull) = {
            let rules = self.world.resource::<LairRules>();
            let lairs = self.world.resource::<Lairs>();
            let blights = self.world.resource::<Blights>();
            let snaps: Vec<LairSnap> = lairs
                .cells
                .iter()
                .map(|l| {
                    let step = lair_step_in(rules, lairs, blights, l).filter(|_| l.known);
                    LairSnap {
                        at: l.at,
                        code: spot_code(l.at),
                        known: l.known,
                        by: match l.by {
                            None => "",
                            Some(Found::Squad) => "squad",
                            Some(Found::Patron) => "patron",
                            Some(Found::Grown) => "grown",
                        },
                        rank: if l.known { l.rank } else { 0 },
                        seen: tick.saturating_sub(l.since),
                        held: blights.at(l.at).is_some(),
                        step: match step {
                            None => "",
                            Some(_) if l.rank < rules.top() => "grow",
                            Some(_) => "send",
                        },
                        step_in: step.unwrap_or(0),
                        route: crate::hex::hex_line(self.world.resource::<SiteRules>().1, l.at),
                    }
                })
                .collect();
            (snaps, lairs.lull)
        };

        let fame = self.world.resource::<Fame>().0;
        // Репутация уходит наружу целиком, в порядке палитры: чего не видно,
        // того для игрока нет, а решение о стороне обязано быть читаемым.
        let standing: Vec<i32> = (0..self.factions.len())
            .map(|f| self.world.resource::<Standing>().value_of(f))
            .collect();
        // Знакомство с фракцией (§12.214) — **из журнала вылазок**, а не из
        // самой репутации: та знаковая и умеет вернуться в ноль, а знакомство
        // закрываться не умеет (тот же довод, что у `Seen`, §12.131). Журнал
        // пишется там же, где двигается репутация (§12.43), значит это одно и
        // то же событие, и второго флага заводить не на чем.
        let factions_met: Vec<bool> = {
            let done = self.world.resource::<Raids>();
            let begun = self.world.resource::<Reserves>();
            let rules = self.world.resource::<MissionRules>();
            (0..self.factions.len())
                .map(|f| faction_is_met(rules, done, begun, f))
                .collect()
        };
        let money = self.world.resource::<Money>().0;
        // Счёт заведён — значит продажа хоть раз состоялась (§12.44, §12.214).
        // Меряем журналом, а не самим счётом: потративший всё не должен
        // возвращаться к «котоденег в этой игре не бывает».
        let money_seen = self.world.resource::<Earned>().0 > 0;
        let abilities_on = {
            let on = self.abilities_active();
            (0..self.abilities.len().min(64))
                .filter(|&i| on & (1 << i) != 0)
                .collect()
        };
        let deals: Vec<DealSnap> = {
            let mut q = self.world.query::<&Deal>();
            let mut out: Vec<DealSnap> = q
                .iter(&self.world)
                .map(|d| DealSnap {
                    faction: d.faction,
                    item: d.item,
                    count: d.count,
                    unit: d.unit,
                    buying: d.buying,
                    left: d.left,
                    delivered: d.delivered,
                    x: d.cell.0,
                    y: d.cell.1,
                })
                .collect();
            // По клетке, а не по обходу ECS: тот порядок зависит от истории
            // вставок, и закрывшаяся сделка переставляла соседние карточки под
            // курсором игрока. Правило то же, по которому сортируются кучи и
            // места в раздатчиках (инвариант 9), — «места по клетке», row-major.
            out.sort_by_key(|d| (d.y, d.x));
            out
        };
        // Наборы ящиков едут как есть: ресурс уже отсортирован по клетке, и
        // второй порядок наружу заводить не на чем (§12.195).
        let bins: Vec<BinSnap> = self
            .world
            .resource::<Bins>()
            .0
            .iter()
            .map(|(x, y, items)| BinSnap {
                x: *x,
                y: *y,
                accepts: items.clone(),
            })
            .collect();
        // Классы у мест учителя (§12.287): парты того же объекта, кто учит,
        // сколько сидит и во что это встаёт учителю. Тем же `class_sizes` и
        // `class_load`, какими считает `tire`, — иначе «устаёт ×2» в панели
        // разошлось бы с тем, что учитель тратит на деле.
        let classes: Vec<ClassSnap> = {
            let owners = self.owners();
            let mut q = self
                .world
                .query::<(&UnitId, &Position, &Study, Option<&Path>)>();
            let studies: Vec<(String, (i32, i32), bool, bool)> = q
                .iter(&self.world)
                .map(|(id, p, s, path)| {
                    let here = path.is_none() && (p.x, p.y) == s.spot;
                    (id.0.clone(), s.spot, s.teacher, here)
                })
                .collect();
            let seated: Vec<(i32, i32)> = studies
                .iter()
                .filter(|(_, _, teacher, here)| !teacher && *here)
                .map(|(_, spot, ..)| *spot)
                .collect();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let needs = self.world.resource::<NeedRules>();
            let sizes = class_sizes(map, tiles, &owners, &seated);
            let mut out = Vec::new();
            for y in 0..map.height {
                for x in 0..map.width {
                    if !tiles.is_lectern(map.tile_at(x, y)) {
                        continue;
                    }
                    let pupils = sizes
                        .iter()
                        .find(|(at, _)| *at == (x, y))
                        .map_or(0, |&(_, n)| n);
                    let teacher = studies
                        .iter()
                        .find(|(_, spot, teacher, here)| *teacher && *here && *spot == (x, y))
                        .map(|(id, ..)| id.clone());
                    out.push(ClassSnap {
                        x,
                        y,
                        seats: seats_at(map, tiles, &owners, (x, y), TileRules::is_desk),
                        load: if teacher.is_some() {
                            class_load(needs, pupils)
                        } else {
                            100
                        },
                        teacher,
                        pupils,
                    });
                }
            }
            out
        };
        // Курсы считаются тем же `quote`, которым посчитается заказ, — двух
        // арифметик цены быть не должно (§12.44).
        let prices: Vec<PriceSnap> = {
            let tick = self.world.resource::<SimTime>().tick;
            let factions = self.world.resource::<FactionRules>();
            let standing = self.world.resource::<Standing>();
            let fame = self.world.resource::<Fame>();
            let mut out = Vec::new();
            for (f, rule) in factions.0.iter().enumerate() {
                let ahead = crate::trade::phase_left(rule, tick);
                for (item, _) in &rule.prices {
                    let at = |t: u64, buying: bool| {
                        crate::trade::quote(factions, standing, f, *item, t, buying).unwrap_or(0)
                    };
                    let next_tick = tick + ahead.unwrap_or(0);
                    // Прошлая фаза — **шагом вперёд, а не назад** (§12.100):
                    // назад тик уходит в минус на первых сутках партии, а
                    // расписание кольцевое, и «на длину цикла минус одна фаза
                    // вперёд» — это тот же индекс, что «на одну назад».
                    // Длина цикла своя у каждого предмета: `quote` берёт её из
                    // его же списка фаз.
                    let phases = rule
                        .price_of(*item)
                        .map_or(1, |line| line.phases.len().max(1));
                    // Ворота считает то же выражение, что и фасад: разойдись
                    // они, витрина показала бы живой кнопку, которую
                    // `Sim::trade` отклонит (инвариант 14).
                    let gates = crate::trade::offer_gates(factions, fame, standing, f, *item);
                    let prev_tick = tick + rule.period * (phases as u64 - 1);
                    out.push(PriceSnap {
                        faction: f,
                        item: *item,
                        buy: at(tick, true),
                        sell: at(tick, false),
                        next_buy: at(next_tick, true),
                        next_sell: at(next_tick, false),
                        next_in: ahead.unwrap_or(0),
                        prev_buy: at(prev_tick, true),
                        prev_sell: at(prev_tick, false),
                        unlocked: gates.as_ref().is_none_or(|g| g.unlocked),
                        welcome: gates.as_ref().is_none_or(|g| g.welcome),
                    });
                }
            }
            out
        };
        // Правила автопродажи: по одному на предмет, и покупатель — поле
        // правила (§12.88). Отдельным списком, а не полем в строке курса: строк
        // у предмета столько, сколько сторон им торгует, а правило одно.
        let sales: Vec<SaleSnap> = self
            .world
            .resource::<Selling>()
            .0
            .iter()
            .map(|&(item, dest, keep)| SaleSnap {
                item,
                // Адресат правила: сторона или разбор (§12.115). Наружу едет
                // тем же способом, каким лежит в снимке партии, — `None` и есть
                // «в мастерскую», а не «покупатель неизвестен».
                faction: match dest {
                    Surplus::Sell(faction) => Some(faction),
                    Surplus::Salvage => None,
                },
                keep,
            })
            .collect();
        // Закладки игрока (§12.100). Порядок держит ядро — оба списка
        // отсортированы по предмету, — потому что от него зависит порядок строк
        // на экране, а обход ECS недетерминирован (§11).
        let favorites: Vec<usize> = self.world.resource::<Favorites>().0.clone();
        let hidden: Vec<usize> = self.world.resource::<Hidden>().0.clone();
        let tickers: Vec<TickerSnap> = self
            .world
            .resource::<Tickers>()
            .0
            .iter()
            .map(|&(item, faction)| TickerSnap { item, faction })
            .collect();
        // Постов **сколько есть**, а свободен ли хоть один — считает ядро
        // (§12.26): «сделок меньше, чем постов» второй раз в JS однажды
        // разойдётся с `trade`, и игрок увидит кнопку, которую фасад отклонит.
        let posts = self.trade_posts() as i32;
        // Свободна ли ячейка — считает ядро тем же выражением, которым это
        // решит `trade` (§12.68): «сделок меньше, чем постов» в JS разошлось бы
        // с фасадом на первой же неубранной куче, и игрок увидел бы живую
        // кнопку, которую фасад отклоняет молча.
        let post_free = self.free_post_cell().is_some();
        // Открыта ли автоматика (§12.93) — тем же выражением, которым это решают
        // сами команды: три почти одинаковых поля напрашиваются на путаницу,
        // поэтому считает их одно место, общее со тестами (как `raid_gates`).
        let auto_open = self.auto_gates_open();
        // Предел одной сделки — контейнер той ячейки, которую займёт заявка
        // (§12.90). Считает ядро тем же выражением, что и `trade`: разойдись
        // они, и Shift на кнопке обещал бы объём, который фасад отклоняет.
        let post_lot = self.post_lot();
        // У раций наружу едет только счёт: с §12.152 они не держат ни слота, ни
        // состава, и поузловых ворот у них не осталось.
        let relays = self.relay_cells().len() as i32;
        // Отряды и двери (§12.279): места брифинга держат слоты, шлюзы — выход.
        // Без любого из двух вылазки нет, и причину обязано назвать ядро (§12.53).
        let musters = {
            let owners = self.owners();
            node_count(
                self.world.resource::<BaseMap>(),
                self.world.resource::<TileRules>(),
                &owners,
            ) as i32
        };
        let exits = self.exit_cells_of().len() as i32;
        let exit_open = self.exit_open();
        let home_met = self.home_met();
        let ruins_mute = self.ruins_mute();
        let cells_far = self.cells_far();
        // Отряды поимённо: с §12.152 у каждого гаража свой состав, и панель
        // обязана называть его словом — иначе кнопка вылазки берёт отряд ниоткуда.
        let nodes: Vec<NodeSnap> = {
            let plan = self.outfit_plan();
            let keys = self.squad_keys();
            let labels = self.squad_labels();
            keys.into_iter()
                .zip(labels)
                .map(|((x, y), name)| {
                    let named = name != squad_label(y as usize, "");
                    self.node_snap(x, y, name, named, &plan)
                })
                .collect()
        };
        let tables = self.node_count();
        let tables_busy = self.tables_busy();
        // «Пошарить рядом» и «Окрестности» (§12.349).
        let nearby = self.nearby_snaps();
        let free_ids = self.free_cats();
        let outskirts = self.outskirts_snap();
        let combo = self.combo_snap();
        let rules_out = self.rule_snaps();
        let go = self.go_snap();
        let mut recruits = Vec::new();
        {
            let rules = self.world.resource::<RecruitRules>().0.clone();
            let hired: Vec<String> = {
                let mut q = self.world.query::<&UnitId>();
                q.iter(&self.world).map(|u| u.0.clone()).collect()
            };
            for (def, rule) in rules.iter().enumerate() {
                // Тем же `on_base`, что стоит в шапке, — второй арифметики
                // «сколько у базы есть» не заводим.
                let short: Vec<NeedSnap> = rule
                    .cost
                    .iter()
                    .filter_map(|&(item, need)| {
                        let have = stock.get(item).map_or(0, |s| s.on_base);
                        (have < need).then_some(NeedSnap {
                            item,
                            left: need - have,
                        })
                    })
                    .collect();
                recruits.push(RecruitSnap {
                    hired: hired.contains(&rule.id),
                    unlocked: fame >= rule.requires,
                    welcome: self.world.resource::<Standing>().covers(&rule.needs),
                    met: self.world.resource::<RecruitsMet>().met(def),
                    affordable: self.storage_covers(&rule.cost),
                    tidy: short.is_empty(),
                    short,
                });
            }
        }

        // Есть ли **сейчас на базе** кот с допуском каждой темы (§12.135).
        // Считается до обхода тем, потому что запрос по миру, а не по теме.
        let home_science: Vec<usize> = {
            let rules = self.world.resource::<ResearchRules>().0.clone();
            rules
                .iter()
                .enumerate()
                .filter(|(_, r)| self.has_scientist_home(r.level))
                .map(|(def, _)| def)
                .collect()
        };
        let mut research = Vec::new();
        {
            let owners = self.owners();
            let mut q = self.world.query::<&Research>();
            let names: Vec<(Entity, String)> = {
                let mut cats = self.world.query::<(Entity, &UnitId)>();
                cats.iter(&self.world)
                    .map(|(e, u)| (e, u.0.clone()))
                    .collect()
            };
            let rules = self.world.resource::<ResearchRules>();
            for topic in q.iter(&self.world) {
                let need = topic_missing(rules, topic);
                research.push(ResearchSnap {
                    def: topic.def,
                    progress: topic.progress,
                    total: rules.0.get(topic.def).map_or(0, |r| r.work),
                    // Кто над темой работает — **первый по списку**, и рядом
                    // сколько их всего (§12.163): в строку панели помещается
                    // имя, а «сколько мест занято» это другой вопрос.
                    unit: topic
                        .assignees
                        .first()
                        .and_then(|&e| names.iter().find(|&&(cat, _)| cat == e))
                        .map(|(_, id)| id.clone())
                        .unwrap_or_default(),
                    crew: topic.assignees.len() as i32,
                    seats: seats_at(
                        self.world.resource::<BaseMap>(),
                        self.world.resource::<TileRules>(),
                        &owners,
                        topic.cell,
                        TileRules::is_lab,
                    )
                    .len() as i32,
                    x: topic.cell.0,
                    y: topic.cell.1,
                    home: home_science.contains(&topic.def),
                    owed: need
                        .into_iter()
                        .map(|(item, left)| NeedSnap { item, left })
                        .collect(),
                });
            }
        }
        // Порядок — **по клетке** (§12.132): обход ECS зависит от истории
        // вставок (§11), и до §12.132 это скрывала единственность темы. Без
        // сортировки карточки тем переставлялись бы под курсором.
        research.sort_by_key(|r| (r.y, r.x));

        let techs = self.world.resource::<Techs>().0.clone();
        // Ворота палитры считает ядро и везёт готовым ответом (§12.210): трое
        // ворот у тайла, и второй их экземпляр в JS однажды покажет кнопку,
        // которую фасад отклонит.
        let tiles_open: Vec<bool> = (0..self.world.resource::<TileRules>().0.len())
            .map(|def| self.tile_is_open(def))
            .collect();
        // Видимость снаряжения и доменов (§12.268, §12.196) — отдельно от тегов
        // отказа: те отвечают «почему нельзя», эти — «есть ли это у игрока».
        let gear_open: Vec<bool> = {
            let items = self.world.resource::<ItemRules>();
            let techs = self.world.resource::<Techs>();
            let seen = self.world.resource::<Seen>();
            (0..items.0.len())
                .map(|i| crate::gear::outfit_known(items, techs, seen, i))
                .collect()
        };
        let skills_open: Vec<bool> = {
            let rules = self.world.resource::<SkillRules>();
            let tiles = self.world.resource::<TileRules>();
            let map = self.world.resource::<BaseMap>();
            (0..rules.0.len())
                .map(|k| {
                    rules.taught_cap(k) > 0
                        && (0..tiles.0.len()).any(|t| {
                            tiles.teaches(t as i16, k)
                                && (tiles_open[t] || map.was_erected(t as i16))
                        })
                })
                .collect()
        };
        // Журнал застройки (§12.220) наружу: дверь «Наука» и статья о науке ждут
        // первой достроенной лаборатории — монотонно, снос её не прячет.
        let tiles_built: Vec<bool> = {
            let map = self.world.resource::<BaseMap>();
            (0..self.world.resource::<TileRules>().0.len())
                .map(|def| map.was_erected(def as i16))
                .collect()
        };
        let structures_open: Vec<bool> = (0..self.world.resource::<StructureRules>().0.len())
            .map(|def| self.structure_is_open(def))
            .collect();
        let has_lab = self.has_lab();
        // Свободная ячейка — **тем же выражением, что и заявка** (§12.132):
        // «есть лаборатория» и «есть свободная» это два разных отказа, и
        // второй экземпляр этой арифметики в JS однажды показал бы живую
        // кнопку, которую фасад отклоняет (инвариант 14).
        let lab_free = self.free_lab_cell().is_some();
        let running: Vec<usize> = {
            let mut q = self.world.query::<&Research>();
            q.iter(&self.world).map(|t| t.def).collect()
        };
        let mut topics = Vec::new();
        {
            let rules = self.world.resource::<ResearchRules>().0.clone();
            for (def, rule) in rules.iter().enumerate() {
                let known = self.world.resource::<Techs>().knows(&rule.id);
                let unlocked = self.world.resource::<Techs>().covers(&rule.requires);
                // Образец — ворота по **шкале `Seen`** (§12.131, §12.133), а не
                // по складу: тема открыта и ждёт, пока его привезут.
                let sighted = {
                    let seen = self.world.resource::<Seen>();
                    rule.specimen.iter().all(|&(item, _)| seen.saw(item))
                };
                topics.push(TopicSnap {
                    known,
                    unlocked,
                    affordable: self.storage_covers(&rule.cost),
                    staffed: self.has_scientist(rule.level),
                    lab: has_lab,
                    lab_free,
                    busy: running.contains(&def),
                    sighted,
                    mastered: self.topic_mastered(def),
                    // Тем же выражением, что и `affordable` (§12.139): образец
                    // берут со складской кучи, значит спрашивать надо склад.
                    stocked: self.storage_covers(&rule.specimen),
                    specimen: rule.specimen.iter().map(|&(item, _)| item).collect(),
                    bring: if known || !unlocked || sighted {
                        None
                    } else {
                        self.raid_bringing(&rule.specimen)
                    },
                });
            }
        }

        let mut crafting = Vec::new();
        {
            let mut q = self.world.query::<&Craft>();
            let names: Vec<(Entity, String)> = {
                let mut cats = self.world.query::<(Entity, &UnitId)>();
                cats.iter(&self.world)
                    .map(|(e, u)| (e, u.0.clone()))
                    .collect()
            };
            let rules = self.world.resource::<CraftRules>();
            for order in q.iter(&self.world) {
                crafting.push(CraftSnap {
                    def: order.def,
                    left: order.left,
                    progress: order.progress,
                    total: rules.0.get(order.def).map_or(0, |r| r.work),
                    supplied: craft_supplied(rules, order),
                    delivered: order.delivered.iter().map(|&(_, n)| n).sum(),
                    need: rules.0.get(order.def).map_or(0, |r| {
                        r.cost.iter().map(|&(_, per)| per * order.left.max(0)).sum()
                    }) + order.delivered.iter().map(|&(_, n)| n).sum::<i32>(),
                    // Та же недостача, но по типам (§12.128): её читает число
                    // «расписано» в строке склада, и считается она тем же
                    // выражением, каким подвоз решает, что нести.
                    owed: craft_missing(rules, order)
                        .into_iter()
                        .map(|(item, left)| NeedSnap { item, left })
                        .collect(),
                    // Ячейка, в которой стоит заказ. С §12.96 она у него есть
                    // всегда — заказ рождается в станке, а не ищет его, — и
                    // заглушки `-1` больше нет. Едет наружу по той же причине,
                    // что и шлюз миссии: мастерских несколько, и панель клетки
                    // обязана отличать занятую от свободной, а с §12.96 ещё и
                    // держит единственную кнопку «Отменить» (§12.95).
                    x: order.cell.0,
                    y: order.cell.1,
                    auto: order.auto,
                    unit: order
                        .assignee
                        .and_then(|e| names.iter().find(|&&(cat, _)| cat == e))
                        .map(|(_, id)| id.clone())
                        .unwrap_or_default(),
                });
            }
        }
        // Порядок обхода сущностей ECS зависит от истории вставок и
        // недетерминирован (§11): без сортировки список заказов в панели
        // перетасовывался бы сам собой, а у мира из снимка порядок был бы свой.
        // Ключ — **клетка**, как у сделок (§12.81): рецепт заказы больше не
        // различает (§12.96), а закрывшийся сосед переставлял бы строки под
        // курсором игрока.
        crafting.sort_by_key(|c| (c.y, c.x));

        let shops = self.shops();
        // Есть ли на базе хоть одна клетка с ёмкостью (§12.215). Считаем по
        // карте, как `shops` и `posts`: «склада нет» и «склад пуст» — разные
        // ответы, и путать их нельзя.
        let stores = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            map.cells
                .iter()
                .filter(|&&t| tiles.capacity_of(t) > 0)
                .count() as i32
        };
        let shop_spare = self.spare_shop_cell().is_some();
        // Для слова «ждёт: …» у порога (§12.239) — те же числа, какими решает
        // `plan_craft`: добро базы с лапами за вычетом обещанного покупателю
        // (есть ли недостача) и `craft_free` (есть ли чем её оплатить).
        let free = self.craft_free_now();
        let have = {
            let mut piles = self.world.query::<&Stack>();
            let mut loads = self.world.query::<&Carrying>();
            crate::hauling::on_base_counts(piles.iter(&self.world), loads.iter(&self.world))
        };
        let owed = self.owed_for_sale();
        let ordered: Vec<(usize, i32)> = {
            let mut q = self.world.query::<&Craft>();
            q.iter(&self.world).map(|o| (o.def, o.left)).collect()
        };
        let mut recipes = Vec::new();
        {
            let rules = self.world.resource::<CraftRules>().0.clone();
            let running: Vec<usize> = crafting.iter().map(|c| c.def).collect();
            for (def, rule) in rules.iter().enumerate() {
                let min = self.world.resource::<Stocking>().min_of(def);
                let waits = if min > 0 {
                    let want = crate::crafting::pieces_needed(rule, &have, &owed, min);
                    let placed: i32 = ordered
                        .iter()
                        .filter(|&&(d, _)| d == def)
                        .map(|&(_, n)| n)
                        .sum();
                    if want > placed && crate::crafting::pieces_affordable(&free, &rule.cost) == 0 {
                        crate::crafting::lacking(&free, &rule.cost)
                    } else {
                        Vec::new()
                    }
                } else {
                    Vec::new()
                };
                recipes.push(RecipeSnap {
                    waits,
                    unlocked: self.world.resource::<Techs>().covers(&rule.requires),
                    // Есть ли куда поставить заказ: станок, свободный или
                    // отбираемый у правила (§12.97), **или** уже размеченный
                    // заказ на этот рецепт — тогда заявка добавит штук и станка
                    // не займёт (§12.55). Считает это `spare_shop_cell`, то же
                    // выражение, которым отвечает `start_craft`.
                    shop: shop_spare || running.contains(&def),
                    // Разбор ждать не умеет (§12.114d): сколько трофеев есть,
                    // столько и разберут. Второго экземпляра этой арифметики в
                    // виде быть не должно — он показал бы живой кнопку,
                    // которую фасад отклонит.
                    // Считается **у любого рецепта** (§12.129): ворота теперь
                    // общие, и кнопка «Произвести» гасится тем же числом, каким
                    // режется заявка.
                    room: self.craft_room(&rule.cost),
                });
            }
        }

        // Пороги автопроизводства — длиной ровно в палитру рецептов: ресурс
        // растёт под тот рецепт, которому порог задали, и короче палитры, пока
        // остальные нули (§12.65).
        let stocking = {
            let rule = self.world.resource::<Stocking>();
            (0..self.recipes.len()).map(|d| rule.min_of(d)).collect()
        };

        // Записка. Что игрок знает о будущем — решает ядро: до `reveal` детали
        // в снапшот просто не кладутся (§4.6, §12.28).
        let mut notes = Vec::new();
        {
            let rules = self.world.resource::<TimelineRules>().0.clone();
            for (def, rule) in rules.iter().enumerate() {
                let happened = self.world.resource::<Chronicle>().happened(def);
                let open = revealed(rule, tick);
                let ready = open && ready_for(rule, self.world.resource::<Techs>());
                notes.push(NoteSnap {
                    def,
                    label: self.timeline[def].label.clone(),
                    at: rule.at,
                    left: rule.at as i64 - tick as i64,
                    hint: self.timeline[def].hint.clone(),
                    revealed: open,
                    detail: if open {
                        self.timeline[def].detail.clone()
                    } else {
                        String::new()
                    },
                    requires: if open {
                        rule.requires.clone()
                    } else {
                        Vec::new()
                    },
                    ready,
                    done: happened.is_some(),
                    succeeded: happened.is_some_and(|h| h.ready),
                });
            }
        }

        let goals_required = self.world.resource::<GoalRules>().required();
        let mode = match *self.world.resource::<GameMode>() {
            GameMode::Challenge => "challenge",
            GameMode::Free => "free",
        };
        // Лента едет целиком: она ограничена `NEWS_MAX`, а какая новость ещё
        // свежая — решает вид по `tick` и `news` из `meta` (§12.120).
        let news: Vec<NewsSnap> = self
            .world
            .resource::<News>()
            .feed
            .iter()
            .map(|n| NewsSnap {
                kind: match n.kind {
                    NewsKind::Raid => "raid",
                    NewsKind::Recruit => "recruit",
                    NewsKind::Topic => "topic",
                    NewsKind::Recipe => "recipe",
                    NewsKind::Tile => "tile",
                    NewsKind::Item => "item",
                    NewsKind::Rule => "rule",
                    NewsKind::Lair => "lair",
                    NewsKind::LairFound => "lair_found",
                },
                def: n.def,
                opened: n.opened,
                at: n.at,
            })
            .collect();
        let goals = self.goals();

        serde_wasm_bindgen::to_value(&Snapshot {
            tick,
            entities,
            blueprints,
            stacks,
            stock,
            missions,
            raids,
            relays,
            radio_ready: self.useful_radio(),
            musters,
            exits,
            exit_open,
            home_met,
            prologue_end: self.prologue_end(),
            rubble_met: self.rubble_met(),
            ruins_mute,
            cells_far,
            watch: self.watch(),
            nodes,
            tables,
            tables_busy,
            nearby,
            free: free_ids,
            outskirts,
            combo,
            rules: rules_out,
            go,
            sites,
            blight_area: crate::sites::blight_area(self.world.resource::<Blights>()),
            blight_cells,
            lairs,
            lair_lull,
            fame,
            standing,
            factions_met,
            money,
            money_seen,
            abilities_on,
            deals,
            bins,
            classes,
            prices,
            sales,
            favorites,
            hidden,
            tickers,
            posts,
            post_free,
            post_lot,
            shops: shops as i32,
            stores,
            auto_sales: auto_open.0,
            auto_crafting: auto_open.1,
            auto_raids: auto_open.2,
            auto_study: auto_open.3,
            auto_tidy_open: auto_open.4,
            auto_tidy: self.world.resource::<AutoTidy>().0,
            recruits,
            research,
            topics,
            crafting,
            recipes,
            stocking,
            techs,
            gear_open,
            skills_open,
            tiles_open,
            tiles_built,
            structures_open,
            notes,
            goals,
            goals_required,
            mode,
            news,
        })
        .map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

/// Клетка площадки под работой кота для снимка (`EntitySnap::work_*`):
/// `(-1, -1)`, пока кот не дошёл или работы у него нет.
pub(crate) fn work_cell(
    assignment: Option<&Assignment>,
    sites: &std::collections::HashMap<Entity, (i32, i32, bool)>,
    moving: bool,
) -> (i32, i32) {
    match assignment.and_then(|a| sites.get(&a.0)) {
        Some(&(x, y, _)) if !moving => (x, y),
        _ => (-1, -1),
    }
}

/// Индексы поднятых битов маски — возможности отряда наружу (§12.260).
fn bits(mask: u64) -> Vec<usize> {
    (0..64).filter(|&i| mask & (1 << i) != 0).collect()
}
