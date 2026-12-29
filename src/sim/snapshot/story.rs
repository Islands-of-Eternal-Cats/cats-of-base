//! Записка и лента новостей в снимке.

use crate::components::*;
use crate::sim::Sim;
use crate::snapshot::{NewsSnap, NoteSnap};
use crate::timeline::{ready_for, revealed};

impl Sim {
    /// Записка. Что игрок знает о будущем — решает ядро: до `reveal` детали
    /// в снапшот просто не кладутся (§4.6, §12.28).
    pub(super) fn note_snaps(&self, tick: u64) -> Vec<NoteSnap> {
        let mut notes = Vec::new();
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
        notes
    }

    /// Лента едет целиком: она ограничена `NEWS_MAX`, а какая новость ещё
    /// свежая — решает вид по `tick` и `news` из `meta` (§12.120).
    pub(super) fn news_snaps(&self) -> Vec<NewsSnap> {
        self.world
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
                    NewsKind::Vein => "vein",
                },
                def: n.def,
                opened: n.opened,
                at: n.at,
            })
            .collect()
    }
}
