//! Наблюдатели: лента новостей, цели, тревоги сторожа. Мир не меняют
//! (§12.58, §12.120, §12.462).

use super::Sim;
use crate::components::*;
use crate::goals::{WorldFacts, built_counts, one_progress, progress_of};
use crate::hauling::stored_counts;
use crate::hex::Hex;
use crate::map::{BaseMap, DIRS};
use crate::path::Reach;
use crate::sites::{Step, on_site, site_step};
use crate::snapshot::GoalSnap;
use bevy_ecs::prelude::*;

impl Sim {
    /// Наблюдатель ленты новостей (§12.120): что открылось и что закрылось за
    /// этот тик.
    ///
    /// Стоит в `Sim::tick` **после** цепочки, а не системой в ней, по той же
    /// причине, по которой там же стоят автовылазка и автопродажа (§12.67,
    /// §12.87): ворота считает фасад (`raid_gates`, `recruit_is_open`,
    /// `topic_is_open`), а второй их экземпляр однажды разойдётся с первым —
    /// инвариант 14. После цепочки — потому что новость читает **сложившийся**
    /// тик, дословно `check_goals` (§12.58).
    ///
    /// Крючков в местах, где ворота проверяются (`launch`, `hire`,
    /// `start_research`), нет ни одного и заводить их нельзя: ворота открывает
    /// не команда игрока, а выросшая шкала, — и десять крючков вместо одного
    /// наблюдателя это девять мест, где однажды забудут.
    pub(super) fn note_news(&mut self) {
        let at = self.world.resource::<SimTime>().tick;
        let counts = [
            self.world.resource::<MissionRules>().0.len(),
            self.world.resource::<RecruitRules>().0.len(),
            self.world.resource::<ResearchRules>().0.len(),
            self.world.resource::<CraftRules>().0.len(),
            self.world.resource::<TileRules>().0.len(),
            self.items.len(),
            // Правила автоматики: палитра у них не из рулсета, а сама
            // `automation:` — три записи, и число живёт рядом с воротами
            // (§12.202).
            AutoRules::COUNT,
            self.world.resource::<LairRules>().camps.len(),
            self.world.resource::<LairRules>().camps.len(),
            self.world.resource::<VeinRules>().kinds.len(),
        ];
        // Базовая линия снимается молча: партия начинается с открытой первой
        // ступени, и объявлять её новостью не о чем. У загруженной партии линия
        // приезжает из снимка, поэтому здесь не пересчитывается.
        let first = !self.world.resource::<News>().started;
        for kind in NewsKind::ALL {
            for def in 0..counts[kind.index()] {
                // **Нанятый — не кандидат вовсе** (§12.120), поэтому наблюдатель
                // не смотрит на него совсем: ни ворот, ни новости, ни отметки
                // состояния. `recruit_is_open` про найм не знает намеренно
                // (иначе найм закрывал бы кандидата сам), но отвечает он на
                // вопрос, которого больше нет: кот на базе, и ни репутация, ни
                // известность про него ничего не решают, а в списке найма его
                // не показывают (§12.94). Спроси тут ворота — и упавшая
                // репутация пострадавшего (§12.43) стала бы новостью про того,
                // кого игрок уже нанял.
                if kind == NewsKind::Recruit && self.recruit_is_hired(def) {
                    continue;
                }
                // **Изученная — не тема вовсе**, по тому же доводу: ей нечего
                // ни открыться, ни закрыться. Ворота лаборатории (§12.222)
                // умеют закрываться, и без этого среза снесённая после
                // последней темы лаборатория объявляла «тема закрылась» по
                // каждой уже пройденной — столбик из двух десятков тикеров
                // про то, чего у игрока никто не отнял.
                if kind == NewsKind::Topic && self.topic_is_learned(def) {
                    continue;
                }
                let open = match kind {
                    NewsKind::Raid => {
                        // Открытый целиком заказ запоминается навсегда
                        // (§12.246): наблюдатель уже здесь и ворота уже
                        // посчитаны, второго прохода не заводим.
                        let open = self.raid_is_open(def);
                        if open && self.raid_gates(def).welcome {
                            self.world.resource_mut::<RaidsMet>().mark(def);
                        }
                        open
                    }
                    NewsKind::Recruit => self.recruit_is_open(def),
                    NewsKind::Topic => self.topic_is_open(def),
                    NewsKind::Recipe => self.recipe_is_open(def),
                    NewsKind::Tile => self.tile_is_open(def),
                    // Ворота предмета — **то же выражение, каким окно «Склад»
                    // решает, показывать ли строку** (§12.131, §12.136): он
                    // «открыт», если побывал в мире базы (`Seen`) **или** его
                    // умеет сделать открытый рецепт. Второе не украшение: по
                    // §12.131 открытый рецепт делает строку видимой заранее —
                    // кнопка «Произвести» живёт в строке выхода, — и без него
                    // лента объявляла «новый ресурс — Аптечка» в тот момент,
                    // когда первая аптечка легла под ноги мастеру, то есть про
                    // строку, которая на экране стояла с нулём уже давно
                    // (§12.145). Закрытий тут не бывает по обеим сторонам:
                    // `Seen` только растёт, технологии не забываются (§12.18).
                    NewsKind::Item => self.item_is_open(def),
                    // Правило игрока (§12.202): изученная автоматика не кладёт
                    // на карту ничего, и без ленты её появление невидимо
                    // целиком — довод §12.126 и §12.136 в третий раз.
                    NewsKind::Rule => self.rule_is_open(def),
                    // Рейдеры сели на стоянку (§12.552), раскрыты они или нет.
                    NewsKind::Lair => {
                        let camp = self.world.resource::<LairRules>().camps[def];
                        self.world.resource::<Lairs>().at(camp).is_some()
                    }
                    NewsKind::LairFound => self.lair_is_found(def),
                    // Двух жил одной породы разом не бывает (§12.620).
                    NewsKind::Vein => {
                        (self.world.resource::<Veins>().cells.iter()).any(|v| v.kind == def)
                    }
                };
                let was = self.world.resource::<News>().was_open(kind, def);
                // **Открывшийся рецепт объявляет себя сам** (§12.145): он
                // открывает и свой выход, и в тот же тик рядом встали бы две
                // строки об одном — «теперь умеем делать: Аптечка» и «новый
                // ресурс: Аптечка», обе ведущие в «Склад». Состояние при этом
                // отмечается молча (`set_open` ниже), поэтому приезд самой вещи
                // новостью уже не станет: строка на экране была.
                let dup = kind == NewsKind::Item && open && !self.world.resource::<Seen>().saw(def);
                // **Кандидат звучит один раз за партию** (§12.272): открылся
                // впервые — новость, закрылся или открылся снова — молча.
                // Репутация знаковая (§12.43), и у порога она ходит туда-сюда
                // каждой вылазкой; игрок, держащийся от фракции подальше
                // намеренно, читал бы «не откликается» упрёком. Потерю он
                // видит до решения — в карточке заказа (`RaidSnap::drops`), —
                // а после — строкой причины в «Найме».
                // Уход рейдеров молчит: логово игрок снял сам (§12.552).
                // Севшее и тут же раскрытое (его назвал заказчик) объявляет одна
                // строка — о находке (§12.554).
                let mut quiet = match kind {
                    NewsKind::Lair => !open || self.lair_is_found(def),
                    NewsKind::LairFound => !open,
                    // Выработали её сами — объявлять нечего.
                    NewsKind::Vein => !open,
                    _ => false,
                };
                if kind == NewsKind::Recruit {
                    let mut met = self.world.resource_mut::<RecruitsMet>();
                    quiet = !open || met.met(def);
                    if open {
                        met.mark(def);
                    }
                }
                let mut news = self.world.resource_mut::<News>();
                if !first && open != was && !dup && !quiet {
                    news.push(kind, def, open, at);
                }
                news.set_open(kind, def, open);
            }
        }
        self.world.resource_mut::<News>().started = true;
        self.note_sites();
    }

