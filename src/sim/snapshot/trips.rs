//! Вылазки и группы в снимке.

use crate::components::*;
use crate::hex::{Hex, spot_code};
use crate::missions::{
    Crew, crew_danger, crew_force, crew_traits, duration, field_phase, field_work, guide_of,
    guide_value, hex_len, led_time, linked_span, outcome, road_left, squad_label, trail, trip_left,
};
use crate::relay::road_boost;
use crate::sim::Sim;
use crate::sites::spot_danger;
use crate::skills::{SKILL_RAID, level_of};
use crate::snapshot::{FieldSnap, MissionSnap, NodeSnap};
use bevy_ecs::prelude::*;

/// Кот отряда: чей, `id`, ушёл ли, сила, спит ли, ступень проводника, сырая
/// реакция и приборы.
type Member = (Entity, String, bool, i32, bool, i32, i32, Crew);

impl Sim {
    /// Отряды поимённо: с §12.152 у каждого гаража свой состав, и панель
    /// обязана называть его словом — иначе кнопка вылазки берёт отряд ниоткуда.
    pub(super) fn team_snaps(&mut self) -> Vec<NodeSnap> {
        let plan = self.outfit_plan();
        let keys = self.squad_keys();
        let labels = self.squad_labels();
        keys.into_iter()
            .zip(labels)
            .map(|((x, y), name)| {
                let named = name != squad_label(y as usize, "");
                self.node_snap(x, y, name, named, &plan)
            })
            .collect()
    }

