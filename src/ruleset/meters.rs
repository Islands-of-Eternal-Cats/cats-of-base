//! Свои шкалы кота и действия на месте (§12.634, §12.640).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Своя шкала кота (§12.634). Чего в записи нет, того шкала не умеет.
#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct MeterDef {
    pub(crate) id: String,
    #[serde(default)]
    pub(crate) label: String,
    /// Полная шкала; с ней кот и приходит.
    pub(crate) max: i32,
    /// Ниже этого свободный кот идёт восполнять сам. Ноль — не ходит.
    #[serde(default)]
    pub(crate) low: i32,
    /// На сколько шкала меняется за тик на базе — по занятию кота.
    #[serde(default)]
    pub(crate) tick: MeterTick,
    /// Во сколько раз быстрее горит бодрость, пока шкала пуста. Ноль — даром.
    #[serde(default)]
    pub(crate) starve: i32,
    /// Как шкала выглядит и какими словами зовётся — только для вида.
    #[serde(default)]
    pub(crate) look: MeterLookDef,
}

/// Действие на месте (§12.640): кот сам идёт к тайлу, когда того просят его шкалы, и
/// двигает их, пока не пора вставать.
#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ActionDef {
    pub(crate) id: String,
    #[serde(default)]
    pub(crate) label: String,
    /// `id` тайла, на котором это делают. Место на одного кота.
    pub(crate) tile: String,
    /// Кот встаёт на само место. Иначе — рядом, как у алтаря.
    #[serde(default)]
    pub(crate) onto: bool,
    /// `{ шкала: что с ней }`: `energy`, `food`, `health` или своя из `meters:`.
    pub(crate) scales: BTreeMap<String, ActionScaleDef>,
    #[serde(default)]
    pub(crate) look: ActionLookDef,
}

/// Что действие делает со шкалой. Восполняемая (`tick` больше нуля) зовёт кота на уровне
/// `start` и ниже, а отпускает на `stop`. Та, что тратится, пускает с уровня `start` и
/// выше, а на `stop` поднимает. Разрыв между ними не даёт коту бегать туда-сюда.
#[derive(Debug, Deserialize, Clone, Copy, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ActionScaleDef {
    pub(crate) tick: i32,
    pub(crate) start: i32,
    /// Не сказано — до полной. У той, что тратится, обязателен.
    #[serde(default)]
    pub(crate) stop: Option<i32>,
}

/// Слова карточки кота: «идёт» и «делает». Пусто — общие, из имени действия.
#[derive(Debug, Deserialize, Clone, Serialize, Default)]
#[serde(deny_unknown_fields, default)]
pub(crate) struct ActionLookDef {
    pub(crate) going: String,
    pub(crate) doing: String,
}

impl ActionLookDef {
    pub(super) fn or(self, going: String, doing: String) -> Self {
        let pick = |own: String, common| if own.is_empty() { common } else { own };
        ActionLookDef {
            going: pick(self.going, going),
            doing: pick(self.doing, doing),
        }
    }
}

/// Ход шкалы от занятия кота (§12.640) — то же, что `tick` у своей шкалы, но для любой:
/// «здоровье понемногу возвращается во сне».
#[derive(Debug, Deserialize, Clone, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DriftDef {
    pub(crate) id: String,
    pub(crate) scale: String,
    pub(crate) tick: MeterTick,
}

/// Перемена шкалы за тик: больше нуля — копится, меньше — тратится.
#[derive(Debug, Deserialize, Clone, Copy, Serialize, Default)]
#[serde(deny_unknown_fields, default)]
pub(crate) struct MeterTick {
    pub(crate) work: i32,
    pub(crate) walk: i32,
    pub(crate) idle: i32,
    pub(crate) sleep: i32,
}

/// Подача шкалы (§12.634): ядро её не читает. Пустое слово вид заменяет общим.
#[derive(Debug, Deserialize, Clone, Serialize, Default)]
#[serde(deny_unknown_fields, default)]
pub(crate) struct MeterLookDef {
    /// Цвет полоски.
    pub(crate) tint: String,
    /// Слово под полоской: ниже `low`; на нуле.
    pub(crate) low: String,
    pub(crate) empty: String,
    /// Занятие кота: идёт к месту; стоит у него.
    pub(crate) going: String,
    pub(crate) filling: String,
}
