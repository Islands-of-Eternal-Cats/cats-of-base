//! Аддоны (§12.639): набор YAML включает свои записи, а без него игра прежняя.

use super::*;
use crate::addons::{card, lost_names, merge, of_save};
use crate::ruleset::Ruleset;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Боевые аддоны: имя папки, `addon.yaml`, `wiki.md`. Полноту держит
/// `every_shipped_addon_is_listed`.
const SHIPPED: &[(&str, &str, &str)] = &[
    (
        "mana",
        include_str!("../../assets/addons/mana/addon.yaml"),
        include_str!("../../assets/addons/mana/wiki.md"),
    ),
    (
        "meditation",
        include_str!("../../assets/addons/meditation/addon.yaml"),
        include_str!("../../assets/addons/meditation/wiki.md"),
    ),
];

fn set(addons: &[(&str, &str)]) -> Vec<(String, String)> {
    (addons.iter())
        .map(|(id, text)| (id.to_string(), text.to_string()))
        .collect()
}

pub(super) fn with(id: &str) -> String {
    let (_, text, _) = SHIPPED.iter().find(|a| a.0 == id).expect("аддон");
    merge(CORE, &set(&[(id, text)])).expect("склейка")
}

/// С чем аддон `a` отказан.
fn refusal(body: &str) -> String {
    let text = format!("id: a\n{body}");
    let err = merge(CORE, &set(&[("a", &text)])).expect_err("аддон с ошибкой");
    assert!(err.starts_with("аддон «a»: "), "без имени аддона: {err}");
    err
}

/// Список, по которому игра грузит аддоны, папки на диске и сторожа — одно и то же.
#[test]
fn every_shipped_addon_is_listed() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/assets/addons");
    let mut folders: Vec<String> = (std::fs::read_dir(dir).expect("папка аддонов"))
        .map(|f| f.expect("запись"))
        .filter(|f| f.path().is_dir())
        .map(|f| f.file_name().into_string().expect("имя"))
        .collect();
    folders.sort();
    let index = std::fs::read_to_string(format!("{dir}/index.json")).expect("index.json");
    let mut index: Vec<String> = serde_json::from_str(&index).expect("список");
    index.sort();
    let mut tested: Vec<_> = SHIPPED.iter().map(|a| a.0.to_string()).collect();
    tested.sort();
    assert_eq!(index, folders);
    assert_eq!(tested, folders);
}

/// Каждый аддон включается и порознь, и вместе с прочими, а игрок видит, что это.
#[test]
fn every_shipped_addon_loads() {
    for (id, text, _) in SHIPPED {
        let card = card(CORE, id, text);
        assert_eq!(card.error, "", "{id}");
        assert!(!card.label.is_empty() && !card.hint.is_empty(), "{id}");
    }
    let all: Vec<_> = SHIPPED.iter().map(|a| (a.0, a.1)).collect();
    merge(CORE, &set(&all)).expect("все вместе");
}

/// У каждой записи аддона есть статья с выжимкой, а лишних статей нет.
#[test]
fn every_addon_entry_has_an_article() {
    for (id, text, wiki) in SHIPPED {
        let own: serde_yaml::Value = serde_yaml::from_str(text).expect("YAML");
        let mut want: Vec<String> = Vec::new();
        for (section, kind) in [("tiles", "tile"), ("missions", "raid"), ("items", "item")] {
            let list = own.get(section).and_then(|x| x.as_sequence());
            for entry in list.into_iter().flatten() {
                want.push(format!("{kind}:{}", entry["id"].as_str().expect("id")));
            }
        }
        want.sort();
        let mut got: Vec<String> = Vec::new();
        for article in wiki.split("\n## ") {
            let article = article.trim_start_matches("## ");
            let key = article.split(" |").next().expect("ключ");
            assert!(article.contains("\n:: "), "{id}: {key} без выжимки");
            got.push(key.to_string());
        }
        got.sort();
        assert_eq!(got, want, "{id}");
    }
}

/// Без аддонов рулсет тот же байт в байт: старые сохранения верны.
#[test]
fn no_addons_leave_the_ruleset_untouched() {
    assert!(merge(CORE, &[]).expect("склейка") == CORE);
    let sim = Sim::new(CORE).expect("рулсет");
    assert!(sim.tile_index("altar").is_none());
    assert!(sim.meters.is_empty() && sim.addons.is_empty());
}

/// Записи аддона встают в конец: индексы самой игры не сдвигаются, а сама она после
/// склейки читается той же.
#[test]
fn an_addon_only_appends() {
    let core = Ruleset::read(CORE).expect("рулсет");
    let full = Ruleset::read(&with("mana")).expect("рулсет");
    let same = |a: String, b: String| assert!(b.starts_with(a.trim_end_matches(']')));
    same(format!("{:?}", core.tiles), format!("{:?}", full.tiles));
    same(
        format!("{:?}", core.missions),
        format!("{:?}", full.missions),
    );
    same(format!("{:?}", core.goals), format!("{:?}", full.goals));
    assert_eq!(format!("{:?}", core.items), format!("{:?}", full.items));
    assert_eq!(
        format!("{:?}", core.research),
        format!("{:?}", full.research)
    );
    assert_eq!(full.tiles.len(), core.tiles.len() + 1);
    assert_eq!(full.missions.len(), core.missions.len() + 1);
    assert_eq!(full.addons, ["mana"]);
}

/// В самой игре ссылок в пустоту нет: тем же взглядом потом проверяют аддоны.
#[test]
fn the_shipped_ruleset_names_only_what_exists() {
    let rs = Ruleset::read(CORE).expect("рулсет");
    assert_eq!(lost_names(&rs), Vec::<String>::new());
}

