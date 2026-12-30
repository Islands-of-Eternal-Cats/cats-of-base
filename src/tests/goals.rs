//! Цели партии (§12.58).
//!
//! Целей в схеме `sim_from` нет (`GoalRules` пуст), как нет вылазок и рынка:
//! цель — контент рулсета. Включают её `set_goal` и `set_hidden_goal`.
//!
//! Проверять здесь надо три вещи, и все три — про **разницу между состоянием и
//! поступком**:
//!   * взятая цель не снимается, когда условие перестало выполняться;
//!   * журнальное условие не засчитывает чужое (аптечку купили, а не сделали);
//!   * журнальное условие не теряет своё (заработал и потратил).
//!
//! Остальное — арифметика счётчика и невидимость скрытой цели.

use super::*;

const SCRAP: usize = 0;
const PART: usize = 1;

/// Коридор со складом в (5,1); один кот `a`. Общий мир для целей на имущество.
fn sim_with_storage() -> Sim {
    let mut sim = sim_from(&["########", "#a....b#", "########"]);
    sim.set_items(2);
    sim.set_capacity(1, 100);
    sim.force_tile(5, 1, 1);
    sim
}

// --- условия-состояния ------------------------------------------------------

#[test]
fn a_built_tile_closes_its_goal() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let goal = sim.set_goal(GoalTest::Tile(1, 1));
    sim.tick_n(1);
    assert!(!sim.goal_taken(goal), "тайла ещё нет");

    sim.force_tile(3, 1, 1);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "построили — цель взята");
}

#[test]
fn a_tile_goal_counts_cells() {
    let mut sim = sim_from(&["######", "#a...#", "######"]);
    let goal = sim.set_goal(GoalTest::Tile(1, 2));

    sim.force_tile(3, 1, 1);
    sim.tick_n(1);
    assert_eq!(sim.goal_progress(goal), Some((1, 2)), "одна из двух");
    assert!(!sim.goal_taken(goal));

    sim.force_tile(4, 1, 1);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "вторая клетка закрыла цель");
}

/// Цель на склад мерит **склад**, а не всё имущество базы: платит именно он
/// (§12.24, §12.53). Куча на полу в счёт не идёт — иначе игрок видел бы полную
/// полоску и не понимал, почему цель не берётся.
#[test]
fn a_storage_goal_ignores_the_floor() {
    let mut sim = sim_with_storage();
    let goal = sim.set_goal(GoalTest::Stored(vec![(SCRAP, 10)]));

    sim.put_item(3, 1, SCRAP, 10); // на полу коридора
    sim.tick_n(1);
    assert_eq!(sim.goal_progress(goal), Some((0, 10)), "пол не склад");
    assert!(!sim.goal_taken(goal));

    sim.put_item(5, 1, SCRAP, 10); // на складе
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "склад закрыл цель");
}

/// Набор мерится по самому дальнему от цели предмету: узкое место — это и есть
/// то, что игроку надо знать.
#[test]
fn a_storage_goal_shows_the_worst_item() {
    let mut sim = sim_with_storage();
    let goal = sim.set_goal(GoalTest::Stored(vec![(SCRAP, 10), (PART, 10)]));

    sim.put_item(5, 1, SCRAP, 10);
    sim.put_item(5, 1, PART, 2);
    sim.tick_n(1);
    assert_eq!(
        sim.goal_progress(goal),
        Some((2, 10)),
        "деталь — узкое место"
    );
    assert!(!sim.goal_taken(goal), "набор покрыт не весь");
}

#[test]
fn a_tech_closes_its_goal() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let goal = sim.set_goal(GoalTest::Tech("materials".to_string()));
    sim.tick_n(1);
    assert!(!sim.goal_taken(goal));

    sim.set_tech("materials");
    sim.tick_n(1);
    assert!(sim.goal_taken(goal));
}

#[test]
fn a_cats_goal_counts_the_whole_base() {
    let mut sim = sim_from(&["######", "#ab..#", "######"]);
    let two = sim.set_goal(GoalTest::Cats(2));
    let three = sim.set_goal(GoalTest::Cats(3));
    sim.tick_n(1);

    assert!(sim.goal_taken(two), "двое есть");
    assert!(!sim.goal_taken(three), "третьего нет");
}

// --- взятая цель не снимается ----------------------------------------------

