//! Конец работы: кого потеряли, чем заплатили, что засчитано и что дальше.

use bevy_ecs::prelude::*;

use crate::components::*;

use super::field::drop_order;
use super::loot::{collect, frozen, order_fame};
use super::route::{field_way, hex_len};
use super::run::{CrewQuery, RaidBooks, RaidRules};
use super::verdict::{Outcome, sway};

/// Есть ли на базе силы прийти за пленным — считается **до** того, как его
/// оставят (§12.40).
///
/// Плен обратим по определению: он стоит котовремени, а не кота (§12.37). Но
/// обратимость держится не на обещании, а на этой проверке: если базе некем
/// снарядить самый маленький спасательный отряд, отряд тащит раненого сам, и
/// плена не случается вовсе. Иначе провал на трёх котах запирал бы игру
/// насмерть — та самая необратимость, которой §12.10 избегает.
///
/// Считаются вылазки, доступные **прямо сейчас**: известность только растёт
/// (§12.24), но ждать её, сидя в плену, кот будет столько же, сколько никогда.
///
/// Фракционных ворот здесь нет **намеренно** (§12.43), и это не экономия. Вся
/// обратимость плена держится на том, что известность монотонна: до порога
/// база рано или поздно дорастёт, и проверка честна. Репутация умеет падать —
/// значит база, рассорившаяся со всеми, теряла бы кота навсегда. Это смерть
/// через чёрный ход, которой в игре нет (§12.37), поэтому вылазка за своим не
/// закрыта ни репутацией, ни `needs` у самого правила.
fn rescue_is_possible(rules: &MissionRules, fame: i32, on_base: usize) -> bool {
    rules
        .0
        .iter()
        .any(|r| r.rescue && r.requires <= fame && r.squad <= on_base)
}

/// Сколько котов числит база и сколько из них потеряно **в этом же тике**.
///
/// `Captive` вешает `Commands`, то есть запрос пленных увидит его только
/// следующим тиком, а кончить дело разом может не один отряд (§12.59). Без счёта
/// `lost` два провала подряд оставили бы двоих там, где база тянет только одного.
pub(super) struct Roll {
    /// Личный состав за вычетом пленных; ушедшие в поле входят (§12.59).
    pub(super) cats: usize,
    pub(super) lost: usize,
}

/// Отряд закончил дело: исход, плата за него и приказ дальше (§12.244).
///
/// Зовёт `run_missions` в тот тик, когда полевой шаг дал `FieldStep::Settle`.
/// `out` — исход этого же тика, `hands` — работавшие, `party` — весь отряд.
///
/// Конец работы (§12.244): исход считается **здесь**, а не на
/// возвращении. Очаг гаснет, известность и репутация двигаются, раны
/// и плен случаются в тот тик, когда отряд закончил дело, — иначе
/// зачищенный участок горел бы на карте всю дорогу домой.
///
/// Сила берётся по составу **сейчас**: за дорогу и работу навык
/// вырос, и отнимать этот рост у самой вылазки было бы странно.
/// Исход — тот самый `out`, посчитанный выше этим же тиком: по нему
/// же докопилась и плата (§12.369), так что раны и бодрость к этому
/// месту уже сведены к итогу, кроме провала.
pub(super) fn settle_work(
    commands: &mut Commands,
    raid_rules: &RaidRules,
    factions: &FactionRules,
    books: &mut RaidBooks,
    crew: &mut CrewQuery,
    worn_things: &mut Query<(&Thing, &Place, &mut Wear)>,
    base: &mut Roll,
    (mission_e, mission): (Entity, &mut Mission),
    (rule, out): (&MissionRule, Outcome),
    hands: &[Entity],
    party: usize,
    portion: &[(usize, i32)],
) {
    let captive = pick_captive(
        &raid_rules.missions,
        books.fame.0,
        crew,
        base,
        rule,
        out,
        hands,
    );
    mark_hands(
        commands,
        &raid_rules.health,
        crew,
        mission,
        out,
        hands,
        captive,
    );
    wear_gear(commands, &raid_rules.items, crew, worn_things, out, hands);
    credit(
        &raid_rules.items,
        factions,
        books,
        mission,
        (rule, out),
        portion,
    );
    hit_target(raid_rules, books, mission, (rule, out));
    // В плену остался единственный кот отряда: домой идти некому, и
    // вылазка кончилась здесь. Иначе она без состава не завершилась бы
    // никогда — держала бы стол и своего радиста (§12.515).
    if captive.is_some() && party == 1 {
        commands.entity(mission_e).despawn();
        return;
    }
    move_on(
        raid_rules,
        &mut books.reserves,
        mission,
        (rule, out),
        portion,
    );
}

