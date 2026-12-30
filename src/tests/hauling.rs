//! Материал: доставка лома на площадку, возврат его при сносе, судьба груза.

use super::*;

/// Схема на все тесты доставки: коридор `y = 1`, площадка строится в стене под
/// ним. Стоимость и кучи каждый тест задаёт сам.
const CORRIDOR: [&str; 3] = ["##########", "#a.......#", "##########"];

// --- доставка -------------------------------------------------------------

/// Базовый цикл: пока лом не привезли, стройки нет; кот идёт к куче, берёт
/// ровно недостающее и возвращается на площадку.
#[test]
fn scrap_is_carried_to_the_site_before_building() {
    let mut sim = sim_from(&CORRIDOR);
    sim.set_cost(0, 2);
    sim.put_scrap(8, 1, 5);
    assert!(sim.add_blueprint(4, 2, 0));

    sim.tick_n(8);
    assert_eq!(sim.tile(4, 2), -1, "без материала стройка не начата");
    assert_eq!(sim.delivered_at(4, 2), Some(0), "лом ещё не привезли");

    let mut carried = false;
    for _ in 0..120 {
        sim.tick_n(1);
        carried |= sim.carrying_of("a") > 0;
    }
    assert!(carried, "кот нёс лом в лапах");
    assert_eq!(sim.tile(4, 2), 0, "площадка обеспечена — тайл построен");
    assert_eq!(sim.scrap_at(8, 1), 3, "с кучи ушла ровно цена тайла");
    assert_eq!(sim.carrying_of("a"), 0, "лишнего кот не набирал");
}

/// Лома нет вовсе — чертёж ждёт, но кота собой не занимает: он берётся за
/// работу, которая материала не требует.
#[test]
fn an_unsupplied_site_does_not_hold_the_cat() {
    let mut sim = sim_from(&CORRIDOR);
    sim.set_cost(0, 2);
    sim.set_cost(1, 0);
    assert!(sim.add_blueprint(8, 2, 0), "дорогой чертёж — без материала");
    assert!(
        sim.add_blueprint(2, 2, 1),
        "бесплатный чертёж рядом с котом"
    );

    sim.tick_n(120);
    assert_eq!(sim.tile(2, 2), 1, "бесплатный тайл построен");
    assert_eq!(sim.tile(8, 2), -1, "дорогой так и ждёт лома");
    assert!(!sim.stuck_of("a"), "кот не залип у необеспеченной площадки");
}

/// Одной ходки не хватило — кот идёт за остатком ко второй куче.
#[test]
fn a_partial_pile_takes_a_second_trip() {
    let mut sim = sim_from(&CORRIDOR);
    sim.set_cost(0, 3);
    sim.put_scrap(2, 1, 1);
    sim.put_scrap(8, 1, 2);
    assert!(sim.add_blueprint(5, 2, 0));

    sim.tick_n(200);
    assert_eq!(sim.tile(5, 2), 0, "тайл построен за две ходки");
    assert_eq!(sim.scrap_at(2, 1), 0, "первая куча разобрана");
    assert_eq!(sim.scrap_at(8, 1), 0, "вторая тоже");
}

/// Двое котов везут лом к разным площадкам параллельно: перенос — обычная
/// задача, а не узкое место на одного носильщика.
#[test]
fn two_cats_haul_in_parallel() {
    let mut sim = sim_from(&["##########", "#a......b#", "##########"]);
    sim.set_cost(0, 2);
    sim.put_scrap(1, 1, 2);
    sim.put_scrap(8, 1, 2);
    assert!(sim.add_blueprint(2, 2, 0));
    assert!(sim.add_blueprint(7, 2, 0));

    let mut both_hauling = false;
    for _ in 0..120 {
        sim.tick_n(1);
        both_hauling |= sim.has_haul("a") && sim.has_haul("b");
    }
    assert!(both_hauling, "оба кота несли лом одновременно");
    assert_eq!(sim.tile(2, 2), 0, "левая площадка построена");
    assert_eq!(sim.tile(7, 2), 0, "правая тоже");
}

