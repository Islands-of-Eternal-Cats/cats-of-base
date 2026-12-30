// Строка кота в списке штаба.

import { crewEdit, crewStay, raidWinEl } from "./state.js";
import {
  atStudy,
  itemLabel,
  nodeAt,
  perkLabel,
  radioOnBase,
} from "../labels.js";
import { lastSnap, meta, missionsOut, wounded } from "../state.js";
import { crewBox, crewField, skillChip } from "../ui/crew.js";
import { portraitHtml } from "../ui/portrait.js";
import { esc } from "../ui/text.js";
import { gearSlots, roleSlot } from "../windows/slots.js";
import { catFacts, crewEditButton } from "./roster.js";
import { squadPicked } from "./pick.js";
import {
  ORDERS_TIP,
  jobLabel,
  missionHolds,
  relayLevel,
  roadCutWord,
  ruleOfNode,
  squadRuled,
  takesOrders,
} from "./raids.js";
import { radioSlotButton } from "./radio.js";
import { STAT_GLYPHS } from "../glyphs.js";
import { itemGlyph, statGlyph } from "../ui/glyph.js";
import { packText } from "../windows/dossier.js";

// Кто ещё умеет (§12.556): рация и колба в строке кота спрятаны, пока он не
// специалист. Наведение на такой знак показывает всех умеющих, щелчок —
// оставляет их на экране.
export let skillPin = "";

export function skillShow(hover = "") {
  for (const id of ["relay", "science"]) {
    raidWinEl.classList.toggle(`see-${id}`, id === skillPin || id === hover);
    raidWinEl.classList.toggle(`pin-${id}`, id === skillPin);
  }
}

// Долгая работа, которую вылазка оборвёт на уходе (§12.231): наука, мастерская,
// парта. Не отказ, а цена решения — жёлтым. Одно выражение на состав отряда и
// на свободных со специалистами (§12.481): учёный, который исследует, — ровно
// тот, кого игрок не хочет увести, не заметив.
function isToil(e) {
  return (
    !e.away &&
    (e.job === "research" ||
      e.job === "craft" ||
      atStudy(e) ||
      e.job === "teach" ||
      e.job === "wait_pupil")
  );
}

// Состав группы и её радист (§12.61) — строками для списка штаба. Строка —
// переключатель: клик берёт кота на вылазку или оставляет дома. Свободные и
// коты других групп сюда не входят: у них в списке свои места (`roster.js`).
//
// Живёт список **только в штабе** (§12.80): рядом с ним стоит прогноз, который
// от него и зависит.
//
// Своя группа заголовка не носит (§12.334): над ней стоит сводка отряда. Кто из
// неё сейчас не в форме, сказано на самой строке, а не вторым заголовком. Место
// радиста стоит всегда, пока рации есть что дать (§12.278): пустое оно и
// говорит, что отряд уходит без связи.
export function crewList(snap, x, y) {
  const party = crewParty(snap, x, y);
  const rows = (cats, op) =>
    cats.map((e) => ({ id: e.id, html: crewRow(e, party, op) }));
  const groups = [];
  if (party.crew.length)
    groups.push({ head: "", rows: rows(party.crew, false), op: false });
  if (party.ops.length || radioOnBase())
    groups.push({
      head: "Радист · остаётся на базе",
      rows: rows(party.ops, true),
      op: true,
    });
  return groups;
}

