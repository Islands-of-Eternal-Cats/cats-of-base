//! Наука: лаборатории, учёные, заявка на тему.

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::save::note;
use crate::skills::{SKILL_SCIENCE, level_of};
use bevy_ecs::prelude::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Сущность темы по индексу записи; `None` — эту тему сейчас не изучают.
    ///
    /// Спрашивают **по `def`**, а не «идёт ли хоть какая-то тема» (§12.132):
    /// тем теперь столько, сколько лабораторий. Ключ при этом однозначен, в
    /// отличие от заказа: двух тем на один `def` не бывает никогда — тема
    /// одноразова и необратима (§12.18), и `cancel_research` поэтому осталась
    /// адресуемой темой, а не клеткой.
    fn topic_of(&mut self, def: usize) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Research)>();
        q.iter(&self.world)
            .find(|(_, t)| t.def == def)
            .map(|(e, _)| e)
    }

    /// Есть ли на базе клетка лаборатории — без неё работать негде.
    pub(super) fn has_lab(&mut self) -> bool {
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        (0..map.height)
            .flat_map(|y| (0..map.width).map(move |x| (x, y)))
            .any(|(x, y)| rules.is_lab(map.tile_at(x, y)))
    }

    /// Есть ли на базе кот с таким уровнем «Науки» — это допуск, а не скорость
    /// (§12.18): без него тему не возьмёт никто и никогда.
    pub(super) fn has_scientist(&mut self, level: i32) -> bool {
        self.count_scientists(level, false) > 0
    }

    /// То же, но **только среди тех, кто на базе** (§12.135): ушедший в поле не
    /// возьмётся за тему, и `assign_research` его не видит (`Without<Away>`).
    ///
    /// Два вопроса, а не один: «есть ли у базы такой кот» решает заявку —
    /// отказывать из-за того, что учёный сейчас в поле, значило бы отменять
    /// решение игрока по временной причине, — а «есть ли он **сейчас**»
    /// объясняет, почему заведённая тема стоит. Второе без первого читается как
    /// «допуска нет», хотя он есть.
    pub(crate) fn has_scientist_home(&mut self, level: i32) -> bool {
        self.count_scientists(level, true) > 0
    }

    fn count_scientists(&mut self, level: i32, home_only: bool) -> usize {
        let Some(science) = self.world.resource::<SkillRules>().index_of(SKILL_SCIENCE) else {
            // Домена нет вовсе — тему без допуска возьмёт кто угодно, а с
            // допуском не возьмёт никто.
            return match level <= 0 {
                true => 1,
                false => 0,
            };
        };
        let mut q = self
            .world
            .query_filtered::<(Option<&Skills>, Option<&Away>), With<UnitId>>();
        let rules = self.world.resource::<SkillRules>();
        q.iter(&self.world)
            .filter(|(_, away)| !(home_only && away.is_some()))
            .filter(|(skills, _)| level_of(rules, *skills, science) >= level)
            .count()
    }

    /// Свободная ячейка лаборатории под новую тему — первая по обходу карты.
    ///
    /// Близнец `free_shop_cell` (§12.132): с §12.132 тема, как заказ и сделка,
    /// живёт **в ячейке** и держит её до последнего очка работы. Считает это
    /// одно место на фасад и снимок — `research::free_lab`; правила-порога у
    /// науки нет, так что третьего зова не появится.
    pub(super) fn free_lab_cell(&mut self) -> Option<(i32, i32)> {
        let taken: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Research>();
            q.iter(&self.world).map(|t| t.cell).collect()
        };
        let owners = self.owners();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        crate::research::free_lab(map, rules, &owners, &taken)
    }

    /// Взяться за тему `def` (индекс в палитре из `map_meta`).
    ///
    /// **Тема — разметка работы, а исполнителя берёт симуляция** (§12.16): игрок
    /// решает, что изучать, а сядет за это ближайший кот, которому хватает
    /// «Науки». Уровень — допуск (§12.18), а не скорость: без него не медленнее,
    /// а никак.
    ///
    /// Платят **образцами со склада**, разом при заявке, — как за найм (§12.24):
    /// работа котов начнётся потом, а решение принято сейчас.
    ///
    /// **У темы-вскрытия плата другая** (§12.133): вместо `cost` у неё
    /// `specimen`, и это не плата, а материал — коты везут его в лабораторию
    /// ногами, как на станок (§12.102). Ворот у него **двое** (§12.139): шкала
    /// `Seen` («предмет хоть раз побывал на базе», §12.131) открывает саму тему,
    /// а склад — заявку. Списания при этом нет: образец приезжает подвозом.
    ///
    /// Одного `Seen`, как было до §12.139, мало: база, чьи коты разобрали по
    /// себе все привезённые комбинезоны, заводила тему, которая **не ждёт
    /// образец, а стоит намертво**, — и держала при этом ячейку лаборатории и
    /// учёного. «Ждёт материал» законно у заказа (§12.30), потому что материал
    /// на базе есть; надетое же со склада не вернётся никогда.
    ///
    /// Тема одна за раз: на POC второй некого посадить, а очередь тем — механика,
    /// которую не на чем проверить. Вернёт false, если темы нет, она уже изучена
    /// или идёт, не хватает предыдущих технологий, образец ещё не попадался
    /// базе, на базе нет лаборатории, некому взяться или на складе нечем
    /// заплатить.
    pub fn start_research(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("research {def}"));
        let Some(rule) = self.world.resource::<ResearchRules>().0.get(def).cloned() else {
            return false;
        };
        if self.topic_of(def).is_some() {
            return false;
        }
        let techs = self.world.resource::<Techs>();
        // Уже изученное не изучают снова, а без предыдущих технологий темы
        // просто не существует — это дерево из §4.3.
        if techs.knows(&rule.id) || !techs.covers(&rule.requires) {
            return false;
        }
        // Образец база должна была **повидать** (§12.131, §12.133) — это ворота
        // самой темы: невиданное не вскрывают, и в реестре такая тема стоит
        // витриной (§12.137).
        {
            let seen = self.world.resource::<Seen>();
            if !rule.specimen.iter().all(|&(item, _)| seen.saw(item)) {
                return false;
            }
        }
        // Учёный, до которого база должна была дорасти (§12.259): без него
        // тема стоит витриной, как невиданный образец.
        if !self.topic_mastered(def) {
            return false;
        }
        // …а лежать он обязан **на складе прямо сейчас** (§12.139): везут его
        // ногами и берут со складской кучи (§12.130), поэтому тема, заведённая
        // над надетыми по котам комбинезонами, не ждёт образец, а стоит
        // намертво — держа ячейку лаборатории и учёного. Спрашиваем тем же
        // выражением, что и плату (`storage_covers`): списания тут нет,
        // материал приедет подвозом, но обещать работу без материала нельзя.
        if !self.storage_covers(&rule.specimen) {
            return false;
        }
        // Свободная ячейка лаборатории (§12.132) — не «есть ли лаборатория
        // вообще»: тем теперь идёт столько, сколько комнат, и вторая тема при
        // одной комнате отклоняется, а не встаёт в очередь.
        let Some(cell) = self.free_lab_cell() else {
            return false;
        };
        // Некому взяться — отказываем **до** оплаты: тема, за которую заплачено
        // образцами и которую никто не возьмёт, читается как потерянный ресурс,
        // а не как «подождите, пока кто-нибудь доучится».
        if !self.has_scientist(rule.level) {
            return false;
        }
        if !self.spend_from_storage(&rule.cost) {
            return false;
        }
        self.world.spawn(Research {
            def,
            progress: 0,
            assignees: Vec::new(),
            cell,
            delivered: Vec::new(),
        });
        true
    }

    /// Бросить тему `def` и освободить исполнителя.
    ///
    /// Адресуется **темой, а не клеткой** (§12.132), в отличие от заказа
    /// (§12.96): двух тем на один `def` не бывает никогда, потому что тема
    /// одноразова и необратима (§12.18), — значит ключ однозначен, и заводить
    /// второй незачем.
    ///
    /// Плата (`cost`) при этом **не возвращается**: образцы уже разобрали на
    /// опыты — та же цена поспешной разметки, что и у отменённого чертежа.
    /// А вот **завезённый образец** (`specimen`, §12.133) роняется кучей на
    /// клетку: он ещё лежит в лаборатории целым, и материал не горит никогда
    /// (инвариант 8). Вернёт false, если такой темы не изучают.
    pub fn cancel_research(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("cancel_research {def}"));
        let Some(topic_e) = self.topic_of(def) else {
            return false;
        };
        // Тема бросается целиком, значит расходятся **все** её учёные (§12.163).
        let crew: Vec<Entity> = self
            .world
            .get::<Research>(topic_e)
            .map(|t| t.assignees.clone())
            .unwrap_or_default();
        for cat_e in crew {
            self.world
                .entity_mut(cat_e)
                .remove::<(Researching, Path, Stride)>();
        }
        // Завезённый образец возвращается кучей на клетку лаборатории (§12.133,
        // §12.31) — дословно как материал со снятого заказа. Плата (`cost`) при
        // этом не возвращается: её разобрали на опыты. Разница ровно та же, что
        // между платой и материалом у мастерской (§12.102).
        let spill = self
            .world
            .get::<Research>(topic_e)
            .map(|t| (t.cell, t.delivered.clone()))
            .unwrap_or_default();
        self.world.entity_mut(topic_e).despawn();
        for (item, count) in spill.1 {
            if count > 0 {
                self.drop_stack(
                    spill.0.0,
                    spill.0.1,
                    item,
                    count,
                    Some(Place::Held(topic_e)),
                );
            }
        }
        true
    }
}
