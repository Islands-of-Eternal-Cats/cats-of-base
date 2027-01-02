//! Кот: место, шаг, потребности, навыки, параметры, приписки и личное дело.

use crate::ruleset::MeterTick;
use bevy_ecs::prelude::{Component, Resource};

#[derive(Component)]
pub(crate) struct Position {
    pub(crate) x: i32,
    pub(crate) y: i32,
}

#[derive(Component)]
pub(crate) struct Renderable {
    pub(crate) sprite: String,
}

#[derive(Component)]
pub(crate) struct UnitId(pub(crate) String);

/// Оставшийся маршрут. Хранится «развёрнуто»: следующий шаг — последний элемент
/// (`pop()` = следующая клетка), первый элемент — конечная цель.
#[derive(Component)]
pub(crate) struct Path {
    pub(crate) steps: Vec<(i32, i32)>,
}

/// Шаг, который кот делает прямо сейчас: «иду из своей клетки в соседнюю»
/// (§12.140).
///
/// **Кот числится в клетке, пока не дошёл.** `Position` переставляется не в
/// начале шага, а в момент прибытия, — поэтому между A и B у мира есть
/// промежуточное состояние, и вид рисует его честно, а не догадывается по
/// прошлому снимку. До §12.140 здесь стоял обратный отсчёт до следующего шага
/// (`MoveCooldown`), а позиция флипалась сразу: кот числился там, куда только
/// шёл, и нарисовать дорогу было нечем.
///
/// `left` идёт от `span` к нулю; ноль — это прибытие, и в тот же тик кот
/// трогается дальше (иначе между клетками появился бы лишний тик стояния).
/// Завал под лапами (§12.35) сидит в `span`: он не пауза после шага, а цена
/// входа в клетку.
#[derive(Component)]
pub(crate) struct Stride {
    /// Клетка, в которую кот идёт. Всегда 4-сосед его `Position`.
    pub(crate) to: (i32, i32),
    /// Сколько тиков осталось до прибытия.
    pub(crate) left: u8,
    /// Сколько тиков занимает шаг целиком — знаменатель прогресса для вида.
    pub(crate) span: u8,
}

/// Приказ игрока «иди туда». Хранится, даже если путь сейчас не найден:
/// `retry_orders` перепроложит маршрут, как только карта изменится —
/// например, после постройки коридора.
#[derive(Component)]
pub(crate) struct Order {
    pub(crate) x: i32,
    pub(crate) y: i32,
    /// Версия карты, на которой попытка проложить маршрут **провалилась**.
    /// Проходимость зависит только от тайлов (коты друг друга не блокируют),
    /// поэтому повтор на неизменившейся карте заведомо даст тот же результат —
    /// и пропускается, чтобы не гонять BFS каждый тик.
    ///
    /// `None` — не пробовали или последняя попытка удалась. Разница
    /// существенная: маршрут теряется не только от непроходимости, но и от сна,
    /// раны и вылазки (`release_work`, `release_task`), а такому коту повтор
    /// нужен **сразу**, а не после ближайшей стройки. Отметка «пробовали» без
    /// этого различия держала кота с выполнимым приказом в `stuck` навсегда.
    pub(crate) tried_version: Option<u64>,
}

/// Бодрость: тратится по очку за тик бодрствования, восстанавливается сном.
/// Компонента нет — кот не устаёт вовсе (§12.20).
#[derive(Component)]
pub(crate) struct Energy(pub(crate) i32);

/// Сытость: тратится по очку за тик — и во сне тоже, время идёт для всех.
/// Компонента нет — кот не голодает вовсе (§12.36).
#[derive(Component)]
pub(crate) struct Fed(pub(crate) i32);

/// Свои шкалы рулсета (§12.634): уровни по порядку палитры `meters:`. Компонента нет —
/// шкал в мире нет.
#[derive(Component, Clone, Debug, PartialEq)]
pub(crate) struct Meters(pub(crate) Vec<i32>);

/// Здоровье: **третья шкала, но не третий таймер** (§12.37). Сама не тикает ни
/// вверх, ни вниз: её роняет вылазка и возвращает лечение. Компонента нет — кот
/// не ранится вовсе, как не устаёт без `Energy`.
#[derive(Component)]
pub(crate) struct Health(pub(crate) i32);

