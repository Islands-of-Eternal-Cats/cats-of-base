//! Ноша и проход (§12.650): место с запасом разбирают лапами, и унести с него можно
//! столько, сколько влезет, а работать на нём разом — стольким, сколько поместится.
//!
//! **Несут и трудятся все, а разом — сколько поместится** (§12.667): коты сменяются, и
//! усталость с опытом делят поровну. Сила, раны и плен — за работниками (§12.522). Предела
//! лап у кота нет (`Carry` не повешен, синтетические схемы) — нет его и у отряда, и
//! порция остаётся прежней ходкой `loot`.

use std::borrow::Cow;

use bevy_ecs::prelude::Entity;
use serde::Serialize;

use crate::components::*;

use super::crew::Crew;
use super::loot::{frozen, loot_count};
use super::time::{field_work, gather};
use super::verdict::Outcome;

/// Ноша, пока при отряде уже есть добыча: место в лапах общее на все заказы.
pub(crate) fn with_load_left(crew: Crew, field: &Field) -> Crew {
    let had: i32 = field.carried.iter().map(|c| c.1).sum();
    Crew {
        load: crew.load.map(|l| (l - had).max(0)),
        ..crew
    }
}

/// На сколько штук хватит бодрости (§12.682). `spares` — сколько может отдать работе каждый
/// кот (`spare`): плату делят поровну, поэтому решает самый слабый. `rule` — заказ целиком,
/// до `hauled`: плата здесь — обратное к его `toll`.
///
/// Меньше одной штуки не бывает: не хватит и на неё — откажут обычные ворота (`field_gap`).
pub(crate) fn stint(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    spares: impl Iterator<Item = Option<i32>>,
) -> Option<i32> {
    if rule.reserve <= 0 || rule.toll <= 0 || crew.load.is_none() {
        return None;
    }
    let spares: Vec<Option<i32>> = spares.collect();
    let spare = spares.iter().flatten().min()?;
    let (_, full) = bulk(items, crew, rule, &[]);
    let (wide, cats) = sharers(rule, spares.len());
    let most = i64::from(*spare) * i64::from(full) * cats / (i64::from(rule.toll) * wide);
    Some(most.clamp(1, i64::from(i32::MAX)) as i32)
}

/// На сколько котов рассчитана плата заказа и сколько её делит (§12.667). Предела нет —
/// делить не на что: плата остаётся по грузу.
fn sharers(rule: &MissionRule, cats: usize) -> (i64, i64) {
    let cats = cats.max(1) as i64;
    match rule.squad_max {
        0 => (cats, cats),
        most => (most as i64, cats),
    }
}

/// Порция отряда из остатка `rest` — не больше ноши и не больше, чем на сколько хватит
/// бодрости (`Crew::stint`). Набирают поровну: каждую следующую
/// штуку берут того, чего от начального запаса осталось больше, — иначе в малой ноше
/// редкое терялось бы на округлении. Ничья — по порядку добычи.
///
/// Образцы — только по приборам (`loot_count`). В порции они названы **до** приборов,
/// как и везде, чтобы сбор дал ровно взятое.
pub(crate) fn pack_load(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    rest: &[(usize, i32)],
    load: i32,
) -> Vec<(usize, i32)> {
    struct Pile {
        item: usize,
        left: i32,
        whole: i64,
        most: i32,
        took: i32,
    }
    let mut piles: Vec<Pile> = rest
        .iter()
        .map(|&(item, left)| Pile {
            item,
            left,
            whole: rule
                .loot
                .iter()
                .find(|l| l.0 == item)
                .map_or(1, |l| i64::from(l.1 * rule.reserve).max(1)),
            most: loot_count(items, crew, item, left, rule.squad_max),
            took: 0,
        })
        .collect();
    for _ in 0..crew.stint.map_or(load, |most| load.min(most)) {
        let mut best: Option<usize> = None;
        for (i, p) in piles.iter().enumerate().filter(|(_, p)| p.took < p.most) {
            let fuller = best.is_none_or(|b| {
                let b = &piles[b];
                i64::from(p.left - p.took) * b.whole > i64::from(b.left - b.took) * p.whole
            });
            if fuller {
                best = Some(i);
            }
        }
        let Some(i) = best else { break };
        piles[i].took += 1;
    }
    let share = gather(crew, rule.squad_max).max(1);
    piles
        .into_iter()
        .map(|p| match items.collected(p.item) {
            Some(_) => (p.item, (p.took * 100 + share - 1) / share),
            None => (p.item, p.took),
        })
        .collect()
}

