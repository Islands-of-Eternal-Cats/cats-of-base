//! Карта штаба в снимке: участки, очаги, логова, знакомые фракции.

use crate::components::*;
use crate::hex::{Hex, spot_code};
use crate::missions::faction_is_met;
use crate::places::place_step_in;
use crate::sim::Sim;
use crate::sites::{Step, site_step};
use crate::snapshot::{CellSnap, PlaceSnap, SiteSnap};

impl Sim {
    /// Карта внешнего мира (§12.198). Прогноз считает ядро — тем же
    /// `next_step`, каким шагает система роста: посчитай его вид, и карта
    /// однажды пообещает одно, а очаг сядет в другое место (инвариант 14).
    pub(super) fn site_snaps(&self) -> Vec<SiteSnap> {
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
    }

    /// Заражённые гексы подробно (§12.495): что ни красное, то цель.
    pub(super) fn blight_cell_snaps(&self) -> Vec<CellSnap> {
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
    }

    /// Места (§12.631) и затишье по видам.
    pub(crate) fn place_snaps(&self, tick: u64) -> (Vec<PlaceSnap>, Vec<u64>) {
        let rules = self.world.resource::<PlaceRules>();
        let places = self.world.resource::<MapPlaces>();
        let blights = self.world.resource::<Blights>();
        let snaps = (places.cells.iter())
            .map(|p| {
                let step = place_step_in(rules, places, blights, p).filter(|_| p.known);
                let top = rules.0.get(p.kind).map_or(1, PlaceKind::top);
                let order = rules.0.get(p.kind).and_then(|k| k.order);
                let rule = order
                    .filter(|_| p.known)
                    .and_then(|def| Some(((def, Some(p.at)), self.rule_at(def, Some(p.at))?)));
                PlaceSnap {
                    at: p.at,
                    code: spot_code(p.at),
                    kind: p.kind,
                    slot: rules.slot_of(p).map_or(-1, |s| s as i32),
                    known: p.known,
                    by: match p.by {
                        None => "",
                        Some(Found::Squad) => "squad",
                        Some(Found::Patron) => "patron",
                        Some(Found::Grown) => "grown",
                    },
                    rank: if p.known { p.rank } else { 0 },
                    seen: tick.saturating_sub(p.since),
                    held: blights.at(p.at).is_some(),
                    step: match step {
                        None => "",
                        Some(_) if p.rank < top => "grow",
                        Some(_) => "send",
                    },
                    step_in: step.unwrap_or(0),
                    reserve: rule.as_ref().and_then(|(at, r)| self.reserve_snap(*at, r)),
                    shared: rule
                        .as_ref()
                        .is_some_and(|(at, r)| self.raid_is_shared(*at, r, None)),
                }
            })
            .collect();
        let lulls = (0..rules.0.len())
            .map(|kind| places.clock(kind).map_or(0, |c| c.lull))
            .collect();
        (snaps, lulls)
    }

    /// Знакомство с фракцией (§12.214) — **из журнала вылазок**, а не из
    /// самой репутации: та знаковая и умеет вернуться в ноль, а знакомство
    /// закрываться не умеет (тот же довод, что у `Seen`, §12.131). Журнал
    /// пишется там же, где двигается репутация (§12.43), значит это одно и
    /// то же событие, и второго флага заводить не на чем.
    pub(super) fn factions_met(&self) -> Vec<bool> {
        let done = self.world.resource::<Raids>();
        let begun = self.world.resource::<Reserves>();
        let rules = self.world.resource::<MissionRules>();
        (0..self.factions.len())
            .map(|f| faction_is_met(rules, done, begun, f))
            .collect()
    }
}
