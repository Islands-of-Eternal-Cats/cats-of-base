//! Снаряжение: приписка на кота, за которой кот идёт сам (§4.2, §12.29,
//! §12.34, §12.268 concept.md).
//!
//! Снаряжение — не подсистема, а **свойство предмета**: у записи в `items:`
//! есть `force`, и предмет с ней можно надеть. В кучах, в лапах и на складе он
//! живёт ровно как лом (§12.21), поэтому ни новой сущности, ни инвентаря здесь
//! нет — только компонент `Gear` со списком надетого.
//!
//! А вот **надевание — задача** (`Equipping`, §12.34), восьмая в общем слое:
//! кот идёт к куче с нужной вещью и берёт её оттуда сам. Раньше склад одевал
//! мгновенно, как платит за найм и науку; на практике это читалось как
//! телепортация — комбинезон исчезал со склада в другом конце базы и оказывался
//! на коте тем же тиком. Плата остаётся мгновенной там, где она **плата**
//! (§12.24, §12.26, §12.30): списание за услугу базы — это учёт, а надетая
//! вещь — предмет, который кто-то принёс.
//!
//! Источник — **любая куча**, склад или пол: кот приходит на клетку и поднимает
//! то, что там лежит. Инвариант §12.16 («ничего не исчезает с пола в лапы»)
//! этим не нарушается, а исполняется буквально — у подъёма появился адресат и
//! дорога к нему.

use crate::things::{Pick, ThingsMut, shift};
use bevy_ecs::prelude::*;

use crate::components::*;
use crate::jobs::{work_spot, worked_cells};
use crate::map::BaseMap;
use crate::path::Reach;

/// Почему коту нельзя приписать вещь или снять её приписку — тегом (§12.268).
///
/// Одно выражение на фасад (`Sim::set_outfit`) и снимок (`EntitySnap::outfit_gates`),
/// идиома `skills::desk_gate` (§12.196): слово по тегу подбирает вид. Пустая строка —
/// можно.
///
/// * `personal` — личная вещь (§12.256): не приписывается и не снимается;
/// * `away` — кота нет на базе: ушедший отряд заморожен (§12.22);
/// * `unseen` — вещь ни разу не бывала на базе (`Seen`, §12.131): назначить то,
///   о чём база не знает, — обещание механики, которой для игрока ещё нет;
/// * `unknown` — база вещь не поняла (§12.114) — ворота на команде, как у правил (§12.93);
/// * `unskilled` — кот не умеет пользоваться вещью (`skills` у предмета, §12.269):
///   пробоотборник — прибор учёного;
/// * `slot` — слот вещи занят **личной** вещью (§12.293): её не снять, значит и
///   не заменить. Прочее в слоте не отказ — новая приписка его заменяет
///   (`Sim::set_outfit`). Отсюда же прежнее правило «второй прибор сбора ни к
///   чему» (§12.256): анализатор и пробоотборник делят слот «в лапах».
///
/// Снятие спрашивает только первые два: запертая отмена оставила бы приписку
/// несбрасываемой (довод §12.93).
#[allow(clippy::too_many_arguments)]
/// Открыта ли вещь игроку как снаряжение вообще (§12.131, §12.268): база её
/// видела, она надеваемая и понята технологией. Это вопрос **видимости**, а не
/// отказа кнопки: отлучка и прочие причины его не перекрывают, и окно дела
/// прячет строку по нему, а не по тегу `outfit_gate`.
pub(crate) fn outfit_known(items: &ItemRules, techs: &Techs, seen: &Seen, item: usize) -> bool {
    seen.saw(item) && items.equippable(item) && items.wearable(item, techs)
}

