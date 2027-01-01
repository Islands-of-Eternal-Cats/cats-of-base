//! Ворота: что игроку уже открыто. Одно выражение на команду, снимок и ленту
//! новостей (инвариант 14).

use super::Sim;
use super::raids::Refusal;
use crate::components::*;
use crate::hex::{Hex, spot_code};
use crate::map::BaseMap;
use crate::missions::{Crew, nearest_exit, order_time};
use crate::sites::{order_is_clear, targets_of};
use crate::snapshot::RaidGates;
use bevy_ecs::prelude::*;

/// Открыт ли заказ сам по себе, кто бы ни шёл, — ответы порознь (§12.647).
///
/// Собирает их только `Sim::order_door`: снимку нужны все сразу, заявке —
/// первый отказ (`why`), отряду снаружи — открыт ли вообще.
pub(super) struct OrderDoor {
    /// Известность, технология, постройка и заказ-предшественник (§12.24,
    /// §12.260).
    pub(super) unlocked: bool,
    /// Заказчик с базой разговаривает (§12.43).
    pub(super) welcome: bool,
    /// Место не заражено, и вход не зарос (§12.198, §12.497).
    pub(super) reachable: bool,
    /// **Есть ли у вылазки цель вообще** (§12.199): за своим идут, пока есть
    /// кого спасать (§12.40), на зачистку — пока есть что тушить (§12.198), на
    /// однократный — пока не выполнен (§12.260), на место с запасом — пока он
    /// есть (§12.546). Такой заказ **прячется** из списка: это не «пока
    /// нельзя», а «сейчас такого не существует».
    pub(super) possible: bool,
    /// Куда этим заказом можно пойти (`targets_of`).
    pub(super) targets: Vec<Hex>,
}

impl OrderDoor {
    /// Первый отказ тегом. Порядок значим: чужая немилость сама не пройдёт, а
    /// заказа, о котором не слышали, нет и смысла обсуждать.
    pub(super) fn why(&self) -> Result<(), Refusal> {
        if !self.welcome {
            Err("trust")
        } else if !self.reachable {
            Err("blight")
        } else if !self.unlocked {
            Err("fame")
        } else if !self.possible {
            Err("none")
        } else {
            Ok(())
        }
    }
}

impl Sim {
    /// Открыт ли заказ сам по себе (инвариант 14) — **одно выражение** на
    /// снимок (`raid_gates`), заявку с базы (`order_gate`) и приказ отряду
    /// снаружи (`field_gate`). Новое условие — сюда.
    ///
    /// `rule` — заказ с числами своей ступени (`rule_at`); `outside` — см.
    /// `order_is_clear`.
    pub(super) fn order_door(
        &mut self,
        def: usize,
        rule: &MissionRule,
        outside: bool,
    ) -> OrderDoor {
        let captive = !rule.for_captive() || self.has_captive();
        let (sites, blights) = (
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
        );
        let targets = targets_of(
            self.world.resource::<MissionRules>(),
            sites,
            blights,
            self.world.resource::<MapPlaces>(),
            def,
        );
        OrderDoor {
            unlocked: self.order_unlocked(rule),
            welcome: self.world.resource::<Standing>().covers(&rule.needs),
            reachable: order_is_clear(sites, blights, rule, outside),
            possible: captive
                && (!rule.targeted() || !targets.is_empty())
                && !self.raid_is_idle(def, rule),
            targets,
        }
    }

    /// `MissionRule::unlocked` по шкалам этой базы.
    pub(super) fn order_unlocked(&self, rule: &MissionRule) -> bool {
        rule.unlocked(
            self.world.resource::<Fame>().0,
            self.world.resource::<Techs>(),
            self.world.resource::<BaseMap>(),
            self.world.resource::<Raids>(),
        )
    }

