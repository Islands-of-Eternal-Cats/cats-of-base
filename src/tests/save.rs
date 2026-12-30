//! Сохранение партии (§12.45): сторож полноты, переигровка после загрузки и
//! ремап ссылок на сущности.

use super::opened;
use std::collections::{BTreeMap, BTreeSet};

use bevy_ecs::prelude::{Entity, EntityRef, Without};
use bevy_ecs::resource::IsResource;

use crate::components::*;
use crate::map::BaseMap;
use crate::save::{FORMAT, SAVED, SHAPE, SKIPPED, fingerprint, short_name};
use crate::sim::Sim;

const CORE: &str = include_str!("../../assets/rulesets/core.yaml");

/// Мир словами — всё, что видно снаружи, без ссылок на сущности.
///
/// Номера сущностей сравнивать нельзя намеренно: `bevy_ecs` переиспользует
/// освободившиеся индексы, поэтому у живого мира и у загруженного они разойдутся
/// заведомо, ничего при этом не говоря о состоянии. Ссылки проверяет отдельный
/// тест (`claims_survive_a_save`), а этот отвечает на другой вопрос — тот же ли
/// это мир и так же ли он дальше живёт.
fn state_of(sim: &Sim) -> String {
    let w = &sim.world;
    let mut out = vec![
        format!("tick={}", w.resource::<SimTime>().tick),
        format!("map={:?}", w.resource::<BaseMap>().cells),
        format!("fame={}", w.resource::<Fame>().0),
        format!("money={}", w.resource::<Money>().0),
        format!("standing={:?}", w.resource::<Standing>().0),
        format!("techs={:?}", w.resource::<Techs>().0),
        format!("seen={:?}", w.resource::<Seen>().0),
        format!(
            "chronicle={:?}",
            w.resource::<Chronicle>()
                .0
                .iter()
                .map(|h| (h.def, h.ready))
                .collect::<Vec<_>>()
        ),
    ];

    let mut lines: Vec<String> = Vec::new();
    for e in w
        .try_query_filtered::<EntityRef, Without<IsResource>>()
        .expect("`IsResource` регистрирует сам `World`")
        .iter(w)
    {
        let mut p: Vec<String> = Vec::new();
        if let Some(u) = e.get::<UnitId>() {
            p.push(format!("cat={}", u.0));
        }
        if let Some(pos) = e.get::<Position>() {
            p.push(format!("at={},{}", pos.x, pos.y));
        }
        if let Some(c) = e.get::<Energy>() {
            p.push(format!("energy={}", c.0));
        }
        if let Some(c) = e.get::<Fed>() {
            p.push(format!("fed={}", c.0));
        }
        if let Some(c) = e.get::<Enlisted>() {
            p.push(format!("crew={:?}", c.spot));
        }
        if let Some(c) = e.get::<Health>() {
            p.push(format!("health={}", c.0));
        }
        if let Some(s) = e.get::<Skills>() {
            p.push(format!("xp={:?}", s.xp));
        }
        if let Some(g) = e.get::<Gear>() {
            p.push(format!("gear={:?}", g.0));
        }
        if let Some(c) = e.get::<Carrying>() {
            p.push(format!("carrying={},{}", c.item, c.count));
        }
        if let Some(path) = e.get::<Path>() {
            p.push(format!("path={:?}", path.steps));
        }
        if let Some(o) = e.get::<Order>() {
            p.push(format!("order={},{}", o.x, o.y));
        }
        if let Some(s) = e.get::<Stack>() {
            p.push(format!("stack={},{}", s.item, s.count));
        }
        if e.contains::<ToStore>() {
            p.push("tostore".into());
        }
        if let Some(b) = e.get::<Blueprint>() {
            p.push(format!(
                "bp={},{},{},{},{:?}",
                b.x, b.y, b.tile, b.progress, b.delivered
            ));
        }
        if let Some(r) = e.get::<Research>() {
            p.push(format!("topic={},{}", r.def, r.progress));
        }
        if let Some(c) = e.get::<Craft>() {
            p.push(format!(
                "craft={},{},{},{}",
                c.def,
                c.left,
                c.progress,
                c.delivered.len()
            ));
        }
        if let Some(d) = e.get::<Deal>() {
            p.push(format!(
                "deal={},{},{},{},{},{}",
                d.faction, d.item, d.count, d.unit, d.left, d.delivered
            ));
        }
        if let Some(m) = e.get::<Mission>() {
            p.push(format!("mission={},{:?},{:?}", m.def, m.node, m.field));
        }
        // Вид задачи, но не её адресат: «строит» переживает загрузку, а номер
        // чертежа — нет и не должен.
        for (has, name) in [
            (e.contains::<Assignment>(), "job:build"),
            (e.contains::<Haul>(), "job:haul"),
            (e.contains::<Rest>(), "job:rest"),
            (e.contains::<Study>(), "job:study"),
            (e.contains::<Researching>(), "job:research"),
            (e.contains::<Crafting>(), "job:craft"),
            (e.contains::<Equipping>(), "job:equip"),
            (e.contains::<Eating>(), "job:eat"),
            (e.contains::<Healing>(), "job:heal"),
            (e.contains::<Treating>(), "job:treat"),
            (e.contains::<Squad>(), "job:squad"),
            (e.contains::<Away>(), "away"),
            (e.contains::<Captive>(), "captive"),
            (
                e.get::<Captive>().and_then(|c| c.site) == Some(0),
                "held_at:0",
            ),
        ] {
            if has {
                p.push(name.into());
            }
        }
        if !p.is_empty() {
            lines.push(p.join(" "));
        }
    }
    // Сортировка, а не порядок обхода: тот зависит от истории вставок и у двух
    // миров совпасть не обязан (§11).
    lines.sort();
    out.extend(lines);
    out.join("\n")
}