// --- возврат и экономика --------------------------------------------------

/// Снос возвращает цену тайла ломом — под ноги коту, то есть на пол со стороны
/// берега, а не в пустоту, которую он же и создал.
#[test]
fn demolished_tile_returns_its_scrap() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_cost(0, 2);
    assert!(sim.plan_demolish(3, 1));

    sim.tick_n(200);
    assert_eq!(sim.tile(3, 1), -1, "тайл снесён");
    assert_eq!(
        sim.scrap_at(2, 1),
        2,
        "лом лежит на клетке, где работал кот"
    );
}

/// Возврат не должен оставаться в пустоте. Клетка, с которой кот сносил
/// соседа, — это клетка на шаг ближе к берегу, и волна убирает её следующей:
/// без присмотра куча оказывается в яме, куда за ней не дойти.
///
/// Проверяем каждый тик: к концу мазка яма может уже зарасти чем угодно, и по
/// конечному состоянию потеря неотличима от нормы.
#[test]
fn returned_scrap_never_stays_in_the_void() {
    let mut sim = sim_from(&["######", "#a...#", "######"]);
    sim.set_cost(0, 2);
    assert!(sim.plan_demolish_rect(2, 1, 3, 1));

    for _ in 0..400 {
        sim.tick_n(1);
        assert!(sim.scrap_is_on_floor(), "куча лома провалилась в пустоту");
    }
    assert_eq!(sim.floors_left([2, 1, 3, 1]), 0, "мазок снесён целиком");
}

/// Петля замыкается: снесённое оплачивает следующую стройку, хотя стартового
/// лома в мире нет вовсе.
#[test]
fn demolition_pays_for_the_next_build() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_cost(0, 2);
    assert!(sim.plan_demolish(3, 1));
    sim.tick_n(200);
    assert_eq!(sim.tile(3, 1), -1, "снос прошёл");

    assert!(sim.add_blueprint(3, 1, 0), "строим обратно на возврат");
    sim.tick_n(200);
    assert_eq!(sim.tile(3, 1), 0, "тайл восстановлен из возвращённого лома");
    assert_eq!(sim.scrap_at(2, 1), 0, "весь возврат ушёл в стройку");
}

// --- судьба груза ---------------------------------------------------------

/// Приказ снимает задачу переноса, но не груз: лом остаётся на коте и потом
/// доезжает до площадки, а не теряется и не сыплется на пол.
#[test]
fn an_order_releases_the_haul_but_not_the_load() {
    let mut sim = sim_from(&CORRIDOR);
    sim.set_cost(0, 2);
    sim.put_scrap(8, 1, 5);
    assert!(sim.add_blueprint(4, 2, 0));

    while sim.carrying_of("a") == 0 {
        sim.tick_n(1);
    }
    assert!(sim.set_target("a", 1, 1), "уводим носильщика приказом");
    assert!(!sim.has_haul("a"), "задача переноса снята");
    assert_eq!(sim.carrying_of("a"), 2, "груз остался в лапах");

    sim.tick_n(200);
    assert_eq!(sim.tile(4, 2), 0, "тот же лом всё-таки доехал до площадки");
}

/// Отмена чертежа посреди доставки: груз тоже остаётся на коте — иначе каждая
/// исправленная разметка сыпала бы лом по всей базе.
#[test]
fn a_cancelled_site_leaves_the_load_on_the_cat() {
    let mut sim = sim_from(&CORRIDOR);
    sim.set_cost(0, 2);
    sim.put_scrap(8, 1, 5);
    assert!(sim.add_blueprint(4, 2, 0));

    while sim.carrying_of("a") == 0 {
        sim.tick_n(1);
    }
    assert!(sim.plan_demolish(4, 2), "ластик снимает чертёж");

    sim.tick_n(20);
    assert!(
        !sim.has_haul("a"),
        "задача переноса снята вместе с чертежом"
    );
    assert_eq!(sim.carrying_of("a"), 2, "груз при коте");
    assert_eq!(sim.scrap_at(8, 1), 3, "на пол ничего не высыпалось");
}

