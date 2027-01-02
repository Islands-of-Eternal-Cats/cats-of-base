//! Автоигроки геймдизайнера (§12.712): три стиля играют партию без браузера, а отчёт
//! сравнивает их при разных числах баланса.
//!
//! Раз в `THINK` тиков автоигрок отдаёт те же команды, что кнопки игрока, и решает по тем
//! же прогнозам и воротам, что видит игрок. Игру он не меняет; в сборку не входит — живёт
//! только в тестах. Запуск — `make bots`.

use super::Sim;
use crate::components::*;
use crate::hex::spot_code;
use crate::map::BaseMap;

mod report;

/// Как часто автоигрок принимает решения: раз в десять секунд на ×1.
const THINK: u64 = 60;

/// Сколько котов в группе: влезают в любой заказ, кроме логова и очага, и туда тоже.
const TEAM: usize = 4;

/// Во сколько раз охотнее идут туда, где ещё не были, и туда, где ждёт будущий новичок.
const KEEN: i64 = 2;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Style {
    Trader,
    Scholar,
    Fighter,
}

impl Style {
    const ALL: [Style; 3] = [Style::Trader, Style::Scholar, Style::Fighter];

    fn label(self) -> &'static str {
        match self {
            Style::Trader => "торговец",
            Style::Scholar => "учёный",
            Style::Fighter => "боец",
        }
    }

    /// Сколько групп водит и сколько котов без группы держит дома.
    fn teams(self) -> (usize, usize) {
        match self {
            Style::Trader => (2, 1),
            Style::Scholar => (2, 2),
            Style::Fighter => (3, 0),
        }
    }

    /// Темы, за которые берётся первыми; прочие — в порядке рулсета.
    fn topics(self) -> &'static [&'static str] {
        match self {
            Style::Trader => &[
                "field_methods",
                "sample_lore",
                "trade_network",
                "materials",
                "racks",
                "workshops",
                "cloth_lore",
                "knapsacks",
                "backpacks",
            ],
            Style::Scholar => &[
                "field_methods",
                "sample_lore",
                "materials",
                "tutoring",
                "big_labs",
                "workshops",
                "sampler_lore",
            ],
            Style::Fighter => &[
                "field_methods",
                "sample_lore",
                "materials",
                "fabrics",
                "cloth_lore",
                "workshops",
                "tailoring_lore",
                "medkit_lore",
                "medkits",
                "trade_network",
            ],
        }
    }

    /// Что и сколько строить: постройка и число мест, по важности.
    fn plan(self, cats: usize) -> Vec<(&'static str, usize)> {
        let beds = cats.div_ceil(2).max(1);
        let common = [("storage", 3), ("bed", beds), ("lab", 1)];
        let own: &[(&str, usize)] = match self {
            Style::Trader => &[("post", 3), ("shop", 1), ("relay", 1), ("ward", 1)],
            Style::Scholar => &[
                ("relay", 1),
                ("lab", 3),
                ("shop", 1),
                ("ward", 1),
                ("post", 1),
            ],
            Style::Fighter => &[("relay", 1), ("ward", 2), ("shop", 2), ("post", 1)],
        };
        common.into_iter().chain(own.iter().copied()).collect()
    }

    /// Сколько предмета держит про запас: остальное продаёт.
    fn keep(self, item: &str, cats: i32) -> i32 {
        let base = match item {
            "scrap" => 100,
            "part" => 40,
            "sample" => 40,
            "suit" | "medkit" => cats + 2,
            "ration" => cats * 2,
            _ => 0,
        };
        match self {
            Style::Trader => base / 2,
            Style::Scholar if item == "sample" => base * 2,
            Style::Scholar | Style::Fighter => base,
        }
    }

    /// Что делать в мастерской: рецепт и до какого запаса.
    fn crafts(self, cats: i32) -> Vec<(&'static str, i32)> {
        let common = [("stamping", 12), ("sampler", 2), ("knapsacks", 2)];
        let own = match self {
            // Шьёт на продажу.
            Style::Trader => vec![("tailoring", cats + 10), ("backpacks", 4)],
            Style::Scholar => vec![("sampler", 4), ("rations", cats), ("bedrolls", 2)],
            Style::Fighter => vec![("tailoring", cats + 2), ("bandaging", 8)],
        };
        common.into_iter().chain(own).collect()
    }
}

