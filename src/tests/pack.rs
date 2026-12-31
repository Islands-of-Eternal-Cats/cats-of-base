//! Пояс полевого отряда (§12.499, §12.660): у кота ячейки со стопкой — паёк,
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
        q.iter(&self.world)
            .find(|m| m.gone)
            .map(|m| m.field.clone())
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
    assert!(sim.go_out(GATE, &["a", "b"], -1));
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
    assert!(sim.go_out(GATE, &["a", "b"], spot_code([2, 0])));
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
    assert!(sim.go_out(GATE, &["a", "b"], -1));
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
    assert!(sim.go_out(GATE, &["a", "b"], -1));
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
    assert_eq!(kit.want(ration, 0), 2);
    assert_eq!(kit.belt, [(0, 0), (ration, 2)], "во второй ячейке");
    assert_eq!(loaded.pack_of(&id), vec![(ration, 2)], "рюкзак цел");
}

/// Прибор и припасы делят ячейки пояса (§12.660): прибор встаёт в последнюю свободную,
/// припасов туда не положить, а на полный пояс его не приписать — тем же тегом, что
/// видит кнопка.
#[test]
fn a_tool_takes_a_belt_cell() {
    let (mut sim, _) = pack_world();
    let sampler = 4;
    sim.set_item_traits(sampler, 10, false, false);
    sim.set_slot(sampler, "belt");
    sim.put_item(2, 1, RATION, 9);
    sim.put_item(4, 1, sampler, 1);
    sim.tick();

    assert!(sim.set_outfit("a", sampler, true));
    let a = sim.entity_of("a");
    assert_eq!(sim.belt_of(a).tool_at(2), Some(sampler), "последняя ячейка");
    assert!(!sim.set_kit("a", 2, RATION as i32, 1), "там прибор");
    assert!(sim.set_kit("a", 0, RATION as i32, 3));
    assert!(sim.set_kit("a", 1, RATION as i32, 3));
    sim.tick_n(40);
    assert_eq!(sim.gear_of("a"), vec![sampler], "прибор надет");
    assert_eq!(sim.pack_of("a"), vec![(RATION, 6)], "и припасы при нём");

    for k in 0..3 {
        assert!(sim.set_kit("b", k, RATION as i32, 1));
    }
    assert_eq!(sim.outfit_gate("b", sampler, true), "belt");
    assert!(!sim.set_outfit("b", sampler, true), "пояс полон");
    assert!(sim.set_kit("b", 1, -1, 0));
    assert_eq!(sim.outfit_gate("b", sampler, true), "");
    assert!(sim.set_outfit("b", sampler, true), "ячейку освободили");
}

/// Прибор на полном поясе меняют на прибор: ячейку отдаёт прежний (§12.293).
#[test]
fn a_tool_is_swapped_in_its_own_cell() {
    let (mut sim, _) = pack_world();
    for tool in [4, 5] {
        sim.set_item_traits(tool, 10, false, false);
        sim.set_slot(tool, "belt");
        sim.put_item(2, 1, tool, 1);
    }
    sim.put_item(4, 1, RATION, 9);
    sim.tick();
    assert!(sim.set_outfit("a", 4, true));
    assert!(sim.set_kit("a", 0, RATION as i32, 1));
    assert!(sim.set_kit("a", 1, RATION as i32, 1));
    assert!(sim.set_outfit("a", 5, true));
    assert_eq!(sim.outfit_of("a"), vec![5]);
}

/// На вылазке по котам разложено ровно то, что несёт отряд (§12.660), и никто не несёт
/// сверх лап; дома разложенного нет.
#[test]
fn every_cat_on_a_trip_has_its_part_of_the_loot() {
    let (mut sim, _) = pack_world();
    for cat in ["a", "b"] {
        sim.set_carry(cat, 1);
    }
    assert!(sim.trip_hauls().is_empty(), "все дома");
    assert!(sim.go_out(GATE, &["a", "b"], -1));
    sim.away_soon("b");
    let trip = sim.the_mission();
    sim.world
        .get_mut::<Mission>(trip)
        .expect("вылазка")
        .field
        .carry(LOOT, 3);
    let hauls = sim.trip_hauls();
    for cat in ["a", "b"] {
        let part = &hauls[&sim.entity_of(cat)];
        assert_eq!(part.mine, vec![(LOOT, 1)], "{cat}: сколько в лапы");
        assert_eq!(part.spare, vec![(LOOT, 1)], "{cat}: остальное — вместе");
    }
}

