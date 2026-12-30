//! Связь: дежурные, подхват, приписка радиста (§12.468, §12.515).

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::path::Reach;
use crate::relay::road_boost;
use crate::save::note;
use crate::skills::{SKILL_RELAY, level_of};
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Во сколько процентов ускорит дорогу радист этого отряда, когда сядет
    /// (§12.278, §12.285): тот же `duty_gain` и `road_boost`, что в поле. Сидит
    /// он уже — по своей рации; ещё нет — по лучшей на базе: какую он займёт,
    /// решит дорога, а обещать меньше, чем рация даст, незачем.
    pub(crate) fn operator_boost_at(&mut self, x: i32, y: i32) -> i32 {
        let (x, y) = self.alias(x, y);
        // Своего радиста нет — того дежурного, кого позовёт сбор (§12.468).
        if !self.has_operator((x, y)) {
            let Some(e) = self.on_call_pick() else {
                return 0;
            };
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let skills = self.world.resource::<SkillRules>();
            let sk = self.world.get::<Skills>(e);
            return road_boost(
                crate::relay::relay_cells(map, tiles)
                    .map(|r| crate::relay::duty_gain(tiles, map, skills, sk, r))
                    .max()
                    .unwrap_or(0),
            );
        }
        let mut q = self
            .world
            .query::<(&Posted, Option<&OnDuty>, Option<&Skills>, Option<&Away>)>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let skills = self.world.resource::<SkillRules>();
        let radios: Vec<(i32, i32)> = crate::relay::relay_cells(map, tiles).collect();
        let gain: i32 = q
            .iter(&self.world)
            .filter(|(p, _, _, away)| p.spot == (x, y) && away.is_none())
            .map(|(_, duty, sk, _)| match duty {
                // Сидит за рацией — по ней; за столом брифинга (§12.286) или ещё
                // не сел — по лучшей на базе.
                Some(d) if tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)) => {
                    crate::relay::duty_gain(tiles, map, skills, sk, d.spot)
                }
                _ => radios
                    .iter()
                    .map(|&r| crate::relay::duty_gain(tiles, map, skills, sk, r))
                    .max()
                    .unwrap_or(0),
            })
            .sum();
        road_boost(gain)
    }

    /// Дежурный ли кот связист (§12.468): умеет «Связь», не выбрал игрок ему
    /// другую специализацию (§12.475: «без специализации» или «учёный»), не
    /// боец отряда и не привязанный радист. Одолженный — по-прежнему дежурный.
    /// Одно выражение на зов и на снимок.
    pub(crate) fn on_call(&self, cat: Entity) -> bool {
        crate::relay::may_operate(
            self.world.resource::<SkillRules>(),
            self.world.get::<Skills>(cat),
        ) && self
            .world
            .get::<Role>(cat)
            .is_none_or(|r| r.0 == Spec::Radio)
            && self.world.get::<Enlisted>(cat).is_none()
            && self.world.get::<Posted>(cat).is_none_or(|p| p.lent)
            // Кот отряда на автоповторе — боец (§12.525).
            && !self
                .world
                .get::<UnitId>(cat)
                .is_some_and(|id| self.world.resource::<AutoRaids>().has_unit(&id.0))
    }

    /// Есть ли на базе рация, за которой дежурство что-то даёт: без неё
    /// дежурного не зовут — срывать кота с дела ради стула за столом незачем.
    pub(crate) fn useful_radio(&self) -> bool {
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        crate::relay::relay_cells(map, tiles).any(|(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
    }

    /// Сколько раций с толком свободно (§12.518): все, кроме обещанных тем, кто
    /// уже ведёт живую вылазку — на сборе или в поле.
    pub(crate) fn free_radios(&mut self) -> usize {
        let raids: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world).map(|m| m.key()).collect()
        };
        let claimed = {
            let mut q = self.world.query::<&Posted>();
            q.iter(&self.world)
                .filter(|p| raids.contains(&p.spot))
                .count()
        };
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        crate::relay::relay_cells(map, tiles)
            .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
            .count()
            .saturating_sub(claimed)
    }

    /// Дежурный связист, которого отряд позвал бы **сейчас** (§12.468):
    /// дежурный (`on_call`), на базе, без приписки и не в заявке, готовый идти
    /// тем же правилом, что боец (`ready_crew`: не ранен, не спит при «Беречь
    /// себя»); из них — лучший по «Связи» (`best_link_first`, §12.637).
    /// Подхвативший отряд в поле (§12.515) не годится: он ведёт его до
    /// возвращения (§12.518). И нет свободной рации — звать некого: сесть ему негде.
    ///
    /// **Одно выражение на зов и на прогноз** (инвариант 14): штаб обещает
    /// связь ровно того кота, которого позовёт заявка.
    pub(crate) fn on_call_pick(&mut self) -> Option<Entity> {
        if self.free_radios() == 0 {
            return None;
        }
        let cats: Vec<(Entity, String)> = {
            let mut q = self
                .world
                .query_filtered::<(Entity, &UnitId), (Without<Posted>, Without<Squad>, Without<Away>)>();
            q.iter(&self.world)
                .map(|(e, id)| (e, id.0.clone()))
                .collect()
        };
        // Прогноз по отмеченным (`crew_view`, §12.349, §12.364): кто идёт
        // бойцом, радистом не сядет — заявка даст ему `Squad` раньше зова, и
        // прогноз без этого среза обещал бы связь, которой не будет (§12.472).
        let going: Vec<String> = self
            .crew_view
            .as_ref()
            .map(|(_, units)| units.clone())
            .unwrap_or_default();
        let cats = cats
            .into_iter()
            .filter(|(e, id)| self.on_call(*e) && !going.contains(id))
            .collect();
        let ids = self.best_link_first(cats);
        self.ready_crew(&ids).first().map(|&(e, _)| e)
    }

    /// Очередь дежурных к рации (§12.637): сперва выше уровень «Связи», ничью
    /// решает `id` (§11). Уровень, а не опыт: дорогу режет он (`duty_gain`).
    ///
    /// Одно выражение на зов к сбору и на подхват в поле (инвариант 14).
    fn best_link_first(&self, cats: Vec<(Entity, String)>) -> Vec<String> {
        let rules = self.world.resource::<SkillRules>();
        let relay = rules.index_of(SKILL_RELAY);
        let mut queue: Vec<(i32, String)> = cats
            .into_iter()
            .map(|(e, id)| {
                let skills = self.world.get::<Skills>(e);
                let level = relay.map_or(0, |s| level_of(rules, skills, s));
                (-level, id)
            })
            .collect();
        queue.sort_unstable();
        queue.into_iter().map(|(_, id)| id).collect()
    }

    /// Есть ли у стола **свой** радист на базе (§12.468): привязанный или уже
    /// одолженный. Пленного не считаем — его не дождаться.
    pub(super) fn has_operator(&mut self, node: (i32, i32)) -> bool {
        let mut q = self.world.query_filtered::<&Posted, Without<Away>>();
        q.iter(&self.world).any(|p| p.spot == node)
    }

    /// Одолжить отряду дежурного связиста, если своего нет (§12.468).
    ///
    /// Одолженный, который до ухода отряда уснул, ранен или ушёл из базы,
    /// приписку теряет: дежурного не ждут, а спящий держал бы сбор чужого
    /// отряда. Вместо него зовётся следующий свободный.
    fn lend_on_call(&mut self, node: (i32, i32)) {
        let lent: Vec<String> = {
            let mut q = self.world.query::<(&UnitId, &Posted)>();
            q.iter(&self.world)
                .filter(|(_, p)| p.lent && p.spot == node)
                .map(|(id, _)| id.0.clone())
                .collect()
        };
        let fit: Vec<Entity> = self.ready_crew(&lent).into_iter().map(|(e, _)| e).collect();
        let gone: Vec<Entity> = {
            let mut q = self.world.query::<(Entity, &Posted)>();
            q.iter(&self.world)
                .filter(|(e, p)| p.lent && p.spot == node && (p.picked || !fit.contains(e)))
                .map(|(e, _)| e)
                .collect()
        };
        for e in gone {
            self.drop_post(e);
        }
        if self.has_operator(node) {
            return;
        }
        if let Some(e) = self.on_call_pick() {
            self.world.entity_mut(e).insert(Posted {
                spot: node,
                lent: true,
                picked: false,
            });
        }
    }

    /// Снять приписку радиста вместе с дежурством и дорогой к рации.
    pub(super) fn drop_post(&mut self, cat_e: Entity) {
        let on_duty = self.world.get::<OnDuty>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<Posted>();
        if on_duty {
            cat.remove::<(OnDuty, Path, Stride)>();
        }
    }

    /// **Автоподхват связи и смены радистов** (§12.515): свободный дежурный
    /// сам ведёт отряд, который идёт без связи.
    ///
    /// Приписка обычная (`Posted::lent`), но с отметкой (`picked`): новая
    /// вылазка её не снимает (§12.518), а снимают выбор игрока и бодрость ниже `PICK_UNTIL`. Работа на месте
    /// подхвата не прерывает (§12.516): отряд ведут до возвращения. Смена выходит сама: одолженный, ушедший
    /// спать, возвращается в пул, а отряд без связи подхватывает следующий.
    /// Двое на одном отряде не сидят никогда.
    ///
    /// Живёт в фасаде, рядом с зовом дежурного на сбор: кто дежурный, решает
    /// `on_call`, и второго экземпляра этого правила в системе быть не должно.
    pub(super) fn pick_up_links(&mut self) {
        let pace = self.world.resource::<FieldRules>().step();
        // Живые вылазки: ключ, ушли ли, сколько ещё снаружи и сколько дороги.
        type Road = ((i32, i32), bool, Option<(i32, i32)>);
        let mut raids: Vec<Road> = {
            let mut q = self.world.query::<&Mission>();
            let sites = self.world.resource::<SiteRules>();
            q.iter(&self.world)
                .filter(|m| !m.solo)
                .map(|m| {
                    let road = crate::missions::time_ahead(m, pace, sites);
                    (m.key(), m.gone, road)
                })
                .collect()
        };
        if raids.is_empty() {
            return;
        }
        // Сперва те, у кого дороги впереди больше; ничью решает ключ (§11).
        raids.sort_unstable_by_key(|&((x, y), _, road)| (-road.map_or(0, |(_, all)| all), y, x));

        // Одолженный, уснувший или раненый, пока отряд в поле, свободен от
        // него: выспится — подхватит снова, если отряд ещё без связи.
        // Привязанный игроком (`!lent`) вернётся сам, его лишь подменяют.
        let posts: Vec<(Entity, Posted, bool)> = {
            let mut q = self
                .world
                .query::<(Entity, &Posted, Has<Rest>, Has<Healing>, Has<Away>)>();
            q.iter(&self.world)
                .map(|(e, p, rest, ill, away)| (e, *p, !rest && !ill && !away))
                .collect()
        };
        let mut leads: Vec<(i32, i32)> = Vec::new();
        let mut picks: Vec<(Entity, (i32, i32))> = Vec::new();
        for (e, post, able) in posts {
            let Some(&(_, out, _)) = raids.iter().find(|(key, ..)| *key == post.spot) else {
                continue;
            };
            if post.picked {
                picks.push((e, post.spot));
            } else if able {
                leads.push(post.spot);
            } else if post.lent && out {
                self.drop_post(e);
            }
        }

        // Приписанные и одолженные садятся первыми, подхват — на оставшиеся
        // рации. Уступает он только радисту, которого приписал игрок:
        // дежурного без свободной рации не зовут вовсе (`free_radios`).
        let radios: Vec<(i32, i32)> = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            crate::relay::relay_cells(map, tiles)
                .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
                .collect()
        };
        let mut room = radios.len().saturating_sub(leads.len());
        let mut bare: Vec<((i32, i32), i32)> = Vec::new();
        for &(key, _, road) in &raids {
            let mine: Vec<Entity> = picks
                .iter()
                .filter(|(_, spot)| *spot == key)
                .map(|&(e, _)| e)
                .collect();
            let wanted = road.filter(|_| !leads.contains(&key));
            let mut held = false;
            for e in mine {
                let fit = self.on_call(e)
                    && self.world.get::<Rest>(e).is_none()
                    && self.world.get::<Healing>(e).is_none()
                    && crate::relay::has_reserve(
                        self.world.resource::<NeedRules>(),
                        self.world.get::<Energy>(e),
                        crate::relay::PICK_UNTIL,
                    );
                if wanted.is_some() && fit && !held && room > 0 {
                    held = true;
                    room -= 1;
                } else {
                    self.drop_post(e);
                }
            }
            if let Some((leg, _)) = wanted
                && !held
            {
                bare.push((key, leg));
            }
        }
        if bare.is_empty() || room == 0 {
            return;
        }

        let mut idle = self.idle_on_call();
        let mut seated = false;
        for (key, leg) in bare {
            if room == 0 {
                break;
            }
            let busy: Vec<(i32, i32)> = {
                let mut q = self.world.query::<&OnDuty>();
                q.iter(&self.world).map(|d| d.spot).collect()
            };
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            // Дойти он обязан раньше, чем отряд вернётся, иначе ходил зря.
            let Some(i) = idle.iter().position(|&(_, at)| {
                let reach = Reach::all(map, tiles, at);
                radios
                    .iter()
                    .filter(|r| !busy.contains(r))
                    .filter_map(|r| reach.dist_at(r.0, r.1))
                    .any(|d| d < leg)
            }) else {
                continue;
            };
            let (e, _) = idle.remove(i);
            // Дремлющий бредёт к лежанке — этот маршрут больше не нужен.
            self.release_task(e);
            self.world.entity_mut(e).insert(Posted {
                spot: key,
                lent: true,
                picked: true,
            });
            room -= 1;
            seated = true;
        }
        // Сажаем сразу, как `summon_operators`: раздатчики подвоза и стройки
        // стоят в цепочке раньше и увели бы его тем же тиком.
        if seated {
            let _ = self.world.run_system_once(crate::relay::assign_relay);
        }
    }

    /// Дежурные, которым сейчас нечем заняться, лучший по «Связи» первым
    /// (§12.515, §12.637): подхват
    /// никого не будит, не отрывает от дела, еды и учёбы и не перебивает приказ
    /// игрока. Голодного не берёт: из-за рации он за пайком не встанет.
    fn idle_on_call(&mut self) -> Vec<(Entity, (i32, i32))> {
        let hungry = self.world.resource::<FoodRules>().hungry;
        let cats: Vec<(Entity, String)> = {
            let mut q = self.world.query_filtered::<(
                Entity,
                &UnitId,
                Option<&Energy>,
                Option<&Fed>,
                Has<Order>,
                Has<Path>,
            ), (
                NoTask,
                Without<Away>,
                Without<Posted>,
                Without<Enrolled>,
                Without<Carrying>,
            )>();
            let needs = self.world.resource::<NeedRules>();
            q.iter(&self.world)
                .filter(|(_, _, energy, fed, order, walks)| {
                    crate::relay::has_reserve(needs, *energy, crate::relay::PICK_FROM)
                        && fed.is_none_or(|f| f.0 > hungry)
                        && !(*order && *walks)
                })
                .map(|(e, id, ..)| (e, id.0.clone()))
                .collect()
        };
        let cats = cats.into_iter().filter(|&(e, _)| self.on_call(e)).collect();
        let ids = self.best_link_first(cats);
        self.ready_crew(&ids)
    }

    /// Кто приписан радистом к этой рации (§12.278); пусто — никто.
    ///
    /// Своего нет — дежурный, которого позовёт сбор (§12.468), тем же
    /// `on_call_pick`; признак «не свой» — `operator_lent`.
    pub(crate) fn operator_of(&mut self, x: i32, y: i32) -> String {
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<(&UnitId, &Posted)>();
        let mut ids: Vec<String> = q
            .iter(&self.world)
            .filter(|(_, p)| p.spot == (x, y))
            .map(|(id, _)| id.0.clone())
            .collect();
        ids.sort_unstable();
        if let Some(id) = ids.into_iter().next() {
            return id;
        }
        if !self.has_operator((x, y))
            && let Some(e) = self.on_call_pick()
        {
            return self
                .world
                .get::<UnitId>(e)
                .map(|u| u.0.clone())
                .unwrap_or_default();
        }
        String::new()
    }

    /// Связь отряду даёт дежурный, а не привязанный радист (§12.468): уже
    /// одолженный или тот, кого позовёт сбор. Виду — чтобы назвать её не своей.
    pub(crate) fn operator_lent_at(&mut self, x: i32, y: i32) -> bool {
        let (x, y) = self.alias(x, y);
        let mut q = self.world.query::<&Posted>();
        let own: Vec<bool> = q
            .iter(&self.world)
            .filter(|p| p.spot == (x, y))
            .map(|p| p.lent)
            .collect();
        if own.is_empty() {
            return self.on_call_pick().is_some();
        }
        own.iter().all(|&l| l)
    }

    /// Ускорение дороги у отряда этой рации прямо сейчас (§12.278): вклады
    /// дошедших дежурных **на этой клетке**, тем же `duty_gain` и `road_boost`,
    /// какими копит `run_missions` (инвариант 14).
    pub(crate) fn boost_at(&mut self, x: i32, y: i32) -> i32 {
        let (x, y) = self.alias(x, y);
        let mut q = self
            .world
            .query_filtered::<(&OnDuty, &Posted, Option<&Skills>), Without<Path>>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let skills = self.world.resource::<SkillRules>();
        road_boost(
            q.iter(&self.world)
                .filter(|(_, p, _)| p.spot == (x, y))
                .map(|(d, _, sk)| crate::relay::duty_gain(tiles, map, skills, sk, d.spot))
                .sum(),
        )
    }

    /// Насколько связь ускорит дорогу этой вылазки (§12.611) — для прогноза: вышла —
    /// по тому, кто держит связь сейчас, ещё собирается — по радисту, который сядет.
    /// Без стола дежурного не зовут, своего радиста группы — зовут (`summon_operators`).
    pub(crate) fn trip_boost(&mut self, mission_e: Entity) -> i32 {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return 0;
        };
        let (key, gone, solo) = (m.key(), m.gone, m.solo);
        if gone {
            let held = self.links();
            let gains = held.iter().filter(|(at, ..)| *at == key);
            return road_boost(gains.map(|(.., gain)| gain).sum());
        }
        if solo && !self.has_operator(key) {
            return 0;
        }
        self.operator_boost_at(key.0, key.1)
    }

    /// Кто держит связь прямо сейчас, по `id`: ключ вылазки, кот и вклад за тик
    /// (§12.515). Сидит за рацией, без маршрута; стул брифинга — не эфир
    /// (§12.286). Тот же признак и тот же `duty_gain`, по которым копит
    /// `run_missions` (инвариант 14).
    pub(crate) fn links(&mut self) -> Vec<((i32, i32), String, i32)> {
        let mut q = self
            .world
            .query_filtered::<(&OnDuty, &Posted, &UnitId, Option<&Skills>), Without<Path>>();
        let map = self.world.resource::<BaseMap>();
        let tiles = self.world.resource::<TileRules>();
        let skills = self.world.resource::<SkillRules>();
        let mut out: Vec<((i32, i32), String, i32)> = q
            .iter(&self.world)
            .filter(|(d, ..)| tiles.is_relay_node(map.tile_at(d.spot.0, d.spot.1)))
            .map(|(d, p, id, sk)| {
                let gain = crate::relay::duty_gain(tiles, map, skills, sk, d.spot);
                (p.spot, id.0.clone(), gain)
            })
            .collect();
        out.sort_unstable();
        out
    }

    /// Приписать кота к узлу связи (§12.60): пока идёт вылазка этого узла, он
    /// садится к рации и держит связь.
    ///
    /// **Приписка — конфигурация, а не задача.** Приписанный работает как все;
    /// на узел его сажает раздатчик, и только когда там нужна связь. Голод и сон
    /// снимают дежурство, но не приписку — кот вернётся сам. Разовая посадка
    /// повторила бы дыру парты: игрок кликнул, кот поел и больше не вернулся, а
    /// пропажу связи видно только просевшим бонусом на возвращении.
    ///
    /// **Узел держит одного связиста**, как парта и лежанка: новая приписка
    /// снимает прежнюю молча — и саму приписку, и текущее дежурство. Отказывать
    /// было бы хуже: кнопка молчала бы при занятом узле, а молчащая кнопка
    /// читается как сломанная (§12.53). Это зеркало правила «кот числится не
    /// более чем в одном отряде» (§12.61), только с другой стороны: там одна
    /// приписка на кота, здесь — одна на узел.
    ///
    /// С §12.76 сам по себе к рации никто не садится, поэтому «уступает» тут
    /// всегда такой же приписанный, а не самосевший.
    ///
    /// Вернёт false, если кота нет, он не на базе или в клетке не узел связи.
    pub fn post_relay(&mut self, unit_id: &str, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("post_relay {unit_id} {x} {y}"));
        // Радист приписан к **отряду** (§12.285, §12.469), а рацию выберет
        // сам, свободную и ближайшую.
        let Some((x, y)) = self.squad_at(x, y, true) else {
            return false;
        };
        let Some(cat_e) = self.unit_on_base(unit_id) else {
            return false;
        };
        // Допуск (§12.291) — до того, как прежний радист уступит место: отказ
        // не должен стоить отряду связи.
        if !crate::relay::may_operate(
            self.world.resource::<SkillRules>(),
            self.world.get::<Skills>(cat_e),
        ) {
            return false;
        }
        self.leave_rule(cat_e);
        // Прежний связист этого узла уступает: решение игрока свежее. Идущему к
        // рации снимаем и маршрут — иначе он дошагает до чужого места и встанет
        // там без дела, как это делает `unpost_relay`.
        let others: Vec<(Entity, bool, bool)> = {
            let mut q = self
                .world
                .query::<(Entity, Option<&OnDuty>, Option<&Posted>)>();
            q.iter(&self.world)
                .filter(|(e, _, post)| *e != cat_e && post.is_some_and(|p| p.spot == (x, y)))
                .map(|(e, duty, post)| (e, duty.is_some(), post.is_some_and(|p| p.lent)))
                .collect()
        };
        for (e, on_duty, lent) in others {
            let mut cat = self.world.entity_mut(e);
            cat.remove::<(Posted, OnDuty)>();
            if on_duty {
                cat.remove::<(Path, Stride)>();
            }
            // Уступивший рацию остаётся в отряде бойцом (§12.354); одолженный
            // дежурный (§12.468) в отряде не числился — он возвращается в пул.
            if !lent {
                self.back_to_squad(e, (x, y));
            }
        }
        // Радист и боец — роли взаимоисключающие (§12.278): радист остаётся
        // на базе, и числиться заодно в отряде, который уходит, ему нельзя.
        // Поданного в заявку не трогаем — состав ушедшего не переигрывают.
        if self.world.get::<Squad>(cat_e).is_some() {
            return false;
        }
        // Отряд уже в деле — радиста ему берут только из свободных: боец или
        // радист другого отряда перешёл бы сюда посреди чужой вылазки.
        let node_busy = !self.node_is_free(x, y);
        if node_busy
            && (self.world.get::<Enlisted>(cat_e).is_some()
                || self
                    .world
                    .get::<Posted>(cat_e)
                    .is_some_and(|p| p.spot != (x, y)))
        {
            return false;
        }
        // Привязанный — бронь своего стола (§12.468): в общий пул он не идёт
        // уже потому, что привязан (`on_call`). Выбранная игроком другая
        // специализация уступает радисту (§12.475): посадить за рацию — то же
        // решение, что назвать радистом.
        let chosen = self.world.get::<Role>(cat_e).is_some();
        let mut cat = self.world.entity_mut(cat_e);
        cat.remove::<Enlisted>().insert(Posted {
            spot: (x, y),
            lent: false,
            picked: false,
        });
        if chosen {
            cat.insert(Role(Spec::Radio));
        }
        true
    }

    /// Снять приписку к узлу — и вместе с ней текущее дежурство (§12.60).
    ///
    /// Снимать дежурство обязательно: иначе связист досидит до конца вылазки, и
    /// игрок решит, что кнопка не сработала. Это единственное место, где отмена
    /// трогает мир, а не только конфигурацию.
    ///
    /// Во время вылазки отменять **можно**: связь считается за тик, накопленное
    /// уже накоплено, и бесплатного опциона тут нет — в отличие от сделки
    /// (§12.44) и отзыва ушедшего отряда.
    pub fn unpost_relay(&mut self, unit_id: &str) -> bool {
        note(&mut self.world, format!("unpost_relay {unit_id}"));
        let Some(cat_e) = self.unit(unit_id) else {
            return false;
        };
        let Some((spot, lent)) = self.world.get::<Posted>(cat_e).map(|p| (p.spot, p.lent)) else {
            return false;
        };
        self.world
            .entity_mut(cat_e)
            .remove::<(Posted, OnDuty, Path, Stride)>();
        if !lent {
            self.back_to_squad(cat_e, spot);
        }
        true
    }

    /// Снять с дела радистов, приписанных к собирающемуся отряду (§12.286).
    ///
    /// Брифинг ждал, пока радист освободится сам, но стройка и подвоз идут
    /// сплошняком, и свободного тика, в который `gather_squad` успел бы его
    /// посадить, не случалось — отряд стоял за столом бесконечно. Зовут его и
    /// заявка, и каждый тик сбора: радиста могли приписать уже после заявки,
    /// и сбор мог приехать из снимка. Неготового (спит, ранен) не трогаем по
    /// тем же доводам, что бойца; севшего — тоже: его стул держит `OnDuty`.
    ///
    /// **Идущего за приписанной вещью — тоже** (§12.296): бойца сбор одевает
    /// и на маршруте (§12.34), а радиста срывал. Сорванного `assign_equip`
    /// (он в цепочке раньше `gather_squad`) тем же тиком слал за вещью снова,
    /// и кот дрожал на месте — ни одет, ни за столом; а со стулом, выданным
    /// заявкой, уходил в поле голым. Поход короткий, брифинг его ждёт.
    ///
    /// **Идущего поесть — тоже** (§12.439), по тому же доводу: `assign_eat`
    /// стоит в цепочке ещё раньше и тем же тиком слал сорванного к пайку снова.
    /// Бойца сбор отпускает есть с §12.370, радиста — теперь тоже.
    ///
    /// **Одолженного дежурного снимают позже** (§12.519): за стол он не
    /// садится, и пока отряд собирается (бойцы могут и отсыпаться), он обещан
    /// вылазке, но работает как работал.
    pub(super) fn summon_operators(&mut self, node: (i32, i32)) {
        self.lend_on_call(node);
        let on_air = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .any(|m| m.key() == node && m.calls_on_air())
        };
        let ops: Vec<String> = {
            let mut q = self
                .world
                .query_filtered::<(&Posted, &UnitId), (NoErrand, Without<OnDuty>, Without<Away>)>();
            q.iter(&self.world)
                .filter(|(p, _)| p.spot == node && (on_air || !p.lent))
                .map(|(_, id)| id.0.clone())
                .collect()
        };
        let ready = self.ready_crew(&ops);
        for &(cat_e, from) in &ready {
            self.release_task(cat_e);
            if let Some(load) = self.world.get::<Carrying>(cat_e) {
                let (item, count) = (load.item, load.count);
                self.drop_stack(from.0, from.1, item, count, Some(Place::Paws(cat_e)));
                self.world.entity_mut(cat_e).remove::<Carrying>();
            }
        }
        // Когда отряд уже выбрал дверь, к рации радиста ведёт `assign_relay`,
        // а он стоит в цепочке после подвоза и стройки — те перехватили бы
        // снятого тем же тиком. Прогоняем его сразу, как заявка `gather_squad`.
        if !ready.is_empty() {
            let _ = self.world.run_system_once(crate::relay::assign_relay);
        }
    }
}