/// Заказ глазами автоигрока: прогноз карточки штаба.
struct Offer {
    def: usize,
    site: i32,
    share: i32,
    failed: bool,
    harm: i32,
    standing: i32,
    fame: i32,
    span: i32,
    loot: Vec<(usize, i32)>,
}

/// Партия под автоигроком.
pub(crate) struct Bot {
    pub(crate) sim: Sim,
    style: Style,
}

impl Bot {
    pub(crate) fn new(sim: Sim, style: Style) -> Bot {
        Bot { sim, style }
    }

    pub(crate) fn tick(&mut self) {
        let tick = self.sim.world.resource::<SimTime>().tick;
        if tick.is_multiple_of(THINK) {
            self.think();
        }
        self.sim.tick();
    }

    fn think(&mut self) {
        self.tidy();
        self.sim.settle_outing();
        self.hire();
        self.build();
        self.study();
        self.craft();
        self.deal();
        self.staff();
        self.dress();
        self.recall();
        self.send();
    }

    /// Завалы — на разбор, руины — в работу, как автопилот пролога. Завал спрашиваем у
    /// `rubble_at`, как приказ коту.
    fn tidy(&mut self) {
        for y in 0..self.sim.height {
            for x in 0..self.sim.width {
                if self.sim.blueprint_at(x, y).is_some() {
                    continue;
                }
                // Сломанная лежанка — тоже «не построенное», но её чинят, а не разбирают.
                if self.sim.fix_target(x, y).is_some() {
                    if self.sim.fix_why(x, y).is_empty() {
                        self.sim.fix_at(x, y);
                    }
                } else if self.sim.rubble_at(x, y) {
                    self.sim.add_blueprint(x, y, -1);
                }
            }
        }
    }

    fn cats(&mut self) -> usize {
        let mut q = self.sim.world.query::<&UnitId>();
        q.iter(&self.sim.world).count()
    }

    fn item(&self, id: &str) -> Option<usize> {
        self.sim.items.iter().position(|i| i.id == id)
    }

    /// На складе и не обещано.
    fn spare(&mut self, item: usize) -> i32 {
        let free = self.sim.craft_free_now();
        free.iter().find(|f| f.0 == item).map_or(0, |f| f.1)
    }

    // --- Найм -------------------------------------------------------------

    fn hire(&mut self) {
        for def in 0..self.sim.recruits.len() {
            self.sim.hire(def);
        }
    }

    /// Чьей репутации ждёт ближайший по известности новичок.
    fn courted(&mut self) -> Option<usize> {
        let rules = self.sim.world.resource::<RecruitRules>().0.clone();
        let fame = self.sim.world.resource::<Fame>().0;
        for (def, rule) in rules.iter().enumerate() {
            if rule.requires > fame || self.sim.recruit_is_hired(def) {
                continue;
            }
            let standing = self.sim.world.resource::<Standing>();
            let short = (rule.needs.iter()).find(|&&(f, n)| standing.value_of(f) < n);
            if let Some(&(faction, _)) = short {
                return Some(faction);
            }
        }
        None
    }

    /// Цена новичка, который уже придёт, было бы чем заплатить: её не тратят на стройку.
    fn hire_fund(&mut self) -> Vec<(usize, i32)> {
        (0..self.sim.recruits.len())
            .find(|&def| self.sim.recruit_is_open(def) && !self.sim.recruit_is_hired(def))
            .map(|def| {
                self.sim.world.resource::<RecruitRules>().0[def]
                    .cost
                    .clone()
            })
            .unwrap_or_default()
    }

    // --- Стройка ----------------------------------------------------------

    fn tile(&self, id: &str) -> Option<i16> {
        let at = self.sim.palette.iter().position(|t| t.id == id)?;
        Some(at as i16)
    }

    /// Тайлы по плану: карта и чертежи поверх.
    fn planned(&mut self) -> Vec<i16> {
        let mut cells = self.sim.world.resource::<BaseMap>().cells.clone();
        let width = self.sim.width;
        let mut q = self.sim.world.query::<&Blueprint>();
        for bp in q.iter(&self.sim.world) {
            cells[(bp.y * width + bp.x) as usize] = bp.tile;
        }
        cells
    }