pub(crate) fn outfit_gate(
    items: &ItemRules,
    techs: &Techs,
    seen: &Seen,
    skill_rules: &SkillRules,
    item: usize,
    on: bool,
    away: bool,
    gear: Option<&Gear>,
    skills: Option<&Skills>,
) -> &'static str {
    if items.personal(item) {
        return "personal";
    }
    if away {
        return "away";
    }
    if !on {
        return "";
    }
    if !seen.saw(item) {
        return "unseen";
    }
    if !items.equippable(item) || !items.wearable(item, techs) {
        return "unknown";
    }
    if !items.skilled(item, skill_rules, skills) {
        return "unskilled";
    }
    // Слот держит личная вещь — снять её нельзя, значит и заменить (§12.293).
    // Прочее в слоте ворот не спрашивает: приписку заменяет фасад.
    if gear.is_some_and(|g| {
        g.items()
            .any(|i| items.personal(i) && items.same_slot(i, item))
    }) {
        return "slot";
    }
    ""
}

/// Чего из приписки на коте нет и что он **может** надеть (§12.293): вещь
/// понята, слот не держит надетое, кот умеет ею пользоваться. Одно выражение
/// на раздатчик (`assign_equip`) и на раздачу запаса (`outfit_plan`).
pub(crate) fn missing_of(
    items: &ItemRules,
    techs: &Techs,
    skill_rules: &SkillRules,
    gear: Option<&Gear>,
    outfit: &[usize],
    skills: Option<&Skills>,
) -> Vec<usize> {
    outfit
        .iter()
        .copied()
        .filter(|&item| !gear.is_some_and(|g| g.has(item)) && items.wearable(item, techs))
        // Слот занят надетым (§12.293): в нём одна вещь. Приписку меняет фасад
        // вместе с надетым, так что здесь это страховка — для личной вещи
        // (анализатор Антенны против пробоотборника, §12.256) и приписок из
        // старого снимка.
        .filter(|&item| !gear.is_some_and(|g| g.items().any(|i| items.same_slot(i, item))))
        // Не умеет — не берёт (§12.269). Приписку проверила команда; здесь
        // страховка для приписок из старого снимка.
        .filter(|&item| items.skilled(item, skill_rules, skills))
        .collect()
}

/// Сколько каждой вещи можно надеть из куч (§12.293) — **одно выражение** на
/// раздатчик и на прогноз «станет». Проданное не надевают вовсе (§12.50):
/// с заявки товаром распоряжается сделка. Заведённой теме-вскрытию уступают
/// то, что ей ещё не довезли (§12.133); везомое ей в лапах уже в счёт.
pub(crate) struct Spare {
    in_piles: Vec<i32>,
    promised: Vec<i32>,
    sold: Vec<bool>,
}

impl Spare {
    pub(crate) fn new<'a>(
        n: usize,
        stacks: impl Iterator<Item = &'a Stack>,
        booked: &[(usize, i32)],
        owed: impl Iterator<Item = (usize, i32)>,
        lab_paws: impl Iterator<Item = (usize, i32)>,
    ) -> Spare {
        let mut spare = Spare {
            in_piles: vec![0; n],
            promised: vec![0; n],
            sold: vec![false; n],
        };
        for s in stacks {
            if let Some(c) = spare.in_piles.get_mut(s.item) {
                *c += s.count;
            }
        }
        for &(item, _) in booked {
            if let Some(b) = spare.sold.get_mut(item) {
                *b = true;
            }
        }
        for (item, n) in owed {
            if let Some(p) = spare.promised.get_mut(item) {
                *p += n;
            }
        }
        for (item, n) in lab_paws {
            if let Some(p) = spare.promised.get_mut(item) {
                *p -= n;
            }
        }
        spare
    }

    fn promised(&self, item: usize) -> i32 {
        self.promised.get(item).copied().unwrap_or(0).max(0)
    }

    fn sold(&self, item: usize) -> bool {
        self.sold.get(item).copied().unwrap_or(false)
    }

    /// Сколько штук из куч свободно для одевания.
    pub(crate) fn count(&self, item: usize) -> i32 {
        if self.sold(item) {
            return 0;
        }
        (self.in_piles.get(item).copied().unwrap_or(0) - self.promised(item)).max(0)
    }

    /// Можно ли надеть штуку из лап: кучи и так покрывают обещанное теме.
    pub(crate) fn paws_ok(&self, item: usize) -> bool {
        !self.sold(item) && self.in_piles.get(item).copied().unwrap_or(0) >= self.promised(item)
    }
}