/// Сторож снимка: каждый тип мира либо сохраняется, либо пропущен осознанно.
///
/// Забытый компонент — самая тихая поломка этого формата: мир после загрузки
/// просто немного другой, и не падает ничего. Ловится он здесь, потому что
/// `bevy_ecs` держит реестр: компоненты и ресурсы лежат в нём вместе
/// (`Components::register_resource` пишет в тот же список), а системы
/// регистрируют всё, что запрашивают, при инициализации расписания.
///
/// Проверка **двусторонняя**, и это возможно потому, что после пары тиков в
/// реестре оказывается весь мир целиком: расписание инициализирует системы, а
/// те регистрируют каждый запрошенный тип, даже если такой сущности сейчас
/// нет. Вторая сторона ловит мёртвую запись — тип, переименованный или
/// удалённый из `components.rs`, но забытый в списке.
#[test]
fn every_component_is_either_saved_or_skipped() {
    let mut sim = opened(Sim::new(CORE).expect("рулсет"));
    sim.tick_n(2);
    // Состав отряда на узле не запрашивает ни одна система: это конфигурация,
    // которую читает только фасад (§12.61). Реестр наполняют системы при
    // инициализации расписания, поэтому такой тип приходится назвать здесь
    // руками — иначе сторож объявит живой компонент мёртвой записью.
    sim.world.register_component::<Enlisted>();
    // След начисления опыта ставится `Commands`-ом и только тому, кто работал:
    // за два тика стартовая тройка успевает не всегда, а реестр наполняется
    // самой вставкой. Тот же случай, что выше, и та же строчка.
    sim.world.register_component::<Trained>();
    // Отметку дежурного связиста (§12.468) тоже читает только фасад.
    sim.world.register_component::<Role>();

    let listed: BTreeSet<String> = SAVED
        .iter()
        .copied()
        .chain(TASKS.iter().map(|t| t.name))
        .chain(SKIPPED.iter().map(|(name, _)| *name))
        .map(String::from)
        .collect();

    // Имя типа живёт в `DebugName` только с фичей `bevy_utils/debug` — её
    // включает dev-зависимость в `Cargo.toml`; без неё здесь были бы заглушки.
    let registered: BTreeSet<String> = sim
        .world
        .components()
        .iter_registered()
        .map(|(_, info)| info.name().to_string())
        .filter(|name| name.starts_with("sp_sim::"))
        .map(|name| short_name(&name).to_string())
        .collect();

    let unlisted: Vec<&String> = registered.difference(&listed).collect();
    assert!(
        unlisted.is_empty(),
        "в мире появились типы, которых нет ни в SAVED, ни в SKIPPED: {unlisted:?}.\n\
         Допиши их в `src/save/roster.rs`: сохраняется — в SAVED, не сохраняется — в SKIPPED \
         с причиной. Иначе снимок молча потеряет их, и мир после загрузки будет другим."
    );

    let dead: Vec<&String> = listed.difference(&registered).collect();
    assert!(
        dead.is_empty(),
        "в списках `src/save/roster.rs` перечислены типы, которых в мире нет: {dead:?}.\n\
         Похоже, их переименовали или удалили — убери и из списка."
    );
}

/// Определения типов из исходника: имя → (строки без комментариев, перечисление ли).
///
/// Разбор построчный и держится на `rustfmt`: тип начинается в нулевой колонке и
/// кончается строкой `}` либо `;`.
fn type_defs(src: &str) -> BTreeMap<String, (Vec<String>, bool)> {
    let mut out = BTreeMap::new();
    let mut attrs: Vec<String> = Vec::new();
    let mut lines = src
        .lines()
        .map(|l| l.split("//").next().unwrap_or("").trim_end())
        .filter(|l| !l.is_empty());
    while let Some(line) = lines.next() {
        // `#[serde(…)]` над типом — тоже форма: `tag`, `rename_all`.
        if line.starts_with("#[") {
            if line.starts_with("#[serde") {
                attrs.push(line.to_string());
            }
            continue;
        }
        let mut body = std::mem::take(&mut attrs);
        let bare = line.strip_prefix("pub(crate) ").unwrap_or(line);
        let Some((kind @ ("struct" | "enum" | "type"), rest)) = bare.split_once(' ') else {
            continue;
        };
        let end = rest
            .find(|c: char| !c.is_alphanumeric() && c != '_')
            .unwrap_or(rest.len());
        let (name, tail) = rest.split_at(end);
        body.push(tail.trim().to_string());
        if !line.ends_with(';') && !line.ends_with('}') {
            for l in lines.by_ref() {
                body.push(l.trim().to_string());
                if l == "}" || l == ");" {
                    break;
                }
            }
        }
        out.insert(name.to_string(), (body, kind == "enum"));
    }
    out
}

/// Какие типы названы в определении. Вариант перечисления — не тип: первое
/// слово строки у него пропускается.
fn named_types(body: &[String], is_enum: bool) -> BTreeSet<String> {
    body.iter()
        .filter(|l| !l.starts_with("#["))
        .flat_map(|l| {
            l.split(|c: char| !c.is_alphanumeric() && c != '_')
                .filter(|w| !w.is_empty())
                .skip(usize::from(is_enum))
        })
        .filter(|w| w.starts_with(char::is_uppercase))
        .map(String::from)
        .collect()
}

