//! Аддоны (§12.639): набор YAML, который дописывает записи в разделы рулсета.
//!
//! Склейка идёт **до** ядра и отдаёт обычный текст рулсета: мир, сохранение и отпечаток
//! об аддонах не знают. Записи встают в конец разделов, поэтому индексы палитр самой игры
//! не сдвигаются. Менять чужую запись и начало партии аддон не может.
//!
//! Файл аддона — `id`, `label`, `hint` и разделы с теми же именами, что в `core.yaml`.

use crate::ruleset::*;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};
use std::collections::{BTreeMap, BTreeSet};

/// Проверка записи раздела: разбор в её тип, с отказом на незнакомое поле.
type Check = fn(Value) -> Result<(), String>;

fn reads<T: DeserializeOwned>(entry: Value) -> Result<(), String> {
    serde_yaml::from_value::<T>(entry)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Разделы, куда аддон вправе дописывать. Нет здесь — правила всей игры (`energy:`,
/// `grid:`) или начало партии (`build:`, `units:`).
const SECTIONS: &[(&str, Check)] = &[
    ("items", reads::<ItemDef>),
    ("tiles", reads::<TileDef>),
    ("structures", reads::<StructureDef>),
    ("skills", reads::<SkillDef>),
    ("stats", reads::<StatDef>),
    ("perks", reads::<PerkDef>),
    ("factions", reads::<FactionDef>),
    ("missions", reads::<MissionDef>),
    ("abilities", reads::<AbilityDef>),
    ("sites", reads::<SiteDef>),
    ("blights", reads::<BlightDef>),
    ("meters", reads::<MeterDef>),
    ("actions", reads::<ActionDef>),
    ("drifts", reads::<DriftDef>),
    ("places", reads::<PlaceDef>),
    ("recruits", reads::<RecruitDef>),
    ("research", reads::<ResearchDef>),
    ("recipes", reads::<RecipeDef>),
    ("timeline", reads::<EventDef>),
    ("goals", reads::<GoalDef>),
];

/// Аддон в меню новой игры.
#[derive(Serialize)]
pub(crate) struct AddonCard {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) hint: String,
    /// Почему его не включить. Пусто — всё в порядке.
    pub(crate) error: String,
}

/// Прочесть аддон и примерить его к игре: сломанный виден в меню с причиной, а не
/// роняет партию.
pub(crate) fn card(core: &str, id: &str, text: &str) -> AddonCard {
    #[derive(Deserialize, Default)]
    struct Head {
        #[serde(default)]
        label: String,
        #[serde(default)]
        hint: String,
    }
    let head: Head = serde_yaml::from_str(text).unwrap_or_default();
    let error = merge(core, &[(id.to_string(), text.to_string())]).err();
    AddonCard {
        id: id.to_string(),
        label: if head.label.is_empty() {
            id.to_string()
        } else {
            head.label
        },
        hint: head.hint,
        error: error.unwrap_or_default(),
    }
}

/// Набор аддонов, записанный в сохранении.
pub(crate) fn of_save(json: &str) -> Vec<String> {
    #[derive(Deserialize, Default)]
    struct Head {
        #[serde(default)]
        addons: Vec<String>,
    }
    serde_json::from_str::<Head>(json)
        .unwrap_or_default()
        .addons
}

/// Вписать аддоны в рулсет по порядку списка. Без аддонов возвращается тот же текст,
/// байт в байт: от него зависит отпечаток сохранений (§12.45).
pub(crate) fn merge(core: &str, addons: &[(String, String)]) -> Result<String, String> {
    if addons.is_empty() {
        return Ok(core.to_string());
    }
    let mut all: Mapping = serde_yaml::from_str(core).map_err(|e| format!("рулсет: {e}"))?;
    // Чего не хватало и без аддона, на аддон не вешаем.
    let mut lacks: BTreeSet<String> = lost_names(&Ruleset::read(core)?).into_iter().collect();
    let mut text = String::new();
    for (id, yaml) in addons {
        let fail = |why: String| format!("аддон «{id}»: {why}");
        add(&mut all, id, yaml).map_err(fail)?;
        text = serde_yaml::to_string(&all).map_err(|e| fail(e.to_string()))?;
        let now = lost_names(&Ruleset::read(&text).map_err(fail)?);
        if let Some(why) = now.iter().find(|x| !lacks.contains(*x)) {
            return Err(fail(why.clone()));
        }
        lacks = now.into_iter().collect();
    }
    Ok(text)
}

/// Дописать разделы одного аддона.
fn add(all: &mut Mapping, id: &str, yaml: &str) -> Result<(), String> {
    let own: Mapping = serde_yaml::from_str(yaml).map_err(|e| e.to_string())?;
    if own.get("id").and_then(Value::as_str) != Some(id) {
        return Err("`id` в файле не совпадает с именем папки".into());
    }
    let list = |all: &mut Mapping, section: &str, entry: Value| {
        let slot = all.entry(section.into()).or_insert(Value::Null);
        if slot.is_null() {
            *slot = Value::Sequence(Vec::new());
        }
        match slot.as_sequence_mut() {
            Some(entries) => entries.push(entry),
            None => unreachable!("разделы палитр — списки"),
        }
    };
    let taken = |all: &Mapping, section: &str, name: &str| {
        (all.get(section).and_then(Value::as_sequence))
            .is_some_and(|xs| xs.iter().any(|x| name_of(x) == Some(name)))
    };
    let loaded = (all.get("addons").and_then(Value::as_sequence))
        .is_some_and(|xs| xs.iter().any(|x| x.as_str() == Some(id)));
    if loaded {
        return Err("вписан дважды".into());
    }
    for (key, entries) in own {
        let section = key.as_str().unwrap_or_default().to_string();
        if matches!(section.as_str(), "id" | "label" | "hint") {
            continue;
        }
        let Some((_, check)) = SECTIONS.iter().find(|(name, _)| *name == section) else {
            return Err(format!(
                "раздел `{section}` аддону закрыт или не существует"
            ));
        };
        let Value::Sequence(entries) = entries else {
            return Err(format!("раздел `{section}` — не список записей"));
        };
        for entry in entries {
            let Some(name) = name_of(&entry).map(String::from) else {
                return Err(format!("раздел `{section}`: у записи нет `id`"));
            };
            let who = format!("{section} «{name}»");
            if taken(all, &section, &name) {
                return Err(format!("{who}: такая запись уже есть"));
            }
            check(entry.clone()).map_err(|e| format!("{who}: {e}"))?;
            list(all, &section, entry);
        }
    }
    list(all, "addons", id.into());
    Ok(())
}

fn name_of(entry: &Value) -> Option<&str> {
    entry.get("id")?.as_str()
}

/// Ссылки на записи, которых нет. Мир такие молча пропускает (`init::rules::Ids`): у
/// самой игры опечатку ловят сторожа контента, а у аддона их нет.
pub(crate) fn lost_names(rs: &Ruleset) -> Vec<String> {
    let mut out = Vec::new();
    macro_rules! known {
        ($($list:ident)*) => {$(
            let $list: BTreeSet<&str> = rs.$list.iter().map(|x| x.id.as_str()).collect();
        )*};
    }
    known!(items tiles skills stats perks factions missions abilities sites);
    known!(blights places research recipes goals units);

    let mut need = |who: &str, what: &str, list: &BTreeSet<&str>, id: &str| {
        if !id.is_empty() && !list.contains(id) {
            out.push(format!("{who}: {what} «{id}» нет"));
        }
    };
    macro_rules! each {
        ($who:expr, $what:literal, $list:expr, $ids:expr) => {
            for id in $ids {
                need(&$who, $what, &$list, id);
            }
        };
    }
    for x in &rs.items {
        let who = format!("предмет «{}»", x.id);
        each!(who, "возможности", abilities, &x.grants);
        need(&who, "возможности", &abilities, &x.collected);
        each!(who, "навыка", skills, x.skills.keys());
        each!(who, "темы", research, &x.requires);
    }
    for x in &rs.tiles {
        let who = format!("тайл «{}»", x.id);
        for set in [&x.cost, &x.repair_cost, &x.holds] {
            each!(who, "предмета", items, set.keys());
        }
        each!(who, "предмета", items, x.sighted.iter().chain(&x.keeps));
        each!(
            who,
            "навыка",
            skills,
            x.teaches.iter().chain(x.mastered.keys())
        );
        need(&who, "навыка", &skills, &x.skill);
        need(&who, "темы", &research, &x.tech);
        need(&who, "заказа", &missions, &x.raided);
        each!(
            who,
            "тайла",
            tiles,
            [&x.after, &x.on, &x.reached, &x.examine, &x.repair]
        );
    }
    for x in &rs.structures {
        let who = format!("постройка «{}»", x.id);
        let cells = x.cells.iter().flatten().flatten();
        each!(
            who,
            "тайла",
            tiles,
            cells.filter(|c| *c != SLOT && *c != "~")
        );
        need(&who, "темы", &research, &x.tech);
    }
    for x in &rs.skills {
        need(&format!("навык «{}»", x.id), "параметра", &stats, &x.stat);
    }
    for x in &rs.factions {
        let who = format!("фракция «{}»", x.id);
        each!(who, "предмета", items, x.prices.keys());
        each!(
            who,
            "фракции",
            factions,
            x.prices.values().flat_map(|p| p.needs.keys())
        );
    }
    for x in &rs.missions {
        let who = format!("заказ «{}»", x.id);
        let sets = x.yields.iter().chain(&x.floor).chain([&x.loot]);
        each!(who, "предмета", items, sets.flat_map(BTreeMap::keys));
        each!(who, "предмета", items, &x.packs);
        each!(who, "фракции", factions, [&x.patron, &x.against]);
        each!(who, "фракции", factions, x.needs.keys());
        each!(who, "возможности", abilities, &x.abilities);
        need(&who, "темы", &research, &x.tech);
        need(&who, "заказа", &missions, &x.raided);
        need(&who, "тайла", &tiles, &x.after);
        need(&who, "кота", &units, &x.alone);
    }
    for x in &rs.abilities {
        need(
            &format!("возможность «{}»", x.id),
            "заказа",
            &missions,
            &x.after,
        );
    }
    for x in &rs.sites {
        need(&format!("участок «{}»", x.id), "очага", &blights, &x.blight);
    }
    for x in &rs.places {
        let loot = x.ranks.iter().flat_map(|r| r.loot.keys());
        let who = format!("место «{}»", x.id);
        each!(who, "предмета", items, loot);
        need(&who, "вида места", &places, &x.leaves);
    }
    for x in &rs.recruits {
        let who = format!("кандидат «{}»", x.id);
        each!(who, "предмета", items, x.cost.keys().chain(&x.gear));
        each!(who, "навыка", skills, x.skills.keys());
        each!(who, "параметра", stats, x.stats.keys());
        each!(who, "перка", perks, &x.perks);
        each!(who, "фракции", factions, x.needs.keys());
    }
    for x in &rs.research {
        let who = format!("тема «{}»", x.id);
        for set in [&x.cost, &x.specimen, &x.gives] {
            each!(who, "предмета", items, set.keys());
        }
        each!(who, "темы", research, &x.requires);
        each!(who, "навыка", skills, x.mastered.keys());
    }
    for x in &rs.recipes {
        let who = format!("рецепт «{}»", x.id);
        each!(who, "предмета", items, x.cost.keys().chain(x.gives.keys()));
        each!(who, "темы", research, &x.requires);
    }
    for x in &rs.timeline {
        let who = format!("событие «{}»", x.id);
        each!(who, "темы", research, &x.requires);
        each!(who, "предмета", items, x.gift.keys());
        each!(who, "участка", sites, x.seeds.keys());
        each!(who, "очага", blights, x.seeds.values());
    }
    for x in &rs.goals {
        let who = format!("цель «{}»", x.id);
        need(&who, "цели", &goals, &x.after);
        each!(who, "тайла", tiles, &x.tile);
        each!(who, "предмета", items, x.stored.keys());
        each!(who, "темы", research, &x.tech);
        each!(who, "заказа", missions, &x.raid);
        each!(who, "рецепта", recipes, &x.craft);
        each!(who, "фракции", factions, x.standing.keys());
    }
    out
}