    /// Стоит ли на этой стоянке раскрытое логово (§12.554).
    fn lair_is_found(&self, camp: usize) -> bool {
        let at = self.world.resource::<LairRules>().camps[camp];
        self.world
            .resource::<Lairs>()
            .at(at)
            .is_some_and(|l| l.known)
    }

    /// Отметить разведанные участки (§12.320) — часть того же наблюдателя,
    /// что лента: ворота заказа считает фасад, и второго их экземпляра не
    /// заводим. Разведан участок с заказом, открытым известностью и
    /// технологией (`raid_is_open`; доверие не спрашивается — строку «нужна
    /// репутация» игрок обязан увидеть на карте), и участок с очагом вместе с
    /// теми, кого заразит следующий шаг его области (§12.494): прогноз называет
    /// их по имени.
    pub(super) fn note_sites(&mut self) {
        let count = self.world.resource::<SiteRules>().0.len();
        let missions = self.world.resource::<MissionRules>().0.len();
        let mut found: Vec<usize> = Vec::new();
        for def in 0..missions {
            let site = self.world.resource::<MissionRules>().0[def].site;
            if let Some(site) = site
                && self.raid_is_open(def)
            {
                found.push(site);
            }
        }
        {
            let rules = self.world.resource::<SiteRules>();
            let brules = self.world.resource::<BlightRules>();
            let blights = self.world.resource::<Blights>();
            for i in 0..count {
                if on_site(rules, blights, i).is_some() {
                    found.push(i);
                    // Куда поползёт (§12.494) — те же участки, что прогноз
                    // назовёт по имени: тем же `next_step`.
                    if let Some((Step::Spread { hits, .. }, _)) =
                        site_step(brules, rules, blights, i)
                    {
                        found.extend(hits);
                    }
                }
            }
        }
        // Отряд дошёл — место разведано (§12.565), есть там дело или нет.
        let mut q = self.world.query::<&Mission>();
        let scouts: Vec<Hex> = q
            .iter(&self.world)
            .filter(|m| m.gone)
            .map(|m| m.field.at)
            .collect();
        let sites = &self.world.resource::<SiteRules>().0;
        found.extend((0..count).filter(|&i| scouts.contains(&sites[i].at)));
        let mut met = self.world.resource_mut::<SitesMet>();
        for site in found {
            met.mark(site);
        }
    }

