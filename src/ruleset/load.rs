//! Чтение рулсета: разбор текста, прокладка дорог и сверка записей между собой.

use super::{ActionDef, ActionLookDef, ActionScaleDef, Effect, Ruleset, TargetDef, laid_ticks};
use crate::components::Scale;
use crate::ground::{Ground, PLAIN, PLAIN_STEP};
use crate::hex::hex_adjacent;
use std::collections::BTreeMap;

impl Ruleset {
    /// Разобрать текст рулсета и сверить записи между собой. Одно чтение на мир и на
    /// проверку аддона (§12.639).
    ///
    /// Дорогу участка считают гексы (§12.491), а заказ на участке берёт её у участка
    /// (§12.292): прокладываем здесь, до того, как заказ прочтут правила и палитра
    /// `meta`, — иначе вид и ядро увидели бы разные числа.
    pub(crate) fn read(yaml: &str) -> Result<Ruleset, String> {
        let mut rs: Ruleset =
            serde_yaml::from_str(yaml).map_err(|e| format!("ruleset parse error: {e}"))?;
        (rs.check_orders()).map_err(|e| format!("ruleset missions: {e}"))?;
        (rs.check_meters()).map_err(|e| format!("ruleset meters: {e}"))?;
        (rs.check_actions()).map_err(|e| format!("ruleset actions: {e}"))?;
        (rs.pace.check()).map_err(|e| format!("ruleset pace: {e}"))?;
        rs.lay_roads().map_err(|e| format!("ruleset roads: {e}"))?;
        Ok(rs)
    }

    /// Цена гексов карты (§12.602): по дорогам участков (`at` и `road`) —
    /// `outskirts.road`, прочие обычные.
    pub(crate) fn ground(&self) -> Ground {
        let cost = match self.outskirts.road {
            0 => PLAIN,
            cost => cost,
        };
        let roads = self.sites.iter().filter(|s| !s.road.is_empty());
        Ground::new(
            self.outskirts.home,
            roads
                .flat_map(|s| std::iter::once(s.at).chain(s.road.iter().copied()))
                .map(|hex| (hex, cost)),
        )
    }

    /// Проложить дороги по гексам (§12.491) и отдать их заказам на участках.
    ///
    /// Путь участка — самый быстрый по гексам от базы до `at` (`Ground::route`) и
    /// дальше `road`, клетка за клеткой, обычным шагом: там ведут караван. Домой —
    /// самый быстрый от его конца (§12.601, §12.602). `outskirts.pace` — тиков на
    /// обычный шаг.
    /// Дорога **выводится** из клеток, а не пишется числом: второго источника
    /// правды о расстоянии, который сторож §12.292 держал в согласии с картой,
    /// больше нет. Разрыв в `road` (соседняя запись не сосед) — ошибка
    /// контента, а не короткая дорога.
    ///
    /// Заказ на участке берёт дорогу у участка (§12.292): своя у такого заказа
    /// перезаписывается, а не складывается; не писать её велит сторож.
    pub(crate) fn lay_roads(&mut self) -> Result<(), String> {
        let ground = self.ground();
        let home = self.outskirts.home;
        let pace = self.outskirts.pace;
        for s in &mut self.sites {
            let mut route = ground.route(home, s.at);
            for &cell in &s.road {
                let last = *route.last().expect("в пути есть хотя бы база");
                if !hex_adjacent(last, cell) {
                    return Err(format!(
                        "участок «{}»: дорога рвётся между {last:?} и {cell:?}",
                        s.id
                    ));
                }
                route.push(cell);
            }
            let end = *route.last().expect("в пути есть хотя бы база");
            let led = s.road.len() as i32 * PLAIN_STEP;
            s.legs = (
                pace * (ground.dist(home, s.at) + led),
                pace * ground.dist(end, home),
            );
            s.travel = laid_ticks(s.legs);
            s.route = route;
        }
        for m in &mut self.missions {
            if let Some(site) = self.sites.iter().find(|s| s.id == m.target.site())
                && site.travel > 0
            {
                m.travel = site.travel;
                m.legs = Some(site.legs);
            }
        }
        Ok(())
    }