    fn build(&mut self) {
        let mut q = self.sim.world.query::<&Blueprint>();
        if q.iter(&self.sim.world).count() >= 9 {
            return;
        }
        let cells = self.planned();
        let cats = self.cats();
        let count = |bot: &Bot, ids: &[&str]| {
            let tiles: Vec<i16> = ids.iter().filter_map(|id| bot.tile(id)).collect();
            cells.iter().filter(|t| tiles.contains(t)).count()
        };
        let [used, room] = self.sim.probe_row().room;
        // Улучшение встаёт поверх основы и место в плане занимает то же.
        for (id, want) in self.style.plan(cats) {
            let have = match id {
                "storage" => count(self, &["storage", "rack"]),
                "bed" => count(self, &["bed", "nest"]),
                _ => count(self, &[id]),
            };
            if have < want && self.place(id) {
                return;
            }
        }
        if room > 0 && used * 4 > room * 3 && (self.place("rack") || self.place("storage")) {
            return;
        }
        let tables = count(self, &["briefing_table", "muster_table"]);
        let teams = self.sim.squad_keys().len();
        if tables < teams && self.place_structure("muster") {
            return;
        }
        if self.style == Style::Scholar {
            let desks = count(self, &["desk"]);
            if desks == 0 && self.place_structure("desk") {
                return;
            }
            if count(self, &["bench"]) == 0 && self.place_structure("big_lab") {
                return;
            }
        }
        self.place("nest");
    }

    /// Хватит ли склада на цену, не трогая денег на новичка.
    fn affords(&mut self, cost: &[(usize, i32)]) -> bool {
        let fund = self.hire_fund();
        cost.iter().all(|&(item, n)| {
            let held = fund.iter().find(|f| f.0 == item).map_or(0, |f| f.1);
            self.spare(item) >= n + held
        })
    }

    /// Поставить тайл на лучшее место. `true` — что-то размечено: сам тайл или пол под него.
    fn place(&mut self, id: &str) -> bool {
        let Some(tile) = self.tile(id) else {
            return false;
        };
        if !self.sim.tile_is_open(tile as usize) {
            return false;
        }
        let cost = self.sim.world.resource::<TileRules>().0[tile as usize]
            .cost
            .clone();
        // Без склада не посчитать и материала: первый ставят с пола.
        if id != "storage" && !self.affords(&cost) {
            return false;
        }
        let mask = self.sim.buildable(i32::from(tile), 0, 0, 0, 0);
        let spot = self.spot(&mask, self.sim.world.resource::<TileRules>().is_quiet(tile));
        match spot {
            Some((x, y)) => self.sim.add_blueprint(x, y, i32::from(tile)),
            // Улучшению новый пол не поможет.
            None if matches!(id, "rack" | "nest") => false,
            None => self.dig(),
        }
    }

    fn place_structure(&mut self, id: &str) -> bool {
        let Some(def) = self.sim.structures.iter().position(|s| s.id == id) else {
            return false;
        };
        if !self.sim.structure_is_open(def) {
            return false;
        }
        for rot in 0..4 {
            let mask = self.sim.structure_buildable(def as i32, rot);
            if let Some((x, y)) = self.spot(&mask, false) {
                return self.sim.place_structure(def as i32, x, y, rot);
            }
        }
        self.dig()
    }

    /// Ближайшая к шахте клетка из маски, не на проходе. Тихое — слева, прочее — справа:
    /// так лежанки не спорят с мастерскими.
    fn spot(&mut self, mask: &[u8], left: bool) -> Option<(i32, i32)> {
        let (w, h) = (self.sim.width, self.sim.height);
        let axis = w / 2 - 1;
        let busy: Vec<(i32, i32)> = {
            let mut q = self.sim.world.query::<&Blueprint>();
            q.iter(&self.sim.world).map(|b| (b.x, b.y)).collect()
        };
        (0..h)
            .flat_map(|y| (0..w).map(move |x| (x, y)))
            .filter(|&(x, y)| mask.get((y * w + x) as usize) == Some(&1))
            // Шахта и коридоры к комнатам.
            .filter(|&(x, _)| (x - axis).abs() > 2)
            .filter(|at| !busy.contains(at))
            .min_by_key(|&(x, y)| ((x < axis) != left, (x - axis).abs(), y))
    }

