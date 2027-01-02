//! Связь: зов дежурного на сбор и подхват в поле (§12.468, §12.515, §12.638).

use super::Sim;
use crate::components::*;
use crate::map::BaseMap;
use crate::path::Reach;
use crate::relay::road_boost;
use crate::skills::{SKILL_RELAY, level_of};
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use wasm_bindgen::prelude::*;

/// Живая вылазка глазами подхвата связи (`Sim::pick_up_links`).
struct Link {
    key: (i32, i32),
    /// Ушли ли.
    gone: bool,
    /// Сколько ещё снаружи и сколько из всего — дорога (`time_ahead`).
    road: Option<(i32, i32)>,
}

#[wasm_bindgen]
impl Sim {
    /// Во сколько процентов ускорит дорогу дежурный этого отряда, когда сядет
    /// (§12.278, §12.468): тот же `duty_gain` и `road_boost`, что в поле. Сидит
    /// он уже — по своей рации; ещё нет — по лучшей на базе: какую он займёт,
    /// решит дорога, а обещать меньше, чем рация даст, незачем.
    pub(crate) fn operator_boost_at(&mut self, x: i32, y: i32) -> i32 {
        let (x, y) = self.alias(x, y);
        // Ещё не позвали — тот, кого позовёт сбор (§12.468).
        if !self.has_operator((x, y)) {
            let Some(e) = self.on_call_pick() else {
                return 0;
            };
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            let skills = self.world.resource::<SkillRules>();
            let sk = self.world.get::<Skills>(e);
            return road_boost(
                self.world.resource::<PaceRules>(),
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
                Some(d) => crate::relay::duty_gain(tiles, map, skills, sk, d.spot),
                None => radios
                    .iter()
                    .map(|&r| crate::relay::duty_gain(tiles, map, skills, sk, r))
                    .max()
                    .unwrap_or(0),
            })
            .sum();
        road_boost(self.world.resource::<PaceRules>(), gain)
    }

