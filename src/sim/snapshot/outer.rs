//! Карта штаба в снимке: участки, очаги, логова, знакомые фракции.

use crate::components::*;
use crate::hex::{Hex, spot_code};
use crate::lairs::lair_step_in;
use crate::missions::faction_is_met;
use crate::sim::Sim;
use crate::sites::{Step, site_step};
use crate::snapshot::{CellSnap, LairSnap, SiteSnap, VeinSnap};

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

    /// Логова (§12.552): о нераскрытом — только место и как давно видели.
    pub(super) fn lair_snaps(&self, tick: u64) -> (Vec<LairSnap>, u64) {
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
                    route: {
                        let sites = self.world.resource::<SiteRules>();
                        sites.2.route(sites.1, l.at)
                    },
                }
            })
            .collect();
        (snaps, lairs.lull)
    }

    /// Жилы (§12.620).
    pub(super) fn vein_snaps(&self) -> Vec<VeinSnap> {
        let blights = self.world.resource::<Blights>();
        let veins = self.world.resource::<Veins>();
        (veins.cells.iter())
            .map(|v| VeinSnap {
                at: v.at,
                code: spot_code(v.at),
                kind: v.kind,
                held: blights.at(v.at).is_some(),
            })
            .collect()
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
