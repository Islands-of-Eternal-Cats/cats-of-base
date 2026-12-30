//! Лежит раненым. Раздача и заживление — в `health`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, ToEntity, ToNumber};

/// Кот выбыл: лежит и заживает (§12.37).
///
/// Устроена как `Rest`, и по той же причине: раненого забирает не игрок и не
/// раздатчик, а его собственное состояние. Фаза отдельно не хранится — с `Path`
/// кот идёт в лазарет, без него уже лежит.
///
/// Разница со сном одна и существенная: ранение **срывает начатое**, каким бы
/// оно ни было. Уставший доделывает (§12.20), раненый — нет: тем и отличается
/// «устал» от «не может».
#[derive(Component)]
pub(crate) struct Healing {
    /// Занятая койка: клетка, к которой кот идёт или на которой уже лежит.
    /// `None` — лёг там, где стоял: лазарета нет или до него не добраться.
    /// Занятость живёт здесь, а не отдельным claim, — ровно как у лежанки
    /// и парты (§12.20, §12.18): снимается вместе с задачей.
    pub(crate) spot: Option<(i32, i32)>,
    /// Медик, который сейчас над ним работает; `None` — заживает сам, медленно.
    /// Это тот же `assignee`, что у чертежа и темы: раненый — разметка работы,
    /// которую выставил не игрок, а мир (§12.37).
    pub(crate) medic: Option<Entity>,
    /// Сколько заживления за тик добавляет израсходованная на него аптечка
    /// (§12.47); ноль — аптечки не было. Она же и признак «уже потратили»:
    /// склад платит один раз за раненого, а не каждый тик.
    ///
    /// Перевязка держится до конца лечения, даже если медика увели: аптечку
    /// израсходовали, и отобрать прибавку значило бы отменить эту трату.
    pub(crate) kit: i32,
}

/// Лечение в файле: медик — номером.
#[derive(Serialize, Deserialize)]
pub(crate) struct HealingDto {
    spot: Option<(i32, i32)>,
    medic: Option<u32>,
    kit: i32,
}

impl Task for Healing {
    const WORD: &'static str = "heal";
    const LABEL: Option<[&str; 2]> = Some(["идёт в лазарет", "лежит: раны заживают"]);
    type Dto = HealingDto;

    fn save(&self, at: ToNumber) -> Option<HealingDto> {
        Some(HealingDto {
            spot: self.spot,
            medic: self.medic.and_then(at),
            kit: self.kit,
        })
    }

    fn load(dto: &HealingDto, at: ToEntity) -> Option<Self> {
        Some(Healing {
            spot: dto.spot,
            medic: dto.medic.and_then(at),
            kit: dto.kit,
        })
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Healing {
            spot: Some((4, 5)),
            medic: Some(e),
            kit: 8,
        }
    }
}
