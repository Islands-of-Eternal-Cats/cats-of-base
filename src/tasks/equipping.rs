//! Идёт за снаряжением. Кому что достанется и примерка — в `gear`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, ToEntity, ToNumber};

/// Кот идёт за вещью из шаблона (§12.34).
///
/// Куча-источник хранится сущностью, а не клеткой: клетку кот и так получает
/// маршрутом, а вот **та ли это куча**, проверяется только по сущности —
/// разошлись бы иначе «пришёл куда шёл» и «взял что хотел».
#[derive(Component)]
pub(crate) struct Equipping {
    /// Что надевает: индекс палитры `items:`.
    pub(crate) item: usize,
    /// Куча, из которой берёт. Могла исчезнуть, пока кот шёл, — это промах, а
    /// не ошибка (§12.15).
    pub(crate) pile: Entity,
    /// Кладёт в рюкзак столько штук (§12.499); ноль — надевает одну вещь.
    pub(crate) pack: i32,
}

/// Поход за вещью в файле: куча — номером.
#[derive(Serialize, Deserialize)]
pub(crate) struct EquippingDto {
    item: usize,
    pile: u32,
    pack: i32,
}

impl Task for Equipping {
    const WORD: &'static str = "equip";
    const LABEL: Option<[&str; 2]> = Some(["идёт за снаряжением", "снаряжается"]);
    type Dto = EquippingDto;

    fn save(&self, at: ToNumber) -> Option<EquippingDto> {
        Some(EquippingDto {
            item: self.item,
            pile: at(self.pile)?,
            pack: self.pack,
        })
    }

    fn load(dto: &EquippingDto, at: ToEntity) -> Option<Self> {
        Some(Equipping {
            item: dto.item,
            pile: at(dto.pile)?,
            pack: dto.pack,
        })
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Equipping {
            item: 6,
            pile: e,
            pack: 2,
        }
    }
}