/// Главное свойство (§12.58): условие расходуемо, а поступок нет. Потраченный
/// лом не отнимает «Кладовую» — иначе галочка врала бы каждый раз, когда игрок
/// тратит то, что накопил, то есть постоянно.
#[test]
fn a_goal_survives_spending_what_earned_it() {
    let mut sim = sim_with_storage();
    let goal = sim.set_goal(GoalTest::Stored(vec![(SCRAP, 10)]));

    sim.put_item(5, 1, SCRAP, 10);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "цель взята");

    sim.take_item(5, 1, SCRAP);
    sim.tick_n(2);
    assert!(sim.goal_taken(goal), "лом потрачен, а поступок остался");
    assert_eq!(sim.goals_taken(), 1, "и второй раз не засчиталась");
}

/// Цель отмечается тиком, а не «когда-нибудь»: панель разворачивает его в день.
#[test]
fn a_goal_remembers_the_tick_it_was_taken() {
    let mut sim = sim_with_storage();
    let goal = sim.set_goal(GoalTest::Stored(vec![(SCRAP, 1)]));

    sim.tick_n(5);
    assert_eq!(sim.goal_at(goal), None, "ещё не взята");

    sim.put_item(5, 1, SCRAP, 1);
    sim.tick_n(1);
    assert_eq!(sim.goal_at(goal), Some(6), "взята на шестом тике");
}

// --- условия-журналы --------------------------------------------------------

/// Ради этого условие и сделано журнальным (§12.58). Аптечка, попавшая на базу
/// со стороны — покупкой или добычей, — цель не закрывает: смысл цели в
/// мастерской, а «предмет есть на базе» этого не различает.
#[test]
fn a_craft_goal_ignores_goods_that_came_from_elsewhere() {
    let mut sim = sim_with_storage();
    let recipe = sim.set_recipe(200, &[(SCRAP, 2)], &[(PART, 1)], &[]);
    let goal = sim.set_goal(GoalTest::Craft(recipe));

    // Ровно то, что выдаёт рецепт, но принесённое извне.
    sim.put_item(5, 1, PART, 5);
    sim.tick_n(2);
    assert!(!sim.goal_taken(goal), "принесённое не считается сделанным");
    assert!(sim.crafted_done().is_empty(), "и в журнал не попало");
}

#[test]
fn a_craft_goal_closes_when_the_shop_makes_one() {
    let mut sim = sim_with_storage();
    sim.set_shop(2, true);
    sim.force_tile(3, 1, 2);
    let recipe = sim.set_recipe(20, &[(SCRAP, 2)], &[(PART, 1)], &[]);
    let goal = sim.set_goal(GoalTest::Craft(recipe));
    sim.put_item(5, 1, SCRAP, 10);

    assert!(sim.start_craft(recipe, 1));
    sim.tick_n(30);
    assert_eq!(sim.crafted_done(), vec![recipe], "штука сделана");
    assert!(sim.goal_taken(goal), "и цель взята");
}

/// Зеркало предыдущего теста с другой стороны: журнал не теряет **своё**.
/// `Money` тут не годится — продавший сотню и потративший её не увидел бы цели
/// никогда, хотя торговал дважды.
#[test]
fn an_earned_goal_is_not_reset_by_spending() {
    let mut sim = sim_with_storage();
    let goal = sim.set_goal(GoalTest::Earned(50));

    // Журнал и счёт двигаются порознь: заработок только растёт.
    sim.world.resource_mut::<Earned>().0 = 30;
    sim.set_money(30);
    sim.tick_n(1);
    assert_eq!(sim.goal_progress(goal), Some((30, 50)));

    sim.set_money(0); // всё потратили
    sim.world.resource_mut::<Earned>().0 = 60;
    sim.tick_n(1);
    assert!(
        sim.goal_taken(goal),
        "цель мерит заработанное, а не остаток"
    );
    assert_eq!(sim.money(), 0, "денег при этом нет");
}

// --- скрытая цель -----------------------------------------------------------

/// Скрытая цель не уходит наружу, пока не взята: прятать её в JS значит
/// объявить её в devtools (§12.28, §12.58).
#[test]
fn a_hidden_goal_stays_out_of_the_snapshot_until_taken() {
    let mut sim = sim_with_storage();
    let goal = sim.set_hidden_goal(GoalTest::Stored(vec![(SCRAP, 1)]));

    sim.tick_n(1);
    assert!(!sim.goal_is_visible(goal), "невзятая скрытая не видна");

    sim.put_item(5, 1, SCRAP, 1);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal));
    assert!(sim.goal_is_visible(goal), "взятая — видна");
}