    /// Шкалы собраны без противоречий (§12.634): имена на месте, а просевшую есть чем
    /// восполнить.
    pub(crate) fn check_meters(&self) -> Result<(), String> {
        let named = |who: &str, set: &BTreeMap<String, i32>| {
            for (id, n) in set {
                if !self.meters.iter().any(|m| m.id == *id) {
                    return Err(format!("{who}: шкалы «{id}» нет"));
                }
                if *n <= 0 {
                    return Err(format!("{who}: «{id}» должно быть больше нуля"));
                }
            }
            Ok(())
        };
        for t in &self.tiles {
            named(&format!("тайл «{}»", t.id), &t.fills)?;
        }
        for m in &self.missions {
            named(&format!("заказ «{}»", m.id), &m.spends)?;
        }
        for m in &self.meters {
            // Имена общих шкал заняты: иначе `scales` действия указывал бы на обе.
            if ["energy", "food", "health"].contains(&m.id.as_str()) {
                return Err(format!("шкала «{}»: имя занято самой игрой", m.id));
            }
            let fail = |why: &str| Err(format!("шкала «{}»: {why}", m.id));
            if m.max <= 0 || m.low < 0 || m.low > m.max {
                return fail("нужно 0 ≤ low ≤ max и max больше нуля");
            }
            let ticks = [m.tick.work, m.tick.walk, m.tick.idle, m.tick.sleep];
            let cost = (self.missions.iter())
                .filter_map(|x| x.spends.get(&m.id))
                .max();
            let falls = cost.is_some() || ticks.iter().any(|&n| n < 0);
            let filled = self.tiles.iter().any(|t| t.fills.contains_key(&m.id));
            // Действие восполняет её с уровня `start`, а не `low`.
            let starts = (self.actions.iter())
                .filter_map(|a| a.scales.get(&m.id).filter(|s| s.tick > 0))
                .map(|s| s.start)
                .max();
            let from = starts.map(|s| s + 1).max(filled.then_some(m.low));
            let filled = from.is_some();
            if falls && !filled && ticks.iter().all(|&n| n <= 0) {
                return fail("тратится, а восполнить нечем");
            }
            // Кот между `low` и ценой не пошёл бы ни на заказ, ни восполнять.
            if from.is_some_and(|low| cost.is_some_and(|&n| n > low)) {
                return fail(
                    "заказ дороже уровня, с которого идут восполнять: кот застрял бы между ними",
                );
            }
            if cost.is_some_and(|&n| n > m.max) {
                return fail("заказ стоит больше полной шкалы");
            }
        }
        Ok(())
    }

    /// Шкала по имени и её полный уровень (§12.640). Выключенной (`max: 0`) нет.
    pub(crate) fn scale(&self, id: &str) -> Option<(Scale, i32)> {
        let (scale, max) = match id {
            "energy" => (Scale::Energy, self.energy.max),
            "food" => (Scale::Food, self.food.max),
            "health" => (Scale::Health, self.health.max),
            _ => {
                let i = self.meters.iter().position(|m| m.id == id)?;
                (Scale::Meter(i), self.meters[i].max)
            }
        };
        (max > 0).then_some((scale, max))
    }

    /// Все действия на месте: сперва по одному на каждый `fills` тайла, потом `actions:`.
    /// `fills` — короткая запись действия, второй механики за ней нет.
    pub(crate) fn all_actions(&self) -> Vec<ActionDef> {
        let mut out = Vec::new();
        for t in &self.tiles {
            for m in &self.meters {
                let Some(&tick) = t.fills.get(&m.id) else {
                    continue;
                };
                let name = if m.label.is_empty() { &m.id } else { &m.label };
                let step = ActionScaleDef {
                    tick,
                    start: m.low - 1,
                    stop: None,
                };
                out.push(ActionDef {
                    id: format!("{}_{}", t.id, m.id),
                    label: name.clone(),
                    tile: t.id.clone(),
                    onto: false,
                    scales: BTreeMap::from([(m.id.clone(), step)]),
                    look: ActionLookDef {
                        going: m.look.going.clone(),
                        doing: m.look.filling.clone(),
                    }
                    .or(
                        format!("идёт восполнить: {name}"),
                        format!("восполняет: {name}"),
                    ),
                });
            }
        }
        out.extend(self.actions.iter().map(|a| {
            let name = if a.label.is_empty() { &a.id } else { &a.label };
            ActionDef {
                look: (a.look.clone()).or(format!("идёт: {name}"), name.clone()),
                ..a.clone()
            }
        }));
        out
    }

    /// Действия собраны без противоречий (§12.640): место и шкалы есть, а пороги не
    /// гоняют кота туда-сюда и не доводят его до лазарета.
    pub(crate) fn check_actions(&self) -> Result<(), String> {
        for a in &self.actions {
            let fail = |why: String| Err(format!("действие «{}»: {why}", a.id));
            let Some(tile) = self.tiles.iter().find(|t| t.id == a.tile) else {
                return fail(format!("тайла «{}» нет", a.tile));
            };
            if a.onto && tile.solid {
                return fail(format!("на «{}» не встать, а сказано `onto`", tile.id));
            }
            if !a.scales.values().any(|s| s.tick > 0) {
                return fail("ничего не восполняет, и встать с места было бы незачем".into());
            }
            for (id, s) in &a.scales {
                let Some((scale, max)) = self.scale(id) else {
                    return fail(format!("шкалы «{id}» нет"));
                };
                let stop = s.stop.unwrap_or(if s.tick > 0 { max } else { -1 });
                let good = match s.tick {
                    0 => return fail(format!("«{id}»: `tick` не бывает нулём")),
                    1.. => 0 <= s.start && s.start < stop && stop <= max,
                    _ => 0 <= stop && stop < s.start && s.start <= max,
                };
                if !good {
                    return fail(format!(
                        "«{id}»: восполняют от `start` вверх до `stop`, тратят от `start` \
                         вниз до `stop`, и всё — в пределах 0…{max}"
                    ));
                }
                if scale == Scale::Health && s.tick < 0 && stop + s.tick < self.health.hurt {
                    return fail(format!(
                        "«health»: `stop` слишком низко, кот довёл бы себя до раны \
                         (порог {})",
                        self.health.hurt
                    ));
                }
            }
        }
        for d in &self.drifts {
            if self.scale(&d.scale).is_none() {
                return Err(format!("ход «{}»: шкалы «{}» нет", d.id, d.scale));
            }
        }
        Ok(())
    }