// Кто в группе и что о ней нужно каждой строке — один раз на список.
//
// **Своих** ушедших показываем (§12.40): состав заморожен (§12.22), а не исчез,
// и список, пустеющий ровно на время вылазки, читается как «отряда нет».
// Радист (§12.278) числится за рацией группы, но остаётся на базе и в состав не
// входит; одолженный дежурный группе не принадлежит (§12.517).
function crewParty(snap, x, y) {
  const node = nodeAt(x, y);
  const cats = snap.entities ?? [];
  const crew = cats.filter((e) => e.crew_x === x && e.crew_y === y);
  const ops = cats.filter(
    (e) => e.post_x === x && e.post_y === y && !e.post_lent && !e.away,
  );
  // Кто ведёт **ушедший** отряд, знает сама вылазка: `node.guide` считается по
  // готовым идти сейчас, а ушедшие все `away`, то есть у отряда в поле он пуст.
  // Проводник при этом никуда не делся — он замёрз вместе с составом (§12.22).
  const raid = missionsOut.find((m) => missionHolds(m, x, y));
  const guide = (node?.busy ? raid?.guide : node?.guide) ?? null;
  const order = byField(node?.busy ? guide : chiefOf(crew));
  // Чья реакция сейчас ведёт отряд: проводник — это **максимум** по готовым
  // (§12.70), поэтому «станет проводником» — сравнение с ним. Само правило
  // «проводник считается по реакции» живёт в ядре (`guide_step`), здесь только
  // максимум по уже приехавшим числам.
  const led = Math.max(
    0,
    ...crew
      .filter((e) => (node?.ready ?? []).includes(e.id))
      .map((e) => e.guide_step ?? 0),
  );
  return {
    x,
    y,
    node,
    raid,
    guide,
    led,
    crew: crew.sort(order),
    ops: ops.sort(order),
    // Кто держит сбор: список считает ядро (`unfit`, §12.184) — тем же
    // выражением, каким гасит кнопку (§12.148).
    unfit: new Set(node?.unfit ?? []),
  };
}

// Кто встаёт первой строкой, пока группа дома. Считается по всей группе, а не
// по идущим (§12.524): иначе оставленный дома проводник уезжал бы вниз из-под
// курсора, и второй клик доставался бы другому коту.
function chiefOf(crew) {
  const able = crew.filter((e) => !e.away && (e.guide_step ?? 0) > 0);
  able.sort((a, b) => b.guide_step - a.guide_step || (a.id < b.id ? -1 : 1));
  return able[0]?.id ?? null;
}

// Порядок строк — по полезности в поле, а не по алфавиту (§12.71): вопрос к
// этому списку один — «кого взять». Проводник — первым (§12.180): он отвечает
// за весь отряд сразу. Ничья разрешается ступенью проводника, потом именем:
// перестановки от кадра к кадру недопустимы.
const byField = (chief) => (a, b) =>
  (b.id === chief ? 1 : 0) - (a.id === chief ? 1 : 0) ||
  (b.raid_force ?? 0) - (a.raid_force ?? 0) ||
  (b.guide_step ?? 0) - (a.guide_step ?? 0) ||
  (a.id < b.id ? -1 : 1);

// Как кот стоит в группе: идёт, остаётся, держит сбор, не нажимается.
function crewStand(e, { x, y, node, raid, unfit }, op) {
  // Раненого ядро в отряд не пустит (§12.37), и молчащая строка читалась бы
  // как поломка: причину называем словом, как её называет кнопка вылазки.
  const hurt = wounded.has(e.id);
  // Ушедшие, которым можно приказать (§12.531), не гаснут: клик по строке
  // выбирает их отряд.
  const orders = !op && !!raid?.squad.includes(e.id) && takesOrders(raid);
  return {
    hurt,
    orders,
    // Пока узел ведёт вылазку, состав уже в поле и не переигрывается: для этого
    // есть отзыв (`cancel_mission`), а не правка списка.
    off: !orders && (hurt || !!node?.busy || !!e.away),
    // Зачислен, но сейчас не пойдёт (§12.70): помечен рамкой, а занятие
    // называет причину на самом коте. Радиста сбор не ждёт.
    idle: !op && !e.away && unfit.has(e.id),
    // Остаётся дома (§12.524): его сняли с вылазки.
    stay:
      !op && (crewStay.has(e.id) || !!ruleOfNode(node)?.home.includes(e.id)),
    taken: !op && !node?.busy && squadPicked(x, y),
  };
}

// Чем кот занят, словом. У ушедшего (§12.40) `jobLabel` молчит: что он на
// вылазке, говорит плашка, а строка называет его группу.
//
// Слово стоит у каждого кота всегда и «тихое» не прячется, а бледнеет
// (§12.336): пропадая, оно меняло бы высоту карточки на каждой смене состояния,
// и список ходил бы гармошкой под курсором.
function crewWord(e, { node }, st) {
  if (st.stay) return "останется дома";
  if (st.hurt) return "ранен";
  if (e.away && e.captive) return "в плену";
  if (e.away) return node ? `из «${node.name}»` : "";
  return jobLabel(e) || "";
}