    /// Пристроить комнату 3×3 к ряду комнат — ближайшую, которой ещё нет.
    fn dig(&mut self) -> bool {
        let Some(floor) = self.tile("floor") else {
            return false;
        };
        let cells = self.planned();
        let w = self.sim.width;
        let axis = w / 2 - 1;
        for k in 0..5 {
            for y in [7, 2, 12] {
                for x in [axis + 6 + 3 * k, axis - 8 - 3 * k] {
                    if cells[(y * w + x) as usize] < 0 {
                        let (x, y) = (x, y);
                        return self.sim.add_blueprint_rect(x, y, 3, 3, i32::from(floor));
                    }
                }
            }
        }
        false
    }

    // --- Наука и мастерская -----------------------------------------------

    fn study(&mut self) {
        let order = self.style.topics();
        let mut topics: Vec<usize> = (0..self.sim.research.len())
            .filter(|&def| self.sim.topic_is_open(def) && !self.sim.topic_is_learned(def))
            .collect();
        let rank = |id: &str| order.iter().position(|o| *o == id).unwrap_or(order.len());
        topics.sort_by_key(|&def| (rank(&self.sim.research[def].id), def));
        for def in topics {
            self.sim.start_research(def);
        }
        if self.style == Style::Scholar {
            for id in self.sim.loose_cats() {
                self.sim.set_self_study(&id, "science", true);
            }
        }
    }

    fn craft(&mut self) {
        let cats = self.cats() as i32;
        for (id, want) in self.style.crafts(cats) {
            let Some(def) = self.sim.recipes.iter().position(|r| r.id == id) else {
                continue;
            };
            if !self.sim.recipe_is_open(def) || self.crafting(def) {
                continue;
            }
            let rule = &self.sim.world.resource::<CraftRules>().0[def];
            let (gives, cost) = (rule.gives.clone(), rule.cost.clone());
            let Some(&(made, _)) = gives.first() else {
                continue;
            };
            // Чего ждёт открытая тема, в дело не пускают: её платят раз и навсегда.
            if cost
                .iter()
                .any(|&(item, n)| self.spare(item) < n + self.awaited(item))
            {
                continue;
            }
            // Лом на детали — только лишний: из него же строят.
            let rich = id != "stamping" || self.spare(cost[0].0) > 60;
            if rich && self.sim.in_storage(made) < want {
                self.sim.start_craft(def, 1);
            }
        }
        // Ткань — из лишних комбинезонов.
        let (Some(suit), Some(cloth)) = (self.item("suit"), self.item("cloth")) else {
            return;
        };
        let def = (self.sim.recipes.iter()).position(|r| r.id == "salvage_suit");
        let extra = self.sim.in_storage(suit) - cats / 2;
        if let Some(def) = def
            && extra > 0
            && self.sim.in_storage(cloth) < 6
            && !self.crafting(def)
        {
            self.sim.start_craft(def, extra.min(3));
        }
    }

    /// Сколько предмета просит самая дорогая им открытая тема.
    fn awaited(&mut self, item: usize) -> i32 {
        let open: Vec<usize> = (0..self.sim.research.len())
            .filter(|&def| self.sim.topic_is_open(def) && !self.sim.topic_is_learned(def))
            .collect();
        let rules = &self.sim.world.resource::<ResearchRules>().0;
        (open.into_iter())
            .flat_map(|def| rules[def].cost.iter())
            .filter(|c| c.0 == item)
            .map(|c| c.1)
            .max()
            .unwrap_or(0)
    }

    fn crafting(&mut self, def: usize) -> bool {
        let mut q = self.sim.world.query::<&Craft>();
        q.iter(&self.sim.world).any(|c| c.def == def)
    }

    // --- Рынок ------------------------------------------------------------

    fn quote(&self, faction: usize, item: usize, buying: bool) -> Option<i32> {
        let world = &self.sim.world;
        crate::trade::quote(
            world.resource::<FactionRules>(),
            world.resource::<Standing>(),
            faction,
            item,
            world.resource::<SimTime>().tick,
            buying,
        )
    }