    /// Вылазки — собирающиеся и ушедшие, с прогнозом по нынешнему составу.
    pub(crate) fn mission_snaps(&mut self) -> Vec<MissionSnap> {
        // Полевой отряд (§12.498) — до основного блока: ворота считают
        // методы фасада, а там живые заёмы ресурсов.
        let fields: Vec<(Entity, Option<FieldSnap>, String)> = {
            let mut q = self.world.query_filtered::<Entity, With<Mission>>();
            let all: Vec<Entity> = q.iter(&self.world).collect();
            all.into_iter().map(|e| self.field_snap(e)).collect()
        };
        let links: Vec<(Entity, i32)> = (fields.iter())
            .map(|&(e, ..)| (e, self.trip_boost(e)))
            .collect();
        let mut missions = Vec::new();
        // Надбавка за очаг по каждому участку — снятая **числами**, а не
        // ссылкой: дальше идут `world.query`, а живой заём ресурса не даёт
        // взять мир мутабельно. Тем же выражением, что и на возвращении.
        let spot_extra: Vec<(Hex, i32)> = {
            let brules = self.world.resource::<BlightRules>();
            let sites = self.world.resource::<SiteRules>();
            let blights = self.world.resource::<Blights>();
            blights
                .cells
                .keys()
                .map(|&at| (at, spot_danger(brules, sites, blights, Some(at))))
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
        let lair_rules = self.world.resource::<LairRules>();
        let lairs = self.world.resource::<Lairs>();
        for (e, m) in q.iter(&self.world) {
            // Ступень логова — та же, по какой посчитает `run_missions`.
            let ranked = rules.0.get(m.def).map(|r| {
                let rank = crate::lairs::mission_rank(m, lairs);
                crate::lairs::ranked(r, lair_rules, Some(rank))
            });
            // Дорога зачистки — до её гекса (§12.508), как на уходе.
            let aimed_rule = ranked
                .as_deref()
                .map(|r| crate::missions::aimed(r, sites, field_rules, m.spot));
            let rule = aimed_rule.as_deref();
            let mine = || members.iter().filter(move |&&(owner, ..)| owner == e);
            // Опасность, какой её встретит **этот** отряд: проводник режет
            // её тем же выражением, что и на возвращении (§12.70,
            // инвариант 14). Наружу едет уже урезанная — игрок должен
            // видеть то, с чем коты столкнутся, а исходную рядом показывает
            // панель по `danger_base`.
            // Надбавка за очаг: цель у идущей вылазки заморожена
            // (§12.198), а ступень берётся свежая — отряд встретит то, что
            // выросло, пока он шёл.
            let extra = m
                .spot
                .and_then(|c| spot_extra.iter().find(|(at, _)| *at == c))
                .map_or(0, |&(_, e)| e);
            let base = rule.map_or(0, |r| r.danger + extra);
            // Исход — по работникам (§12.522), тропы — по всему отряду.
            let hands = || mine().filter(|(_, id, ..)| m.works(id));
            let guide = hands().map(|&(.., g, _, _)| g).max().unwrap_or(0);
            // Тропы и прибор отряда (§12.256). Перки не меняются, а вот
            // прибор провал ломает на конце работы — поэтому у ушедшего
            // признак сбора берётся замороженный, как и дорога.
            let road_cut = mine().map(|(.., c)| c.road_cut).max().unwrap_or(0);
            let joined = hands().fold(Crew::default(), |a, &(.., c)| Crew {
                road_cut,
                work_toll: a.work_toll.max(c.work_toll),
                abilities: a.abilities | c.abilities,
                toll_grants: a.toll_grants | c.toll_grants,
                collectors: a.collectors + c.collectors,
                paws: a.paws + c.paws,
                sweep: a.sweep || c.sweep,
            });
            let traits = match m.gone {
                false => joined.fielded(rule.map_or(0, |r| r.abilities), active),
                true => Crew {
                    road_cut,
                    work_toll: m.toll,
                    abilities: m.abilities,
                    toll_grants: 0,
                    collectors: m.gather,
                    paws: 100,
                    sweep: false,
                },
            };
            let paws = mine().count();
            let danger = rule.map_or(0, |r| crew_danger(r, extra, guide, paws));
            // Связь входит в **ту же** силу, что и отряд, и считается тем же
            // выражением, что на возвращении (§12.60, инвариант 14). Число
            // это «что будет, если связь оборвётся прямо сейчас»: она копится
            // за тик, поэтому прогноз честно растёт вместе с ней.
            // Полный срок до ухода ещё не посчитан (`span` = 0): прогноз
            // берёт его по тому составу, который сейчас в отряде, — тем же
            // выражением, каким срок замёрзнет на уходе (§12.70).
            let span = match m.span {
                0 => rule.map_or(0, |r| duration(r, hands().count(), traits)),
                frozen => frozen,
            };
            // Шаг — по составу, как у самой ходьбы (`field_step`): у вышедших без
            // заказа `Mission::cut` ещё пуст.
            let len = hex_len(field_rules.step(), road_cut);
            let road = trail(m, len, sites);
            // С §12.277 связь в силу не входит: она режет дорогу, и
            // в снимок едет числом уже срезанных тиков (`comms`).
            let comms = m.saved;
            let raw = hands().map(|&(.., force, _, _, _, _)| force);
            let force: i32 = match rule {
                Some(r) => crew_force(r, raw),
                None => raw.sum(),
            };
            let mut out = outcome(danger, force);
            // Отработавший отряд несёт домой уже посчитанный исход
            // (§12.244): прогноз тут больше не прогноз, а факт, и очаг,
            // выросший за дорогу назад, его не двигает.
            if let Some(v) = m.verdict {
                out.share = v.share;
                out.failed = v.failed;
            }
            // Время самого заказа (§12.609, §12.610): до выхода — всё, дальше — остаток. И
            // оно, и дорога — со связью (§12.611).
            let link = links.iter().find(|(l, _)| *l == e).map_or(0, |&(_, b)| b);
            let left = trip_left(m, len, sites);
            let (task_left, eta) = match rule {
                _ if m.gone => {
                    let task = match m.done() {
                        true => 0,
                        false => crate::missions::task_left(&m.field, len, link),
                    };
                    (task, linked_span(road_left(m, len, sites), left, link))
                }
                Some(r) => {
                    let work = field_work(r, hands().count(), traits);
                    let led = led_time(r, sites, len);
                    let task = work + linked_span(led, led, link);
                    (task, linked_span(span - work, span, link))
                }
                None => (0, span),
            };
            let road_span = match rule {
                _ if m.done() => 0,
                _ if m.gone => crate::missions::road_there(&m.field, len, sites, link),
                Some(r) => {
                    let walk = crate::missions::travel_there(r, sites, len, traits);
                    linked_span(walk, walk, link)
                }
                None => 0,
            };
            let (field, field_why) = fields
                .iter()
                .find(|(f, ..)| *f == e)
                .map(|(_, f, why)| (f.clone(), why.clone()))
                .unwrap_or_default();
            missions.push(MissionSnap {
                field,
                field_why,
                def: i32::try_from(m.def).unwrap_or(-1),
                // Ключ вылазки (§12.469): ведущий отряд, а без отрядов — стол.
                // По нему вид узнаёт вылазку отряда и радиста на брифинге.
                x: m.key().0,
                y: m.key().1,
                left,
                total: span,
                eta,
                link,
                task_left,
                road_span,
                back_span: eta - task_left - road_span,
                squad: mine().map(|(_, id, ..)| id.clone()).collect(),
                workers: hands().map(|(_, id, ..)| id.clone()).collect(),
                size: rule.map_or(0, |r| r.squad),
                away: mine().any(|&(_, _, away, ..)| away),
                march: m.exit.is_some() && !mine().any(|&(_, _, away, ..)| away),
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
                resting: mine().any(|&(.., resting, _, _, _)| resting),
                strength: out.strength,
                danger,
                danger_base: base,
                // Проводник — кот с лучшей ступенью; ничью решает `id`,
                // потому что порядок обхода ECS недетерминирован (§11).
                // Ничью решает сырая реакция, потом `id` — то же правило,
                // что у `node_guide` (§12.70).
                guide: hands()
                    .filter(|&&(.., g, _, _)| g > 0 && g == guide)
                    .map(|(_, id, .., raw, _)| (-raw, id.clone()))
                    .min()
                    .map(|(_, id)| id)
                    .unwrap_or_default(),
                share: out.share,
                failed: out.failed,
                patron: rule.and_then(|r| r.patron).map_or(-1, |f| f as i32),
                against: rule.and_then(|r| r.against).map_or(-1, |f| f as i32),
                // Той же долей, что и добыча: прогноз и результат — одно
                // выражение, иначе игрок увидит одно, а получит другое.
                standing: rule.map_or(0, |r| r.standing) * out.share / 100,
                // Вылазка за своим возвращает не добычу, а кота, и панель
                // обязана говорить об этом иначе: «добыча 50 %» под именем
                // спасательной вылазки читается как «половина кота» (§12.40).
                rescue: rule.is_some_and(|r| r.rescue),
                solo: m.solo && m.crew.is_none(),
                joined: m.joined.clone(),
                comms,
                manned: manned.iter().any(|(key, ..)| *key == m.key()),
                operator: manned
                    .iter()
                    .find(|(key, ..)| *key == m.key())
                    .map(|(_, id, _)| id.clone())
                    .unwrap_or_default(),
                boost: road_boost(
                    manned
                        .iter()
                        .filter(|(key, ..)| *key == m.key())
                        .map(|(.., gain)| gain)
                        .sum(),
                ),
                trails: traits.road_cut,
                samples: traits.work_toll,
                gather: rule.map_or(100, |r| crate::missions::gather(traits, r.squad_max)),
                // Отработали — место уже убыло, и итог это выплаченное.
                fame: rule.map_or(0, |r| match m.verdict {
                    Some(_) => m.fame,
                    None => {
                        let items = self.world.resource::<ItemRules>();
                        let portion = self.mission_portion(m, r);
                        crate::missions::order_fame(items, traits, r, &portion) * out.share / 100
                    }
                }),
                fame_paid: m.fame,
                loot: rule.map_or_else(Vec::new, |r| {
                    let items = self.world.resource::<ItemRules>();
                    // Отработали — порция уже взята с места (§12.546), и
                    // добыча это сама ноша: доля в ней сосчитана.
                    if m.verdict.is_some() {
                        return m.field.carried.clone();
                    }
                    self.mission_portion(m, r)
                        .into_iter()
                        .map(|(i, n)| {
                            (
                                i,
                                crate::missions::loot_count(items, traits, i, n, r.squad_max),
                            )
                        })
                        .collect()
                }),
            });
        }
        missions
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
            .map(|(id, squad, away, skills, gear, rest, stats, perks)| {
                let force = 1
                    + raid.map_or(0, |s| level_of(skill_rules, skills, s))
                    + items.force_of_gear(gear);
                (
                    squad.0,
                    id.0.clone(),
                    away.is_some(),
                    force,
                    rest.is_some(),
                    guide_of(stat_rules, stats),
                    guide_value(stat_rules, stats),
                    // Тропы и прибор — тем же `crew_traits`, что на уходе
                    // (§12.256); у отряда они складываются «или».
                    crew_traits(items, perk_rules, [(perks, gear)]),
                )
            })
            .collect();
        // Порядок состава — по `id`: обход ECS меняется, когда кот получает
        // или теряет компонент, и имена отряда переставлялись бы в подписи.
        members.sort_unstable_by(|a, b| a.1.cmp(&b.1));

        members
    }
}