/// Отмена площадки, на которую материал уже **сдали**: он возвращается кучей на
/// пол, а не исчезает (§12.31). Ошибка разметки стоит котовремени — терять за
/// неё материал незачем.
#[test]
fn a_cancelled_site_returns_the_delivered_material() {
    let mut sim = sim_from(&CORRIDOR);
    sim.set_cost(0, 2);
    sim.put_scrap(8, 1, 5);
    assert!(sim.add_blueprint(4, 2, 0));

    // Ждём, пока лом окажется именно на площадке, а не в лапах.
    while sim.delivered_at(4, 2).unwrap_or(0) == 0 {
        sim.tick_n(1);
    }
    let before = sim.scrap_total();
    assert!(sim.plan_demolish(4, 2), "ластик снимает чертёж");

    assert_eq!(sim.scrap_at(4, 2), 2, "завезённое легло кучей на клетку");
    assert_eq!(sim.scrap_total(), before, "и ничего не пропало");
}

/// Возврат ложится на саму площадку, а она обычно ещё пустота, — оттуда кучу
/// штатно сдвигает `settle_stacks` (§12.15), отдельного случая не нужно.
#[test]
fn material_returned_into_a_void_settles_onto_the_floor() {
    let mut sim = sim_from(&["#####", "#a..#", "#.###", "#####"]);
    sim.set_cost(0, 2);
    sim.put_scrap(3, 1, 4);
    sim.force_tile(1, 2, -1); // площадка в пустоте
    assert!(sim.add_blueprint(1, 2, 0));

    while sim.delivered_at(1, 2).unwrap_or(0) == 0 {
        sim.tick_n(1);
    }
    let before = sim.scrap_total();
    assert!(sim.plan_demolish(1, 2));

    sim.tick_n(2);
    assert_eq!(sim.scrap_at(1, 2), 0, "в пустоте лом не остался");
    assert_eq!(sim.scrap_total(), before, "он съехал на пол, а не пропал");
    assert!(sim.scrap_is_on_floor(), "и лежит на проходимой клетке");
}

// --- сколько носильщиков на одну площадку (§12.48) -------------------------

/// Дорогую площадку снабжают несколько котов разом: ходка на кота, пока
/// недостача больше обещанного.
///
/// До §12.48 у чертежа был claim на одного носильщика, и тайл в восемь ломов
/// означал восемь ходок подряд одним котом при свободных соседях.
#[test]
fn an_expensive_site_gets_several_haulers() {
    let mut sim = sim_from(&["##########", "#a.b.....#", "##########"]);
    sim.set_cost(0, 8);
    sim.set_carry("a", 4);
    sim.set_carry("b", 4);
    sim.put_scrap(5, 1, 8);
    assert!(sim.add_blueprint(9, 1, 0));

    sim.tick_n(1);
    assert!(sim.has_haul("a"), "поехал 'a'");
    assert!(sim.has_haul("b"), "и 'b' — недостачи хватает на обоих");
}

/// А дешёвую — один: пол в один лом это одна ходка, и второй кот приехал бы к
/// уже снабжённой площадке.
#[test]
fn a_cheap_site_takes_only_one_hauler() {
    let mut sim = sim_from(&["##########", "#a.b.....#", "##########"]);
    sim.set_cost(0, 1);
    sim.set_carry("a", 4);
    sim.set_carry("b", 4);
    sim.put_scrap(5, 1, 8);
    assert!(sim.add_blueprint(9, 1, 0));

    sim.tick_n(1);
    let went = ["a", "b"].iter().filter(|c| sim.has_haul(c)).count();
    assert_eq!(went, 1, "поехал ровно один");
}