/// Специализация кота на базе (§12.475): кем он служит, когда не в поле.
///
/// Без специализации кот — обычные руки и боец. Специалист (радист, учёный)
/// **остаётся на базе**: в отряд его не зачисляют и в вылазку бойцом не берут
/// (`Sim::is_specialist`). Радист к тому же дежурит — его зовёт
/// собирающийся отряд (§12.468); учёный не дежурит.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Spec {
    Free,
    Radio,
    Science,
}

impl Spec {
    /// Специализации по порядку — тот же порядок, что `meta.roles` и
    /// `EntitySnap::role_gates`. «Без специализации» сюда не входит: она есть
    /// у каждого кота и ворот не имеет.
    pub(crate) const ALL: [Spec; 2] = [Spec::Radio, Spec::Science];

    /// Ключ для протокола и снимка: пустая строка — без специализации.
    pub(crate) fn key(self) -> &'static str {
        match self {
            Spec::Free => "",
            Spec::Radio => "radio",
            Spec::Science => "science",
        }
    }

    pub(crate) fn from_key(key: &str) -> Option<Spec> {
        match key {
            "" => Some(Spec::Free),
            "radio" => Some(Spec::Radio),
            "science" => Some(Spec::Science),
            _ => None,
        }
    }

    /// Домен, который специализация требует (уровень 1 и выше).
    pub(crate) fn skill(self) -> Option<&'static str> {
        match self {
            Spec::Free => None,
            Spec::Radio => Some(crate::skills::SKILL_RELAY),
            Spec::Science => Some(crate::skills::SKILL_SCIENCE),
        }
    }
}

/// Специализация, **выбранная игроком** (§12.475). Нет компонента — роль по
/// умолчанию (`Sim::role_of`): кто умеет «Связь», тот радист, как дежурный
/// §12.468. Конфигурация без адреса, как `Enrolled`; задачи за ней нет.
/// Заменила отметку `OffCall` (снят с дежурства) — та и есть `Role(Free)`.
#[derive(Component, Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct Role(pub(crate) Spec);

/// Кот ушёл с базы. Позиция остаётся последней (шлюз), но кота нет ни в
/// рендере, ни в системах базы: он не ходит, не устаёт и не выбирается из ям —
/// пока он вне базы, ими занимается авторасчёт миссии, а не симуляция (§12.22).
///
/// **«Нет на базе» — это `Away`, а не `Squad`** (§12.40). До плена одно влекло
/// другое, и раздатчикам хватало `Without<Squad>`; пленный — тот же `Away`, но
/// уже без отряда, и фильтр по отряду отдал бы его первому же чертежу.
#[derive(Component)]
pub(crate) struct Away;

/// Кот остался в плену: провал вылазки не смог унести его домой (§12.40).
///
/// Это **не задача** — кот ничего не делает и ничего не решает, — а место, где
/// он находится: `Away` без `Squad`. Отсюда и весь список того, что с ним не
/// происходит: не работает, не устаёт, не голодает, не лечится и приказам не
/// подчиняется. Вернуть его может только вылазка с `free`, и это единственный
/// способ: сам он не приходит ни через сколько тиков.
///
/// **Причину плена игра не называет** (§12.40). Кто именно остался — первый по
/// `id`, и это ровно детерминизм, а не объяснение: раны, навык и снаряжение на
/// выбор не влияют. Само время в плену не стоит коту ничего: там его не
/// калечат — но и не лечат, как и в поле (§12.22).
///
/// **Смерти в игре нет** (§12.37), и плен её не вводит: это та же цена, что у
/// ранения, — котовремя, только отнятое целиком и до тех пор, пока база не
/// сходит за ним сама.
///
/// `site` — участок, где кота оставили (§12.397): на карте штаба его портрет
/// стоит там, пока за ним не сходят. `None` — заказ был без участка.
#[derive(Component)]
pub(crate) struct Captive {
    pub(crate) site: Option<usize>,
}

/// Перки — статичные теги из рулсета. В отличие от навыка, не растут: это
/// сложение кота, а не его мастерство (§12.17).
#[derive(Component, Default)]
pub(crate) struct Perks(pub(crate) Vec<String>);

/// Что перки значат для механик (§12.256): подпись живёт в палитре `perks:`,
/// а числа — здесь, по `id`. Пустой ресурс — перков с эффектом нет (так живут
/// схемы тестов).
#[derive(Resource, Default)]
pub(crate) struct PerkRules(pub(crate) Vec<PerkRule>);