/// Форма снимка не меняется молча (§12.604).
///
/// Сторож состава (`every_component_is_either_saved_or_skipped`) не видит
/// переименованного поля, а разбор снимка такое поле прощает. Здесь от
/// `SaveFile` обходятся **все типы, до которых он дотягивается**, вместе с
/// `MapPlaces` и `AutoSquad` из компонентов: они едут в файл как есть. Отпечаток
/// берётся с имён и типов полей и с атрибутов serde; комментарии его не двигают.
///
/// Незнакомый тип роняет тест, а не пропускается: иначе новый DTO в другом
/// модуле остался бы без присмотра.
#[test]
fn the_save_shape_matches_its_format() {
    const STD: &[&str] = &["Option", "Vec", "String", "BTreeMap"];
    let mut defs = type_defs(include_str!("../save/file.rs"));
    defs.extend(type_defs(include_str!("../hex.rs")));
    for dir in ["components", "tasks"] {
        let dir = format!("{}/src/{dir}", env!("CARGO_MANIFEST_DIR"));
        for file in std::fs::read_dir(dir).expect("папка типов") {
            let src = std::fs::read_to_string(file.expect("файл").path()).expect("исходник");
            defs.extend(type_defs(&src));
        }
    }

    // `TaskDto` собирает макрос, и в исходнике его нет: варианты называет таблица.
    let tasks = TASKS.iter().map(|t| {
        let dto = (t.dto)().rsplit("::").next().unwrap();
        format!("{} {dto}", t.name)
    });
    defs.insert("TaskDto".to_string(), (tasks.collect(), true));

    let mut shape: BTreeMap<String, String> = BTreeMap::new();
    let mut queue = vec!["SaveFile".to_string()];
    while let Some(name) = queue.pop() {
        if STD.contains(&name.as_str()) || shape.contains_key(&name) {
            continue;
        }
        let (body, is_enum) = defs.get(&name).unwrap_or_else(|| {
            panic!("снимок везёт `{name}`, а где он описан, сторож не знает: допиши файл выше")
        });
        queue.extend(named_types(body, *is_enum));
        shape.insert(name, body.concat());
    }
    // Обход дошёл и до вложенных записей, и до типов из чужих модулей.
    for name in [
        "EntityDto",
        "HaulToDto",
        "FieldDto",
        "MapPlace",
        "AutoSquad",
        "Hex",
    ] {
        assert!(shape.contains_key(name), "сторож не дошёл до `{name}`");
    }

    let print = fingerprint(&format!("{shape:?}"));
    assert!(
        SHAPE == (FORMAT, print),
        "форма снимка изменилась, а `SHAPE` в `src/save.rs` прежний.\n\
         Старый файл читается иначе — подними `FORMAT`. Добавлено необязательное поле, без \
         которого старый файл верен, — `FORMAT` можно оставить.\n\
         Затем впиши: SHAPE = ({FORMAT}, {print:#018x})"
    );
}

/// Списки не пересекаются: тип не может одновременно сохраняться и не
/// сохраняться, а пересечение означало бы, что одну из двух записей забыли
/// убрать.
#[test]
fn the_two_lists_do_not_overlap() {
    let saved: BTreeSet<&str> = SAVED.iter().copied().collect();
    assert_eq!(saved.len(), SAVED.len(), "дубль в SAVED");

    let skipped: BTreeSet<&str> = SKIPPED.iter().map(|(name, _)| *name).collect();
    assert_eq!(skipped.len(), SKIPPED.len(), "дубль в SKIPPED");

    let both: Vec<&&str> = saved.intersection(&skipped).collect();
    assert!(both.is_empty(), "тип и сохраняется, и пропущен: {both:?}");
}

/// Загруженная партия — тот же мир, и дальше он живёт так же.
///
/// Сверка идёт **на каждом тике**, а не в конце: конечное состояние маскирует
/// расхождение — коты досыпают, кучи доезжают, и разошедшиеся миры сходятся
/// обратно. Тот же приём, что в `demolish_job_is_done_from_a_neighbour`.
#[test]
fn a_saved_game_continues_identically() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.add_squad(); // стартовый отряд до §12.349
    let sample = 2; // индекс `sample` в палитре предметов
    let bed = i32::from(live.tile_index("bed").expect("лежанка в палитре")); // технологией не закрыта

    // Мир должен успеть обрасти всем, что бывает в партии: снимок, снятый с
    // пустой базы, проверяет только карту и трёх котов.
    live.add_classroom(); // класс со §12.208 строит игрок
    live.add_storage(); // и склад со §12.215 — тоже
    live.put_item(4, 3, sample, 10);
    assert!(live.teach("excellent", "science"), "ученик за партой");
    live.tick_n(400);
    // «Учить» — один уровень (§12.269): доучившись до первого, кот встал.
    // Садим его снова, чтобы тема ждала учёного и дожила до снимка.
    assert!(live.teach("excellent", "science"), "и снова за партой");
    assert!(live.start_research(0), "тема взята: наука в работе");
    // На полу коридора (§12.237: постройка встаёт только на пол).
    assert!(
        live.add_blueprint_rect(7, 7, 2, 2, bed),
        "и стройка размечена"
    );
    // Первая вылазка забирает двоих: у базы остаётся один кот за партой, а
    // ушедшие дают `Away`, `Squad` и саму миссию — то, чего на базе не увидеть.
    assert!(
        live.launch(0, vec!["sp2".to_string(), "sp3".to_string()]),
        "и отряд ушёл на вылазку",
    );
    // Ходка по ноше короткая (§12.650): снимок — с дороги, работа — уже после загрузки.
    live.tick_until_away("sp2");
    live.tick_n(5);

    // Тест зелен только если сравнивать есть что: без этого он проверяет
    // равенство двух почти пустых строк (наступали, см. CLAUDE.md).
    let before = state_of(&live);
    for mark in ["cat=excellent", "topic=", "bp=", "job:", "away"] {
        assert!(
            before.contains(mark),
            "в мире для сверки нет «{mark}», сверять нечего:\n{before}",
        );
    }

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    // Правила в снимок не идут (§12.45): ворота, снятые `opened`, снимаем и
    // у загруженного — автоуборка за темой (§12.401).
    loaded.open_rules();
    assert_eq!(
        state_of(&loaded),
        before,
        "загруженный мир отличается сразу"
    );

    for step in 1..=300 {
        live.tick();
        loaded.tick();
        assert_eq!(
            state_of(&loaded),
            state_of(&live),
            "миры разошлись на {step}-м тике после загрузки"
        );
    }
}

/// Состав отряда на гараже переживает загрузку (§12.61, §12.152).
///
/// Он не задача и не ссылка на сущность — просто клетка на коте, — и именно
/// поэтому его легко забыть: без него загруженная партия распустила бы все
/// отряды молча, а игрок увидел бы пустые гаражи и решил, что промахнулся мимо
/// кнопки.
#[test]
fn a_crew_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.add_squad(); // стартовый отряд до §12.349
    let node = *live
        .node_cells_of()
        .first()
        .expect("рация в стартовой застройке");
    // Стартовый отряд собран контентом (§12.207), поэтому проверяем изменение
    // состава игроком: вычёркиваем одного и ждём двоих оставшихся.
    assert!(live.dismiss("sp3"));
    let before = live.roster_at(node.0, node.1);
    assert_eq!(before.len(), 2, "стартовый отряд без вычеркнутого");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    assert_eq!(
        loaded.roster_at(node.0, node.1),
        before,
        "загруженная партия забыла отряд",
    );
}

