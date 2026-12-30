//! Один список задач на все фильтры «кот свободен» (§12.591).

use super::*;

/// Каждая задача списка занимает кота: раздатчики его не видят, карточка
/// называет дело, а приказ игрока дело снимает — кроме раны и отряда, у них
/// выход свой. Новая задача без строки здесь тест не пройдёт.
#[test]
fn every_task_makes_the_cat_busy_everywhere() {
    type Give = fn(&mut World, Entity);
    let cases: [(&str, Give); 13] = [
        ("Assignment", |w, e| {
            w.entity_mut(e).insert(Assignment(e));
        }),
        ("Haul", |w, e| {
            w.entity_mut(e).insert(Haul {
                to: HaulTo::Store(None),
                aim: None,
            });
        }),
        ("Rest", |w, e| {
            w.entity_mut(e).insert(Rest { spot: None });
        }),
        ("Study", |w, e| {
            w.entity_mut(e).insert(Study {
                skill: 0,
                spot: (1, 1),
                teacher: false,
                auto: false,
            });
        }),
        ("Researching", |w, e| {
            w.entity_mut(e).insert(Researching(e));
        }),
        ("Crafting", |w, e| {
            w.entity_mut(e).insert(Crafting(e));
        }),
        ("Equipping", |w, e| {
            w.entity_mut(e).insert(Equipping {
                item: 0,
                pile: e,
                pack: 0,
            });
        }),
        ("Eating", |w, e| {
            w.entity_mut(e).insert(Eating { item: 0, pile: e });
        }),
        ("Refilling", |w, e| {
            w.entity_mut(e).insert(Refilling {
                meter: 0,
                spot: (1, 1),
            });
        }),
        ("Healing", |w, e| {
            w.entity_mut(e).insert(Healing {
                spot: None,
                medic: None,
                kit: 0,
            });
        }),
        ("Treating", |w, e| {
            w.entity_mut(e).insert(Treating(e));
        }),
        ("OnDuty", |w, e| {
            w.entity_mut(e).insert(OnDuty { spot: (1, 1) });
        }),
        ("Squad", |w, e| {
            w.entity_mut(e).insert(Squad(e));
        }),
    ];
    let mut names: Vec<&str> = cases.iter().map(|&(name, _)| name).collect();
    let mut all = TASKS.to_vec();
    names.sort_unstable();
    all.sort_unstable();
    assert_eq!(names, all, "у каждой задачи списка есть строка здесь");

    for (name, give) in cases {
        let mut sim = sim_from(&["###", "#a#", "###"]);
        let cat = sim.entity_of("a");
        assert!(is_free(&mut sim), "без задачи кот свободен");
        assert_eq!(sim.job_of("a").0, "");

        give(&mut sim.world, cat);
        assert!(!is_free(&mut sim), "{name}: раздатчики увели бы кота");
        assert_ne!(sim.job_of("a").0, "", "{name}: карточка молчит о деле");

        sim.release_task(cat);
        let stays = ["Healing", "Squad"].contains(&name);
        assert_eq!(is_free(&mut sim), !stays, "{name}: что снимает приказ");
    }
}

fn is_free(sim: &mut Sim) -> bool {
    let mut q = sim.world.query_filtered::<&UnitId, Free>();
    q.iter(&sim.world).next().is_some()
}