#[derive(Default, Clone)]
pub(crate) struct PerkRule {
    pub(crate) id: String,
    /// На сколько процентов короче дорога вылазки у отряда с этим котом.
    pub(crate) road: i32,
    /// Множитель лап («Носильщик», §12.17); ноль — лап перк не трогает.
    pub(crate) carry: i32,
}

impl PerkRules {
    /// Во сколько раз больше лап у кота с такими перками: лучший множитель,
    /// не складываются — как и тропы. Без перков на лапы — единица.
    pub(crate) fn carry_of(&self, perks: &[String]) -> i32 {
        perks
            .iter()
            .filter_map(|id| self.0.iter().find(|r| &r.id == id))
            .map(|r| r.carry)
            .max()
            .unwrap_or(0)
            .max(1)
    }

    /// Лучший вычет дороги по перкам кота; ноль — таких перков нет.
    pub(crate) fn road_of(&self, perks: Option<&Perks>) -> i32 {
        perks.map_or(0, |p| {
            p.0.iter()
                .filter_map(|id| self.0.iter().find(|r| &r.id == id))
                .map(|r| r.road)
                .max()
                .unwrap_or(0)
        })
    }
}

/// Личное дело кота: что с ним случилось за партию (§12.N).
///
/// Коты в игре уникальны с рождения — врождённые параметры, перки, свои
/// потолки, — но до этой записи мир о них ничего не **помнил**: три журнала
/// (`Raids`, `Crafted`, `Earned`) считают базу целиком, а на коте не было ни
/// одного поля с тиком. Привязка к коту растёт из истории, а не из чисел.
///
/// Форма журнальная (§12.58): **только растёт**, и каждое поле пишется **ровно
/// в одном месте** — там, где событие происходит. Полей пять и мест пять:
/// `joined` — `spawn_cat`, `raids`/`wounds`/`captures` — `run_missions`,
/// `schooled` — ветки исчерпания приписки в `study` и `skills::train_skills`.
///
/// Не задача (инвариант 7): в фильтрах занятости не участвует и кота ни от чего
/// не освобождает — как `Trained` рядом.
#[derive(Component, Default, Clone)]
pub(crate) struct Record {
    /// Тик, в котором кот появился на базе. У стартовой тройки это ноль.
    pub(crate) joined: u64,
    /// Сколько раз ходил на какой заказ — **отсортировано по `def`**. Порядок
    /// обхода ECS недетерминирован (§11), а эта запись едет в снимок и в
    /// сохранение, где порядок обязан быть один и тот же.
    pub(crate) raids: Vec<(usize, i32)>,
    /// Сколько раз вылазка довела его **до порога ранения**. Считается переход,
    /// а не урон: царапина, не выведшая кота из строя, — не событие, о котором
    /// стоит помнить.
    pub(crate) wounds: i32,
    /// Сколько раз оставался в плену (§12.40).
    pub(crate) captures: i32,
    /// Домены, доученные за партой до потолка, — в порядке палитры.
    pub(crate) schooled: Vec<usize>,
}

impl Record {
    /// Засчитать вылазку. Пара ищется двоичным поиском, потому что список
    /// держится отсортированным, а не потому, что он длинный.
    pub(crate) fn note_raid(&mut self, def: usize) {
        match self.raids.binary_search_by_key(&def, |&(d, _)| d) {
            Ok(i) => self.raids[i].1 += 1,
            Err(i) => self.raids.insert(i, (def, 1)),
        }
    }

    /// Отметить доученный домен. **Идемпотентно**: звать её будут из двух
    /// непересекающихся веток исчерпания приписки, и вторая отметка о том же
    /// домене — не событие.
    pub(crate) fn note_schooled(&mut self, skill: usize) {
        if let Err(i) = self.schooled.binary_search(&skill) {
            self.schooled.insert(i, skill);
        }
    }
}

/// Бросает ли кот начатое, когда бодрость ушла ниже критического порога
/// (§12.33). Выключатель для случая, когда игрок сознательно гонит базу до
/// упора: коты доработают до нуля и свалятся, как до второго порога.
#[derive(Resource)]
pub(crate) struct AutoRest(pub(crate) bool);

/// Коты-находки (§12.367): кто ждёт на каком заказе. Правила — собираются
/// из `units:` с полем `found` и в снимок не идут: «уже пришёл» спрашивается у
/// самого кота в мире, как «уже нанят» у кандидата (инвариант 21).
#[derive(Resource, Default)]
pub(crate) struct FoundRules(pub(crate) Vec<FoundCat>);

