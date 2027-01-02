//! Идёт поесть (§12.36). Голод и его цена — в `food`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, ToEntity, ToNumber};
use crate::components::*;
use crate::hauling::pick_up;
use crate::jobs::{work_spot, worked_cells};
use crate::map::BaseMap;
use crate::path::Reach;

/// Кот идёт к куче с едой (§12.36).
///
/// Копия `Equipping` по устройству и по причине: удовлетворитель потребности —
/// это предмет, лежащий где-то на базе, а не услуга склада. Съедается штука
/// мгновенно по приходу, вся длительность задачи — дорога.
#[derive(Component)]
pub(crate) struct Eating {
    /// Что ест: индекс палитры `items:`.
    pub(crate) item: usize,
    /// Куча, из которой берёт. Могла исчезнуть, пока кот шёл, — это промах, а
    /// не ошибка (§12.15).
    pub(crate) pile: Entity,
}

/// Поход к еде в файле: куча — номером.
#[derive(Serialize, Deserialize)]
pub(crate) struct EatingDto {
    item: usize,
    pile: u32,
}

impl Task for Eating {
    const WORD: &'static str = "eat";
    const LABEL: Option<[&str; 2]> = Some(["идёт есть", "ест"]);
    type Dto = EatingDto;

    fn save(&self, at: ToNumber) -> Option<EatingDto> {
        Some(EatingDto {
            item: self.item,
            pile: at(self.pile)?,
        })
    }

    fn load(dto: &EatingDto, at: ToEntity) -> Option<Self> {
        Some(Eating {
            item: dto.item,
            pile: at(dto.pile)?,
        })
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Eating { item: 7, pile: e }
    }
}

/// Отправляет голодных котов к ближайшей куче с едой.
///
/// Раздаётся **первым** из всех работ, даже раньше отдыха: порядок раздатчиков
/// и есть приоритет (§12.15), а ходка за едой короткая и разовая, тогда как сон
/// длится сотни тиков. Кот, уснувший голодным, просыпается голодным же — только
/// позже и потратив вдвое больше бодрости по дороге.
///
/// Берёт **только свободных**: начатое дело голод не срывает, как не срывает его
/// приказ игрока (§12.15) и обычная усталость (§12.20). Кота в отряде на сборе
/// берёт **по своему правилу** (§12.370): не по порогу `hungry`, а по прогнозу
/// срока вылазки — голод в поле идёт, а еды там нет, — и маршрут к столу ему не
/// помеха, как и экипировке (§12.34).
///
/// Порядок обхода задан явно, котов по `id`: когда пайков меньше, чем голодных,
/// «кому достанется» видно игроку, а обход сущностей ECS зависит от истории
/// вставок и недетерминирован (§11, §12.24).
pub(crate) fn assign_eat(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    items: Res<ItemRules>,
    techs: Res<Techs>,
    food: Res<FoodRules>,
    mut commands: Commands,
    cats: Query<(Entity, &UnitId, &Position, &Fed), Free>,
    // Отряд на сборе (§12.370): кот идёт к столу или шлюзу, маршрут у него
    // есть, но поесть перед вылазкой ему можно — как за снаряжением (§12.34).
    // Спящего, раненого и идущего одеваться не трогаем: их ждут и так.
    squads: Query<(Entity, &UnitId, &Position, &Fed, &Squad), (Upright, NoErrand, Without<Away>)>,
    missions: Query<&Mission>,
    going: Query<&Eating>,
    stacks: Query<(Entity, &Position, &Stack)>,
    deals: Query<&Deal>,
    in_paws: Query<(&Haul, &Carrying)>,
) {
    if food.max <= 0 {
        return; // голода в мире нет
    }

    let mut hungry: Vec<(&str, Entity, (i32, i32))> = cats
        .iter()
        .filter(|(_, _, _, fed)| fed.0 <= food.hungry)
        .map(|(cat_e, id, pos, _)| (id.0.as_str(), cat_e, (pos.x, pos.y)))
        .collect();
    // Хватит ли сытости на вылазку (§12.370): с прогнозом срока `due` кот
    // уходит, только если не опустеет в поле. Потолок — `max − hungry`: столько
    // съеденное держит до следующего обычного похода к еде, и выше него
    // «доесть впрок» нельзя — кот, доевший до полной, через тик снова был бы
    // «недоевшим», и сбор не кончился бы никогда.
    hungry.extend(
        squads
            .iter()
            .filter(|(.., fed, squad)| {
                missions.get(squad.0).is_ok_and(|m| {
                    m.due > 0
                        && fed.0
                            < m.due
                                .saturating_mul(food.rate())
                                .min(food.max - food.hungry)
                })
            })
            .map(|(cat_e, id, pos, ..)| (id.0.as_str(), cat_e, (pos.x, pos.y))),
    );
    if hungry.is_empty() {
        return;
    }
    hungry.sort_unstable_by_key(|&(id, ..)| id);

    // Сколько в каждой куче уже обещано тем, кто к ней идёт. Это не
    // резервирование источника, которое §12.15 отверг для лома, а отказ гнать
    // троих через полбазы за одним пайком (§12.34).
    let mut taken: Vec<(Entity, i32)> = Vec::new();
    for job in &going {
        match taken.iter_mut().find(|(pile, _)| *pile == job.pile) {
            Some((_, n)) => *n += 1,
            None => taken.push((job.pile, 1)),
        }
    }
    // Проданное коту не еда (§12.50). Проверяем это здесь, а не только при
    // укусе: иначе кот ходил бы к обещанной куче каждый тик и возвращался ни
    // с чем — та самая видимая глупость, которой избегает §12.34.
    let booked = crate::trade::booked(deals.iter(), in_paws.iter());
    let free = |item: usize| !booked.iter().any(|&(sold, _)| sold == item);

    for (_, cat_e, from) in hungry {
        // Обход строим только когда есть за чем идти: база без единого пайка
        // иначе гоняла бы BFS на каждого голодного кота каждый тик.
        let anything = stacks.iter().any(|(pile_e, _, stack)| {
            items.nutrition_of(stack.item, &techs) > 0
                && free(stack.item)
                && stack.count > claimed(&taken, pile_e)
        });
        if !anything {
            return; // еды нет ни для кого — остальным тем более
        }

        let reach = Reach::all(&map, &tiles, from);
        let found = stacks
            .iter()
            .filter(|(pile_e, _, stack)| {
                items.nutrition_of(stack.item, &techs) > 0
                    && free(stack.item)
                    && stack.count > claimed(&taken, *pile_e)
            })
            .filter_map(|(pile_e, pos, stack)| {
                // Идут не на кучу, а к **подходу** к ней: паёк лежит на
                // стеллаже, а на стеллаж не встать (§12.142).
                let (spot, d) = work_spot(&map, &tiles, &reach, (pos.x, pos.y), &[])?;
                Some((d, (pos.x, pos.y), spot, pile_e, stack.item))
            })
            // При равном расстоянии — по карте, а не по порядку сущностей:
            // обход ECS зависит от истории вставок (§11). Ключ — клетка **кучи**:
            // подход у двух куч бывает общий.
            .min_by_key(|&(d, at, ..)| (d, at.1, at.0));
        let Some((_, _, at, pile_e, item)) = found else {
            continue; // до еды не дойти — кот работает голодным, это не ошибка
        };

        match taken.iter_mut().find(|(pile, _)| *pile == pile_e) {
            Some((_, n)) => *n += 1,
            None => taken.push((pile_e, 1)),
        }
        let path = reach.path_to(at.0, at.1).unwrap_or_default();
        // Шаг к столу (у кота из отряда) снимается вместе с прежним маршрутом:
        // осиротевший `Stride` вёл бы его не туда (инвариант 7a).
        commands
            .entity(cat_e)
            .remove::<Stride>()
            .insert((Eating { item, pile: pile_e }, Path { steps: path }));
    }
}

