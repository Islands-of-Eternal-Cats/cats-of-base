//! Кучи на полу: положить, слить, снять с пустоты.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::{BaseMap, DIRS};
use crate::things::{Pick, ThingsMut, shift};

/// Приводит кучи в порядок: снимает их с пустоты и сливает те, что оказались
/// на одной клетке.
///
/// **Пустота.** Кот сносит клетку, стоя на шаг ближе к берегу, возврат ложится
/// под него — и следующая волна убирает эту клетку вместе с кучей. Сдвиг на
/// соседний пол — тот же ответ, что и у кота в яме (§12.10), и по той же
/// причине: пустоту не пересечь, значит куча в ней недостижима. Разница в том,
/// что кот виден флагом `stuck`, а «лом провалился в дыру» читался бы как
/// молчаливая пропажа материала. Шаг ровно один: куча возникает только под
/// котом, а он стоит на полу. Соседа нет — куча остаётся в яме, обратимо.
///
/// **Двойники.** `spill` не видит куч, заспавненных в этом же тике через
/// `Commands`, поэтому два кота, сдавшие одинаковый груз на одну клетку, создают
/// две кучи — сливаем; живут двойники не дольше тика. Кучи **разных** типов на
/// одной клетке двойниками не считаются и остаются лежать рядом (§12.21).
pub(crate) fn settle_stacks(
    map: Res<BaseMap>,
    mut commands: Commands,
    mut stacks: Query<(Entity, &mut Position, &mut Stack, Option<&ToStore>)>,
    // Вещи (§12.317) переезжают вместе с кучей: место у них — клетка.
    mut things: ThingsMut,
) {
    // Первая куча своего типа на клетке остаётся, остальные вливаются в неё.
    let mut keepers: Vec<(((i32, i32), usize), Entity, bool)> = Vec::new();
    let mut moves: Vec<(Entity, (i32, i32))> = Vec::new();
    let mut merges: Vec<(Entity, Entity, i32, bool, (i32, i32), (i32, i32), usize)> = Vec::new();

    for (e, pos, stack, mark) in stacks.iter() {
        let Some(home) = home_of(&map, (pos.x, pos.y)) else {
            continue; // замуровано вместе с ямой — обратимо
        };
        let home = (home, stack.item);
        match keepers.iter().find(|(cell, ..)| *cell == home) {
            // Пометка переживает слияние: иначе жест игрока молча пропадал бы.
            Some(&(_, keeper, kept_mark)) => merges.push((
                e,
                keeper,
                stack.count,
                mark.is_some() && !kept_mark,
                (pos.x, pos.y),
                home.0,
                stack.item,
            )),
            None => {
                keepers.push((home, e, mark.is_some()));
                if (pos.x, pos.y) != home.0 {
                    moves.push((e, home.0));
                }
            }
        }
    }

    for (e, to) in moves {
        if let Ok((_, mut pos, stack, _)) = stacks.get_mut(e) {
            shift(
                &mut things,
                Place::Floor(pos.x, pos.y),
                Place::Floor(to.0, to.1),
                stack.item,
                stack.count,
                Pick::Spent,
            );
            pos.x = to.0;
            pos.y = to.1;
        }
    }
    for (e, keeper, count, pass_mark, from, to, item) in merges {
        shift(
            &mut things,
            Place::Floor(from.0, from.1),
            Place::Floor(to.0, to.1),
            item,
            count,
            Pick::Spent,
        );
        if let Ok((_, _, mut stack, _)) = stacks.get_mut(keeper) {
            stack.count += count;
        }
        if pass_mark {
            commands.entity(keeper).insert(ToStore);
        }
        commands.entity(e).despawn();
    }
}

/// Клетка, на которой куче место: своя, если на ней есть пол, иначе первый
/// сосед с полом. Порядок `DIRS` фиксирован, значит выбор детерминирован (§11).
///
/// Меряется **пол, а не проходимость** (§12.142). Полка непроходима, но она не
/// пустота: на ней лежит половина склада, и куча оттуда никуда не едет — за ней
/// приходят на соседнюю клетку. Сверься с `walkable`, и `settle_stacks` вывез
/// бы все стеллажи разом на пол.
fn home_of(map: &BaseMap, at: (i32, i32)) -> Option<(i32, i32)> {
    if map.has_floor(at.0, at.1) {
        return Some(at);
    }
    DIRS.iter()
        .map(|(dx, dy)| (at.0 + dx, at.1 + dy))
        .find(|&(nx, ny)| map.has_floor(nx, ny))
}

/// Положить лом на клетку, слив с уже лежащей там кучей.
///
/// ⚠️ Выбранная до нуля куча доживает до конца тика — её удаление лежит в
/// `Commands`. Слить с ней — значит удалить и груз (инвариант 8), поэтому
/// пустая не в счёт.
pub(crate) fn spill(
    commands: &mut Commands,
    stacks: &mut Query<(Entity, &Position, &mut Stack)>,
    at: (i32, i32),
    item: usize,
    count: i32,
) {
    if let Some((_, _, mut stack)) = stacks
        .iter_mut()
        .find(|(_, p, s)| (p.x, p.y) == at && s.item == item && s.count > 0)
    {
        stack.count += count;
        return;
    }
    commands.spawn((Position { x: at.0, y: at.1 }, Stack { item, count }));
}
