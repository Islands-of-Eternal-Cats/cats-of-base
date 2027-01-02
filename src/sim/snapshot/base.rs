//! База в снимке: чертежи, кучи, ящики, классы.

use crate::components::*;
use crate::jobs::site_clutter;
use crate::map::BaseMap;
use crate::needs::class_load;
use crate::sim::Sim;
use crate::slots::seats_at;
use crate::snapshot::{BinSnap, BlueprintSnap, ClassSnap, NeedSnap, StackSnap};
use crate::study::class_sizes;

impl Sim {
    /// Чертежи: сколько сделано, довезли и чего не хватает.
    pub(super) fn blueprint_snaps(&mut self) -> Vec<BlueprintSnap> {
        let mut blueprints = Vec::new();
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
                total: self.world.resource::<PaceRules>().build,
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
        blueprints
    }

    /// Кучи пола и склада, вместе с состоянием вещей в них.
    pub(super) fn stack_snaps(&mut self) -> Vec<StackSnap> {
        let mut stacks = Vec::new();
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
        stacks
    }

    /// Наборы ящиков едут как есть: ресурс уже отсортирован по клетке, и
    /// второй порядок наружу заводить не на чем (§12.195).
    pub(super) fn bin_snaps(&self) -> Vec<BinSnap> {
        self.world
            .resource::<Bins>()
            .0
            .iter()
            .map(|(x, y, items)| BinSnap {
                x: *x,
                y: *y,
                accepts: items.clone(),
            })
            .collect()
    }

    /// Классы у мест учителя (§12.287): парты того же объекта, кто учит,
    /// сколько сидит и во что это встаёт учителю. Тем же `class_sizes` и
    /// `class_load`, какими считает `tire`, — иначе «устаёт ×2» в панели
    /// разошлось бы с тем, что учитель тратит на деле.
    pub(super) fn class_snaps(&mut self) -> Vec<ClassSnap> {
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
    }

    /// Есть ли на базе хоть одна клетка с ёмкостью (§12.215). Считаем по
    /// карте, как `shops` и `posts`: «склада нет» и «склад пуст» — разные
    /// ответы, и путать их нельзя.
    pub(super) fn store_count(&self) -> i32 {
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        map.cells
            .iter()
            .filter(|&&t| tiles.capacity_of(t) > 0)
            .count() as i32
    }

    /// Журнал застройки (§12.220) наружу: дверь «Наука» и статья о науке ждут
    /// первой достроенной лаборатории — монотонно, снос её не прячет.
    pub(super) fn tiles_built(&self) -> Vec<bool> {
        let map = self.world.resource::<BaseMap>();
        (0..self.world.resource::<TileRules>().0.len())
            .map(|def| map.was_erected(def as i16))
            .collect()
    }
}