/// Двое на одну площадку не привозят лишнего: берущий с кучи вычитает груз,
/// который уже везёт другой, — иначе излишек осел бы в лапах, где игроку его
/// не видно (§12.16).
#[test]
fn two_haulers_bring_exactly_what_is_missing() {
    let mut sim = sim_from(&["##########", "#a.b.....#", "##########"]);
    sim.set_cost(0, 6);
    sim.set_carry("a", 4);
    sim.set_carry("b", 4);
    sim.put_scrap(5, 1, 12);
    let before = sim.scrap_total();
    assert!(sim.add_blueprint(9, 1, 0));

    sim.tick_n(300);
    assert_eq!(sim.tile(9, 1), 0, "площадка достроена");
    assert_eq!(sim.scrap_total(), before - 6, "потрачено ровно шесть");
    for cat in ["a", "b"] {
        assert_eq!(sim.carrying_of(cat), 0, "в лапах у {cat} пусто");
    }
}

// --- наводка на кучу (§12.49) ----------------------------------------------

/// Двое, снабжающие одну площадку с ценой из двух типов, идут к разным кучам.
///
/// Тип кот выбирает у кучи, под ногами (§12.21), поэтому без наводки оба шли к
/// ближайшей — за ломом, — и второй возвращался пустым: деталь всё равно нужна.
#[test]
fn two_haulers_for_one_site_aim_at_different_piles() {
    let mut sim = sim_from(&["##########", "#a.b.....#", "##########"]);
    sim.set_cost_items(0, &[(0, 2), (1, 2)]);
    sim.set_carry("a", 4);
    sim.set_carry("b", 4);
    sim.put_item(5, 1, 0, 4); // лом
    sim.put_item(6, 1, 1, 4); // деталь
    assert!(sim.add_blueprint(9, 1, 0));

    sim.tick_n(1);
    let (x, y) = (sim.haul_aim_of("a"), sim.haul_aim_of("b"));
    assert!(x.is_some() && y.is_some(), "поехали оба");
    assert_ne!(x, y, "и нацелились на разные кучи");
}

/// Куча, расписанная идущему, второму коту не предлагается — ни в этом тике,
/// ни в следующих: наводка живёт в задаче и переживает тик.
#[test]
fn a_promised_pile_is_not_offered_to_another_cat() {
    let mut sim = sim_from(&["##########", "#a.b.....#", "##########"]);
    sim.set_cost(0, 1);
    sim.set_carry("a", 4);
    sim.set_carry("b", 4);
    sim.put_scrap(5, 1, 1); // ровно на одну ходку
    assert!(sim.add_blueprint(9, 1, 0));
    assert!(sim.add_blueprint(9, 0, 0), "вторая площадка, тоже за ломом");

    sim.tick_n(1);
    let went = ["a", "b"].iter().filter(|c| sim.has_haul(c)).count();
    assert_eq!(went, 1, "куча на одну ходку забирает одного кота");

    sim.tick_n(1);
    let went = ["a", "b"].iter().filter(|c| sim.has_haul(c)).count();
    assert_eq!(went, 1, "и на следующем тике второго тоже не зовут");
}

/// Наводка ничего не обещает: кучу могли разобрать, пока кот шёл. Тогда это
/// промах ценой ходки — задача снимается, кот свободен, материал цел (§12.15).
#[test]
fn a_vanished_pile_is_just_a_missed_trip() {
    let mut sim = sim_from(&["##########", "#a.......#", "##########"]);
    sim.set_cost(0, 1);
    sim.set_carry("a", 4);
    sim.put_scrap(7, 1, 1);
    assert!(sim.add_blueprint(9, 1, 0));

    sim.tick_n(1);
    assert!(sim.has_haul("a"), "поехал за ломом");
    let before = sim.scrap_total();
    sim.take_item(7, 1, 0); // кучу убрали из-под носа

    sim.tick_n(20);
    assert_eq!(sim.scrap_total(), before - 1, "пропала только снятая штука");
    assert_eq!(sim.carrying_of("a"), 0, "в лапах пусто");
    assert!(!sim.has_haul("a"), "задача отпущена");
}

