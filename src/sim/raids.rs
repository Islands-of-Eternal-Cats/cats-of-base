//! Вылазки: заявка, сбор, отмена, запас места.

use super::{Sim, WorkerPick};
use crate::components::*;
use crate::hex::{Hex, spot_of};
use crate::map::BaseMap;
use crate::missions::{Crew, Readiness, gather_squad, nearest_exit, sway};
use crate::save::note;
use crate::sites::{aim_of, targets_of};
use crate::snapshot::ReserveSnap;
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use wasm_bindgen::prelude::*;

/// Отказ заявке тегом; слово подбирает вид (`RAID_WHY` в `hq/cards.js`).
/// Полный список — у `Sim::node_gate`.
pub(crate) type Refusal = &'static str;

/// Заявка, прошедшая все ворота: осталось записать её в мир (`Sim::commit`).
pub(super) struct Sortie {
    def: usize,
    /// Стол брифинга, а у заявки без стола — ближайший шлюз.
    node: (i32, i32),
    solo: bool,
    aim: Option<usize>,
    spot: Option<Hex>,
    /// Ведущая группа; пусто — идут свободные коты.
    key: Option<(i32, i32)>,
    /// Прочие группы того же отряда.
    joined: Vec<(i32, i32)>,
    /// Ведёт правило: разовых выборов игрока такая заявка не тратит.
    pub(super) ruled: bool,
    /// Идёт наверняка (`Mission::sure`): выбрала сама группа, а не игрок.
    pub(super) sure: bool,
    party: Party,
}

/// Состав заявки (`Sim::launch_party`).
struct Party {
    /// Все, кого берут, и клетка каждого.
    crew: Vec<(Entity, (i32, i32))>,
    /// Кого можно поднять сразу; прочих ждёт сбор.
    ready: Vec<Entity>,
    /// `crew` без клеток.
    cats: Vec<Entity>,
    /// Кто работает на заказе (§12.522).
    workers: Vec<Entity>,
}

