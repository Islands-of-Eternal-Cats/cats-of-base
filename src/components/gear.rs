//! Снаряжение и пояс. `Kit` и `Pack` до §12.660 звались рюкзаком; теперь это припасы на поясе.

use bevy_ecs::prelude::Component;

/// Что на коте надето, в порядке надевания (§12.29): индексы палитры `items:`.
///
/// Не инвентарь: предмет надет либо нет, класть в него нечего (§12.21). Компонента
/// нет — кот не экипирован вовсе, и это нормальное состояние, а не недостача.
///
/// Это **счёт**, а не состояние штуки (§12.317): сколько выходов осталось у
/// надетого комбинезона, знает сама вещь (`Thing` с `Place::Worn` и `Wear`).
/// До §12.317 прочность жила здесь (`Worn::left`), и снятая вещь её теряла.
#[derive(Component, Clone, Default)]
pub(crate) struct Gear(pub(crate) Vec<usize>);

impl Gear {
    /// Индексы надетого.
    pub(crate) fn items(&self) -> impl Iterator<Item = usize> + '_ {
        self.0.iter().copied()
    }

    /// Надета ли вещь этого типа.
    pub(crate) fn has(&self, item: usize) -> bool {
        self.0.contains(&item)
    }
}

/// Что игрок велел коту носить — **приписка**, а не задача (§12.268): типы вещей,
/// без повторов. Форма та же, что у `Enlisted` и `Posted`, и в фильтрах занятости
/// её нет. Потерянную вещь (провал, износ) кот добирает сам, пока приписка стоит.
///
/// **Личной вещи здесь не бывает никогда** (§12.256): она не решение игрока, а
/// свойство кота, и снять её обычным образом нельзя.
#[derive(Component, Default, Clone)]
pub(crate) struct Outfit(pub(crate) Vec<usize>);

/// Что игрок велел коту носить на поясе (§12.499): ячейка за ячейкой,
/// `(предмет, сколько)`, не больше `FieldRules::pack` ячеек и не больше
/// `pack` предмета штук в ячейке; пустая ячейка — ноль штук (предмет тогда
/// ничего не значит: маркер вроде `usize::MAX` разошёлся бы между хостом и
/// 32-битным wasm в снимке). **Приписка, а не выдача**, как `Outfit`
/// (§12.268): добирает кот сам, ногами, а потраченное в поле — снова, когда
/// вернётся. Конфигурация, в фильтрах занятости её нет.
#[derive(Component, Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct Kit(pub(crate) Vec<(usize, i32)>);

impl Kit {
    /// Сколько штук предмета велено носить — по всем ячейкам.
    pub(crate) fn want(&self, item: usize) -> i32 {
        self.0
            .iter()
            .filter(|&&(i, n)| i == item && n > 0)
            .map(|(_, n)| n)
            .sum()
    }
}

/// Что из припасов у кота на поясе (§12.499): `(предмет, сколько)`, по предмету
/// одна запись. Тратится в поле само, по порогам (`missions::use_pack`).
#[derive(Component, Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct Pack(pub(crate) Vec<(usize, i32)>);

impl Pack {
    /// Сколько штук предмета при коте.
    pub(crate) fn has(&self, item: usize) -> i32 {
        self.0
            .iter()
            .find(|(i, _)| *i == item)
            .map_or(0, |&(_, n)| n)
    }

    /// Положить штуки, складывая одинаковое; порядок — по предмету.
    pub(crate) fn put(&mut self, item: usize, n: i32) {
        match self.0.iter_mut().find(|(i, _)| *i == item) {
            Some((_, c)) => *c += n,
            None => {
                self.0.push((item, n));
                self.0.sort_unstable();
            }
        }
    }

    /// Вынуть штуки; опустевшая запись уходит.
    pub(crate) fn take(&mut self, item: usize, n: i32) {
        if let Some((_, c)) = self.0.iter_mut().find(|(i, _)| *i == item) {
            *c -= n;
        }
        self.0.retain(|&(_, c)| c > 0);
    }
}