/// Обе закладки окна «Склад» переживают загрузку (§12.100).
///
/// Они ничего не делают сами — ни избранное, ни тикер на симуляцию не влияют, —
/// и ровно поэтому их легко было бы оставить в JS. Цену такого решения §12.96
/// уже показала на тумблере «Убирать сам»: ресурс в снимке сохраняется, а
/// переменная в виде начинается заново, и после загрузки зеркало врёт.
#[test]
fn bookmarks_survive_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let (faction, item) = live.first_traded_pair().expect("рулсет с рынком");
    assert!(live.set_ticker(item, faction, true));
    assert!(live.set_favorite(item, true));

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert_eq!(
        loaded.ticker_of(item),
        Some(faction),
        "загруженная партия забыла тикер",
    );
    assert!(loaded.is_favorite(item), "и избранное тоже");
}

/// Скрытая строка «Ресурсов» — третья закладка, и загрузку она переживает
/// так же (§12.418). Снятие возвращает строку, чужой индекс отклоняется.
#[test]
fn hidden_rows_survive_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let item = live.item_index("ration").expect("паёк");
    assert!(live.set_hidden(item, true));
    assert!(!live.set_hidden(usize::MAX, true), "предмета нет");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    assert!(loaded.is_hidden(item), "загруженная партия забыла скрытое");

    assert!(loaded.set_hidden(item, false));
    assert!(!loaded.is_hidden(item), "строка не вернулась");
}

/// Ссылки на сущности переживают загрузку: claim остаётся за тем же котом.
///
/// В снимке `Entity` не сохранишь — это индекс с поколением, у нового мира они
/// свои. Ссылки едут номерами в списке сущностей и раскладываются обратно вторым
/// проходом, и вот это здесь и проверяется: не «ссылка есть», а «ведёт туда же».
/// Промах ремапа не уронил бы ничего — площадка просто осталась бы за чужим
/// котом, а тема за несуществующим.
#[test]
fn claims_survive_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.add_squad(); // стартовый отряд до §12.349
    let sample = 2;
    let bed = i32::from(live.tile_index("bed").expect("лежанка в палитре"));

    live.add_classroom(); // класс со §12.208 строит игрок
    live.add_storage(); // и склад со §12.215 — тоже
    live.put_item(4, 3, sample, 10);
    assert!(live.teach("excellent", "science"));
    live.tick_n(800); // доучился и встал из-за парты
    // Берём тему, за которую садятся сразу: у пролога («Свойства образца»)
    // материал везут в лабораторию ногами (§12.133), и claim появился бы
    // сильно позже. Тест про ремап ссылок, а не про цепочку тем.
    live.set_tech("sample_lore");
    let materials = live.topic_index("materials").expect("тема есть");
    assert!(live.start_research(materials));
    live.tick_n(60); // и сел за тему — теперь она за ним
    assert!(live.add_blueprint_rect(7, 7, 2, 2, bed));
    assert!(live.launch(0, vec!["sp2".to_string(), "sp3".to_string()]));
    live.tick_n(120);

    let before = links_of(&live);
    // Сверять есть что: без claim'ов тест сравнил бы два пустых списка.
    assert!(
        before.iter().any(|l| l.starts_with("squad"))
            && before.iter().any(|l| l.starts_with("topic")),
        "в мире нет claim'ов для сверки: {before:?}",
    );

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");
    assert_eq!(links_of(&loaded), before, "claim'ы после загрузки поехали");
}