/// Кот-находка: кто он и на каком заказе ждёт (индекс `missions:`).
#[derive(Clone)]
pub(crate) struct FoundCat {
    pub(crate) id: String,
    pub(crate) sprite: String,
    pub(crate) perks: Vec<String>,
    pub(crate) stats: Vec<(usize, i32)>,
    pub(crate) gear: Vec<usize>,
    pub(crate) mission: usize,
    /// `pos` записи — место из прежнего начала партии (до §12.367). Мир его не
    /// читает: находка встаёт у шлюза. Им собирают старую базу тесты.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) pos: (i32, i32),
}

/// Свойства кота, общие для всех и заданные рулсетом.
///
/// Ресурс, а не разовое чтение при старте: новичок с найма собирается по тем же
/// правилам, что и стартовая тройка, и второе место для этих чисел означало бы
/// кота, у которого лапы другого размера (§12.24).
#[derive(Resource, Default)]
pub(crate) struct UnitRules {
    /// Базовый объём лап; перк «Носильщик» удваивает. Ноль = предела нет.
    pub(crate) carry: i32,
    /// Границы слов об остатке места (`amounts:`, §12.698).
    pub(crate) amounts: Vec<i32>,
}

impl UnitRules {
    /// Сколько это на глаз (§12.698): ноль — пусто, дальше номер слова от единицы. Одно
    /// выражение на карточку, карту и справочник: числа наружу не едут.
    pub(crate) fn amount(&self, n: i32) -> usize {
        match n > 0 {
            true => 1 + self.amounts.iter().filter(|&&most| n > most).count(),
            false => 0,
        }
    }

    /// Полная добыча места на глаз: сколько всего и что именно, частое вперёд (§12.698).
    pub(crate) fn by_eye(&self, loot: &[(usize, i32)], times: i32) -> (usize, Vec<usize>) {
        let all: i32 = loot.iter().map(|l| l.1 * times).sum();
        (self.amount(all), commonest_first(loot))
    }
}

/// Предметы добычи от частого к редкому: первым стоит то, к чему и читается «очень много».
/// Ничья — по палитре. Мерят полным местом, а не остатком: иначе порядок прыгал бы по ходу работы и
/// выдавал, чего сколько осталось.
pub(crate) fn commonest_first(loot: &[(usize, i32)]) -> Vec<usize> {
    let mut rows: Vec<_> = loot.iter().filter(|l| l.1 > 0).collect();
    rows.sort_unstable_by_key(|l| (std::cmp::Reverse(l.1), l.0));
    rows.into_iter().map(|l| l.0).collect()
}

/// Правила усталости из рулсета. `max = 0` — механика выключена целиком.
#[derive(Resource, Default, Clone)]
pub(crate) struct NeedRules {
    pub(crate) max: i32,
    /// Базовый расход бодрости за тик бодрствования (§12.70). Ступень
    /// «Выносливости» вычитается из него: кто дольше держится, тот чаще в поле.
    ///
    /// Ноль — расход не задан, и берётся единица, как было до §12.70: так живут
    /// синтетические схемы, где выносливость никого не различает.
    ///
    /// С §12.99 это ставка **работы** — самая дорогая из трёх, и потому именно
    /// она отвечает за сутки (`day = max / drain`, §12.46): сутки — это день
    /// кота, который весь день работал.
    pub(crate) drain: i32,
    /// Расход за тик ходьбы (§12.99). Ноль — как `drain`, то есть ставка одна
    /// на все состояния, как было до §12.99.
    pub(crate) walk: i32,
    /// Расход за тик простоя (§12.99): кот стоит, и дела у него нет. Ноль — как
    /// `drain`. Лежащий (спит или дремлет) не тратит вовсе, и своего числа у
    /// него поэтому нет: ноль — это не ставка, а отсутствие расхода.
    pub(crate) idle: i32,
    /// Порог, ниже которого свободный кот уходит спать сам.
    pub(crate) tired: i32,
    /// Порог, ниже которого кот бросает начатое и уходит спать. Ноль — второго
    /// порога нет, и кот работает до нуля бодрости, как было до §12.33.
    pub(crate) critical: i32,
    /// Восстановление вне лежанки: спать можно где угодно, просто дольше.
    pub(crate) floor: i32,
    /// Докуда высыпаются вне лежанки (§12.52). Ноль — до полной, как было до
    /// потолков. Ниже `tired` он значит «на полу можно только отлежаться, чтобы
    /// доползти до кровати», и это то, что делает зону отдыха обязательной, а
    /// не удобной.
    pub(crate) floor_wake: i32,
    /// Сколько процентов расхода учителю добавляет каждый ученик сверх первого
    /// (§12.287): один учитель на троих — выгода, но не даровая. Ноль —
    /// множителя нет, и учитель тратит как за любой работой; так живут
    /// синтетические схемы. Ровно `100` обнулил бы выгоду большой парты: та же
    /// бодрость на ученика, что и по одному.
    pub(crate) class: i32,
}

