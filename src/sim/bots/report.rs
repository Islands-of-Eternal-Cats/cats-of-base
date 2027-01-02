//! Отчёт автоигроков: три стиля при числах ×0,5, ×1 и ×2 (§12.712).
//!
//! Настройки — переменными среды: `BOTS_DAYS` (суток в партии, 20), `BOTS_SEEDS` (партий на
//! вариант, 3), `BOTS_ONLY` (часть названия числа). Таблицы ложатся в `target/bots/`.

use super::*;
use crate::snapshot::ProbeSnap;
use std::fmt::Write;
use std::sync::atomic::{AtomicUsize, Ordering};

const CORE: &str = include_str!("../../../assets/rulesets/core.yaml");

/// Во сколько раз меняем число: числитель и знаменатель.
type Times = (i32, i32);

const HALF: Times = (1, 2);
const TWICE: Times = (2, 1);

/// Число баланса, которое крутит отчёт.
struct Knob {
    label: &'static str,
    turn: fn(&mut Sim, Times),
}

const KNOBS: [Knob; 10] = [
    Knob {
        label: "расход сытости",
        turn: |sim, times| match times.1 {
            1 => scale(sim, &["food.drain"], times),
            // Расход — одно очко, пополам не делится: вместо него вдвое длиннее шкала и
            // вдвое сытнее паёк, это то же самое.
            _ => {
                scale(sim, &["food.max", "food.hungry"], TWICE);
                for item in &mut sim.world.resource_mut::<ItemRules>().0 {
                    item.nutrition *= 2;
                }
            }
        },
    },
    Knob {
        label: "расход бодрости",
        turn: |sim, times| scale(sim, &["energy.drain", "energy.walk", "energy.idle"], times),
    },
    Knob {
        label: "скорость сна",
        turn: |sim, times| {
            scale(
                sim,
                &["energy.floor", "tiles.bed.rest", "tiles.nest.rest"],
                times,
            )
        },
    },
    Knob {
        label: "скорость работы",
        turn: |sim, times| scale(sim, &["pace.work"], times),
    },
    Knob {
        label: "очков на тайл",
        turn: |sim, times| scale(sim, &["pace.build"], times),
    },
    Knob {
        label: "тиков на шаг",
        turn: |sim, times| scale(sim, &["pace.step"], times),
    },
    Knob {
        label: "опасность вылазок",
        turn: |sim, times| {
            for rule in &mut sim.world.resource_mut::<MissionRules>().0 {
                rule.danger = by(rule.danger, times);
            }
            for kind in &mut sim.world.resource_mut::<PlaceRules>().0 {
                for rank in &mut kind.ranks {
                    rank.danger = by(rank.danger, times);
                }
            }
        },
    },
    Knob {
        label: "добыча вылазок",
        turn: |sim, times| {
            let more = |loot: &mut Vec<(usize, i32)>| {
                loot.iter_mut().for_each(|l| l.1 = by(l.1, times));
            };
            for rule in &mut sim.world.resource_mut::<MissionRules>().0 {
                more(&mut rule.loot);
                rule.yields.iter_mut().for_each(more);
            }
            for kind in &mut sim.world.resource_mut::<PlaceRules>().0 {
                kind.ranks.iter_mut().for_each(|r| more(&mut r.loot));
            }
        },
    },
    Knob {
        label: "цены рынка",
        turn: |sim, times| {
            for faction in &mut sim.world.resource_mut::<FactionRules>().0 {
                for (_, line) in &mut faction.prices {
                    line.phases.iter_mut().for_each(|n| *n = by(*n, times));
                }
            }
        },
    },
    Knob {
        label: "цена тем",
        turn: |sim, times| {
            for topic in &mut sim.world.resource_mut::<ResearchRules>().0 {
                topic.work = by(topic.work, times);
                topic.cost.iter_mut().for_each(|c| c.1 = by(c.1, times));
            }
        },
    },
];

/// Умножить с округлением вверх: единица пополам остаётся единицей.
fn by(n: i32, (up, down): Times) -> i32 {
    (n * up + down - 1) / down
}

/// Умножить числа под ползунками (§12.705).
fn scale(sim: &mut Sim, names: &[&str], times: Times) {
    let edits: Vec<(String, i32)> = (sim.tuning().into_iter())
        .filter(|(name, _)| names.contains(&name.as_str()))
        .map(|(name, n)| (name, by(n, times)))
        .collect();
    assert_eq!(edits.len(), names.len(), "нет такого числа: {names:?}");
    sim.retune(&edits).expect("число годится");
}

/// Итог партии — показатели в порядке `COLUMNS`.
type Score = Vec<f64>;

