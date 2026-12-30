//! Ноша и проход (§12.650): место с запасом разбирают лапами, и унести с него можно
//! столько, сколько влезет, а работать на нём разом — стольким, сколько поместится.
//!
//! **Ноша — весь отряд, работа — работники.** Ждущие рядом (§12.522) тоже несут. Предела
//! лап у кота нет (`Carry` не повешен, синтетические схемы) — нет его и у отряда, и
//! порция остаётся прежней ходкой `loot`.

use std::borrow::Cow;

use crate::components::*;

use super::crew::Crew;
use super::loot::{frozen, loot_count};
use super::time::{field_work, gather};
use super::verdict::Outcome;

/// Сколько штук унесёт кот с вылазки: лапы — те же, что на базе, — и карманы
/// надетого. `None` — предела нет.
pub(crate) fn load_of(
    items: &ItemRules,
    carry: Option<&Carry>,
    gear: Option<&Gear>,
) -> Option<i32> {
    carry
        .filter(|c| c.0 > 0)
        .map(|c| c.0 + items.pockets_of_gear(gear))
}

/// Ноша, пока при отряде уже есть добыча: место в лапах общее на все заказы.
pub(crate) fn with_load_left(crew: Crew, field: &Field) -> Crew {
    let had: i32 = field.carried.iter().map(|c| c.1).sum();
    Crew {
        load: crew.load.map(|l| (l - had).max(0)),
        ..crew
    }
}

/// Порция отряда из остатка `rest` — не больше ноши. Набирают поровну: каждую следующую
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
    for _ in 0..load {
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
pub(crate) fn hauled<'a>(
    items: &ItemRules,
    crew: Crew,
    rule: &'a MissionRule,
    portion: &[(usize, i32)],
) -> Cow<'a, MissionRule> {
    if rule.reserve <= 0 || rule.hauled || crew.load.is_none() {
        return Cow::Borrowed(rule);
    }
    let (n, full) = bulk(items, crew, rule, portion);
    let up = |whole: i32| (whole * n + full - 1) / full;
    let mut mine = rule.clone();
    mine.work = up(rule.work).max(1);
    mine.toll = up(rule.toll);
    mine.harm = up(rule.harm);
    mine.standing = up(rule.standing);
    mine.hauled = true;
    Cow::Owned(mine)
}

/// Какую долю обещанного отряд унесёт с таким исходом. Там, где добычу меряют ношей,
/// нехватка силы стоит ран, а не добычи: лапы и так считаны. Провал — ничего.
pub(crate) fn reap(rule: &MissionRule, share: i32, failed: bool) -> i32 {
    match (rule.hauled, failed) {
        (true, false) => 100,
        (true, true) => 0,
        (false, _) => share,
    }
}

/// `reap` по посчитанному исходу.
pub(crate) fn reaped(rule: &MissionRule, out: Outcome) -> i32 {
    reap(rule, out.share, out.failed)
}

/// Подогнать срок работы под нынешнюю порцию: ушёл сосед и оставил своё — работы
/// прибавилось. Сделанное остаётся сделанным.
pub(crate) fn fit_work(mission: &mut Mission, field: &mut Field, rule: &MissionRule, paws: usize) {
    if !rule.hauled || field.goal != Goal::Work {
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
