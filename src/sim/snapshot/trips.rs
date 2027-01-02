//! Вылазки и группы в снимке.

use crate::components::*;
use crate::hex::spot_code;
use crate::missions::{
    Crew, Grab, crew_danger, crew_force, crew_traits, duration, field_phase, field_road,
    field_work, guide_of, guide_value, hex_len, led_time, linked_span, outcome, road_left,
    squad_label, trail, trip_left,
};
use crate::relay::road_boost;
use crate::sim::Sim;
use crate::sites::spot_danger;
use crate::skills::{SKILL_RAID, level_of};
use crate::snapshot::{FieldSnap, MissionSnap, NodeSnap};
use bevy_ecs::prelude::*;

/// Кот ушедшего или собирающегося отряда — слагаемые прогноза.
struct Member {
    /// Чей он: сущность вылазки.
    raid: Entity,
    id: String,
    away: bool,
    resting: bool,
    force: i32,
    /// Ступень проводника и сырая реакция: ею решают ничью.
    guide: i32,
    reflex: i32,
    kit: Crew,
}

/// Кто идёт на одну вылазку: весь отряд и его работники (§12.522). Исход — по
/// работникам, тропы — по всему отряду.
struct Party<'a> {
    all: Vec<&'a Member>,
    hands: Vec<&'a Member>,
    road_cut: i32,
    /// Тропы и приборы: у ушедшего — замороженные на уходе.
    traits: Crew,
}

/// Чем вылазка кончится (§12.23) и из чего это сложилось.
struct Odds {
    /// Сложность без проводника и с ним.
    base: i32,
    danger: i32,
    guide: String,
    strength: i32,
    share: i32,
    failed: bool,
}

/// Сроки вылазки в тиках (§12.609–§12.611); всё, кроме `left` и `total`, — со связью.
struct Times {
    left: i32,
    total: i32,
    eta: i32,
    task: i32,
    road: i32,
}

impl Sim {
    /// Отряды поимённо: с §12.152 у каждого гаража свой состав, и панель
    /// обязана называть его словом — иначе кнопка вылазки берёт отряд ниоткуда.
    pub(crate) fn team_snaps(&mut self) -> Vec<NodeSnap> {
        let plan = self.outfit_plan();
        let keys = self.squad_keys();
        let labels = self.squad_labels();
        keys.into_iter()
            .zip(labels)
            .map(|((x, y), name)| {
                let named = name != squad_label(y as usize, "");
                let mut node = self.node_snap(x, y, name, named, &plan);
                self.name_refusals(&mut node, |s, def, aim| s.node_gate(def, x, y, aim));
                node
            })
            .collect()
    }

