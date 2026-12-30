//! Слот — это объект, а не клетка (§12.161).
//!
//! Счётность §12.55 («комната = слот») до §12.160 держалась на **клетках**:
//! сколько клеток с ролью, столько параллельных тем, заказов, сделок и вылазок.
//! Пока постройка была клеткой, это совпадало с намерением; с объектом-штампом
//! перестало — лаборатория из трёх клеток дала бы три темы вместо одной темы на
//! три места, то есть ровно противоположное задуманному.
//!
//! Правило одно и общее на четыре механики: **клетки роли, принадлежащие одному
//! объекту, считаются одним слотом**, а клетка, не принадлежащая никакому, —
//! слотом сама по себе. Второе не оговорка совместимости, а тот же принцип:
//! одиночная клетка и есть объект из одной клетки, и стартовая застройка,
//! выложенная рамкой, продолжает считаться ровно как считалась.
//!
//! Отсюда же и то, чем счётность перестала быть дисциплиной автора рулсета
//! (§12.160): гараж, заложенный залом 6×4 **штампом**, даёт одну вылазку, а не
//! двадцать четыре. Залом из отдельных клеток — по-прежнему двадцать четыре, и
//! это честно: игрок построил двадцать четыре гаража.

use std::collections::HashSet;

use bevy_ecs::prelude::*;
use bevy_ecs::system::SystemParam;

use crate::components::{Structure, StructureRules, TileRules};
use crate::map::BaseMap;

/// Кому принадлежит клетка: номер объекта или `NONE`.
///
/// Плоский массив по карте, а не `HashMap`: спрашивают его в обходах всей
/// карты, и порядок обхода обязан оставаться фиксированным (§11).
pub(crate) struct Owners {
    width: i32,
    height: i32,
    cells: Vec<i32>,
    /// Недостроен ли объект: хоть одна клетка штампа ещё не та, что в сетке
    /// (§12.282). По номеру объекта, как `cells`.
    unfinished: Vec<bool>,
    /// Свободные слоты объекта (§12.283), по номеру объекта. Клеток карты они
    /// объекту не отдают: пол под ними ничей, объект его только держит.
    slots: Vec<Vec<(i32, i32)>>,
    /// Порядок постановки объекта (§12.284), по номеру объекта.
    serials: Vec<u32>,
}

/// Клетка ничьих объектов — сама себе слот.
const NONE: i32 = -1;

impl Owners {
    /// Разметить карту по объектам. `list` — `(def, anchor, rot, serial)`
    /// каждого объекта в мире; номер объекта = его место в этом списке.
    ///
    /// Список приходит параметром, а не из мира: зовут это и системы (у них
    /// `Query`), и фасад (у него `World`), а второй способ узнать, где стоят
    /// объекты, разошёлся бы с первым (инвариант 14).
    pub(crate) fn of(
        map: &BaseMap,
        rules: &StructureRules,
        list: impl Iterator<Item = (usize, (i32, i32), u8, u32)>,
    ) -> Self {
        let mut owners = Owners {
            width: map.width,
            height: map.height,
            cells: vec![NONE; (map.width * map.height) as usize],
            unfinished: Vec::new(),
            slots: Vec::new(),
            serials: Vec::new(),
        };
        for (n, (def, anchor, rot, serial)) in list.enumerate() {
            owners.serials.push(serial);
            let Some(rule) = rules.0.get(def) else {
                owners.unfinished.push(false);
                owners.slots.push(Vec::new());
                continue;
            };
            owners.slots.push(rule.slots_at(anchor, rot));
            let mut unfinished = false;
            for ((x, y), tile) in rule.stamp(anchor, rot) {
                if let Some(i) = owners.index(x, y) {
                    owners.cells[i] = n as i32;
                }
                unfinished |= !rule.holds(tile, map.tile_at(x, y));
            }
            owners.unfinished.push(unfinished);
        }
        owners
    }

    fn index(&self, x: i32, y: i32) -> Option<usize> {
        (x >= 0 && y >= 0 && x < self.width && y < self.height)
            .then(|| (y * self.width + x) as usize)
    }

    fn at(&self, x: i32, y: i32) -> i32 {
        self.index(x, y).map_or(NONE, |i| self.cells[i])
    }

    /// Порядок постановки объекта, которому принадлежит клетка (§12.284);
    /// `None` — клетка ничья.
    pub(crate) fn serial_at(&self, x: i32, y: i32) -> Option<u32> {
        let n = self.at(x, y);
        (n != NONE).then(|| self.serials[n as usize])
    }

    /// Достроена ли роль на клетке (§12.282): клетка ничья — сама себе объект и
    /// достроена, иначе достроен ли весь её объект. Одно выражение на слоты
    /// (`slot_cells`) и на парты: недостроенная большая парта учила бы.
    pub(crate) fn finished_at(&self, x: i32, y: i32) -> bool {
        let n = self.at(x, y);
        n == NONE || !self.unfinished[n as usize]
    }