/// Все ссылки мира, разрешённые до устойчивых имён: кот — по `UnitId`,
/// площадка — по клетке, тема и миссия — по индексу в рулсете. Номера сущностей
/// сюда не попадают намеренно: они у двух миров разные по определению.
fn links_of(sim: &Sim) -> Vec<String> {
    let w = &sim.world;
    let name = |e: Entity| {
        w.get::<UnitId>(e)
            .map(|u| u.0.clone())
            .unwrap_or_else(|| "?".to_string())
    };
    let spot = |e: Entity| {
        w.get::<Blueprint>(e)
            .map(|b| format!("{},{}", b.x, b.y))
            .unwrap_or_else(|| "?".to_string())
    };

    let mut out: Vec<String> = Vec::new();
    for e in w
        .try_query_filtered::<EntityRef, Without<IsResource>>()
        .expect("`IsResource` регистрирует сам `World`")
        .iter(w)
    {
        let who = e.get::<UnitId>().map(|u| u.0.clone());
        if let (Some(who), Some(a)) = (&who, e.get::<Assignment>()) {
            out.push(format!("build {who} -> {}", spot(a.0)));
        }
        if let (Some(who), Some(h)) = (&who, e.get::<Haul>()) {
            let to = match h.to {
                HaulTo::Site(t) => format!("site {}", spot(t)),
                HaulTo::Sale(t) => {
                    format!("sale {}", w.get::<Deal>(t).map_or(-1, |d| d.item as i32))
                }
                HaulTo::Shop(t) => format!("shop {}", spot(t)),
                HaulTo::Lab(t) => format!("lab {}", spot(t)),
                HaulTo::Store(t) => format!("store {}", t.map_or("-".into(), name)),
                HaulTo::Hand(t, wait) => format!("hand {} {wait}", t.map_or("-".into(), name)),
                HaulTo::Put(x, y) => format!("put {x},{y}"),
            };
            out.push(format!("haul {who} -> {to}"));
            // Наводка — тоже ссылка на сущность, и она обязана пережить круг
            // снимка (§12.49): по ней раздатчик считает обещанное.
            if let Some(aim) = h.aim {
                let at = w
                    .get::<Position>(aim.pile)
                    .map(|p| format!("{},{}", p.x, p.y))
                    .unwrap_or_else(|| "?".to_string());
                out.push(format!("aim {who} -> {at} {}", aim.item));
            }
        }
        if let (Some(who), Some(r)) = (&who, e.get::<Researching>()) {
            out.push(format!(
                "topic {who} -> {}",
                w.get::<Research>(r.0).map_or(-1, |t| t.def as i32)
            ));
        }
        if let (Some(who), Some(c)) = (&who, e.get::<Crafting>()) {
            out.push(format!(
                "craft {who} -> {}",
                w.get::<Craft>(c.0).map_or(-1, |t| t.def as i32)
            ));
        }
        if let (Some(who), Some(s)) = (&who, e.get::<Squad>()) {
            out.push(format!(
                "squad {who} -> {}",
                w.get::<Mission>(s.0).map_or(-1, |m| m.def as i32)
            ));
        }
        if let (Some(who), Some(t)) = (&who, e.get::<Treating>()) {
            out.push(format!("treat {who} -> {}", name(t.0)));
        }
        if let (Some(who), Some(h)) = (&who, e.get::<Healing>())
            && let Some(medic) = h.medic
        {
            out.push(format!("medic {who} <- {}", name(medic)));
        }
        if let (Some(who), Some(q)) = (&who, e.get::<Equipping>()) {
            out.push(format!(
                "equip {who} -> {}",
                w.get::<Stack>(q.pile).map_or(-1, |s| s.item as i32)
            ));
        }
        if let (Some(who), Some(q)) = (&who, e.get::<Eating>()) {
            out.push(format!(
                "eat {who} -> {}",
                w.get::<Stack>(q.pile).map_or(-1, |s| s.item as i32)
            ));
        }
        if let (Some(who), Some(s)) = (&who, e.get::<Study>()) {
            out.push(format!("study {who} -> {},{:?}", s.skill, s.spot));
        }
        if let Some(b) = e.get::<Blueprint>()
            && let Some(a) = b.assignee
        {
            out.push(format!("site {},{} <- {}", b.x, b.y, name(a)));
        }
        if let Some(r) = e.get::<Research>() {
            for &a in &r.assignees {
                out.push(format!("topic {} <- {}", r.def, name(a)));
            }
        }
        if let Some(c) = e.get::<Craft>()
            && let Some(a) = c.assignee
        {
            out.push(format!("order {} <- {}", c.def, name(a)));
        }
    }
    out.sort();
    out
}

/// Снимок с другого рулсета не грузится, и отказ явный.
///
/// Индексы палитр лежат в снимке числами, а имена — только в YAML: без этой
/// проверки правка контента дала бы не ошибку, а тихо другой мир — кот с чужим
/// навыком, цена из чужого тайла. Отказ здесь честнее молчания.
#[test]
fn a_save_from_another_ruleset_is_refused() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.tick_n(50);
    let json = live.save().expect("снимок");

    // Правка контента, какой она и бывает: цифра в прайсе.
    let modded = CORE.replacen("danger: 2", "danger: 3", 1);
    assert_ne!(modded, CORE, "рулсет для проверки должен отличаться");

    assert!(
        Sim::load_from(&modded, &json).is_err(),
        "снимок загрузился в мир с другими правилами",
    );
    assert!(Sim::load_from(CORE, &json).is_ok(), "а на своём — грузится");
}

/// Снимок чужой версии формата не грузится.
///
/// `FORMAT` поднимают руками при каждой правке DTO, и это единственное, что
/// стоит между «схема разъехалась» и молча другим миром (см. комментарий у
/// самой константы). Проверяем, что отказ вообще работает.
#[test]
fn a_save_from_another_format_is_refused() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.tick_n(20);
    let json = live.save().expect("снимок");

    let older = json.replacen(&format!("\"version\":{FORMAT}"), "\"version\":0", 1);
    assert_ne!(older, json, "версия должна была найтись в файле");

    assert!(
        Sim::load_from(CORE, &older).is_err(),
        "снимок чужого формата загрузился",
    );
    assert!(Sim::load_from(CORE, &json).is_ok(), "а свой — грузится");
}

/// Журнал помнит, что делал игрок, и переживает сохранение.
///
/// Партию он не восстанавливает (её восстанавливает снимок), поэтому проверяем
/// ровно его назначение: команды на месте и после загрузки никуда не делись.
#[test]
fn the_trace_remembers_what_the_player_did() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let bed = i32::from(live.tile_index("bed").expect("лежанка в палитре"));
    live.tick_n(10);
    live.add_blueprint_rect(9, 6, 2, 2, bed);
    live.set_auto_tidy(false);
    live.teach("excellent", "science");

    let trace = live.trace();
    for mark in [
        format!("build_rect 9 6 2 2 {bed}"),
        "auto_tidy false".to_string(),
        "teach excellent science".to_string(),
    ] {
        assert!(trace.contains(&mark), "в журнале нет «{mark}»:\n{trace}");
    }

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");
    assert_eq!(loaded.trace(), trace, "журнал не пережил сохранение");
}

/// У каждого пропуска есть причина. Список без причин через полгода
/// неотличим от списка забытого.
#[test]
fn every_skip_has_a_reason() {
    for (name, reason) in SKIPPED {
        assert!(!reason.trim().is_empty(), "пропуск без причины: {name}");
    }
}

