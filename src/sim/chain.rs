//! Цепочка целей: группа, закончив дело, берёт следующее прямо в поле (§12.676).
//!
//! Ворота и прогноз — те же, что у приказа отряду снаружи (`field_gate_full`,
//! `field_forecast`), выбор — тот же, что дома (`duty_pick`).

use super::Sim;
use super::repeat::{Duty, DutyLook};
use crate::components::*;
use crate::hex::Hex;
use crate::missions::{turn_home, with_load_left};
use crate::sites::targets_of;
use bevy_ecs::prelude::*;

impl Sim {
    /// Развести группы, которым пора решать, что дальше: отработали, раскрыли «?»,
    /// лишились цели в пути или исполнили приказ игрока. Есть дело по дороге — берут
    /// его, нет — домой.
    pub(super) fn steer_groups(&mut self) {
        for (e, _) in self.at_crossroads() {
            if !self.world.get::<Mission>(e).is_some_and(|m| m.gone) {
                // Кто-то уже за шлюзом — распускать поздно (как у `recall`): выйдут все
                // и повернут.
                if !self.crew_of(e).iter().any(|&(_, away)| away) {
                    self.disband(e);
                }
                continue;
            }
            if self.rule_view(|s| s.chain_on(e)) {
                continue;
            }
            let pace = self.mission_pace(e);
            let sites = self.world.resource::<SiteRules>().clone();
            if let Some(mut m) = self.world.get_mut::<Mission>(e) {
                // Спрашивают один раз: отказавшись, группа идёт домой.
                m.sure = false;
                if m.field.goal != Goal::Home {
                    let mut field = m.field.clone();
                    turn_home(&mut field, &mut m, &sites, pace);
                    m.field = field;
                }
            }
        }
    }

    /// Вылазки групп на развилке, по столу. Ведёт ли отряд группа, говорит
    /// `Mission::sure`: обязанности с неё могли и снять, пока она шла. Исполнивший приказ
    /// игрока этой отметки не несёт — он на развилке, только пока обязанности стоят.
    fn at_crossroads(&mut self) -> Vec<(Entity, (i32, i32))> {
        let mut q = self.world.query::<(Entity, &Mission)>();
        let marks = self.marks();
        let whole = self.whole_groups();
        let auto = self.world.resource::<AutoRaids>();
        let mut out: Vec<(Entity, (i32, i32))> = (q.iter(&self.world))
            .filter(|(_, m)| !m.field.camp)
            .filter(|(e, m)| {
                if m.done() {
                    return m.sure;
                }
                let Some(stop) = m.heading().filter(|_| m.field.goal == Goal::Stand) else {
                    return false;
                };
                let arrived = m.gone && !m.field.moving();
                if m.sure {
                    arrived || !marks.iter().any(|mark| mark.seen_from(stop))
                } else {
                    arrived && whole.contains(e) && m.teams().any(|(x, y)| auto.runs(x, y))
                }
            })
            .map(|(e, m)| (e, m.node))
            .collect();
        out.sort_by_key(|&(_, node)| node);
        out
    }

    /// Вылазки, где идёт одна группа целиком и никого больше. Прочими после приказа
    /// распоряжается игрок: обязанности не уводят ни чужих котов, ни половину группы.
    fn whole_groups(&mut self) -> Vec<Entity> {
        let mut q = self.world.query::<(Option<&Squad>, Option<&Enlisted>)>();
        let cats: Vec<_> = (q.iter(&self.world))
            .map(|(squad, team)| (squad.map(|s| s.0), team.map(|t| t.spot)))
            .filter(|(squad, team)| squad.is_some() || team.is_some())
            .collect();
        let mut q = self.world.query::<(Entity, &Mission)>();
        (q.iter(&self.world))
            .filter(|(_, m)| m.joined.is_empty())
            .filter(|&(e, m)| {
                m.crew.is_some_and(|team| {
                    (cats.iter()).all(|&(squad, of)| (squad == Some(e)) == (of == Some(team)))
                })
            })
            .map(|(e, _)| e)
            .collect()
    }

    /// Взять следующее дело, если оно есть.
    fn chain_on(&mut self, e: Entity) -> bool {
        let Some((rule, field)) = self.world.get::<Mission>(e).and_then(|m| {
            // Без стола ходят только рядом с базой: приказов снаружи такие не слышат.
            let (x, y) = m.crew.filter(|_| !m.solo)?;
            let rule = self.world.resource::<AutoRaids>().rule(x, y)?;
            Some((rule.clone(), m.field.clone()))
        }) else {
            return false;
        };
        let politics = self.politics();
        let looks = self.field_looks(e, &rule, &field, &politics);
        match self.duty_pick(&rule, &looks, &politics) {
            Some((Duty::Order(def), spot)) => self.lead_to(e, def, spot, true),
            Some((Duty::Scout, Some(aim))) => {
                self.walk_to(e, aim);
                if let Some(mut m) = self.world.get_mut::<Mission>(e) {
                    m.sure = true;
                }
                true
            }
            _ => false,
        }
    }

    /// Обязанности глазами группы снаружи. Только то, что появилось на карте:
    /// постоянное место никуда не денется, а взятое без возврата оно держало бы группу
    /// в поле, пока не кончатся силы.
    fn field_looks(
        &mut self,
        e: Entity,
        rule: &AutoSquad,
        field: &Field,
        politics: &super::repeat::Politics,
    ) -> Vec<DutyLook> {
        let aims: Vec<(usize, Hex)> = {
            let rules = self.world.resource::<MissionRules>();
            (rule.orders.iter())
                .filter(|&&def| rules.0.get(def).is_some_and(MissionRule::targeted))
                .flat_map(|&def| {
                    targets_of(
                        rules,
                        self.world.resource::<SiteRules>(),
                        self.world.resource::<Blights>(),
                        self.world.resource::<MapPlaces>(),
                        def,
                    )
                    .into_iter()
                    .map(move |at| (def, at))
                })
                .collect()
        };
        let cats: Vec<Entity> = self.crew_of(e).into_iter().map(|(cat, _)| cat).collect();
        let roomy = self.has_room(&cats, field);
        let mut looks = Vec::new();
        for (def, at) in aims {
            let Some(cast) = self.field_forecast(e, field, def, Some(at)) else {
                continue;
            };
            let gate = self.field_gate_full(e, def, Some(at)).0;
            let packed = (self.rule_at(def, Some(at))).is_some_and(|r| r.packed());
            let why = match gate {
                "" if packed && !roomy => "full".to_string(),
                gate => self.duty_why(
                    def,
                    gate,
                    (cast.share, cast.failed, cast.standing),
                    &cast.loot,
                    politics,
                ),
            };
            looks.push(DutyLook {
                duty: Duty::Order(def),
                spot: Some(at),
                road: cast.road,
                // Набираются заново только постоянные места, а их тут нет.
                scant: false,
                why,
            });
        }
        if rule.scout {
            looks.push(self.nearest_mark(&cats, Some((e, field))).into());
        }
        looks
    }

    /// Осталась ли хоть половина ноши: ради горсти крюк не делают.
    fn has_room(&self, cats: &[Entity], field: &Field) -> bool {
        let traits = self.traits_of(cats);
        let Some(full) = traits.load else {
            return true;
        };
        (with_load_left(traits, field).load).is_some_and(|left| left * 2 >= full)
    }
}