// Подсказка строки: почему она не нажимается (§12.53, §12.121), почему кот не
// пойдёт, чего будет стоить его уход — первое, что подошло.
function crewTip(e, { node }, st, op) {
  if (st.orders) return ORDERS_TIP;
  if (st.hurt) return "Ранен — на вылазку не берут, пока не заживёт";
  if (node?.busy) return "Группа в деле: состав не меняют, есть только отзыв";
  if (st.stay) return "Останется дома. Клик — взять на вылазку";
  if (st.idle) return `Сейчас не пойдёт: ${jobLabel(e) || "занят"}`;
  if (isToil(e))
    return (op ? "Возьмёте в группу — " : "Уйдёт с отрядом — ") + toilCost(e);
  return st.taken ? "Идёт на вылазку. Клик — оставить дома" : "";
}

// Что встанет, если увести кота с долгой работы (`isToil`).
function toilCost(e) {
  if (e.job === "research") return "тема останется без него";
  if (atStudy(e)) return "учёба встанет до его возвращения";
  if (e.job === "teach" || e.job === "wait_pupil")
    return "ученик останется без учителя";
  return "заказ мастерской останется без него";
}

// Строка кота: кнопка выбора, слоты и галочка (или правка состава).
//
// Слоты стоят внутри карточки кота (§12.335), но кнопкой-соседом `.crew-pick`,
// а не её ребёнком: кнопка в кнопке недопустима. Карточкой рисуется сама
// строка `.crew-row` (стиль). Рация — только у радиста (§12.357).
function crewRow(e, party, op) {
  const { x, y, node } = party;
  const st = crewStand(e, party, op);
  const radio = op && radioOnBase() ? radioSlotButton(x, y, e) : "";
  const kit = (op ? "" : roleSlot(e)) + gearSlots(e);
  // Галочка — вид того же клика, что по строке (§12.556): селектор у них один.
  // В правке состава на её месте «−» и «+».
  const edit = crewEdit
    ? crewEditButton(e, x, y, true, st.off)
    : crewBox(
        e.id,
        `crew@${e.id}`,
        st.taken && !st.stay,
        st.off || !!node?.busy || op || (node && squadRuled(node)),
        ` data-x="${x}" data-y="${y}"`,
      );
  return crewPick(e, party, st, op) + radio + kit + edit;
}

// Кнопка строки: портрет, имя с занятием и способности в поле.
function crewPick(e, party, st, op) {
  const { x, y, node, guide, led } = party;
  const tip = crewTip(e, party, st, op);
  const word = crewWord(e, party, st);
  const cls = [
    "tool crew-pick",
    !op && "on",
    st.taken && !st.stay && "going",
    st.idle && "idle",
    st.stay && "stay",
    st.off && "off",
  ];
  return (
    `<button class="${cls.filter(Boolean).join(" ")}" data-id="${esc(e.id)}"` +
    ` data-key="crew@${esc(e.id)}" data-x="${x}" data-y="${y}"` +
    `${tip ? ` data-tip="${esc(tip)}"` : ""}` +
    ">" +
    portraitHtml(e.sprite, "crew-face", catFacts(e)) +
    // Текст строки — отдельной колонкой рядом с портретом: сама кнопка
    // выкладывает детей в столбик (имя, поле, причина), и портрет без обёртки
    // встал бы над ними четвёртой строкой.
    '<span class="crew-text">' +
    // Ведущий отмечен компасом у имени (§12.328): это роль кота в отряде,
    // а не его характеристика, и в строке параметров её не ставим.
    `<span class="crew-id"><b>${esc(e.id)}</b>` +
    (op ? "" : guideMark(e, led, node, guide)) +
    (word
      ? `<i class="crew-note${st.idle || st.hurt ? " bad" : ""}">${esc(word)}</i>`
      : "") +
    "</span>" +
    // У радиста яркая «Связь», а сила и реакция приглушены (§12.330).
    fieldLine(e, led, node, guide, op) +
    "</span></button>"
  );
}

