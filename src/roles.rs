//! Специализация кота на базе (§12.475): радист, учёный или без специализации.
//!
//! Системы у специализации нет: это конфигурация игрока (`Role`), которую
//! читают фасад (кого зачислять, кого звать дежурным) и снимок. Здесь — одно
//! выражение «может ли кот её держать», общее у команды `set_role` и снимка.

use crate::components::{SkillRules, Skills, Spec};
use crate::skills::level_of;

/// Может ли кот держать специализацию: умеет её домен хоть на уровень 1.
///
/// Домена нет в рулсете — ворот нет (как у `relay::may_operate`, §12.291): в
/// синтетических схемах навыков нет вовсе, и запирать там роли незачем.
pub(crate) fn may_hold(skill_rules: &SkillRules, skills: Option<&Skills>, spec: Spec) -> bool {
    spec.skill().is_none_or(|id| {
        skill_rules
            .index_of(id)
            .is_none_or(|s| level_of(skill_rules, skills, s) >= 1)
    })
}
