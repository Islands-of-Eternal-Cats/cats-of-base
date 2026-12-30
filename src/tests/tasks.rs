//! Один список задач на все фильтры «кот свободен» (§12.591).

use super::*;

/// Каждая задача списка занимает кота: раздатчики его не видят, карточка
/// называет дело, а приказ игрока дело снимает — кроме раны и отряда, у них
/// выход свой.
#[test]
fn every_task_makes_the_cat_busy_everywhere() {
    for task in TASKS {
        let name = task.name;
        let mut sim = sim_from(&["###", "#a#", "###"]);
        let cat = sim.entity_of("a");
        assert!(is_free(&mut sim), "без задачи кот свободен");
        assert_eq!(sim.job_of("a").0, "");

        (task.give)(&mut sim.world, cat);
        assert!(!is_free(&mut sim), "{name}: раздатчики увели бы кота");
        assert_eq!(sim.job_of("a").0, task.word, "{name}: слово карточки");

        sim.release_task(cat);
        let stays = ["Healing", "Squad"].contains(&name);
        assert_eq!(is_free(&mut sim), !stays, "{name}: что снимает приказ");
    }
}

/// У каждого занятия есть фраза, и ровно одна: своя пара или ветка `jobLabel`. Без неё
/// карточка занятого кота звала бы его бездельником.
#[test]
fn every_task_has_exactly_one_label() {
    let view = include_str!("../../web/src/hq/raids.js");
    let from = view
        .find("export function jobLabel")
        .expect("подписи занятий");
    for task in TASKS {
        let case = format!("case \"{}\":", task.word);
        assert_ne!(
            view[from..].contains(&case),
            task.labelled,
            "{}: фраза — либо `LABEL`, либо {case} в `jobLabel`",
            task.name
        );
    }
}

fn is_free(sim: &mut Sim) -> bool {
    let mut q = sim.world.query_filtered::<&UnitId, Free>();
    q.iter(&sim.world).next().is_some()
}
