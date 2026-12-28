//! Имущество базы: кучи, склад, плата складом, ящики и закладки окна «Ресурсы».

use super::Sim;
use crate::components::*;
use crate::hauling::{best_tiers, bin_pulls, plan_spend, stock_grid, stored_counts};
use crate::map::{BaseMap, rect_cells};
use crate::save::note;
use crate::snapshot::StockSnap;
use crate::things::Pick;
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Положить кучу на клетку, слив с уже лежащей там кучей того же типа.
    ///
    /// Фасадный двойник `hauling::spill`: тот работает в системе (`Commands` +
    /// `Query`), этот — по миру. Правило одно: кучи одного типа на клетке
    /// сливаются, разных — лежат рядом (§12.21).
    ///
    /// `from` — откуда штуки пришли, если они были где-то в мире (лапы, кот,
    /// контейнер): вещи переезжают оттуда со своим состоянием (§12.317).
    /// `None` — штуки рождаются здесь, и вещи им родит сверка.
    pub(super) fn drop_stack(
        &mut self,
        x: i32,
        y: i32,
        item: usize,
        count: i32,
        from: Option<Place>,
    ) {
        if count <= 0 {
            return;
        }
        if let Some(from) = from {
            crate::things::shift_world(
                &mut self.world,
                from,
                Place::Floor(x, y),
                item,
                count,
                Pick::Spent,
            );
        }
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let found = q
            .iter(&self.world)
            .find(|(_, p, s)| (p.x, p.y) == (x, y) && s.item == item)
            .map(|(e, ..)| e);
        match found.and_then(|e| self.world.get_mut::<Stack>(e)) {
            Some(mut stack) => stack.count += count,
            None => {
                self.world.spawn((Position { x, y }, Stack { item, count }));
            }
        }
    }

    /// Что лежит на складе: кучи на клетках с ёмкостью, в порядке обхода карты.
    ///
    /// Порядок задан явно, а не порядком сущностей: обход ECS зависит от истории
    /// вставок, а любой недетерминизм ломает и тесты, и модель времени (§11).
    pub(super) fn storage_piles(&mut self) -> Vec<(Entity, usize, i32)> {
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let mut piles: Vec<(i32, i32, Entity, usize, i32)> = q
            .iter(&self.world)
            .filter(|(_, p, _)| rules.capacity_of(map.tile_at(p.x, p.y)) > 0)
            .map(|(e, p, s)| (p.y, p.x, e, s.item, s.count))
            .collect();
        piles.sort_unstable_by_key(|&(y, x, ..)| (y, x));
        piles.into_iter().map(|(_, _, e, i, n)| (e, i, n)).collect()
    }

    /// Сколько предмета лежит на складе — им и платят (§12.24).
    pub(super) fn in_storage(&mut self, item: usize) -> i32 {
        self.storage_piles()
            .iter()
            .filter(|&&(_, i, _)| i == item)
            .map(|&(_, _, n)| n)
            .sum()
    }

    /// Имущество базы по типам, разложенное на три числа (§12.53).
    ///
    /// Одним числом это врало бы: платит **склад** (§12.24), из складского ещё
    /// вычитается обещанное покупателю (§12.50), а кучи на полу и груз в лапах
    /// у базы есть, но заплатить ими нельзя, пока их не убрали. Игрок, который
    /// видит сумму всего, не понимает, почему найм отклонён.
    ///
    /// Считается **здесь**, а не в панели: то же правило вторым экземпляром в
    /// JS однажды разойдётся с `plan_spend` (§12.26).
    ///
    /// **Бронь берётся сырой (`owed`), а груз под сделку числится складским**, а
    /// не валяющимся (§12.69). Причина не в бухгалтерии, а в том, что игрок
    /// видит: товар для продажи кот берёт со склада, и при обычном счёте он на
    /// время ходки перетекал из главного числа в серое — то прыгало вверх, то
    /// падало обратно, да ещё и утверждало про уже проданное, что оно «валяется
    /// и годится на стройку». Здесь эти штуки остаются там, где были: учтёнными.
    /// Главное число тогда падает **один раз, в момент заявки**, и держится до
    /// отгрузки.
    ///
    /// Арифметика от перекладывания не меняется: `(склад + лапы под сделку) −
    /// owed` — это ровно `in_storage − booked`, то есть те же ворота, что у
    /// `Sim::trade` и у `plan_spend`.
    pub(crate) fn stock(&mut self) -> Vec<StockSnap> {
        let booked = self.owed_for_sale();
        let mut loose = vec![0; self.items.len()];
        let mut stored = vec![0; self.items.len()];
        {
            let mut q = self.world.query::<(&Position, &Stack)>();
            let map = self.world.resource::<BaseMap>();
            let rules = self.world.resource::<TileRules>();
            // Складское считает `stored_counts` — одно место на фасад и на цели
            // (§12.53). Пол остаётся здесь: он нужен только панели.
            // `stored_counts` растёт под встреченные типы и короче палитры,
            // если чего-то на складе нет вовсе.
            for (item, n) in stored_counts(q.iter(&self.world), map, rules)
                .into_iter()
                .enumerate()
            {
                if let Some(slot) = stored.get_mut(item) {
                    *slot += n;
                }
            }
            for (p, s) in q.iter(&self.world) {
                if rules.capacity_of(map.tile_at(p.x, p.y)) == 0
                    && let Some(n) = loose.get_mut(s.item)
                {
                    *n += s.count;
                }
            }
            // Груз в лапах — тоже имущество базы, и считать его надо: без него
            // счётчик проседает, пока кот несёт кучу, а это читается как
            // потеря материала. Куда его записать, решает адресат: везомое к
            // посту уже учтено и забронировано, всё прочее поднято с пола или
            // идёт на стройку — то есть неучтённое.
            let mut paws = self.world.query::<(&Carrying, Option<&Haul>)>();
            for (load, haul) in paws.iter(&self.world) {
                let sold = haul.is_some_and(|h| matches!(h.to, HaulTo::Sale(_)));
                let side = match sold {
                    true => &mut stored,
                    false => &mut loose,
                };
                if let Some(n) = side.get_mut(load.item) {
                    *n += load.count;
                }
            }
        }
        let seen = self.world.resource::<Seen>();
        let items = self.world.resource::<ItemRules>();
        let techs = self.world.resource::<Techs>();
        (0..self.items.len())
            .map(|item| {
                let owed = booked
                    .iter()
                    .find(|&&(i, _)| i == item)
                    .map_or(0, |&(_, n)| n);
                StockSnap {
                    seen: seen.saw(item),
                    understood: items.understood(item, techs),
                    stored: stored[item],
                    loose: loose[item],
                    booked: owed,
                    // `stored + loose` — это ровно `on_base_counts`: обе ветки
                    // выше раскладывают по этим двум числам **все** кучи и
                    // **все** лапы, а куда именно — решает адресат. Минус
                    // `owed` — и получается то самое, что меряет порог
                    // производства (`crafting::pieces_needed`, §12.65).
                    on_base: stored[item] + loose[item] - owed,
                }
            })
            .collect()
    }

    /// Хватает ли на складе на весь набор — **за вычетом брони** (§12.50).
    ///
    /// Считает то же, что и `plan_spend` при самой оплате: разойдись они, и
    /// панель показывала бы живую кнопку, которую фасад отклоняет молча.
    pub(super) fn storage_covers(&mut self, cost: &[(usize, i32)]) -> bool {
        let booked = self.booked_for_sale();
        cost.iter().all(|&(item, need)| {
            let reserved = booked
                .iter()
                .find(|&&(i, _)| i == item)
                .map_or(0, |&(_, n)| n);
            self.in_storage(item) - reserved >= need
        })
    }

    /// Списать набор со склада. Либо снимается всё, либо ничего: половинчатая
    /// оплата оставила бы игрока и без предметов, и без кота.
    ///
    /// Сам расчёт живёт в `plan_spend` и общий с производством, которое платит
    /// из системы (§12.30): две арифметики списания однажды разошлись бы на
    /// порядке обхода куч.
    pub(super) fn spend_from_storage(&mut self, cost: &[(usize, i32)]) -> bool {
        let piles = self.storage_piles();
        let booked = self.booked_for_sale();
        let Some(takes) = plan_spend(&piles, cost, &booked) else {
            return false;
        };
        for (pile_e, taken) in takes {
            let count = self.world.get::<Stack>(pile_e).map_or(0, |s| s.count);
            if taken >= count {
                self.world.entity_mut(pile_e).despawn();
            } else if let Some(mut stack) = self.world.get_mut::<Stack>(pile_e) {
                stack.count -= taken;
            }
        }
        true
    }

    /// Убирать ли лом с пола без приказа игрока.
    ///
    /// Выключение снимает все пометки и разворачивает котов, которые шли за
    /// кучей: иначе переключатель выглядел бы сломанным — коты продолжали бы
    /// разбирать помеченное. Кот, уже несущий груз, свою ходку доводит до
    /// конца: бросать лом посреди базы хуже, чем донести (§12.16).
    pub fn set_auto_tidy(&mut self, on: bool) {
        note(&mut self.world, format!("auto_tidy {on}"));
        self.world.resource_mut::<AutoTidy>().0 = on;
        if on {
            return;
        }

        let mut marked = self.world.query_filtered::<Entity, With<ToStore>>();
        for e in marked.iter(&self.world).collect::<Vec<_>>() {
            self.world.entity_mut(e).remove::<ToStore>();
        }

        let mut q = self.world.query::<(Entity, &Haul, Option<&Carrying>)>();
        let going: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, haul, load)| matches!(haul.to, HaulTo::Store(_)) && load.is_none())
            .map(|(e, ..)| e)
            .collect();
        for e in going {
            self.world.entity_mut(e).remove::<(Haul, Path, Stride)>();
        }
    }

    /// Пометить кучи под рамкой «на склад» — или снять пометку.
    ///
    /// Решение принимается на всю рамку сразу, по правилу ластика (§12.13):
    /// есть под рамкой хоть одна помеченная куча — снимаем все пометки, нет —
    /// помечаем все. Кота выбирать не нужно: как и чертёж, это разметка работы,
    /// а возьмёт её любой свободный.
    ///
    /// Вернёт true, если что-то изменилось.
    pub fn mark_to_store_rect(&mut self, x: i32, y: i32, w: i32, h: i32) -> bool {
        note(&mut self.world, format!("store_rect {x} {y} {w} {h}"));
        let cells: Vec<(i32, i32)> = rect_cells(x, y, w, h).collect();
        let mut q = self
            .world
            .query::<(Entity, &Position, Option<&ToStore>, &Stack)>();
        let under: Vec<(Entity, bool)> = q
            .iter(&self.world)
            .filter(|(_, p, ..)| cells.contains(&(p.x, p.y)))
            .map(|(e, _, mark, _)| (e, mark.is_some()))
            .collect();
        if under.is_empty() {
            return false;
        }

        let unmark = under.iter().any(|&(_, marked)| marked);
        for (e, marked) in under {
            match (unmark, marked) {
                (true, true) => {
                    self.world.entity_mut(e).remove::<ToStore>();
                }
                (false, false) => {
                    self.world.entity_mut(e).insert(ToStore);
                }
                _ => {}
            }
        }
        true
    }

    /// Включить предмет в набор ящика на клетке `(x, y)` или выключить (§12.195).
    ///
    /// **Ящик — обычный тайл с ненулевым `priority`**, и в этом всё правило:
    /// материал ходит только вверх по ярусам, а набор говорит, какой именно
    /// материал сюда пускают. Записи нет — ящик не принимает ничего (§12.402):
    /// что в нём держать, решает игрок, а снятие последнего предмета
    /// возвращает ящик в это состояние.
    ///
    /// Ворота одни — **у клетки должен быть ярус**. Настроить склад нельзя
    /// намеренно: он и так вместительнее (20 против 10), и адресный склад побил
    /// бы ящик разом по всем осям, а развилка «плотность против близости»
    /// исчезла бы вместе с ним. Технологических ворот у команды нет: их
    /// заменяет `tech` самого тайла — нет ящика, нечего и настраивать (тем же
    /// доводом §12.96 обошёлся без проверки «заказов не больше, чем
    /// мастерских»). Под `automation:` (§12.93) правило не идёт: там то, что
    /// база делает без присмотра, а набор лишь перенаправляет идущую уборку.
    ///
    /// Вернёт false, если в клетке не ящик или предмета такого нет.
    pub fn set_bin(&mut self, x: i32, y: i32, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("bin {x} {y} {item} {on}"));
        let tile = self.world.resource::<BaseMap>().tile_at(x, y);
        if self.world.resource::<TileRules>().priority_of(tile) <= 0 {
            return false;
        }
        // Палитра, а не `ItemRules`: индекс приезжает из вида, и мерить его надо
        // тем же списком, по которому вид его и назвал. Молчаливая запись
        // несуществующего типа пережила бы сохранение — ящик принимал бы ничто.
        if self.items.len() <= item {
            return false;
        }
        self.world.resource_mut::<Bins>().set(x, y, item, on);
        // Сменили назначение — то, чего ящик больше не принимает, помечено на
        // вывоз тем же кликом (§12.402): это решение игрока, и ждать
        // «Автоуборки» ему незачем. Дальше всё делает обычная уборка — везёт
        // туда, где примут, а некуда — выносит на пол рядом (`unload_spot`).
        let mut q = self.world.query::<(Entity, &Position, &Stack)>();
        let bins = self.world.resource::<Bins>();
        let evicted: Vec<Entity> = q
            .iter(&self.world)
            .filter(|(_, p, s)| (p.x, p.y) == (x, y) && !bins.accepts(true, x, y, s.item))
            .map(|(e, ..)| e)
            .collect();
        for e in evicted {
            self.world.entity_mut(e).insert(ToStore);
        }
        true
    }

    /// Избранное: поднять строку предмета наверх списка в окне «Склад»
    /// (§12.100).
    ///
    /// **Ворот нет вовсе**, и это не недосмотр: порядок строк — не механика.
    /// Закрепить можно и то, чем не торгует никто (аптечку под порогом
    /// производства), потому что избранное отвечает на «где эта строка», а не
    /// на «с кем по ней торгуют». За второе отвечает `set_ticker`, и вот у
    /// него сторона обязательна.
    pub fn set_favorite(&mut self, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("favorite {item} {on}"));
        self.world.resource_mut::<Favorites>().set(item, on);
        true
    }

    /// Скрыть строку предмета в окне «Ресурсы» или вернуть её (§12.418).
    ///
    /// Ворот нет по доводу избранного: это порядок и видимость строк, а не
    /// механика. Правила на скрытом предмете продолжают работать.
    pub fn set_hidden(&mut self, item: usize, on: bool) -> bool {
        note(&mut self.world, format!("hide {item} {on}"));
        if item >= self.world.resource::<Seen>().0.len() {
            return false;
        }
        self.world.resource_mut::<Hidden>().set(item, on);
        true
    }

    /// Почему куча на клетке никуда не едет (§12.303): `untidy` — уборка
    /// выключена, `nostore` — склада нет, `noroom` — некуда положить этот тип,
    /// `waiting` — ждёт свободного кота. Пусто — лежит на своём месте.
    pub fn pile_why(&mut self, x: i32, y: i32) -> String {
        let mut q = self.world.query::<(&Position, &Stack, Option<&ToStore>)>();
        let all: Vec<((i32, i32), usize, i32, bool)> = q
            .iter(&self.world)
            .map(|(p, s, m)| ((p.x, p.y), s.item, s.count, m.is_some()))
            .collect();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let bins = self.world.resource::<Bins>();
        let stock = stock_grid(map, all.iter().map(|&(at, _, n, _)| (at, n)));
        let mut items: Vec<usize> = all
            .iter()
            .filter(|&&(at, ..)| at == (x, y))
            .map(|&(_, item, ..)| item)
            .collect();
        items.sort_unstable();
        items.dedup();
        let best = best_tiers(map, rules, bins, &stock, &items);
        let tile = map.tile_at(x, y);
        let tier = rules.priority_of(tile);
        for (item, top) in best {
            let misplaced = rules.capacity_of(tile) <= 0
                || !bins.accepts(tier > 0, x, y, item)
                || top.is_some_and(|t| t > tier);
            if !misplaced {
                continue;
            }
            let marked = all
                .iter()
                .any(|&(at, i, _, m)| at == (x, y) && i == item && m);
            let any_store = map.cells.iter().any(|&c| rules.capacity_of(c) > 0);
            // Выселенное из ящика (§12.402) уезжает и без места на складе: его
            // выносят на пол рядом.
            let evicted = tier > 0 && !bins.accepts(true, x, y, item);
            return if !marked && !self.tidies() && !bin_pulls(tier, top) {
                "untidy"
            } else if !any_store {
                "nostore"
            } else if top.is_none() && !evicted {
                "noroom"
            } else {
                "waiting"
            }
            .to_string();
        }
        String::new()
    }
}
