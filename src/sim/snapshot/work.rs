//! Работа в снимке: наука, производство, найм.

use crate::components::*;
use crate::map::BaseMap;
use crate::sim::Sim;
use crate::slots::seats_at;
use crate::snapshot::{
    CraftSnap, NeedSnap, RecipeSnap, RecruitSnap, ResearchSnap, StockSnap, TopicSnap,
};
use bevy_ecs::prelude::*;

impl Sim {
    /// Кандидаты: открыт ли, доверяют ли, чего не хватает.
    pub(super) fn recruit_snaps(&mut self, stock: &[StockSnap]) -> Vec<RecruitSnap> {
        let fame = self.world.resource::<Fame>().0;
        let mut recruits = Vec::new();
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
        recruits
    }

    /// Идущие темы — карточки окна «Наука» и лабораторий.
    pub(super) fn research_snaps(&mut self) -> Vec<ResearchSnap> {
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
        // Порядок — **по клетке** (§12.132): обход ECS зависит от истории
        // вставок (§11), и до §12.132 это скрывала единственность темы. Без
        // сортировки карточки тем переставлялись бы под курсором.
        research.sort_by_key(|r| (r.y, r.x));
        research
    }

    /// Видимость снаряжения и доменов (§12.268, §12.196) — отдельно от тегов
    /// отказа: те отвечают «почему нельзя», эти — «есть ли это у игрока».
    pub(super) fn gear_open(&self) -> Vec<bool> {
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        let seen = self.world.resource::<Seen>();
        (0..items.0.len())
            .map(|i| crate::gear::outfit_known(items, techs, seen, i))
            .collect()
    }

    pub(super) fn skills_open(&self, tiles_open: &[bool]) -> Vec<bool> {
        let rules = self.world.resource::<SkillRules>();
        let tiles = self.world.resource::<TileRules>();
        let map = self.world.resource::<BaseMap>();
        (0..rules.0.len())
            .map(|k| {
                rules.taught_cap(k) > 0
                    && (0..tiles.0.len()).any(|t| {
                        tiles.teaches(t as i16, k) && (tiles_open[t] || map.was_erected(t as i16))
                    })
            })
            .collect()
    }

    /// Все темы палитры: что открыто и чего ждёт.
    pub(super) fn topic_snaps(&mut self) -> Vec<TopicSnap> {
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
        topics
    }

    /// Заказы мастерских.
    pub(super) fn craft_snaps(&mut self) -> Vec<CraftSnap> {
        let mut crafting = Vec::new();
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
        // Порядок обхода сущностей ECS зависит от истории вставок и
        // недетерминирован (§11): без сортировки список заказов в панели
        // перетасовывался бы сам собой, а у мира из снимка порядок был бы свой.
        // Ключ — **клетка**, как у сделок (§12.81): рецепт заказы больше не
        // различает (§12.96), а закрывшийся сосед переставлял бы строки под
        // курсором игрока.
        crafting.sort_by_key(|c| (c.y, c.x));
        crafting
    }

    /// Рецепты: открыт ли, есть ли станок, сколько база потянет.
    pub(super) fn recipe_snaps(&mut self, crafting: &[CraftSnap]) -> Vec<RecipeSnap> {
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
        recipes
    }
}