/// Кто из приписанных что получит (§12.293): свободный запас раздаётся котам
/// **по `id`** — тем же порядком, каким его раздаёт `assign_equip`, — а своя
/// свободная ноша идёт своему коту первой. Что досталось, едет в «станет»;
/// чего не хватило — в «нет на базе» (`outfit_short`). Запас пересчитывается
/// каждый тик: пропала вещь — следующий кадр говорит правду.
#[derive(Default)]
pub(crate) struct OutfitPlan(Vec<Planned>);

/// Строка раздачи: кот, что получит, чего не хватит.
struct Planned {
    cat: Entity,
    id: String,
    got: Vec<usize>,
    short: Vec<usize>,
}

/// Кот для раздачи: что носит, что велено, своя ли у него ноша.
pub(crate) struct Wanting<'a> {
    pub(crate) cat: Entity,
    pub(crate) id: &'a str,
    pub(crate) gear: Option<&'a Gear>,
    pub(crate) outfit: &'a [usize],
    pub(crate) skills: Option<&'a Skills>,
    /// Ноша, которую кот не уступает (см. `assign_equip`): тип и сколько.
    pub(crate) own_load: Option<(usize, i32)>,
}

impl OutfitPlan {
    pub(crate) fn new(
        items: &ItemRules,
        techs: &Techs,
        skill_rules: &SkillRules,
        spare: &Spare,
        mut cats: Vec<Wanting>,
    ) -> OutfitPlan {
        cats.sort_unstable_by_key(|c| c.id);
        let mut left: Vec<i32> = (0..items.0.len()).map(|i| spare.count(i)).collect();
        let mut out = Vec::new();
        for c in cats {
            let mut load = c.own_load;
            let mut got = Vec::new();
            let mut short = Vec::new();
            for item in missing_of(items, techs, skill_rules, c.gear, c.outfit, c.skills) {
                if let Some((i, n)) = load.as_mut()
                    && *i == item
                    && *n > 0
                    && spare.paws_ok(item)
                {
                    *n -= 1;
                    got.push(item);
                } else if let Some(k) = left.get_mut(item)
                    && *k > 0
                {
                    *k -= 1;
                    got.push(item);
                } else {
                    short.push(item);
                }
            }
            out.push(Planned {
                cat: c.cat,
                id: c.id.to_string(),
                got,
                short,
            });
        }
        OutfitPlan(out)
    }

    /// Что кот получит из приписанного, но ещё не надел.
    pub(crate) fn coming(&self, cat: Entity) -> &[usize] {
        self.0
            .iter()
            .find(|p| p.cat == cat)
            .map_or(&[][..], |p| &p.got[..])
    }

    /// То же по имени кота — снимок обходит котов без `Entity`.
    pub(crate) fn coming_of(&self, id: &str) -> &[usize] {
        self.0
            .iter()
            .find(|p| p.id == id)
            .map_or(&[][..], |p| &p.got[..])
    }

    /// Чего коту не хватит: запас разобран теми, кто раньше по `id`, или его
    /// нет вовсе.
    pub(crate) fn short_of(&self, id: &str) -> &[usize] {
        self.0
            .iter()
            .find(|p| p.id == id)
            .map_or(&[][..], |p| &p.short[..])
    }
}

/// Что будет на коте, когда он доберёт приписанное (§12.293): надетое, которое
/// приписка не вытесняет из слота, плюс сама приписка. Личная вещь остаётся
/// всегда — её слот приписка занять не может (`outfit_gate`).
pub(crate) fn planned_gear(items: &ItemRules, gear: Option<&Gear>, outfit: &[usize]) -> Vec<usize> {
    let mut out: Vec<usize> = gear
        .into_iter()
        .flat_map(|g| g.items())
        .filter(|&w| !outfit.iter().any(|&o| items.same_slot(o, w)))
        .collect();
    for &o in outfit {
        if !out.contains(&o) {
            out.push(o);
        }
    }
    out
}

/// Сила вещей, которые будут на коте, когда он доберёт приписанное (§12.293).
/// Тем же `force_of`, что сила надетого (`force_of_gear`), — инвариант 14.
pub(crate) fn planned_force(items: &ItemRules, gear: Option<&Gear>, outfit: &[usize]) -> i32 {
    planned_gear(items, gear, outfit)
        .into_iter()
        .map(|i| items.force_of(i))
        .sum()
}

