//! Несёт груз или идёт за ним. Раздача и ходка — в `hauling`.

use bevy_ecs::prelude::*;
use serde::{Deserialize, Serialize};

use super::{Task, ToEntity, ToNumber};

/// Задача переноса. Фаза отдельно не хранится — её задаёт наличие `Carrying`:
/// без груза кот идёт к куче, с грузом — к адресату.
#[derive(Component)]
pub(crate) struct Haul {
    pub(crate) to: HaulTo,
    /// За какой кучей и за каким типом кот пошёл (§12.49). `None` — кот уже с
    /// грузом либо идёт на склад: там куча-источник лежит в самом `HaulTo`.
    ///
    /// Это **наводка, а не бронь**: раздатчик по ней считает, сколько из кучи
    /// уже обещано идущим, — ровно как `assign_equip` по `Equipping::pile`
    /// (§12.34). Подъём наводку не читает: кот берёт то, что под ногами, и
    /// пропавшая куча остаётся промахом ценой ходки (§12.15).
    pub(crate) aim: Option<Aim>,
}

/// Куда кот идёт за грузом: куча и тип, который он собирается взять.
#[derive(Clone, Copy)]
pub(crate) struct Aim {
    pub(crate) pile: Entity,
    pub(crate) item: usize,
}

/// Куда кот несёт груз.
#[derive(Clone, Copy)]
pub(crate) enum HaulTo {
    /// Площадка: лом уходит в `Blueprint::delivered`.
    Site(Entity),
    /// Сделка на продажу: товар уходит с базы и превращается в деньги (§12.44).
    /// Снабжается ровно как площадка — тем же раздатчиком и теми же ходками, —
    /// но на месте не укладывается в тайл, а **исчезает из мира**. Кучей на
    /// шлюзе он при этом не становится ни на тик: иначе уборка увезла бы
    /// проданное обратно на склад.
    Sale(Entity),
    /// Мастерская: материал уходит в `Craft::delivered` (§12.102). Снабжается
    /// **ровно как площадка** — тем же раздатчиком и теми же ходками, — но
    /// берут для неё **только со склада** (§12.130), как для торгового поста:
    /// заказ есть трата запаса, и платят за него учтённым (§12.69). До §12.102
    /// материал списывался со склада мгновенно, и мастерская была единственным
    /// рабочим местом, к которому ничего не везли.
    Shop(Entity),
    /// Склад: конкретная клетка выбирается по дороге, а не при назначении —
    /// пока кот идёт, склад может заполниться. Внутри — куча-источник: на клетке
    /// лежат кучи разных типов (§12.21), а помечена была одна, и по ней же
    /// считается, сколько из кучи уже обещано идущим (§12.48). `None` у кота,
    /// которого отправили на склад уже с грузом.
    /// Лаборатория: образец уходит в `Research::delivered` (§12.133). Дословно
    /// `Shop` — тем же раздатчиком, теми же ходками и **только со склада**
    /// (§12.130): тема есть трата запаса, и платят за неё учтённым (§12.69).
    ///
    /// Четвёртый адресат, и на этом список закрыт не навсегда: новый обязан
    /// попасть **во все исчерпывающие матчи** — в `HaulTo::target` (счёт
    /// обещанного), в `work_hauls` и в `HaulToDto` ниже.
    Lab(Entity),
    Store(Option<Entity>),
    /// Приказ игрока «взять» (§12.303): кот идёт к названной куче и берёт, сколько
    /// влезет в лапы. Адресата у ходки нет — второе число считает, сколько
    /// тиков кот ещё ждёт его с грузом; вышло — кот свободен, и груз
    /// разбирает обычная раздача.
    Hand(Option<Entity>, u16),
    /// Приказ игрока «положить сюда» (§12.303): груз идёт в **эту** ячейку, а не в
    /// ту, что выбрал бы `nearest_store`.
    Put(i32, i32),
}

impl HaulTo {
    /// Адресат подвоза — площадка, сделка, станок или тема; у уборки и приказов
    /// его нет. Матч исчерпывающий: новый вариант обязан решить, снабжают ли его.
    pub(crate) fn target(self) -> Option<Entity> {
        match self {
            HaulTo::Site(e) | HaulTo::Sale(e) | HaulTo::Shop(e) | HaulTo::Lab(e) => Some(e),
            HaulTo::Store(_) | HaulTo::Hand(..) | HaulTo::Put(..) => None,
        }
    }
}

/// Ходка в файле. Ссылки — номерами.
#[derive(Serialize, Deserialize)]
pub(crate) struct HaulDto {
    to: HaulToDto,
    aim: Option<AimDto>,
}

#[derive(Serialize, Deserialize)]
pub(crate) enum HaulToDto {
    Site(u32),
    Sale(u32),
    Shop(u32),
    Lab(u32),
    Store(Option<u32>),
    Hand(Option<u32>, u16),
    Put(i32, i32),
}

#[derive(Serialize, Deserialize)]
pub(crate) struct AimDto {
    pile: u32,
    item: usize,
}

impl Task for Haul {
    const WORD: &'static str = "haul";
    type Dto = HaulDto;

    /// Адресата нет — нет и ходки. Наводка без кучи — не беда: кот дойдёт и возьмёт что
    /// под ногами, а раздатчик пересчитает обещания (§12.49).
    fn save(&self, at: ToNumber) -> Option<HaulDto> {
        let to = match self.to {
            HaulTo::Site(t) => HaulToDto::Site(at(t)?),
            HaulTo::Sale(t) => HaulToDto::Sale(at(t)?),
            HaulTo::Shop(t) => HaulToDto::Shop(at(t)?),
            HaulTo::Lab(t) => HaulToDto::Lab(at(t)?),
            HaulTo::Store(t) => HaulToDto::Store(t.and_then(at)),
            HaulTo::Hand(t, wait) => HaulToDto::Hand(t.and_then(at), wait),
            HaulTo::Put(x, y) => HaulToDto::Put(x, y),
        };
        let aim = (self.aim).and_then(|a| at(a.pile).map(|pile| AimDto { pile, item: a.item }));
        Some(HaulDto { to, aim })
    }

    fn load(dto: &HaulDto, at: ToEntity) -> Option<Self> {
        let to = match dto.to {
            HaulToDto::Site(n) => HaulTo::Site(at(n)?),
            HaulToDto::Sale(n) => HaulTo::Sale(at(n)?),
            HaulToDto::Shop(n) => HaulTo::Shop(at(n)?),
            HaulToDto::Lab(n) => HaulTo::Lab(at(n)?),
            HaulToDto::Store(n) => HaulTo::Store(n.and_then(at)),
            HaulToDto::Hand(n, wait) => HaulTo::Hand(n.and_then(at), wait),
            HaulToDto::Put(x, y) => HaulTo::Put(x, y),
        };
        let aim =
            (dto.aim.as_ref()).and_then(|a| at(a.pile).map(|pile| Aim { pile, item: a.item }));
        Some(Haul { to, aim })
    }

    #[cfg(test)]
    fn sample(e: Entity) -> Self {
        Haul {
            to: HaulTo::Site(e),
            aim: Some(Aim { pile: e, item: 4 }),
        }
    }
}
