// Шкалы кота: потребности и навык.

import { meterLabel, meterWord } from "../labels.js";
import { esc } from "./text.js";
import { meta } from "../state.js";

// Полоска на долю пути или шкалы. `cls` — её краска.
export const barHtml = (pct, cls = "", tint = "") =>
  `<div class="bar"><i${cls ? ` class="${cls}"` : ""} style="width:${pct}%${tint ? `;background:${tint}` : ""}"></i></div>`;

// Строка «что — сколько» и полоска под ней (§12.590): шкалы кота, тема, заказ,
// площадка, склад. `name` и `value` — готовая разметка.
export const barRow = (name, value, pct, cls, tint) =>
  `<div class="cat-row"><span>${name}</span><b>${value}</b></div>` +
  barHtml(pct, cls, tint);

// Шкала кота с её словом: доля стоит числом и полоской.
const needRow = (name, pct, cls, note, tint) =>
  '<div class="cat-skill">' +
  barRow(name, `${pct}%`, pct, cls, tint) +
  (note ? `<div class="cat-sub">${note}</div>` : "") +
  "</div>";

// Бодрость, сытость и здоровье — **одно выражение** на панель кота и на
// «Личное дело» (§12.341): пороги и слова под шкалой разойтись не могут.
export function needBars(e, always) {
  const parts = [];
  // У бодрости два порога, и они забирают кота по-разному (§12.33): выше
  // `tired` он работает, ниже — уходит спать освободившись, ниже `critical` —
  // бросает начатое. Оба надо назвать словами: без них полоска на 30 % и
  // полоска на 10 % выглядят одинаково, а кот с них ведёт себя по-разному.
  // В панели — **только когда просели** (§12.53): полная шкала не отвечает ни
  // на один вопрос игрока, а три полных полоски подряд прячут ту одну, которая
  // и объясняет, почему кот ведёт себя странно. В «Личном деле» — всегда
  // (`always`, §12.341): там спрашивают «каков этот кот целиком», и полная
  // шкала там тоже ответ. «Просела» меряется **показанным** числом, а не сырым:
  // сытость тает каждый тик, и 998 из 1000 рисовалось бы полоской «100%» —
  // полной шкалой, которую правило и прячет.
  const energyPct =
    e.energy.max > 0 ? Math.round((e.energy.now / e.energy.max) * 100) : 100;
  if (e.energy.max > 0 && (always || energyPct < 100)) {
    const pct = energyPct;
    const spent = e.energy.critical > 0 && e.energy.now <= e.energy.critical;
    const note = spent
      ? "на исходе сил: бросит работу"
      : e.energy.now <= e.energy.tired
        ? "устал: доработает и пойдёт спать"
        : "";
    parts.push(needRow("Бодрость", pct, spent ? "spent" : "rest", note));
  }
  // Сытость — вторая потребность (§12.36). Цена голода списывается с бодрости,
  // а не со шкалы рядом, поэтому «голоден» надо назвать словом: иначе игрок
  // видит, что коты всё время спят, и не связывает это с пустым складом.
  const fedPct = e.fed.max > 0 ? Math.round((e.fed.now / e.fed.max) * 100) : 100;
  if (e.fed.max > 0 && (always || fedPct < 100)) {
    const pct = fedPct;
    const starving = e.fed.now <= 0;
    const note = starving
      ? "голодает: бодрость горит вдвое"
      : e.fed.now <= e.fed.hungry
        ? "проголодался"
        : "";
    parts.push(needRow("Сытость", pct, starving ? "starving" : "fed", note));
  }
  // Здоровье — третья шкала (§12.37). Её роняет только провал вылазки, поэтому
  // просевшая полоска всегда означает «этот кот только что вернулся с плохой
  // вылазки», а порог надо назвать словом: ниже него кота не берут в отряд, и
  // без подписи игрок прочитает молчащую кнопку как поломку.
  const healthPct =
    e.health.max > 0 ? Math.round((e.health.now / e.health.max) * 100) : 100;
  if (e.health.max > 0 && (always || healthPct < 100)) {
    const pct = healthPct;
    const hurt = e.health.now <= e.health.hurt;
    const note = hurt
      ? "ранен: не работает и на вылазку не идёт"
      : e.health.now < e.health.max
        ? "царапины"
        : "";
    parts.push(needRow("Здоровье", pct, hurt ? "hurt" : "health", note));
  }
  // Свои шкалы рулсета (§12.634) — тем же правилом показа.
  (e.meters ?? []).forEach((level, i) => {
    const def = meta.meters[i];
    const pct = Math.round((level / def.max) * 100);
    if (!always && pct >= 100) return;
    const note =
      level <= 0 ? meterWord(i, "empty") : level < def.low ? meterWord(i, "low") : "";
    parts.push(needRow(esc(meterLabel(i)), pct, "", esc(note), def.look?.tint));
  });
  return parts;
}

// Полоска домена: уровень, прогресс до следующего порога и причина, если он
// упёрся. **Одно выражение на панель кота и на «Личное дело»** — иначе они
// разойдутся в том, что считают потолком (§12.42).
// `flat` — не рисовать полоску, упёршуюся в потолок: она стоит полной всегда и
// не отвечает ни на один вопрос, ровно как полная шкала бодрости (§12.53).
// Причина остановки при этом остаётся словом строкой ниже («потолок», «предел:
// Ум 5»), то есть исчезает картинка, а не ответ.
// `note` — слово вместо счёта опыта; `more` — приписка к строке под полоской.
export function skillBlock(e, def, i, { note, flat, more = "" } = {}) {
  const s = e.skills?.[i];
  if (!s) return "";
  const levels = def.levels ?? [];
  const from = s.level > 0 ? levels[s.level - 1] : 0;
  // Врождённый предел — это не потолок навыка: полоска, вставшая на месте,
  // обязана назвать причину, иначе игрок прочтёт её как поломку (§12.42).
  const capped = s.cap > 0 && s.level >= s.cap;
  const born = capped && s.cap < levels.length;
  // next = 0 — навык на потолке: полоска полная, порога дальше нет.
  const pct =
    capped || s.next <= from
      ? 100
      : Math.round(((s.xp - from) / (s.next - from)) * 100);
  const why = born
    ? `предел: ${esc(statLabel(def.stat))} ${e.stats?.[statIndex(def.stat)] ?? 0}`
    : capped || s.next <= 0
      ? "потолок"
      : `${s.xp} / ${s.next}`;
  const full = capped || s.next <= 0;
  const [name, value] = [esc(def.label || def.id), s.level];
  return (
    (flat && full
      ? `<div class="cat-row"><span>${name}</span><b>${value}</b></div>`
      : barRow(name, value, pct, born ? "capped" : "")) +
    // Заметка вида «сейчас не растёт» отвечает на «почему полоска стоит», а у
    // упёршегося в предел на тот же вопрос отвечает сама причина предела —
    // и она вернее: рост там не встал, он кончился (§12.42).
    `<div class="cat-sub">${capped ? why : (note ?? why)}${more}</div>`
  );
}

export function statIndex(id) {
  return (meta.stats ?? []).findIndex((s) => s.id === id);
}

export function statLabel(id) {
  const def = (meta.stats ?? []).find((s) => s.id === id);
  return def?.label || id;
}