    /// Открыта ли вылазка и есть ли у неё цель — то, что решает ядро, а не
    /// интерфейс (§12.24).
    ///
    /// Ворота — тот же `order_door`, что у заявки. Второго экземпляра этих
    /// правил в JS быть не должно — он однажды разойдётся с ядром и покажет
    /// кнопку, которую заявка отклонит.
    ///
    /// Состав отряда здесь не проверяется: кого выбрал игрок, знает только
    /// интерфейс, и спрашивать об этом снапшот каждый кадр незачем.
    pub(crate) fn raid_gates(&mut self, def: usize) -> RaidGates {
        let spot = self.spot_now(def);
        let Some(rule) = self.rule_at(def, spot) else {
            return RaidGates::default();
        };
        let door = self.order_door(def, &rule, false);
        RaidGates {
            unlocked: door.unlocked,
            welcome: door.welcome,
            met: self.world.resource::<RaidsMet>().met(def),
            possible: door.possible,
            duty: self.duty_fits(def),
            proven: self.duty_proven(def),
            reachable: door.reachable,
            targets: door.targets.into_iter().map(spot_code).collect(),
            work_slow: order_time(
                &rule,
                self.world.resource::<SiteRules>(),
                self.world.resource::<FieldRules>().step(),
                rule.squad,
                Crew::default(),
            ),
            drops: self.raid_drops(def),
            left: rule
                .yields
                .len()
                .saturating_sub(self.world.resource::<RaidTally>().of(def)),
            // Круг словами — только когда до него дошли (§12.406): пока идут
            // `yields`, порция названа как есть и убывает на глазах.
            circle: if self.world.resource::<RaidTally>().of(def) >= rule.yields.len() {
                rule.floor_mix()
            } else {
                Vec::new()
            },
            room: self.nearby_room(def),
            shared: self.raid_is_shared((def, spot), &rule, None),
            reserve: self.reserve_snap((def, spot), &rule),
        }
    }

    /// Заказа больше нет и не будет: однократный выполнен (§12.260) или место
    /// вычищено до дна (§12.546). Спрашивают его обязанности (`duty_fits`) и `raid_is_idle`.
    pub(crate) fn raid_is_over(&self, def: usize, rule: &MissionRule) -> bool {
        (rule.once && self.world.resource::<Raids>().0.contains(&def))
            || (rule.regrows == 0 && self.raid_is_bare(def, rule))
    }

    /// Идти сейчас не за чем: заказа больше нет или место ещё не набралось
    /// (§12.550). Одно выражение на снимок, заявку и полевой приказ; обязанность
    /// спрашивает `raid_is_over` — пустое место оно пережидает.
    pub(super) fn raid_is_idle(&self, def: usize, rule: &MissionRule) -> bool {
        self.raid_is_over(def, rule) || self.raid_is_bare(def, rule)
    }

    /// Пусто ли единственное место заказа. У мест карты (§12.651) запас у каждого свой, а
    /// пустые с неё уходят: брать нечего — значит нет и цели.
    fn raid_is_bare(&self, def: usize, rule: &MissionRule) -> bool {
        let items = self.world.resource::<ItemRules>();
        rule.place().is_none() && self.stock_at((def, None), rule).empty(rule, items)
    }

    /// Открыт ли кандидат — то же выражение, что и в снимке (`RecruitSnap`).
    ///
    /// «Открыт» здесь значит **«его можно позвать»**, а не «его можно оплатить»:
    /// известность и доверие фракции — это ворота, а пустой склад — «пока
    /// нечем». Ровно так же делит причины и панель, пряча нанятого и запертого и
    /// оставляя остальных с причиной словом (§12.94).
    ///
    /// Нанятый в счёт не идёт **намеренно**: найм закрыл бы кандидата, и лента
    /// объявила бы новостью то, что игрок только что сделал сам.
    pub(crate) fn recruit_is_open(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<RecruitRules>().0.get(def).cloned() else {
            return false;
        };
        self.world.resource::<Fame>().0 >= rule.requires
            && self.world.resource::<Standing>().covers(&rule.needs)
    }

    /// Нанят ли кандидат — тем же вопросом, что и `hire`: спрашиваем у самого
    /// кота в мире, а не у отдельного списка нанятых.
    pub(crate) fn recruit_is_hired(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<RecruitRules>().0.get(def).cloned() else {
            return false;
        };
        let mut units = self.world.query::<&UnitId>();
        units.iter(&self.world).any(|u| u.0 == rule.id)
    }