/// Ошибка называет аддон, запись и что с ней не так.
#[test]
fn a_broken_addon_says_what_is_wrong() {
    let tile = |rest: &str| format!("tiles:\n  - {{ id: x, color: \"#ffffff\", {rest} }}\n");
    for (body, want) in [
        (tile("fils: { mana: 1 }"), "fils"),
        (tile("cost: { scarp: 1 }"), "предмета «scarp» нет"),
        (tile("tech: nope"), "темы «nope» нет"),
        (tile("fills: { nope: 1 }"), "nope"),
        (
            "tiles:\n  - { id: shop, color: \"#fff\" }\n".into(),
            "«shop»: такая запись уже есть",
        ),
        ("tiles:\n  - { label: x }\n".into(), "нет `id`"),
        ("tiles: 5\n".into(), "не список"),
        ("energy: { max: 5 }\n".into(), "`energy`"),
        ("addons: [b]\n".into(), "`addons`"),
        ("tiles: [".into(), "аддон «a»"),
    ] {
        let err = refusal(&body);
        assert!(err.contains(want), "ждали «{want}», а сказано: {err}");
    }
    let err = merge(CORE, &set(&[("b", "id: a\n")])).expect_err("чужая папка");
    assert!(err.contains("папки"), "{err}");
    let card = card(CORE, "a", "id: a\nlabel: \"Имя\"\nenergy: {}\n");
    assert_eq!(card.label, "Имя");
    assert!(!card.error.is_empty());
}

/// Два аддона с одной записью вместе не сходятся, и назван второй.
#[test]
fn addons_that_clash_name_the_second_one() {
    let own = |id: &str| format!("id: {id}\nstats:\n  - {{ id: luck }}\n");
    let (a, b) = (own("a"), own("b"));
    let err = merge(CORE, &set(&[("a", &a), ("b", &b)])).expect_err("повтор");
    assert!(
        err.starts_with("аддон «b»") && err.contains("«luck»"),
        "{err}"
    );
    let err = merge(CORE, &set(&[("a", &a), ("a", &a)])).expect_err("дважды");
    assert!(err.contains("дважды"), "{err}");
}

/// Сохранение помнит свой набор и загружается только с ним.
#[test]
fn a_save_remembers_its_addons() {
    let mut sim = Sim::new_game(&with("mana"), false, 7).expect("рулсет");
    sim.tick_n(5);
    let json = sim.save().expect("снимок");
    assert_eq!(of_save(&json), ["mana"]);
    let sim = Sim::load_from(&with("mana"), &json).expect("загрузка");
    assert_eq!(sim.addons, ["mana"]);
    assert_eq!(
        of_save(&sim.save().expect("снимок")),
        ["mana"],
        "и дальше помнит"
    );
    assert!(
        Sim::load_from(CORE, &json).is_err(),
        "без аддона не загрузить"
    );

    let plain = Sim::new(CORE).expect("рулсет").save().expect("снимок");
    assert!(of_save(&plain).is_empty());
    let mut old: serde_json::Value = serde_json::from_str(&plain).expect("JSON");
    old.as_object_mut().expect("снимок").remove("addons");
    assert!(of_save(&old.to_string()).is_empty());
    assert!(
        Sim::load_from(CORE, &old.to_string()).is_ok(),
        "файл старше аддонов"
    );
    assert!(of_save("не JSON").is_empty());
}

/// «Мана и алтарь» играется: ритуал открывает построенный алтарь, он стоит маны и
/// приносит известность, а у алтаря кот её восполняет.
#[test]
fn mana_is_spent_and_restored() {
    let mut sim = opened(Sim::new_game(&with("mana"), false, 7).expect("рулсет"));
    sim.without_timeline();
    let ritual = sim.missions.iter().position(|m| m.id == "ritual");
    let ritual = ritual.expect("заказ");
    let cat = {
        let mut q = sim.world.query::<&UnitId>();
        q.iter(&sim.world).map(|u| u.0.clone()).min().expect("кот")
    };
    let mana = |sim: &mut Sim| {
        let e = sim.entity_of(&cat);
        sim.world.get::<Meters>(e).expect("шкала").0[0]
    };
    assert!(
        !sim.scavenge(ritual, vec![cat.clone()], -1),
        "алтаря ещё нет"
    );
    let altar = sim.tile_index("altar").expect("алтарь");
    assert!(sim.tile_is_open(altar as usize));
    sim.force_tile(5, 4, altar);
    sim.tick();

    let fame = sim.world.resource::<Fame>().0;
    assert!(sim.scavenge(ritual, vec![cat.clone()], -1));
    for _ in 0..3_000 {
        if sim.tally_of(ritual) > 0 && !sim.is_away(&cat) {
            break;
        }
        sim.tick();
    }
    assert_eq!(sim.world.resource::<Fame>().0, fame + 2);
    assert!(
        mana(&mut sim) <= 600,
        "ритуал стоил 400: {}",
        mana(&mut sim)
    );

    let e = sim.entity_of(&cat);
    sim.world.entity_mut(e).insert(Meters(vec![100]));
    for _ in 0..1_500 {
        if mana(&mut sim) >= 990 {
            break;
        }
        sim.tick();
    }
    assert!(mana(&mut sim) >= 990, "не восполнил: {}", mana(&mut sim));
}

/// Пролог проходится и с аддоном: автопилот маны не ждёт и за потолок не выходит.
#[test]
fn the_prologue_settles_with_every_addon() {
    for (id, ..) in SHIPPED {
        let mut sim = Sim::new_game(&with(id), false, 7).expect("рулсет");
        while !sim.settle_step(500) {}
        assert!(sim.world.resource::<PrologueEnd>().0.is_some(), "{id}");
    }
}
