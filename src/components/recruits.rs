//! Найм: кандидаты и знакомство с ними.

use super::Spec;
use bevy_ecs::prelude::Resource;

/// Кандидаты, хоть раз открытые целиком — известностью и доверием разом
/// (§12.272). Дословно `RaidsMet`: монотонна, как `Seen`, отмечает её
/// наблюдатель `note_news`, едет в снимок.
///
/// Ради неё новость о кандидате звучит **один раз за партию**: репутация
/// знаковая (§12.43), и колебание у порога иначе слало бы «вышел на связь» /
/// «не откликается» каждой второй вылазкой. Она же даёт окну «Найм» сказать
/// «отношения испортились» вместо «нужна репутация» — потерял, а не не дорос.
#[derive(Resource, Default)]
pub(crate) struct RecruitsMet(pub(crate) Vec<bool>);

impl RecruitsMet {
    pub(crate) fn met(&self, def: usize) -> bool {
        self.0.get(def).copied().unwrap_or(false)
    }

    pub(crate) fn mark(&mut self, def: usize) {
        if self.0.len() <= def {
            self.0.resize(def + 1, false);
        }
        self.0[def] = true;
    }
}

/// Кандидаты на найм по индексу записи в рулсете. Пустой ресурс = нанимать
/// некого: так живут тесты чужих механик.
#[derive(Resource, Default)]
pub(crate) struct RecruitRules(pub(crate) Vec<RecruitRule>);

#[derive(Default, Clone)]
pub(crate) struct RecruitRule {
    /// Он же `UnitId` будущего кота: нанять дважды одного и того же нельзя,
    /// и проверяется это по самому коту, а не по отдельному списку нанятых.
    pub(crate) id: String,
    pub(crate) sprite: String,
    pub(crate) requires: i32,
    /// Чем платим — набор `(предмет, сколько)`, упорядоченный по имени
    /// предмета, как цена тайла и добыча (§12.21).
    pub(crate) cost: Vec<(usize, i32)>,
    /// Стартовый опыт: `(домен, очки)`.
    pub(crate) skills: Vec<(usize, i32)>,
    /// Врождённые параметры: `(параметр, сколько)` (§12.42). Опыт кандидат
    /// доберёт работой, а это — то, чего он не доберёт никогда, и ровно
    /// поэтому игрок на него смотрит.
    pub(crate) stats: Vec<(usize, i32)>,
    pub(crate) perks: Vec<String>,
    /// Пол доверия: `(фракция, сколько)`. Только ворота — найм репутацию не
    /// двигает, это покупка, а не поступок (§12.43).
    pub(crate) needs: Vec<(usize, i32)>,
    /// С чем приходит надетым — индексы `items:` (§12.256). Личная вещь
    /// (анализатор Антенны) другого пути в мир не имеет.
    pub(crate) gear: Vec<usize>,
    /// Специализация, с которой приходит (§12.478); `None` — умолчание
    /// (`Sim::role_of`).
    pub(crate) role: Option<Spec>,
}