/// На сколько выходов изнашивается вещь за вылазку с долей `share` (§12.268).
///
/// Та же доля, что у добычи и ран (инвариант 14), — новой арифметики исхода нет:
/// полный успех снимает выход, неполный — больше, по выходу на каждую
/// недобранную четверть (75 % — два, 50 % — три). Провал вещи сжигает целиком
/// и сюда не приходит. Зовут конец работы (`run_missions`) и прогноз штаба.
pub(crate) fn wear_toll(share: i32) -> i32 {
    1 + (100 - share.clamp(0, 100)) / 25
}

/// Износ надетого за вылазку (§12.268): что осталось на коте. Вещь без `wear`
/// и личная не изнашиваются; дошедшая до нуля исчезает — приписка поведёт кота
/// за новой.
///
/// Прочность живёт на самой вещи (§12.317): здесь она и убывает. Сношенную
/// вещь уносит сверка — ей больше нет места в `Gear`.
pub(crate) fn worn_after(
    items: &ItemRules,
    gear: &Gear,
    cat: Entity,
    things: &mut Query<(&Thing, &Place, &mut Wear)>,
    share: i32,
) -> Vec<usize> {
    let toll = wear_toll(share);
    gear.items()
        .filter(|&item| {
            if items.wear_of(item) <= 0 || items.personal(item) {
                return true;
            }
            let Some((.., mut wear)) = things
                .iter_mut()
                .find(|(t, p, _)| t.item == item && **p == Place::Worn(cat))
            else {
                // Вещи ещё нет — сверка её не догнала; надета она новой.
                return items.wear_of(item) > toll;
            };
            wear.0 -= toll;
            wear.0 > 0
        })
        .collect()
}