// Каков кот в поле — одной строкой под именем (§12.71). Строка широкая и живёт
// в окне: в тулбарной колонке она сжала бы имя до многоточия — одна из причин,
// по которым набор состава из панели рации ушёл целиком (§12.80).
//
// Три числа, и каждое отвечает на свой вопрос (§12.70). Вклад в силу — «сколько
// он добавит»: сила складывается, поэтому «+2» это точное обещание, а не намёк.
// Проводник — «с ним не пропадём»: он **максимум** по отряду, значит важно не
// само число, а побьёт ли оно нынешнее, — так и пишем. Выносливость — «как
// часто он в форме»: на исход вылазки она не влияет вовсе, и потому идёт
// последней и приглушённо.
//
// Все три приезжают из ядра (`raid_force`, `guide_step`, `stat_steps`): сила
// отряда считается одним выражением на прогноз и на уход (инвариант 14), а
// какой параметр делает проводника — знание ядра, а не JS.
// С §12.330 строка одна на бойца и радиста (`op`): в ней все способности кота,
// которые нужны в штабе, — сила, реакция, «Связь». Яркое — то, что работает
// на нынешней роли, приглушённое — остальное: штаб отвечает на «кого на какую
// роль», и по строке видно, кого стоит переставить. Значок есть, только если
// способность есть (реакция со ступени, «Связь» с первого уровня).
export function fieldLine(e, led, node, guide, op = false) {
  // Приписано, но ещё не надето (§12.293): что кот наденет, и какой станет его
  // сила, когда доберёт. «Станет» считает ядро (`raid_force_next`) тем же
  // выражением, что нынешнюю силу, — здесь только подпись. Взять негде —
  // об этом говорит своя красная строка ниже, здесь такие вещи не повторяем.
  const short = e.outfit_short ?? [];
  const pending = (e.outfit ?? []).filter(
    (i) => !(e.gear ?? []).includes(i) && !short.includes(i),
  );
  const now = e.raid_force ?? 0;
  const next = e.raid_force_next ?? now;
  // Сила и реакция — значком с числом, а не словом (§12.328): строка
  // повторяется у каждого кота, и имя параметра довольно прочесть один раз —
  // в подсказке. Значок стоит внутри узла с `data-tip`, так что подсказка
  // ловится и по нему, и по числу.
  const forceTip = forceWhy(e);
  const force = op
    ? `<span class="stat stat-ic" data-tip="${esc(forceTip)}">${statGlyph("force")}${now}</span>`
    : next !== now && !e.away
      ? `<span class="stat-pair"><b class="stat-ic" data-tip="${esc(forceTip)}">${statGlyph("force")}${now}</b> → ` +
        `<b class="${next > now ? "cut" : "bad"}" data-tip="${esc(
          `Станет, когда наденет приписанное${pending.length ? `: ${pending.map(itemLabel).join(", ")}` : ""}`,
        )}">${next}</b></span>`
      : `<b class="stat-ic" data-tip="${esc(forceTip)}">${statGlyph("force")}${now}</b>`;
  const parts = [force];
  // Проводник помечается в двух видах, и оба нужны: кто ведёт **сейчас** (это
  // говорит ядро — `node.guide`, там же разрешается ничья) и кто поведёт, если
  // его взять (§12.70). С §12.328 оба — компасом у имени (`guideMark`), а в
  // строке остаётся само значение реакции: выделенное у ведущего, обычное у
  // прочих. Что оно даёт и почему 7 работает как 5 (ступени), говорит подсказка
  // (`reflexTip`); ступень и вычет приезжают из ядра (`guide_step`, `guide_cut`).
  const gi = meta.guide_stat ?? -1;
  const leads = guide === e.id;
  // Вычета сложности в строке нет (§12.328): «−34 %» без слова не говорило,
  // минус чего, а у ведущего повторяло карточку заказа («было 2 — ведёт …»).
  // Роль — компасом у имени (`guideMark`), а что даёт реакция — в подсказке.
  // Ниже первой ступени значка нет вовсе (§12.330): реакция врождённа и не
  // растёт, значит такой кот не поведёт отряд никогда, и число мёртвое.
  if (gi >= 0 && (e.guide_step ?? 0) > 0) {
    const st = (meta.stats ?? [])[gi];
    const name = st?.label || st?.id || "";
    // Глифа у параметра может не быть (рулсет — контент): тогда словом, как было.
    const head = STAT_GLYPHS[st?.id] ? statGlyph(st.id) : `${esc(name)} `;
    const val = e.stats?.[gi] ?? 0;
    parts.push(
      `<span class="stat stat-ic${leads && !op ? " on" : ""}" data-tip="${esc(
        reflexTip(e, st, leads),
      )}">${head}${val}</span>`,
    );
  }
  const on = op ? "" : " on";
  for (const id of e.perks ?? []) {
    const road = (meta?.perks ?? []).find((p) => p.id === id)?.road ?? 0;
    if (road > 0) {
      parts.push(
        `<span class="stat stat-ic${on}" data-tip="${esc(
          `${perkLabel(id)}: дорога отряда −${road} %`,
        )}">${statGlyph("trails")}</span>`,
      );
    }
  }
  const toll = Math.max(
    0,
    ...(e.gear ?? []).map((i) => meta?.items?.[i]?.collects ?? 0),
  );
  // Прибор без методики — железка (§12.261): пока база не освоила сбор,
  // строка о нём молчит вовсе — ни цены, ни причины. Освоено ли, говорит
  // ядро (`abilities_on`).
  const idle = (e.abilities ?? []).some(
    (a) => !(lastSnap?.abilities_on ?? []).includes(a),
  );
  if (toll > 0 && !idle) {
    parts.push(
      `<span class="stat stat-ic${on}" data-tip="${esc(
        `Сбор образцов: отряд привезёт образцы, работа на месте +${toll} %`,
      )}">${statGlyph("sampling")}</span>`,
    );
  }
  // «Связь» — только у того, кто ей владеет (§12.330): это ответ на «кого
  // посадить радистом», и стоит он рядом с кнопкой рации, которая есть ровно
  // у тех же котов (`may_relay`). У остальных значок с нулём был бы шумом.
  // У радиста она яркая, а вклад («дорога короче на 50 %») — в подсказке: в
  // строке он повторял карточку заказа («−50 % радист»), как «−34 %» у
  // проводника (§12.328). Процент — из ядра (`operator_boost`).
  const relay = relayLevel(e);
  if (relay.lvl > 0) {
    const tip = op
      ? `${relay.name}: дорога отряда ${roadCutWord(node?.operator_boost ?? 0)}`
      : `${relay.name}: может сидеть радистом — чем выше, тем короче дорога отряда`;
    parts.push(skillChip("relay", relay.lvl, op || e.role === "radio", !!e.role, tip));
  }
  const lab = (meta.skills ?? []).findIndex((d) => d.id === "science");
  const sci = lab >= 0 ? (e.skills?.[lab]?.level ?? 0) : 0;
  if (sci > 0) {
    const name = meta.skills[lab].label || "Наука";
    parts.push(
      skillChip("science", sci, e.role === "science", !!e.role, `${name}: может работать в лаборатории`),
    );
  }
  // Рюкзак (§12.499): что кот несёт в поле — значком с числом, как сила.
  const packed = e.pack ?? [];
  if (packed.length) {
    parts.push(
      `<span class="stat" data-tip="${esc(`Рюкзак: ${packText(packed)}`)}">` +
        packed.map(([i, n]) => `${itemGlyph(i)}${n}`).join("") +
        "</span>",
    );
  }
  // Радисту остальное ни при чём: снаряжение в пути — про поле.
  if (op) return crewField(parts, []);
  // Третьего случая в строке нет намеренно, и это не то же самое, что молчание
  // до §12.71 (§12.71). Тогда строка не говорила вообще ничего, и «нет пометки»
  // читалось как «нет данных». Теперь реакция показана всегда, и невыделенное
  // число само и есть ответ: параметр у кота есть, в дело не идёт. Приписка
  // «сложность не изменит» повторяла бы это словом — то есть писала бы «нет»
  // там, где ничего и не обещано.
  // Больше в строке ничего нет, и это решение, а не экономия места (§12.71).
  // Выносливость на исход вылазки не влияет вовсе, а «часто ли этот кот в
  // форме» видно занятием в той же строке. Сырые значения параметров живут в
  // карточке кота (§12.42) — там они отвечают на другой вопрос, про потолки
  // навыков, и там число уместно.
  // Что наденет и чего не хватит, говорят рамки слотов справа; словом осталась
  // бы вторая строка про то же. У рюкзака слота здесь нет — он значками.
  const kitShort = e.kit_short ?? [];
  if (kitShort.length && !node?.busy && !e.away) {
    parts.push(
      `<span class="stat bad" data-tip="${esc(`В рюкзак нет: ${packText(kitShort)}. Свободного запаса на базе нет: отряд уйдёт без этого`)}">` +
        kitShort.map(([i, n]) => `${itemGlyph(i)}${n}`).join("") +
        "</span>",
    );
  }
  return crewField(parts, []);
}

