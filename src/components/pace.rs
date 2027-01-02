//! Темп игры: числа, общие на всю базу, а не на запись палитры (§12.703).

use bevy_ecs::prelude::Resource;
use serde::Deserialize;

/// Раздел `pace:` рулсета — он же правило мира. Пропущенное поле берётся из `Default`,
/// и по нему же живут синтетические схемы тестов.
#[derive(Resource, Debug, Deserialize, Clone)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct PaceRules {
    /// Очков работы, чтобы возвести или снести один тайл.
    pub(crate) build: i32,
    /// Очков работы за тик на нулевом навыке, +1 за уровень (§12.17). Общая скорость
    /// стройки, науки и производства.
    ///
    /// Работа считается в очках, а не в тиках, ради гранулярности: при `progress += 1`
    /// минимальный шаг навыка — двукратное ускорение.
    pub(crate) work: i32,
    /// Сколько здоровья за тик добавляет пришедший медик на нулевом навыке, +1 за
    /// уровень «Медицины».
    pub(crate) treat: i32,
    /// Очков опыта за тик работы. За тик, а не за готовый тайл: так опыт не зависит от
    /// того, кто доделал чужой чертёж.
    pub(crate) xp: i32,
    /// Тиков на чистый шаг по базе. В мире живёт копией в `BaseMap::step`: цену шага
    /// карта считает сама.
    pub(crate) step: u8,
    /// Сколько штук в куче стоит одного лишнего тика на шаг (§12.35, §12.248).
    pub(crate) clutter: i32,
    /// Потолок задержки от завала в тиках: без него склад, высыпанный в коридор, встал бы
    /// стеной.
    pub(crate) clutter_max: u8,
    /// Сколько процентов скорости дороги даёт очко дежурства у рации (§12.277).
    pub(crate) radio: i32,
    /// Бодрость в процентах полной, с которой дежурный подхватывает отряд без связи
    /// (§12.515).
    pub(crate) pick_from: i32,
    /// И та, на которой он встаёт. Порогов два, чтобы он не бегал между рацией и
    /// лежанкой; нижний оставляет запас на новую вылазку.
    pub(crate) pick_until: i32,
}

impl Default for PaceRules {
    fn default() -> Self {
        PaceRules {
            build: 120,
            work: 10,
            treat: 2,
            xp: 1,
            step: 2,
            clutter: 4,
            clutter_max: 6,
            radio: 25,
            pick_from: 75,
            pick_until: 50,
        }
    }
}

impl PaceRules {
    /// Числа, с которыми игра встала бы или поделила на ноль.
    pub(crate) fn check(&self) -> Result<(), String> {
        let least = [
            ("build", self.build),
            ("work", self.work),
            ("step", self.step.into()),
            ("clutter", self.clutter),
        ];
        if let Some((name, n)) = least.iter().find(|&&(_, n)| n < 1) {
            return Err(format!("{name}: {n}, а нужно не меньше 1"));
        }
        let signed = [
            ("treat", self.treat),
            ("xp", self.xp),
            ("radio", self.radio),
            ("pick_until", self.pick_until),
        ];
        if let Some((name, n)) = signed.iter().find(|&&(_, n)| n < 0) {
            return Err(format!("{name}: {n}, а меньше нуля нельзя"));
        }
        if self.pick_until >= self.pick_from {
            return Err("pick_until должен быть ниже pick_from".to_string());
        }
        Ok(())
    }
}