/// Кто из отряда остался там (§12.40). Выбор — **первый по `id`**, и
/// это намеренно ничего не значит: причины плена игра не называет.
/// Ни здоровье, ни навык сюда не входят — «оставили того, кому
/// досталось больше» рассказывало бы, что своих раненых бросают, а
/// это не про боевых котов. Что известно игроку — то и решает:
/// провал вылазки, дальше подробности за кадром. `id` здесь ровно
/// за детерминизмом (§11): порядок сущностей в ECS зависит от
/// истории вставок, а «кого оставили» игрок увидит и запомнит.
///
/// Своя же вылазка за пленным пленных не оставляет никогда, иначе
/// неудачное спасение плодит второго пленника и база уходит в
/// спираль. И некому идти — тоже не оставляет: см. `rescue_is_possible`.
///
/// **Зачистка очага — второе такое исключение** (§12.198): очаг это
/// биологическая угроза от природы, у неё нет ни воли, ни лагеря, и
/// брать в плен там некому. Провал зачистки стоит добычи и здоровья,
/// но кот возвращается всегда. Отдельного поля у правила нет и не
/// нужно: `cleanses` уже говорит, с чем отряд имел дело. Третье —
/// «Пошарить рядом» (§12.349): у порога брать в плен некому.
///
/// Считается это **личным составом за вычетом пленных и минус один
/// за нового** (§12.59), а не «кто сейчас дома»: иначе число зависело
/// бы от того, сколько отрядов случайно в поле, и второй отряд
/// страховал бы первый от потери.
fn pick_captive(
    rules: &MissionRules,
    fame: i32,
    crew: &CrewQuery,
    base: &mut Roll,
    rule: &MissionRule,
    out: Outcome,
    hands: &[Entity],
) -> Option<Entity> {
    let on_base = base.cats.saturating_sub(base.lost + 1);
    let captive = if out.failed
        && !rule.rescue
        && rule.cleanses.is_none()
        && !rule.nearby
        && rescue_is_possible(rules, fame, on_base)
    {
        crew.iter()
            .filter(|(e, ..)| hands.contains(e))
            .map(|(e, _, id, ..)| (id.0.as_str(), e))
            .min()
            .map(|(_, e)| e)
    } else {
        None
    };
    if captive.is_some() {
        base.lost += 1;
    }
    captive
}

/// Отметить случившееся на работавших: плен, вымотанность провала и личное дело.
fn mark_hands(
    commands: &mut Commands,
    hurts: &HealthRules,
    crew: &mut CrewQuery,
    mission: &Mission,
    out: Outcome,
    hands: &[Entity],
    captive: Option<Entity>,
) {
    for &cat_e in hands {
        let taken_captive = Some(cat_e) == captive;
        // Пленный остаётся в поле: `Away` при нём, из отряда он выбыл
        // здесь же — домой идут без него, и на возвращении его уже нет
        // в составе.
        if taken_captive {
            commands
                .entity(cat_e)
                .remove::<Squad>()
                .insert(Captive { site: mission.site });
        }
        // Плата за вылазку — котовремя: та же валюта, в которой
        // измеряется и сама отправка отряда. Копилась она по тикам
        // (§12.369) и к этому тику уже взята целиком; провал забирает
        // сверх неё всё, что осталось, и коты валятся у шлюза —
        // `collapse_exhausted` подберёт их.
        //
        // Раны — той же долей, что и добыча (§12.37), и тоже уже взяты
        // копилкой: она дошла до конца работы по этому же `out`.
        if let Ok((.., energy, _, health, _, record, _)) = crew.get_mut(cat_e) {
            if out.failed
                && let Some(mut energy) = energy
            {
                energy.0 = 0;
            }
            // Личное дело помнит не урон, а **выход из строя**: сколько
            // раз вылазка довела кота до порога ранения. Царапина, после
            // которой он продолжил работать, — не то, о чём игрок
            // рассказывает про своего кота. Здоровье до вылазки — то,
            // что есть, плюс снятое ею (`harmed`).
            let crossed =
                health.is_some_and(|h| h.0 <= hurts.hurt && h.0 + mission.harmed > hurts.hurt);
            // Три поля дела из пяти — здесь, соседними строками с самими
            // событиями, как и журнал `Raids` в `credit`. Вылазка засчитывается
            // и провальная: «сходил» — это про кота, а не про добычу.
            if let Some(mut record) = record {
                record.note_raid(mission.def);
                if crossed {
                    record.wounds += 1;
                }
                if taken_captive {
                    record.captures += 1;
                }
            }
        }
    }
}