/// Отлучка не перекрывает «это на пояс не кладут» и «не видели»: вид прячет предметы по
/// этим тегам, и у кота в поле иначе предлагал бы всю палитру (§12.660).
#[test]
fn being_away_does_not_hide_what_the_belt_refuses() {
    let (mut sim, _) = pack_world();
    sim.put_item(2, 1, RATION, 1);
    sim.tick();
    let gate = |item, on| {
        let w = &sim.world;
        crate::gear::kit_gate(
            w.resource(),
            w.resource(),
            w.resource(),
            item,
            on,
            true,
            false,
        )
    };
    assert_eq!(gate(LOOT, true), "pack");
    assert_eq!(gate(MEDKIT, true), "unseen");
    assert_eq!(gate(RATION, true), "away");
    assert_eq!(
        gate(LOOT, false),
        "away",
        "очистка спрашивает только отлучку"
    );
}

/// Рюкзак на три места (§12.663) и лапы на четыре у кота `a`; рюкзак уже за спиной.
const BAG: usize = 4;
fn bag_world() -> (Sim, usize) {
    let (mut sim, far) = pack_world();
    sim.set_pockets(BAG, 3);
    sim.set_slot(BAG, "back");
    sim.world.resource_mut::<ItemRules>().0[BEDROLL].bulky = true;
    for cat in ["a", "b"] {
        sim.set_carry(cat, 4);
    }
    let a = sim.entity_of("a");
    sim.world.entity_mut(a).insert(Gear(vec![BAG]));
    (sim, far)
}

impl Sim {
    /// Сколько кот унесёт — тем же выражением, что у подвоза и вылазки.
    fn load_now(&mut self, unit: &str) -> i32 {
        let cat = self.entity_of(unit);
        let items = self.world.resource::<ItemRules>();
        items.load_of(self.bearer(cat)).expect("лапы с пределом")
    }
}

/// Припасы в рюкзаке занимают место добычи по штуке, на поясе — нет (§12.665). Место
/// отведено с приписки, а не с похода к куче: прогноз не прыгает, пока кот собирается.
#[test]
fn supplies_in_the_bag_take_loot_room() {
    let (mut sim, _) = bag_world();
    sim.put_item(2, 1, RATION, 9);
    sim.put_item(2, 1, BEDROLL, 1);
    sim.tick();
    assert_eq!(sim.load_now("a"), 7);
    assert!(sim.set_kit("a", 0, RATION as i32, 3));
    assert_eq!(sim.load_now("a"), 7, "пояс места не берёт");
    assert!(sim.set_kit("a", 3, BEDROLL as i32, 1));
    assert_eq!(sim.load_now("a"), 6, "под добычу в рюкзаке осталось два");
    assert!(sim.set_kit("a", 4, RATION as i32, 3));
    assert_eq!(sim.load_now("a"), 5, "на место — одна штука");
    sim.tick_n(40);
    assert_eq!(sim.pack_of("a"), vec![(RATION, 4), (BEDROLL, 1)]);
    assert_eq!(sim.load_now("a"), 5, "добрал — ничего не изменилось");
}

/// Спальник — только в рюкзак, а мест в нём столько, сколько у вещи за спиной (§12.665).
#[test]
fn a_bedroll_fits_only_the_bag() {
    let (mut sim, _) = bag_world();
    sim.put_item(2, 1, BEDROLL, 1);
    sim.tick();
    let bedroll = BEDROLL as i32;
    assert!(!sim.set_kit("a", 0, bedroll, 1), "на пояс не повесить");
    assert!(!sim.set_kit("b", 3, bedroll, 1), "рюкзака нет");
    assert!(!sim.set_kit("a", 6, bedroll, 1), "мест три");
    assert!(sim.set_kit("a", 5, bedroll, 1), "третье место");
}

/// В рюкзак назначают, не дожидаясь рюкзака: кот сперва надевает его, потом кладёт.
#[test]
fn a_cat_puts_the_bag_on_before_filling_it() {
    let (mut sim, _) = bag_world();
    sim.put_item(2, 1, BEDROLL, 1);
    sim.tick();
    assert!(!sim.set_kit("b", 3, BEDROLL as i32, 1));
    // Рюкзака на базе ещё нет, только приписка.
    let b = sim.entity_of("b");
    sim.world.entity_mut(b).insert(Outfit(vec![BAG]));
    assert!(sim.set_kit("b", 3, BEDROLL as i32, 1));
    sim.tick_n(40);
    assert!(sim.pack_of("b").is_empty(), "класть не во что");
    assert_eq!(sim.load_now("b"), 4, "и места он не держит");
    sim.put_item(2, 1, BAG, 1);
    sim.tick_n(60);
    assert_eq!(sim.gear_of("b"), vec![BAG]);
    assert_eq!(sim.pack_of("b"), vec![(BEDROLL, 1)]);
}

