//! Рюкзак полевого отряда (§12.499): у кота ячейки со стопкой — паёк,
//! аптечка, спальник. Приписку ставит игрок, добирает кот сам, ногами; в поле
//! рюкзак тратится по порогам и входит в запас хода тем же `field_lack`.
//!
//! Схема та же, что у полевого отряда: коридор со шлюзом (тайл 1) и коты
//! рядом; карта штаба — участки на гексах вдоль оси.

use super::*;
use crate::hex::spot_code;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

const PACE: i32 = 5;
const GATE: (i32, i32) = (3, 1);
const LOOT: usize = 0;
const RATION: usize = 1;
const MEDKIT: usize = 2;
const BEDROLL: usize = 3;

/// Мир полевого отряда с рюкзаком в три ячейки: паёк (по три в ячейке,
/// 300 сытости), аптечка (по две, 50 здоровья), спальник (один, 50 за тик сна
/// до 800). Дальний участок — на гексе `(4, 0)`.
fn pack_world() -> (Sim, usize) {
    let mut sim = sim_from(&["#######", "#a...b#", "#######"]);
    sim.set_items(4);
    sim.set_gate(1, true);
    sim.force_tile(GATE.0, GATE.1, 1);
    sim.world.resource_mut::<FieldRules>().pace = PACE;
    sim.world.resource_mut::<FieldRules>().pack = 3;
    sim.set_packable(RATION, 3, 0, 0, 0);
    sim.set_nutrition(RATION, 300);
    sim.set_packable(MEDKIT, 2, 50, 0, 0);
    sim.set_packable(BEDROLL, 1, 0, 50, 800);
    let far = sim.set_mission(2, 10, &[(LOOT, 3)]);
    let site = sim.set_site("Дальний", (4, 0));
    sim.set_mission_site(far, site);
    (sim, far)
}

fn cats(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

impl Sim {
    /// Свойства рюкзака у предмета (§12.499).
    fn set_packable(&mut self, item: usize, pack: i32, patch: i32, camp: i32, wake: i32) {
        let mut rules = self.world.resource_mut::<ItemRules>();
        if rules.0.len() <= item {
            rules.0.resize(item + 1, ItemRule::default());
        }
        let r = &mut rules.0[item];
        r.pack = pack;
        r.patch = patch;
        r.camp = camp;
        r.wake = wake;
    }

    /// Что лежит в рюкзаке у кота.
    fn pack_of(&mut self, unit: &str) -> Vec<(usize, i32)> {
        let cat = self.entity_of(unit);
        self.world
            .get::<Pack>(cat)
            .map(|p| p.0.clone())
            .unwrap_or_default()
    }

    /// Положить в рюкзак мимо ног — для тестов поля.
    fn stuff_pack(&mut self, unit: &str, item: usize, n: i32) {
        let cat = self.entity_of(unit);
        let mut pack = self.world.get::<Pack>(cat).cloned().unwrap_or_default();
        pack.put(item, n);
        self.world.entity_mut(cat).insert(pack);
    }

    fn field_of_only(&mut self) -> Option<Field> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).find_map(|m| m.field.clone())
    }

    fn the_mission(&mut self) -> Entity {
        let mut q = self.world.query_filtered::<Entity, With<Mission>>();
        q.single(&self.world).expect("одна вылазка")
    }

    fn away_soon(&mut self, unit: &str) {
        for _ in 0..200 {
            if self.is_away(unit) {
                return;
            }
            self.tick();
        }
        panic!("{unit} так и не ушёл");
    }
}

/// Приписку рюкзака кот добирает сам, ногами, — с кучи разом сколько велено.
#[test]
fn a_cat_fills_its_pack_on_foot() {
    let (mut sim, _) = pack_world();
    sim.put_item(2, 1, RATION, 5);
    sim.tick();
    assert!(sim.set_kit("a", 0, RATION as i32, 3), "приписан паёк");
    assert!(sim.pack_of("a").is_empty(), "сразу в рюкзаке ничего нет");
    sim.tick_n(20);
    assert_eq!(sim.pack_of("a"), vec![(RATION, 3)], "добрал стопку");
    assert_eq!(sim.item_at(2, 1, RATION), 2, "с кучи ушло три");
}