/// Провал ломает снаряжение: до него он стоил только бодрости, а
/// она восстанавливается бесплатно — то есть заведомо провальная
/// вылазка была способом качать «Вылазку» за одно лишь время
/// (§12.29). С §12.268 успех тоже изнашивает — но по выходу, а не
/// целиком: `wear` у предмета говорит, сколько выходов вещь
/// выдержит, и та же доля `share`, что у добычи и ран, решает,
/// сколько снимет эта вылазка (`gear::wear_toll`). Потерянное
/// кот доберёт сам — по приписке (`Outfit`).
///
/// Личная вещь не ломается и не изнашивается (§12.256):
/// анализатор Антенны другого пути в мир не имеет, и его потеря
/// заперла бы образцы навсегда.
fn wear_gear(
    commands: &mut Commands,
    items: &ItemRules,
    crew: &CrewQuery,
    worn_things: &mut Query<(&Thing, &Place, &mut Wear)>,
    out: Outcome,
    hands: &[Entity],
) {
    for &cat_e in hands {
        if let Ok((.., Some(gear), _, _, _, _)) = crew.get(cat_e) {
            let kept: Vec<usize> = match out.failed {
                true => gear.items().filter(|&i| items.personal(i)).collect(),
                false => crate::gear::worn_after(items, gear, cat_e, worn_things, out.share),
            };
            match kept.is_empty() {
                true => commands.entity(cat_e).remove::<Gear>(),
                false => commands.entity(cat_e).insert(Gear(kept)),
            };
        }
    }
}

/// Что засчитано базе: известность, журналы и репутация.
fn credit(
    items: &ItemRules,
    factions: &FactionRules,
    books: &mut RaidBooks,
    mission: &mut Mission,
    (rule, out): (&MissionRule, Outcome),
    portion: &[(usize, i32)],
) {
    let RaidBooks {
        fame,
        standing,
        raids,
        tally,
        ..
    } = books;
    // Известность идёт той же долей, что и добыча: слухи расходятся по
    // сделанному, а не по задуманному. Провал не приносит ничего — но и
    // не отнимает: ворота, которые закрываются, читаются как поломка
    // (§12.24).
    // Заказ по кускам почти всё уже выплатил по ходу работы (§12.547).
    let whole = order_fame(items, frozen(mission), rule, portion) * out.share / 100;
    fame.0 += (whole - mission.fame).max(0);
    mission.fame = mission.fame.max(whole);
    // Журнал совершённого (§12.58). Пишется **здесь и только здесь**:
    // это единственный момент, когда вылазка засчитана, — как деньги за
    // продажу считает только `work_hauls`. Провал в журнал не идёт:
    // «сходил и вернулся ни с чем» — не поступок, за который дают цель.
    if !out.failed && !raids.0.contains(&mission.def) {
        raids.0.push(mission.def);
    }
    // Номер выполнения (§12.349) — тем же условием, рядом с журналом.
    if !out.failed {
        tally.bump(mission.def);
    }
    // Репутация расходится **по сделанному** — тем же выражением, что и
    // добыча с известностью (§12.43). Отсюда её главное свойство: у
    // провала доля нулевая, значит провал не двигает репутацию вовсе.
    // Сорванный налёт на Синдикат Синдикат не разозлил — базе просто
    // нечего ему предъявить, и наказания поверх наказания не выходит
    // (§12.23 уже забрал добычу, силы, снаряжение и кота).
    //
    // Заказчику вверх, пострадавшему вниз, и **ровно настолько же**:
    // это и делает нейтралитет нулевым, а не бесплатным. Две зеркальные
    // вылазки, взятые по очереди, оставляют базу там же, где нашли.
    sway(standing, factions, rule, out.share);
}