/// Снятый рюкзак высыпает припасы под ноги, но приписка его ждёт: надел снова — кот
/// доберёт сам. Пояс при этом цел.
#[test]
fn taking_the_bag_off_drops_what_was_in_it() {
    let (mut sim, _) = bag_world();
    sim.put_item(2, 1, RATION, 4);
    sim.put_item(2, 1, BEDROLL, 1);
    sim.put_item(4, 1, BAG, 1);
    sim.tick();
    assert!(sim.set_kit("a", 0, RATION as i32, 3));
    assert!(sim.set_kit("a", 3, BEDROLL as i32, 1));
    assert!(sim.set_kit("a", 4, RATION as i32, 1));
    sim.tick_n(60);
    assert_eq!(sim.pack_of("a"), vec![(RATION, 4), (BEDROLL, 1)]);

    let (x, y) = sim.pos_of("a");
    let was = (sim.item_at(x, y, RATION), sim.item_at(x, y, BEDROLL));
    assert!(sim.set_outfit("a", BAG, false));
    assert_eq!(sim.pack_of("a"), vec![(RATION, 3)], "остался пояс");
    let now = (sim.item_at(x, y, RATION), sim.item_at(x, y, BEDROLL));
    assert_eq!(now, (was.0 + 1, was.1 + 1), "остальное под ногами");
    assert_eq!(sim.load_now("a"), 4);

    assert!(sim.set_outfit("a", BAG, true));
    sim.tick_n(80);
    assert_eq!(sim.pack_of("a"), vec![(RATION, 4), (BEDROLL, 1)]);
}

/// Назначили припас на полный рюкзак — лишний груз ложится под ноги, а не едет сверх
/// мест и не пропадает (инвариант 8).
#[test]
fn booking_a_full_bag_spills_the_load() {
    let (mut sim, _) = bag_world();
    sim.put_item(2, 1, RATION, 1);
    sim.tick();
    let a = sim.entity_of("a");
    sim.world.entity_mut(a).insert(Carrying {
        item: LOOT,
        count: 7,
    });
    let (x, y) = sim.pos_of("a");
    assert!(sim.set_kit("a", 3, RATION as i32, 1));
    assert_eq!(sim.world.get::<Carrying>(a).expect("груз").count, 6);
    assert_eq!(sim.item_at(x, y, LOOT), 1);
}

/// В пути из рюкзака едят первым, и съеденное освобождает место под добычу; то, что
/// висит на поясе, места не держало. Дома до ухода отряд обещает ровно столько, со
/// сколькими местами и уйдёт.
#[test]
fn a_ration_eaten_on_the_way_frees_its_place() {
    let (mut sim, far) = bag_world();
    sim.set_food(500, 100, 0);
    sim.put_item(2, 1, RATION, 5);
    sim.tick();
    assert!(sim.set_kit("a", 0, RATION as i32, 3));
    assert!(sim.set_kit("a", 3, RATION as i32, 1));
    assert!(sim.set_kit("a", 4, RATION as i32, 1));
    let cats = [sim.entity_of("a"), sim.entity_of("b")];
    let said = sim.traits_of(&cats).load;
    assert_eq!(said, Some(9), "четыре и четыре в лапах, одно в рюкзаке");
    assert!(sim.launch(far, vec!["a".into(), "b".into()]));
    sim.away_soon("a");
    let trip = sim.the_mission();
    let load = |sim: &Sim| sim.world.get::<Mission>(trip).expect("вылазка").load;
    assert_eq!(load(&sim), said, "ушёл с тем, что обещал");

    for (left, room) in [(4, 10), (3, 11), (2, 11)] {
        sim.set_fed("a", 40);
        sim.tick();
        assert_eq!(sim.pack_of("a"), vec![(RATION, left)]);
        assert_eq!(load(&sim), Some(room), "осталось пайков: {left}");
    }
}

/// Приписка рюкзака переживает сохранение, как и пояс.
#[test]
fn a_bag_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let item = |live: &Sim, id: &str| live.item_index(id).expect("предмет");
    let (bag, bedroll) = (item(&live, "knapsack"), item(&live, "bedroll"));
    let (x, y) = live.pos_of("excellent");
    live.put_item(x, y, bag, 1);
    live.put_item(x, y, bedroll, 1);
    live.tick();
    assert!(live.set_outfit("excellent", bag, true));
    let belt = live.world.resource::<FieldRules>().pack;
    assert!(
        !live.set_kit("excellent", 0, bedroll as i32, 1),
        "не на пояс"
    );
    assert!(live.set_kit("excellent", belt + 1, bedroll as i32, 1));
    live.tick_n(200);
    assert_eq!(live.pack_of("excellent"), vec![(bedroll, 1)]);
    assert_eq!(live.load_now("excellent"), 6);

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    let cat = loaded.entity_of("excellent");
    let kit = loaded.world.get::<Kit>(cat).expect("приписка цела");
    assert_eq!(kit.bag, [(0, 0), (bedroll, 1)]);
    assert_eq!(loaded.load_now("excellent"), 6);
}