/// Скрытая не входит в знаменатель: партия проходится вчистую без неё.
#[test]
fn a_hidden_goal_is_not_counted_towards_the_finale() {
    let mut sim = sim_with_storage();
    sim.set_goal(GoalTest::Cats(1));
    sim.set_hidden_goal(GoalTest::Stored(vec![(SCRAP, 1)]));

    assert_eq!(sim.goals_required(), 1, "в счёт идёт только нескрытая");
}

// --- журналы пишутся в одном месте ------------------------------------------

/// Провал в журнал не идёт: «сходил и вернулся ни с чем» — не поступок, за
/// который дают цель (§12.58).
#[test]
fn a_failed_raid_is_not_logged() {
    let mut sim = sim_from(&["#######", "#ab...#", "#######"]);
    sim.set_gate(1, true);
    sim.set_relay(1, true);
    sim.force_tile(5, 1, 1);
    // Заведомо непосильная сложность: сила отряда 2, danger 100.
    let mission = sim.set_risky_mission(2, 2, 100, 0, &[(SCRAP, 4)]);
    let goal = sim.set_goal(GoalTest::Raid(mission));

    assert!(sim.launch(mission, vec!["a".into(), "b".into()]));
    sim.tick_n(40);
    assert!(sim.raids_done().is_empty(), "провал в журнал не пишется");
    assert!(!sim.goal_taken(goal), "и цель не берётся");
}

#[test]
fn a_successful_raid_closes_its_goal() {
    let mut sim = sim_from(&["#######", "#ab...#", "#######"]);
    sim.set_items(1);
    sim.set_gate(1, true);
    sim.set_relay(1, true);
    sim.force_tile(5, 1, 1);
    let mission = sim.set_mission(2, 2, &[(SCRAP, 4)]);
    let goal = sim.set_goal(GoalTest::Raid(mission));

    assert!(sim.launch(mission, vec!["a".into(), "b".into()]));
    sim.tick_n(40);
    assert_eq!(sim.raids_done(), vec![mission], "успех записан");
    assert!(sim.goal_taken(goal), "и цель взята");
}

// --- счётчик панели ---------------------------------------------------------

/// Панель и система считают **одним выражением** (§12.58, инвариант 14):
/// разойдись они — игрок увидел бы полную полоску у незакрытой цели.
#[test]
fn the_panel_counter_matches_the_threshold() {
    let mut sim = sim_with_storage();
    let goal = sim.set_goal(GoalTest::Stored(vec![(SCRAP, 10)]));

    for n in [3, 7, 9] {
        sim.put_item(5, 1, SCRAP, n);
        sim.tick_n(1);
        let (have, need) = sim.goal_progress(goal).expect("цель видна");
        assert_eq!(need, 10);
        assert_eq!(
            have >= need,
            sim.goal_taken(goal),
            "полоска и засчитывание разошлись на {have}"
        );
    }
}

/// У целей без числа счётчик двоичный: панели хватает «нет» и «есть», а полоску
/// там рисовать нечем.
#[test]
fn a_yes_or_no_goal_has_a_binary_counter() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let goal = sim.set_goal(GoalTest::Tech("materials".to_string()));

    sim.tick_n(1);
    assert_eq!(sim.goal_progress(goal), Some((0, 1)));

    sim.set_tech("materials");
    sim.tick_n(1);
    assert_eq!(sim.goal_progress(goal), Some((1, 1)));
}

// --- ачивка со сроком (§12.158) ---------------------------------------------

/// **Условия связки проверяются все, а не первое.**
#[test]
fn a_goal_with_two_conditions_waits_for_both() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_goal_all(vec![GoalTest::Stored(vec![(SCRAP, 5)]), GoalTest::Cats(2)]);

    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(2);
    assert!(!sim.goal_taken(goal), "кота второго нет, а цель уже взята");
}