    /// Цели партии так, как их видит панель (§12.58).
    ///
    /// Считается **здесь**, а не в JS, по той же причине, что и разбивка склада
    /// (§12.53): счётчик «74 / 100» обязан считаться тем же выражением, каким
    /// цель засчитывается (`goals::progress_of`). Второй экземпляр правила в
    /// панели однажды разойдётся с системой, и игрок увидит полную полоску у
    /// незакрытой цели.
    pub(crate) fn goals(&mut self) -> Vec<GoalSnap> {
        let rules = self.world.resource::<GoalRules>().0.clone();
        let stored = {
            let mut q = self.world.query::<(&Position, &Stack)>();
            let map = self.world.resource::<BaseMap>();
            let tiles = self.world.resource::<TileRules>();
            stored_counts(q.iter(&self.world), map, tiles)
        };
        let built = built_counts(self.world.resource::<BaseMap>());
        let cats = self.world.query::<&UnitId>().iter(&self.world).count() as i32;
        let facts = WorldFacts {
            techs: self.world.resource::<Techs>(),
            raids: self.world.resource::<Raids>(),
            crafted: self.world.resource::<Crafted>(),
            earned: self.world.resource::<Earned>(),
            standing: self.world.resource::<Standing>(),
            money: self.world.resource::<Money>(),
            cats,
            stored,
            built,
        };
        let tick = self.world.resource::<SimTime>().tick;
        let mode = *self.world.resource::<GameMode>();
        let clock = self.clock_start();
        let taken = self.world.resource::<Goals>();
        rules
            .iter()
            .enumerate()
            .filter_map(|(def, rule)| {
                let done = taken.taken(def);
                // Скрытая и невзятая наружу не уходит вовсе: прятать её в JS
                // значит объявить её в devtools (§12.28).
                if rule.kind == GoalKind::Hidden && done.is_none() {
                    return None;
                }
                // Та же дверь у цели, ждущей своей очереди (§12.209): пока
                // предшественник не взят, цели нет ни в панели, ни в счётчике
                // взятых — ровно так же, как её нет для `check_goals`.
                // Взятая показывается всегда — как и скрытая: игрок её уже
                // видел, и спрятать её обратно значило бы отнять сделанное.
                if done.is_none() && rule.after.is_some_and(|prev| taken.taken(prev).is_none()) {
                    return None;
                }
                // Цели со сроком в свободной игре нет (§12.465) — тем же
                // выражением, каким её не берёт `check_goals`.
                if !mode.keeps(rule) {
                    return None;
                }
                let (have, need) = progress_of(&rule.tests, &facts);
                Some(GoalSnap {
                    def,
                    done: done.is_some(),
                    at: done.map_or(0, |t| t.at),
                    have,
                    need,
                    kind: match rule.kind {
                        GoalKind::Required => "required",
                        GoalKind::Optional => "optional",
                        GoalKind::Hidden => "hidden",
                    },
                    // Абсолютный тик (§12.501): в рулсете срок — длительность
                    // от конца пролога, а панели нужен день, когда он выйдет.
                    before: crate::goals::last_tick(rule, clock).unwrap_or(0),
                    // Часы ещё стоят: срок есть, но не начался (§12.501).
                    waiting: rule.before.is_some() && clock.is_none(),
                    // Просрочку считает ядро, а не панель: то же выражение, каким
                    // `check_goals` перестаёт цель брать (инвариант 14).
                    expired: done.is_none() && crate::goals::expired(rule, clock, tick),
                    parts: done.map(|t| t.parts.clone()).unwrap_or_default(),
                    // Счёт по каждому условию связки (§12.465): итог испытания
                    // называет, чего и сколько не хватило, тем же `one_progress`,
                    // из которого складывается узкое место выше.
                    steps: rule
                        .tests
                        .iter()
                        .map(|test| one_progress(test, &facts))
                        .collect(),
                })
            })
            .collect()
    }

