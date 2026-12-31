//! Разведка: группа сама ездит к видимым «?» (§12.675).
//!
//! Едет отрядом без заказа — тем же `march_out`, что «Дойти сюда» игрока. Раскрывают
//! место, как и всегда, `grow_places` и `note_sites`: своего раскрытия здесь нет.

use super::Sim;
use crate::components::*;
use crate::hex::{Hex, hex_distance};
use bevy_ecs::prelude::*;

/// Знак «?» на карте штаба.
#[derive(Clone, Copy)]
pub(super) struct Mark {
    at: Hex,
    /// С какого расстояния раскрывается: место видно с соседнего гекса, до участка
    /// надо дойти (§12.554, §12.565).
    sight: i32,
}

impl Mark {
    /// Раскроет ли его отряд, вставший на этом гексе.
    pub(super) fn seen_from(&self, stop: Hex) -> bool {
        hex_distance(self.at, stop) <= self.sight
    }
}

/// Куда группе ехать на разведку или почему не едет.
pub(super) struct ScoutLook {
    pub(super) aim: Option<Hex>,
    /// Дорога туда, в тиках.
    pub(super) road: i32,
    /// Пусто — ехать можно; иначе тег: `none` — «?» на карте нет, `taken` — к ним уже
    /// едут, прочее — ворота выхода.
    pub(super) why: &'static str,
}

impl Sim {
    /// Все видимые «?»: неразведанные участки и нераскрытые места. О месте, чей заказ ещё
    /// не открывался, карта молчит (§12.552) — молчит и разведка.
    pub(super) fn marks(&self) -> Vec<Mark> {
        let met = self.world.resource::<SitesMet>();
        let sites = &self.world.resource::<SiteRules>().0;
        let places = self.world.resource::<MapPlaces>();
        let unmet = (sites.iter().enumerate())
            .filter(|&(i, _)| !met.met(i))
            // Участок под местом, которое не подпускает: дойти не дадут, и группа
            // ездила бы туда вечно.
            .filter(|(_, s)| self.go_stop(None, s.at) == s.at)
            .map(|(_, s)| Mark { at: s.at, sight: 0 });
        let hidden = (places.cells.iter())
            .filter(|p| !p.known && places.clock(p.kind).is_some_and(|c| c.awake))
            .map(|p| Mark { at: p.at, sight: 1 });
        unmet.chain(hidden).collect()
    }

    /// Ближайший «?», до которого группа дойдёт и вернётся. Знак, к которому уже идёт
    /// отряд без заказа, второй группы не ждёт — чей бы тот отряд ни был.
    pub(super) fn scout_look(&mut self, rule: &AutoSquad) -> ScoutLook {
        let no = |why| ScoutLook {
            aim: None,
            road: 0,
            why,
        };
        if crate::sites::home_overgrown(
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
        ) {
            return no("blight");
        }
        if self.exit_cells_of().is_empty() {
            return no("exit");
        }
        if rule.table.is_none() {
            return no("tables");
        }
        let units = self.rule_view(|s| s.roster_of(rule.team.0, rule.team.1));
        let cats: Vec<Entity> = self.node_crew(&units).into_iter().map(|(e, _)| e).collect();
        self.nearest_mark(&cats, None)
    }

    /// Ближайший посильный «?» для этих котов: от базы или от точки, где их отряд
    /// снаружи.
    pub(super) fn nearest_mark(
        &mut self,
        cats: &[Entity],
        out: Option<(Entity, &Field)>,
    ) -> ScoutLook {
        let marks = self.marks();
        let bare = marks.is_empty();
        let me = out.map(|(e, _)| e);
        let mut q = self.world.query::<(Entity, &Mission)>();
        let stops: Vec<Hex> = (q.iter(&self.world))
            .filter(|&(e, m)| Some(e) != me && m.field.goal == Goal::Stand)
            .filter_map(|(_, m)| m.heading())
            .collect();
        let pace = self.hex_pace(cats);
        let from = out.map(|(_, field)| field);
        (marks.into_iter())
            .filter(|mark| !stops.iter().any(|&s| mark.seen_from(s)))
            .map(|mark| {
                let stop = self.go_stop(from.map(|f| (f, pace)), mark.at);
                let plan = self.go_plan(cats, from, stop);
                ScoutLook {
                    aim: Some(mark.at),
                    road: plan.road,
                    why: plan.why,
                }
            })
            .min_by_key(|l| (!l.why.is_empty(), l.road, l.aim))
            .unwrap_or(ScoutLook {
                aim: None,
                road: 0,
                why: if bare { "none" } else { "taken" },
            })
    }

    /// Отправить группу на разведку.
    pub(super) fn send_scouts(&mut self, rule: &AutoSquad, aim: Hex) {
        let team = rule.team;
        let sent = self.rule_view(|s| {
            let units = s.roster_of(team.0, team.1);
            s.march_out(&units, &[team], Some(aim), rule.table)
        });
        if let Some(mut m) = sent.and_then(|e| self.world.get_mut::<Mission>(e)) {
            m.sure = true;
        }
    }
}