/// **Полоска показывает узкое место связки, а не первое условие.**
///
/// Склад набран целиком, репутации нет вовсе — счётчик обязан говорить про
/// репутацию: игрок читает по нему, чего ещё не хватает.
#[test]
fn a_goal_counter_shows_the_narrowest_condition() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let police = sim.set_faction(100);
    let goal = sim.set_goal_all(vec![
        GoalTest::Stored(vec![(SCRAP, 5)]),
        GoalTest::Standing(vec![(police, 10)]),
    ]);

    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(2);
    assert_eq!(
        sim.goal_progress(goal),
        Some((0, 10)),
        "счётчик не про репутацию"
    );
    assert!(!sim.goal_taken(goal));

    sim.set_standing(police, 10);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "оба условия сошлись, а цель не взята");
}

/// **Репутация мерится состоянием: упавшая ниже порога цель не открывает.**
///
/// Она знаковая и умеет падать (§12.43), поэтому «доходил хоть раз» и «стоишь
/// сейчас» — разные вещи, и достижением названо второе.
#[test]
fn a_standing_goal_follows_the_scale_down() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let police = sim.set_faction(100);
    let goal = sim.set_goal(GoalTest::Standing(vec![(police, 40)]));

    sim.set_standing(police, 20);
    sim.tick_n(1);
    assert_eq!(sim.goal_progress(goal), Some((20, 40)));
    assert!(!sim.goal_taken(goal));

    // Минус в счётчик не уходит: полоска показывает путь к цели, а не шкалу.
    sim.set_standing(police, -30);
    sim.tick_n(1);
    assert_eq!(
        sim.goal_progress(goal),
        Some((0, 40)),
        "минус протёк в счётчик"
    );

    sim.set_standing(police, 40);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal));
}

/// **Взятая до срока цель остаётся взятой и после него** — `Goals` только растёт.
#[test]
fn a_dated_goal_stays_taken_after_its_deadline() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_optional_goal(vec![GoalTest::Stored(vec![(SCRAP, 5)])], Some(10));

    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(3);
    assert!(sim.goal_taken(goal), "цель не взялась до срока");

    sim.tick_n(30);
    assert!(sim.goal_taken(goal), "срок отнял уже взятое");
}

/// **Просроченная цель не берётся, даже когда условие сошлось.**
///
/// И не наказывает ничем: мир идёт дальше, партия цела — просто ачивка не
/// досталась (§12.158).
#[test]
fn an_expired_goal_is_never_taken() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_optional_goal(vec![GoalTest::Stored(vec![(SCRAP, 5)])], Some(5));

    sim.tick_n(10);
    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(5);
    assert!(!sim.goal_taken(goal), "цель взялась после срока");
}

/// **Просрочку считает ядро и говорит о ней панели** (§12.53): промах виден,
/// иначе строка молча стоит незакрытой и читается как поломка счётчика.
#[test]
fn an_expired_goal_says_so_in_the_snapshot() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_optional_goal(vec![GoalTest::Cats(9)], Some(5));

    sim.tick_n(3);
    assert!(
        !sim.goal_expired(0),
        "срок ещё не вышел, а панель говорит обратное"
    );

    sim.tick_n(5);
    assert!(sim.goal_expired(0), "срок вышел, а панель молчит");
}

/// **Необязательная цель в счёт «Цели N/7» не идёт, но из снапшота не пропадает.**
///
/// Этим она и отличается от скрытой: к сроку надо целиться, значит цель обязана
/// быть видна с начала (§12.158).
#[test]
fn an_optional_goal_is_visible_but_uncounted() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_goal(GoalTest::Cats(1));
    let extra = sim.set_optional_goal(vec![GoalTest::Cats(9)], None);

    assert_eq!(
        sim.goals_required(),
        1,
        "необязательная попала в счёт финала"
    );
    assert!(
        sim.goal_is_visible(extra),
        "необязательная не видна с начала"
    );
}

/// **Котоденьги мерятся казной, а не заработком** (§12.159): потратил — цель
/// снова открыта. Этим условие и отличается от журнального `Earned`.
#[test]
fn a_money_goal_follows_the_purse() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let goal = sim.set_goal(GoalTest::Money(50));

    sim.set_money(50);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "денег хватает, а цель не взята");

    // Взятая цель не снимается — `Goals` только растёт (§12.58).
    sim.set_money(0);
    sim.tick_n(1);
    assert!(sim.goal_taken(goal), "трата отняла уже взятое");
}