    /// База разведана (§12.422): выполнен заказ `outskirts.raided`. Пока нет,
    /// вид рисует её на карте штаба силуэтом «?» — первая вылазка («Осмотреть
    /// вход снаружи») иначе не меняла на карте ничего. Монотонно: журнал `Raids`.
    /// Руины, с которыми ничего нельзя сделать (§12.427): ремонт, цену которого
    /// база ещё не видела целиком (`unseen` и, с §12.428, `unknown`), — тем же
    /// `fix_why`, каким панель прячет и гасит «Починить». Индексы клеток
    /// row-major.
    pub(crate) fn ruins_mute(&mut self) -> Vec<u32> {
        let (w, h) = {
            let map = self.world.resource::<BaseMap>();
            (map.width, map.height)
        };
        let mut out = Vec::new();
        for y in 0..h {
            for x in 0..w {
                let tile = self.world.resource::<BaseMap>().tile_at(x, y);
                if self.world.resource::<TileRules>().repair_of(tile).is_some()
                    && matches!(self.fix_why(x, y).as_str(), "unseen" | "unknown")
                {
                    out.push((y * w + x) as u32);
                }
            }
        }
        out
    }

    /// Клетки, до которых сейчас не дотянется ни один кот на базе (§12.431):
    /// ни сама клетка, ни сосед с полом не достижимы тем же `Reach`, каким
    /// раздатчики ищут место работы (`work_spot`). Вид не пульсирует рамкой над
    /// такой руиной или «?» — приглашение звало бы туда, куда не дойти. Пустота
    /// в список не идёт. Индексы клеток row-major.
    pub(crate) fn cells_far(&mut self) -> Vec<u32> {
        let cats: Vec<(i32, i32)> = {
            let mut q = self
                .world
                .query_filtered::<&Position, (With<UnitId>, Without<Away>)>();
            q.iter(&self.world).map(|p| (p.x, p.y)).collect()
        };
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        let (w, h) = (map.width, map.height);
        let mut reached = vec![false; (w * h) as usize];
        for at in cats {
            let reach = Reach::all(map, rules, at);
            for y in 0..h {
                for x in 0..w {
                    if reach.dist_at(x, y).is_some() {
                        reached[(y * w + x) as usize] = true;
                    }
                }
            }
        }
        let mut out = Vec::new();
        for y in 0..h {
            for x in 0..w {
                if !map.has_floor(x, y) {
                    continue;
                }
                let near = std::iter::once((x, y))
                    .chain(DIRS.iter().map(|(dx, dy)| (x + dx, y + dy)))
                    .any(|(cx, cy)| {
                        cx >= 0
                            && cy >= 0
                            && cx < w
                            && cy < h
                            && reached[(cy * w + cx) as usize]
                            && map.walkable(rules, cx, cy)
                    });
                if !near {
                    out.push((y * w + x) as u32);
                }
            }
        }
        out
    }