/// Отправляет котов за недостающими вещами приписки (§12.268).
///
/// Порядок обхода задан явно — котов по `id`: когда комбинезонов меньше, чем
/// котов, «кому достанется» видно игроку, а обход сущностей ECS зависит от
/// истории вставок и недетерминирован (§11, §12.24).
///
/// **За ходку берётся одна вещь.** Шаблон — набор независимых вещей, а не цена
/// (§12.29): надел один предмет из двух — промежуточный результат, а не
/// половинчатая покупка; за вторым кот сходит следующей ходкой.
///
/// **Кучу выбираем ближайшую и считаем, сколько в ней уже «занято»** теми, кто
/// к ней идёт. Это не резервирование источника, которое §12.15 отверг для лома,
/// а отказ отправлять троих котов через полбазы за одним комбинезоном: там
/// промах стоил лишней ходки и только.
///
/// Кота **с маршрутом** не трогаем — он идёт по приказу игрока или к своей
/// работе (§12.15). Исключение — отряд: сбор ещё не закончен, и боец, который
/// может одеться, должен одеться, иначе сила отряда зависит от того, успел ли
/// склад пополниться до нажатия кнопки (§12.29). `gather_squad` его подождёт.
#[allow(clippy::too_many_arguments)]
pub(crate) fn assign_equip(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    items: Res<ItemRules>,
    techs: Res<Techs>,
    skill_rules: Res<SkillRules>,
    mut commands: Commands,
    cats: Query<
        (
            Entity,
            &UnitId,
            &Position,
            Option<&Gear>,
            Option<&Outfit>,
            Option<&Path>,
            Option<&Squad>,
            Option<&Skills>,
            Option<&Carrying>,
            // Рюкзак (§12.499): приписка и что в нём уже лежит.
            (Option<&Kit>, Option<&Pack>),
        ),
        (
            Without<Assignment>,
            Without<Haul>,
            Without<Rest>,
            Without<Study>,
            Without<Researching>,
            Without<Crafting>,
            Without<Equipping>,
            Without<Eating>,
            Without<Healing>,
            Without<Treating>,
            Without<OnDuty>,
            Without<Away>,
        ),
    >,
    going: Query<&Equipping>,
    // Носильщики с приписанной вещью в лапах (§12.293): кот её не уступает и
    // надевает сразу. Склад — чтобы не сдавать и тут же возвращаться; площадка
    // и станок (разбор включительно) — потому что им всё равно, какую штуку
    // привезут, они дождутся другой, а разобранную вещь не вернуть.
    porters: Query<
        (
            Entity,
            &UnitId,
            &Outfit,
            Option<&Gear>,
            &Carrying,
            &Haul,
            Option<&Skills>,
        ),
        Without<Away>,
    >,
    stacks: Query<(Entity, &Position, &Stack)>,
    deals: Query<&Deal>,
    in_paws: Query<(&Haul, &Carrying)>,
    topics: Query<&Research>,
    topic_rules: Res<ResearchRules>,
    // Вещи (§12.317): надетая из лап уносит с собой свою прочность.
    mut things: ThingsMut,
) {
    // Кто чего недосчитался, в порядке `id`. Пара — предмет и сколько: ноль
    // у вещи снаряжения (надевается одна), больше нуля — добор рюкзака
    // (§12.499), за которым кот берёт с кучи сколько нужно разом.
    #[allow(clippy::type_complexity)]
    let mut naked: Vec<(
        &str,
        Entity,
        (i32, i32),
        Vec<(usize, i32)>,
        Option<&Carrying>,
    )> = cats
        .iter()
        .filter(|(_, _, _, _, _, path, squad, ..)| path.is_none() || squad.is_some())
        .filter_map(
            |(cat_e, id, pos, gear, outfit, _, _, skills, load, (kit, pack))| {
                // Ворота на надевание (§12.114) проверяет команда; здесь они
                // остаются подстраховкой — технологии не забываются (§12.18).
                let outfit = outfit.map_or(&[][..], |o| &o.0[..]);
                let mut missing: Vec<(usize, i32)> =
                    missing_of(&items, &techs, &skill_rules, gear, outfit, skills)
                        .into_iter()
                        .map(|i| (i, 0))
                        .collect();
                missing.extend(kit_missing(&items, &techs, kit, pack));
                (!missing.is_empty()).then_some((
                    id.0.as_str(),
                    cat_e,
                    (pos.x, pos.y),
                    missing,
                    load,
                ))
            },
        )
        .collect();
    // Носильщики на склад с приписанной вещью в лапах (§12.293) — свои ворота
    // те же: надеваемо, слот не занят надетым, умеет.
    let mut porting: Vec<(&str, Entity, usize, &Carrying, Option<&Gear>)> = porters
        .iter()
        // Покупателю и лаборатории — уступает: сделку не отменить, и бронь
        // держит пост (§12.44, §12.50); тема-вскрытие оплачена и важнее
        // снаряжения (§12.133).
        .filter(|(.., haul, _)| own_load(Some(haul)))
        .filter(|&(_, _, outfit, gear, load, _, skills)| {
            let item = load.item;
            load.count > 0
                && outfit.0.contains(&item)
                && !gear.is_some_and(|g| g.items().any(|i| i == item || items.same_slot(i, item)))
                && items.wearable(item, &techs)
                && items.skilled(item, &skill_rules, skills)
        })
        .map(|(e, id, _, gear, load, _, _)| (id.0.as_str(), e, load.item, load, gear))
        .collect();
    if naked.is_empty() && porting.is_empty() {
        return;
    }
    naked.sort_unstable_by_key(|&(id, ..)| id);
    porting.sort_unstable_by_key(|&(id, ..)| id);

    // Проданный комбинезон коту уже не принадлежит (§12.50): с заявки товаром
    // распоряжается сделка. Проверяем в раздатчике, а не только при надевании,
    // иначе кот ходил бы к обещанной куче и возвращался ни с чем.
    // Проданное (§12.50) и обещанное заведённой теме-вскрытию (§12.133)
    // считает `Spare` — одно выражение с прогнозом «станет».
    //
    // **Заведённая тема-вскрытие важнее шаблона** (§12.133): образец, который
    // ей ещё везут, шаблон не разбирает. Без этого «ждёт образец» длилось бы
    // вечно на базе, где кто-то всегда не одет, — а комбинезонов привозят по
    // одному. Уступка ровно одна, и **незаведённой** теме не уступает ничего:
    // придержать «последний экземпляр» значило бы скрытый штраф вместо слова
    // (§12.53); тот же спор §12.115 решил в эту сторону — разбор уступает.
    let spare = equip_spare(&items, &stacks, &deals, &in_paws, &topics, &topic_rules);
    let free = |item: usize| spare.count(item) > 0;

    // Сколько в каждой куче уже обещано тем, кто к ней идёт.
    let mut taken: Vec<(Entity, i32)> = Vec::new();
    for job in &going {
        let n = job.pack.max(1);
        match taken.iter_mut().find(|(pile, _)| *pile == job.pile) {
            Some((_, k)) => *k += n,
            None => taken.push((job.pile, n)),
        }
    }

    // **Из лап — сразу** (§12.293): приписанная вещь, которую кот уже несёт,
    // надевается на месте, без похода к куче, — свою вещь кот не уступает ни
    // складу, ни площадке, ни станку. Уступает только покупателю и
    // лаборатории (см. `porters`). Те же ворота, что у кучи: проданное не
    // надевают (§12.50), обещанное теме-вскрытию — тоже, пока кучи его не
    // покрывают (§12.133).
    let paws_ok = |item: usize| spare.paws_ok(item);
    let mut dressed: Vec<Entity> = Vec::new();
    for &(_, cat_e, item, load, gear) in &porting {
        if !paws_ok(item) {
            continue;
        }
        dress_from_paws(&mut commands, &mut things, cat_e, item, load, gear);
        if load.count <= 1 {
            // Нести больше нечего — ходка снимается вместе с шагом. Площадка
            // и заказ при этом целы: им не довезли эту штуку, и подвоз поищет
            // другую.
            commands.entity(cat_e).remove::<(Haul, Path, Stride)>();
        }
        dressed.push(cat_e);
    }
    for (_, cat_e, _, missing, load) in &naked {
        let Some(load) = load else { continue };
        // Из лап — только снаряжение: рюкзак кот добирает с кучи.
        if load.count > 0 && missing.contains(&(load.item, 0)) && paws_ok(load.item) {
            let gear = cats.get(*cat_e).ok().and_then(|c| c.3);
            dress_from_paws(&mut commands, &mut things, *cat_e, load.item, load, gear);
            dressed.push(*cat_e);
        }
    }

    for (_, cat_e, from, missing, _) in naked {
        if dressed.contains(&cat_e) {
            continue; // за остальным — следующим тиком
        }
        // Обход строим только когда есть за чем идти: голая база с непустым
        // шаблоном иначе гоняла бы BFS на каждого кота каждый тик.
        let anything = missing.iter().any(|&(item, _)| {
            free(item)
                && stacks.iter().any(|(pile_e, _, stack)| {
                    stack.item == item && stack.count > claimed(&taken, pile_e)
                })
        });
        if !anything {
            continue;
        }

        let reach = Reach::all(&map, &tiles, from);
        // Кучи по шаблону: первая вещь, за которой вообще есть куда идти.
        let found = missing
            .iter()
            .filter(|&&(item, _)| free(item))
            .find_map(|&(item, want)| {
                stacks
                    .iter()
                    .filter(|(pile_e, _, stack)| {
                        stack.item == item && stack.count > claimed(&taken, *pile_e)
                    })
                    .filter_map(|(pile_e, pos, stack)| {
                        // Идут не на кучу, а к **подходу** к ней: комбинезон
                        // лежит на стеллаже, а на стеллаж не встать (§12.142).
                        let (spot, d) = work_spot(&map, &tiles, &reach, (pos.x, pos.y), &[])?;
                        // В рюкзак — сколько велено, но не больше свободного
                        // в куче и в запасе.
                        let pack = match want {
                            0 => 0,
                            w => w
                                .min(stack.count - claimed(&taken, pile_e))
                                .min(spare.count(item)),
                        };
                        Some((d, (pos.x, pos.y), spot, pile_e, item, pack))
                    })
                    // При равном расстоянии — по карте, а не по порядку сущностей:
                    // обход ECS зависит от истории вставок (§11). Ключ — клетка
                    // **кучи**: подход у двух куч бывает общий.
                    .min_by_key(|&(d, at, ..)| (d, at.1, at.0))
            });
        let Some((_, _, at, pile_e, item, pack)) = found else {
            continue; // до вещи не дойти — кот идёт как есть, это не ошибка
        };

        let n = pack.max(1);
        match taken.iter_mut().find(|(pile, _)| *pile == pile_e) {
            Some((_, k)) => *k += n,
            None => taken.push((pile_e, n)),
        }
        let path = reach.path_to(at.0, at.1).unwrap_or_default();
        commands.entity(cat_e).insert((
            Equipping {
                item,
                pile: pile_e,
                pack,
            },
            Path { steps: path },
        ));
    }
}