    /// Вылазки — собирающиеся и ушедшие, с прогнозом по нынешнему составу.
    pub(crate) fn mission_snaps(&mut self) -> Vec<MissionSnap> {
        // Полевой отряд (§12.498) — до основного блока: ворота считают
        // методы фасада, а там живые заёмы ресурсов.
        let fields: Vec<(Entity, Option<FieldSnap>, i32)> = {
            let mut q = self.world.query_filtered::<Entity, With<Mission>>();
            let all: Vec<Entity> = q.iter(&self.world).collect();
            all.into_iter()
                .map(|e| (e, self.field_snap(e), self.trip_boost(e)))
                .collect()
        };
        let members = self.raid_members();
        // Кто прямо сейчас держит связь: дошедший дежурный, без маршрута
        // (§12.60). Ровно тот же признак, по которому копит `run_missions`.
        // С §12.285 ключ — стол отряда из приписки, а не клетка рации; стул
        // за столом брифинга (§12.286) эфиром не считается.
        let manned = self.links();
        let active = self.abilities_active();
        let mut q = self.world.query::<(Entity, &Mission)>();
        let rules = self.world.resource::<MissionRules>();
        let sites = self.world.resource::<SiteRules>();
        let field_rules = self.world.resource::<FieldRules>();
        let place_rules = self.world.resource::<PlaceRules>();
        let places = self.world.resource::<MapPlaces>();
        let mut missions = Vec::new();
        for (e, m) in q.iter(&self.world) {
            let (field, link) = (fields.iter())
                .find(|(f, ..)| *f == e)
                .map_or((None, 0), |(_, f, link)| (f.clone(), *link));
            // Ступень цели — та же, по какой посчитает `run_missions`.
            let ranked = rules.0.get(m.def).map(|r| {
                let rank = crate::places::mission_rank(m, Some(r), places);
                crate::places::ranked(r, place_rules, Some(rank))
            });
            // Дорога зачистки — до её гекса (§12.508), как на уходе.
            let aimed_rule = ranked
                .as_deref()
                .map(|r| crate::missions::aimed(r, sites, field_rules, m.spot));
            let party = Party::of(&members, e, m, aimed_rule.as_deref(), active);
            // Место с запасом — по ноше отряда (§12.650), как в `run_missions`.
            let own = (aimed_rule.as_deref()).map(|r| self.mission_order(m, r, party.all.len()));
            let rule = own.as_ref();
            let odds = self.trip_odds(m, rule, &party);
            // Шаг — по составу, как у самой ходьбы (`field_step`): у вышедших без
            // заказа `Mission::cut` ещё пуст.
            let len = hex_len(field_rules.step(), party.road_cut);
            let times = trip_times(m, rule, &party, len, link, sites);
            let road = trail(m, len, sites);
            let reap = rule.map_or(odds.share, |r| {
                crate::missions::reap(r, odds.share, odds.failed)
            });
            let wait = match (rule, m.done()) {
                (Some(r), false) if m.gone && !m.field.working() => {
                    let comes = crate::missions::road_there(&m.field, len, sites, 0);
                    self.wait_at(m.pitch(), r, comes, party.hands.len(), Some(e))
                }
                _ => 0,
            };
            let (fame, (loot, offer), haul) = self.trip_take(m, rule, party.traits, reap);
            let away = party.all.iter().any(|c| c.away);
            let on_air = || manned.iter().filter(|(key, ..)| *key == m.key());
            let ids = |cats: &[&Member]| cats.iter().map(|c| c.id.clone()).collect();
            missions.push(MissionSnap {
                field,
                outgrown: m.outgrown,
                def: i32::try_from(m.def).unwrap_or(-1),
                // Ключ вылазки (§12.469): ведущий отряд, а без отрядов — стол.
                // По нему вид узнаёт вылазку отряда и радиста на брифинге.
                x: m.key().0,
                y: m.key().1,
                left: times.left,
                total: times.total,
                eta: times.eta + wait,
                link,
                task_left: times.task,
                road_span: times.road,
                back_span: times.eta - times.task - times.road,
                squad: ids(&party.all),
                workers: ids(&party.hands),
                size: rule.map_or(0, |r| r.squad),
                away,
                march: m.exit.is_some() && !away,
                briefing: m.exit.is_none() && m.brief > 0,
                // Куда ушли (§12.199): цель заморожена в заявке, и по ней
                // карта в штабе метит участок. `-1` — заказ без места.
                site: m.site.map_or(-1, |s| s as i32),
                spot: m.spot.map_or(-1, spot_code),
                // Стадия — только у ушедшего отряда: пока он собирается у
                // шлюза, никакой дороги ещё нет, а «идут к месту» под
                // стоящей на базе бригадой читается как поломка — ровно та
                // же, из-за которой рядом живёт `resting`.
                // Одно выражение на все вылазки — по делу отряда (§12.529, §12.530).
                phase: match m.gone {
                    true => field_phase(&m.field).map_or("", |p| p.tag()),
                    false => "",
                },
                trail: road.hexes,
                step: road.step,
                pace: road.pace,
                along: road.along,
                // Докуда сделана работа (§12.397).
                work: match m.gone {
                    true => crate::missions::field_done(m),
                    false => 0,
                },
                // Ждать отряд может только на базе: за шлюзом не спят.
                resting: party.all.iter().any(|c| c.resting),
                strength: odds.strength,
                danger: odds.danger,
                danger_base: odds.base,
                guide: odds.guide,
                share: odds.share,
                failed: odds.failed,
                reap,
                harm: rule.map_or(0, |r| crate::missions::wounds(r, odds.share, odds.failed)),
                wait,
                patron: rule.and_then(|r| r.patron).map_or(-1, |f| f as i32),
                against: rule.and_then(|r| r.against).map_or(-1, |f| f as i32),
                // Той же долей, что и добыча: прогноз и результат — одно
                // выражение, иначе игрок увидит одно, а получит другое.
                standing: rule.map_or(0, |r| r.standing) * reap / 100,
                // Вылазка за своим возвращает не добычу, а кота, и панель
                // обязана говорить об этом иначе: «добыча 50 %» под именем
                // спасательной вылазки читается как «половина кота» (§12.40).
                rescue: rule.is_some_and(|r| r.for_captive()),
                solo: m.solo && m.crew.is_none(),
                joined: m.joined.clone(),
                part: m.part.map(|((x, y), n)| (x, y, n)),
                // С §12.277 связь в силу не входит: она режет дорогу, и в
                // снимок едет числом уже срезанных тиков.
                comms: m.saved,
                manned: on_air().next().is_some(),
                operator: on_air()
                    .next()
                    .map(|(_, id, _)| id.clone())
                    .unwrap_or_default(),
                boost: road_boost(
                    self.world.resource::<PaceRules>(),
                    on_air().map(|(.., gain)| gain).sum(),
                ),
                trails: party.traits.road_cut,
                samples: party.traits.work_toll,
                gather: rule.map_or(100, |r| crate::missions::gather(party.traits, r.squad_max)),
                fame,
                loot,
                kept: m.got.clone(),
                offer,
                haul,
            });
        }
        missions
    }