#[wasm_bindgen]
impl Sim {
    /// Сколько вылазок идёт прямо сейчас (§12.59: их столько, сколько узлов
    /// связи). Слот занимает сама миссия, а не кто-то за неё. Близнецов у неё
    /// больше нет: у торговли слот стал местом (`free_post_cell`, §12.68), у
    /// производства — тоже (`free_shop_cell`, §12.96), а вылазка осталась
    /// последней, кто считает работы, а не ячейки.
    fn raids_running(&mut self) -> usize {
        // Одиночка (§12.349) слота не занимает: стола у него нет.
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world).map(Mission::slots).sum()
    }

    /// Сколько столов занято: вылазками и группами с обязанностями, которые
    /// держат стол и дома (§12.525).
    pub(super) fn tables_busy(&mut self) -> usize {
        let raids = self.raids_running();
        let out: Vec<(i32, i32)> = {
            let mut q = self.world.query::<&Mission>();
            q.iter(&self.world)
                .filter(|m| !m.solo)
                .map(|m| m.node)
                .collect()
        };
        let rules = &self.world.resource::<AutoRaids>().0;
        let held = rules
            .iter()
            .filter_map(|r| r.table)
            .filter(|t| !out.contains(t))
            .count();
        raids + held
    }

    /// Вылазка по этому заказу, если она уже идёт, — и та, что несёт добычу
    /// домой: ещё не отработавшая первой, такая одна (§12.59, §12.563). По нему
    /// же её и отменяют, потому что порядок обхода сущностей
    /// ECS недетерминирован (§11). У заказа мастерской ключ с §12.96 другой —
    /// клетка (`order_at`): заказов на один рецепт бывает несколько.
    pub(crate) fn mission_of(&mut self, def: usize) -> Option<Entity> {
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .filter(|(_, m)| m.def == def)
            .min_by_key(|(_, m)| (m.done(), m.gone, m.node))
            .map(|(e, _)| e)
    }

    /// Гексы, куда по этому заказу уже идёт отряд (§12.315, §12.495).
    fn spots_taken(&mut self, def: usize) -> Vec<Hex> {
        let mut q = self.world.query::<&Mission>();
        q.iter(&self.world)
            .filter(|m| m.def == def && !m.done())
            .filter_map(|m| m.spot)
            .collect()
    }

    /// Есть ли кого спасать: хоть один кот остался в плену (§12.40).
    ///
    /// Кого уже ведут домой, спасать не надо (§12.563): свободны пленные станут
    /// только на базе, а заказ спасатели отпустили сразу.
    pub(super) fn has_captive(&mut self) -> bool {
        let mut q = self.world.query::<&Mission>();
        if q.iter(&self.world).any(|m| m.field.rescued) {
            return false;
        }
        let mut q = self.world.query_filtered::<Entity, With<Captive>>();
        q.iter(&self.world).next().is_some()
    }

    /// Заказ глазами цели: дорога — до её гекса (`aimed`, §12.508), а у логова
    /// и числа — по его ступени (§12.552).
    pub(crate) fn rule_at(&self, def: usize, spot: Option<Hex>) -> Option<MissionRule> {
        let rule = self.world.resource::<MissionRules>().0.get(def)?;
        let rank = crate::places::rank_of(rule, self.world.resource::<MapPlaces>(), spot);
        let ranked = crate::places::ranked(rule, self.world.resource::<PlaceRules>(), rank);
        let (sites, field) = (
            self.world.resource::<SiteRules>(),
            self.world.resource::<FieldRules>(),
        );
        Some(crate::missions::aimed(&ranked, sites, field, spot).into_owned())
    }

    /// Гекс, на который пошла бы заявка без названной цели (`aim_of`).
    pub(super) fn spot_now(&self, def: usize) -> Option<Hex> {
        aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            None,
        )
        .and_then(|(_, spot)| spot)
    }

    /// Заказ глазами этой цели.
    pub(super) fn order_now(&self, def: usize) -> Option<MissionRule> {
        self.rule_at(def, self.spot_now(def))
    }

    /// `order_now` по всем заказам: по ним считаются прогнозы карточек.
    pub(super) fn orders_now(&self) -> Vec<MissionRule> {
        (0..self.world.resource::<MissionRules>().0.len())
            .filter_map(|def| self.order_now(def))
            .collect()
    }

    /// Порция следующего выполнения при полной доле (§12.349, §12.546) — то же
    /// `Reserves::portion`, что и в `run_missions`.
    ///
    /// Что обещано отрядам, которые место уже разбирают, сюда не входит
    /// (§12.564). Здесь и ниже `rule` — глазами цели `at` (`rule_at`).
    pub(crate) fn raid_portion(
        &self,
        at @ (def, _): Pitch,
        rule: &MissionRule,
    ) -> Vec<(usize, i32)> {
        let turn = self.world.resource::<RaidTally>().of(def);
        let mut portion = rule.loot_for(turn).to_vec();
        if rule.reserve > 0 {
            for (item, left) in self.raid_claims(at, rule, None).rest {
                for p in portion.iter_mut().filter(|p| p.0 == item) {
                    p.1 = p.1.min(left);
                }
            }
        }
        portion
    }

    /// Порция этого отряда: место с запасом — по ноше (§12.650), прочее — `raid_portion`.
    /// `crew` — уже `fielded` под заказ.
    pub(super) fn crew_portion(
        &self,
        at: Pitch,
        rule: &MissionRule,
        crew: Crew,
    ) -> Vec<(usize, i32)> {
        match crew.load.filter(|_| rule.reserve > 0) {
            Some(load) => crate::missions::pack_load(
                self.world.resource::<ItemRules>(),
                crew,
                rule,
                &self.raid_claims(at, rule, None).rest,
                load,
            ),
            None => self.raid_portion(at, rule),
        }
    }

    /// Заказ глазами отряда с такой ношей (§12.650, `missions::hauled`): по нему считают
    /// срок, плату и запас хода. `crew` — уже `fielded`, `cats` — сколько котов в
    /// отряде: плату делят все (§12.667).
    pub(super) fn hauled_order(
        &self,
        at: Pitch,
        rule: &MissionRule,
        crew: Crew,
        cats: usize,
    ) -> MissionRule {
        if rule.reserve <= 0 || rule.hauled.is_some() {
            return rule.clone();
        }
        let portion = self.crew_portion(at, rule, crew);
        let items = self.world.resource::<ItemRules>();
        crate::missions::hauled(items, crew, cats, rule, &portion).into_owned()
    }

    /// То же для идущей вылазки: порция — та, с какой она начинала.
    pub(super) fn mission_order(
        &self,
        m: &Mission,
        rule: &MissionRule,
        cats: usize,
    ) -> MissionRule {
        let portion = self.mission_portion(m, rule);
        let items = self.world.resource::<ItemRules>();
        crate::missions::hauled(items, crate::missions::frozen(m), cats, rule, &portion)
            .into_owned()
    }

    /// Сколько ждать прохода отряду, который придёт на место через `comes` тиков
    /// (§12.650); `me` — его вылазка, если она уже есть. Тех, кто ещё собирается на
    /// базе, не считаем: когда они выйдут, неизвестно.
    pub(crate) fn wait_at(
        &self,
        at: Pitch,
        rule: &MissionRule,
        comes: i32,
        paws: usize,
        me: Option<Entity>,
    ) -> i32 {
        use crate::missions::{Guest, has_passage, hex_len, passage_wait, road_there};
        if !has_passage(rule) {
            return 0;
        }
        let (Some(mut missions), Some(mut cats)) = (
            self.world.try_query::<(Entity, &Mission)>(),
            self.world.try_query::<(&Squad, &UnitId)>(),
        ) else {
            return 0;
        };
        let sites = self.world.resource::<SiteRules>();
        let step = self.world.resource::<FieldRules>().step();
        let turn_of = |m: &Mission, comes| (comes, std::cmp::Reverse(m.field.waited), m.key());
        let mine = me
            .and_then(|e| self.world.get::<Mission>(e))
            .filter(|m| m.pitch() == at)
            .map(|m| turn_of(m, comes));
        let mut inside = Vec::new();
        let mut ahead = Vec::new();
        for (e, m) in missions.iter(&self.world) {
            if Some(e) == me || m.pitch() != at || !m.gone || m.done() {
                continue;
            }
            let works = cats.iter(&self.world);
            let paws = works.filter(|(s, id)| s.0 == e && m.works(&id.0)).count();
            if m.field.working() {
                let work = m.field.work;
                inside.push(Guest {
                    comes: 0,
                    work,
                    paws,
                });
                continue;
            }
            let there = road_there(&m.field, hex_len(step, m.cut), sites, 0);
            let turn = turn_of(m, there);
            if mine.map_or(there <= comes, |mine| turn < mine) {
                let work = m.field.work_span;
                ahead.push((
                    turn,
                    Guest {
                        comes: there,
                        work,
                        paws,
                    },
                ));
            }
        }
        ahead.sort_unstable_by_key(|&(turn, _)| turn);
        let ahead: Vec<Guest> = ahead.into_iter().map(|(_, g)| g).collect();
        let me = Guest {
            comes,
            work: 0,
            paws,
        };
        passage_wait(rule.squad_max, &inside, &ahead, me)
    }

    /// Кому сколько обещано на месте с запасом (§12.564); `but` — ключ вылазки,
    /// которую не считать.
    pub(super) fn raid_claims(
        &self,
        at @ (def, spot): Pitch,
        rule: &MissionRule,
        but: Option<(i32, i32)>,
    ) -> crate::missions::Claims {
        let mut q = self.world.try_query::<&Mission>();
        let missions: Vec<&Mission> = q
            .as_mut()
            .map(|q| q.iter(&self.world).collect())
            .unwrap_or_default();
        let (reserves, places) = (
            self.world.resource::<Reserves>(),
            self.world.resource::<MapPlaces>(),
        );
        crate::missions::claims(
            at,
            rule,
            self.world.resource::<RaidTally>().of(def),
            Stock::of(reserves, places, def, rule, spot),
            self.world.resource::<ItemRules>(),
            self.world.resource::<FieldRules>().step(),
            self.world.resource::<SiteRules>(),
            missions
                .into_iter()
                .filter(|m| but.is_none_or(|k| m.key() != k)),
        )
    }

    /// Можно ли разбирать место вместе с теми, кто там уже есть (§12.564): у
    /// него есть запас, и после них что-то останется. Одно выражение на заявку,
    /// полевой приказ и снимок.
    pub(crate) fn raid_is_shared(
        &self,
        at: Pitch,
        rule: &MissionRule,
        me: Option<(i32, i32)>,
    ) -> bool {
        rule.reserve > 0
            && Reserves::worth(
                &self.raid_claims(at, rule, me).rest,
                rule,
                self.world.resource::<ItemRules>(),
            )
    }

    /// Занят ли заказ другим отрядом (§12.59); `me` — вылазка, которая
    /// спрашивает. У зачистки и логова ключ — пара (заказ, гекс): в один гекс
    /// двое не идут, в разные — идут (§12.315, §12.495).
    ///
    /// Отработавший отряд заказа не держит (§12.563), а место с запасом
    /// разбирают вместе, пока на нём есть что обещать следующему (§12.564).
    pub(super) fn order_taken(
        &mut self,
        def: usize,
        rule: &MissionRule,
        spot: Option<Hex>,
        me: Option<Entity>,
    ) -> bool {
        let per_site = rule.targeted();
        let mut q = self.world.query::<(Entity, &Mission)>();
        let held = q.iter(&self.world).any(|(e, m)| {
            Some(e) != me && m.def == def && !m.done() && (!per_site || m.spot == spot)
        });
        let key = me
            .and_then(|e| self.world.get::<Mission>(e))
            .map(Mission::key);
        held && !self
            .rule_at(def, spot)
            .is_some_and(|rule| self.raid_is_shared((def, spot), &rule, key))
    }

    /// Порция идущей вылазки — та, с которой отряд начинал: остаток места
    /// вместе с уже собранным (§12.548).
    pub(crate) fn mission_portion(&self, m: &Mission, rule: &MissionRule) -> Vec<(usize, i32)> {
        if rule.reserve > 0
            && let Some(mine) = self.raid_claims(m.pitch(), rule, None).of(m.key())
        {
            return mine.clone();
        }
        let turn = self.world.resource::<RaidTally>().of(m.def);
        self.stock_at(m.pitch(), rule).portion(rule, turn, &m.got)
    }

    /// Что ещё лежит на этом месте (§12.546, §12.651).
    pub(crate) fn stock_at(&self, (def, spot): Pitch, rule: &MissionRule) -> Stock {
        let (reserves, places) = (
            self.world.resource::<Reserves>(),
            self.world.resource::<MapPlaces>(),
        );
        Stock::of(reserves, places, def, rule, spot)
    }

    /// Что лежит на месте — для карточки и карты (§12.546), на глаз (§12.698). У логова
    /// запаса нет: там лежит добыча ступени.
    pub(super) fn reserve_snap(&self, at: Pitch, rule: &MissionRule) -> Option<ReserveSnap> {
        if !rule.by_eye() {
            return None;
        }
        let eye = self.world.resource::<UnitRules>();
        let count = |rows: &[(usize, i32)]| rows.iter().map(|r| r.1).sum::<i32>();
        if rule.reserve <= 0 {
            let (size, left) = eye.by_eye(&rule.loot, 1);
            return Some(ReserveSnap {
                left,
                size,
                ..ReserveSnap::default()
            });
        }
        let stock = self.stock_at(at, rule);
        let empty = stock.empty(rule, self.world.resource::<ItemRules>());
        let left = stock.0;
        let topped = rule
            .loot
            .iter()
            .all(|l| left.contains(&(l.0, l.1 * rule.reserve)));
        let reserves = self.world.resource::<Reserves>();
        let age = reserves.0.get(&at.0).map_or(0, |r| r.age);
        Some(ReserveSnap {
            size: if empty { 0 } else { eye.amount(count(&left)) },
            claimed: count(&left) > count(&self.raid_claims(at, rule, None).rest),
            next: match !topped {
                true => rule.regrows.saturating_sub(age),
                false => 0,
            },
            left: commonest_first(&rule.loot)
                .into_iter()
                .filter(|i| left.iter().any(|l| l.0 == *i && l.1 > 0))
                .collect(),
        })
    }

    /// Сколько котов ещё возьмёт заказ без своего места (§12.363): предел
    /// `squad_max` минус все, кто записан в идущие по нему вылазки. На
    /// «Пошарить рядом» ходят разом и отряды, и свободные коты, сколько угодно
    /// вылазок, — лишь бы котов в них вместе было не больше предела заказа.
    /// Одно выражение на заявку (`launch_at`) и снимок (`RaidSnap::room`);
    /// у прочих заказов `None` — там вылазка одна на заказ (§12.59).
    pub(crate) fn nearby_room(&mut self, def: usize) -> Option<usize> {
        let rule = self.world.resource::<MissionRules>().0.get(def)?;
        if !rule.nearby() {
            return None;
        }
        let most = rule.squad_max;
        // С §12.522 места занимают работники: ждущих рядом заказ не считает.
        let mut q = self.world.query::<(&Squad, &UnitId)>();
        let taken = q
            .iter(&self.world)
            .filter(|(s, id)| {
                self.world
                    .get::<Mission>(s.0)
                    .is_some_and(|m| m.def == def && !m.done() && m.works(&id.0))
            })
            .count();
        Some(most.saturating_sub(taken))
    }

    /// Чей найм закроет полный успех этого заказа (§12.272): кандидаты, открытые
    /// сейчас, которым сдвинутая репутация перестанет доверять. Сдвиг считает
    /// тот же `sway`, что и конец работы отряда, — с полной долей, потому что
    /// это и есть край, к которому игрок целится.
    pub(crate) fn raid_drops(&mut self, def: usize) -> Vec<usize> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Vec::new();
        };
        if rule.against.is_none() || rule.standing <= 0 {
            return Vec::new();
        }
        let mut after = self.world.resource::<Standing>().clone();
        sway(
            &mut after,
            self.world.resource::<FactionRules>(),
            &rule,
            100,
        );
        let needs: Vec<_> = self
            .world
            .resource::<RecruitRules>()
            .0
            .iter()
            .map(|r| r.needs.clone())
            .collect();
        (0..needs.len())
            .filter(|&r| self.recruit_is_open(r) && !self.recruit_is_hired(r))
            .filter(|&r| !after.covers(&needs[r]))
            .collect()
    }

    /// Отряд миссии: кто в нём и ушёл ли он уже с базы.
    pub(crate) fn crew_of(&mut self, mission: Entity) -> Vec<(Entity, bool)> {
        let mut q = self.world.query::<(Entity, &Squad, Option<&Away>)>();
        q.iter(&self.world)
            .filter(|(_, squad, _)| squad.0 == mission)
            .map(|(e, _, away)| (e, away.is_some()))
            .collect()
    }

    /// Снять миссию и освободить весь её отряд. Зовётся и по кнопке «Отозвать»,
    /// и когда игрок уводит бойца приказом: состав выбран поимённо, заменить
    /// выбывшего некем, а молча зависшая вылазка хуже честного роспуска.
    pub(super) fn disband(&mut self, mission: Entity) {
        self.dismiss_crew(mission);
        self.world.entity_mut(mission).despawn();
    }

    /// Отпустить котов вылазки — первая половина отмены, одна на роспуск и на
    /// новый приказ собирающемуся отряду (`reassign`). Отдаёт, кого отпустили.
    pub(super) fn dismiss_crew(&mut self, mission: Entity) -> Vec<Entity> {
        let cats: Vec<Entity> = self.crew_of(mission).into_iter().map(|(e, _)| e).collect();
        for &cat_e in &cats {
            self.world
                .entity_mut(cat_e)
                .remove::<(Squad, Path, Stride)>();
        }
        cats
    }

    /// Отправить названных котов на миссию `def` (индекс в палитре `map_meta`).
    ///
    /// **Отряд выбирает игрок, поимённо** — единственная работа, где исполнитель
    /// не раздаётся симуляцией (§12.23). Причина одна: от состава зависит исход.
    /// Недокомплект разрешён (§12.113): минимум вилки — рекомендация, а не
    /// допуск, и платит за него сам игрок — долей добычи и сроком. Безусловный
    /// минимум остался у вылазки за своим: им меряется обратимость плена.
    ///
    /// Заявка снимает с выбранных текущие задачи — как приказ игрока (§12.15):
    /// решение отправить кота в поле весомее начатой им стройки. **Кроме сна**
    /// (§12.51): пока включено «Беречь себя», спящий боец досыпает своё, а
    /// отряд его ждёт — ровно так же, как ждёт истощённого (§12.23). Иначе
    /// выключатель отменял бы только второй порог, а вылазка поднимала бы кота
    /// с лежанки в обход обоих.
    ///
    /// **Вылазок идёт столько, сколько узлов связи** (§12.59): узел — это слот,
    /// как мастерская для заказа и пост для сделки (§12.55). Ноль узлов — ноль
    /// вылазок, исключения «одна всегда бесплатна» нет: она сделала бы первый
    /// узел бесполезным, а правило — правилом с оговоркой.
    ///
    /// **Двух вылазок по одному заказу не бывает.** Отменять их пришлось бы по
    /// номеру в списке, а порядок обхода сущностей ECS недетерминирован (§11) —
    /// та же причина, по которой заказ отменяется по рецепту (§12.55). Читается
    /// это и без кода: заказ у фракции уже взят.
    ///
    /// Вернёт false, если миссии нет, все узлы заняты, эта вылазка уже идёт,
    /// состав не тот или до общего шлюза дойдут не все.
    ///
    /// **Наружу эта форма не ходит** (§12.61): в интерфейсе состав живёт на узле,
    /// и `launch_node` — единственная кнопка. Здесь она осталась примитивом, на
    /// котором стоят тесты механики: «этот отряд, любой свободный узел».
    #[cfg(test)]
    pub(crate) fn launch(&mut self, def: usize, units: Vec<String>) -> bool {
        note(&mut self.world, format!("launch {def} {}", units.join(",")));
        self.launch_legacy(def, units, None)
    }

    /// То же, но на гекс названного участка (§12.198, §12.495) — для тестов
    /// зачистки.
    #[cfg(test)]
    pub(crate) fn launch_to(&mut self, def: usize, units: Vec<String>, site: usize) -> bool {
        note(&mut self.world, format!("launch_to {def} {site}"));
        let spot = crate::sites::site_hex(self.world.resource::<SiteRules>(), site);
        self.launch_legacy(def, units, spot.or(Some([i32::MIN / 2, 0])))
    }

    /// То же, но на любой гекс карты (§12.495).
    #[cfg(test)]
    pub(crate) fn launch_spot(&mut self, def: usize, units: Vec<String>, spot: Hex) -> bool {
        self.launch_legacy(def, units, Some(spot))
    }

    /// Тестовая форма заявки (§12.469): стол — первый свободный, а отряд —
    /// тот, которого звали этим столом (`Team::alias`), заведённый, если его
    /// нет: тесты до §12.469 сажали радиста «к столу» и отправляли котов
    /// списком, то есть отрядом стола. Сам стол с §12.470 отряда не приводит.
    #[cfg(test)]
    fn launch_legacy(&mut self, def: usize, units: Vec<String>, site: Option<Hex>) -> bool {
        self.crew_key = self
            .free_node_cell(None)
            .and_then(|t| self.squad_at(t.0, t.1, true));
        let ok = self.launch_at(def, units, None, site, false);
        self.crew_key = None;
        ok
    }

    /// Кого игрок отметил в «Окрестностях» штаба (§12.349): только для
    /// прогноза карточек, мир не меняет.
    pub fn set_nearby_pick(&mut self, units: Vec<String>) {
        self.nearby_pick = units;
    }

    /// Поставить котов работать на заказ (§12.522) — выбор игрока в карточке;
    /// пустой список возвращает выбор ядру. `crew` — отряд, для которого
    /// выбирали: сменился состав — выбор больше не действует, иначе взятый в
    /// подмогу кот молча вставал бы в ждущие. Мир не меняет.
    pub fn set_workers(&mut self, def: usize, units: Vec<String>, mut crew: Vec<String>) {
        note(
            &mut self.world,
            format!("set_workers {def} {}", units.join(",")),
        );
        if units.is_empty() {
            self.worker_pick.remove(&def);
        } else {
            crew.sort_unstable();
            self.worker_pick.insert(def, WorkerPick { units, crew });
        }
    }

    /// Поставить предмет первым в ноше заказа (§12.662) — выбор игрока в карточке; `-1`
    /// возвращает порядок рулсета. Мир не меняет.
    pub fn set_loot_first(&mut self, def: usize, item: i32) {
        note(&mut self.world, format!("set_loot_first {def} {item}"));
        let rules = &self.world.resource::<MissionRules>().0;
        let named = usize::try_from(item).ok().filter(|i| {
            rules
                .get(def)
                .is_some_and(|r| r.picks_loot() && r.packs.contains(i))
        });
        match named {
            Some(item) => self.loot_pick.insert(def, item),
            None => self.loot_pick.remove(&def),
        };
    }

    /// Кто из выбранных групп остаётся дома на эту вылазку (§12.524). Разовый
    /// выбор: читают его прогноз и заявка (`roster_of`), группа не меняется.
    pub fn set_stay_pick(&mut self, units: Vec<String>) {
        note(&mut self.world, format!("set_stay {}", units.join(",")));
        self.stay_pick = units;
    }

    /// Отправить **свободных** котов (§12.349) — не записанных ни в один
    /// отряд и не взятых на вылазку — на **любой** заказ без стола брифинга и
    /// без слота вылазки, прямо к ближайшему шлюзу. Ворота заказа те же, что
    /// у отряда (`launch_at`); радиста у них нет — он приписан к столу.
    /// `site` — куда идти у зачистки, `-1` — «не назван», как у `launch_node`.
    pub fn scavenge(&mut self, def: usize, units: Vec<String>, site: i32) -> bool {
        note(
            &mut self.world,
            format!("scavenge {def} {} {site}", units.join(",")),
        );
        let open = (self.world.resource::<MissionRules>().0.get(def))
            .is_some_and(|rule| rule.free_may_go(&units));
        // Без групп это та же заявка, что `launch_nodes` свободных котов.
        open && self.launch_nodes_plan(def, Vec::new(), units, spot_of(site))
    }

    /// Отправить в вылазку отряд, приписанный к гаражу `(x, y)` (§12.61,
    /// §12.152).
    ///
    /// **Гараж заменяет выбор отряда**, и это вся суть этапа: состав хранится на
    /// клетке (`Enlisted`), а не собирается кликами перед каждым уходом. Отсюда и
    /// адресация по клетке, а не по отряду: гаражей может быть несколько, и
    /// кнопка вылазки обязана знать, чей отряд идёт. Отвергнуто «оба способа
    /// разом» (выделенные коты перекрывают приписку): два источника правды о
    /// том, кто идёт, — и игрок не знает, какой сработает.
    ///
    /// Слот берётся **именно этот**, а не первый свободный: гараж, который игрок
    /// нажал, и дверь, из которой отряд уйдёт, обязаны совпадать. До §12.152
    /// слот брала рация, а дверь подбирал `pick_gate` — и совпадать им было
    /// нечем.
    ///
    /// Вернёт false, если в клетке не гараж, гараж уже занят вылазкой или его
    /// отряд не подходит заказу — всё то же, что и у `launch`.
    /// `site` — куда идти (§12.198): индекс участка, `-1` = «не назван».
    /// Обычному заказу называть нечего — место у него своё; у заказа на
    /// зачистку это и есть решение игрока, а «не назван» значит «на самый
    /// запущенный очаг» (`aim_of`), то есть ровно то, что делает правило
    /// автовылазки.
    pub fn launch_node(&mut self, def: usize, x: i32, y: i32, site: i32) -> bool {
        note(&mut self.world, format!("launch_node {def} {x} {y} {site}"));
        let Some((x, y)) = self.squad_at(x, y, true) else {
            return false;
        };
        let Ok(plan) = self.node_plan(def, x, y, spot_of(site)) else {
            return false;
        };
        self.commit_crew(plan);
        true
    }

    /// Заявка вылазки отрядами `teams` (первый — ведущий) и котами `units`
    /// (§12.469): стол берёт сама вылазка — свободный, ближайший к составу.
    /// Без отрядов — вылазка свободных котов на дальний заказ (этап 3).
    pub(super) fn launch_crew(
        &mut self,
        def: usize,
        units: Vec<String>,
        teams: Vec<(i32, i32)>,
        aim: Option<Hex>,
        table: Option<(i32, i32)>,
    ) -> bool {
        let Ok(plan) = self.crew_plan(def, &units, &teams, aim, table) else {
            return false;
        };
        self.commit_crew(plan);
        true
    }

    /// Садится ли отряд с этим заказом за стол брифинга (§12.541).
    pub(super) fn order_needs_table(&self, def: usize) -> bool {
        self.world
            .resource::<MissionRules>()
            .0
            .get(def)
            .is_none_or(MissionRule::needs_table)
    }

    /// Какие отряды выбраны в штабе разом (§12.364): только для прогноза
    /// общей вылазки, мир не меняет. Клетки столов плоским списком `x, y, …`.
    pub fn set_squad_pick(&mut self, cells: Vec<i32>) {
        self.squad_pick = cells
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&[x, y]| (x, y))
            .collect();
    }

    /// Отправить **одной вылазкой** несколько отрядов (§12.364) и свободных
    /// котов с ними (§12.365, `units` — по `id`; свободный не приписывается к
    /// столу и после возвращения остаётся свободным). Клетки столов
    /// плоским списком `x, y, …`; первый — ведущий: за его столом брифинг, его
    /// радист держит связь, через ближайший к нему шлюз уходят все. Слоты
    /// держатся у каждого стола, а предел заказа меряет объединённый состав —
    /// тем же `launch_at`, что у одного отряда. Один стол — то же, что
    /// `launch_node`.
    pub fn launch_nodes(
        &mut self,
        def: usize,
        cells: Vec<i32>,
        units: Vec<String>,
        site: i32,
    ) -> bool {
        note(
            &mut self.world,
            format!("launch_nodes {def} {cells:?} {} {site}", units.join(",")),
        );
        let pick: Vec<(i32, i32)> = cells
            .as_chunks::<2>()
            .0
            .iter()
            .filter_map(|&[x, y]| self.squad_at(x, y, true))
            .collect();
        self.launch_nodes_plan(def, pick, units, spot_of(site))
    }

    /// Кто из списка уйдёт прямо сейчас — сущность и клетка (§12.70).
    ///
    /// **Одно место на кнопку и на панель.** Цена решения обязана быть видна до
    /// нажатия (сколько лап уйдёт → срок и доля), а второй экземпляр правила
    /// «кто готов» однажды разошёлся бы с фасадом, и панель обещала бы состав,
    /// которого вылазка не увидит, — та же болезнь, из-за которой свободу
    /// ячейки поста считает одно выражение (§12.68).
    ///
    /// Дубликаты отсекаются по сущности: «три раза excellent» — это один кот,
    /// а не отряд.
    pub(super) fn ready_crew(&mut self, units: &[String]) -> Vec<(Entity, (i32, i32))> {
        let spare = self.world.resource::<AutoRest>().0;
        let hurt = self.world.resource::<HealthRules>().hurt;
        let mut crew: Vec<(Entity, (i32, i32))> = Vec::new();
        let mut q = self.world.query::<(
            Entity,
            &UnitId,
            &Position,
            Option<&Away>,
            Option<&Health>,
            Option<&Rest>,
        )>();
        for id in units {
            let found = q
                .iter(&self.world)
                .find(|(_, u, _, away, health, rest)| {
                    u.0 == *id
                        && away.is_none()
                        && !(spare && rest.is_some())
                        && health.is_none_or(|h: &Health| h.0 > hurt)
                })
                .map(|(e, _, p, ..)| (e, (p.x, p.y)));
            if let Some(cat) = found
                && !crew.iter().any(|&(e, _)| e == cat.0)
            {
                crew.push(cat);
            }
        }
        crew
    }

    /// Состав узла для **прогноза** — сущность и клетка (§12.184).
    ///
    /// Не то же, что `ready_crew`. С §12.148 узел уходит **всем составом или
    /// никак**, значит уйдёт ровно `roster_of`, и прогноз обязан считаться по
    /// нему: сила, проводник и срок — те самые числа, которые игрок получит,
    /// когда спящие проснутся. Считанный по готовым, он говорил «идут 0 из 4 ·
    /// проводника нет · в отряде никого» про полный отряд, прилёгший поспать,
    /// — то есть описывал вылазку, которой не бывает: наполовину узел не ходит.
    ///
    /// Фильтр остаётся один — `Away`: кота нет на базе вовсе, и вернуть его в
    /// расчёт значило бы обещать силу пленного. Сбор при этом всё равно не
    /// состоится (`squad_is_fit`), и причина названа словом отдельно.
    pub(super) fn node_crew(&mut self, units: &[String]) -> Vec<(Entity, (i32, i32))> {
        let mut crew: Vec<(Entity, (i32, i32))> = Vec::new();
        let mut q = self
            .world
            .query::<(Entity, &UnitId, &Position, Option<&Away>)>();
        for id in units {
            let found = q
                .iter(&self.world)
                .find(|(_, u, _, away)| u.0 == *id && away.is_none())
                .map(|(e, _, p, _)| (e, (p.x, p.y)));
            if let Some(cat) = found
                && !crew.iter().any(|&(e, _)| e == cat.0)
            {
                crew.push(cat);
            }
        }
        crew
    }

    /// Куда пойдёт заявка: участок и гекс. `None` — идти некуда.
    fn launch_aim(
        &mut self,
        def: usize,
        rule: &MissionRule,
        asked: Option<Hex>,
    ) -> Option<(Option<usize>, Option<Hex>)> {
        // Куда идём (§12.198). Одно выражение на заявку игрока, на правило
        // автовылазки и на прогноз в панели: «куда пойдёт этот отряд» обязано
        // отвечаться одинаково всем троим (инвариант 14).
        let mut aim = aim_of(
            self.world.resource::<MissionRules>(),
            self.world.resource::<SiteRules>(),
            self.world.resource::<Blights>(),
            self.world.resource::<MapPlaces>(),
            def,
            asked,
        );
        // Цель не названа (правило автовылазки, §12.67) — зачистка берёт
        // самый тяжёлый гекс **из тех, куда ещё никто не идёт** (§12.315):
        // иначе два отряда с одним правилом упирались бы в один гекс, и второй
        // не уходил бы никогда.
        if asked.is_none() && rule.targeted() {
            let taken = self.spots_taken(def);
            let free = targets_of(
                self.world.resource::<MissionRules>(),
                self.world.resource::<SiteRules>(),
                self.world.resource::<Blights>(),
                self.world.resource::<MapPlaces>(),
                def,
            )
            .into_iter()
            .find(|s| !taken.contains(s));
            if let Some(spot) = free {
                let site = crate::sites::site_at(self.world.resource::<SiteRules>(), spot);
                aim = Some((site, Some(spot)));
            }
        }
        aim
    }

    /// Открыт ли заказ сам по себе — кто бы ни шёл: заказчик, место, известность,
    /// есть ли за чем идти. Спрашивается **раньше отряда** (§12.116): чужая
    /// немилость сама не пройдёт, а занятый отряд освободится.
    fn order_gate(&mut self, def: usize, rule: &MissionRule) -> Result<(), Refusal> {
        self.order_door(def, rule, false).why()
    }

    /// Найдётся ли заявке место: стол и сам заказ. От состава не зависит.
    fn slot_gate(
        &mut self,
        def: usize,
        rule: &MissionRule,
        node: Option<(i32, i32)>,
        spot: Option<Hex>,
        solo: bool,
    ) -> Result<(), Refusal> {
        // Одиночка (§12.349) слота не просит: стола у него нет.
        // Названный стол выбран раньше — своим отрядом на правиле он и занят.
        if !solo && node.is_none() {
            let lack = self.table_lack();
            if !lack.is_empty() {
                return Err(lack);
            }
        }
        if !solo && self.raids_running() >= self.node_count() {
            return Err("tables");
        }
        // Второй на тот же заказ разом не уходит (§12.59). **Кроме «Пошарить
        // рядом»** (§12.363): туда ходят сколько угодно вылазок, а предел один
        // на всех, по сумме **работников** (`nearby_room`, §12.522): мест нет —
        // отказ, осталось меньше отряда — прочие подождут рядом.
        match self.nearby_room(def) {
            Some(0) => Err("room"),
            None if self.order_taken(def, rule, spot, None) => Err("taken"),
            _ => Ok(()),
        }
    }

    /// Кто идёт по заявке.
    fn launch_party(
        &mut self,
        def: usize,
        rule: &MissionRule,
        units: &[String],
        node: Option<(i32, i32)>,
        spot: Option<Hex>,
        solo: bool,
    ) -> Result<Party, Refusal> {
        // **Идут все, кто готов; неготовые остаются дома** (§12.70). До §12.70
        // список требовалось иметь ровно по составу, и любой неготовый отменял
        // вылазку целиком — то есть один невыносливый кот держал свою бригаду на
        // приколе всё время своего сна. Ожидание при этом не ротация, а простой:
        // подменить его в бригаде некем.
        //
        // Не готов — это три случая, и все они видны игроку в строке отряда:
        //   * `Away` — кот в поле или в плену, его вообще нет на базе;
        //   * ниже `hurt` — выбывший, и это вся цена провала (§12.37); отправить
        //     его добирать урон значило бы её отменить;
        //   * спит, **пока включено «Беречь себя»** — будить его заявка не имеет
        //     права (§12.51), а ждать его теперь незачем. С выключенным
        //     «Беречь себя» игрок сказал котов не жалеть: спящего поднимают и
        //     уводят, как и до §12.70, — простоя от этого не возникает, он идёт
        //     к шлюзу сразу.
        //
        // Дубликаты в списке отсекаются по сущности: «три раза excellent» — это
        // один кот, а не отряд.
        // **Кнопка узла берёт весь состав, а не только готовых** (§12.191).
        // Спящий, раненый и вымотанный уход откладывают, а не отменяют: они
        // числятся в отряде и идут к шлюзу, как только встанут (`gather_squad`).
        // Форма `launch` (тест, «этот отряд, любой свободный узел») остаётся
        // прежней (§12.70): состав там назван списком, и ждать в нём некого.
        // Группа без стола (§12.541) идёт так же целиком: отличие только в столе.
        let grouped = self.crew_key.is_some();
        let crew = if node.is_some() || solo && grouped {
            self.node_crew(units)
        } else {
            self.ready_crew(units)
        };
        if crew.is_empty() {
            // Названы, но никого не поднять: спят при «Беречь себя» или ранены.
            // Свободных заявка, в отличие от группы, не ждёт (§12.70).
            return Err(if units.is_empty() { "empty" } else { "rest" });
        }
        // Кот, уже взятый на вылазку, идёт на неё (§12.349); кота группы отсеяла
        // команда (`scavenge`). Названный занятый отклоняет заявку целиком: подрезать список значило бы решать за
        // игрока, кто пойдёт.
        if solo
            && crew
                .iter()
                .any(|&(e, _)| self.world.get::<Squad>(e).is_some())
        {
            return Err("busy");
        }
        // Кого трогать нельзя: спящего заявка не будит (§12.51), раненого не
        // поднимает (§12.37). Им хватает записи в отряд — маршрут проложит
        // `gather_squad` в тик, когда кот встанет сам.
        let ready: Vec<Entity> = self.ready_crew(units).iter().map(|&(e, _)| e).collect();
        // **Недокомплект — решение игрока, а не отказ** (§12.113). Минимум вилки
        // перестал быть допуском: цена меньшего состава уже посчитана дважды —
        // линейной силой в `outcome` и делением срока на лапы в `duration`, — а
        // третьим её считать значило бы завести пятую арифметику исхода
        // (инвариант 14) поверх уже посчитанного.
        //
        // Исключение одно: **вылазка за своим**. Её минимумом меряется
        // обратимость плена (`rescue_is_possible`), и отпустить туда кого
        // угодно значило бы обещать возврат, не проверив его.
        let need = if rule.for_captive() { rule.squad } else { 1 };
        let cats: Vec<Entity> = crew.iter().map(|&(e, _)| e).collect();
        let workers = self.workers_of(&cats, def, None);
        if workers.len() < need {
            return Err("few");
        }
        // Возможности отряда (§12.260): заказ спрашивает не кота по имени, а
        // то, что отряд несёт, — тем же `crew_traits`, каким снимок называет
        // недостающее.
        if !self.traits_of(&workers).covers(rule.abilities) {
            return Err("lacks");
        }
        // Бодрость (§12.514): кому не хватит на дорогу и плату заказа, сперва
        // выспится — отряд подождёт (`Mission::rest`); а кому не хватит и
        // полной, того заявка не пустит — тем же `readiness`, что у сбора и
        // у полевого отряда.
        if self
            .sortie_readiness(&cats, def, spot, false)
            .iter()
            .any(|(_, r)| matches!(r, Readiness::Never(_)))
        {
            return Err("tired");
        }
        // Своя шкала (§12.634): сбор её не восполнит, поэтому заявка ждёт, а не отряд.
        if !self.meter_shorts(&workers, rule).is_empty() {
            return Err("meter");
        }
        Ok(Party {
            crew,
            ready,
            cats,
            workers,
        })
    }

    /// Заявка списком котов, мимо групп: сюжет, автовыход и тесты.
    pub(crate) fn launch_at(
        &mut self,
        def: usize,
        units: Vec<String>,
        node: Option<(i32, i32)>,
        asked: Option<Hex>,
        solo: bool,
    ) -> bool {
        let Ok(plan) = self.sortie_plan(def, &units, node, asked, solo) else {
            return false;
        };
        self.commit(plan);
        true
    }

    /// Все ворота заявки разом, мир не меняя: готовая вылазка или тег отказа.
    fn sortie_plan(
        &mut self,
        def: usize,
        units: &[String],
        node: Option<(i32, i32)>,
        asked: Option<Hex>,
        solo: bool,
    ) -> Result<Sortie, Refusal> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Err("none");
        };
        self.order_gate(def, &rule)?;
        // **Без стола — только рядом с базой** (§12.367): свободные коты идут на
        // заказы рядом с базой, сюжетный «один» — названный кот; дальние —
        // только отрядом из-за стола брифинга. И наоборот: на «приходи один»
        // отряд не ведут.
        if rule.alone.is_some() && !(solo && rule.free_may_go(units)) {
            return Err("alone");
        }
        if solo && !rule.free_may_go(units) {
            return Err("notable");
        }
        // Двери нет — собираться незачем: из-за стола отряд не выйдет никогда.
        if self.exit_cells_of().is_empty() {
            return Err("exit");
        }
        // Заказ на зачистку без цели — это заказ, которого нет: очаг зачистили,
        // пока отряд собирался, и идти больше некуда.
        let Some((aim, spot)) = self.launch_aim(def, &rule, asked) else {
            return Err("none");
        };
        self.slot_gate(def, &rule, node, spot, solo)?;
        let party = self.launch_party(def, &rule, units, node, spot, solo)?;

        // Место брифинга, которое держит этот слот, — дом отряда (§12.279).
        // Свободное берётся в порядке обхода карты, то есть детерминированно
        // (§11); это путь для теста и для `launch`, а игрок называет его сам.
        // Дверь здесь не выбирается: её выберет `gather_squad`, когда все
        // сядут за стол, — ближайшую к столу.
        let node = match node {
            Some(spot) => spot,
            // Заказ без отряда (§12.349): дом заявки — шлюз, ближайший к
            // первому коту; стола нет, и рассаживаться негде.
            None if solo => {
                let map = self.world.resource::<BaseMap>();
                let tiles = self.world.resource::<TileRules>();
                nearest_exit(map, tiles, party.crew[0].1).ok_or("exit")?
            }
            None => self.free_node_cell(None).ok_or("tables")?,
        };
        Ok(Sortie {
            def,
            node,
            solo,
            aim,
            spot,
            key: self.crew_key,
            joined: Vec::new(),
            ruled: false,
            sure: false,
            party,
        })
    }

    /// Ворота заявки группами и свободными котами: стол и `sortie_plan`. Без
    /// групп — вылазка свободных котов.
    pub(super) fn crew_plan(
        &mut self,
        def: usize,
        units: &[String],
        teams: &[(i32, i32)],
        aim: Option<Hex>,
        table: Option<(i32, i32)>,
    ) -> Result<Sortie, Refusal> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Err("none");
        };
        self.order_gate(def, &rule)?;
        // Рядом с базой стол не нужен и группе (§12.541): прямо к шлюзу. Не
        // нужен он и сюжетному одиночке (§12.367).
        let alone = teams.is_empty() && rule.free_may_go(units);
        let table = if rule.needs_table() && !alone {
            // Группа с обязанностями садится за свой стол, прочие — за свободный.
            let from = self.node_crew(units).first().map(|&(_, at)| at);
            let own = table.or_else(|| self.own_table(teams));
            match own.or_else(|| self.free_node_cell(from)) {
                Some(table) => Some(table),
                None if self.node_count() == 0 => return Err("notable"),
                // Никого не выбрали, а стол держит группа дома: её и можно послать
                // (§12.691) — дело за выбором, а не за столом.
                None if units.is_empty() && teams.is_empty() && self.held_table_waits() => {
                    return Err("empty");
                }
                None => return Err("tables"),
            }
        } else {
            None
        };
        self.crew_key = teams.first().copied();
        let plan = self.sortie_plan(def, units, table, aim, table.is_none());
        self.crew_key = None;
        plan.map(|plan| Sortie {
            joined: teams.iter().skip(1).copied().collect(),
            ..plan
        })
    }

    /// Ворота заявки одной группы (`launch_node`).
    fn node_plan(
        &mut self,
        def: usize,
        x: i32,
        y: i32,
        aim: Option<Hex>,
    ) -> Result<Sortie, Refusal> {
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Err("none");
        };
        self.order_gate(def, &rule)?;
        if !self.node_is_free(x, y) {
            return Err("busy");
        }
        // **Заказ назначается отряду, а не готовым лапам** (§12.191, сужает
        // §12.148): неготовый кот не отменяет решение игрока, а откладывает
        // уход. Правило автовылазки ждёт готовности по-прежнему (`squad_is_fit`):
        // оно решает без присмотра и занимало бы слот на всё время сна.
        // Обязанности приказу не мешают (§12.686): игрок старше правила.
        let units = self.roster_of(x, y);
        self.crew_plan(def, &units, &[(x, y)], aim, None)
    }

    /// Ворота общей заявки (`launch_nodes`).
    fn nodes_plan(
        &mut self,
        def: usize,
        pick: &[(i32, i32)],
        units: &[String],
        aim: Option<Hex>,
    ) -> Result<Sortie, Refusal> {
        let Some((cells, extra)) = self.combo_of(pick, units) else {
            // Названные свободными уже не свободны.
            if !units.is_empty() {
                return Err("busy");
            }
            let one = pick
                .iter()
                .copied()
                .find(|&(x, y)| !self.roster_of(x, y).is_empty());
            return match one {
                Some((x, y)) => self.node_plan(def, x, y, aim),
                None => self.crew_plan(def, &[], &[], aim, None),
            };
        };
        let Some(rule) = self.world.resource::<MissionRules>().0.get(def).cloned() else {
            return Err("none");
        };
        self.order_gate(def, &rule)?;
        // Названный свободный кот, которого свободным уже нет (ушёл, зачислен),
        // отклоняет заявку целиком — подрезать список значило бы решать за
        // игрока, кто пойдёт.
        if extra.len() != units.len() || cells.iter().any(|&(x, y)| !self.node_is_free(x, y)) {
            return Err("busy");
        }
        let mut units = self.rosters_of(&cells);
        units.extend(extra);
        units.sort_unstable();
        units.dedup();
        self.crew_plan(def, &units, &cells, aim, None)
    }

    fn launch_nodes_plan(
        &mut self,
        def: usize,
        pick: Vec<(i32, i32)>,
        units: Vec<String>,
        aim: Option<Hex>,
    ) -> bool {
        let Ok(plan) = self.nodes_plan(def, &pick, &units, aim) else {
            return false;
        };
        self.commit_crew(plan);
        true
    }

    /// Почему группа `(x, y)` не пойдёт на заказ — тегом для снимка; пусто —
    /// пойдёт. Те же ворота, что у `launch_node` (инвариант 14).
    ///
    /// Теги по старшинству — сперва то, что чинит решение игрока (§12.116):
    /// `trust` · `blight` · `fame` · `none` (идти не за чем) · `busy` ·
    /// `notable` · `tables` · `alone` · `exit` · `room` · `taken` · `empty` ·
    /// `rest` · `few` · `lacks` · `tired` · `meter`.
    pub(crate) fn node_gate(&mut self, def: usize, x: i32, y: i32, aim: Option<Hex>) -> Refusal {
        self.node_plan(def, x, y, aim).err().unwrap_or_default()
    }

    /// То же для общей вылазки групп `pick` и свободных котов `units`; без групп —
    /// для одних свободных («Окрестности»).
    pub(crate) fn nodes_gate(
        &mut self,
        def: usize,
        pick: &[(i32, i32)],
        units: &[String],
        aim: Option<Hex>,
    ) -> Refusal {
        (self.nodes_plan(def, pick, units, aim).err()).unwrap_or_default()
    }

    /// Записать заявку групп: разовый выбор «кто остаётся дома» истрачен.
    pub(super) fn commit_crew(&mut self, plan: Sortie) {
        let ruled = plan.ruled;
        self.commit(plan);
        if !ruled {
            self.stay_pick.clear();
        }
    }

    /// Завести вылазку по готовой заявке: ворота уже пройдены.
    fn commit(&mut self, plan: Sortie) {
        let Sortie {
            def,
            node,
            solo,
            aim,
            spot,
            key: lead,
            joined,
            ruled,
            sure,
            party:
                Party {
                    crew,
                    ready,
                    cats,
                    workers,
                },
        } = plan;
        let traits = self.order_traits(&cats, &workers);
        let workers = self.workers_field(&cats, &workers);
        let first = self.loot_pick.get(&def).copied();
        if !ruled {
            self.worker_pick.remove(&def);
            self.loot_pick.remove(&def);
        }
        let part = match lead {
            Some(_) => None,
            None => self.part_of(&cats),
        };
        let mission_e = self.world.spawn(Mission {
            def,
            node,
            // У заказа без отряда дверь известна сразу (§12.349).
            exit: solo.then_some(node),
            brief: 0,
            site: aim,
            spot,
            rank: 0,
            // Срок пока неизвестен: он зависит от того, сколько лап дойдёт до
            // шлюза, и замерзает в момент ухода (§12.70).
            gone: false,
            span: 0,
            covered: 0,
            saved: 0,
            verdict: None,
            cut: 0,
            toll: 0,
            abilities: 0,
            gather: 0,
            load: None,
            stint: None,
            first,
            solo,
            crew: lead,
            joined,
            part,
            workers,
            drained: 0,
            harmed: 0,
            fame: 0,
            got: Vec::new(),
            due: 0,
            rest: Vec::new(),
            field: Field::default(),
            sure,
            outgrown: false,
        });
        let mission_e = mission_e.id();
        // Приборы и ноша — с первого же тика: по ним делят остаток места (§12.650).
        if let Some(rule) = self.rule_at(def, spot) {
            let traits = traits.fielded(rule.abilities, self.abilities_active());
            let traits = self.with_stint(traits, &rule, &cats, None);
            if let Some(mut m) = self.world.get_mut::<Mission>(mission_e) {
                crate::missions::freeze(&mut m, traits, rule.squad_max);
            }
        }
        // Спящие в `crew` теперь есть (§12.191) — их отсекает `ready` ниже, и
        // будить их никто не будет. Заснуть по дороге к шлюзу кот тоже может:
        // тогда его ждёт `gather_squad`, который спящего не трогает, потому что
        // истощение из отряда не выводит (§12.23, §12.51).
        self.muster_crew(mission_e, crew, &ready);
        // Без стола дежурного не зовут (§12.468).
        if !solo {
            self.summon_operators(lead.unwrap_or(node));
        }
        // Маршрут к месту за столом прокладывает та же система, что держит
        // сбор дальше (§12.279): место зависит от номера кота во **всём**
        // составе, и второй экземпляр этого правила здесь разошёлся бы с ней.
        // Прогоняется сразу, а не следующим тиком: без маршрута взятый кот
        // выглядел бы свободным для раздатчиков, стоящих в цепочке раньше.
        let _ = self.world.run_system_once(gather_squad);
    }

    /// Записать котов в вылазку (§12.191, §12.498): всех — в отряд, готовых —
    /// снять с дела и разгрузить. Одно место на заявку по заказу и на выход
    /// наружу.
    pub(super) fn muster_crew(
        &mut self,
        mission_e: Entity,
        crew: Vec<(Entity, (i32, i32))>,
        ready: &[Entity],
    ) {
        for (cat_e, from) in crew {
            // Подхваченный отряд (§12.515) бойца не держит: игрок взял его в поле.
            if self.world.get::<Posted>(cat_e).is_some_and(|p| p.picked) {
                self.drop_post(cat_e);
            }
            self.world.entity_mut(cat_e).insert(Squad(mission_e));
            // Неготовый ждёт у себя: ни задачи с него не снимаем, ни маршрута
            // не даём (§12.191). Разбудить его здесь значило бы отменить
            // «Беречь себя» кнопкой вылазки (§12.51).
            if !ready.contains(&cat_e) {
                continue;
            }
            self.release_task(cat_e);
            // Ношу кот кладёт под ноги — прямо здесь и сейчас (§12.38). Уехать
            // с ней в поле значит вынуть лом из мира на сотни тиков: сумма
            // сходится, но кучу не видно, её не взять на стройку и не
            // разметить (§12.16) — тот же случай, что вещь, оставшаяся в
            // пустоте (§12.15). Роняем **до** маршрута: к шлюзу кот идёт налегке.
            //
            // Это единственное исключение из «ношу посреди базы не бросают», и
            // граница у него ровная: приказ игрока груз не роняет (кот вернётся
            // к работе и донесёт), а заявка на вылазку убирает кота с базы
            // надолго. Куча ложится там, где он вёз, то есть по дороге к
            // площадке, ради которой лом и подняли, — оттуда её подхватит
            // следующий носильщик.
            if let Some(load) = self.world.get::<Carrying>(cat_e) {
                let (item, count) = (load.item, load.count);
                self.drop_stack(from.0, from.1, item, count, Some(Place::Paws(cat_e)));
                self.world.entity_mut(cat_e).remove::<Carrying>();
            }
        }
    }

    // ── Полевой отряд (§12.498) ─────────────────────────────────────────

    /// Вылазка по адресу отряда в штабе: стол вылазки или отряд в ней — тот же
    /// адрес, что у «Отменить» (`cancel_mission_at`).
    pub(super) fn mission_at(&mut self, x: i32, y: i32) -> Option<Entity> {
        // Сперва точный ключ: вылазка без отрядов зовётся своим столом
        // (§12.523), а этим же столом старый сейв мог звать отряд
        // (`Team::alias`), который сейчас на другой вылазке.
        let team = self.alias(x, y);
        let mut q = self.world.query::<(Entity, &Mission)>();
        q.iter(&self.world)
            .find(|(_, m)| !m.solo && m.key() == (x, y))
            .or_else(|| {
                q.iter(&self.world)
                    .find(|(_, m)| m.holds((x, y)) || m.carries(team) || m.key() == (x, y))
            })
            .map(|(e, _)| e)
    }

    /// Распустить отряд и снять миссию.
    ///
    /// Работает, только пока отряд на базе: ушедших не отзывают — что там
    /// происходит, симуляция не знает, вылазка считается разом по возвращении.
    /// Адресуется **по заказу**, а не по номеру в списке: вылазок теперь идёт
    /// столько, сколько узлов связи (§12.59), а порядок обхода сущностей ECS
    /// недетерминирован — по номеру отзывался бы то один отряд, то другой. Двух
    /// вылазок по одному заказу не бывает, заказ их и различает (§12.55).
    ///
    /// Отзыв **снимает правило автовылазки** этого узла (§12.440; до неё
    /// усыплял, §12.77): без этого «Отозвать» у автоматического отряда не
    /// значит ничего — правило заводит заявку заново тем же тиком, и кнопка
    /// читается как сломанная.
    ///
    /// Вернёт false, если такой вылазки нет или отряд уже ушёл.
    pub fn cancel_mission(&mut self, def: usize) -> bool {
        note(&mut self.world, format!("cancel_mission {def}"));
        // На «Пошарить рядом» вылазок бывает несколько (§12.363), и по заказу
        // отзывают свободных котов — у отрядов адрес свой, стол
        // (`cancel_mission_at`). Отзываются все ещё не ушедшие группы.
        let solo: Vec<Entity> = {
            let mut q = self.world.query::<(Entity, &Mission)>();
            q.iter(&self.world)
                .filter(|(_, m)| m.def == def && m.solo && m.crew.is_none())
                .map(|(e, _)| e)
                .collect()
        };
        if !solo.is_empty() {
            let mut any = false;
            for e in solo {
                any |= self.recall(e);
            }
            return any;
        }
        let Some(mission_e) = self.mission_of(def) else {
            return false;
        };
        self.recall(mission_e)
    }

    /// Отозвать вылазку **отряда с этого места брифинга** (§12.315). Кнопка
    /// «Отменить» стоит у отряда, и адрес у неё — его стол: по заказу две
    /// зачистки разных очагов не различить, а у стола вылазка всегда одна.
    pub fn cancel_mission_at(&mut self, x: i32, y: i32) -> bool {
        note(&mut self.world, format!("cancel_mission_at {x} {y}"));
        // Адрес — стол вылазки или отряд в ней (§12.469).
        let Some(mission_e) = self.mission_at(x, y) else {
            return false;
        };
        self.recall(mission_e)
    }

    fn recall(&mut self, mission_e: Entity) -> bool {
        if self.crew_of(mission_e).iter().any(|&(_, away)| away) {
            return false;
        }
        // Отзыв поездки по обязанностям снимает их (§12.440): оставленные, они завели
        // бы заявку заново тем же тиком. Отмена приказа игрока их не трогает (§12.686).
        if let Some(m) = self.world.get::<Mission>(mission_e).filter(|m| m.sure) {
            let teams: Vec<(i32, i32)> =
                m.crew.into_iter().chain(m.joined.iter().copied()).collect();
            let mut rules = self.world.resource_mut::<AutoRaids>();
            for team in teams {
                rules.clear(team);
            }
        }
        self.disband(mission_e);
        true
    }
}
