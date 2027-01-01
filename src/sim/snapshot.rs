//! Что едет виду: палитры (`map_meta`), карта и снимок каждого кадра.

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::missions::node_count;
use crate::snapshot::{AutoGateName, BaseMapDto, MapMeta, RaidSnap, Snapshot, TickerSnap};
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

mod base;
mod cats;
mod market;
mod outer;
mod story;
mod trips;
mod work;

#[wasm_bindgen]
impl Sim {
    /// Размеры и палитра тайлов — отдаём один раз для настройки рендера.
    pub fn map_meta(&self) -> Result<JsValue, JsValue> {
        let eye = self.world.resource::<UnitRules>();
        let orders = &self.world.resource::<MissionRules>().0;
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
            board: crate::hex::board(self.outskirts.home),
            blights: self.blights.clone(),
            jobs: crate::tasks::task_labels(),
            meters: self.meters.clone(),
            actions: self.actions.clone(),
            places: self.places.clone(),
            amounts: eye.amounts.clone(),
            lies: orders
                .iter()
                .map(|r| match r.reserve > 0 && r.by_eye() {
                    true => eye.by_eye(
                        &r.loot
                            .iter()
                            .map(|l| (l.0, l.1 * r.reserve))
                            .collect::<Vec<_>>(),
                    ),
                    false => Vec::new(),
                })
                .collect(),
            place_lies: (self.world.resource::<PlaceRules>().0.iter())
                .map(|k| k.ranks.iter().map(|r| eye.by_eye(&r.loot)).collect())
                .collect(),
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

    /// Рендерабельные сущности + чертежи (для PixiJS).
    pub fn snapshot(&mut self) -> Result<JsValue, JsValue> {
        let tick = self.world.resource::<SimTime>().tick;

        let entities = self.cat_snaps(tick);

        let blueprints = self.blueprint_snaps();

        let stacks = self.stack_snaps();

        // Имущество базы по типам, разложенное на «чем можно платить» и «что
        // ещё надо убрать» (§12.53). Одним числом это врало бы: платит склад,
        // а игрок читал бы сумму всего, что валяется по базе, и не понимал,
        // почему найм отклонён.
        let stock = self.stock();

        let mut missions = self.mission_snaps();

        let raids: Vec<RaidSnap> = {
            let count = self.world.resource::<MissionRules>().0.len();
            (0..count).map(|def| self.raid_gates(def)).collect()
        };

        let sites = self.site_snaps();
        let blight_cells = self.blight_cell_snaps();

        let (places, place_lulls) = self.place_snaps(tick);

        let fame = self.world.resource::<Fame>().0;
        // Репутация уходит наружу целиком, в порядке палитры: чего не видно,
        // того для игрока нет, а решение о стороне обязано быть читаемым.
        let standing: Vec<i32> = (0..self.factions.len())
            .map(|f| self.world.resource::<Standing>().value_of(f))
            .collect();
        let factions_met = self.factions_met();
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
        let deals = self.deal_snaps();
        let bins = self.bin_snaps();
        let classes = self.class_snaps();
        let prices = self.price_snaps();
        let sales = self.sale_snaps();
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
        // Сколько ячеек свободно — считает ядро тем же выражением, которым это
        // решит `trade` (§12.68): «сделок меньше, чем постов» в JS разошлось бы
        // с фасадом на первой же неубранной куче, и игрок увидел бы живую
        // кнопку, которую фасад отклоняет молча.
        let post_free = self.free_post_cells().len() as i32;
        // Открыта ли автоматика (§12.93) — тем же выражением, которым это решают
        // сами команды: три почти одинаковых поля напрашиваются на путаницу,
        // поэтому считает их одно место, общее со тестами (как `raid_gates`).
        let auto_open = self.auto_gates_open();
        // Предел одной сделки — контейнер той ячейки, которую займёт заявка
        // (§12.90). Считает ядро тем же выражением, что и `trade`: разойдись
        // они, и Shift на кнопке обещал бы объём, который фасад отклоняет.
        let post_lot = self.post_lot();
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
        let mut nodes = self.team_snaps();
        let tables = self.node_count();
        let tables_busy = self.tables_busy();
        // «Пошарить рядом» и «Окрестности» (§12.349).
        let nearby = self.nearby_snaps();
        let free_ids = self.free_cats();
        let mut outskirts = self.outskirts_snap();
        let mut combo = self.combo_snap();
        let rules_out = self.rule_snaps(&nodes);
        // Числа остатка наружу не едут (§12.698) — после всех, кто по ним считает.
        (nodes.iter_mut().chain(&mut combo).chain([&mut outskirts])).for_each(|n| n.blur());
        missions.iter_mut().for_each(|m| m.blur());
        let floors = self.floor_snaps();
        let go = self.go_snap();
        let reach = self.go_reach();
        let recruits = self.recruit_snaps(&stock);

        let research = self.research_snaps();

        let techs = self.world.resource::<Techs>().0.clone();
        // Ворота палитры считает ядро и везёт готовым ответом (§12.210): трое
        // ворот у тайла, и второй их экземпляр в JS однажды покажет кнопку,
        // которую фасад отклонит.
        let tiles_open: Vec<bool> = (0..self.world.resource::<TileRules>().0.len())
            .map(|def| self.tile_is_open(def))
            .collect();
        let gear_open = self.gear_open();
        let skills_open = self.skills_open(&tiles_open);
        let tiles_built = self.tiles_built();
        let structures_open: Vec<bool> = (0..self.world.resource::<StructureRules>().0.len())
            .map(|def| self.structure_is_open(def))
            .collect();
        let topics = self.topic_snaps();

        let crafting = self.craft_snaps();

        let shops = self.shops();
        let stores = self.store_count();
        let recipes = self.recipe_snaps(&crafting);

        // Пороги автопроизводства — длиной ровно в палитру рецептов: ресурс
        // растёт под тот рецепт, которому порог задали, и короче палитры, пока
        // остальные нули (§12.65).
        let stocking = {
            let rule = self.world.resource::<Stocking>();
            (0..self.recipes.len()).map(|d| rule.min_of(d)).collect()
        };

        let notes = self.note_snaps(tick);

        let goals_required = self.world.resource::<GoalRules>().required();
        let mode = match *self.world.resource::<GameMode>() {
            GameMode::Challenge => "challenge",
            GameMode::Free => "free",
        };
        let news = self.news_snaps();
        let goals = self.goals();

        serde_wasm_bindgen::to_value(&Snapshot {
            tick,
            entities,
            blueprints,
            stacks,
            stock,
            missions,
            raids,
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
            floors,
            go,
            reach,
            sites,
            blight_area: crate::sites::blight_area(self.world.resource::<Blights>()),
            blight_cells,
            places,
            place_lulls,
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

/// Клетка площадки под работой кота для снимка (`EntitySnap::work`):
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
pub(super) fn bits(mask: u64) -> Vec<usize> {
    (0..64).filter(|&i| mask & (1 << i) != 0).collect()
}
