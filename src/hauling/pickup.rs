//! Взять из кучи: в лапы для ходки, с добором соседних (§12.466), или себе.

use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::work_spot;
use crate::map::{BaseMap, STEP_TICKS};
use crate::path::Reach;
use crate::things::{Pick, ThingsMut, shift};

use super::piles::spill;
use super::promises::portion;

/// Взять до `want` штук `item` из кучи себе — съесть, надеть, уложить в рюкзак:
/// сколько взято и откуда. `hands` — клетки, до которых кот дотягивается
/// (`worked_cells`, §12.142): со стеллажа берут с прохода.
///
/// `None` — законный промах: кучу разобрали или она уехала, пока кот шёл, либо
/// предмет обещан покупателю (`booked`, §12.50).
pub(crate) fn pick_up(
    commands: &mut Commands,
    stacks: &mut Query<(&Position, &mut Stack)>,
    booked: &[(usize, i32)],
    hands: &[(i32, i32)],
    pile: Entity,
    item: usize,
    want: i32,
) -> Option<(i32, (i32, i32))> {
    let (pos, mut stack) = stacks.get_mut(pile).ok()?;
    let at = (pos.x, pos.y);
    if !hands.contains(&at) || stack.item != item || stack.count <= 0 {
        return None;
    }
    if booked.iter().any(|&(i, _)| i == item) {
        return None;
    }
    let n = want.min(stack.count);
    stack.count -= n;
    if stack.count <= 0 {
        commands.entity(pile).despawn();
    }
    Some((n, at))
}

/// Кучи, которые правит носильщик.
pub(super) type StacksMut<'w, 's> = Query<'w, 's, (Entity, &'static Position, &'static mut Stack)>;

/// Чем работает носильщик: кучи, вещи в них, заполненность клеток и команды
/// миру. Поднятое и сданное меняют всё это сразу, поэтому ходят они вместе.
pub(super) struct Floor<'a, 'w, 's> {
    pub(super) map: &'a BaseMap,
    pub(super) commands: Commands<'w, 's>,
    pub(super) stacks: StacksMut<'w, 's>,
    /// Вещи (§12.317): каждая штука везёт свою прочность.
    pub(super) things: ThingsMut<'w, 's>,
    /// Сколько лежит на каждой клетке.
    ///
    /// ⚠️ **Считается один раз на тик и правится по ходу.** Пересчёт по запросу
    /// на каждого кота врёт: `spill` кладёт груз в существующую кучу через
    /// мутабельный запрос (это видно сразу), а на пустой клетке **спавнит новую
    /// через `Commands`** — то есть до конца тика её не видит никто. Двое,
    /// шагнувших на пустой ящик одним тиком (`spread_units` разводит их уже
    /// после, §12.32), считали его пустым оба и сдавали полные лапы каждый:
    /// «занято 16 / 10». Общий бюджет места в `assign_tidy` это прикрывал, пока
    /// адресатом была ближайшая клетка с местом, — но с ярусами (§12.195) все
    /// сходятся в один маленький ящик.
    ///
    /// Правят его только `take_from_pile` и `Floor::put_down` (§12.623): кто
    /// берёт и кладёт ими, забыть про счёт не может.
    pub(super) stock: Vec<i32>,
}

impl Floor<'_, '_, '_> {
    fn note_stock(&mut self, at: (i32, i32), delta: i32) {
        if let Some(i) = self.map.index(at.0, at.1) {
            self.stock[i] += delta;
        }
    }

    /// Положить `count` штук из лап на клетку: куча, состояние вещей (§12.317)
    /// и заполненность клетки меняются вместе. Груз в лапах (`Carrying`) правит
    /// вызвавший.
    pub(super) fn put_down(&mut self, cat: Entity, at: (i32, i32), item: usize, count: i32) {
        spill(&mut self.commands, &mut self.stacks, at, item, count);
        shift(
            &mut self.things,
            Place::Paws(cat),
            Place::Floor(at.0, at.1),
            item,
            count,
            Pick::Spent,
        );
        self.note_stock(at, count);
    }
}

/// Взять из конкретной кучи, если она ещё есть и лежит там, докуда кот
/// дотягивается. Кучи может уже не быть — её разобрали раньше; это штатный
/// конец задачи, а не ошибка.
///
/// `at` — клетки, с которыми кот работает (`worked_cells`, §12.142): своя и
/// заставленные соседи. Со стеллажа берут с прохода, стоять на нём нельзя.
///
/// Поднятые вещи уезжают в лапы `cat` со своим состоянием (§12.317), а клетка
/// тут же освобождается: следующий сдающий обязан увидеть это тем же тиком.
pub(super) fn take_from_pile(
    floor: &mut Floor,
    cat: Entity,
    pile: Option<Entity>,
    at: &[(i32, i32)],
    want: i32,
) -> Option<(usize, i32)> {
    let (stack_e, pos, mut stack) = pile.and_then(|e| floor.stacks.get_mut(e).ok())?;
    if !at.contains(&(pos.x, pos.y)) {
        return None;
    }
    let taken = want.min(stack.count);
    if taken <= 0 {
        return None;
    }
    stack.count -= taken;
    let item = stack.item;
    let from = (pos.x, pos.y);
    if stack.count <= 0 {
        floor.commands.entity(stack_e).despawn();
    }
    shift(
        &mut floor.things,
        Place::Floor(from.0, from.1),
        Place::Paws(cat),
        item,
        taken,
        Pick::Spent,
    );
    floor.note_stock(from, -taken);
    Some((item, taken))
}