/// Ворота приписки: ячейки кончились, предмет в рюкзак не кладётся, база его
/// не видела. Стопка режется вместимостью ячейки.
#[test]
fn the_kit_has_slots_and_gates() {
    let (mut sim, _) = pack_world();
    sim.put_item(2, 1, RATION, 9);
    sim.tick();
    assert!(!sim.set_kit("a", 3, RATION as i32, 1), "ячеек три");
    assert!(
        !sim.set_kit("a", 0, LOOT as i32, 1),
        "лом в рюкзак не кладут"
    );
    assert!(
        !sim.set_kit("a", 0, MEDKIT as i32, 1),
        "аптечку база не видела"
    );
    assert!(
        sim.set_kit("a", 0, RATION as i32, 9),
        "стопка срезана до трёх"
    );
    assert!(
        sim.set_kit("a", 1, RATION as i32, 3),
        "вторая ячейка того же"
    );
    sim.tick_n(30);
    assert_eq!(sim.pack_of("a"), vec![(RATION, 6)], "две стопки по три");
}

/// Снятая приписка роняет лишнее под ноги — вещь не пропадает (инвариант 8).
#[test]
fn an_emptied_slot_drops_its_load() {
    let (mut sim, _) = pack_world();
    sim.put_item(2, 1, RATION, 3);
    sim.tick();
    assert!(sim.set_kit("a", 0, RATION as i32, 3));
    sim.tick_n(20);
    assert_eq!(sim.pack_of("a"), vec![(RATION, 3)]);
    let (x, y) = sim.pos_of("a");
    assert!(sim.set_kit("a", 0, -1, 0), "ячейка очищена");
    assert!(sim.pack_of("a").is_empty());
    assert_eq!(sim.item_at(x, y, RATION), 3, "всё под ногами");
}

/// Отряд собирает рюкзаки до ухода: кот с припиской сперва сходит к куче.
#[test]
fn a_squad_packs_before_it_leaves() {
    let (mut sim, _) = pack_world();
    sim.put_item(1, 1, RATION, 3);
    sim.tick();
    assert!(sim.set_kit("b", 0, RATION as i32, 3));
    assert!(sim.sortie(vec![], cats(&["a", "b"]), -1));
    sim.away_soon("b");
    assert_eq!(sim.pack_of("b"), vec![(RATION, 3)], "ушёл с пайками");
}

/// Голодный в поле ест из рюкзака — и отряд, который без пайка повернул бы
/// домой, стоит дальше.
#[test]
fn a_ration_in_the_pack_keeps_the_squad_out() {
    let (mut sim, _) = pack_world();
    sim.set_food(500, 100, 2);
    sim.stuff_pack("b", RATION, 1);
    assert!(sim.sortie(vec![], cats(&["a", "b"]), spot_code([2, 0])));
    sim.set_fed("b", 40);
    sim.away_soon("b");
    sim.tick_n(40);
    assert!(sim.pack_of("b").is_empty(), "паёк съеден");
    assert!(sim.fed_of("b") > 200, "сытость поднялась");
    let field = sim.field_of_only().expect("снаружи");
    assert_ne!(field.goal, Goal::Home, "домой не повернули");
}

/// Аптечка из рюкзака поднимает выбывающего: ворота приказа его не держат, а
/// первый же тик в поле тратит её.
#[test]
fn a_medkit_in_the_pack_patches_the_wounded() {
    let (mut sim, far) = pack_world();
    sim.set_health_rules(100, 30, 0);
    assert!(sim.sortie(vec![], cats(&["a", "b"]), -1));
    sim.away_soon("a");
    let mission = sim.the_mission();
    sim.set_health("a", 20);
    assert_eq!(
        sim.field_gate(mission, far, None).0,
        "hurt",
        "без аптечки — выбыл"
    );
    sim.stuff_pack("a", MEDKIT, 1);
    assert_eq!(
        sim.field_gate(mission, far, None).0,
        "",
        "с аптечкой — дойдёт"
    );
    sim.tick();
    assert_eq!(sim.health_of("a"), 70, "перевязан");
    assert!(sim.pack_of("a").is_empty(), "аптечка потрачена");
}

