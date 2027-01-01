//! Вылазка в снимке и обратно: заявка (`Mission`) и отряд снаружи (`Field`).

use crate::components::*;

use super::file::*;

pub(super) fn mission_dto(m: &Mission) -> MissionDto {
    MissionDto {
        def: m.def,
        node: m.node,
        exit: m.exit,
        brief: m.brief,
        gone: m.gone,
        span: m.span,
        covered: m.covered,
        saved: m.saved,
        verdict: m.verdict.map(|v| (v.share, v.failed)),
        site: m.site,
        spot: m.spot,
        rank: m.rank,
        cut: m.cut,
        toll: m.toll,
        abilities: m.abilities,
        gather: m.gather,
        load: m.load,
        stint: m.stint,
        first: m.first,
        solo: m.solo,
        joined: m.joined.clone(),
        part: m.part,
        crew: m.crew,
        workers: m.workers.clone(),
        drained: m.drained,
        harmed: m.harmed,
        fame: m.fame,
        got: m.got.clone(),
        field: field_dto(&m.field),
        sure: m.sure,
        outgrown: m.outgrown,
    }
}

pub(super) fn mission_of(m: &MissionDto) -> Mission {
    Mission {
        covered: m.covered,
        saved: m.saved,
        def: m.def,
        node: m.node,
        exit: m.exit,
        brief: m.brief,
        gone: m.gone,
        span: m.span,
        site: m.site,
        spot: m.spot,
        rank: m.rank,
        verdict: m.verdict.map(|(share, failed)| Verdict { share, failed }),
        cut: m.cut,
        toll: m.toll,
        abilities: m.abilities,
        gather: m.gather,
        load: m.load,
        stint: m.stint,
        first: m.first,
        solo: m.solo,
        crew: m.crew,
        joined: m.joined.clone(),
        part: m.part,
        workers: m.workers.clone(),
        drained: m.drained,
        harmed: m.harmed,
        fame: m.fame,
        got: m.got.clone(),
        // Прогноз сбора (§12.370) пересчитает следующий тик.
        due: 0,
        rest: Vec::new(),
        field: field_of(&m.field),
        sure: m.sure,
        outgrown: m.outgrown,
    }
}

fn field_dto(f: &Field) -> FieldDto {
    FieldDto {
        at: f.at,
        route: f.route.clone(),
        step: f.step,
        led: f.led,
        spur: f.spur,
        off: f.off,
        back: f.back,
        goal: f.goal.tag().to_string(),
        work: f.work,
        work_span: f.work_span,
        waited: f.waited,
        carried: f.carried.clone(),
        rescued: f.rescued,
        turned: f.turned,
        camp: f.camp,
    }
}

fn field_of(f: &FieldDto) -> Field {
    Field {
        at: f.at,
        route: f.route.clone(),
        step: f.step,
        led: f.led,
        spur: f.spur,
        off: f.off,
        back: f.back,
        goal: match f.goal.as_str() {
            "work" => Goal::Work,
            "home" => Goal::Home,
            _ => Goal::Stand,
        },
        work: f.work,
        work_span: f.work_span,
        waited: f.waited,
        carried: f.carried.clone(),
        rescued: f.rescued,
        turned: f.turned,
        camp: f.camp,
    }
}