    /// Кто даёт больше или просит меньше.
    fn best(&self, item: usize, buying: bool) -> Option<(usize, i32)> {
        (0..self.sim.factions.len())
            .filter_map(|f| Some((f, self.quote(f, item, buying)?)))
            .max_by_key(|&(f, n)| (if buying { -n } else { n }, std::cmp::Reverse(f)))
    }

    fn deal(&mut self) {
        let lot = self.sim.post_lot();
        if lot == 0 {
            return;
        }
        let cats = self.cats() as i32;
        let learned = (0..self.sim.research.len()).all(|def| self.sim.topic_is_learned(def));
        for item in 0..self.sim.items.len() {
            let id = self.sim.items[item].id.clone();
            let keep = match id == "sample" && learned {
                true => 10,
                false => self.style.keep(&id, cats),
            };
            let count = (self.spare(item) - keep).min(lot);
            // Полупустой контейнер держит пост зря; металл — товар, его везут сразу.
            if count >= lot / 2
                && let Some((faction, _)) = self.best(item, false)
            {
                self.sim.trade(faction, item, count, false);
            }
        }
        let wants: &[(&str, i32)] = match self.style {
            Style::Trader => &[("part", 10), ("scrap", 25)],
            Style::Scholar => &[("part", 10), ("sample", 10), ("medkit", 2)],
            Style::Fighter => &[("suit", cats), ("medkit", 6), ("part", 10)],
        };
        for &(id, want) in wants {
            let Some(item) = self.item(id) else { continue };
            let coming: i32 = {
                let mut q = self.sim.world.query::<&Deal>();
                q.iter(&self.sim.world)
                    .filter(|d| d.buying && d.item == item)
                    .map(|d| d.count)
                    .sum()
            };
            let short = want - self.sim.in_storage(item) - coming;
            let Some((faction, price)) = self.best(item, true) else {
                continue;
            };
            let purse = self.sim.world.resource::<Money>().0 / price.max(1);
            let count = short.min(purse).min(lot);
            if count > 0 {
                self.sim.trade(faction, item, count, true);
            }
        }
    }

    // --- Группы и вылазки -------------------------------------------------

    /// Свободных котов — по группам, сколько стиль водит в поле.
    fn staff(&mut self) {
        let (most, home) = self.style.teams();
        let mut loose: Vec<String> = Vec::new();
        for id in self.sim.loose_cats() {
            let on_base = self.sim.unit_on_base(&id);
            if on_base.is_some_and(|e| !self.sim.is_specialist(e)) {
                loose.push(id);
            }
        }
        // Пока котов горстка, в поле идут все.
        let home = if self.cats() > TEAM + home { home } else { 0 };
        loose.truncate(loose.len().saturating_sub(home));
        for id in loose {
            let keys = self.sim.squad_keys();
            let thin = (keys.iter().copied())
                .map(|key| (self.sim.members_of(key.0, key.1).len(), key))
                .min()
                .filter(|(n, _)| *n < TEAM);
            match thin {
                Some((_, (x, y))) => {
                    self.sim.enlist(&id, x, y);
                }
                None if keys.len() < most => {
                    self.sim.new_squad_of(vec![id]);
                }
                None => {}
            }
        }
    }

    /// Бойцам — то, что лежит на складе и в слот годится.
    fn dress(&mut self) {
        let keys = self.sim.squad_keys();
        for (x, y) in keys {
            for id in self.sim.members_of(x, y) {
                for item in ["backpack", "knapsack", "suit", "sampler"] {
                    // Большой рюкзак отнимает силу.
                    if item == "backpack" && self.style == Style::Fighter {
                        continue;
                    }
                    let Some(item) = self.item(item) else {
                        continue;
                    };
                    if self.wears(&id, item) {
                        continue;
                    }
                    if self.sim.in_storage(item) > self.sim.unequipped_need(item) {
                        self.sim.set_outfit(&id, item, true);
                    }
                }
                if let Some(medkit) = self.item("medkit")
                    && self.style == Style::Fighter
                    && self.sim.in_storage(medkit) > 3
                {
                    self.sim.set_kit(&id, 0, medkit as i32, 1);
                }
            }
        }
    }