/// **Дата ставится, когда условие стало держаться, и снимается, когда
/// перестало** (§12.159): «набрал ещё в день 12», сказанное про склад, который
/// потом слили и набрали заново, — неправда о том самом, чем игрок гордится.
#[test]
fn a_part_date_restarts_when_the_condition_breaks() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_goal_all(vec![
        GoalTest::Stored(vec![(SCRAP, 5)]),
        GoalTest::Money(50),
    ]);

    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(2);
    assert!(
        sim.goal_holds(goal)[0].is_some(),
        "склад набран, а отметки нет"
    );

    // Лом увезли: отметка снимается, и набранный заново склад получит новую дату.
    sim.take_item(2, 1, SCRAP);
    sim.tick_n(1);
    assert_eq!(sim.goal_holds(goal)[0], None, "отметка пережила растрату");
}

/// **Даты замерзают в момент взятия и дальше не двигаются** (§12.159): дальше
/// склад тратят, а репутация падает, и живая отметка к этому времени уже снята.
#[test]
fn part_dates_freeze_when_the_goal_is_taken() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_goal_all(vec![
        GoalTest::Stored(vec![(SCRAP, 5)]),
        GoalTest::Money(50),
    ]);

    // Склад сходится рано, деньги — заметно позже: в поздравлении обязаны стоять
    // две **разные** даты, иначе оно рассказывает не о партии, а о последнем тике.
    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(5);
    sim.set_money(50);
    sim.tick_n(1);

    let parts = sim.goal_parts(goal);
    assert_eq!(parts.len(), 2, "дат столько же, сколько условий");
    assert!(parts[0] < parts[1], "склад сошёлся раньше денег: {parts:?}");
    assert_eq!(
        sim.goal_at(goal),
        Some(parts[1]),
        "цель взята по последнему"
    );

    // Всё растратили — даты стоят там же.
    sim.take_item(2, 1, SCRAP);
    sim.set_money(0);
    sim.tick_n(3);
    assert_eq!(sim.goal_parts(goal), parts, "даты поехали после взятия");
}

/// **Пока цель не взята, дат наружу нет вовсе.** Они ещё двигаются, и показывать
/// их как итог нечего.
#[test]
fn part_dates_stay_home_until_the_goal_is_taken() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let goal = sim.set_goal_all(vec![GoalTest::Money(50), GoalTest::Cats(9)]);

    sim.set_money(50);
    sim.tick_n(2);
    assert!(sim.goal_holds(goal)[0].is_some(), "живая отметка не встала");
    assert!(sim.goal_parts(goal).is_empty(), "даты уехали до взятия");
}

// --- боевой рулсет ----------------------------------------------------------
//
// Сторож ловит рассогласование кода и контента, которого синтетика не увидит:
// цель со сбитым `id`, цель, выполненную на старте, и — главное — цель, которая
// требует от игрока проиграть или выбрать сторону развилки.

fn shipped() -> Sim {
    opened(Sim::new(include_str!("../../assets/rulesets/core.yaml")).expect("рулсет"))
}

/// **Ни одна цель не потерялась при разборе.**
///
/// `GoalRules` собирается `filter_map`'ом: цель со сбитым `id` предмета, тайла
/// или рецепта не даёт ошибки — она просто исчезает. Это самый тихий из
/// возможных отказов (список молча короче), поэтому его и сторожим первым.
#[test]
fn the_shipped_ruleset_keeps_every_goal() {
    let sim = shipped();
    assert_eq!(
        sim.goal_specs().len(),
        sim.goals.len(),
        "цель потерялась при разборе — сбит id предмета, тайла, миссии или рецепта",
    );
    assert!(!sim.goal_specs().is_empty(), "целей нет вовсе");
}

/// **Ни одна цель не выполнена на старте** — иначе это не цель, а поздравление.
#[test]
fn the_shipped_ruleset_starts_with_every_goal_open() {
    let mut sim = shipped();
    sim.tick_n(1);
    assert_eq!(
        sim.goals_taken(),
        0,
        "цель закрылась на первом тике: игроку нечего в ней делать",
    );
}

/// **Ни одна обязательная цель не требует провала.**
///
/// Плен случается только от провала вылазки (§12.40), поэтому цель на вылазку за своим
/// обязана быть скрытой: требовать её значило бы требовать проиграть, а партия
/// должна проходиться вчистую.
#[test]
fn the_shipped_ruleset_never_requires_losing() {
    let sim = shipped();
    let rescue: Vec<bool> = sim.mission_sides().iter().map(|s| s.4).collect();
    for (def, (kind, tests, _)) in sim.goal_specs().iter().enumerate() {
        for test in tests {
            if let GoalTest::Raid(m) = test {
                assert!(
                    !rescue[*m] || *kind != GoalKind::Required,
                    "цель {def} требует вылазки за пленным, а она бывает только после провала",
                );
            }
        }
    }
}

