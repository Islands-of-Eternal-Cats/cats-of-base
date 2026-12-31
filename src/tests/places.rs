//! Места на карте штаба (§12.631): чем вид отличается, говорит YAML.
//!
//! Повадки видов проверяют `lairs` и `veins`; здесь — что новому виду хватает записи в
//! рулсете: ни ветки в коде, ни имени вида ядро не просит.

use super::*;
use crate::hex::spot_code;
use crate::ruleset::Ruleset;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Третий вид: растёт, как логово, а ложится от сида, как жила.
const PLACE: &str = r#"
  - id: wreck
    label: "Обломки"
    ranks:
      - { danger: 1, loot: { scrap: 5 }, ring: [3, 6], weight: 1 }
      - { danger: 2, loot: { scrap: 9 }, fame: 3 }
    keeps: 1
    max: 1
    grows: 50
    lull: 100
"#;

const ORDER: &str = r#"
  - id: salvage
    label: "Разобрать обломки"
    target: { kind: place, id: wreck }
    effects: [clear, capture]
    squad: [1, 3]
    travel: 60
    work: 30
    danger: 1
    loot: { scrap: 5 }
"#;

/// Дописать запись в начало палитры: встань она в конец, индексы прочих могли бы сойтись
/// случайно.
pub(super) fn add(text: String, key: &str, entry: &str) -> String {
    let head = format!("\n{key}:\n");
    assert_eq!(text.matches(&head).count(), 1, "раздел {key}");
    let entry = entry.trim_start_matches('\n');
    text.replacen(&head, &format!("{head}{entry}"), 1)
}

/// Боевой рулсет, в который дописали только YAML.
pub(super) fn with_wrecks() -> String {
    add(add(CORE.to_string(), "places", PLACE), "missions", ORDER)
}

/// Новый вид живёт полной жизнью: лёг, дорос, дал прогноз, взят отрядом, оплачен по
/// ступени, ушёл с карты и вернулся после затишья — и всё это пережило загрузку.
#[test]
fn a_new_kind_of_place_needs_only_yaml() {
    let yaml = with_wrecks();
    let mut sim = opened(Sim::new_game(&yaml, false, 7).expect("рулсет"));
    sim.without_timeline();
    sim.add_squad();
    let def = sim.missions.iter().position(|m| m.id == "salvage");
    let def = def.expect("заказ");
    let kind = sim.world.resource::<MissionRules>().0[def].place();
    let kind = kind.expect("вид места");
    let wrecks = |sim: &Sim| -> Vec<(Hex, i32)> {
        let places = sim.world.resource::<MapPlaces>();
        places.of(kind).map(|p| (p.at, p.rank)).collect()
    };

    sim.tick();
    let [(at, 1)] = wrecks(&sim)[..] else {
        panic!("легло одно место первой ступени: {:?}", wrecks(&sim));
    };
    assert_eq!(sim.raid_gates(def).targets, [spot_code(at)]);
    sim.tick_n(50);
    assert_eq!(wrecks(&sim), [(at, 2)], "доросло");
    let rule = sim.rule_at(def, Some(at)).expect("заказ глазами цели");
    assert_eq!((rule.danger, rule.fame), (2, 3), "числа — ступени");

    let json = sim.save().expect("снимок");
    let mut sim = Sim::load_from(&yaml, &json).expect("загрузка");
    sim.open_rules();
    assert_eq!(wrecks(&sim), [(at, 2)]);

    let fame = sim.world.resource::<Fame>().0;
    let cat = {
        let mut q = sim.world.query::<&UnitId>();
        q.iter(&sim.world).map(|u| u.0.clone()).min().expect("кот")
    };
    assert!(sim.launch_spot(def, vec![cat], at), "заявка принята");
    for _ in 0..20_000 {
        sim.tick();
        if wrecks(&sim).is_empty() {
            break;
        }
    }
    assert!(wrecks(&sim).is_empty(), "место отработано");
    assert_eq!(sim.world.resource::<Fame>().0, fame + 3);
    sim.tick_n(101);
    assert_eq!(wrecks(&sim).len(), 1, "затишье вышло — легло следующее");
}

/// Опечатка в поле вида — ошибка, а не молча выключенная повадка.
#[test]
fn a_misspelt_field_is_an_error() {
    let yaml = with_wrecks().replace("    grows: 50\n", "    grow: 50\n");
    assert!(serde_yaml::from_str::<Ruleset>(&yaml).is_err());
}

/// Боевые места собраны без дыр: у каждого вида ровно один заказ, заказ знает свой
/// вид, а новому месту есть где лечь. Остаток чужого места (`leaves`) сам не ложится.
#[test]
fn the_shipped_places_are_wired_up() {
    let rs: Ruleset = serde_yaml::from_str(CORE).expect("рулсет читается");
    for p in &rs.places {
        let orders = rs
            .missions
            .iter()
            .filter(|m| m.target.place() == p.id)
            .count();
        assert_eq!(orders, 1, "заказ для «{}»", p.id);
        assert!(!p.ranks.is_empty() && p.keeps <= p.max, "{}", p.id);
        if rs.places.iter().any(|k| k.leaves == p.id) {
            assert!(p.keeps == 0 && p.spots.is_empty() && p.sends == 0);
            continue;
        }
        let by_seed = p.spots.is_empty();
        assert!(!by_seed || p.sends == 0, "{}: высылка просит стоянок", p.id);
        assert!(!by_seed || p.ranks[0].ring[1] > 0, "{}: негде лечь", p.id);
    }
}