/// Переразметка (вопрос из разговора о палитре): материала хватает на одну
/// площадку из трёх, а носильщиков двое. Материал обязан сойтись в одну
/// площадку, а не размазаться по двум так, что не достроится ни одна.
#[test]
fn scarce_material_finishes_one_site_instead_of_starting_many() {
    let mut sim = sim_from(&["##########", "#a......b#", "##########"]);
    sim.set_cost(0, 4);
    sim.put_scrap(1, 1, 2);
    sim.put_scrap(8, 1, 2);
    assert!(sim.add_blueprint(2, 2, 0));
    assert!(sim.add_blueprint(5, 2, 0));
    assert!(sim.add_blueprint(7, 2, 0));

    sim.tick_n(600);
    let built = [2, 5, 7].iter().filter(|&&x| sim.tile(x, 2) == 0).count();
    let spread: Vec<_> = [2, 5, 7].iter().map(|&x| sim.delivered_at(x, 2)).collect();
    assert_eq!(
        built, 1,
        "материала ровно на одну площадку; сдано: {spread:?}"
    );
}

/// Кучки по штуке рядом друг с другом кот набирает в лапы разом, а не по одной
/// за ходку (§12.466): лом после разбора завала лежит именно так.
#[test]
fn a_site_trip_gathers_neighbouring_piles() {
    let mut sim = sim_from(&["##########", "#a.......#", "#........#", "##########"]);
    sim.set_cost(0, 3);
    sim.set_carry("a", 4);
    for (x, y) in [(7, 1), (7, 2), (8, 1)] {
        sim.put_scrap(x, y, 1);
    }
    assert!(sim.add_blueprint(2, 3, 0));

    let mut most = 0;
    for _ in 0..200 {
        sim.tick_n(1);
        most = most.max(sim.carrying_of("a"));
    }
    assert_eq!(most, 3, "все три кучки — одной ходкой, а не по штуке");
    assert_eq!(sim.tile(2, 3), 0, "площадка обеспечена — тайл построен");
    assert_eq!(sim.scrap_total(), 0, "весь лом ушёл в стройку");
}

/// Склад между двумя котами: `a` пришёл за материалом для чертежа, `b` — с
/// грузом. Оба работают в один тик, `a` первым.
fn two_at_one_shelf(capacity: i32, item: usize, load: i32) -> Sim {
    let mut sim = sim_from(&["######", "#a.b.#", "######"]);
    sim.set_items(2);
    sim.set_auto_tidy(false);
    sim.set_capacity(1, capacity);
    sim.set_cost_items(2, &[(item, 4)]);
    sim.force_tile(2, 1, 1);
    sim.put_item(2, 1, item, 4);
    assert!(sim.add_blueprint(4, 1, 2));
    let site = {
        let mut q = sim.world.query_filtered::<Entity, With<Blueprint>>();
        q.single(&sim.world).expect("чертёж")
    };
    sim.send_load("a", HaulTo::Site(site));
    sim.give_load("b", 0, load);
    sim.send_load("b", HaulTo::Store(None));
    sim.tick();
    assert_eq!(sim.carrying_of("a"), 4, "материал поднят");
    sim
}

#[test]
fn a_pickup_for_a_site_frees_the_shelf_at_once() {
    let mut sim = two_at_one_shelf(4, 1, 3);
    assert_eq!(sim.carrying_of("b"), 0, "место освободилось тем же тиком");
    assert_eq!(sim.item_at(2, 1, 0), 3);
}

/// Выбранная до нуля куча доживает до конца тика; сданное в неё пропало бы.
#[test]
fn a_load_put_on_an_emptied_pile_is_not_lost() {
    let mut sim = two_at_one_shelf(10, 0, 3);
    assert_eq!(sim.carrying_of("b"), 0);
    assert_eq!(sim.item_at(2, 1, 0), 3, "сданное лежит на складе");
}