/// **Ни одна обязательная цель не выбирает сторону развилки за игрока.**
///
/// Гвоздь приходит от Синдиката, «Логово» открывает Полиция, и взять обе стороны
/// разом нельзя (§12.43). Цель, выполнимая только с одной из них, превратила бы
/// развилку в единственно верный путь и обесценила бы самую дорогую механику
/// проекта — поэтому цель на найм спрашивает **любого** новичка, а цель на
/// вылазку обязана иметь незакрытый вариант.
#[test]
fn the_shipped_ruleset_never_picks_a_side_for_the_player() {
    let sim = shipped();
    let sides = sim.mission_sides();
    let recruits = sim.recruit_needs();

    for (def, (kind, tests, _)) in sim.goal_specs().iter().enumerate() {
        // Требует только обязательная: необязательная и скрытая партию не
        // держат, и сторона в них — предложение, а не программа (§12.158).
        if *kind != GoalKind::Required {
            continue;
        }
        for test in tests {
            match test {
                GoalTest::Raid(m) => assert!(
                    sides[*m].3.is_empty(),
                    "цель {def} требует вылазки с полом доверия — это выбор стороны",
                ),
                // Найм адресован числу котов, а не кандидату: закрыть её обязан
                // хоть кто-то, кого не присылает фракция.
                GoalTest::Cats(_) => assert!(
                    recruits.iter().any(|needs| needs.is_empty()),
                    "цель {def} на пополнение: все кандидаты за фракционными воротами",
                ),
                GoalTest::Standing(_) => panic!(
                    "цель {def} требует репутации: обязательная цель не вправе \
                     двигать игрока к стороне развилки",
                ),
                _ => {}
            }
        }
    }
}

/// **Срок бывает только у необязательной цели** (§12.158).
///
/// Обязательная с просроченным сроком — это молчаливый проигрыш по времени:
/// финал не соберётся уже никогда, а игре об этом сказать нечем. Скрытая со
/// сроком не лучше: к сроку, о котором не объявлено, нельзя целиться.
#[test]
fn the_shipped_ruleset_only_dates_optional_goals() {
    let sim = shipped();
    for (def, (kind, _, before)) in sim.goal_specs().iter().enumerate() {
        if before.is_some() {
            assert_eq!(
                *kind,
                GoalKind::Optional,
                "у цели {def} есть срок, но она не необязательная: промах по нему \
                 либо запирает финал, либо не объявлен вовсе",
            );
        }
    }
}

/// **Цель на репутацию просит не больше, чем шкала может дать.**
///
/// `span` фракции — потолок доверия (§12.43), и цель выше него невыполнима не
/// «трудно», а арифметически. Ошибка тихая: цель просто никогда не закроется.
#[test]
fn the_shipped_ruleset_keeps_standing_goals_within_span() {
    let sim = shipped();
    let spans = sim.faction_spans();
    for (def, (_, tests, _)) in sim.goal_specs().iter().enumerate() {
        for test in tests {
            if let GoalTest::Standing(need) = test {
                assert!(!need.is_empty(), "цель {def}: репутация без фракций");
                for &(faction, value) in need {
                    assert!(
                        value <= spans[faction],
                        "цель {def} просит {value} репутации у фракции {faction}, \
                         а её потолок {}",
                        spans[faction],
                    );
                }
            }
        }
    }
}

/// **Цель со сроком выполнима в отпущенное время — хотя бы по добыче.**
///
/// Сторож грубый намеренно: он не моделирует партию, а ловит опечатку в порядке
/// величины — срок, за который нужного не набрать, даже если гонять лучшую
/// вылазку без остановки и не тратить ни штуки. Это ровно тот класс ошибки,
/// который синтетика не увидит, а игрок примет за поломку.
#[test]
fn the_shipped_ruleset_leaves_time_for_dated_goals() {
    let sim = shipped();
    for (def, (_, tests, before)) in sim.goal_specs().iter().enumerate() {
        let Some(last) = before else { continue };
        for test in tests {
            let GoalTest::Stored(need) = test else {
                continue;
            };
            for &(item, count) in need {
                let best = sim.best_loot_rate(item);
                assert!(
                    best > 0.0,
                    "цель {def} просит предмет {item} к сроку, а добыть его негде",
                );
                let ticks = count as f64 / best;
                assert!(
                    ticks <= *last as f64,
                    "цель {def}: {count} предмета {item} — это {ticks:.0} тиков \
                     непрерывных вылазок при сроке {last}",
                );
            }
        }
    }
}