const COLUMNS: [&str; 18] = [
    "без задачи, %",
    "работают, %",
    "идут, %",
    "вне базы, %",
    "спят по нужде, %",
    "котов",
    "заказов в сутки",
    "пауза, суток",
    "тем",
    "последняя тема, сутки",
    "заработано",
    "осталось денег",
    "известность",
    "с раненым, % времени",
    "худшее здоровье, %",
    "голоден, % времени",
    "пайков на складе",
    "образцов на складе",
];

/// Показатели короткой таблицы — номера в `COLUMNS`.
const BRIEF: [usize; 9] = [0, 6, 7, 8, 9, 10, 11, 13, 16];

fn play(style: Style, knob: Option<(&Knob, Times)>, seed: u32, days: u64) -> Score {
    let mut sim = Sim::new_game(CORE, false, seed).expect("рулсет");
    if let Some((knob, times)) = knob {
        (knob.turn)(&mut sim, times);
    }
    let mut bot = Bot::new(sim, style);
    let mut rows = Vec::new();
    for tick in 0..days * bot.sim.day {
        bot.tick();
        if tick % THINK == 0 {
            rows.push(bot.sim.probe_row());
        }
    }
    score(&bot, &rows, days)
}

fn score(bot: &Bot, rows: &[ProbeSnap], days: u64) -> Score {
    let day = bot.sim.day as f64;
    let (health, food) = (
        bot.sim.world.resource::<HealthRules>(),
        bot.sim.world.resource::<FoodRules>(),
    );
    let (hurt, hungry) = (health.hurt * 100 / health.max, food.hungry * 100 / food.max);
    let of = |id: &str| bot.item(id).expect("предмет есть");
    let end = rows.last().expect("партия шла");
    let mut spent = [0.0; 5];
    let (mut wounded, mut starving, mut worst) = (0, 0, 100);
    let (mut pause, mut event, mut learned) = (0, 0, 0);
    let mut before: Option<&ProbeSnap> = None;
    for row in rows {
        let c = &row.cats;
        for (sum, n) in (spent.iter_mut()).zip([c.nap + c.idle, c.work, c.walk, c.away, c.rest]) {
            *sum += f64::from(n);
        }
        let low = row.health.as_ref().map_or(100, |l| l.min);
        worst = worst.min(low);
        wounded += usize::from(low <= hurt);
        starving += usize::from(row.food.as_ref().is_some_and(|l| l.min < hungry));
        if let Some(was) = before {
            if was.topics.len() != row.topics.len() {
                learned = row.tick;
            }
            let new = was.topics.len() != row.topics.len()
                || was.goals.len() != row.goals.len()
                || was.raids != row.raids;
            if new {
                event = row.tick;
            }
        }
        pause = pause.max(row.tick - event);
        before = Some(row);
    }
    let all: f64 = spent.iter().sum();
    let part = |n: usize| n as f64 * 100.0 / rows.len() as f64;
    let orders: u32 = end.raids.iter().sum();
    let c = &end.cats;
    let mut out: Score = spent.iter().map(|n| n * 100.0 / all).collect();
    out.extend([
        f64::from(c.work + c.walk + c.rest + c.nap + c.idle + c.away),
        f64::from(orders) / days as f64,
        pause as f64 / day,
        end.topics.len() as f64,
        learned as f64 / day,
        f64::from(end.earned),
        f64::from(end.money),
        f64::from(end.fame),
        part(wounded),
        f64::from(worst),
        part(starving),
        f64::from(end.stock[of("ration")][0]),
        f64::from(end.stock[of("sample")][0]),
    ]);
    out
}

fn setting(name: &str, default: u64) -> u64 {
    (std::env::var(name).ok())
        .and_then(|n| n.parse().ok())
        .unwrap_or(default)
}

/// Среднее по партиям и разброс: от наименьшего до наибольшего.
fn mean(scores: &[Score], column: usize) -> (f64, f64, f64) {
    let row = || scores.iter().map(|s| s[column]);
    (
        row().sum::<f64>() / scores.len() as f64,
        row().fold(f64::INFINITY, f64::min),
        row().fold(f64::NEG_INFINITY, f64::max),
    )
}

/// Число в таблице: дробь — только у малых.
fn show(n: f64) -> String {
    match n.abs() < 10.0 && n.fract() != 0.0 {
        true => format!("{n:.1}"),
        false => format!("{n:.0}"),
    }
}

