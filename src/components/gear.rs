//! Снаряжение и припасы. `Kit` и `Pack` — припасы на поясе и в рюкзаке (§12.660, §12.665);
//! сам рюкзак — обычная вещь в `Gear`.

use super::{Away, Carry};
use bevy_ecs::prelude::{Component, Has};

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

/// Какие припасы игрок велел коту носить (§12.499, §12.665): ячейка за ячейкой,
/// `(предмет, сколько)`. **Приписка, а не выдача**, как `Outfit` (§12.268): добирает кот
/// сам, ногами, а потраченное в поле — снова, когда вернётся. Конфигурация, в фильтрах
/// занятости её нет.
///
/// Пустая ячейка — ноль штук (предмет тогда ничего не значит: маркер вроде `usize::MAX`
/// разошёлся бы между хостом и 32-битным wasm в снимке).
#[derive(Component, Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct Kit {
    /// Пояс: не больше `FieldRules::pack` ячеек и не больше `pack` предмета штук в ячейке.
    pub(crate) belt: Vec<(usize, i32)>,
    /// Рюкзак: по штуке на место. Снятый рюкзак приписку не стирает — она ждёт
    /// следующего, а сверх его мест не действует (`room` у методов).
    pub(crate) bag: Vec<(usize, i32)>,
}

impl Kit {
    /// Непустые места рюкзака, которые в него влезают.
    fn stowed(&self, room: i32) -> impl Iterator<Item = &(usize, i32)> {
        let filled = self.bag.iter().take(room.max(0) as usize);
        filled.filter(|c| c.1 > 0)
    }

    /// Непустые ячейки при рюкзаке на `room` мест (`ItemRules::bag_room`).
    pub(crate) fn cells(&self, room: i32) -> impl Iterator<Item = &(usize, i32)> {
        self.belt
            .iter()
            .filter(|c| c.1 > 0)
            .chain(self.stowed(room))
    }

    /// Сколько штук предмета велено носить — по всем ячейкам.
    pub(crate) fn want(&self, item: usize, room: i32) -> i32 {
        self.cells(room).filter(|c| c.0 == item).map(|c| c.1).sum()
    }

    /// Сколько мест рюкзака отведено под припасы.
    pub(crate) fn booked(&self, room: i32) -> i32 {
        self.stowed(room).map(|c| c.1).sum()
    }
}

/// Что из припасов при коте — на поясе и в рюкзаке (§12.499, §12.665): `(предмет, сколько)`, по предмету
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

    /// Сколько штук лежит в рюкзаке (§12.665): сперва заполнен пояс, лишнее — за спиной.
    /// Тратят поэтому из рюкзака первым.
    pub(crate) fn in_bag(&self, kit: Option<&Kit>, room: i32) -> i32 {
        let over = (self.0.iter())
            .map(|&(item, n)| (n - kit.map_or(0, |k| k.want(item, 0))).max(0))
            .sum::<i32>();
        over.min(room)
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

/// Запрос на всё, от чего зависит ноша кота (`ItemRules::load_of`).
pub(crate) type Bears = (
    Option<&'static Carry>,
    Option<&'static Gear>,
    Option<&'static Kit>,
    Option<&'static Pack>,
    Has<Away>,
);

/// Кот глазами счёта ноши: лапы, надетое и припасы.
#[derive(Clone, Copy, Default)]
pub(crate) struct Bearer<'a> {
    pub(crate) carry: Option<&'a Carry>,
    pub(crate) gear: Option<&'a Gear>,
    pub(crate) kit: Option<&'a Kit>,
    pub(crate) pack: Option<&'a Pack>,
    pub(crate) away: bool,
}

type Borne<'a> = (
    Option<&'a Carry>,
    Option<&'a Gear>,
    Option<&'a Kit>,
    Option<&'a Pack>,
    bool,
);

impl<'a> From<Borne<'a>> for Bearer<'a> {
    fn from((carry, gear, kit, pack, away): Borne<'a>) -> Self {
        Bearer {
            carry,
            gear,
            kit,
            pack,
            away,
        }
    }
}