// Подсказка к реакции (§12.328): реакция работает **ступенями**, и 7 даёт ровно
// то же, что 5, — без этой строки «⚡7» против «⚡5» обещало бы разницу, которой
// нет. Ступень кота — из ядра (`guide_step`), пороги — подписи из рулсета
// (`steps` у параметра), вычет — из ядра (`guide_cut`): своего правила здесь нет.
//
// Самого значения в подсказке нет: оно стоит рядом со значком, и подсказка
// отвечает не «сколько», а «что это даёт».
function reflexTip(e, st, leads) {
  const name = st?.label || st?.id || "";
  const steps = st?.steps ?? [];
  const k = e.guide_step ?? 0;
  if (!steps.length) return name;
  const hi = steps[k];
  const band =
    hi != null ? `${steps[k - 1]}–${hi - 1}` : `${steps[k - 1]} и выше`;
  return (
    `${name}: ступень ${k} из ${steps.length} (${band}) — ` +
    `сложность заказа −${e.guide_cut ?? 0} %, ` +
    (leads ? "ведёт отряд" : "если поведёт он")
  );
}

// Компас у имени (§12.328): ведущий — акцентом, кандидат, который поведёт
// лучше нынешнего, — бледным. Это роль в отряде, а не характеристика, поэтому
// в строку параметров не идёт. У кандидата это и есть ответ на «кого взять»:
// взятый вычет не складывает, а **заменяет** собой. Ушедшему отряду
// кандидатов нет (§12.179): состав заморожен.
export function guideMark(e, led, node, guide) {
  if (guide === e.id) {
    return `<span class="crew-guide" data-tip="Ведёт отряд: лучшая реакция">${statGlyph("guide")}</span>`;
  }
  if (node?.busy || (e.guide_step ?? 0) <= led) return "";
  const now = ledCut(node);
  return `<span class="crew-guide soon" data-tip="${esc(
    `Возьмёте — поведёт он: сложность заказа −${e.guide_cut ?? 0} %` +
      (now > 0 ? ` вместо нынешних −${now} %` : ""),
  )}">${statGlyph("guide")}</span>`;
}

