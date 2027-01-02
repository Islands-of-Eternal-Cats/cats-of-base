//! Ползунки геймдизайнера (§12.705–§12.707): числа темпа, шкал кота и мебели на ходу
//! партии.
//!
//! Правила мир не сохраняет, и поправленные тоже: загруженная партия идёт по рулсету, а
//! правки возвращает вид — он помнит их в записи партии.

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use wasm_bindgen::prelude::*;

/// Потолок уровня и потолок скорости за тик: дальше сумма за вылазку не влезла бы в `i32`.
const LEVEL: i32 = 1_000_000;
const RATE: i32 = 1_000;

/// Правила, которые правят ползунками.
#[derive(Clone)]
struct Tuned {
    pace: PaceRules,
    food: FoodRules,
    needs: NeedRules,
    health: HealthRules,
    beds: Vec<Bed>,
}

/// Лежанка или койка: тайл с `rest` или `heal` и его числа.
#[derive(Clone)]
struct Bed {
    tile: usize,
    id: String,
    rest: i32,
    wake: i32,
    heal: i32,
}

/// Число под ползунком и его потолок. Шаг и потолок завала в правилах — байты.
enum Knob<'a> {
    Int(&'a mut i32, i32),
    Byte(&'a mut u8),
}

impl Tuned {
    fn of(sim: &Sim) -> Tuned {
        let world = &sim.world;
        let tiles = &world.resource::<TileRules>().0;
        Tuned {
            beds: (sim.palette.iter().zip(tiles).enumerate())
                .filter(|(_, (_, t))| t.rest > 0 || t.heal > 0)
                .map(|(tile, (def, t))| Bed {
                    tile,
                    id: def.id.clone(),
                    rest: t.rest,
                    wake: t.wake,
                    heal: t.heal,
                })
                .collect(),
            pace: world.resource::<PaceRules>().clone(),
            food: world.resource::<FoodRules>().clone(),
            needs: world.resource::<NeedRules>().clone(),
            health: world.resource::<HealthRules>().clone(),
        }
    }

    /// Все ползунки: имя «раздел.поле», как в `core.yaml` (у мебели — «tiles.запись.поле»),
    /// и само число. Список один на
    /// чтение, правку и замер.
    fn knobs(&mut self) -> Vec<(String, Knob<'_>)> {
        use Knob::{Byte, Int};
        let Tuned {
            pace,
            food,
            needs,
            health,
            beds,
        } = self;
        let common = [
            ("pace.build", Int(&mut pace.build, LEVEL)),
            ("pace.work", Int(&mut pace.work, LEVEL)),
            ("pace.treat", Int(&mut pace.treat, RATE)),
            ("pace.xp", Int(&mut pace.xp, RATE)),
            ("pace.step", Byte(&mut pace.step)),
            ("pace.clutter", Int(&mut pace.clutter, LEVEL)),
            ("pace.clutter_max", Byte(&mut pace.clutter_max)),
            ("pace.radio", Int(&mut pace.radio, RATE)),
            ("pace.pick_from", Int(&mut pace.pick_from, RATE)),
            ("pace.pick_until", Int(&mut pace.pick_until, RATE)),
            ("food.max", Int(&mut food.max, LEVEL)),
            ("food.drain", Int(&mut food.drain, RATE)),
            ("food.hungry", Int(&mut food.hungry, LEVEL)),
            ("food.starve", Int(&mut food.starve, 100)),
            ("energy.max", Int(&mut needs.max, LEVEL)),
            ("energy.drain", Int(&mut needs.drain, RATE)),
            ("energy.walk", Int(&mut needs.walk, RATE)),
            ("energy.idle", Int(&mut needs.idle, RATE)),
            ("energy.tired", Int(&mut needs.tired, LEVEL)),
            ("energy.critical", Int(&mut needs.critical, LEVEL)),
            ("energy.floor", Int(&mut needs.floor, LEVEL)),
            ("energy.floor_wake", Int(&mut needs.floor_wake, LEVEL)),
            ("energy.class", Int(&mut needs.class, RATE)),
            ("health.max", Int(&mut health.max, LEVEL)),
            ("health.hurt", Int(&mut health.hurt, LEVEL)),
            ("health.mend", Int(&mut health.mend, LEVEL)),
        ];
        let mut out: Vec<_> = common.map(|(name, k)| (name.to_string(), k)).into();
        for bed in beds {
            let id = &bed.id;
            if bed.rest > 0 {
                out.push((format!("tiles.{id}.rest"), Int(&mut bed.rest, LEVEL)));
                out.push((format!("tiles.{id}.wake"), Int(&mut bed.wake, LEVEL)));
            }
            if bed.heal > 0 {
                out.push((format!("tiles.{id}.heal"), Int(&mut bed.heal, LEVEL)));
            }
        }
        out
    }

    fn set(&mut self, name: &str, n: i32) -> Result<(), String> {
        let Some((_, knob)) = self.knobs().into_iter().find(|k| k.0 == name) else {
            return Err(format!("нет такого числа: {name}"));
        };
        match knob {
            Knob::Int(_, cap) if n > cap => Err(format!("{name}: {n}, а можно не больше {cap}")),
            Knob::Int(at, _) => {
                *at = n;
                Ok(())
            }
            Knob::Byte(at) => {
                *at = u8::try_from(n)
                    .map_err(|_| format!("{name}: {n}, а можно от 0 до {}", u8::MAX))?;
                Ok(())
            }
        }
    }

    /// Мебель, с которой кот не отдохнул бы. `was` — прежняя: ноль в скорости снимает с
    /// тайла само место, поэтому на ходу его не поставить.
    fn check_beds(&self, was: &Tuned) -> Result<(), String> {
        for (bed, old) in self.beds.iter().zip(&was.beds) {
            let id = &bed.id;
            for (key, n, before) in [("rest", bed.rest, old.rest), ("heal", bed.heal, old.heal)] {
                if before > 0 && n < 1 {
                    return Err(format!("tiles.{id}.{key}: {n}, а нужно не меньше 1"));
                }
            }
            if bed.wake < 0 {
                return Err(format!(
                    "tiles.{id}.wake: {}, а нужно не меньше 0",
                    bed.wake
                ));
            }
            // Встал бы всё ещё уставшим и тут же лёг обратно.
            if bed.wake > 0 && bed.wake <= self.needs.tired {
                return Err(format!(
                    "tiles.{id}.wake: {}, а должно быть выше energy.tired",
                    bed.wake
                ));
            }
        }
        Ok(())
    }

    /// Полная длина шкалы кота; своих шкал рулсета ползунки не трогают.
    fn full(&self, scale: Scale) -> Option<i32> {
        match scale {
            Scale::Energy => Some(self.needs.max),
            Scale::Food => Some(self.food.max),
            Scale::Health => Some(self.health.max),
            Scale::Meter(_) => None,
        }
    }
}

#[wasm_bindgen]
impl Sim {
    /// Имена ползунков; значения в том же порядке едут в замере (`ProbeSnap::rules`).
    pub fn knob_names(&self) -> Vec<String> {
        (self.tuning().iter())
            .map(|(name, _)| name.clone())
            .collect()
    }

    /// Поменять числа. Берутся все разом или ни одного; отказ — словами.
    pub fn tune(&mut self, names: Vec<String>, values: Vec<i32>) -> Result<(), JsValue> {
        let edits: Vec<_> = names.into_iter().zip(values).collect();
        self.retune(&edits).map_err(|e| JsValue::from_str(&e))
    }
}

impl Sim {
    /// Ползунки и где они стоят.
    pub(crate) fn tuning(&self) -> Vec<(String, i32)> {
        let mut now = Tuned::of(self);
        (now.knobs().into_iter())
            .map(|(name, knob)| match knob {
                Knob::Int(n, _) => (name, *n),
                Knob::Byte(n) => (name, i32::from(*n)),
            })
            .collect()
    }

    pub(crate) fn retune(&mut self, edits: &[(String, i32)]) -> Result<(), String> {
        let was = Tuned::of(self);
        let mut new = was.clone();
        for (name, n) in edits {
            new.set(name, *n)?;
        }
        // Проверяем тронутое: в схеме тестов соседний раздел бывает пуст. Выключенную
        // механику на ходу не включить: шкалы у котов не заведено.
        let touched = |section: &str| edits.iter().any(|(name, _)| name.starts_with(section));
        let gauge = |section: &str, max: i32, check: Result<(), String>| match touched(section) {
            true if max <= 0 => Err(format!("{section}max: шкала в этом рулсете выключена")),
            true => check,
            false => Ok(()),
        };
        new.pace.check()?;
        gauge("food.", was.food.max, new.food.check())?;
        gauge("energy.", was.needs.max, new.needs.check())?;
        gauge("health.", was.health.max, new.health.check())?;
        if touched("energy.") || touched("tiles.") {
            new.check_beds(&was)?;
        }
        let steps = self.fit_actions(&was, &new)?;

        let mut map = self.world.resource_mut::<BaseMap>();
        if map.step != new.pace.step {
            map.step = new.pace.step;
            map.walks.forget();
        }
        let mut actions = self.world.resource_mut::<ActionRules>();
        for (step, (stop, max)) in actions.0.iter_mut().flat_map(|a| &mut a.steps).zip(steps) {
            (step.stop, step.max) = (stop, max);
        }
        for drift in &mut self.world.resource_mut::<DriftRules>().0 {
            drift.max = new.full(drift.scale).unwrap_or(drift.max);
        }
        if touched("tiles.") {
            let mut tiles = self.world.resource_mut::<TileRules>();
            for bed in &new.beds {
                let tile = &mut tiles.0[bed.tile];
                (tile.rest, tile.wake, tile.heal) = (bed.rest, bed.wake, bed.heal);
            }
        }
        self.stretch_levels(&was, &new);
        self.world.insert_resource(new.pace);
        self.world.insert_resource(new.food);
        self.world.insert_resource(new.needs);
        self.world.insert_resource(new.health);
        Ok(())
    }

    /// Пороги действий на месте (§12.640) при новых шкалах: `(stop, max)` на каждый шаг.
    /// Не влезли или довели бы кота до раны — отказ, как при загрузке рулсета
    /// (`Ruleset::check_actions`).
    fn fit_actions(&self, was: &Tuned, new: &Tuned) -> Result<Vec<(i32, i32)>, String> {
        let actions = self.world.resource::<ActionRules>();
        (actions.0.iter().flat_map(|a| &a.steps))
            .map(|s| {
                let Some(max) = new.full(s.scale) else {
                    return Ok((s.stop, s.max));
                };
                // «До полной» и остаётся до полной.
                let to_full = s.tick > 0 && Some(s.stop) == was.full(s.scale);
                let stop = if to_full { max } else { s.stop };
                if s.start > max || stop > max || (to_full && s.start >= max) {
                    return Err(format!(
                        "полная шкала {max}, а занятие кота рассчитано на {}",
                        s.start.max(stop)
                    ));
                }
                let hurts = s.scale == Scale::Health && s.tick < 0;
                if hurts && stop + s.tick < new.health.hurt {
                    return Err(format!(
                        "health.hurt: {}, а занятие доводит здоровье до {stop}",
                        new.health.hurt
                    ));
                }
                Ok((stop, max))
            })
            .collect()
    }

    /// Шкала другой длины: кот остаётся бодр, сыт и здоров на ту же долю, иначе от одной
    /// правки вся база разом легла бы спать или лечиться.
    fn stretch_levels(&mut self, was: &Tuned, new: &Tuned) {
        let stretch = |level: &mut i32, was: i32, max: i32| {
            if was != max && was > 0 {
                *level = (i64::from(*level) * i64::from(max) / i64::from(was)) as i32;
            }
        };
        let mut q =
            (self.world).query::<(Option<&mut Energy>, Option<&mut Fed>, Option<&mut Health>)>();
        for (energy, fed, health) in q.iter_mut(&mut self.world) {
            if let Some(mut level) = energy {
                stretch(&mut level.0, was.needs.max, new.needs.max);
            }
            if let Some(mut level) = fed {
                stretch(&mut level.0, was.food.max, new.food.max);
            }
            if let Some(mut level) = health {
                stretch(&mut level.0, was.health.max, new.health.max);
            }
        }
    }
}