    /// Заказы собраны без противоречий (§12.632): цель существует, а последствие ей
    /// подходит. Ошибка контента обязана быть слышна: молча пропавшая цель сделала бы
    /// заказ вечно открытым.
    pub(crate) fn check_orders(&self) -> Result<(), String> {
        for m in &self.missions {
            let fail = |why: String| Err(format!("заказ «{}»: {why}", m.id));
            let (known, id) = match &m.target {
                TargetDef::Site(id) => (self.sites.iter().any(|x| x.id == *id), id.as_str()),
                TargetDef::Place(id) => (self.places.iter().any(|x| x.id == *id), id.as_str()),
                TargetDef::Blight(Some(id)) => {
                    (self.blights.iter().any(|x| x.id == *id), id.as_str())
                }
                TargetDef::None
                | TargetDef::Blight(None)
                | TargetDef::Entrance
                | TargetDef::Captive
                | TargetDef::Base => (true, ""),
            };
            if !known {
                return fail(format!("цели «{id}» нет"));
            }
            let does = |e| m.effects.contains(&e);
            let clearable = matches!(
                m.target,
                TargetDef::Place(_) | TargetDef::Blight(_) | TargetDef::Entrance
            );
            if does(Effect::Clear) && !clearable {
                return fail("`clear` снимать нечего".into());
            }
            // Счёт места карты (§12.651) лежит у самого места, а набирают заново по заказам.
            if m.regrows > 0 && matches!(m.target, TargetDef::Place(_)) {
                return fail("`regrows` у места на карте не бывает: пустое с неё уходит".into());
            }
            // Ноша по порядку (§12.662) — на заказ, где добычу отдают разом.
            if !m.packs.is_empty() {
                if m.reserve > 0 || m.partial {
                    return fail("`packs` не сочетается с `reserve` и `partial`".into());
                }
                let ranks = (self.places.iter())
                    .filter(|p| p.id == m.target.place())
                    .flat_map(|p| p.ranks.iter().map(|r| &r.loot));
                let lost = (std::iter::once(&m.loot).chain(ranks))
                    .flat_map(|loot| loot.keys())
                    .find(|id| !m.packs.contains(id));
                if let Some(id) = lost {
                    return fail(format!("`packs` не называет «{id}» из добычи"));
                }
            }
            // Плен обратим всегда (§12.40): за своим ходят, чтобы вернуть, и второго
            // пленного там не оставляют.
            if m.target == TargetDef::Captive && (!does(Effect::Free) || does(Effect::Capture)) {
                return fail("за своим идут с `free` и без `capture`".into());
            }
        }
        // Остаток взятого места (§12.662) считают от той же добычи, что была на нём.
        for p in self.places.iter().filter(|p| !p.leaves.is_empty()) {
            let same = self
                .places
                .iter()
                .find(|k| k.id == p.leaves)
                .is_some_and(|k| {
                    k.ranks.len() == p.ranks.len()
                        && k.ranks.iter().zip(&p.ranks).all(|(a, b)| a.loot == b.loot)
                });
            let taken =
                (self.missions.iter()).any(|m| m.target.place() == p.leaves && m.reserve == 1);
            if !same || !taken {
                return Err(format!(
                    "место «{}»: у `leaves` нужны те же ступени и добыча и заказ с `reserve: 1`",
                    p.id
                ));
            }
        }
        // Очаг умеет только расти (§12.633): порода, которую нечем снять, отнимала бы
        // карту навсегда, а доползшая до базы — ещё и выход наружу.
        let clears = |aim: &dyn Fn(&TargetDef) -> bool| {
            (self.missions.iter()).any(|m| aim(&m.target) && m.effects.contains(&Effect::Clear))
        };
        for b in &self.blights {
            let cure = |t: &TargetDef| match t {
                TargetDef::Blight(id) => id.as_ref().is_none_or(|id| *id == b.id),
                _ => false,
            };
            if !clears(&cure) {
                return Err(format!("очаг «{}» нечем выжечь", b.id));
            }
            if b.spreads && !clears(&|t| *t == TargetDef::Entrance) {
                return Err(format!("очаг «{}» зарастит вход, а расчистить нечем", b.id));
            }
        }
        Ok(())
    }
}