// Правило силы целиком — одной фразой у «сила отряда» в шапке штаба (§12.329).
export const SQUAD_FORCE_RULE =
  "Каждый кот даёт 1, опыт вылазок и снаряжение — сверху. " +
  "Сила отряда против сложности заказа решает исход: хватило — вся добыча, " +
  "не хватило — доля, вдвое меньше нужного — провал";

// Подсказка к силе кота (§12.329): только прибавки — то, чем он отличается от
// соседа и что можно поднять. Единица за самого кота у всех одна и названа
// правилом в шапке (`SQUAD_FORCE_RULE`), поэтому сумма здесь на глаз не
// сходится на единицу — и не должна: игрок спрашивает «за счёт чего», а не
// складывает. Слагаемые — из ядра (`raid_skill`, `gear_force`): сама сила
// складывается там же, и своё «1» в JS было бы вторым экземпляром правила
// силы (инвариант 14) — поэтому его здесь и нет.
function forceWhy(e) {
  const skill = e.raid_skill ?? 0;
  const gear = e.gear_force ?? 0;
  const adds = [
    ...(skill > 0 ? [`опыт вылазок +${skill}`] : []),
    ...(gear > 0 ? [`снаряжение +${gear}`] : []),
  ];
  return (
    `Сила ${e.raid_force ?? 0}: ` +
    (adds.length ? adds.join(" · ") : "ни опыта, ни снаряжения")
  );
}

// Какой вычет сложности у отряда сейчас — берём у того, кто ведёт. Считать его
// из ступени нельзя: `2 + ступень` в JS это второй экземпляр `raid_danger`.
function ledCut(node) {
  const who = (lastSnap?.entities ?? []).find((e) => e.id === node?.guide);
  return who?.guide_cut ?? 0;
}

export function setSkillPin(v) {
  skillPin = v;
}
