//! Счёт обещанного: сколько увезут те, кто уже идёт. Один на обе раздачи и на
//! самого носильщика (§12.48, §12.49).

use bevy_ecs::prelude::*;

use crate::components::*;

/// Сколько кот унесёт за эту ходку. `cap` — его ноша (`ItemRules::load_of`);
/// `None` — без предела (§12.17).
pub(super) fn portion(cap: Option<i32>, want: i32) -> i32 {
    cap.map_or(want, |cap| want.min(cap))
}

/// Сколько он ещё возьмёт из `want`, когда при нём уже `have`. Не меньше нуля:
/// при нём бывает больше, чем влезает, — груз из файла ничто не режет (§12.17).
pub(super) fn portion_left(cap: Option<i32>, have: i32, want: i32) -> i32 {
    cap.map_or(want, |cap| want.min((cap - have).max(0)))
}

/// Сколько этого типа адресату не хватает; ноль — не нужен вовсе.
pub(super) fn need_of(miss: &[(usize, i32)], item: usize) -> i32 {
    miss.iter()
        .find(|&&(i, _)| i == item)
        .map_or(0, |&(_, n)| n)
}

/// Вычесть из недостачи то, что к адресату уже несут — в лапах или обещанием.
pub(super) fn less_incoming(miss: &mut Vec<(usize, i32)>, incoming: &[(usize, i32)]) {
    for &(item, count) in incoming {
        if let Some(slot) = miss.iter_mut().find(|(i, _)| *i == item) {
            slot.1 -= count;
        }
    }
    miss.retain(|&(_, n)| n > 0);
}

/// Сколько лежит в куче; кучи может уже не быть — тогда ноль.
pub(super) fn pile_count(stacks: &Query<(Entity, &Position, &Stack)>, pile: Entity) -> i32 {
    stacks.get(pile).map_or(0, |(_, _, s)| s.count)
}

/// Сколько из кучи уже обещано идущим к ней.
pub(super) fn claimed(promised: &[(Entity, i32)], pile: Entity) -> i32 {
    promised
        .iter()
        .find(|&&(e, _)| e == pile)
        .map_or(0, |&(_, n)| n)
}

/// Сколько из каждой кучи расписано на **уборку**: кот идёт за ней и унесёт
/// ходку. Считать это обязаны обе раздачи (§12.49): кучи у них общие, и
/// носильщик, не попавший в счёт, уносит лом из-под того, кто за ним приехал.
pub(super) fn tidy_promises<'a>(
    going: impl Iterator<Item = (&'a Haul, Option<&'a Carrying>, Option<i32>)>,
    stacks: &Query<(Entity, &Position, &Stack)>,
) -> Vec<(Entity, i32)> {
    let mut promised: Vec<(Entity, i32)> = Vec::new();
    for (haul, load, cap) in going {
        let (HaulTo::Store(Some(pile)) | HaulTo::Hand(Some(pile), _)) = haul.to else {
            continue;
        };
        // Гружёный идёт к ней добрать (§12.466): обещано то, что влезет в лапы
        // сверх груза.
        let have = load.map_or(0, |l| l.count);
        let trip = portion_left(cap, have, pile_count(stacks, pile));
        match promised.iter_mut().find(|(e, _)| *e == pile) {
            Some((_, n)) => *n += trip,
            None => promised.push((pile, trip)),
        }
    }
    promised
}