/// Сколько штук из кучи уже обещано тем, кто к ней идёт.
fn claimed(taken: &[(Entity, i32)], pile: Entity) -> i32 {
    taken
        .iter()
        .find(|(p, _)| *p == pile)
        .map_or(0, |&(_, n)| n)
}

/// Дошедший до кучи кот съедает штуку; кучи не оказалось — задача снимается.
///
/// Промах — легальный исход, а не ошибка: кучу мог унести носильщик или доесть
/// нацелившийся на неё сосед. Кот просто освобождается, и следующим тиком
/// раздатчик подберёт ему другую кучу — ровно как с ломом (§12.15).
///
/// **За ходку — одна штука** (§12.34): не хватило на полную сытость — кот сходит
/// ещё раз. Излишек сверх потолка пропадает: съеденное больше, чем влезает, —
/// это не запас на будущее.
pub(crate) fn work_eat(
    map: Res<BaseMap>,
    tiles: Res<TileRules>,
    items: Res<ItemRules>,
    techs: Res<Techs>,
    food: Res<FoodRules>,
    mut commands: Commands,
    mut cats: Query<(Entity, &Position, &Eating, &mut Fed), Without<Path>>,
    mut stacks: Query<(&Position, &mut Stack)>,
    deals: Query<&Deal>,
    in_paws: Query<(&Haul, &Carrying)>,
) {
    // Проданный паёк коту уже не принадлежит (§12.50). Правило то же, что у
    // стройки и платы складом: с заявки товаром распоряжается сделка. Голод от
    // этого не убивает — он жжёт бодрость (§12.36), а сделку коты донесут.
    let booked = crate::trade::booked(deals.iter(), in_paws.iter());
    for (cat_e, pos, job, mut fed) in &mut cats {
        commands.entity(cat_e).remove::<Eating>();

        let hands = worked_cells(&map, &tiles, (pos.x, pos.y));
        let took = pick_up(
            &mut commands,
            &mut stacks,
            &booked,
            &hands,
            job.pile,
            job.item,
            1,
        );
        if took.is_none() {
            continue;
        }
        fed.0 = (fed.0 + items.nutrition_of(job.item, &techs)).min(food.max);
    }
}