/// Числа шкалы не меньше положенного; имя — как в рулсете, с разделом.
fn at_least(rows: &[(&str, i32, i32)]) -> Result<(), String> {
    match rows.iter().find(|(_, n, least)| n < least) {
        Some((name, n, least)) => Err(format!("{name}: {n}, а нужно не меньше {least}")),
        None => Ok(()),
    }
}

impl NeedRules {
    /// Числа, с которыми коты не вставали бы с лежанок или работать было бы выгоднее,
    /// чем стоять (§12.706).
    pub(crate) fn check(&self) -> Result<(), String> {
        at_least(&[
            ("energy.max", self.max, 1),
            ("energy.drain", self.drain, 1),
            ("energy.walk", self.walk, 0),
            ("energy.idle", self.idle, 0),
            ("energy.critical", self.critical, 0),
            ("energy.floor", self.floor, 1),
            ("energy.floor_wake", self.floor_wake, 0),
            ("energy.class", self.class, 0),
        ])?;
        // Ноль в ставке — «как за работой».
        let rate = |n: i32| if n > 0 { n } else { self.drain };
        let wrong = if self.tired >= self.max {
            "energy.tired должен быть ниже energy.max"
        } else if self.critical >= self.tired {
            "energy.critical должен быть ниже energy.tired"
        } else if self.floor_wake > self.max {
            "energy.floor_wake должен быть не выше energy.max"
        } else if self.floor_wake > 0 && self.floor_wake <= self.critical {
            "energy.floor_wake должен быть выше energy.critical"
        } else if rate(self.walk) > self.drain {
            "energy.walk должен быть не больше energy.drain"
        } else if rate(self.idle) > rate(self.walk) {
            "energy.idle должен быть не больше energy.walk"
        } else {
            return Ok(());
        };
        Err(wrong.to_string())
    }
}

/// Правила голода из рулсета. `max = 0` — механика выключена целиком.
///
/// Отдельный ресурс, а не поля в `NeedRules`: у голода своя шкала, свой порог и
/// своя цена, а общего с усталостью у них ровно одно — то, что обе тикают
/// (§12.36). Слитые в одну структуру, они бы слиплись и в тестах: включить
/// усталость, не включив голод, стало бы невозможно.
#[derive(Resource, Default, Clone)]
pub(crate) struct FoodRules {
    pub(crate) max: i32,
    /// Сытости тратится за тик — одинаково за работу, ходьбу, простой и сон. Ноль —
    /// единица. Читать через `rate`.
    pub(crate) drain: i32,
    /// Порог, ниже которого свободный кот идёт есть сам. Второго порога нет
    /// намеренно: с работы голодного уводит бодрость, а не голод (§12.36).
    pub(crate) hungry: i32,
    /// Во сколько раз быстрее тратится бодрость на пустой желудок. Это вся цена
    /// голода: он стоит сил, а не жизни (§12.10). Ноль или единица — даром.
    pub(crate) starve: i32,
}

impl FoodRules {
    /// Расход сытости за тик: одно число на голод и на прогнозы срока.
    pub(crate) fn rate(&self) -> i32 {
        self.drain.max(1)
    }

    /// Числа, с которыми голод встал бы или коты не отходили бы от еды (§12.705).
    pub(crate) fn check(&self) -> Result<(), String> {
        at_least(&[
            ("food.max", self.max, 1),
            ("food.drain", self.drain, 1),
            ("food.hungry", self.hungry, 0),
            ("food.starve", self.starve, 0),
        ])?;
        if self.hungry >= self.max {
            return Err("food.hungry должен быть ниже food.max".to_string());
        }
        Ok(())
    }
}