/// Почему предмет нельзя положить в ячейку рюкзака — тегом (§12.499), идиома
/// `outfit_gate`. Одно выражение на фасад (`Sim::set_kit`) и снимок
/// (`EntitySnap::kit_gates`):
///
/// * `away` — кота нет на базе: ушедший отряд заморожен (§12.22);
/// * `unseen` — вещь ни разу не бывала на базе (§12.131);
/// * `pack` — в рюкзак не кладётся (`pack` у предмета ноль);
/// * `unknown` — база вещь не поняла (§12.114).
///
/// Очистка ячейки спрашивает только отлучку (довод §12.93).
pub(crate) fn kit_gate(
    items: &ItemRules,
    techs: &Techs,
    seen: &Seen,
    item: usize,
    on: bool,
    away: bool,
) -> &'static str {
    if away {
        return "away";
    }
    if !on {
        return "";
    }
    if items.pack_of(item) <= 0 {
        return "pack";
    }
    if !seen.saw(item) {
        return "unseen";
    }
    if !items.understood(item, techs) {
        return "unknown";
    }
    ""
}

/// Чего не хватает в рюкзаке до приписки (§12.499): `(предмет, сколько)` по
/// возрастанию предмета. Одно выражение на раздатчик и на снимок.
pub(crate) fn kit_missing(
    items: &ItemRules,
    techs: &Techs,
    kit: Option<&Kit>,
    pack: Option<&Pack>,
) -> Vec<(usize, i32)> {
    let Some(kit) = kit else {
        return Vec::new();
    };
    let mut wanted: Vec<usize> = kit
        .0
        .iter()
        .filter(|&&(_, n)| n > 0)
        .map(|&(i, _)| i)
        .collect();
    wanted.sort_unstable();
    wanted.dedup();
    wanted
        .into_iter()
        .filter(|&i| items.understood(i, techs))
        .filter_map(|i| {
            let short = kit.want(i) - pack.map_or(0, |p| p.has(i));
            (short > 0).then_some((i, short))
        })
        .collect()
}