    /// Занят ли слот этой вещью или лучшей.
    fn wears(&mut self, id: &str, item: usize) -> bool {
        let Some(cat) = self.sim.unit(id) else {
            return true;
        };
        let items = self.sim.world.resource::<ItemRules>();
        let told = self.sim.world.get::<Outfit>(cat);
        told.is_some_and(|o| {
            (o.0.iter()).any(|&i| {
                i == item
                    || (items.same_slot(i, item) && items.0[i].pockets >= items.0[item].pockets)
            })
        })
    }

    /// Разведчики дошли и ждут приказа — домой.
    fn recall(&mut self) {
        let mut q = self.sim.world.query::<&Mission>();
        let mut idle: Vec<(i32, i32)> = (q.iter(&self.sim.world))
            .filter(|m| m.gone && m.field.goal == Goal::Stand && !m.field.moving())
            .map(|m| m.key())
            .collect();
        idle.sort_unstable();
        for (x, y) in idle {
            self.sim.field_home(x, y);
        }
    }

    fn send(&mut self) {
        // Урок прибора и пополнение образцов: учёный с анализатором идёт сам.
        self.send_sampler();
        let keys = self.sim.squad_keys();
        for (x, y) in keys {
            let ready = self.sim.node_is_free(x, y)
                && !self.sim.roster_of(x, y).is_empty()
                && self.sim.unfit_of(x, y).is_empty();
            if ready && !self.scout((x, y)) {
                self.raid((x, y));
            }
        }
    }

    /// К видимому «?», если туда никто не едет.
    fn scout(&mut self, (x, y): (i32, i32)) -> bool {
        let units = self.sim.roster_of(x, y);
        let crew = self.sim.node_crew(&units);
        let cats: Vec<_> = crew.into_iter().map(|(e, _)| e).collect();
        let look = self.sim.nearest_mark(&cats, None);
        match look.aim {
            Some(aim) if look.why.is_empty() => {
                self.sim.sortie(vec![x, y], Vec::new(), spot_code(aim))
            }
            _ => false,
        }
    }

    fn raid(&mut self, (x, y): (i32, i32)) {
        let courted = self.courted();
        let offers = self.offers((x, y));
        let mut best: Vec<(i64, usize, i32)> = (offers.iter())
            .filter(|o| self.dares(o, courted))
            .map(|o| (self.worth(o, courted), o.def, o.site))
            .filter(|&(worth, ..)| worth > 0)
            .collect();
        best.sort_by_key(|&(worth, def, site)| (-worth, def, site));
        let guest = self.collector((x, y));
        for (_, def, site) in best {
            let joined = (guest.clone())
                .is_some_and(|cat| self.sim.launch_nodes(def, vec![x, y], vec![cat], site));
            if joined || self.sim.launch_node(def, x, y, site) {
                return;
            }
        }
    }

    /// Открытые группе заказы с их прогнозом.
    fn offers(&mut self, (x, y): (i32, i32)) -> Vec<Offer> {
        let plan = self.sim.outfit_plan();
        let mut node = self.sim.node_snap(x, y, String::new(), false, &plan);
        self.sim
            .name_refusals(&mut node, |s, def, aim| s.node_gate(def, x, y, aim));
        let missions = self.sim.world.resource::<MissionRules>().0.clone();
        let fixed = (node.orders.into_iter().enumerate())
            .filter(|(def, o)| o.why.is_empty() && !missions[*def].targeted())
            .map(|(def, o)| Offer {
                def,
                site: -1,
                share: o.cast.share,
                failed: o.cast.failed,
                harm: o.cast.harm,
                standing: o.cast.standing,
                fame: o.cast.fame,
                span: o.cast.road + o.cast.work + o.cast.back + o.cast.wait,
                loot: o.cast.loot,
            });
        let aimed = (node.aims.into_iter())
            .filter(|a| a.why.is_empty())
            .map(|a| Offer {
                def: a.def,
                site: a.spot,
                share: a.share,
                failed: a.failed,
                harm: a.harm,
                standing: a.standing,
                fame: a.fame,
                span: a.road + a.work + a.back + a.wait,
                loot: a.loot,
            });
        fixed.chain(aimed).collect()
    }

