//! Замер партии для геймдизайнера (§12.704): только читает мир.

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::movement::{Busy, JOB_NAP};
use crate::needs::Toil;
use crate::snapshot::{CatsProbe, LevelProbe, ProbeSnap};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Строка замера. Когда её снимать, решает воркер.
    pub fn probe(&mut self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.probe_row())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

impl Sim {
    pub(crate) fn probe_row(&mut self) -> ProbeSnap {
        let (cats, jobs) = self.probe_cats();
        let [energy, food, health] = self.probe_levels();
        let stock: Vec<[i32; 3]> = (self.stock().iter())
            .map(|s| [s.stored, s.loose, s.booked])
            .collect();
        let used: i32 = (self.storage_piles().iter()).map(|&(_, _, n)| n).sum();
        let trips = (self.world.query::<&Mission>().iter(&self.world))
            .filter(|m| m.gone)
            .count() as u32;
        let world = &self.world;
        let tiles = world.resource::<TileRules>();
        let room = (world.resource::<BaseMap>().cells.iter())
            .map(|&t| tiles.capacity_of(t))
            .sum();
        let techs = world.resource::<Techs>();
        ProbeSnap {
            run: world.resource::<Seed>().0,
            tick: world.resource::<SimTime>().tick,
            cats,
            jobs,
            stock,
            room: [used, room],
            money: world.resource::<Money>().0,
            earned: world.resource::<Earned>().0,
            fame: world.resource::<Fame>().0,
            standing: (0..self.factions.len())
                .map(|f| world.resource::<Standing>().value_of(f))
                .collect(),
            energy,
            food,
            health,
            topics: (self.research.iter().enumerate())
                .filter(|(_, t)| techs.knows(&t.id))
                .map(|(i, _)| i)
                .collect(),
            goals: (world.resource::<Goals>().0.iter())
                .map(|t| t.def)
                .collect(),
            raids: world.resource::<RaidTally>().0.clone(),
            trips,
            rules: self.tuning().into_iter().map(|(_, n)| n).collect(),
        }
    }

    /// Занятия — тем же `Busy` и `Toil`, что карточка кота и расход бодрости.
    fn probe_cats(&mut self) -> (CatsProbe, Vec<(&'static str, u32)>) {
        let mut q =
            (self.world).query_filtered::<(&Position, Doing), bevy_ecs::prelude::With<UnitId>>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let mut cats = CatsProbe::default();
        let mut jobs: BTreeMap<&'static str, u32> = BTreeMap::new();
        for (p, doing) in q.iter(&self.world) {
            let bed = tiles.rest_of(map.tile_at(p.x, p.y)) > 0;
            let busy = Busy::of(&doing, bed);
            let side = match Toil::of(&busy) {
                _ if busy.away => &mut cats.away,
                Toil::Walking => &mut cats.walk,
                Toil::Idle => &mut cats.idle,
                // Дремота — простой на лежанке, а не отдых по нужде (§12.710).
                Toil::Lying if busy.job == JOB_NAP => &mut cats.nap,
                Toil::Lying => &mut cats.rest,
                // Раненый лежит, хотя бодрость тратит, как за делом.
                Toil::Working if busy.job == <Healing as Task>::WORD => &mut cats.rest,
                Toil::Working => &mut cats.work,
            };
            *side += 1;
            if !busy.away && !busy.moving && !busy.job.is_empty() {
                *jobs.entry(busy.job).or_default() += 1;
            }
        }
        (cats, jobs.into_iter().collect())
    }

    /// Бодрость, сытость и здоровье всех котов; `None` — шкалы в мире нет.
    fn probe_levels(&mut self) -> [Option<LevelProbe>; 3] {
        let maxes = [
            self.world.resource::<NeedRules>().max,
            self.world.resource::<FoodRules>().max,
            self.world.resource::<HealthRules>().max,
        ];
        let mut q = (self.world).query::<(Option<&Energy>, Option<&Fed>, Option<&Health>)>();
        let mut levels: [Vec<i32>; 3] = Default::default();
        for (energy, fed, health) in q.iter(&self.world) {
            let now = [energy.map(|e| e.0), fed.map(|f| f.0), health.map(|h| h.0)];
            for (row, n) in levels.iter_mut().zip(now) {
                row.extend(n);
            }
        }
        std::array::from_fn(|i| {
            let (row, max) = (&levels[i], i64::from(maxes[i]));
            let min = *row.iter().min()?;
            if max <= 0 {
                return None;
            }
            let sum: i64 = row.iter().map(|&n| i64::from(n)).sum();
            Some(LevelProbe {
                mean: (sum * 100 / (max * row.len() as i64)) as i32,
                min: (i64::from(min) * 100 / max) as i32,
            })
        })
    }
}