    /// Прогноз исхода по нынешнему составу — тем же `outcome`, что на месте.
    fn trip_odds(&self, m: &Mission, rule: Option<&MissionRule>, party: &Party) -> Odds {
        // Надбавка за очаг: цель у идущей вылазки заморожена (§12.198), а
        // ступень берётся свежая — отряд встретит то, что выросло, пока он шёл.
        let extra = spot_danger(
            self.world.resource::<BlightRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            m.spot,
        );
        // Проводник режет опасность тем же выражением, что и на возвращении
        // (§12.70, инвариант 14): игрок должен видеть то, с чем коты столкнутся.
        let guide = party.hands.iter().map(|c| c.guide).max().unwrap_or(0);
        let danger = rule.map_or(0, |r| crew_danger(r, extra, guide, party.all.len()));
        let raw = party.hands.iter().map(|c| c.force);
        let force: i32 = match rule {
            Some(r) => crew_force(r, raw),
            None => raw.sum(),
        };
        let out = outcome(danger, force);
        // Отработавший отряд несёт домой уже посчитанный исход (§12.244): прогноз
        // тут больше не прогноз, а факт, и очаг, выросший за дорогу назад, его не
        // двигает.
        let (share, failed) = match &m.verdict {
            Some(v) => (v.share, v.failed),
            None => (out.share, out.failed),
        };
        Odds {
            base: rule.map_or(0, |r| r.danger + extra),
            danger,
            // Ничью решает сырая реакция, потом `id` — то же правило, что у
            // `guide_among` (§12.70): порядок обхода ECS недетерминирован (§11).
            guide: (party.hands.iter())
                .filter(|c| c.guide > 0 && c.guide == guide)
                .min_by_key(|c| (-c.reflex, &c.id))
                .map(|c| c.id.clone())
                .unwrap_or_default(),
            strength: out.strength,
            share,
            failed,
        }
    }

    /// Известность и добыча вылазки. Отработали — место уже убыло, и итог это
    /// выплаченное и сама ноша (§12.546, §12.547): доля в них сосчитана.
    fn trip_take(
        &self,
        m: &Mission,
        rule: Option<&MissionRule>,
        traits: Crew,
        share: i32,
    ) -> (i32, (Vec<(usize, i32)>, Vec<(usize, i32)>), Option<Grab>) {
        let Some(r) = rule else {
            return Default::default();
        };
        if m.verdict.is_some() {
            return (m.fame, (m.field.carried.clone(), Vec::new()), None);
        }
        let items = self.world.resource::<ItemRules>();
        let portion = self.mission_portion(m, r);
        let fame = crate::missions::order_fame(items, traits, r, &portion) * share / 100;
        // Ноша — записанная за вылазкой: у взявшего заказ снаружи лапы уже не пусты.
        let traits = Crew {
            load: m.load,
            stint: m.stint,
            ..traits
        };
        let took = crate::missions::trip_loot(items, traits, r, &portion, share, m.first);
        // Свою долю из остатка уже вычли: `rest` — то, что достанется другим.
        let left = match r.reserve > 0 {
            true => self.raid_claims(m.pitch(), r, None).rest,
            false => Vec::new(),
        };
        let haul = crate::missions::haul_of(r, traits, (&took.0, &took.1), &left, share);
        (fame, took, haul)
    }