/// Что стало с целью на карте: очаг, логово или жила.
fn hit_target(
    raid_rules: &RaidRules,
    books: &mut RaidBooks,
    mission: &Mission,
    (rule, out): (&MissionRule, Outcome),
) {
    let RaidRules {
        blights: blight_rules,
        lairs: lair_rules,
        veins: vein_rules,
        ..
    } = raid_rules;
    let RaidBooks {
        blights,
        lairs,
        veins,
        ..
    } = books;
    // Зачистка снимает очаг **целиком на полном успехе, а на неполном
    // сбивает ступень** (§12.206). Провал не двигает ничего.
    //
    // Новой арифметики здесь нет: читается та же `out.share`, которой
    // меряются добыча, известность, раны и репутация (инвариант 14), —
    // просто у очага она читается ступенью, а не долей. Гриндом это не
    // становится ровно потому, что очаг растёт, пока раненый отлёживается:
    // отряд, сбивающий ступень медленнее, чем она возвращается, не
    // выигрывает никогда — это гонка, а не терпение. Отсюда и то, что
    // ступень сбивает **любой** неполный успех: доля уже назвала, чего
    // отряд стоит, и второй порог поверх неё был бы четвёртым числом там,
    // где хватает трёх.
    //
    // Породу сверяем **на месте**: пока отряд шёл, очаг могли зачистить
    // с соседнего гаража, а на освободившийся участок могло сесть
    // что-то другое. Снять чужой очаг «за компанию» значило бы отдать
    // игроку работу, которой он не делал.
    if let (Some(kind), Some(spot)) = (rule.cleanses, mission.spot)
        && !out.failed
        && blights.at(spot).is_some_and(|b| b.def == kind)
    {
        if out.share >= 100 {
            // Земля выжжена на круг роста этой породы (§12.323); корень
            // уносит весь очаг, край — только свой гекс (§12.495).
            let ward = blight_rules.0.get(kind).map_or(0, |b| b.grows);
            blights.scorch(spot, ward);
        } else {
            blights.knock(spot);
        }
    }
    // Логово (§12.552) — тем же чтением доли, что и очаг.
    if let Some(spot) = mission.spot
        && rule.hunts
        && !out.failed
    {
        crate::lairs::strike(lair_rules, lairs, spot, out.share);
    }
    // Жила (§12.620) вырабатывается за один раз: чего отряд не вынес, осыпалось.
    if let Some(spot) = mission.spot
        && rule.digs()
        && !out.failed
    {
        crate::veins::dig_out(vein_rules, veins, spot);
    }
}

/// Добыча — отряду, а сам он — домой или ждать следующего приказа.
fn move_on(
    raid_rules: &RaidRules,
    reserves: &mut Reserves,
    mission: &mut Mission,
    (rule, out): (&MissionRule, Outcome),
    portion: &[(usize, i32)],
) {
    let RaidRules {
        items,
        sites: site_rules,
        field: field_rules,
        ..
    } = raid_rules;
    // Добычу отряд несёт с собой (§12.498). Дальше — по приказу
    // (§12.530): «выполни и вернись» ведёт домой, и заказ остаётся за
    // отрядом до возвращения (§12.59); приказ снаружи отпускает заказ,
    // и отряд ждёт следующего на месте.
    // Порция посчитана до того, как счёт выполнений вырос (§12.349), и
    // унесённое списывается с запаса места (§12.546).
    let mut field = std::mem::take(&mut mission.field);
    // Заказ по кускам всё уже собрал по ходу работы (§12.548).
    let got = collect(items, mission, portion, out.share, (1, 1));
    if rule.reserve > 0 {
        reserves.take(mission.def, &got);
    }
    for (item, n) in got {
        field.carry(item, n);
    }
    field.rescued |= rule.rescue && !out.failed;
    if field.back {
        let len = hex_len(field_rules.step(), mission.cut);
        field = field_way(&site_rules.2, len, &field, site_rules.1, 0).0;
        field.goal = Goal::Home;
        field.work = 0;
        mission.verdict = Some(Verdict {
            share: out.share,
            failed: out.failed,
        });
    } else {
        field.goal = Goal::Stand;
        drop_order(&mut field, mission);
    }
    mission.field = field;
}