/// Взятые цели и три журнала переживают загрузку (§12.58).
///
/// Промах здесь **ничего не роняет**, и в этом вся опасность: цель, уже взятая
/// игроком, после загрузки просто открылась бы заново — а с ней и модальный
/// финал. Журналы отдельно от `Goals`: без них «Первая аптечка» после загрузки
/// ждала бы второй аптечки, хотя галочка на месте.
#[test]
fn goals_and_their_logs_survive_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    // Ставим то, что цели читают: взятую цель, успешную вылазку, сделанный
    // рецепт и заработок. Через мир их сюда не догнать за разумное время —
    // а проверяем мы перенос снимка, а не путь к состоянию.
    live.world.resource_mut::<Goals>().0.push(Taken {
        def: 1,
        at: 42,
        // Даты по условиям связки (§12.159) переносятся вместе с целью:
        // без них поздравление после загрузки соврало бы.
        parts: vec![40],
    });
    live.world
        .resource_mut::<GoalHolds>()
        .0
        .push(vec![Some(7), None]);
    live.world.resource_mut::<Raids>().0.push(0);
    live.world.resource_mut::<Crafted>().0.push(3);
    live.world.resource_mut::<Earned>().0 = 137;

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert!(loaded.goal_taken(1), "взятая цель осталась взятой");
    assert_eq!(loaded.goal_at(1), Some(42), "и помнит свой тик");
    assert_eq!(loaded.goal_parts(1), vec![40], "и даты по условиям связки");
    assert_eq!(
        loaded.goal_holds(0),
        vec![Some(7), None],
        "живые отметки невзятой цели пережили снимок",
    );
    assert_eq!(loaded.raids_done(), vec![0], "журнал вылазок");
    assert_eq!(loaded.crafted_done(), vec![3], "журнал производства");
    assert_eq!(loaded.earned(), 137, "журнал заработка");
}

/// Порог автопроизводства — правило игрока, а не правило рулсета (§12.65), и
/// промах здесь тоже ничего не роняет: база после загрузки просто перестала бы
/// держать запас, а игрок узнал бы об этом, когда деталей не окажется. Признак
/// `auto` у заказа отдельно: без него правило перестало бы вести уже
/// заведённый заказ, и «Отменить» появилась бы там, где её быть не должно.
#[test]
fn a_stocking_rule_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline(); // мир по расписанию тут только шум
    live.set_tech("workshops"); // тема «Мастерская» открывает и станок, и рецепт (§12.146)
    live.set_tech("planning"); // а «Автопроизводство» — само правило-порог (§12.93)
    let shop = i32::from(live.tile_index("shop").expect("мастерская в палитре"));
    assert!(live.add_blueprint(8, 7, shop), "мастерская размечена");
    live.tick_n(600); // коты подвезли лом и построили её
    // Правило заказывает только то, чем база может заплатить (§12.239), а
    // платит склад: без него стартовый запас лежит на полу неучтённым (§12.215).
    live.add_storage();
    // Заведомо выше стартового запаса деталей: порог, который база уже держит,
    // заказа не заводит — в том и смысл правила.
    assert!(live.set_stock(0, 20));
    live.tick_n(2);
    assert_eq!(live.craft_is_auto(0), Some(true), "заказ завело правило");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert_eq!(loaded.stock_min(0), 20, "порог на месте");
    assert_eq!(
        loaded.craft_is_auto(0),
        Some(true),
        "и заказ по-прежнему его"
    );
    // Отмена адресуется клеткой (§12.96), а мастерская здесь одна — та, что
    // разметили выше.
    assert!(!loaded.cancel_craft(8, 7), "а значит вручную не отменяется");
}

/// Набор ящика — четвёртое правило игрока (§12.195), и забыть его тише всего:
/// ящики остаются на карте и продолжают работать, только принимают снова всё, —
/// то есть разложенная игроком база молча перемешивается за десяток тиков.
#[test]
fn a_bin_setting_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    live.set_tech("bins"); // ворота у самой постройки (§12.195)
    let bin = i32::from(live.tile_index("bin").expect("ящик в палитре"));
    assert!(live.add_blueprint(8, 7, bin), "ящик размечен");
    live.tick_n(600); // коты подвезли материал и построили
    assert_eq!(i32::from(live.tile(8, 7)), bin, "ящик готов");
    assert!(live.set_bin(8, 7, 2, true), "и настроен под образцы");

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert_eq!(loaded.bin_of(8, 7), vec![2], "набор на месте");
}

/// Автовылазка — то же правило игрока, что и порог (§12.67), и промах здесь
/// столь же тихий: после загрузки гараж просто перестал бы ходить сам, а игрок
/// узнал бы об этом, не дождавшись отряда у двери.
#[test]
fn an_auto_raid_rule_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.add_squad(); // стартовый отряд до §12.349
    live.without_timeline();
    let node = live
        .node_cells_of()
        .first()
        .copied()
        .expect("рация в застройке");
    // Отряд на гараже стоит с нулевого тика (§12.207).
    let crew = live.roster_at(node.0, node.1);
    assert!(!crew.is_empty(), "стартовый отряд гаража");
    live.set_tech("callsigns"); // ворота автоматики (§12.93)
    assert!(live.set_auto_raid(0, node.0, node.1), "правило поставлено");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert_eq!(
        loaded.auto_raid_at(node.0, node.1),
        Some(0),
        "правило на месте",
    );
    assert_eq!(
        loaded.roster_at(node.0, node.1),
        crew,
        "и отряд, которому оно адресовано",
    );
}

/// Автопродажа — третье правило игрока того же рода (§12.87), и промах здесь
/// тише двух предыдущих: после загрузки база просто копит лом, и не происходит
/// ровно ничего — заметить это можно только по не растущим деньгам.
#[test]
fn a_selling_rule_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    // Пара берётся из самого рулсета: правило висит на предмете, но фракция
    // обязана этим предметом торговать (§12.87, §12.88).
    let (faction, item) = live.first_traded_pair().expect("кто-то чем-то торгует");
    live.set_tech("logistics"); // ворота автоматики (§12.93)
    assert!(live.set_sale(faction, item, 50), "правило поставлено");

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");

    // Покупатель сверяется наравне с числом: порядок полей в снимке менялся, а
    // тип — нет, и разъехавшийся снимок продавал бы лом не тому (§12.45).
    assert_eq!(
        loaded.sale_of(item),
        Some((faction, 50)),
        "порог на месте вместе с адресатом",
    );
}

/// Загруженная партия не встречает игрока стопкой тикеров (§12.120).
///
/// Базовая линия «что было открыто» едет в снимке ровно ради этого: без неё
/// первый же тик после загрузки объявил бы новостью весь список — заказы,
/// кандидатов и темы, которые у базы открыты давно.
#[test]
fn a_loaded_game_announces_nothing_new() {
    let mut live = opened(Sim::new(CORE).expect("мир"));
    live.without_timeline();
    live.tick_n(50);
    let before = live.news().len();

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.open_rules();
    loaded.without_timeline();
    loaded.tick_n(10);
    assert_eq!(
        loaded.news().len(),
        before,
        "после загрузки лента пополнилась: {:?}",
        loaded.news()
    );
}