/// Спальник превращает усталость во время: уставший хозяин ставит привал,
/// отряд стоит, пока он не выспится до потолка, и домой не поворачивает.
#[test]
fn a_bedroll_makes_camp_instead_of_turning_home() {
    let (mut sim, far) = pack_world();
    sim.set_needs(1000, 400, 0);
    sim.stuff_pack("a", BEDROLL, 1);
    assert!(sim.sortie(vec![], cats(&["a", "b"]), -1));
    sim.away_soon("a");
    let mission = sim.the_mission();
    sim.set_energy("a", 20);
    assert_eq!(
        sim.field_gate(mission, far, None).0,
        "",
        "со спальником — дойдёт"
    );

    sim.tick();
    assert!(sim.field_of_only().expect("снаружи").camp, "привал");
    let mut slept = 0;
    while sim.field_of_only().expect("снаружи").camp {
        sim.tick();
        slept += 1;
        assert!(slept < 100, "привал не кончился");
    }
    let field = sim.field_of_only().expect("снаружи");
    assert_eq!(sim.energy_of("a"), 800, "выспался до потолка спальника");
    assert_ne!(field.goal, Goal::Home, "домой не повернули");
    assert_eq!(sim.pack_of("a"), vec![(BEDROLL, 1)], "спальник не тратится");

    // Без спальника тот же кот — «устал».
    let cat = sim.entity_of("a");
    sim.world.entity_mut(cat).remove::<Pack>();
    sim.set_energy("a", 20);
    assert_eq!(sim.field_gate(mission, far, None).0, "tired");
}

/// Вещь с зарядами едет в рюкзак со своим состоянием (§12.317): берут самую
/// свежую, початая остаётся в куче.
#[test]
fn a_packed_medkit_keeps_its_charges() {
    let (mut sim, _) = pack_world();
    sim.set_uses(MEDKIT, 3);
    sim.put_item(2, 1, MEDKIT, 2);
    sim.set_charges_at(2, 1, MEDKIT, &[1, 3]);
    sim.tick();
    assert!(sim.set_kit("a", 0, MEDKIT as i32, 1));
    sim.tick_n(20);
    assert_eq!(sim.pack_of("a"), vec![(MEDKIT, 1)]);
    let cat = sim.entity_of("a");
    let mut q = sim.world.query::<(&Thing, &Place, Option<&Charges>)>();
    let packed: Vec<i32> = q
        .iter(&sim.world)
        .filter(|(t, p, _)| t.item == MEDKIT && **p == Place::Packed(cat))
        .map(|(.., c)| c.map_or(0, |c| c.0))
        .collect();
    assert_eq!(packed, vec![3], "в рюкзаке — свежая");
}

/// Приписка и содержимое рюкзака переживают сохранение.
#[test]
fn a_pack_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let ration = live.item_index("ration").expect("паёк");
    let id = {
        let mut q = live.world.query::<&UnitId>();
        let mut ids: Vec<String> = q.iter(&live.world).map(|u| u.0.clone()).collect();
        ids.sort();
        ids[0].clone()
    };
    let (x, y) = live.pos_of(&id);
    live.put_item(x, y, ration, 3);
    live.tick();
    assert!(live.set_kit(&id, 1, ration as i32, 2), "приписан паёк");
    live.tick_n(10);
    assert_eq!(live.pack_of(&id), vec![(ration, 2)], "добрал");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    let cat = loaded.entity_of(&id);
    let kit = loaded
        .world
        .get::<Kit>(cat)
        .cloned()
        .expect("приписка цела");
    assert_eq!(kit.want(ration), 2);
    assert_eq!(kit.0.len(), 3, "три ячейки");
    assert_eq!(loaded.pack_of(&id), vec![(ration, 2)], "рюкзак цел");
}
