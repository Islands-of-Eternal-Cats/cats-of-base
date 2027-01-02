//! Пролог партии и автопилот «обжитой базы» (§12.501, §12.503).
//!
//! **Пролог** — от первого тика до выполнения заказа `prologue.until` рулсета
//! (боевой — «Исследовать местность вокруг шлюза») и возвращения отряда. С его конца идут
//! часы испытания: срок цели (`before`) — длительность от этого тика
//! (`goals::last_tick`). Конец ставит наблюдатель `Sim::note_prologue` после
//! цепочки, как ленту новостей, и ставит один раз (`PrologueEnd`).
//!
//! **Автопилот** (`Sim::settle_step`) проходит пролог за игрока, когда тот
//! выбрал в меню старт «с обжитой базы». Второй карты нет и быть не должно:
//! обжитая база **выводится** из карты пролога прогоном обычной цепочки, а
//! автопилот отдаёт те же команды, что кнопки игрока, — разметить завал на
//! разбор, обследовать и починить руину. Команды он формулирует **намерениями,
//! а не координатами**: перебирает всё, что на карте завал или руина. Правка
//! карты, нового контента или порядка находок поэтому до автопилота доходит
//! сама, а всё побочное состояние (`Seen`, `RubbleMet`, журнал застройки, опыт
//! кота, журнал вылазок) складывается теми же системами, что у живого игрока.
//!
//! Вылазка у автопилота одна — **сам заказ конца пролога**: как только он
//! открыт, автопилот отправляет на него свободных котов той же дорогой, что
//! «Отправить» у свободных в штабе (`launch_at`, без стола). Прочие вылазки
//! уходят сами (`auto`, «Осмотреть вход») или остаются игроку. Ничего из
//! палитры автопилот не строит, а чинит только то, на что у базы есть материал
//! и что база видела (`fix_why` пуст — те же ворота, что у кнопки «Починить»):
//! пыльный стол встаёт, когда карта с вылазки конца пролога доехала до базы.

use crate::components::*;
use crate::sim::Sim;

/// Как часто автопилот пересматривает карту, в тиках. Чаще незачем: работа над
/// клеткой длится десятки тиков, а размеченное повторно не размечается.
const SETTLE_EVERY: u64 = 10;

/// Потолок прогона в тиках (§12.501). Сторож
/// `the_shipped_ruleset_settles_by_autopilot` держит боевой пролог далеко
/// ниже; потолок — страховка от карты, на которой автопилот застрял (руина за
/// непроходимым), чтобы новая партия не висела вечно.
pub(crate) const SETTLE_LIMIT: u64 = 40_000;

impl Sim {
    /// С какого тика идут часы партии (§12.501); `None` — пролог не кончился.
    pub(crate) fn clock_start(&self) -> Option<u64> {
        clock_start(
            self.world.resource::<PrologueRules>(),
            self.world.resource::<PrologueEnd>(),
        )
    }

    /// Кончился ли пролог (§12.501): заказ `prologue.until` выполнен **и кот
    /// вернулся** — вылазки по нему больше нет. Одно выражение на наблюдатель и
    /// автопилот. Пролога нет — кончился сразу.
    pub(crate) fn prologue_done(&mut self) -> bool {
        let Some(def) = self.world.resource::<PrologueRules>().0 else {
            return true;
        };
        if !self.world.resource::<Raids>().0.contains(&def) {
            return false;
        }
        let mut q = self.world.query::<&Mission>();
        !q.iter(&self.world).any(|m| m.def == def)
    }

    /// Наблюдатель конца пролога (§12.501): ставит `PrologueEnd` один раз — на
    /// тике, когда `prologue_done` стал истиной. С этого тика идут часы.
    pub(crate) fn note_prologue(&mut self) {
        if self.world.resource::<PrologueEnd>().0.is_some()
            || self.world.resource::<PrologueRules>().0.is_none()
        {
            return;
        }
        if self.prologue_done() {
            let tick = self.world.resource::<SimTime>().tick;
            self.world.resource_mut::<PrologueEnd>().0 = Some(tick);
        }
    }