/// Взять из-под ног тот тип, которого не хватает площадке, — сколько не хватает
/// и сколько влезает в лапы. Перебор идёт по недостаче, а не по кучам: порядок
/// цены детерминирован (§12.21), порядок сущностей — нет.
pub(super) fn take_needed(
    floor: &mut Floor,
    cat: Entity,
    at: &[(i32, i32)],
    miss: &[(usize, i32)],
    carry: Option<&Carry>,
) -> Option<(usize, i32)> {
    for &(item, need) in miss {
        // Клетки — в порядке `worked_cells` (своя, потом соседи), а не в
        // порядке обхода ECS: с §12.250 кот дотягивается до пяти клеток, и
        // «первая попавшаяся куча» между ними была бы недетерминированной.
        let found = at.iter().find_map(|&c| {
            floor
                .stacks
                .iter()
                .find(|(_, p, s)| (p.x, p.y) == c && s.item == item && s.count > 0)
                .map(|(e, ..)| e)
        });
        let want = portion(carry, need);
        if let Some((item, taken)) = take_from_pile(floor, cat, found, at, want) {
            // Лапы не полны, а рядом лежит ещё того же (§12.466): по кучке
            // в штуку раскоп иначе возили бы по штуке за ходку.
            let more = top_up(floor, cat, at, item, want - taken, |_| true);
            return Some((item, taken + more));
        }
    }
    None
}

/// Добрать в лапы того же типа с прочих куч, до которых кот дотягивается
/// (§12.466). Ходка привязана к одной куче, а лом после разбора завала лежит
/// кучками по штуке — без добора кот с пределом лап 4 носил бы по одной.
///
/// Клетки — в порядке `worked_cells`, как у `take_needed` (§11); `may` отсекает
/// кучи, которые этой ходке брать нельзя. Возвращает, сколько снято.
fn top_up(
    floor: &mut Floor,
    cat: Entity,
    at: &[(i32, i32)],
    item: usize,
    want: i32,
    may: impl Fn(Entity) -> bool,
) -> i32 {
    if want <= 0 {
        return 0;
    }
    // Куча одного типа на клетке одна (`settle_stacks` их сливает), так что
    // порядок задают клетки, а не сущности.
    let piles: Vec<Entity> = at
        .iter()
        .flat_map(|&c| {
            floor
                .stacks
                .iter()
                .filter(|(e, p, s)| (p.x, p.y) == c && s.item == item && s.count > 0 && may(*e))
                .map(|(e, ..)| e)
                .collect::<Vec<_>>()
        })
        .collect();
    let mut took = 0;
    for pile in piles {
        // Набрал — брать нечего: `take_from_pile` на нуле ничего не снимает.
        took += take_from_pile(floor, cat, Some(pile), at, want - took).map_or(0, |(_, n)| n);
    }
    took
}

/// Насколько далеко кот заходит по дороге за соседней кучей того же типа
/// (§12.466), в тиках пути: пара клеток. Дальше — уже отдельная ходка, и её
/// раздаст обычная раздача по расстоянию (§12.14).
const GATHER_DETOUR: i32 = 4 * STEP_TICKS as i32;

/// Взять с кучи `pile` (если она того же типа) и добрать с соседних до `want`
/// (§12.466). Возвращает, сколько снято.
pub(super) fn gather_at(
    floor: &mut Floor,
    cat: Entity,
    at: &[(i32, i32)],
    pile: Entity,
    item: usize,
    want: i32,
    may: impl Fn(Entity) -> bool,
) -> i32 {
    let same = floor.stacks.get(pile).is_ok_and(|(_, _, s)| s.item == item);
    let first = if same {
        take_from_pile(floor, cat, Some(pile), at, want).map_or(0, |(_, n)| n)
    } else {
        0
    };
    first + top_up(floor, cat, at, item, want - first, may)
}

/// Ближайшая куча этого типа, за которой стоит зайти по дороге (§12.466):
/// не дальше `GATHER_DETOUR` от кота. Ничья — по клетке (§11).
pub(super) fn next_pile(
    map: &BaseMap,
    rules: &TileRules,
    reach: &Reach,
    stacks: &Query<(Entity, &Position, &mut Stack)>,
    item: usize,
    may: impl Fn(Entity) -> bool,
) -> Option<(Entity, (i32, i32))> {
    stacks
        .iter()
        .filter(|(e, _, s)| s.item == item && s.count > 0 && may(*e))
        .filter_map(|(e, p, _)| {
            let (spot, cost) = work_spot(map, rules, reach, (p.x, p.y), &[])?;
            (cost <= GATHER_DETOUR).then_some((cost, p.y, p.x, e, spot))
        })
        .min_by_key(|&(cost, y, x, ..)| (cost, y, x))
        .map(|(.., e, spot)| (e, spot))
}