/// **Цель на пополнение не просит больше котов, чем их бывает.**
///
/// Больше стартовой тройки плюс всех кандидатов база не получит никогда: коты
/// уникальны и нанимаются по разу (§12.24), а рулсет новых не порождает. Ошибка
/// тихая — цель просто не закрывается, и отличить её от «ещё не дошёл» нечем.
#[test]
fn the_shipped_ruleset_never_asks_for_more_cats_than_exist() {
    let mut sim = shipped();
    let all = sim.unit_count() + sim.recruit_needs().len();
    for (def, (_, tests, _)) in sim.goal_specs().iter().enumerate() {
        for test in tests {
            if let GoalTest::Cats(n) = test {
                assert!(
                    *n as usize <= all,
                    "цель {def} просит {n} котов, а больше {all} база не соберёт",
                );
            }
        }
    }
}

// --- Очередь целей (§12.209) ------------------------------------------------

/// Цели, до которой очередь не дошла, **не существует**: её не видно и её
/// нельзя взять.
///
/// Второе важнее первого. Условие следующей цели часто выполняется само —
/// «100 лома на складе» набирается раньше, чем игрок дойдёт до первой вылазки, —
/// и цель, которую только прячут, всплывает уже взятой: игрок получает галочку
/// вместо задачи, то есть ровно то, ради отмены чего очередь и заведена.
#[test]
fn a_goal_waiting_its_turn_is_neither_shown_nor_taken() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let first = sim.set_goal(GoalTest::Earned(10));
    // Условие следующей выполнено с нулевого тика: коты на базе есть всегда.
    let next = sim.set_goal_after(GoalTest::Cats(1), first);

    sim.tick_n(5);
    assert!(!sim.goal_taken(next), "цель ждёт своей очереди");
    assert!(
        !sim.goal_is_visible(next),
        "и наружу не уходит: прятать её в JS значит объявить её в devtools",
    );

    sim.world.resource_mut::<Earned>().0 = 10;
    sim.tick_n(1);
    assert!(sim.goal_taken(first), "предшественник взят");
    assert!(sim.goal_is_visible(next), "и следующая показалась");
    assert!(
        !sim.goal_taken(next),
        "но не взялась тем же тиком: игрок обязан увидеть задачу, а не галочку",
    );

    sim.tick_n(1);
    assert!(sim.goal_taken(next), "а следующим — взялась");
}

/// Дата условия у ждущей цели считается **с её очереди**, а не с тика, когда
/// мир случайно сошёлся (§12.159): дата у цели, которой ещё нет, — это дата не
/// о ней.
#[test]
fn a_waiting_goal_dates_from_its_turn() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    let first = sim.set_goal(GoalTest::Earned(10));
    let next = sim.set_goal_after(GoalTest::Cats(1), first);

    sim.tick_n(50); // условие следующей держится всё это время, а её самой нет
    assert!(!sim.goal_taken(next));

    sim.world.resource_mut::<Earned>().0 = 10;
    sim.tick_n(2);
    assert!(sim.goal_taken(next), "очередь дошла");
    let at = sim.goal_at(next).expect("взята");
    assert!(
        at > 50,
        "дата взятия — сегодняшняя, а не задним числом: {at}"
    );
    assert_eq!(
        sim.goal_parts(next),
        vec![at],
        "и дата условия та же: раньше своей очереди цель ничего не держала",
    );
}

