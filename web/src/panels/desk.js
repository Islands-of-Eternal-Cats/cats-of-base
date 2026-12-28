// Парта и кафедра: кто учится, кто сядет, чему здесь учат.

import { lastSnap, meta, selectedUnits } from "../state.js";
import { atStudy, tileDefAt, tutorWaitWord } from "../labels.js";
import { esc } from "../ui/text.js";

// Докуда ученик дошёл за партой, 0…1 — **одно выражение** на полоску под
// котом на карте и на карточку парты (§12.338): до него карта считала от нуля
// опыта, а карточка — от порога уровня, и одна и та же учёба показывалась
// двумя долями.
// Доля считается от порога текущего уровня, как в `skillBlock`: «Учить» —
// один уровень (§12.269), и полоска от нуля опыта показывала бы у ученика
// с набранными уровнями долю всего пути, а не того, что парта ему даёт.
// Цель — порог следующего уровня (`next`), но не выше потолка парты: `desk`
// сам по себе — весь путь, докуда парта доводит, а не один уровень.
export function lessonFrac(e, i) {
  const skill = e.skills?.[i];
  if (!skill) return 0;
  const levels = (meta.skills ?? [])[i]?.levels ?? [];
  const from = skill.level > 0 ? (levels[skill.level - 1] ?? 0) : 0;
  const to = skill.next > 0 ? Math.min(skill.next, skill.desk) : skill.desk;
  if (to <= from) return 0;
  return Math.max(0, Math.min(1, (skill.xp - from) / (to - from)));
}

// Парта — карточкой, как заказ в ячейке станка (§12.147): у неё есть полоска
// (докуда парта довела кота) и отмена решения игрока.
//
// §12.80 не нарушен по тому же доводу, что у «Отменить» у заказа: цена написана
// прямо над кнопкой — кого учат, чему и докуда дошли. Само зачисление здесь
// кнопкой не стоит: за парту отправляют кликом по клетке (§12.85), и вторая
// дорога к тому же решению была бы вторым экземпляром выбора.
//
// Ученика ищем **двумя способами**, и это не перестраховка. Приписка идёт к
// домену, а не к клетке (§12.84): кота, которого увели сон, голод или рана, за
// партой нет, но он вернётся сам — и ровно на эти сотни тиков кнопка пропадала
// бы. Поэтому пустая парта говорит о приписанном к её домену, но только о том,
// кто **не сидит за другой партой**: иначе соседняя пустая парта хвасталась бы
// чужим учеником.
export function deskCell(snap, x, y, def) {
  const domains = deskDomains(def);
  if (!domains.length) return [];
  const ents = snap.entities ?? [];
  const here = ents.find((e) => atStudy(e) && e.x === x && e.y === y);
  // Сидящего за **другой** партой того же домена сюда пускать нельзя: это уже
  // не про эту клетку. Всех остальных приписанных — можно, и строка о них
  // говорит про домен, а не про место: за какую из свободных парт кот сядет,
  // решает ядро, и назвать здесь одну значило бы обещать не то (§12.16).
  const atDesk = (e) => atStudy(e) && isDesk(tileDefAt(e.x, e.y));
  const cat = here ?? ents.find((e) => domains.includes(e.study) && !atDesk(e));
  if (!cat) {
    const out = [
      `<div class="cat-sub">парта свободна: учит ${deskLabels(def)}</div>`,
    ];
    // Почему второй клик не посадит выбранного кота (§12.53): молчащая клетка
    // читается как поломка ровно так же, как молчащая кнопка. Потолок парты
    // считает ядро (`desk` у навыка) — врождённого предела в виде нет.
    if (selectedUnits.length === 1) {
      const one = ents.find((e) => e.id === selectedUnits[0]);
      const capped = domains.every((k) => {
        const skill = one?.skills?.[k];
        return skill && skill.xp >= skill.desk;
      });
      if (one && capped)
        out.push(
          `<div class="cat-sub">${esc(one.id)} на её потолке: дальше только практика</div>`,
        );
    }
    return out;
  }
  // Домен — то, чему кот учится за партой сейчас (`lesson`, §12.338), иначе
  // приписка (§12.290): парта учит нескольким.
  const i = domains.includes(cat.lesson)
    ? cat.lesson
    : domains.includes(cat.study)
      ? cat.study
      : domains[0];
  const pct = Math.round(lessonFrac(cat, i) * 100);
  // Имя ученика стоит в заголовке, а не отдельной строкой под полоской: «sp2
  // занимается» при сидящем коте не добавляет к «Наука · sp2 — 25 %» ничего,
  // и вместе с «здесь: sp2» ниже одно и то же имя стояло трижды. Строка
  // остаётся только там, где ей есть что сказать, — когда кота за партой нет.
  const state = here
    ? ""
    : cat.away
      ? "не на базе — вернётся за парту сам"
      : tutorWaitWord(cat) || "приписан: сядет за свободную парту сам";
  return [
    '<div class="cat-skill">' +
      `<div class="cat-row"><span>${esc(meta.skills?.[i]?.label ?? "")} · ${esc(cat.id)}</span><b>${pct}%</b></div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div>` +
      (state ? `<div class="cat-sub">${state}</div>` : "") +
      `<button class="tool study-off" data-key="unteach@${esc(cat.id)}" ` +
      `data-id="${esc(cat.id)}"><span>Снять с учёбы</span></button>` +
      "</div>",
  ];
}