/// Свободный для одевания запас по запросам раздатчика (§12.293).
fn equip_spare(
    items: &ItemRules,
    stacks: &Query<(Entity, &Position, &Stack)>,
    deals: &Query<&Deal>,
    in_paws: &Query<(&Haul, &Carrying)>,
    topics: &Query<&Research>,
    topic_rules: &ResearchRules,
) -> Spare {
    let booked = crate::trade::booked(deals.iter(), in_paws.iter());
    Spare::new(
        items.0.len(),
        stacks.iter().map(|(_, _, s)| s),
        &booked,
        topics.iter().flat_map(|t| topic_missing(topic_rules, t)),
        in_paws
            .iter()
            .filter(|(h, _)| matches!(h.to, HaulTo::Lab(_)))
            .map(|(_, c)| (c.item, c.count)),
    )
}

/// Свободна ли ноша кота для приписки (§12.293): своя вещь не уступается
/// складу, площадке и станку; покупателю (§12.50) и лаборатории (§12.133) —
/// уступается.
pub(crate) fn own_load(haul: Option<&Haul>) -> bool {
    !haul.is_some_and(|h| matches!(h.to, HaulTo::Sale(_) | HaulTo::Lab(_)))
}

/// Надеть вещь из лап (§12.293): штука уходит из груза на кота. Груз, ставший
/// пустым, снимается — пустых лап с компонентом не бывает.
///
/// Из нескольких в лапах надевается самая свежая (§12.317).
fn dress_from_paws(
    commands: &mut Commands,
    things: &mut ThingsMut,
    cat_e: Entity,
    item: usize,
    load: &Carrying,
    gear: Option<&Gear>,
) {
    let mut worn = gear.map(|g| g.0.clone()).unwrap_or_default();
    worn.push(item);
    shift(
        things,
        Place::Paws(cat_e),
        Place::Worn(cat_e),
        item,
        1,
        Pick::Freshest,
    );
    let mut cat = commands.entity(cat_e);
    cat.insert(Gear(worn));
    if load.count > 1 {
        cat.insert(Carrying {
            item,
            count: load.count - 1,
        });
    } else {
        cat.remove::<Carrying>();
    }
}