    /// Сторож (§12.462): тревоги для панели справа. Каждая — уже существующий
    /// отказ ядра тем же выражением, каким его считает работа (`watch.rs`).
    pub(crate) fn watch(&mut self) -> Vec<crate::snapshot::WatchSnap> {
        use crate::snapshot::WatchSnap;
        let mut out = Vec::new();

        // Склад полон: помеченное на склад, которому нигде нет места.
        let piles: Vec<((i32, i32), usize, i32, bool)> = {
            let mut q = self.world.query::<(&Position, &Stack, Option<&ToStore>)>();
            q.iter(&self.world)
                .map(|(p, s, mark)| ((p.x, p.y), s.item, s.count, mark.is_some()))
                .collect()
        };
        let short = crate::watch::store_short(
            self.world.resource::<BaseMap>(),
            self.world.resource::<TileRules>(),
            self.world.resource::<Bins>(),
            &piles,
        );
        if short > 0 {
            out.push(WatchSnap {
                kind: "store_full".into(),
                count: short,
                units: Vec::new(),
                defs: Vec::new(),
            });
        }

        // Лежанки нет: свободной лежанки ни одной, а кто-то спит на полу или
        // устал и лечь ему некуда. Есть свободная — раздатчик уложит сам.
        let tired = self.world.resource::<NeedRules>().tired;
        let cats: Vec<(String, (i32, i32), i32, Option<Option<(i32, i32)>>)> = {
            let mut q = self.world.query_filtered::<
                (&UnitId, &Position, &Energy, Option<&Rest>),
                (Without<Away>, Without<Healing>),
            >();
            q.iter(&self.world)
                .map(|(id, p, e, r)| (id.0.clone(), (p.x, p.y), e.0, r.map(|r| r.spot)))
                .collect()
        };
        let lying: Vec<((i32, i32), Option<(i32, i32)>)> = cats
            .iter()
            .filter_map(|(_, pos, _, rest)| rest.map(|spot| (*pos, spot)))
            .collect();
        let map = self.world.resource::<BaseMap>();
        let rules = self.world.resource::<TileRules>();
        if crate::watch::free_beds(map, rules, &lying).is_empty() {
            let mut units: Vec<String> = cats
                .iter()
                .filter(|(_, pos, energy, rest)| match rest {
                    // Упал где стоял и не на лежанку.
                    Some(spot) => spot.is_none() && rules.rest_of(map.tile_at(pos.0, pos.1)) <= 0,
                    None => tired > 0 && *energy <= tired,
                })
                .map(|(id, ..)| id.clone())
                .collect();
            units.sort();
            if !units.is_empty() {
                let beds = map.cells.iter().any(|&t| rules.rest_of(t) > 0);
                out.push(WatchSnap {
                    kind: if beds { "beds_taken" } else { "no_bed" }.into(),
                    count: units.len() as i32,
                    units,
                    defs: Vec::new(),
                });
            }
        }
        // Лаборатории нет, а темы ждут (§12.462): тема готова ко всему, кроме
        // места, и лаборатория уже в палитре. Пока её нет в палитре, сторож
        // молчит — иначе он называл бы постройку, о которой игра ещё не
        // говорила (§12.126, §12.211).
        if !self.has_lab() {
            let lab_open = (0..self.world.resource::<TileRules>().0.len()).any(|t| {
                self.world.resource::<TileRules>().is_lab(t as i16) && self.tile_is_open(t)
            });
            if lab_open {
                let rules = self.world.resource::<ResearchRules>().0.clone();
                let mut topics: Vec<usize> = Vec::new();
                for (def, rule) in rules.iter().enumerate() {
                    if !self.world.resource::<Techs>().knows(&rule.id) && self.topic_awaits_lab(def)
                    {
                        topics.push(def);
                    }
                }
                if !topics.is_empty() {
                    out.push(WatchSnap {
                        kind: "no_lab".into(),
                        count: topics.len() as i32,
                        units: Vec::new(),
                        defs: topics,
                    });
                }
            }
        }
        out
    }
}