/// Что база видела, она помнит и после загрузки (§12.131) — **включая то, чего
/// у неё больше нет**.
///
/// Именно этот случай шкала и заводилась держать: строка «Ткань — 0» обязана
/// пережить и то, что ткань кончилась, и перезагрузку. Считай мы видимость по
/// запасу — тест был бы зелёным и ничего не проверял.
#[test]
fn a_saved_world_remembers_what_it_saw() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    let cloth = live.item_index("cloth").expect("предмет `cloth`");

    // Кладём кучу, даём наблюдателю её заметить и тут же убираем.
    live.put_item(1, 1, cloth, 3);
    live.tick();
    assert!(
        live.seen(cloth),
        "куча пролежала тик, а база её не заметила"
    );
    live.take_item(1, 1, cloth);
    live.tick();
    assert_eq!(live.item_total(cloth), 0, "ткани в мире остаться не должно");

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert!(
        loaded.seen(cloth),
        "после загрузки строка «Ткань — 0» пропала: база забыла предмет, \
         который держала в лапах, — и игрок прочтёт это как исчезнувшую механику",
    );
}

/// Снимок без шкалы (формат до §12.131) не прячет склад: `restore` добирает
/// линию по самому миру и по закладкам игрока.
///
/// `#[serde(default)]` тут снисходителен намеренно — старые партии должны
/// грузиться, — но снисходительность без добора означала бы пустой склад у
/// базы, которая ходит в комбинезонах и держит паёк в шапке.
#[test]
fn an_old_snapshot_does_not_hide_the_shelves() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    live.tick();
    let scrap = live.item_index("scrap").expect("предмет `scrap`");
    assert!(live.seen(scrap));

    // Вырезаем шкалу из снимка — ровно так он выглядел до §12.131.
    let json = live.save().expect("снимок");
    let mut file: serde_json::Value = serde_json::from_str(&json).expect("разбор");
    file["state"]
        .as_object_mut()
        .expect("state")
        .remove("seen")
        .expect("поле `seen` в снимке");
    let older = serde_json::to_string(&file).expect("сборка");

    let loaded = Sim::load_from(CORE, &older).expect("загрузка");

    assert!(
        loaded.seen(scrap),
        "старый снимок спрятал строку лома: линию надо добирать по миру, \
         а не доверять пустому полю",
    );
}

/// Избранное из рулсета не делает предмет виденным (§12.131, §12.112).
///
/// Лом и деталь стоят в избранном у новой партии с нулевого тика, а свежая
/// партия на голом `Sim::new` их не видела. Добор `Seen` по закладкам при
/// загрузке объявлял их новостью и открывал дверь «Ресурсы» с двумя нулями.
#[test]
fn ruleset_favorites_are_not_seen_after_a_load() {
    let mut live = Sim::new(CORE).expect("рулсет");
    live.without_timeline();
    live.tick();
    let scrap = live.item_index("scrap").expect("предмет `scrap`");
    assert!(live.is_favorite(scrap), "лом в избранном рулсета");
    assert!(!live.seen(scrap), "свежая партия лома не видела");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    loaded.tick();

    assert!(
        !loaded.seen(scrap),
        "загрузка сделала лом виденным по одной закладке рулсета",
    );
    assert!(loaded.is_favorite(scrap), "избранное при этом цело");
}

/// Личное дело переживает загрузку. Промах здесь тихий: пустое дело от
/// настоящего не отличить, и загруженная партия объявила бы всех котов
/// новобранцами без прошлого.
#[test]
fn a_personal_record_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.add_squad(); // стартовый отряд до §12.349
    live.without_timeline();
    assert!(
        live.launch(0, vec!["excellent".to_string(), "sp2".to_string()]),
        "свалка открыта безвестной базе"
    );
    live.tick_n(600);
    assert_eq!(
        live.raids_of("excellent"),
        vec![(0, 1)],
        "сходил и вернулся"
    );

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert_eq!(loaded.raids_of("excellent"), vec![(0, 1)], "дело приехало");
    assert_eq!(loaded.joined_of("sp2"), 0, "и тик найма вместе с ним");
}

/// След начисления опыта переживает загрузку, и проверяется это **до** первого
/// тика: партия открывается на паузе (§12.45), и без записи в снимок панель
/// кота осталась бы без строки навыка до первой работы, которой может не быть
/// долго.
#[test]
fn the_trained_mark_survives_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    live.without_timeline();
    let build = live.skill_index("build").expect("домен «Стройка»");
    assert!(
        live.plan_demolish_rect(6, 10, 3, 4),
        "занимаем бригаду сносом"
    );
    live.tick_n(300);
    let who = ["excellent", "sp2", "sp3"]
        .into_iter()
        .find(|c| live.trained_of(c) == Some(build))
        .expect("кто-то из бригады успел поработать");

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");

    assert_eq!(loaded.trained_of(who), Some(build), "домен приехал");
}

/// Память «до чего дорастали коты» переживает загрузку (§12.257, §12.259):
/// учёный, открывший тему «Наставничество» и потом забывший науку (здесь —
/// обнулённый опыт; в игре — плен), не закрывает её и в загруженной партии.
#[test]
fn a_loaded_game_remembers_its_best_scientist() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let topic = live.topic_index("tutoring").expect("тема «Наставничество»");
    let science = live.skill_index("science").expect("наука");
    live.set_xp("sp3", science, 1400);
    live.tick_n(1);
    live.set_xp("sp3", science, 0);
    live.tick_n(1);
    assert!(live.topic_mastered(topic), "учёный третьего уровня отмечен");

    let json = live.save().expect("снимок");
    let loaded = Sim::load_from(CORE, &json).expect("загрузка");
    assert!(
        loaded.topic_mastered(topic),
        "загруженная партия забыла учёного"
    );
}