/// Класс у места учителя (§12.287) — из снимка, по клетке места учителя.
export function classAt(snap, x, y) {
  return (snap?.classes ?? []).find((c) => c.x === x && c.y === y) ?? null;
}

/// Место учителя: кто учит, сколько учеников и во что это встаёт учителю
/// (§12.287). Множитель приходит из ядра (`load`, тем же `class_load`, каким
/// считает `tire`): своей арифметики усталости у вида нет. Пустое место
/// говорит, что учитель сядет сам, — молчащая клетка читалась бы поломкой
/// (§12.53).
export function lecternCell(snap, x, y) {
  const c = classAt(snap, x, y);
  if (!c) return [];
  if (!c.teacher)
    return [
      '<div class="cat-sub">учителя нет: сядет сам, когда за партой ученик</div>',
    ];
  const tired =
    c.load > 100
      ? ` · устаёт ×${(c.load / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}`
      : "";
  return [
    `<div class="cat-sub">учит ${esc(c.teacher)} · учеников ${c.pupils}${tired}</div>`,
  ];
}

// Приписан ли выбранный кот **к этой самой клетке** (§12.85): за эту парту или
// на эту рацию. Второй клик тогда ничего не меняет, и обещать перемену нечем.
export function alreadyHere(def, x, y) {
  if (selectedUnits.length !== 1) return false;
  const cat = (lastSnap?.entities ?? []).find((e) => e.id === selectedUnits[0]);
  if (!cat) return false;
  // Кот уже послан сюда приказом (§12.86): второй клик повторит тот же приказ,
  // то есть не изменит ничего. Проверка стоит **до** ролей, потому что верна
  // для любой клетки — у пола других причин «уже здесь» нет вовсе.
  if (cat.order_x === x && cat.order_y === y) return true;
  if (def?.relay) return cat.post_x === x && cat.post_y === y;
  if (!isDesk(def)) return false;
  // У парты приписка к **домену**, а не к клетке (§12.84), поэтому «уже здесь»
  // значит «уже учится этому»: кот, идущий к соседней парте того же домена,
  // тоже никуда не денется. Позицию сюда добавлять нельзя — на дороге к парте
  // рамка снова загорелась бы, а это ровно тот случай, на котором её и
  // поймали: она обещает перемену коту, который и так идёт.
  return deskDomains(def).includes(cat.study);
}

// Сядет ли выбранный кот за эту парту по второму клику (§12.85). Условия те же,
// что у `teach_at` в ядре, — но здесь они только выбирают слово: ошибись эта
// проверка, и хуже обещания «пойдут» не станет, а команду всё равно решает ядро.
//
/// Кто из выбранных котов сядет за парту по клику в эту клетку — в порядке
/// выбора, ровно так, как ядро разберёт приказы (§12.85, §12.287).
///
/// Мест — парты того же объекта (`ClassSnap.seats` из ядра), кликнутая
/// первой: занята она — `teach_at` сажает за соседнюю. Кому парта ничего не
/// даст, за неё не сядет, и места не займёт.
export function deskWelcomes(def, x, y) {
  if (!isDesk(def) || !selectedUnits.length) return [];
  const domains = deskDomains(def);
  const ents = lastSnap?.entities ?? [];
  const seats = (lastSnap?.classes ?? []).find((c) =>
    c.seats.some(([sx, sy]) => sx === x && sy === y),
  )?.seats ?? [[x, y]];
  // Занятую парту ядро отклонит, и клик останется приказом: обещать за неё
  // учёбу — это соврать ровно там, где игрок и так удивится (§12.20).
  let free = seats.filter(
    ([sx, sy]) =>
      !ents.some(
        (e) =>
          !selectedUnits.includes(e.id) &&
          atStudy(e) &&
          e.x === sx &&
          e.y === sy,
      ),
  ).length;
  const out = [];
  for (const id of selectedUnits) {
    if (free <= 0) break;
    // Домен выбирает ядро (`teach_at`, §12.290): приписка, иначе первый по
    // списку парты, где есть куда расти. Здесь — только «сядет ли вообще».
    const cat = ents.find((e) => e.id === id);
    const gives = (k) => {
      const skill = cat?.skills?.[k];
      return skill && skill.xp < skill.desk;
    };
    const k = domains.includes(cat?.study) ? cat.study : domains.find(gives);
    if (k === undefined || !gives(k)) continue;
    out.push(id);
    free -= 1;
  }
  return out;
}

// Парта хранит `id` навыка, а не его номер (§12.18) — отсюда поиск по имени, а
// не индексация, как у перков и технологий.
//
// Домены парты индексами палитры навыков (§12.290: `teaches` — список).
function deskDomains(def) {
  return (def?.teaches ?? [])
    .map((id) => (meta.skills ?? []).findIndex((s) => s.id === id))
    .filter((i) => i >= 0);
}

export function isDesk(def) {
  return deskDomains(def).length > 0;
}

// «Наука» · «Связь» — чему учит парта.
export function deskLabels(def) {
  return deskDomains(def)
    .map((i) => `«${esc(meta.skills[i].label)}»`)
    .join(", ");
}