    /// Тик конца пролога (§12.501) — то, что едет в снимок.
    pub(crate) fn prologue_end(&self) -> Option<u64> {
        self.world.resource::<PrologueEnd>().0
    }

    /// Отдать автопилоту ещё `ticks` тиков (§12.501). `true` — база обжита и
    /// отдана игроку: пролог кончился, а размечать и доделывать больше нечего.
    /// Воркер зовёт её порциями, чтобы между ними показать полоску.
    ///
    /// На передаче `PrologueEnd` переписывается тиком передачи: часы испытания
    /// идут с момента, когда база в руках игрока, а не с тика внутри прогона,
    /// которого игрок не видел.
    pub(crate) fn settle_ticks(&mut self, ticks: u32) -> bool {
        for _ in 0..ticks {
            let tick = self.world.resource::<SimTime>().tick;
            if tick.is_multiple_of(SETTLE_EVERY) {
                let issued = self.settle_orders();
                if (!issued && self.settled()) || tick >= SETTLE_LIMIT {
                    self.world.resource_mut::<PrologueEnd>().0 = Some(tick);
                    return true;
                }
            }
            self.tick();
        }
        false
    }

    /// Обжита ли база (§12.501): пролог кончился и ни одного чертежа не висит.
    /// Новых команд автопилот при этом уже не отдал (`settle_orders`).
    fn settled(&mut self) -> bool {
        if !self.prologue_done() {
            return false;
        }
        let mut q = self.world.query::<&Blueprint>();
        q.iter(&self.world).next().is_none()
    }

    /// Команды автопилота на этот тик (§12.501): весь неразмеченный завал — на
    /// разбор, каждая руина, которую сейчас можно обследовать или починить, —
    /// в работу. Те же дороги, что у игрока: `add_blueprint(.., -1)` у
    /// инструмента «Расчистить» и `fix_blueprint` у кнопки панели клетки,
    /// ворота — `fix_why` (кнопки нет или она погашена — автопилот тоже ждёт).
    /// `true` — что-то разметил или отправил.
    fn settle_orders(&mut self) -> bool {
        let (w, h) = (self.width, self.height);
        let mut issued = false;
        let rubble = self.rubble_mask();
        for y in 0..h {
            for x in 0..w {
                if rubble[(y * w + x) as usize] == 1 {
                    issued |= self.add_blueprint(x, y, -1);
                }
            }
        }
        for y in 0..h {
            for x in 0..w {
                if self.fix_target(x, y).is_none() || self.blueprint_at(x, y).is_some() {
                    continue;
                }
                if self.fix_why(x, y).is_empty() {
                    issued |= self.fix_blueprint(x, y).is_some();
                }
            }
        }
        issued | self.settle_outing()
    }

    /// Отправить заказ конца пролога, если он открыт и ещё не сделан (§12.501).
    /// Состав — свободные коты на базе, кроме специалистов (как у
    /// `run_auto_outings`), не больше предела заказа; не ушли все разом —
    /// пробует по одному. Ворота — у `launch_at`: закрытый заказ не уходит.
    pub(crate) fn settle_outing(&mut self) -> bool {
        let Some(def) = self.world.resource::<PrologueRules>().0 else {
            return false;
        };
        if self.world.resource::<Raids>().0.contains(&def) || self.mission_of(def).is_some() {
            return false;
        }
        let max = self.world.resource::<MissionRules>().0[def].squad_max;
        let mut hands: Vec<String> = self
            .loose_cats()
            .into_iter()
            .filter(|id| {
                self.unit_on_base(id)
                    .is_some_and(|e| !self.is_specialist(e))
            })
            .collect();
        hands.truncate(max);
        if hands.len() > 1 && self.launch_at(def, hands.clone(), None, None, true) {
            return true;
        }
        hands
            .into_iter()
            .any(|cat| self.launch_at(def, vec![cat], None, None, true))
    }
}
