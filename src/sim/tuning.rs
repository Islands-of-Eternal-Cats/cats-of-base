//! Ползунки геймдизайнера (§12.705): числа `pace:` и `food:` на ходу партии.
//!
//! Правила мир не сохраняет, и поправленные тоже: загруженная партия идёт по рулсету, а
//! правки возвращает вид — он помнит их в записи партии.

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use wasm_bindgen::prelude::*;

/// Больше этого ползунок не берёт: дальше сумма за партию не влезла бы в `i32`.
const KNOB_MAX: i32 = 1_000_000;

/// Число под ползунком. Шаг и потолок завала в правилах — байты.
enum Knob<'a> {
    Int(&'a mut i32),
    Byte(&'a mut u8),
}

/// Все ползунки: имя «раздел.поле», как в `core.yaml`, и само число. Список один на
/// чтение, правку и замер.
fn knobs<'a>(pace: &'a mut PaceRules, food: &'a mut FoodRules) -> [(&'static str, Knob<'a>); 14] {
    use Knob::{Byte, Int};
    [
        ("pace.build", Int(&mut pace.build)),
        ("pace.work", Int(&mut pace.work)),
        ("pace.treat", Int(&mut pace.treat)),
        ("pace.xp", Int(&mut pace.xp)),
        ("pace.step", Byte(&mut pace.step)),
        ("pace.clutter", Int(&mut pace.clutter)),
        ("pace.clutter_max", Byte(&mut pace.clutter_max)),
        ("pace.radio", Int(&mut pace.radio)),
        ("pace.pick_from", Int(&mut pace.pick_from)),
        ("pace.pick_until", Int(&mut pace.pick_until)),
        ("food.max", Int(&mut food.max)),
        ("food.drain", Int(&mut food.drain)),
        ("food.hungry", Int(&mut food.hungry)),
        ("food.starve", Int(&mut food.starve)),
    ]
}

#[wasm_bindgen]
impl Sim {
    /// Имена ползунков; значения в том же порядке едут в замере (`ProbeSnap::rules`).
    pub fn knob_names(&self) -> Vec<String> {
        (self.tuning().iter())
            .map(|(name, _)| name.to_string())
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
    pub(crate) fn tuning(&self) -> Vec<(&'static str, i32)> {
        let mut pace = self.world.resource::<PaceRules>().clone();
        let mut food = self.world.resource::<FoodRules>().clone();
        (knobs(&mut pace, &mut food).into_iter())
            .map(|(name, knob)| match knob {
                Knob::Int(n) => (name, *n),
                Knob::Byte(n) => (name, i32::from(*n)),
            })
            .collect()
    }

    pub(crate) fn retune(&mut self, edits: &[(String, i32)]) -> Result<(), String> {
        let mut pace = self.world.resource::<PaceRules>().clone();
        let mut food = self.world.resource::<FoodRules>().clone();
        let was = food.max;
        for (name, n) in edits {
            let Some((_, knob)) = (knobs(&mut pace, &mut food).into_iter()).find(|k| k.0 == name)
            else {
                return Err(format!("нет такого числа: {name}"));
            };
            match knob {
                Knob::Int(_) if *n > KNOB_MAX => {
                    return Err(format!("{name}: {n}, а можно не больше {KNOB_MAX}"));
                }
                Knob::Int(at) => *at = *n,
                Knob::Byte(at) => {
                    *at = u8::try_from(*n)
                        .map_err(|_| format!("{name}: {n}, а можно от 0 до {}", u8::MAX))?;
                }
            }
        }
        pace.check()?;
        // Голода в мире нет — включить его на ходу нельзя: сытости у котов не заведено.
        if was > 0 {
            food.check()?;
        } else if edits.iter().any(|(name, _)| name.starts_with("food.")) {
            return Err("голод в этом рулсете выключен".to_string());
        }

        let mut map = self.world.resource_mut::<BaseMap>();
        if map.step != pace.step {
            map.step = pace.step;
            map.walks.forget();
        }
        if food.max != was {
            self.stretch_food(was, food.max);
        }
        self.world.insert_resource(pace);
        self.world.insert_resource(food);
        Ok(())
    }

    /// Шкала сытости другой длины: кот остаётся сыт на ту же долю, иначе от одной правки
    /// вся база разом проголодалась бы. Длину помнят и правила, собранные по рулсету.
    fn stretch_food(&mut self, was: i32, max: i32) {
        for mut fed in self.world.query::<&mut Fed>().iter_mut(&mut self.world) {
            fed.0 = (i64::from(fed.0) * i64::from(max) / i64::from(was)) as i32;
        }
        let mut actions = self.world.resource_mut::<ActionRules>();
        for step in actions.0.iter_mut().flat_map(|a| &mut a.steps) {
            if step.scale == Scale::Food {
                step.stop = if step.stop == was {
                    max
                } else {
                    step.stop.min(max)
                };
                step.max = max;
            }
        }
        for drift in &mut self.world.resource_mut::<DriftRules>().0 {
            if drift.scale == Scale::Food {
                drift.max = max;
            }
        }
    }
}