/// Сколько штук из кучи уже обещано тем, кто к ней идёт.
fn claimed(taken: &[(Entity, i32)], pile: Entity) -> i32 {
    taken
        .iter()
        .find(|(p, _)| *p == pile)
        .map_or(0, |&(_, n)| n)
}

/// Дошедший до кучи кот надевает вещь; кучи не оказалось — задача снимается.
///
/// Промах — легальный исход, а не ошибка: кучу мог унести носильщик или разобрать
/// на неё же нацелившийся сосед. Кот просто освобождается, и следующий тик
/// раздатчик подберёт ему другую кучу — ровно как с ломом (§12.15).
pub(crate) fn work_equip(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    mut commands: Commands,
    cats: Query<(Entity, &Position, &Equipping, Option<&Gear>, Option<&Pack>), Without<Path>>,
    mut stacks: Query<(&Position, &mut Stack)>,
    deals: Query<&Deal>,
    in_paws: Query<(&Haul, &Carrying)>,
    // Вещи (§12.317): с кучи надевают самую свежую, и она уносит свою прочность.
    mut things: ThingsMut,
) {
    // Вещь, обещанную покупателю, кот не надевает (§12.50).
    let booked = crate::trade::booked(deals.iter(), in_paws.iter());
    for (cat_e, pos, job, gear, pack) in &cats {
        commands.entity(cat_e).remove::<Equipping>();

        let Ok((pile_pos, mut stack)) = stacks.get_mut(job.pile) else {
            continue; // кучи больше нет
        };
        // Дотягивается ли кот до кучи: своя клетка или заставленный сосед
        // (§12.142) — вещь со стеллажа берут с прохода.
        if !worked_cells(&map, &tiles, (pos.x, pos.y)).contains(&(pile_pos.x, pile_pos.y))
            || stack.item != job.item
            || stack.count <= 0
        {
            continue; // куча уехала или опустела, пока кот шёл
        }
        if booked.iter().any(|&(item, _)| item == job.item) {
            continue; // вещь обещана покупателю
        }
        // В рюкзак (§12.499): сколько велено, сколько есть в куче — разом.
        if job.pack > 0 {
            let n = job.pack.min(stack.count);
            stack.count -= n;
            if stack.count <= 0 {
                commands.entity(job.pile).despawn();
            }
            shift(
                &mut things,
                Place::Floor(pile_pos.x, pile_pos.y),
                Place::Packed(cat_e),
                job.item,
                n,
                Pick::Freshest,
            );
            let mut packed = pack.cloned().unwrap_or_default();
            packed.put(job.item, n);
            commands.entity(cat_e).insert(packed);
            continue;
        }
        stack.count -= 1;
        if stack.count <= 0 {
            commands.entity(job.pile).despawn();
        }
        shift(
            &mut things,
            Place::Floor(pile_pos.x, pile_pos.y),
            Place::Worn(cat_e),
            job.item,
            1,
            Pick::Freshest,
        );
        // Компонент переписывается целиком: «надетого сверх приписки» не бывает,
        // и собрать список заново дешевле, чем править его на месте.
        let mut worn = gear.map(|g| g.0.clone()).unwrap_or_default();
        worn.push(job.item);
        commands.entity(cat_e).insert(Gear(worn));
    }
}