    /// Клетки объекта `n` в порядке обхода карты.
    fn cells_of(&self, n: i32) -> Vec<(i32, i32)> {
        (0..self.height)
            .flat_map(|y| (0..self.width).map(move |x| (x, y)))
            .filter(|&(x, y)| self.at(x, y) == n)
            .collect()
    }
}

/// Места у ячейки: клетки роли того же объекта, **на которых можно стоять**
/// (§12.163).
///
/// Число мест нигде не написано числом — оно и есть форма объекта: сколько в
/// лаборатории проходимых клеток роли, столько учёных над темой и работает.
/// Второе поле «сколько мест» разошлось бы с формой на первой же правке
/// контента, а глухие клетки штампа отсекаются сами — в клетке, на которой не
/// стоят, некому и работать (§12.142).
///
/// Клетка вне объекта даёт одно место — себя: она и есть объект из одной
/// клетки, и лаборатория, выложенная рамкой, ведёт себя ровно как до §12.160.
///
/// У объекта со свободными слотами (§12.283) места — его слоты, на которых
/// можно стоять: клетки роли там глухие (стол), а сидят вокруг.
pub(crate) fn seats_at(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    at: (i32, i32),
    role: fn(&TileRules, i16) -> bool,
) -> Vec<(i32, i32)> {
    let standable = |(x, y): (i32, i32)| {
        let t = map.tile_at(x, y);
        role(tiles, t) && !tiles.is_solid(t)
    };
    let owner = owners.at(at.0, at.1);
    if owner == NONE {
        return if standable(at) { vec![at] } else { Vec::new() };
    }
    // У объекта со свободными слотами места — **слоты** (§12.283): роль несёт
    // сам объект (стол брифинга), а сидят вокруг него на полу.
    let slots = &owners.slots[owner as usize];
    if !slots.is_empty() {
        return slots
            .iter()
            .copied()
            .filter(|&(x, y)| {
                let t = map.tile_at(x, y);
                t >= 0 && !tiles.is_solid(t)
            })
            .collect();
    }
    owners
        .cells_of(owner)
        .into_iter()
        .filter(|&xy| standable(xy))
        .collect()
}

/// Клетки роли в порядке обхода карты, схлопнутые по объектам (§12.161).
///
/// Недостроенный объект слота не даёт вовсе (§12.282): пока хоть одна клетка
/// штампа не та, что в сетке, его роли на карте ещё нет.
///
/// От объекта в список попадает **первая** его клетка роли по тому же обходу,
/// остальные не попадают вовсе. Порядок фиксирован, значит и номер отряда, и
/// очередь ячеек остаются детерминированными (§11).
///
/// `role` — свойство тайла, а не отдельная палитра: одно выражение обслуживает
/// лабораторию, мастерскую, торговый пост и гараж, и пятая механика со
/// счётностью обязана прийти сюда же, а не завести свой обход.
pub(crate) fn slot_cells(
    map: &BaseMap,
    tiles: &TileRules,
    owners: &Owners,
    role: fn(&TileRules, i16) -> bool,
) -> Vec<(i32, i32)> {
    let mut seen: HashSet<i32> = HashSet::new();
    let mut out = Vec::new();
    for y in 0..map.height {
        for x in 0..map.width {
            if !role(tiles, map.tile_at(x, y)) {
                continue;
            }
            let owner = owners.at(x, y);
            if owner != NONE && !seen.insert(owner) {
                continue; // этот объект уже дал свой слот
            }
            // **Слот — достроенный объект** (§12.282). Клетки штампа строятся
            // порознь, и дешёвые встают раньше дорогих: стулья места брифинга
            // бесплатны, а стол ждёт деталь, — и недостроенный стол уже звал
            // набирать отряд. То же у большой лаборатории: места без столов —
            // не лаборатория.
            if !owners.finished_at(x, y) {
                continue;
            }
            out.push((x, y));
        }
    }
    out
}

/// Карта базы и объекты на ней — одним параметром системы (§12.646).
///
/// Кто считает слоты и места, тому нужны все четыре: клетки, роли тайлов, штампы и
/// их постановка. Врозь это четыре параметра из шестнадцати, что даёт системе bevy.
#[derive(SystemParam)]
pub(crate) struct Rooms<'w, 's> {
    pub(crate) map: Res<'w, BaseMap>,
    pub(crate) tiles: Res<'w, TileRules>,
    structures: Res<'w, StructureRules>,
    placed: Query<'w, 's, &'static Structure>,
}

impl Rooms<'_, '_> {
    /// Разметка по объектам: тот же `Owners::of`, но берущий список из запроса.
    /// Фасад строит её из `World` своим путём — выражение при этом одно.
    ///
    /// Обходит карту, поэтому зовут её **раз на систему**, а не на кота.
    pub(crate) fn owners(&self) -> Owners {
        Owners::of(
            &self.map,
            &self.structures,
            self.placed
                .iter()
                .map(|s| (s.def, s.anchor, s.rot, s.serial)),
        )
    }
}