/// Набрать ношу там, где запаса нет (§12.662): сперва выбор игрока `first`, дальше по
/// `MissionRule::packs`. `got` — сколько причитается с этим исходом; лишнее остаётся.
/// **Одно выражение** на конец работы, прогноз и карточку вылазки (инвариант 14).
pub(crate) fn pack_first(
    rule: &MissionRule,
    first: Option<usize>,
    load: Option<i32>,
    got: &[(usize, i32)],
) -> Vec<(usize, i32)> {
    let mut out = got.to_vec();
    let Some(mut room) = load.filter(|_| !rule.packs.is_empty()) else {
        return out;
    };
    let turn = |item: usize| {
        let place = rule.packs.iter().position(|&p| p == item);
        (first != Some(item), place.unwrap_or(usize::MAX), item)
    };
    let mut order: Vec<usize> = (0..out.len()).collect();
    order.sort_by_key(|&i| turn(out[i].0));
    for i in order {
        out[i].1 = out[i].1.min(room);
        room -= out[i].1;
    }
    out
}

/// Какую часть полной ходки составляет порция глазами этого отряда: `(штук, всего)`.
/// Одно выражение на известность, работу и плату.
pub(crate) fn bulk(
    items: &ItemRules,
    crew: Crew,
    rule: &MissionRule,
    portion: &[(usize, i32)],
) -> (i32, i32) {
    let count = |loot: &[(usize, i32)]| -> i32 {
        loot.iter()
            .map(|&(item, n)| loot_count(items, crew, item, n, rule.squad_max))
            .sum()
    };
    (count(portion), count(&rule.loot).max(1))
}

/// Заказ глазами отряда с такой ношей: работа, плата, раны и репутация — той частью,
/// какую его порция составляет от полной ходки. **Одно место**: срок, запас хода и
/// прогноз считают по этому заказу обычными выражениями (инвариант 14).
///
/// Бодрость платят за **свою долю груза** (§12.667): в проходе коты сменяются, и делят его
/// все `cats` котов отряда. `toll` заказа — цена полной ходки при полном проходе.
pub(crate) fn hauled<'a>(
    items: &ItemRules,
    crew: Crew,
    cats: usize,
    rule: &'a MissionRule,
    portion: &[(usize, i32)],
) -> Cow<'a, MissionRule> {
    if rule.reserve <= 0 || rule.hauled.is_some() || crew.load.is_none() {
        return Cow::Borrowed(rule);
    }
    let (n, full) = bulk(items, crew, rule, portion);
    let up = |whole: i32| (whole * n + full - 1) / full;
    let mut mine = rule.clone();
    mine.work = up(rule.work).max(1);
    let (wide, cats) = sharers(rule, cats);
    let (whole, parts) = (rule.toll as i64 * n as i64 * wide, full as i64 * cats);
    mine.toll = ((whole + parts - 1) / parts) as i32;
    mine.harm = up(rule.harm);
    mine.standing = up(rule.standing);
    mine.hauled = crew.load.map(|load| (n, load));
    Cow::Owned(mine)
}

/// Кто трудится на заказе (§12.667): там, где добычу меряют ношей, коты сменяются в
/// проходе и платят бодростью все; на прочих — одни работники (§12.522). **Одно место**
/// на плату, запас хода и опыт.
pub(crate) fn toilers<'a, T>(rule: Option<&MissionRule>, cats: &'a [T], hands: &'a [T]) -> &'a [T] {
    match rule.is_some_and(|r| r.hauled.is_some()) {
        true => cats,
        false => hands,
    }
}