/// **Боевой рулсет: очередь идёт вперёд и по обязательным целям.**
///
/// Три ошибки, каждая тихая. Предшественник **ниже по списку** — индекс не
/// разрешится, и цель просто откроется сразу (цикла в ядре не бывает по
/// построению, а вот замысел цепочки развалится молча). Предшественник
/// **скрытый или необязательный** — цель повиснет за тем, чего может не
/// случиться вовсе: скрытая берётся только из провала (§12.40), у
/// необязательной есть срок. И **срок у ждущей цели** — он считается от
/// нулевого тика, а цель до своей очереди не существует, то есть часть срока
/// сгорает до того, как игрок о цели узнал.
#[test]
fn the_shipped_ruleset_chains_goals_forward() {
    let sim = shipped();
    let specs = sim.goal_specs();
    for (def, prev) in sim.goal_order().iter().enumerate() {
        let Some(prev) = *prev else { continue };
        assert!(prev < def, "цель {def} ждёт цель {prev}, стоящую ниже");
        assert_eq!(
            specs[prev].0,
            GoalKind::Required,
            "цель {def} ждёт цель {prev}, которая может не случиться вовсе",
        );
        assert_eq!(
            specs[def].2, None,
            "у цели {def} и очередь, и срок: часть срока сгорит до её появления",
        );
    }
}

/// **Боевой рулсет: на старте открыта ровно одна обязательная цель.**
///
/// В этом вся §12.209: игрок, который ещё не понял ни одной механики, видит
/// одно дело, а не семь. Сторож ловит забытый `after` у новой цели — список
/// снова становится списком, и заметить это можно только пересчитав строки
/// глазами.
#[test]
fn the_shipped_ruleset_opens_one_goal_at_a_time() {
    let mut sim = shipped();
    sim.tick_n(1);
    let open = sim.goals().iter().filter(|g| g.kind == "required").count();
    assert_eq!(open, 1, "обязательных целей на старте {open}, а не одна");
}

// --- режим партии (§12.465) ---------------------------------------------------

/// **В свободной игре цели со сроком нет вовсе**: ни в панели, ни во взятии —
/// даже когда условие сошлось до срока.
#[test]
fn free_play_never_takes_a_dated_goal() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_mode(GameMode::Free);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_optional_goal(vec![GoalTest::Stored(vec![(SCRAP, 5)])], Some(50));

    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(5);
    assert!(!sim.goal_taken(goal), "свободная игра взяла цель со сроком");
    assert!(
        !sim.goal_is_visible(goal),
        "свободная игра показала цель со сроком"
    );
}

/// **Цели без срока свободная игра не трогает**: учебная очередь одна на оба
/// режима, и необязательная без срока остаётся вызовом и там.
#[test]
fn free_play_keeps_undated_goals() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_mode(GameMode::Free);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_optional_goal(vec![GoalTest::Stored(vec![(SCRAP, 5)])], None);

    sim.put_item(2, 1, SCRAP, 5);
    sim.tick_n(5);
    assert!(
        sim.goal_taken(goal),
        "свободная игра не взяла цель без срока"
    );
}

/// **Итог испытания видит счёт по каждому условию** — тем же выражением, что
/// и узкое место: строки итога обязаны сходиться со счётчиком панели.
#[test]
fn a_goal_reports_every_condition_separately() {
    let mut sim = sim_from(&["#####", "#a..#", "#####"]);
    sim.set_items(2);
    sim.set_capacity(0, 100);
    let goal = sim.set_optional_goal(
        vec![GoalTest::Stored(vec![(SCRAP, 5)]), GoalTest::Cats(3)],
        Some(50),
    );
    sim.put_item(2, 1, SCRAP, 2);
    sim.tick_n(2);
    let snap = sim.goals().into_iter().find(|g| g.def == goal).unwrap();
    assert_eq!(snap.steps, vec![(2, 5), (1, 3)]);
    assert_eq!((snap.have, snap.need), (1, 3), "узкое место — коты");
}

/// **Боевой рулсет: в свободной игре ни одной цели со сроком, в испытании — есть.**
///
/// Первое — обещание меню: «свободная игра» без единого дедлайна. Второе —
/// само испытание: без цели со сроком пункт меню вёл бы в ту же песочницу.
#[test]
fn the_shipped_ruleset_dates_nothing_in_free_play() {
    let mut sim = shipped();
    assert!(
        sim.goal_specs()
            .iter()
            .any(|(_, _, before)| before.is_some()),
        "в рулсете нет цели со сроком — испытанию нечего отсчитывать"
    );
    sim.set_mode(GameMode::Free);
    // Очередь целей открываем целиком: отсеивать обязан режим, а не очередь.
    let n = sim.goal_specs().len();
    for def in 0..n {
        sim.world.resource_mut::<GoalRules>().0[def].after = None;
    }
    sim.tick_n(2);
    for g in sim.goals() {
        assert_eq!(
            g.before, 0,
            "в свободной игре видна цель {} со сроком",
            g.def
        );
    }
}