    /// Дежурный ли кот связист (§12.468): умеет «Связь», не выбрал игрок ему
    /// другую специализацию (§12.475: «без специализации» или «учёный»), не
    /// боец отряда. Обещанный вылазке — по-прежнему дежурный.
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
    }

    /// Есть ли на базе рация, за которой дежурство что-то даёт: без неё
    /// дежурного не зовут — срывать кота с дела незачем.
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

    /// Обещан ли уже вылазке дежурный (§12.468).
    fn has_operator(&mut self, node: (i32, i32)) -> bool {
        let mut q = self.world.query_filtered::<&Posted, Without<Away>>();
        q.iter(&self.world).any(|p| p.spot == node)
    }

    /// Обещать вылазке дежурного связиста, если его ещё нет (§12.468).
    ///
    /// Обещанный, который до ухода отряда уснул, ранен или ушёл из базы,
    /// приписку теряет: дежурного не ждут, а спящий держал бы сбор чужого
    /// отряда. Вместо него зовётся следующий свободный.
    fn lend_on_call(&mut self, node: (i32, i32)) {
        let called: Vec<String> = {
            let mut q = self.world.query::<(&UnitId, &Posted)>();
            q.iter(&self.world)
                .filter(|(_, p)| p.spot == node)
                .map(|(id, _)| id.0.clone())
                .collect()
        };
        let fit: Vec<Entity> = self
            .ready_crew(&called)
            .into_iter()
            .map(|(e, _)| e)
            .collect();
        let gone: Vec<Entity> = {
            let mut q = self.world.query::<(Entity, &Posted)>();
            q.iter(&self.world)
                .filter(|(e, p)| p.spot == node && (p.picked || !fit.contains(e)))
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
    /// Приписка обычная (`Posted`), но с отметкой (`picked`): новая
    /// вылазка её не снимает (§12.518), а снимают выбор игрока и бодрость ниже `PaceRules::pick_until`. Работа на месте
    /// подхвата не прерывает (§12.516): отряд ведут до возвращения. Смена выходит сама: дежурный, ушедший
    /// спать, возвращается в пул, а отряд без связи подхватывает следующий.
    /// Двое на одном отряде не сидят никогда.
    ///
    /// Живёт в фасаде, рядом с зовом дежурного на сбор: кто дежурный, решает
    /// `on_call`, и второго экземпляра этого правила в системе быть не должно.
    pub(super) fn pick_up_links(&mut self) {
        let raids = self.links_wanted();
        if raids.is_empty() {
            return;
        }
        let (leads, picks) = self.sort_posts(&raids);
        // Обещанные с заявки садятся первыми, подхват — на оставшиеся рации:
        // дежурного без свободной рации не зовут вовсе (`free_radios`).
        let radios: Vec<(i32, i32)> = {
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            crate::relay::relay_cells(map, tiles)
                .filter(|&(x, y)| tiles.comms_of(map.tile_at(x, y)) > 0)
                .collect()
        };
        let mut room = radios.len().saturating_sub(leads.len());
        let bare = self.keep_picks(&raids, &leads, &picks, &mut room);
        if bare.is_empty() || room == 0 {
            return;
        }
        // Сажаем сразу, как `summon_operators`: раздатчики подвоза и стройки
        // стоят в цепочке раньше и увели бы его тем же тиком.
        if self.post_idle(bare, &radios, room) {
            let _ = self.world.run_system_once(crate::relay::assign_relay);
        }
    }

    /// Живые вылазки, которым нужна связь: сперва те, у кого дороги впереди
    /// больше; ничью решает ключ (§11).
    fn links_wanted(&mut self) -> Vec<Link> {
        let pace = self.world.resource::<FieldRules>().step();
        let mut q = self.world.query::<&Mission>();
        let sites = self.world.resource::<SiteRules>();
        let mut raids: Vec<Link> = q
            .iter(&self.world)
            .filter(|m| !m.solo)
            .map(|m| Link {
                key: m.key(),
                gone: m.gone,
                road: crate::missions::time_ahead(m, pace, sites),
            })
            .collect();
        raids.sort_unstable_by_key(|r| (-r.road.map_or(0, |(_, all)| all), r.key.1, r.key.0));
        raids
    }

    /// Кто уже приписан к этим вылазкам: ключи тех, кого ведёт обещанный с
    /// заявки, и подхватившие со своей вылазкой.
    ///
    /// Обещанный, уснувший или раненый, пока отряд в поле, свободен от него:
    /// выспится — подхватит снова, если отряд ещё без связи.
    fn sort_posts(&mut self, raids: &[Link]) -> (Vec<(i32, i32)>, Vec<(Entity, (i32, i32))>) {
        let posts: Vec<(Entity, Posted, bool)> = {
            let mut q = self
                .world
                .query::<(Entity, &Posted, Has<Rest>, Has<Healing>, Has<Away>)>();
            q.iter(&self.world)
                .map(|(e, p, rest, ill, away)| (e, *p, !rest && !ill && !away))
                .collect()
        };
        let mut leads = Vec::new();
        let mut picks = Vec::new();
        for (e, post, able) in posts {
            let Some(raid) = raids.iter().find(|r| r.key == post.spot) else {
                continue;
            };
            if post.picked {
                picks.push((e, post.spot));
            } else if able {
                leads.push(post.spot);
            } else if raid.gone {
                self.drop_post(e);
            }
        }
        (leads, picks)
    }

    /// Оставить подхвативших, кто ещё годен и нужен, прочих отпустить. Отдаёт
    /// отряды без связи и сколько каждый ещё пробудет снаружи; занятые рации снимает с `room`.
    fn keep_picks(
        &mut self,
        raids: &[Link],
        leads: &[(i32, i32)],
        picks: &[(Entity, (i32, i32))],
        room: &mut usize,
    ) -> Vec<((i32, i32), i32)> {
        let mut bare = Vec::new();
        for &Link { key, road, .. } in raids {
            let wanted = road.filter(|_| !leads.contains(&key));
            let mut held = false;
            for &(e, _) in picks.iter().filter(|(_, spot)| *spot == key) {
                if wanted.is_some() && self.may_hold(e) && !held && *room > 0 {
                    held = true;
                    *room -= 1;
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
        bare
    }

    /// Может ли подхвативший вести отряд дальше: дежурный, на ногах и бодр.
    fn may_hold(&self, e: Entity) -> bool {
        self.on_call(e)
            && self.world.get::<Rest>(e).is_none()
            && self.world.get::<Healing>(e).is_none()
            && crate::relay::has_reserve(
                self.world.resource::<NeedRules>(),
                self.world.get::<Energy>(e),
                self.world.resource::<PaceRules>().pick_until,
            )
    }

    /// Приписать свободных дежурных к отрядам без связи, не больше `room`.
    /// Отдаёт, приписан ли хоть один.
    fn post_idle(
        &mut self,
        bare: Vec<((i32, i32), i32)>,
        radios: &[(i32, i32)],
        mut room: usize,
    ) -> bool {
        let mut idle = self.idle_on_call();
        let mut posted = false;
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
                picked: true,
            });
            room -= 1;
            posted = true;
        }
        posted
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
            let pace = self.world.resource::<PaceRules>();
            q.iter(&self.world)
                .filter(|(_, _, energy, fed, order, walks)| {
                    crate::relay::has_reserve(needs, *energy, pace.pick_from)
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

    /// Дежурный этой вылазки или тот, кого позовёт её сбор (§12.468), тем же
    /// `on_call_pick`; пусто — связи не будет.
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
        self.on_call_pick()
            .and_then(|e| self.world.get::<UnitId>(e))
            .map(|u| u.0.clone())
            .unwrap_or_default()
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
            self.world.resource::<PaceRules>(),
            q.iter(&self.world)
                .filter(|(_, p, _)| p.spot == (x, y))
                .map(|(d, _, sk)| crate::relay::duty_gain(tiles, map, skills, sk, d.spot))
                .sum(),
        )
    }

    /// Насколько связь ускорит дорогу этой вылазки (§12.611) — для прогноза: вышла —
    /// по тому, кто держит связь сейчас, ещё собирается — по радисту, который сядет.
    /// Без стола дежурного не зовут (`summon_operators`).
    pub(crate) fn trip_boost(&mut self, mission_e: Entity) -> i32 {
        let Some(m) = self.world.get::<Mission>(mission_e) else {
            return 0;
        };
        let (key, gone, solo) = (m.key(), m.gone, m.solo);
        if gone {
            let held = self.links();
            let gains = held.iter().filter(|(at, ..)| *at == key);
            return road_boost(
                self.world.resource::<PaceRules>(),
                gains.map(|(.., gain)| gain).sum(),
            );
        }
        if solo {
            return 0;
        }
        self.operator_boost_at(key.0, key.1)
    }

    /// Кто держит связь прямо сейчас, по `id`: ключ вылазки, кот и вклад за тик
    /// (§12.515). Сидит за рацией, без маршрута. Тот же признак и тот же `duty_gain`, по которым копит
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

    /// Обещать собирающемуся отряду дежурного и вовремя снять его с дела
    /// (§12.286, §12.468).
    ///
    /// Ждать, пока он освободится сам, нельзя: стройка и подвоз идут сплошняком,
    /// и свободного тика не случалось. Зовут его и заявка, и каждый тик сбора:
    /// сбор мог приехать из снимка, а прежний дежурный — уснуть. Неготового
    /// (спит, ранен) не трогаем по тем же доводам, что бойца.
    ///
    /// **Идущего за приписанной вещью не срываем** (§12.296), как и бойца
    /// (§12.34): `assign_equip` тем же тиком слал бы его за вещью снова, и кот
    /// дрожал бы на месте. **Идущего поесть — тоже** (§12.439): `assign_eat`
    /// стоит в цепочке ещё раньше.
    ///
    /// **С дела снимают не сразу** (§12.519): пока отряд собирается (бойцы могут
    /// и отсыпаться), дежурный обещан вылазке, но работает как работал. К рации
    /// его зовут, когда отряд сел за стол (`Mission::calls_on_air`).
    pub(super) fn summon_operators(&mut self, node: (i32, i32)) {
        self.lend_on_call(node);
        let on_air = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .any(|m| m.key() == node && m.calls_on_air())
        };
        if !on_air {
            return;
        }
        let ops: Vec<String> = {
            let mut q = self
                .world
                .query_filtered::<(&Posted, &UnitId), (NoErrand, Without<OnDuty>, Without<Away>)>();
            q.iter(&self.world)
                .filter(|(p, _)| p.spot == node)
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
        // К рации ведёт `assign_relay`, а он стоит в цепочке после подвоза и
        // стройки — те перехватили бы снятого тем же тиком. Прогоняем его сразу,
        // как заявка `gather_squad`.
        if !ready.is_empty() {
            let _ = self.world.run_system_once(crate::relay::assign_relay);
        }
    }
}
