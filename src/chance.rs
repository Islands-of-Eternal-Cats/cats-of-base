//! Случайность партии (§12.619).
//!
//! Бросок — **чистая функция** от сида, назначения и номера: состояния у неё нет,
//! поэтому порядок систем и обхода ECS на неё не влияет, а новый бросок не
//! сдвигает прежние. Бросать можно только то, что игрок увидит **до** решения;
//! исход его выбора — без кубика (§12.23).

use crate::components::Seed;

/// Бросок номер `n` для назначения `what`: «жила», «порода жилы».
pub(crate) fn roll(seed: Seed, what: &str, n: u64) -> u64 {
    // Назначение — FNV-1a, дальше перемешивание SplitMix64.
    let tag = what.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    });
    mix(mix(mix(seed.0) ^ tag) ^ n)
}

/// Бросок от нуля до `sides`, не включая его. `sides` — не ноль.
pub(crate) fn pick(seed: Seed, what: &str, n: u64, sides: u64) -> u64 {
    roll(seed, what, n) % sides
}

fn mix(x: u64) -> u64 {
    let mut z = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}