/// Прогнать всё и записать таблицы. Не проверка, а измерение — поэтому не в общем прогоне.
#[test]
#[ignore = "измерение: make bots"]
fn bot_report() {
    let (days, seeds) = (setting("BOTS_DAYS", 20), setting("BOTS_SEEDS", 3));
    let only = std::env::var("BOTS_ONLY").unwrap_or_default();
    let mut variants: Vec<Option<(&Knob, Times)>> = vec![None];
    for knob in KNOBS.iter().filter(|k| k.label.contains(&only)) {
        variants.extend([Some((knob, HALF)), Some((knob, TWICE))]);
    }
    let mut runs = Vec::new();
    for (v, _) in variants.iter().enumerate() {
        for style in Style::ALL {
            runs.extend((1..=seeds as u32).map(|seed| (v, style, seed)));
        }
    }
    // Партии независимы: считаем на всех ядрах, кроме двух.
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get().saturating_sub(2));
    let next = AtomicUsize::new(0);
    let mut done: Vec<(usize, Score)> = std::thread::scope(|scope| {
        let work = || {
            let mut mine = Vec::new();
            while let Some(&(v, style, seed)) = runs.get(next.fetch_add(1, Ordering::Relaxed)) {
                let at = (runs.iter()).position(|r| *r == (v, style, seed));
                mine.push((at.unwrap_or(0), play(style, variants[v], seed, days)));
            }
            mine
        };
        let hands: Vec<_> = (0..threads.max(1)).map(|_| scope.spawn(work)).collect();
        (hands.into_iter())
            .flat_map(|h| h.join().expect("партия доиграна"))
            .collect()
    });
    done.sort_by_key(|d| d.0);

    let name = |v: usize| match variants[v] {
        None => ("как в игре", "1"),
        Some((knob, HALF)) => (knob.label, "0.5"),
        Some((knob, _)) => (knob.label, "2"),
    };
    let of = |v: usize, style: Style| -> Vec<Score> {
        (runs.iter().zip(&done))
            .filter(|(r, _)| (r.0, r.1) == (v, style))
            .map(|(_, d)| d.1.clone())
            .collect()
    };
    let mut csv = format!(
        "число,множитель,стиль,партия,{}\n",
        COLUMNS.map(|c| format!("\"{c}\"")).join(",")
    );
    for (&(v, style, seed), (_, score)) in runs.iter().zip(&done) {
        let (label, times) = name(v);
        let row: Vec<String> = score.iter().map(|n| format!("{n:.2}")).collect();
        let _ = writeln!(
            csv,
            "{label},{times},{},{seed},{}",
            style.label(),
            row.join(",")
        );
    }
    let mut text =
        format!("# Автоигроки: {days} суток, партий на вариант — {seeds}\n\n## Как в игре\n\n");
    let _ = writeln!(
        text,
        "| | {} |\n|---|---|---|---|",
        Style::ALL.map(Style::label).join(" | ")
    );
    for (i, column) in COLUMNS.iter().enumerate() {
        let cells = Style::ALL.map(|style| {
            let (mid, low, high) = mean(&of(0, style), i);
            format!("{} ({}–{})", show(mid), show(low), show(high))
        });
        let _ = writeln!(text, "| {column} | {} |", cells.join(" | "));
    }
    for style in Style::ALL {
        let heads = BRIEF.map(|i| COLUMNS[i]).join(" | ");
        let _ = writeln!(
            text,
            "\n## {}\n\n| число | × | {heads} |\n|---|---|{}",
            style.label(),
            "---|".repeat(BRIEF.len())
        );
        for v in 0..variants.len() {
            let scores = of(v, style);
            let cells = BRIEF.map(|i| show(mean(&scores, i).0)).join(" | ");
            let (label, times) = name(v);
            let _ = writeln!(text, "| {label} | {times} | {cells} |");
        }
    }
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/target/bots");
    std::fs::create_dir_all(dir).expect("папка отчёта");
    std::fs::write(format!("{dir}/report.md"), &text).expect("отчёт");
    std::fs::write(format!("{dir}/runs.csv"), csv).expect("партии");
    println!("{text}");
}

/// Каждый стиль играет сам: за двое суток проходит пролог и ходит в поле. Стили считаем
/// разом — без оптимизации сутки партии идут секунд десять.
#[test]
fn every_style_gets_through_the_opening() {
    std::thread::scope(|scope| {
        for style in Style::ALL {
            scope.spawn(move || {
                let score = play(style, None, 1, 2);
                let at =
                    |name: &str| score[COLUMNS.iter().position(|c| *c == name).expect("столбец")];
                assert!(at("котов") >= 3.0, "{style:?}: пополнение пришло");
                assert!(at("заказов в сутки") >= 1.0, "{style:?}: в поле ходят");
                assert!(at("известность") > 0.0, "{style:?}: об отряде узнали");
            });
        }
    });
}