    /// Изучена ли тема — тем же вопросом, что и `start_research`: у темы и
    /// технологии одно имя, и знает его `Techs`, а не отдельный список
    /// изученных.
    pub(crate) fn topic_is_learned(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def).cloned() else {
            return false;
        };
        self.world.resource::<Techs>().knows(&rule.id)
    }

    /// Открыта ли тема для **ленты**: предыдущие технологии на месте, образец,
    /// если он ей нужен, база хоть раз видела (§12.143), **и на карте стоит хотя
    /// бы одна лаборатория** (§12.222).
    ///
    /// Первые двое — те же, что у строки окна и у двери (§12.143): считай их
    /// лента иначе, и новость «новая тема» пришла бы нулевым тиком, когда
    /// показывать ещё нечего, — то есть разошлась бы с экраном ровно так, как
    /// запрещает инвариант 14.
    ///
    /// Третьи — **только у ленты, и это не расхождение, а разные вопросы**
    /// (§12.222). Окно отвечает «чего ждать» и потому обязано показать тему
    /// раньше постройки — иначе пропадёт единственный ответ на «зачем мне
    /// лаборатория». Лента же **предлагает действовать** (§12.120), и её строка
    /// прямо говорит «лаборатория готова к теме»: без единой лаборатории это
    /// неправда, а вместе с пятью другими новостями первой вылазки — ещё и шум.
    /// Ворота эти умеют закрываться (лабораторию сносят), и это правда о мире:
    /// «тема закрылась» лента уже умеет сказать.
    ///
    /// Изученность в счёт не идёт по тому же доводу, что и найм: тема, доведённая
    /// до конца, закрылась бы новостью о собственной победе. Обе шкалы только
    /// растут (технологии не забываются, §12.18; `Seen` не забывает предмет,
    /// §12.131), значит тема умеет открыться и не умеет закрыться — и это
    /// правда о мире, а не упущение.
    pub(crate) fn topic_is_open(&mut self, def: usize) -> bool {
        self.topic_awaits_lab(def) && self.has_lab()
    }

    /// Тема готова ко всему, кроме места: технологии, находка и учёный —
    /// первые трое ворот `topic_is_open` (§12.222). Отдельно её спрашивает
    /// сторож (§12.462): «темы есть, а лаборатории нет» — ровно этот случай.
    pub(crate) fn topic_awaits_lab(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def).cloned() else {
            return false;
        };
        if !self.world.resource::<Techs>().covers(&rule.requires) {
            return false;
        }
        let seen = self.world.resource::<Seen>();
        if !rule.specimen.iter().all(|&(item, _)| seen.saw(item)) {
            return false;
        }
        self.topic_mastered(def)
    }

    /// Дорастал ли хоть кто-то до уровней, которых ждёт тема (§12.259). Одно
    /// выражение на ленту, заявку и снимок (инвариант 14); шкала монотонная,
    /// поэтому открывшаяся тема не закрывается.
    pub(crate) fn topic_mastered(&self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def) else {
            return false;
        };
        let mastery = self.world.resource::<Mastery>();
        rule.mastered
            .iter()
            .all(|&(skill, level)| mastery.reached(skill, level))
    }

    /// Открыт ли рецепт — то же выражение, что и `unlocked` в снимке
    /// (`RecipeSnap`): технология изучена.
    ///
    /// Мастерская и склад в счёт не идут по тому же доводу, что лаборатория у
    /// темы: это «пока нечем», а не «пока нельзя» — и чинится оно стройкой,
    /// про которую окно «Склад» и так говорит красной строкой (§12.100).
    ///
    /// Закрыться рецепт не умеет: технологии не забываются (§12.18). См. шапку
    /// `NewsKind`.
    pub(crate) fn recipe_is_open(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<CraftRules>().0.get(def).cloned() else {
            return false;
        };
        self.world.resource::<Techs>().covers(&rule.requires)
    }

    /// Открыт ли тайл палитры — то же выражение, что и ворота разметки
    /// (`tech_allows`, §12.27), и то же, по которому вид решает, показывать ли
    /// кнопку (§12.126).
    ///
    /// Цена и место в счёт не идут по тому же доводу, что мастерская у рецепта:
    /// «нечем платить» — это «пока нечем», а не «пока нельзя». Закрыться тайл
    /// не умеет: технологии не забываются (§12.18). См. шапку `NewsKind`.
    pub(crate) fn tile_is_open(&mut self, def: usize) -> bool {
        if def >= self.world.resource::<TileRules>().0.len() {
            return false;
        }
        self.tech_allows(def as i16)
    }

    /// Открыт ли заказ вылазки **для ленты** — то есть виден ли он игроку в
    /// штабе. Ровно те же ворота, по которым решает `hiddenRaid` в виде: рост
    /// известности (§12.79), **есть ли у заказа цель** — кого спасать у
    /// вылазки за своим (§12.40), что тушить у зачистки (§12.199), — и **не
    /// горит ли его место** (`reachable`, §12.242, §12.324): с §12.242 заказ
    /// заражённого участка из колонки прячется, а лента об этом не знала и
    /// объявляла «открыт заказ „Логово рейдеров“», когда известность доросла
    /// до заказа, сидящего под очагом.
    ///
    /// Второе выражено одним полем (`possible`) намеренно: вопрос у обоих один
    /// — «существует ли сейчас то, за чем идут», — и оба заказа при отрицании
    /// прячутся. Разными их делает только слово в причине, и то живёт в виде.
    ///
    /// **Доверие фракции сюда не входит, и это не упущение.** Заказ, закрытый
    /// репутацией, из списка не пропадает (§12.79): он остаётся карточкой с
    /// причиной словом — «Полиция +30, у базы −40», — потому что это цель, к
    /// которой игрок идёт. Считай ленту по всем трём воротам разом, и она
    /// разойдётся с экраном в обе стороны: «Логово рейдеров» появляется в
    /// списке по одной известности **молча** (заказчик пока не жалует), а
    /// просевшая репутация объявляет «заказ больше не откликается» про
    /// карточку, которая на экране осталась, — та же ошибка, что новость про
    /// уже нанятого кота.
    ///
    /// Правило общее: **лента говорит о появлении и пропаже, а не о воротах.**
    /// Ворота называет словом сама карточка (§12.53).
    /// Первый открытый заказ, который привезёт невиданный образец (§12.263).
    /// Собираемый предмет (`collected`, §12.260) до освоения сбора (§12.261)
    /// везёт только вылазка-урок, требующая эту возможность: в добыче прочих
    /// он стоит, но без освоенного прибора не упадёт. Порядок — палитра.
    pub(crate) fn raid_bringing(&mut self, specimen: &[(usize, i32)]) -> Option<usize> {
        let on = self.abilities_active();
        let want: Vec<(usize, u64)> = {
            let seen = self.world.resource::<Seen>();
            let items = self.world.resource::<ItemRules>();
            specimen
                .iter()
                .map(|&(i, _)| i)
                .filter(|&i| !seen.saw(i))
                .map(|i| (i, items.collected(i).map_or(0, |a| 1u64 << a) & !on))
                .collect()
        };
        let raids: Vec<(Vec<usize>, u64)> = self
            .world
            .resource::<MissionRules>()
            .0
            .iter()
            .map(|m| (m.loot_items(), m.abilities))
            .collect();
        (0..raids.len()).find(|&def| {
            let (loot, asks) = &raids[def];
            want.iter()
                .any(|&(i, need)| loot.contains(&i) && asks & need == need)
                && self.raid_is_open(def)
        })
    }

    pub(crate) fn raid_is_open(&mut self, def: usize) -> bool {
        let g = self.raid_gates(def);
        g.unlocked && g.possible && g.reachable
    }

    /// Открыт ли предмет — **то же выражение, каким `syncStockWindow` решает,
    /// показывать ли строку** (§12.131): база его видела (`Seen`) или умеет
    /// сделать открытым рецептом. Второй экземпляр этого правила в JS уже есть
    /// и не может не быть (строку прячет вид), поэтому расходиться им нельзя:
    /// новость обязана называть появление строки, а не то, что за ней стоит.
    ///
    /// Умение при этом объявляет **рецепт** («теперь умеем делать …»), и второй
    /// новости о том же в тот же тик не бывает — см. `note_news`.
    pub(crate) fn item_is_open(&mut self, def: usize) -> bool {
        if self.world.resource::<Seen>().saw(def) {
            return true;
        }
        let rules = self.world.resource::<CraftRules>().0.clone();
        let techs = self.world.resource::<Techs>();
        rules
            .iter()
            .any(|r| r.gives.iter().any(|&(i, _)| i == def) && techs.covers(&r.requires))
    }

    /// Открыто ли правило игрока — **та же `opens`, какой считает ворота
    /// снимок** (§12.93, §12.202), и тот же порядок `def`, каким едут ярлыки в
    /// `meta.auto_gates`: и то и другое берётся из `AutoRules::gates`.
    ///
    /// Второй перечень трёх правил рядом с первым — это ровно то «приглашение
    /// перепутать их местами», ради которого §12.93 развела флаги по именованным
    /// полям; здесь у ленты выбора нет (`def` — число), поэтому порядок и живёт
    /// в одном месте.
    ///
    /// Закрытий не бывает: ворота — одна технология, а технологии не
    /// забываются (§12.18), — как у рецепта и у тайла.
    pub(crate) fn rule_is_open(&self, def: usize) -> bool {
        let techs = self.world.resource::<Techs>();
        self.world.resource::<AutoRules>().open_at(def, techs)
    }

    /// Видела ли база предмет — для ворот находки (`sighted`, §12.210).
    ///
    /// Личную вещь (§12.256) `note_seen` в `Seen` не пишет намеренно: она не
    /// ресурс базы, и строка «Анализатор 0» в «Ресурсах» с новостью «новый
    /// ресурс» говорили бы о том, чем база не располагает. Но ворота находки
    /// спрашивают другое — «пришло ли это на базу», — и лабораторию открывает
    /// именно анализатор Антенны (§12.434). Поэтому личная вещь считается
    /// виденной, пока её носит кот базы. Монотонность не страдает: личную вещь
    /// не снять, не сносить и не потерять (§12.256), а котов игра не теряет —
    /// пленный тоже кот базы, и вещь при нём.
    pub(super) fn sighted(&mut self, item: usize) -> bool {
        if self.world.resource::<Seen>().saw(item) {
            return true;
        }
        if !self.world.resource::<ItemRules>().personal(item) {
            return false;
        }
        self.world
            .query::<&Gear>()
            .iter(&self.world)
            .any(|gear| gear.has(item))
    }

    /// Открыта ли постройка этого тайла. **Одно выражение на все ворота**
    /// (§12.27, §12.210): его зовут разметка, маска превью, лента новостей и
    /// палитра вида, и второй экземпляр показал бы кнопку, которую фасад
    /// отклонит (инвариант 14).
    ///
    /// Ворот трое, и каждые отвечают на своё. **Технология** — «база доросла»
    /// (§12.27). **Находка** — «база эту вещь видела» (§12.210): наукой такое
    /// не выразить, потому что сама наука стоит за лабораторией. **Постройка**
    /// — «на базе уже есть то, к чему это ответ»: парта приезжает после
    /// лаборатории, которой некому работать.
    ///
    /// Ни одни из трёх не умеют закрываться обратно: технологии не забываются
    /// (§12.18), `Seen` только растёт (§12.131), а снесённая постройка… умеет,
    /// и это единственное исключение — но снос обратим тем же кликом, а
    /// закрывшийся тайл в палитре игрок прочтёт как ответ на свой же снос.
    pub(super) fn tech_allows(&mut self, tile: i16) -> bool {
        let rules = self.world.resource::<TileRules>();
        let tech_ok = match rules.tech_of(tile) {
            Some(tech) => self.world.resource::<Techs>().knows(tech),
            None => true,
        };
        if !tech_ok {
            return false;
        }
        let sighted = rules.sighted_of(tile).to_vec();
        if !sighted.iter().all(|&item| self.sighted(item)) {
            return false;
        }
        let rules = self.world.resource::<TileRules>();
        // Учёный, до которого дорос хоть кто-то (§12.257; с §12.259 так закрыта тема, а не парта): нужен тот,
        // кому есть чему учить. Шкала монотонная — плен учёного парту не уносит.
        let mastery = self.world.resource::<Mastery>();
        if !rules
            .mastered_of(tile)
            .iter()
            .all(|&(skill, level)| mastery.reached(skill, level))
        {
            return false;
        }
        // Выполненный заказ (§12.349) — журнал `Raids`, только растёт.
        if let Some(def) = rules.raided_of(tile)
            && !self.world.resource::<Raids>().0.contains(&def)
        {
            return false;
        }
        let rules = self.world.resource::<TileRules>();
        // Дошёл ли кот хоть раз до названного тайла (§12.376) — шкала `Reached`.
        if let Some(target) = rules.reached_of(tile)
            && !self.world.resource::<Reached>().has(target)
        {
            return false;
        }
        match rules.after_of(tile) {
            // «Стоял ли такой тайл хоть раз» — журнал застройки, а не текущая
            // карта (§12.220): открывшаяся ступень палитры не закрывается, как
            // не забываются технологии (§12.18) и находки. Снос лаборатории
            // ради детали иначе уносил бы парту вместе с новостью о ней.
            Some(prev) => self.tile_was_built(prev),
            None => true,
        }
    }

    /// Стоял ли на карте хоть раз такой тайл (§12.210, §12.220).
    ///
    /// Не то же, что `GoalTest::Tile`: цель меряет мир **сейчас** (её можно
    /// потерять сносом), ворота палитры — память мира о случившемся.
    fn tile_was_built(&self, tile: i16) -> bool {
        self.world.resource::<BaseMap>().was_erected(tile)
    }

    /// Открыта ли автоматика — по правилу на каждое: `(сбыт, производство,
    /// вылазки, учёба, уборка)`, §12.93, §12.314, §12.401.
    ///
    /// Одно место на снимок и на тесты: снапшот на хосте не собрать, а три
    /// почти одинаковых флага рядом — приглашение перепутать их местами, и
    /// заметить это можно было бы только по молча не работающей строке.
    pub(crate) fn auto_gates_open(&self) -> (bool, bool, bool, bool, bool) {
        let gates = self.world.resource::<AutoRules>();
        let techs = self.world.resource::<Techs>();
        (
            gates.sales_open(techs),
            gates.crafting_open(techs),
            gates.raids_open(techs),
            gates.study_open(techs),
            gates.tidy_open(techs),
        )
    }

    /// Убирают ли коты сами прямо сейчас — тумблер и ворота (§12.401).
    pub(crate) fn tidies(&self) -> bool {
        self.world.resource::<AutoRules>().tidies(
            self.world.resource::<AutoTidy>(),
            self.world.resource::<Techs>(),
        )
    }

    /// Открыт ли объект-штамп (§12.160, §12.258): одно выражение на постановку и
    /// на палитру (`structures_open` в снимке).
    ///
    /// Ворота у объекта **двое**: своя технология и ворота каждого тайла
    /// штампа. Первая — то, ради чего лаборатория на три места вообще стоит в
    /// дереве науки; вторые — чтобы штамп не протащил в мир закрытый тайл в
    /// обход §12.27, и ими же парта ждёт темы «Наставничество» (§12.259).
    pub(crate) fn structure_is_open(&mut self, def: usize) -> bool {
        let Some(rule) = self.world.resource::<StructureRules>().0.get(def).cloned() else {
            return false;
        };
        // Штамп стартовой застройки (§12.418) не строится вовсе: пыльный стол
        // чинят картой, а новые столы ставят обычным местом брифинга.
        if rule.internal {
            return false;
        }
        if !rule.tech.is_empty() && !self.world.resource::<Techs>().knows(&rule.tech) {
            return false;
        }
        rule.cells
            .iter()
            .flatten()
            .flatten()
            .all(|&t| self.tech_allows(t))
    }

    /// Разбирали ли завал хоть раз (§12.449) — то, что едет в снимок.
    pub(crate) fn rubble_met(&self) -> bool {
        self.world.resource::<RubbleMet>().0
    }

    pub(crate) fn home_met(&self) -> bool {
        let id = &self.outskirts.raided;
        if id.is_empty() {
            return true;
        }
        self.missions
            .iter()
            .position(|m| &m.id == id)
            .is_none_or(|def| self.world.resource::<Raids>().0.contains(&def))
    }

    /// Выход открыт (§12.367): хоть один кот на базе может дойти до шлюза —
    /// тем же `nearest_exit`, каким заявка без стола выбирает дверь.
    pub(crate) fn exit_open(&mut self) -> bool {
        let cats: Vec<(i32, i32)> = {
            let mut q = self
                .world
                .query_filtered::<&Position, (With<UnitId>, Without<Away>)>();
            q.iter(&self.world).map(|p| (p.x, p.y)).collect()
        };
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        cats.into_iter()
            .any(|at| nearest_exit(map, tiles, at).is_some())
    }
}