/// Чья сейчас смена (§12.667): по тику работы в проходе `room` котов, и очередь идёт по
/// кругу. Опыта отряд набирает столько же, сколько без смен, только поровну.
pub(crate) fn on_shift(cats: &[Entity], room: usize, tick: i32) -> impl Iterator<Item = Entity> {
    let all = cats.len().max(1);
    let first = tick.max(0) as usize;
    (cats.iter().enumerate())
        .filter(move |(i, _)| (i + first) % all < room)
        .map(|(_, &e)| e)
}

/// Сколько штук из `load` отряд возьмёт спокойно (§12.679): на месте с запасом слабый
/// берёт меньше, зато без ран. Не провал — хоть одну.
pub(crate) fn calm_load(load: i32, share: i32) -> i32 {
    ((load * share + 99) / 100).max(1)
}

/// Какую долю порции отряд унесёт с таким исходом. Там, где добычу меряют ношей, сила
/// режет **ношу**, а не порцию: остаток меньше неё забирают целиком, иначе слабый отряд
/// добирал бы его по штуке. Провал — ничего.
pub(crate) fn reap(rule: &MissionRule, share: i32, failed: bool) -> i32 {
    match (rule.hauled, failed) {
        (_, true) => 0,
        (Some((n, load)), _) => (calm_load(load, share) * 100 / n.max(1)).min(100),
        (None, _) => share,
    }
}

/// Доля `reap` от `n` штук. У ноши — вверх: редкое не теряется на округлении.
pub(crate) fn part_of(rule: &MissionRule, n: i32, reap: i32) -> i32 {
    let up = if rule.hauled.is_some() { 99 } else { 0 };
    (n * reap + up) / 100
}

/// Что отряд унесёт оттуда, где добычу видно на глаз (§12.698). Едет в снимок вместо
/// счёта по предметам: по нему остаток вычислили бы.
#[derive(Serialize, Clone, Copy, Default, PartialEq, Debug)]
pub(crate) struct Grab {
    /// Не больше стольких штук; ноль — ничего или `all`.
    pub(crate) most: i32,
    /// Заберут всё, что могут взять: сколько именно, коты не знают.
    pub(crate) all: bool,
}

/// `Grab` по тому же прогнозу, что `trip_loot`: `loot` и `offer` — его ответ, `left` — что
/// останется на месте после отряда. `None` — здесь всё называют числом.
pub(crate) fn haul_of(
    rule: &MissionRule,
    crew: Crew,
    (loot, offer): (&[(usize, i32)], &[(usize, i32)]),
    left: &[(usize, i32)],
    reap: i32,
) -> Option<Grab> {
    if !rule.by_eye() {
        return None;
    }
    let count = |rows: &[(usize, i32)]| rows.iter().map(|r| r.1).sum::<i32>();
    let took = count(loot);
    if took <= 0 || reap <= 0 {
        return Some(Grab::default());
    }
    let room = match (crew.load, crew.stint) {
        (Some(load), Some(stint)) => Some(load.min(stint)),
        (load, _) => load,
    };
    // Лапы не полны — значит, брать больше нечего.
    let (all, most) = match offer.is_empty() {
        true => (room.is_some_and(|r| took < r) || count(left) <= 0, took),
        false if took < count(offer) => (false, took),
        // Досталась часть и вся влезла: её размер выдал бы, сколько лежит.
        false => (true, room.unwrap_or(took)),
    };
    let all = all && reap >= 100;
    Some(Grab {
        most: if all { 0 } else { most },
        all,
    })
}

/// Чего нехватка силы стоит самим котам, в процентах: этой долей меряют раны и износ. С места
/// с запасом слабый отряд уходит раньше, чем дойдёт до беды (§12.679), — кроме провала.
pub(crate) fn strain(rule: &MissionRule, share: i32, failed: bool) -> i32 {
    match rule.reserve > 0 && !failed {
        true => 0,
        false => 100 - share,
    }
}

