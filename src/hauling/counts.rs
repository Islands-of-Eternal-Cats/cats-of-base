//! Имущество: сколько его у базы и чем она платит (§12.24, §12.53).

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::map::BaseMap;

/// Сколько предметов каждого типа лежит **на складе** — на клетках с ёмкостью.
///
/// Склад — это то, чем платят (§12.24), и потому единственная величина, которую
/// нельзя считать дважды: разойдись она с `plan_spend`, и панель показывала бы
/// живую кнопку, которую фасад отклоняет молча (§12.53). Отсюда свободная
/// функция вместо метода: её зовут и фасад (`Sim::stock`, у которого на руках
/// `&mut World`), и система целей (у которой `Query`).
///
/// Пол и лапы сюда **не входят** намеренно: они у базы есть, но заплатить ими
/// нельзя, пока их не убрали.
/// Длина результата **не задаётся снаружи намеренно**: вектор растёт под
/// встреченные типы. Параметр «сколько типов в палитре» был бы вторым источником
/// правды, и звавшие эту функцию фасад и система однажды передали бы разное —
/// один длину `ItemRules`, другой длину своей копии палитры. Тогда цель
/// закрывалась бы по одному счёту, а панель показывала бы другой; так и вышло
/// при первой сборке. Читать результат — только через `.get()`.
pub(crate) fn stored_counts<'a>(
    piles: impl Iterator<Item = (&'a Position, &'a Stack)>,
    map: &BaseMap,
    rules: &TileRules,
) -> Vec<i32> {
    let mut stored: Vec<i32> = Vec::new();
    for (p, s) in piles {
        if rules.capacity_of(map.tile_at(p.x, p.y)) > 0 {
            if stored.len() <= s.item {
                stored.resize(s.item + 1, 0);
            }
            stored[s.item] += s.count;
        }
    }
    stored
}

/// Сколько предметов каждого типа есть у базы **вообще**: кучи где угодно плюс
/// груз в лапах.
///
/// Это другой вопрос, чем `stored_counts`, и путать их нельзя. Тот отвечает
/// «чем база может заплатить» (склад, §12.24), этот — «сколько у неё этого
/// добра». Второй нужен там, где важно наличие, а не платёжеспособность:
/// ворота продажи (§12.44 — везут обычным подвозом, и куча на полу годится) и
/// порог автопроизводства (§12.65 — готовое лежит под ногами мастера, и склад
/// узнаёт о нём только после уборки).
///
/// Ушедших с базы это не касается: заявка на вылазку роняет ношу под ноги
/// (§12.38), так что чужого добра за шлюзом не бывает. Обещанное покупателю
/// **не вычитается здесь** — бронь считает `trade::booked`, и складывать два
/// правила в одну функцию значит потерять возможность спросить их порознь.
///
/// Длина результата, как и у `stored_counts`, растёт под встреченные типы:
/// читать только через `.get()`.
pub(crate) fn on_base_counts<'a>(
    piles: impl Iterator<Item = &'a Stack>,
    loads: impl Iterator<Item = &'a Carrying>,
) -> Vec<i32> {
    let mut have: Vec<i32> = Vec::new();
    let mut add = |item: usize, count: i32| {
        if have.len() <= item {
            have.resize(item + 1, 0);
        }
        have[item] += count;
    };
    for s in piles {
        add(s.item, s.count);
    }
    for load in loads {
        add(load.item, load.count);
    }
    have
}

/// Кучи, лежащие **на складе**, в порядке обхода карты.
///
/// Порядок задан явно, а не порядком сущностей: обход ECS зависит от истории
/// вставок, а любой недетерминизм ломает и тесты, и модель времени (§11).
/// Лежащее на полу сюда не попадает — платит склад, а не то, что валяется
/// (§12.24).
pub(crate) fn storage_order<I>(
    map: &BaseMap,
    rules: &TileRules,
    piles: I,
) -> Vec<(Entity, usize, i32)>
where
    I: IntoIterator<Item = (Entity, (i32, i32), usize, i32)>,
{
    let mut shelved: Vec<(i32, i32, Entity, usize, i32)> = piles
        .into_iter()
        .filter(|&(_, (x, y), _, count)| count > 0 && rules.capacity_of(map.tile_at(x, y)) > 0)
        .map(|(e, (x, y), item, count)| (y, x, e, item, count))
        .collect();
    shelved.sort_unstable_by_key(|&(y, x, ..)| (y, x));
    shelved
        .into_iter()
        .map(|(_, _, e, i, n)| (e, i, n))
        .collect()
}

/// Сколько снять с каждой кучи, чтобы покрыть набор; `None` — не покрывается.
///
/// **Либо весь набор, либо ничего**: половинчатая оплата оставила бы игрока и
/// без предметов, и без покупки. Правило живёт здесь одно на всех, кто платит
/// складом, — найм и науку (фасад) и производство (система): две арифметики
/// списания однажды разойдутся на порядке обхода куч (§12.30).
pub(crate) fn plan_spend(
    piles: &[(Entity, usize, i32)],
    cost: &[(usize, i32)],
    reserved: &[(usize, i32)],
) -> Option<Vec<(Entity, i32)>> {
    let mut takes: Vec<(Entity, i32)> = Vec::new();
    for &(item, need) in cost {
        // Забронированное под продажу базе уже не принадлежит (§12.50):
        // проверяем это до раскладки по кучам, потому что правило про сумму,
        // а не про конкретную кучу.
        let booked = reserved
            .iter()
            .find(|&&(i, _)| i == item)
            .map_or(0, |&(_, n)| n);
        let shelved: i32 = piles
            .iter()
            .filter(|&&(_, pile_item, _)| pile_item == item)
            .map(|&(_, _, count)| count)
            .sum();
        if shelved - booked < need {
            return None;
        }
        let mut left = need;
        for &(pile_e, pile_item, count) in piles {
            if left <= 0 {
                break;
            }
            if pile_item != item {
                continue;
            }
            let taken = left.min(count);
            left -= taken;
            takes.push((pile_e, taken));
        }
        if left > 0 {
            return None; // на складе не хватает — не снимаем ничего
        }
    }
    Some(takes)
}