/// Участок, где оставили пленного (§12.397), переживает загрузку: по нему карта
/// штаба держит портрет у участка, и без него пленный после загрузки пропал бы
/// с карты, хотя в мире его по-прежнему ждут.
#[test]
fn a_captive_keeps_its_site_through_a_save() {
    let mut live = opened(Sim::new(CORE).expect("рулсет"));
    let cat = live.entity_of("sp2");
    live.world
        .entity_mut(cat)
        .insert((Captive { site: Some(3) }, Away));

    let json = live.save().expect("снимок");
    let mut loaded = Sim::load_from(CORE, &json).expect("загрузка");
    let cat = loaded.entity_of("sp2");
    assert_eq!(
        loaded.world.get::<Captive>(cat).and_then(|c| c.site),
        Some(3),
        "загруженный пленный забыл, где его держат",
    );
}

/// **Режим партии переживает снимок** (§12.465): загруженное испытание не
/// становится свободной игрой, и наоборот.
#[test]
fn the_game_mode_survives_a_reload() {
    for mode in [GameMode::Free, GameMode::Challenge] {
        let mut live = Sim::new(CORE).expect("рулсет");
        live.set_mode(mode);
        live.tick_n(3);
        let json = live.save().expect("снимок");
        let loaded = Sim::load_from(CORE, &json).expect("загрузка");
        assert_eq!(*loaded.world.resource::<GameMode>(), mode);
    }
}

/// Снимок несёт метку сборки (§12.467), а снимок без неё — от сборки старше
/// метки — грузится как прежде: поле необязательное, `FORMAT` тот же.
#[test]
fn a_save_carries_the_build_label() {
    let sim = opened(Sim::new(CORE).expect("рулсет"));
    let json = sim.save().expect("снимок");
    let file: serde_json::Value = serde_json::from_str(&json).expect("JSON");
    assert_eq!(file["build"], Sim::build_id(), "в снимке метка этой сборки");
    assert!(
        Sim::build_id().starts_with("src:"),
        "метка: {}",
        Sim::build_id()
    );

    let mut old = file.clone();
    old.as_object_mut().expect("объект").remove("build");
    assert!(
        Sim::load(CORE, &old.to_string()).is_ok(),
        "снимок без метки грузится"
    );
}

/// Снимок, в котором заполнено всё: у каждого поля — своё, не пустое значение, а
/// прочие варианты перечислений — по сущности на вариант.
fn full_save() -> serde_json::Value {
    let text = include_str!("../test_maps/full_save.json");
    let mut file: serde_json::Value = serde_json::from_str(text).expect("JSON");
    file["version"] = FORMAT.into();
    file["build"] = crate::save::BUILD.into();
    // Занятия — образцами из их файлов (§12.636); все ссылки ведут на первую соседку.
    let mut world = bevy_ecs::world::World::new();
    let cat = world.spawn_empty().id();
    for task in TASKS {
        (task.give)(&mut world, cat);
    }
    let tasks = tasks_dto(&world.entity(cat), &|_| Some(1));
    file["entities"][0]["tasks"] = serde_json::to_value(tasks).expect("JSON");
    file
}

/// Каждое поле снимка возвращается из мира тем же (§12.624). Забытое в `restore`
/// иначе не видит никто: `capture` собирает запись целиком, и пропуск там не
/// соберётся, а разбор пишет в мир по одному компоненту.
#[test]
fn every_field_survives_the_round_trip() {
    let mut full = full_save();
    let mut sim = Sim::new(CORE).expect("рулсет");
    let file = serde_json::from_value(full.clone()).expect("снимок разбирается");
    crate::save::restore(&mut sim.world, &file);
    let mut back = serde_json::to_value(crate::save::capture(&sim.world, 7)).expect("JSON");

    // Два поля меняются при загрузке намеренно: версия карты растёт
    // (инвариант 3), а «виденное» добирается по самому миру.
    full["map"]["version"] = 6.into();
    full["state"]["seen"] = back["state"]["seen"].clone();
    // Шкалы открытого рулсет заводит во всю палитру: хвост из `false` — не разница.
    for met in ["raids_met", "recruits_met", "sites_met"] {
        let list = back["state"][met].as_array_mut().expect("шкала");
        while list.last() == Some(&false.into()) {
            list.pop();
        }
    }
    for part in ["map", "state", "trace"] {
        assert_eq!(back[part], full[part], "{part}");
    }
    let pairs = back["entities"].as_array().expect("список").iter();
    for (got, want) in pairs.zip(full["entities"].as_array().expect("список")) {
        assert_eq!(got, want);
    }

    // И заполнено в образце действительно всё: новое поле обязано попасть сюда.
    let cat = &full["entities"][0];
    let defs = type_defs(include_str!("../save/file.rs"));
    for (name, sample) in [
        ("SaveFile", &full),
        ("MapDto", &full["map"]),
        ("StateDto", &full["state"]),
        ("EntityDto", cat),
        ("RecordDto", &cat["record"]),
        ("StructureDto", &cat["structure"]),
        ("BlueprintDto", &cat["blueprint"]),
        ("ResearchDto", &cat["research"]),
        ("CraftDto", &cat["craft"]),
        ("DealDto", &cat["deal"]),
        ("MissionDto", &cat["mission"]),
        ("FieldDto", &cat["mission"]["field"]),
        ("ThingDto", &cat["thing"]),
    ] {
        let missed: Vec<&str> = defs[name]
            .0
            .iter()
            .filter_map(|l| l.strip_prefix("pub(crate) ")?.split(':').next())
            // `off_call` только читается: пишется теперь `role` (§12.475).
            .filter(|&f| f != "off_call" && sample.get(f).is_none())
            .collect();
        assert!(missed.is_empty(), "{name}: в образце нет полей {missed:?}");
    }
    let tasks = cat["tasks"].as_array().expect("занятия");
    assert_eq!(tasks.len(), TASKS.len(), "занятия образца");
    for task in tasks {
        assert!(!task.to_string().contains("null"), "пустое поле: {task}");
    }
}