    /// Каков каждый ушедший или собирающийся кот в поле — слагаемые прогноза.
    fn raid_members(&mut self) -> Vec<Member> {
        let raid = self.world.resource::<SkillRules>().index_of(SKILL_RAID);
        let mut crew = self.world.query::<(
            &UnitId,
            &Squad,
            Option<&Away>,
            Option<&Skills>,
            Option<&Gear>,
            Option<&Rest>,
            Option<&Stats>,
            Option<&Perks>,
            Bears,
        )>();
        let skill_rules = self.world.resource::<SkillRules>();
        let stat_rules = self.world.resource::<StatRules>();
        let items = self.world.resource::<ItemRules>();
        let perk_rules = self.world.resource::<PerkRules>();
        // Вклад кота в силу отряда считается ровно как в `run_missions`:
        // сам он стоит единицу, уровень «Вылазки» — сверху, надетое — ещё
        // сверху. Прогноз и результат обязаны быть одним выражением (§12.23).
        let mut members: Vec<Member> = crew
            .iter(&self.world)
            .map(|(id, squad, away, skills, gear, rest, stats, perks, who)| {
                let force = 1
                    + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                    + items.force_of_gear(gear);
                Member {
                    raid: squad.0,
                    id: id.0.clone(),
                    away: away.is_some(),
                    resting: rest.is_some(),
                    force,
                    guide: guide_of(stat_rules, stats),
                    reflex: guide_value(stat_rules, stats),
                    // Тропы и прибор — тем же `crew_traits`, что на уходе
                    // (§12.256); у отряда они складываются «или».
                    kit: crew_traits(items, perk_rules, [(perks, who.into())]),
                }
            })
            .collect();
        // Порядок состава — по `id`: обход ECS меняется, когда кот получает
        // или теряет компонент, и имена отряда переставлялись бы в подписи.
        members.sort_unstable_by(|a, b| a.id.cmp(&b.id));

        members
    }
}

impl<'a> Party<'a> {
    fn of(
        members: &'a [Member],
        raid: Entity,
        m: &Mission,
        rule: Option<&MissionRule>,
        active: u64,
    ) -> Self {
        let all: Vec<&Member> = members.iter().filter(|c| c.raid == raid).collect();
        let hands: Vec<&Member> = all.iter().copied().filter(|c| m.works(&c.id)).collect();
        let road_cut = all.iter().map(|c| c.kit.road_cut).max().unwrap_or(0);
        // Перки не меняются, а вот прибор провал ломает на конце работы — поэтому
        // у ушедшего признак сбора берётся замороженный, как и дорога (§12.256).
        let traits = match m.gone {
            true => Crew {
                road_cut,
                work_toll: m.toll,
                abilities: m.abilities,
                toll_grants: 0,
                collectors: m.gather,
                paws: 100,
                sweep: false,
                load: m.load,
                stint: m.stint,
            },
            false => (hands.iter())
                .fold(Crew::default(), |a, c| Crew {
                    road_cut,
                    work_toll: a.work_toll.max(c.kit.work_toll),
                    abilities: a.abilities | c.kit.abilities,
                    toll_grants: a.toll_grants | c.kit.toll_grants,
                    collectors: a.collectors + c.kit.collectors,
                    paws: a.paws + c.kit.paws,
                    sweep: a.sweep || c.kit.sweep,
                    // Несут все, а не одни работники (§12.650).
                    load: all.iter().map(|c| c.kit.load).sum(),
                    stint: m.stint,
                })
                .fielded(rule.map_or(0, |r| r.abilities), active),
        };
        Party {
            all,
            hands,
            road_cut,
            traits,
        }
    }
}

/// Сроки вылазки: до выхода — всё, что обещал заказ, дальше — остаток. `len` — шаг
/// отряда, `link` — его связь в процентах.
fn trip_times(
    m: &Mission,
    rule: Option<&MissionRule>,
    party: &Party,
    len: i32,
    link: i32,
    sites: &SiteRules,
) -> Times {
    let (paws, traits) = (party.hands.len(), party.traits);
    // До ухода срок ещё не замёрз (`span` = 0): берём его по нынешнему составу тем
    // же выражением, каким он замёрзнет (§12.70).
    let total = match m.span {
        0 => rule.map_or(0, |r| duration(r, paws, traits)),
        frozen => frozen,
    };
    let left = trip_left(m, len, sites);
    let (task, road, eta) = match rule {
        _ if m.gone => {
            let (task, road) = match m.done() {
                true => (0, 0),
                false => (
                    crate::missions::task_left(&m.field, len, link),
                    crate::missions::road_there(&m.field, len, sites, link),
                ),
            };
            (
                task,
                road,
                linked_span(road_left(m, len, sites), left, link),
            )
        }
        Some(r) => {
            let work = field_work(r, paws, traits);
            let led = led_time(r, sites, len);
            let walk = crate::missions::travel_there(r, sites, len, traits);
            (
                work + linked_span(led, led, link),
                linked_span(walk, walk, link),
                linked_span(total - work, total, link),
            )
        }
        // Без заказа — дорога до гекса и домой, как в `Sim::go_snap` (§12.618).
        None => m.heading().map_or((0, 0, total), |to| {
            let (home, ground) = (sites.1, &sites.2);
            let linked = |walk| linked_span(walk, walk, link);
            let there = linked(field_road(ground, len, home, to));
            (0, there, there + linked(field_road(ground, len, to, home)))
        }),
    };
    Times {
        left,
        total,
        eta,
        task,
        road,
    }
}
