//! Рынок в снимке: сделки, курсы, правила сбыта.

use crate::components::*;
use crate::sim::Sim;
use crate::snapshot::{DealSnap, PriceSnap, SaleSnap};

impl Sim {
    pub(super) fn deal_snaps(&mut self) -> Vec<DealSnap> {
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
    }

    /// Курсы считаются тем же `quote`, которым посчитается заказ, — двух
    /// арифметик цены быть не должно (§12.44).
    pub(super) fn price_snaps(&self) -> Vec<PriceSnap> {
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
    }

    /// Правила автопродажи: по одному на предмет, и покупатель — поле
    /// правила (§12.88). Отдельным списком, а не полем в строке курса: строк
    /// у предмета столько, сколько сторон им торгует, а правило одно.
    pub(super) fn sale_snaps(&self) -> Vec<SaleSnap> {
        self.world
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
            .collect()
    }
}