/// Раны этого исхода. Одно выражение на работу, прогноз и снимок (инвариант 14).
pub(crate) fn wounds(rule: &MissionRule, share: i32, failed: bool) -> i32 {
    rule.harm * strain(rule, share, failed) / 100
}

/// Не по силам ли это группе с обязанностями (§12.673): она не рискует котами, а
/// неполная ноша без ран — не риск.
pub(crate) fn too_hard(rule: &MissionRule, share: i32, failed: bool) -> bool {
    failed || strain(rule, share, failed) > 0
}

/// `reap` по посчитанному исходу.
pub(crate) fn reaped(rule: &MissionRule, out: Outcome) -> i32 {
    reap(rule, out.share, out.failed)
}

/// Подогнать срок работы под нынешнюю порцию: ушёл сосед и оставил своё — работы
/// прибавилось. Сделанное остаётся сделанным.
pub(crate) fn fit_work(mission: &mut Mission, field: &mut Field, rule: &MissionRule, paws: usize) {
    if rule.hauled.is_none() || field.goal != Goal::Work {
        return;
    }
    let span = field_work(rule, paws, frozen(mission));
    let more = span - field.work_span;
    if more == 0 {
        return;
    }
    if field.work > 0 {
        field.work = (field.work + more).max(1);
    }
    field.work_span = span;
    mission.span += more;
}

/// Делят ли на этом заказе проход: место с запасом и пределом работников.
pub(crate) fn has_passage(rule: &MissionRule) -> bool {
    rule.reserve > 0 && rule.squad_max > 0
}

/// Проход к месту (§12.650): предел `squad_max` — на всех, кто здесь работает, сколько
/// бы отрядов их ни привело. Кто раньше пришёл, тот раньше и войдёт; обгонять нельзя,
/// даже если меньший отряд поместился бы.
#[derive(Default)]
pub(crate) struct Passage {
    /// Сколько котов работает на месте.
    busy: Vec<(Pitch, usize)>,
    /// Кто ждёт: место и ключ вылазки, первый — первым.
    queue: Vec<(Pitch, (i32, i32))>,
}

impl Passage {
    /// `missions` — вылазка и сколько котов у неё работает.
    pub(crate) fn of<'a>(missions: impl Iterator<Item = (&'a Mission, usize)>) -> Self {
        let mut passage = Passage::default();
        let mut waits = Vec::new();
        for (m, paws) in missions.filter(|(m, _)| m.gone && !m.done()) {
            if m.field.working() {
                passage.seat(m.pitch(), paws);
            } else if m.field.waiting() && !m.field.camp {
                // Спящие на привале место в очереди пропускают.
                waits.push((std::cmp::Reverse(m.field.waited), m.key(), m.pitch()));
            }
        }
        waits.sort_unstable();
        passage.queue = waits.into_iter().map(|(_, key, at)| (at, key)).collect();
        passage
    }

    fn seat(&mut self, at: Pitch, paws: usize) {
        match self.busy.iter_mut().find(|b| b.0 == at) {
            Some(b) => b.1 += paws,
            None => self.busy.push((at, paws)),
        }
    }

    /// Свободно ли этой вылазке войти.
    pub(crate) fn open(
        &self,
        at: Pitch,
        key: (i32, i32),
        rule: Option<&MissionRule>,
        paws: usize,
    ) -> bool {
        let Some(rule) = rule.filter(|r| has_passage(r)) else {
            return true;
        };
        let first = self.queue.iter().find(|q| q.0 == at);
        let busy = self.busy.iter().find(|b| b.0 == at).map_or(0, |b| b.1);
        first.is_none_or(|q| q.1 == key) && (busy == 0 || busy + paws <= rule.squad_max)
    }

    /// Вылазка вошла.
    pub(crate) fn enter(&mut self, at: Pitch, key: (i32, i32), paws: usize) {
        self.queue.retain(|q| *q != (at, key));
        self.seat(at, paws);
    }
}