/// Правила своих шкал (§12.634), по палитре `meters:`. Смысл полей — у `MeterDef`.
#[derive(Resource, Default)]
pub(crate) struct MeterRules(pub(crate) Vec<MeterRule>);

#[derive(Default, Clone)]
pub(crate) struct MeterRule {
    pub(crate) max: i32,
    pub(crate) starve: i32,
}

/// Шкала кота, какой бы она ни была: своя рулсета или одна из трёх общих (§12.640).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Scale {
    Energy,
    Food,
    Health,
    /// Индекс палитры `meters:`.
    Meter(usize),
}

/// Действия на месте (§12.640): `actions:` рулсета, а перед ними — по действию на каждый
/// `fills` тайла. Порядок — `Ruleset::all_actions`, им же едет палитра виду.
#[derive(Resource, Default)]
pub(crate) struct ActionRules(pub(crate) Vec<ActionRule>);

pub(crate) struct ActionRule {
    /// Индекс тайла — места действия.
    pub(crate) tile: i16,
    /// Кот встаёт на само место, а не рядом.
    pub(crate) onto: bool,
    pub(crate) steps: Vec<ActionStep>,
}

/// Что действие делает с одной шкалой.
pub(crate) struct ActionStep {
    pub(crate) scale: Scale,
    /// За тик: больше нуля — восполняет, меньше — тратит.
    pub(crate) tick: i32,
    pub(crate) start: i32,
    pub(crate) stop: i32,
    pub(crate) max: i32,
}

impl ActionRule {
    /// Пора ли начинать: просела хоть одна из восполняемых, и хватает всех, что тратят.
    pub(crate) fn starts(&self, level: impl Fn(Scale) -> Option<i32>) -> bool {
        let ready = |s: &ActionStep| level(s.scale).is_some_and(|l| l >= s.start);
        let low = |s: &ActionStep| level(s.scale).is_some_and(|l| l <= s.start);
        self.steps.iter().filter(|s| s.tick < 0).all(ready)
            && self.steps.iter().filter(|s| s.tick > 0).any(low)
    }

    /// Пора ли кончать: полны все восполняемые или вышла хоть одна из тех, что тратят.
    pub(crate) fn ends(&self, level: impl Fn(Scale) -> Option<i32>) -> bool {
        let spent = |s: &ActionStep| level(s.scale).is_none_or(|l| l <= s.stop);
        let full = |s: &ActionStep| level(s.scale).is_none_or(|l| l >= s.stop);
        self.steps.iter().filter(|s| s.tick < 0).any(spent)
            || self.steps.iter().filter(|s| s.tick > 0).all(full)
    }
}

/// Как шкалы меняются сами, от занятия кота: `tick` своих шкал и `drifts:` (§12.640).
#[derive(Resource, Default)]
pub(crate) struct DriftRules(pub(crate) Vec<DriftRule>);

pub(crate) struct DriftRule {
    pub(crate) scale: Scale,
    pub(crate) tick: MeterTick,
    pub(crate) max: i32,
}

/// Правила здоровья из рулсета. `max = 0` — механика выключена целиком: коты не
/// ранятся, лечиться не ходят.
///
/// Отдельный ресурс, а не поля в `NeedRules`, по той же причине, что и у голода
/// (§12.36): своя шкала, свой порог и своя цена, а включаться они должны порознь.
#[derive(Resource, Default, Clone)]
pub(crate) struct HealthRules {
    pub(crate) max: i32,
    /// Порог, ниже которого кот выбывает: бросает начатое, ложится лечиться и
    /// не берётся в отряд. Порог **один** — второго нет намеренно (§12.37).
    pub(crate) hurt: i32,
    /// Заживление за тик вне лазарета: раны затягиваются сами, просто дольше.
    /// Тот же `floor`, что у сна, и с тем же смыслом — цена базы без лазарета.
    pub(crate) mend: i32,
}

impl HealthRules {
    /// Числа, с которыми раненый не поправился бы (§12.706).
    pub(crate) fn check(&self) -> Result<(), String> {
        at_least(&[
            ("health.max", self.max, 1),
            ("health.hurt", self.hurt, 0),
            ("health.mend", self.mend, 1),
        ])?;
        if self.hurt >= self.max {
            return Err("health.hurt должен быть ниже health.max".to_string());
        }
        Ok(())
    }
}