    /// Согласен ли стиль на риск и на ссору с фракцией.
    fn dares(&self, offer: &Offer, courted: Option<usize>) -> bool {
        let rule = &self.sim.world.resource::<MissionRules>().0[offer.def];
        let risk = match self.style {
            Style::Fighter => !offer.failed && offer.share >= 70,
            Style::Trader | Style::Scholar => !offer.failed && offer.harm == 0,
        };
        // Ссорятся ради новичка или когда запас доверия велик; бойцу всё равно.
        let peace = rule.against.is_none_or(|f| {
            let after = self.sim.world.resource::<Standing>().value_of(f) - offer.standing;
            self.style == Style::Fighter || after >= -40 || courted == rule.patron
        });
        risk && peace
    }

    /// Чего заказ стоит этому стилю за тысячу тиков.
    fn worth(&self, offer: &Offer, courted: Option<usize>) -> i64 {
        let rule = &self.sim.world.resource::<MissionRules>().0[offer.def];
        let price = |item: usize| i64::from(self.best(item, false).map_or(5, |b| b.1));
        let goods: i64 = (offer.loot.iter())
            .map(|&(item, n)| {
                let per = match (self.style, self.sim.items[item].id.as_str()) {
                    (Style::Scholar, "sample") => 60,
                    _ => price(item),
                };
                per * i64::from(n)
            })
            .sum();
        let fame = i64::from(offer.fame);
        let mut worth = match self.style {
            Style::Trader => goods + fame * 2,
            Style::Scholar => goods / 2 + fame * 4,
            Style::Fighter => goods / 4 + fame * 12,
        };
        // Своего и вход в базу не бросают.
        if rule.does(Effect::Free) || self.sim.missions[offer.def].id == "clear_entrance" {
            return i64::MAX / 4;
        }
        let proven = self.sim.duty_proven(offer.def);
        if !proven {
            worth *= KEEN;
        }
        // Очаг не ждёт: он растёт.
        if rule.on_blight() {
            worth *= KEEN;
        }
        if rule.patron.is_some() && rule.patron == courted {
            worth *= KEEN;
        }
        worth * 1000 / i64::from(offer.span.max(1))
    }

    /// Нужны ли ещё образцы.
    fn craves_samples(&mut self) -> bool {
        let want = if self.style == Style::Scholar { 30 } else { 15 };
        let left = (0..self.sim.research.len()).any(|def| !self.sim.topic_is_learned(def));
        let sample = self.item("sample");
        left && sample.is_some_and(|i| self.sim.in_storage(i) < want)
    }

    /// Умеет ли надетое на коте хоть что-то из `want`.
    fn able(&mut self, id: &str, want: u64) -> bool {
        let gear = self
            .sim
            .unit(id)
            .and_then(|e| self.sim.world.get::<Gear>(e));
        let items = self.sim.world.resource::<ItemRules>();
        gear.is_some_and(|g| g.items().any(|i| items.0[i].grants & want != 0))
    }

    /// Учёный с анализатором в придачу к группе: без прибора образцов с вылазки не везут.
    /// Занятого темой не отрываем.
    fn collector(&mut self, (x, y): (i32, i32)) -> Option<String> {
        if !self.craves_samples() {
            return None;
        }
        let mut q = self.sim.world.query::<&Research>();
        if q.iter(&self.sim.world).next().is_some() {
            return None;
        }
        let crew = self.sim.roster_of(x, y);
        if crew.iter().any(|id| self.able(id, u64::MAX)) {
            return None;
        }
        let free = self.sim.free_cats();
        let cat = free.into_iter().find(|id| self.able(id, u64::MAX))?;
        let ready = !self.sim.ready_crew(std::slice::from_ref(&cat)).is_empty();
        ready.then_some(cat)
    }

    /// Урок прибора: первый раз учёный идёт на него сам, дальше — когда образцов мало.
    fn send_sampler(&mut self) {
        if !self.craves_samples() {
            return;
        }
        let missions = self.sim.world.resource::<MissionRules>().0.clone();
        for (def, rule) in missions.iter().enumerate() {
            if rule.abilities == 0 || self.sim.mission_of(def).is_some() {
                continue;
            }
            let free = self.sim.free_cats();
            if let Some(cat) = free.into_iter().find(|id| self.able(id, rule.abilities)) {
                self.sim.launch_nodes(def, Vec::new(), vec![cat], -1);
            }
        }
    }
}