/// Отряд у прохода глазами прогноза: через сколько придёт, сколько проработает и
/// сколькими.
#[derive(Clone, Copy)]
pub(crate) struct Guest {
    pub(crate) comes: i32,
    pub(crate) work: i32,
    pub(crate) paws: usize,
}

/// Сколько ждать прохода отряду `me` (§12.650): `inside` работают, `ahead` — стоят в
/// очереди или ещё идут, в порядке прихода. Тот же порядок, что у `Passage`.
pub(crate) fn passage_wait(most: usize, inside: &[Guest], ahead: &[Guest], me: Guest) -> i32 {
    let mut busy: Vec<(i32, usize)> = inside.iter().map(|g| (g.work, g.paws)).collect();
    let mut now = 0;
    for (i, g) in ahead.iter().chain(std::iter::once(&me)).enumerate() {
        now = now.max(g.comes);
        loop {
            busy.retain(|b| b.0 > now);
            let paws: usize = busy.iter().map(|b| b.1).sum();
            if paws == 0 || paws + g.paws <= most {
                break;
            }
            now = busy.iter().map(|b| b.0).min().unwrap_or(now);
        }
        if i == ahead.len() {
            return now - me.comes;
        }
        busy.push((now + g.work, g.paws));
    }
    0
}

/// Часть кота в ноше отряда (§12.660): что у него и что не влезло ни к кому.
#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct Portion {
    pub(crate) mine: Vec<(usize, i32)>,
    pub(crate) spare: Vec<(usize, i32)>,
}

/// Разложить общую ношу по котам: по штуке по кругу, пока есть место. `loads` — сколько
/// уносит каждый, `None` — без предела. **Подача, а не учёт**: добыча остаётся общей
/// (`Field::carried`), и сколько её, решает `pack_load`.
///
/// Лишнее бывает только с мест, где ношу не меряют, — оно и названо лишним, а не
/// приписано коту сверх лап.
pub(crate) fn share_out(carried: &[(usize, i32)], loads: &[Option<i32>]) -> Vec<Portion> {
    let mut left = loads.to_vec();
    let mut out = vec![Portion::default(); loads.len()];
    let mut spare = Vec::new();
    let mut turn = 0;
    for &(item, count) in carried {
        for n in 0..count {
            let next = (0..left.len())
                .map(|k| (turn + k) % left.len())
                .find(|&k| left[k].is_none_or(|l| l > 0));
            let Some(k) = next else {
                spare.push((item, count - n));
                break;
            };
            if let Some(l) = &mut left[k] {
                *l -= 1;
            }
            match out[k].mine.last_mut() {
                Some((i, c)) if *i == item => *c += 1,
                _ => out[k].mine.push((item, 1)),
            }
            turn = k + 1;
        }
    }
    for p in &mut out {
        p.spare = spare.clone();
    }
    out
}

/// Груз кота по местам (§12.660): сперва лапы, дальше — карманы надетого по порядку
/// `pockets` (`ItemRules::pockets_by_item`). Первым в ответе идут лапы. `paws` ноль —
/// предела нет, и карманов не считают.
pub(crate) fn stow(
    load: &[(usize, i32)],
    paws: i32,
    pockets: &[(usize, i32)],
) -> Vec<Vec<(usize, i32)>> {
    let mut out = vec![Vec::new(); pockets.len() + 1];
    if paws <= 0 {
        out[0] = load.to_vec();
        return out;
    }
    let mut room: Vec<i32> = std::iter::once(paws)
        .chain(pockets.iter().map(|p| p.1))
        .collect();
    for &(item, n) in load {
        let mut left = n;
        for (place, room) in out.iter_mut().zip(&mut room) {
            let put = left.min(*room);
            if put > 0 {
                place.push((item, put));
                *room -= put;
                left -= put;
            }
        }
    }
    out
}
