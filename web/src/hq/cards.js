// Карточка справа: заказ, идущая вылазка, «Дойти сюда».

import {
  captives,
  fame,
  lastSnap,
  meta,
  missionsOut,
  raids,
  sites,
  standing,
  stock,
} from "../state.js";
import { capital, esc, hoursText, plural, signed, spanText } from "../ui/text.js";
import {
  autoGateHint,
  factionName,
  itemLabel,
  itemName,
  SCOUT,
  missionLabel,
  amountLegend,
  haulWords,
} from "../labels.js";
import { trustGap } from "../market.js";
import { facePip, fieldShortText, pipLack } from "../ui/portrait.js";
import {
  homeReport,
  nearbyPick,
  pickedHex,
  raidDone,
  raidSeenDefs,
  raidUi,
} from "./state.js";
import {
  aimedRaid,
  atHome,
  dutyLock,
  fieldOfNode,
  gateHint,
  goersName,
  hiddenRaid,
  linkSourceOf,
  lootShare,
  packedOrder,
  missionHolds,
  onTask,
  raidHead,
  roadCut,
  ruleOfRaid,
  sceneRaid,
  shownRaid,
  squadBounds,
  tablesBusyWhy,
  tripGains,
  tripPhase,
  tripWhere,
  untrustedRaid,
} from "./raids.js";
import {
  blightIndexOf,
  blightWord,
  cellOf,
  entranceLabel,
  entranceOvergrown,
  entranceWord,
  forCaptive,
  goAim,
  nearBase,
  onBlight,
  openOrders,
  paidAtEnd,
  pickedPlace,
  pickedTarget,
  placeAt,
  placeKindOf,
  raidHere,
  rankedDef,
  liesAt,
  reserveAt,
  sameHex,
  siteWhy,
  targetId,
  targetLabel,
} from "./places.js";
import {
  NOBODY,
  cardButton,
  cardHtml,
  cardStop,
  cardWarn,
  costFacts,
  crewRows,
  forceFact,
  pipsRow,
  verdictHtml,
} from "../ui/card.js";
import { ruleButtons } from "./roster.js";
import { amountChips, costChips, factionGlyph, itemGlyph, statGlyph } from "../ui/glyph.js";
import { newlyOpen } from "../news.js";
import { orderChildren, setHtml } from "../ui/dom.js";
import { tripPicked } from "./aim.js";
import { wikiMark } from "../ui/wikimark.js";
import { crewHtml } from "./workers.js";

// Недостающие возможности отряда словом (§12.260): «нужен сбор образцов — у
// Антенны». Кто её несёт, берётся из самого кота (`RaiderSnap::abilities`,
// считает ядро по надетому); пленных и ушедших не называем — их не взять.
function abilityWhy(lacks, crew) {
  const names = lacks.map((a) => (meta.abilities ?? [])[a]?.label ?? "?");
  const carriers = (lastSnap?.entities ?? [])
    .filter(
      (e) => !e.away && lacks.some((a) => (e.raid.abilities ?? []).includes(a)),
    )
    .map((e) => e.id);
  // Прибор в отряде есть, но его хозяин ждёт рядом (§12.522).
  const idle = carriers.filter((id) => crew.includes(id));
  if (idle.length)
    return `нужен ${names.join(", ")} — поставьте работать: ${idle.map(esc).join(", ")}`;
  return (
    `нужен ${names.join(", ")}` +
    (carriers.length
      ? ` — возьмите в отряд: ${carriers.map(esc).join(", ")}`
      : " — такого снаряжения на базе нет")
  );
}

// Отказы заявки с базы словом: тег считает ядро (`Sim::node_gate`, §12.621) теми же
// воротами, какими заявку примет. Строка встаёт на кнопку до « — », целиком — в
// подсказку. Общие с приказом отряду снаружи теги — в `FIELD_WHY`.
const RAID_WHY = {
  // Заказчик с базой не разговаривает (§12.43).
  trust: ({ def }) => trustGap(def.needs) ?? "заказчик вам не доверяет",
  // Заросший вход закрывает все уходы (§12.497): чинит его «Расчистить вход».
  blight: ({ def }) =>
    entranceOvergrown() || !targetId(def, "site")
      ? `${esc(entranceWord())} — сначала «${esc(entranceLabel())}»`
      : esc(siteWhy(targetId(def, "site"))),
  // Тег один на известность и технологию: ворота у них общие (§12.260).
  fame: ({ def }) =>
    fame < (def.requires ?? 0)
      ? `нужна известность ${def.requires}, у базы ${fame}`
      : "заказ ещё не открыт",
  none: ({ def }) =>
    onBlight(def)
      ? blightWord(blightIndexOf(def), "none")
      : targetId(def, "place")
        ? placeKindOf(def)?.look?.none || "на карте таких мест нет"
        : forCaptive(def)
          ? "все дома — спасать некого"
          : "сейчас там брать нечего",
  busy: ({ i, node }) => {
    const m = missionsOut.find((m) => missionHolds(m, node.x, node.y));
    if (!m) return "отряд занят";
    if (m.def === i) return "эта группа её сейчас и ведёт";
    return (
      `группа в деле: ${esc(missionLabel(m.def))}` +
      (m.away ? ` — вернутся через ${m.eta}` : ` — ${tripPhase(m)}`)
    );
  },
  notable: () => "дальним вылазкам нужен хотя бы один стол брифинга на базе",
  tables: () => tablesBusyWhy(),
  alone: ({ def }) => `приходи один: пойти может только ${esc(def.alone)}, и один`,
  exit: () => gateHint(true) ?? "до шлюза не дойти",
  room: ({ most }) =>
    `мест нет: на заказе уже ${most} — дождитесь, пока вернутся`,
  empty: () => "никто не выбран",
  rest: () => "идти некому — все спят или ранены",
  few: ({ hands, need }) => `работают ${hands}, а нужно ${need}`,
  lacks: ({ node, o }) => abilityWhy(o.lacks ?? [], node.crew),
  // Не хватит запаса даже выспавшись (§12.514): сон не поможет, чинится
  // составом или снаряжением.
  tired: ({ o }) =>
    o.short?.length ? fieldShortText(o.short, true) : FIELD_WHY.tired,
  // Своя шкала (§12.634): восполнится сама — кот сходит, если есть куда.
  meter: ({ o }) =>
    o.short?.length ? fieldShortText(o.short) : FIELD_WHY.meter,
};

const refusal = (tag, about) => RAID_WHY[tag]?.(about) ?? FIELD_WHY[tag] ?? tag;

// Держит граница репутации (§12.674). `clash` — заказчик сам ниже своей границы, и
// поднять его, не уронив другого, нельзя.
function floorWhy(def, tag) {
  const factions = meta.factions ?? [];
  const name = (id) => esc(factions.find((f) => f.id === id)?.label || id);
  const floor = lastSnap?.floors?.[factions.findIndex((f) => f.id === def.against)]?.floor;
  return tag === "clash"
    ? `границы спорят: ${name(def.patron)} и ${name(def.against)}`
    : `${name(def.against)} упадёт ниже ${signed(floor)}`;
}

// У разведки (§12.675) свои слова там, где заказ говорит о цели.
const SCOUT_WHY = { none: "всё разведано", taken: "к «?» уже едут" };

// Почему группа не берётся за свою обязанность (`DutySnap::why`, §12.673).
export function dutyWhy(i, node, tag) {
  if (i === SCOUT) return SCOUT_WHY[tag] ?? refusal(tag, { i, def: {}, node, o: {} });
  if (tag === "weak") return "не по силам целиком";
  if (tag === "dry") return "брать пока нечего";
  const def = meta.missions[i];
  if (tag === "floor" || tag === "clash") return floorWhy(def, tag);
  const o = node.orders?.[i] ?? {};
  const [need, most] = squadBounds(def);
  return refusal(tag, { i, def, node, o, hands: o.cast?.workers?.length ?? 0, need, most });
}

// Пойдёт ли этот отряд по этому заказу — и если нет, то почему словом. Решает
// ядро, здесь только подбирается слово. `aim` — выбранная цель зачистки, логова
// или жилы: ворота у целей свои (`AimSnap::why`).
export function raidGate(i, node, aim = null) {
  const def = (meta.missions ?? [])[i] ?? {};
  const [need, most] = squadBounds(def);
  const o = node.orders?.[i] ?? {};
  const cast = o.cast ?? {};
  const paws = node.ready?.length ?? 0;
  // Кто из них работает (§12.522): предел и минимум заказа меряют работников.
  const hands = cast.workers?.length ?? paws;
  const lead = o.lead ?? node.guide;
  const danger = cast.danger ?? def.danger ?? 0;
  const cut =
    danger !== (def.danger ?? 0)
      ? ` (было ${def.danger}${lead ? `, ведёт ${lead}` : ""})`
      : "";
  // Прогноз к причине. Срок пустому отряду не обещаем (§12.71): на нуле лап
  // ядро честно возвращает одну дорогу — случай, который не наступит никогда.
  const hint =
    `идут ${paws} из ${node.crew.length}` +
    (hands < paws ? `, работают ${hands}` : "") +
    (o.span == null || paws === 0 ? "" : ` · ${o.span} тиков`) +
    ` · сложность ${danger}${cut}` +
    // Недобор — не отказ, но и не молчание (§12.113, §12.53).
    (paws > 0 && hands < need ? ` · недобор: заказ рассчитан на ${need}` : "") +
    (def.harm ? ` · раны при провале ${def.harm}` : "");
  // До первого прогноза ворот ещё нет — считаем закрытыми.
  // Вылазка без групп (`loose`) уже в деле, а её прогноз — чужой.
  const tag = node.loose
    ? "busy"
    : (node.aims?.find((a) => a.def === i && a.spot === aim)?.why ??
      o.why ??
      "closed");
  const reason = tag ? refusal(tag, { i, def, node, o, hands, need, most }) : "";
  return {
    ready: tag === "",
    reason,
    // Пока узел занят, прогноз считается по нулю лап (§12.182), а пустому
    // отряду говорить его не о ком.
    title: ["", "busy", "empty"].includes(tag) ? reason : `${reason} · ${hint}`,
    // Заказчик закрыл виданный заказ (§12.246): карточка без кнопки.
    distrust: tag === "trust",
    // Куда этот заказ может пойти (§12.198). У обычного пусто: место у него одно.
    targets: raids[i]?.targets ?? [],
    cleans: aimedRaid(i),
    // Отряд в поле: карточка чужого заказа о составе не говорит (§12.182).
    busy: missionsOut.some((m) => missionHolds(m, node.x, node.y)),
    paws,
    need,
    most,
    guide: lead ?? "",
    // Кто ляжет спать перед уходом (§12.514): заявку это не гасит, а говорит,
    // почему отряд выйдет не сразу.
    sleeps: o.sleeps ?? [],
  };
}

// Приказ отряду в деле по этому заказу (`FieldSnap::orders`, §12.508): у зачистки и
// логова — по выбранной на карте цели, у прочих — по заказу целиком (`spot` −1).
export function fieldPlan(fm, i) {
  const mine = (fm.field.orders ?? []).filter((o) => o.def === i);
  const spot = pickedTarget(i);
  return (
    mine.find((o) => o.spot === spot) ??
    mine.find((o) => o.spot === -1) ?? { cast: null, why: "closed", span: 0 }
  );
}

// Чего нет на экране карточки, но знать полезно, — подсказкой у добычи: что изменит
// приписанное, когда его наденут.
function lootTip(i, node, live) {
  const o = node?.orders?.[i];
  const [grab, then] = [o?.cast.haul, o?.haul_next];
  if (grab && then)
    return live && (grab.all !== then.all || grab.most !== then.most)
      ? `наденут приписанное — унесут ${haulWords(then)}`
      : "";
  const now = new Map(o?.cast.loot ?? []);
  const next = live
    ? (o?.loot_next ?? []).filter(([k, n]) => (now.get(k) ?? 0) !== n)
    : [];
  return next.length
    ? `наденут приписанное — станет: ${next.map(([k, n]) => `${itemLabel(k)} ${n}`).join(", ")}`
    : "";
}

// Строка на фракцию про невиданные заказы, закрытые её недоверием (§12.246): сколько их и
// какой порог. Порог — первая недостающая фракция из `needs`, та же, что
// называет `trustGap`; у заказа с двумя порогами вторая ждёт своей очереди.
// Режется участком, как карточки (§12.405): `here` — то же выражение колонки.
function trustLines(node, here) {
  const factions = meta?.factions ?? [];
  const byFaction = new Map();
  (meta?.missions ?? []).forEach((def, i) => {
    if (hiddenRaid(i) || !untrustedRaid(i) || !here(i))
      return;
    const needs = def.needs;
    const entries =
      needs instanceof Map ? [...needs.entries()] : Object.entries(needs ?? {});
    for (const [id, want] of entries) {
      const f = factions.findIndex((x) => x.id === id);
      if (f < 0) continue;
      const have = standing[f] ?? 0;
      if (have < want) {
        const row = byFaction.get(f) ?? { count: 0, want: 0, have };
        row.count += 1;
        row.want = Math.max(row.want, want);
        byFaction.set(f, row);
        break;
      }
    }
  });
  return [...byFaction.entries()]
    .map(([f, r]) =>
      cardStop(
        `${factions[f].label || factions[f].id}: нужна репутация ${r.want}, у вас ${r.have}`,
        `${plural(r.count, "заказ ждёт", "заказа ждут", "заказов ждут")} вашей репутации`,
      ),
    )
    .join("");
}

// Отказы полевого приказа словом (`field_gate`, `field_go_gate`, §12.498).
const FIELD_WHY = {
  tables: "все столы брифинга заняты — выйти не с чего",
  notable: "нужен стол брифинга — без него далеко не уходят",
  same: "отряд уже занят этим заказом",
  story: "этот заказ отряду снаружи не взять",
  closed: "заказ сейчас закрыт",
  base: "за этим ходят только с базы",
  few: "на этом заказе должно работать больше котов",
  taken: "этот заказ уже ведёт другой отряд",
  full: "лапы заняты добычей — сначала домой",
  lacks: "отряду нечем делать этот заказ",
  hurt: "в отряде раненый — сначала домой",
  tired: "не хватит бодрости дойти, сделать и вернуться на базу",
  hungry: "не хватит сытости дойти, сделать и вернуться на базу",
  meter: "у работающих не хватит сил на этот заказ",
  free: "ушли рядом с базой, без стола — вернутся сами",
};

const SORTIE_TIP =
  "Без заказа: отряд стоит снаружи, пока не прикажут или не кончится запас. Shift + щелчок по гексу — сразу";

// Отказы «Дойти сюда» словом (§12.509): теги `Sim::go_snap`; запас — общие
// `FIELD_WHY` («дойти, сделать и вернуться» тут без «сделать»).
const GO_WHY = {
  empty: "идти некому — в группе никого",
  gathering: "одна из групп уже в деле",
  same: "отряд уже собирается сюда",
  here: "отряд уже здесь",
  edge: "дальше карты нет",
  going: "отряд уже идёт домой",
  tired: "не хватит бодрости дойти и вернуться на базу",
  hungry: "не хватит сытости дойти и вернуться на базу",
};

// Кто пойдёт на гекс (§12.551) — портретами. Список — из ядра (`GoSnap::crew`),
// клика у портрета нет: выбирают их слева.
function goCrewHtml(go, node) {
  const late = new Set(go.field ? [] : (node.unfit ?? []));
  return pipsRow(go.crew, (id) => {
    const lack = pipLack(id, go.shorts, [], !go.field);
    return facePip(
      id,
      [lack.tip, late.has(id) ? "сбор его ждёт" : ""],
      `${late.has(id) ? " off" : ""}${lack.cls}`,
      lack.mark,
    );
  });
}

// Зачем идти на гекс (§12.565): к нераскрытому месту и на «?» — на разведку.
function goTitle(aim) {
  const { place, site } = placeAt(aim);
  if (place && !place.known) return "Подойти и разведать";
  return sites[site]?.met === false ? "Дойти и разведать" : "Дойти сюда";
}

// Стоит ли на гексе «?» — то, за чем группа ездит на разведку сама.
function isMark(aim) {
  const { place, site } = placeAt(aim);
  return place ? !place.known : sites[site]?.met === false;
}

// «Дойти сюда» (§12.509) — задание без дела на месте (§12.589): та же карточка,
// что у заказа, а силы, добычи и репутации в наборе нет. Одна на отряд дома и
// снаружи. `null` — гекс не выбран. `bare` — под карточкой заказа: те же коты
// там уже стоят.
function goCard(raid, node, bare = false) {
  const aim = goAim();
  if (!aim) return null;
  const atBase = atHome();
  if (!node || (node.nearby && !nearbyPick.size))
    return atBase
      ? null
      : taskCard(
          { title: goTitle(aim) },
          {
            ...NOBODY,
            act: cardButton({ label: "Никто не выбран", cls: "off" }),
          },
        );
  const go = lastSnap?.go;
  const fresh =
    go && go.x === node.x && go.y === node.y && sameHex(go.at, aim);
  const outside = fresh ? go.field : !!raid?.field && raid.away;
  const title = atBase
    ? outside
      ? "Домой"
      : "Выйти и встать у порога"
    : fresh && go.beside
      ? "Подойти и разведать"
      : goTitle(aim);
  // Прогноз под этот гекс приедет со следующим снимком.
  if (!fresh) return taskCard({ title }, {});
  const why = go.why ? (GO_WHY[go.why] ?? FIELD_WHY[go.why] ?? go.why) : "";
  const home = go.home && go.field;
  const [road, back] = [go.linked_road, go.linked_back];
  const auto =
    raid?.field || atBase || !isMark(aim)
      ? ""
      : dutyButton(SCOUT, node, "будет сама ездить ко всем «?» на карте, всем составом, и стол держать за собой");
  return taskCard(
    {
      title,
      road,
      roadNotes: [
        trailsNote(go.trails),
        road + back < go.road + go.back ? linkNote(go.boost) : "",
      ],
      roadTip: home ? "" : homeTip(back),
      stay: home ? null : go.stay,
      roadToll: go.road_toll,
    },
    {
      crew: bare ? "" : goCrewHtml(go, node),
      warns: outside || bare ? "" : drainWarns(go.crew),
      price: outside && !why ? quitWarn(raid) : "",
      act: sendButton({
        why,
        label: home ? "Домой" : `Отправить: ${goersName(node)}`,
        shorts: fieldShortText(go.shorts, !go.field),
        sleeps: go.sleeps,
        hint: outside ? "" : SORTIE_TIP,
        cls: "go-go",
        data: {
          key: `go@${node.x},${node.y}`,
          x: node.x,
          y: node.y,
          code: go.code,
          // Дома или снаружи, отряд в деле слушает один и тот же приказ.
          cmd: home ? "fieldHome" : raid?.field ? "fieldGo" : "sortie",
          home: go.home ? 1 : "",
        },
      }) + auto,
    },
  );
}

// «↻» рядом с «Отправить»: поручить заказ или разведку группе (§12.673, §12.703). Только
// постоянной группе целиком: ни смеси, ни свободным котам, ни остатку группы.
function dutyButton(i, node, does) {
  if (
    autoGateHint("raids") || node.loose || node.mixed || node.nearby ||
    nearbyPick.size || !(node.crew ?? []).length
  )
    return "";
  const lock = dutyLock(i);
  return (
    `<button class="tool raid-icon raid-auto${lock ? " off" : ""}"` +
    ` data-key="auto${i}@${node.x},${node.y}" data-def="${i}" data-x="${node.x}" data-y="${node.y}"` +
    ` data-tip="${lock || `Поручить группе: ${does}. Добавить другие дела — ↻ у группы`}">↻</button>`
  );
}

// Кнопка приказа — одна на заказ и на «Дойти сюда»: команда или причина словом,
// подробности причины — в подсказке. `long` — причина полнее той, что на кнопке.
function sendButton({
  why,
  long = why,
  label,
  shorts = "",
  sleeps = [],
  hint = "",
  cls,
  data,
}) {
  const tip = [
    why && long,
    shorts,
    !why && sleeps.length ? `Сперва выспятся: ${sleeps.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return cardButton({
    label: why ? capital(why.split(" — ")[0]) : label,
    cls: `${cls} ${why ? "off" : "on"}`,
    tip: tip || hint,
    data,
  });
}

// Чем обойдётся новый приказ отряду, который уже работает (§12.545, §12.546):
// штраф заказчика — предупреждением, прочее обходится молча.
function quitWarn(m) {
  const f = m?.phase === "work" ? m.field : null;
  if (!f || !(f.quit_patron < 0)) return "";
  const def = (meta?.missions ?? [])[m.def] ?? {};
  return cardWarn(
    `${factionName(def.patron)} −${-f.quit_patron}`,
    `Бросят «${missionLabel(m.def)}» — заказчик оштрафует за несделанное`,
  );
}

// «Отнести домой» стоит в карточке чужого для отряда места: что он бросит начатое,
// отсюда не видно, поэтому сказано и без штрафа (§12.697).
const dropWarn = (m) =>
  quitWarn(m) ||
  (m.phase === "work" && m.def >= 0
    ? cardWarn(`Бросят «${missionLabel(m.def)}»`)
    : "");

// Насколько связь ускоряет дорогу, словом — одно на все карточки.
const linkNote = (boost, who = "") =>
  `дорога быстрее на ${roadCut(boost)} %: связь${who ? `, ${who}` : ""}`;

const trailsNote = (pct) => (pct > 0 ? `дорога −${pct} %: тропы` : "");

// Кто ведёт вылазку по связи: до ухода — кого отдали на брифинг.
const tripRadio = (m) =>
  !m.away
    ? ((lastSnap?.entities ?? []).find(
        (e) => e.post.x === m.x && e.post.y === m.y,
      )?.id ?? "")
    : m.boost > 0
      ? m.operator
      : "";

function tripLink(m) {
  const who = tripRadio(m);
  if (!who && !(m.link > 0)) return "";
  // На месте связь ничего не ускоряет.
  const road = !onTask(m) || m.phase !== "work";
  return m.link > 0 && road ? linkNote(m.link, who) : `связь: ${who}`;
}

const tripReserve = (m) =>
  m.away && m.field && m.field.reserve < 1e9 ? spanText(m.field.reserve) : "";

const canGoHome = (m) => m.away && !!m.field && m.phase !== "back";

// «Домой» отряду снаружи — одна кнопка на карточку отряда и на отказ «лапы заняты».
// Тихая: с «Отправить» её путать нельзя (§12.697).
const homeButton = (m, label = "Домой", why = "") =>
  cardButton({
    label,
    cls: "quiet field-home",
    tip: [why, HOME_TIP].filter(Boolean).join(". "),
    data: { key: `home@${m.x},${m.y}`, x: m.x, y: m.y },
  });

// Чем распорядиться вылазкой: одно и в карточке отряда, и в карточке задания.
function tripAct(m, none = "") {
  const at = { x: m.x, y: m.y };
  const rule = ruleOfRaid(m);
  const act = !m.away
    ? cardButton({
        label: "Отменить",
        cls: "quiet raid-stop",
        tip: "Ещё не ушли — вернуть котов и отменить заявку",
        data: {
          key: `stop${m.def}@${m.x},${m.y}`,
          def: m.def,
          ...at,
          solo: m.solo ? 1 : null,
        },
      })
    : canGoHome(m)
      ? homeButton(m)
      : none;
  return act + (rule ? ruleButtons(rule) : "");
}

const turnedWarn = (m) =>
  m.outgrown
    ? cardWarn("Повернули домой: цель выросла и группе уже не по силам")
    : m.field?.turned && m.field.goal === "home"
    ? cardWarn("Повернули домой: кончается запас")
    : "";

// Выбран сам отряд в деле — карточка о нём: где, что делает, когда вернётся и
// что несёт. О задании здесь ни слова (§12.582).
function squadCard(m) {
  const reserve = tripReserve(m);
  // Без заказа до выхода — та же «Дорога», что обещала «Дойти сюда» (§12.618).
  const free = !m.away && m.def < 0;
  const [label, time, tip] = !m.away
    ? !free
      ? ["Срок", hoursText(m.eta)]
      : ["Дорога", hoursText(m.road_span), homeTip(m.back_span)]
    : onTask(m)
      ? ["Вернутся", `через ${hoursText(m.eta)}`]
      : ["До базы", hoursText(m.field.home)];
  return cardHtml({
    title: esc(raidHead(m).name),
    sub: capital(onTask(m) ? tripWhere(m) : tripPhase(m)),
    alert: turnedWarn(m),
    crew: pipsRow(m.squad, (id) => facePip(id, [])),
    facts: [
      (!free || m.road_span > 0) && [
        label,
        time,
        [tripLink(m)],
        tip || (reserve && `Запас хода ${reserve}`),
      ],
      // Приказа отряду не отдать — `field` пуст; у отработавших ноша и есть
      // `loot` (§12.546).
      ["Добыча", carriedChips(m.field?.carried ?? (raidDone(m) ? m.loot : []))],
    ],
    price: canGoHome(m) ? quitWarn(m) : "",
    act: tripAct(m),
  });
}

// Выбрано место задания, а отряд уже послан: то же задание, что у заказа
// (`taskCard`), только числа — идущей вылазки.
function tripCard(m) {
  const def = rankedDef(m.def, m.spot);
  const works = m.workers?.length ? m.workers : m.squad;
  const waits = m.squad.filter((id) => !works.includes(id));
  const begun = m.phase === "work" || m.along;
  // Место разбирают по кускам — в добыче то, что уже в рюкзаках: отозвать могут в
  // любую минуту (§12.672). Прочее платят разом на конце, там остаётся прогноз.
  const got = def?.partial && m.phase === "work" ? (m.kept ?? []) : null;
  const whole = m.haul
    ? haulWords(m.haul)
    : tripGains(m)
        .map(([i, n]) => `${placeKindOf(def)?.look?.named ? itemLabel(i) : itemName(i)} ${n}`)
        .join(", ");
  return taskCard(
    {
      i: m.def,
      def,
      spot: m.spot,
      share: m.share,
      failed: m.failed,
      force: m.strength,
      danger: m.danger,
      base: m.danger_base,
      guide: m.guide,
      work: m.task_left,
      begun,
      road: m.road_span,
      roadNotes: [tripLink(m)],
      roadTip: homeTip(m.back_span),
      take: m,
      lootShare: lootShare(m),
      reap: m.reap,
      wait: m.wait,
      got,
      lootTip: got && whole && `Если доработают до конца: ${whole}`,
      sent: true,
      standing: m.standing,
      fame: m.fame,
    },
    {
      sub: `${raidHead(m).name}: ${tripPhase(m)}`,
      alert: turnedWarn(m),
      crew: crewRows({
        works,
        waits,
        most: Math.max(squadBounds(def)[1], works.length),
        pip: (id) => facePip(id, [], waits.includes(id) ? " wait" : ""),
        haul: packedOrder(def),
        shifts: def?.reserve > 0,
      }),
      price: canGoHome(m) ? quitWarn(m) : "",
      act: tripAct(m, cardStop("Уже отправлены")),
    },
  );
}

// Что несёт полевой отряд (§12.498): ноша индексами палитры → фишки.
function carriedChips(carried) {
  const m = new Map(
    (carried ?? []).map(([i, n]) => [(meta?.items ?? [])[i]?.id, n]),
  );
  return m.size ? costChips(m) : "";
}

const HOME_TIP = "Бросить начатое и вернуться на базу";

// Карточка справа (§12.556): что на выбранном месте — идущие туда вылазки,
// заказы и «Дойти сюда». Ничего не выбрано — карточки нет вовсе.
//
// Карточки живут узлами по ключу и переставляются, а не пересобираются: колонка
// прокручивается, и `innerHTML` отматывал бы её и съедал клик (§12.118).
export function syncRaidCards(chosen, node) {
  const col = raidUi.jobsCol;
  if (homeReport) {
    col.hidden = true;
    return;
  }
  const place = pickedPlace();
  const base = atHome();
  const hex = place ? pickedHex : null;
  const here = (i) => raidHere(i, hex, chosen);
  const want = [];
  // На месте с запасом работают вместе (§12.564): отряду, которого там нет,
  // стоит заказ, а кто уже там, видно на карте. Выбран один из них — его
  // карточка, и только она.
  const onSpot = place ? missionsOut.filter(tripPicked) : [];
  const mine = onSpot.includes(chosen);
  const fresh = newlyOpen("raid");
  const open = openOrders(hex, node, chosen).sort(
    (a, b) => fresh.has(b) - fresh.has(a) || a - b,
  );
  const trips = mine
    ? [chosen]
    : place
      ? onSpot.filter((m) => !open.includes(m.def))
      : chosen && !sceneRaid(chosen)
        ? [chosen]
        : [];
  for (const m of trips)
    want.push([
      `trip${m.def}@${m.x},${m.y},${m.squad[0] ?? ""}`,
      place && onTask(m) && meta.missions[m.def] ? tripCard(m) : squadCard(m),
    ]);
  if (place) {
    for (const i of open) {
      want.push([String(i), raidCard(i, node)]);
      raidSeenDefs.add(i);
    }
    // Есть задания — «Дойти сюда» не стоит (§12.558); отряду снаружи у Базы
    // остаётся «Домой». Под заказом те же коты портретами второй раз не стоят.
    const tasks = meta.missions.some((_, i) => shownRaid(i) && here(i));
    const go =
      tasks && !(base && chosen?.field && chosen.away)
        ? null
        : goCard(chosen, node, open.length > 0);
    if (go) want.push(["go", go]);
    if (!want.length)
      want.push([
        "none",
        cardHtml({ title: base ? "Дом" : "Заказов нет", sub: place.about }),
      ]);
    const trust = trustLines(node, here);
    if (trust) want.push(["trust", trust]);
  }
  const where = place ? [place.name] : [];
  if (want.length)
    want.unshift([
      "where",
      `<div class="card-where"${place ? ` data-tip="${esc([place.about, place.tip].filter(Boolean).join(". "))}"` : ""}>${esc(where.filter(Boolean).join(" · "))}</div>`,
    ]);

  const els = raidUi.cardEls;
  const keep = new Set();
  const order = [];
  for (const [key, html] of want) {
    let el = els.get(key);
    if (!el) {
      el = document.createElement("div");
      el.className = key === "where" ? "" : "raidwin-card";
      els.set(key, el);
    }
    keep.add(key);
    setHtml(el, html);
    order.push(el);
  }
  orderChildren(raidUi.cards, order);
  col.hidden = !want.length;

  for (const [key, el] of els) {
    if (keep.has(key)) continue;
    el.remove();
    els.delete(key);
  }
}

// Добыча целиком, а не обрезанная краем колонки, — ровно то, чего не было
// видно в тулбаре. Рядом с ней доля: полную получают не всегда.
//
// Образец отряду без прибора сбора не достанется (§12.256), и молчать об этом
// нельзя (§12.53): фишка в строке добычи обещала бы то, чего не будет. Есть ли
// прибор, говорит ядро (`samples` у узла и у вылазки); какие предметы
// «собирают», а не подбирают, — рулсет (`collected`).
// `sent` — только то, что отряд привезёт (§12.394): у идущей вылазки решение
// принято, и зачёркнутое «не достанется» уже ни к чему не зовёт.
// `take` — что принесёт этот состав (`missions::order_take`); `null` — идти некому.
function missionLoot({ i, def, take, sent = false, ...t }) {
  const share = t.lootShare ?? t.share;
  const counts = take?.loot;
  // Кого вернут (§12.632, `free`), стоит в добыче — перед вещами, если есть и они.
  if (def.effects?.includes("free")) {
    const rest = missionLoot({ ...t, i, def: { ...def, effects: [] }, take, sent });
    const freed = captives.map(esc).join(", ");
    return { ...rest, loot: [freed, rest.loot].filter(Boolean).join(" ") };
  }
  // Круг пола словами (§12.406): дошёл заказ до круга — не «▤ 1», а «обычно
  // ▤ 1 иногда ⚙ 1». Какая порция следующая, не говорим намеренно: игроку
  // нужно знать, что детали тут бывают, а не расписание. Делит ядро
  // (`RaidSnap::circle`); образцов в круге нет, прибор тут ни при чём.
  const circle = raids[i]?.circle ?? [];
  if (circle.length) {
    const cut1 = (n) =>
      share > 0 && share < 100 ? Math.floor((n * share) / 100) : n;
    const part = (usual) => {
      const m = new Map(
        circle
          .filter(([, , u]) => u === usual)
          .map(([i, n]) => [(meta?.items ?? [])[i]?.id, cut1(n)]),
      );
      return m.size ? costChips(m, true) : "";
    };
    const usual = part(true);
    const rare = part(false);
    // Слова едут вместе с фишками справа (`.loot-mix`): «обычно», оставшееся
    // слева у «добыча», читалось отдельно от того, к чему относится.
    return {
      loot:
        usual +
        (rare ? `<span class="loot-rare" data-tip="Попадается иногда">${rare}</span>` : ""),
      gather: "",
    };
  }
  // Убывающая добыча (§12.349): `loot` у заказа пуст, порцию этого выхода
  // называет ядро (`loot_for`) — числами `counts`.
  // С места с запасом (§12.546) сюда приходит только идущая вылазка, порция у неё
  // своя (`counts`); до отправки его показывает `haulFacts`.
  const depleting = (def.yields ?? []).length || (def.floor ?? []).length;
  const reserve = reserveAt(i, t.spot);
  // Ношу набирали по порядку (§12.662): что достанется, говорят только числа.
  const packs = sent && (def.packs ?? []).length > 0;
  // Место идущей вылазки (§12.631) — по его ступени, её знает ядро.
  const all =
    depleting || reserve || packs || (targetId(def, "place") && sent)
      ? (counts ?? [])
          .filter(([, n]) => (!reserve && !packs) || n > 0)
          .map(([i, n]) => [(meta?.items ?? [])[i]?.id, n])
      : def.loot instanceof Map
        ? [...def.loot.entries()]
        : Object.entries(def.loot ?? {});
  const collected = (id) =>
    (meta?.items ?? []).some((it) => it.id === id && it.collected);
  // Сколько штук принесёт **этот** отряд, считает ядро (§12.264): образцы
  // делятся по приборам на лапы тем же `loot_count`, что на возвращении.
  // Без чисел из ядра (карточка без узла) — полный запас заказа.
  const got = new Map(
    (counts ?? []).map(([i, n]) => [(meta?.items ?? [])[i]?.id, n]),
  );
  // Доля прогноза применена к самим числам, а не названа «× 88 %» у каждой
  // строки: она уже стоит вердиктом в заголовке карточки (дословно
  // `missionGainsText`), и та же округлённая вниз арифметика, что на возвращении.
  const cut = (n) =>
    share > 0 && share < 100 ? Math.floor((n * share) / 100) : n;
  const countOf = (id, n) => cut(counts ? (got.get(id) ?? 0) : n);
  const seenId = (id) => {
    const i = (meta?.items ?? []).findIndex((it) => it.id === id);
    return i >= 0 && !!(stock[i] ?? {}).seen;
  };
  const plain = all.filter(([id]) => !collected(id));
  const gathered = all.filter(([id]) => collected(id));
  // Металл жилы назван её именем (§12.620, `named`): прятать его за «??» нечего.
  const loot = costChips(new Map(plain.map(([id, n]) => [id, cut(n)])), !placeKindOf(def)?.look?.named);
  // Образцы — своей строкой (§12.264): ради них заказы и ходят в поле с
  // прибором, и в общей добыче фишка терялась среди лома. Недобор — долей
  // сбора при числе (§12.267; считает ядро, `gather`).
  let gather1 = "";
  if (take?.samples) {
    const chips = gathered
      .map(([id, n]) => [id, countOf(id, n), n])
      .filter(([, c]) => c > 0);
    const less = gathered.some(([id, n]) => countOf(id, n) < cut(n));
    if (chips.length)
      gather1 =
        costChips(new Map(chips.map(([id, c]) => [id, c]))) +
        (less
          ? ` из ${gathered.reduce((a, [, n]) => a + cut(n), 0)}` +
            `<small>приборов не на всех: ${take.gather ?? 0} %</small>`
          : "");
  } else if (!sent) {
    // Не достанется — зачёркнутой фишкой, причина в подсказке (§12.53).
    const lost = gathered.filter(([id]) => seenId(id));
    if (lost.length)
      gather1 = `<span class="sample-lost" data-tip="В отряде нет прибора сбора">${costChips(new Map(lost), true)}</span>`;
  }
  return { loot, gather: gather1 };
}

// Репутация и известность одной строкой: кого заказ заденет.
function sidesFact(def, standing, fame) {
  const moves = [];
  // Знак и число не разрывать переносом; имя стороны — в подсказке.
  const names = [];
  const side = (f, by) => {
    names.push(`${factionName(f)} ${by}`);
    return `<span class="side">${factionGlyph(f)} ${by}</span>`;
  };
  if (def.patron && standing)
    moves.push(side(def.patron, `+${standing}`));
  if (def.against && standing)
    moves.push(side(def.against, `−${standing}`));
  return [
    "Репутация",
    moves.join(" ") || "никого не заденет",
    [],
    [names.join(", "), fame > 0 ? `Известность +${fame}` : ""],
  ];
}

// Последний специалист уходит в поле (§12.480, §12.556) — предупреждение словом.
function drainWarns(crew) {
  const ids = new Set(crew ?? []);
  const cats = (lastSnap?.entities ?? []).filter((e) => e.role && !e.away);
  const last = (role, free) => {
    const own = cats.filter((e) => e.role === role);
    return (
      own.some((e) => ids.has(e.id)) &&
      !own.some((e) => !ids.has(e.id) && free(e))
    );
  };
  return (
    (last("science", () => true) ? cardWarn("На базе не останется учёного") : "") +
    (last("radio", (e) => e.on_call) ? cardWarn("На базе не останется радиста") : "")
  );
}

// Задание в числах (§12.588) — одна карточка на заказ, который можно взять, на
// вылазку, которая по нему уже идёт, и на «Дойти сюда» (§12.589). Набор один, и
// чего в нём нет, того нет на экране; считает числа ядро (инвариант 14):
//   `i`, `def`, `spot` — что за заказ и на каком гексе; без `def` дела на месте
//   нет, и карточку называет `title`;
//   `blank` — прогноза нет: идти некому или отряд занят. Откуда пойдут,
//   неизвестно, поэтому `road` тогда нет (§12.608);
//   `share`, `failed`, `force`, `danger`, `base`, `guide` — чем кончится и отчего;
//   `work`, `begun`, `workNotes` — время самого заказа, начат ли он, отчего
//   столько; `road`, `roadNotes`, `roadTip` — дорога, отдельной строкой (§12.610), и
//   подсказка к ней, `roadWarn` — что в дороге можно поправить;
//   `stay` — сколько простоят на месте;
//   `roadToll` — бодрость за дорогу; нет — цена решения уже принята;
//   `toll`, `harm` — плата и раны по ноше отряда;
//   `wait` — сколько ждать у прохода, `load` — сколько штук влезет (§12.650),
//   `stint` — на сколько хватит бодрости (§12.682);
//   `take`, `lootShare`, `lootTip`, `sent` — добыча (`missionLoot`), `reap` — какая
//   её доля достанется; `got` — уже собранное, вместо прогноза (§12.672);
//   `standing`, `fame` — уже долей исхода.
// `rest` — чем карточки и правда различаются: состав, кнопка, предупреждения.
function taskCard(t, rest) {
  const { def, blank } = t;
  const hauls = def ? reserveAt(t.i, t.spot) : null;
  // Логово: запаса нет, но добычу видно тоже на глаз (§12.698).
  const lies = def && !t.sent ? liesAt(t.i, t.spot) : null;
  const packs = def && !blank && !t.sent && !lies && t.take?.offer?.length > 0;
  return cardHtml({
    title: def ? orderTitle(t) : t.title,
    // Своих возвращают целиком: доли у спасения нет (§12.40).
    verdict:
      def && !blank
        ? verdictHtml(t.failed, (forCaptive(def) || hauls) && !t.failed ? 100 : (t.reap ?? t.share), packs || !!lies || (!!hauls && t.work > 0), paidAtEnd(def))
        : "",
    facts: [
      // Ради этих чисел меняют состав — они сразу под ним (§12.657).
      ...(lies ? haulFacts(t, lies) : []),
      ...(packs ? packFacts(t) : []),
      def && strengthFact(t),
      t.work > 0 && [
        t.begun ? "Осталось" : "Работа",
        hoursText(t.work),
        [],
        t.workNotes,
      ],
      t.road > 0 && ["Дорога", hoursText(t.road), t.roadWarn, [...(t.roadNotes ?? []), t.roadTip]],
      t.wait > 0 && [
        "Ожидание",
        hoursText(t.wait),
        ["проход занят другим отрядом"],
      ],
      stayFact(t.stay),
      ...(t.roadToll != null
        ? costFacts(def ?? {}, {
            toll: t.toll,
            harm: t.harm,
            road: t.roadToll,
          })
        : []),
      ...(def
        ? [
            ...(lies || packs ? [] : lootFacts(t)),
            sidesFact(def, t.standing, t.fame),
          ]
        : []),
    ],
    ...rest,
  });
}

// Собранное к этой минуте (§12.672): прогноз на всю работу — в подсказке.
function gotFacts({ def, got, failed, lootTip }) {
  const items = meta?.items ?? [];
  const veiled = !placeKindOf(def)?.look?.named;
  const chips = (samples) => {
    const rows = got.filter(([k, n]) => n > 0 && !!items[k]?.collected === samples);
    return rows.length
      ? costChips(new Map(rows.map(([k, n]) => [items[k]?.id, n])), veiled)
      : "";
  };
  const loot = chips(false);
  const samples = chips(true);
  return [
    ["Добыча", loot || (samples ? "" : failed ? "ничего" : "пока ничего"), [], lootTip],
    ["Образцы", samples, [], lootTip],
  ];
}

// Плата за дело, а не находка (§12.696): имя строки своё, когда отдадут — в подсказке.
const PAID = "Награда";
const PAID_TIP = "Отдадут при завершении, в конце дороги";

function lootFacts(t) {
  if (t.got) return gotFacts(t);
  // Ещё не взяли — сколько, коты не знают (§12.698).
  if (t.sent && t.take?.haul)
    return [["Добыча", haulWords(t.take.haul), [], t.lootTip]];
  const got = missionLoot(t);
  // У порога ношу не меряют (§12.671): без слова об этом один кот с дюжиной вещей
  // читается ошибкой. На круге пола по одной вещи, объяснять там нечего.
  const near =
    nearBase(t.def) && !t.sent && !t.blank && !t.failed && got.loot && !raids[t.i]?.circle?.length;
  return [
    [
      paidAtEnd(t.def) ? PAID : "Добыча",
      got.loot,
      near ? ["база рядом: унесут всё, хоть в несколько заходов"] : [],
      [paidAtEnd(t.def) && PAID_TIP, t.lootTip],
    ],
    ["Образцы", got.gather],
  ];
}

// Место, где добычу видно на глаз (§12.698), до отправки: что унесёт этот отряд и что там
// лежит (§12.657). «Лежит» от выбора отряда не зависит. Своя ноша — числом, остаток —
// словом; слова и счёт — ядра.
function haulFacts({ def, blank, failed, share, load, stint, take, lootTip }, reserve) {
  const items = meta?.items ?? [];
  const kind = placeKindOf(def);
  const left = (reserve.left ?? []).filter(
    (k) => !items[k]?.collected || stock[k]?.seen || take?.samples,
  );
  const samples = left.some((k) => items[k]?.collected);
  const facts = [];
  if (!blank) {
    const { all, most } = (!failed && take?.haul) || {};
    const some = all || most > 0;
    facts.push([
      "Унесут",
      all && reserve.claimed ? "всё, что не обещано другим" : haulWords({ all, most }),
      [
        // Что режет добычу — бодрость (§12.682), сила (§12.679) или лапы: чинят их по-разному.
        most > 0 && stint != null && stint < load && most >= stint
          ? "на большее не хватит бодрости: возьмите ещё котов"
          : some && !all && share < 100
            ? def.reserve > 0
              ? "сил маловато: возьмут меньше, зато без ран"
              : "сил маловато: достанется только часть"
            : most > 0 && kind?.leaves && "остальное дождётся на месте",
        // Не достанется — причина словом (§12.53).
        samples && !take?.samples && "образцы не возьмут: нет прибора сбора",
        samples &&
          take?.samples > 0 &&
          take.gather < 100 &&
          "приборов не на всех: часть образцов останется",
      ],
      lootTip,
    ]);
  }
  const legend = amountLegend();
  facts.push([
    "Лежит",
    // Металл жилы назван её именем (§12.620, `named`): прятать его за «??» нечего.
    left.length ? amountChips(reserve.size, left, !kind?.look?.named) : "пусто",
    [
      reserve.claimed && "часть уже обещана отрядам",
      reserve.next > 0 && `прибавится через ${hoursText(reserve.next)}`,
    ],
    legend && `На глаз, в штуках: ${legend}`,
  ]);
  return facts;
}

// Ноша без запаса до отправки (§12.662): что унесут и что не влезет. Там, куда за
// остатком не вернуться, фишки — кнопки: нажатую возьмут первой. Счёт — ядра.
function packFacts({ i, def, failed, load, take, lootTip }) {
  const items = meta?.items ?? [];
  const row = (rows) => rows.filter(([, n]) => n > 0);
  const mine = failed ? [] : row(take.loot);
  const took = new Map(mine);
  const left = failed
    ? []
    : row(take.offer.map(([k, n]) => [k, n - (took.get(k) ?? 0)]));
  const picks = left.length > 0;
  const chips = (rows) =>
    picks
      ? `<span class="cost">${rows
          .map(([k, n]) => {
            const on = take.first === k;
            const known = stock[k]?.seen;
            const mark = known ? itemGlyph(k) : '<i class="chip veiled">??</i>';
            const what = known ? `${itemLabel(k)}: ` : "";
            const tip = what + (on ? "берут первым; клик — вернуть обычный порядок" : "клик — взять первым");
            return (
              `<button class="loot-first${on ? " on" : ""}" data-def="${i}" data-item="${k}"` +
              ` data-key="loot${i}@${k}" data-tip="${esc(tip)}">${mark}${n}</button>`
            );
          })
          .join("")}</span>`
      : costChips(new Map(rows.map(([k, n]) => [items[k]?.id, n])), true);
  const got = mine.reduce((sum, [, n]) => sum + n, 0);
  const paid = paidAtEnd(def);
  return [
    [
      paid ? PAID : "Унесут",
      got ? chips(mine) : "ничего",
      [
        got && !left.length && "заберут всё",
        mine.length > 1 && `${got} шт.`,
        got && got < load && `влезло бы ещё ${load - got}`,
        !take.samples &&
          take.offer.some(([k]) => items[k]?.collected && stock[k]?.seen) &&
          "образцы не возьмут: нет прибора сбора",
      ],
      [paid && PAID_TIP, lootTip],
    ],
    left.length > 0 && [
      "Не влезет",
      chips(left),
      ["пропадёт"],
      "Нажмите на вещь, чтобы её взяли первой",
    ],
  ];
}

// Справка о заказе — щелчком по названию: знака «i» в карточке нет (§12.556).
function orderTitle({ def, spot }) {
  // Имя места уже стоит над названием; здесь его повторяет только ступень, которая
  // меняется, — «Логово рейдеров: схрон».
  const target = placeKindOf(def)?.grows > 0 ? targetLabel(spot) : "";
  const name =
    esc(def.label || def.id || "Вылазка") +
    (target ? `: ${esc(target.toLowerCase())}` : "");
  return wikiMark(`raid:${def.id ?? ""}`, "", name) || name;
}

// «Дорога» — только до места (§12.613): вернётся ли отряд сразу, решает игрок.
const homeTip = (back) => (back > 0 ? `Домой ещё ${hoursText(back)}` : "");

// Дойдя, отряд стоит, пока не прикажут или не кончится запас (`GoSnap::stay`).
const stayFact = (stay) =>
  stay >= 1e6
    ? ["Простоят", "сколько угодно"]
    : stay >= 0 && stay != null
      ? ["Простоят", hoursText(stay), [], "Потом повернут домой сами"]
      : null;

function strengthFact({ def, spot, blank, force, danger, base, guide, forceTip }) {
  const row = blank
    ? [`${statGlyph("force")}Сила`, `нужно ${danger}`]
    : forceFact(force, danger, base, guide);
  // У очага сложность — от ступени гекса (§12.495).
  const cell = targetId(def, "place") ? null : cellOf(spot);
  if (cell) row[3] = `${blightWord(cell.blight, cell.root ? "root" : "edge")}, ступень ${cell.stage}`;
  if (forceTip) row[3] = [row[3], forceTip];
  return row;
}

// Карточка заказа (§12.556): название, вердикт, кто пойдёт и чем это
// обернётся. Прогноз — только из ядра (инвариант 14), чего не хватает — на
// самой кнопке, подробности — в подсказках.
function raidCard(i, node) {
  const aimAt = pickedTarget(i);
  const def = rankedDef(i, aimAt);
  const g = raidGate(i, node, aimAt);
  // Прогноз зачистки и логова — по выбранному гексу (§12.495).
  const aim = g.cleans ? aimAt : null;
  const hit =
    aim == null
      ? null
      : (node.aims ?? []).find((a) => a.def === i && a.spot === aim);
  // Прогноз один (`Forecast`): у отряда в деле — от его гекса и по тем, кто идёт
  // (§12.508, §12.596), у группы дома — от базы и до выбранной цели.
  const o = node.orders?.[i] ?? {};
  const fm = fieldOfNode(node);
  const plan = fm ? fieldPlan(fm, i) : null;
  const live = !!plan?.cast;
  const cast = plan?.cast ?? { ...o.cast, ...hit };
  const share = cast.share ?? 0;
  const failed = !!cast.failed;
  // Доля порции: у места с запасом сила режет ношу (§12.679), доля из `take` уже вычтена.
  const reap = cast.reap ?? share;
  const danger = cast.danger ?? def.danger ?? 0;
  const force = cast.force ?? node.force ?? 0;
  const next = o.force_next ?? force;
  const empty = !live && g.paws === 0;
  // Отряд в деле и приказов не слушает — прогноза по нему нет (§12.182).
  const quiet = g.busy && !live;
  const blank = empty || quiet;

  // Время: число на экране, отчего оно такое — в подсказке (§12.658). Слагаемые известны только у
  // группы дома и без названной цели.
  const terms = !blank && !live && !hit && o.walk != null;
  const workSpan = blank
    ? (hit?.work_slow ?? raids[i]?.work_slow)
    : cast.work;
  const roadSpan = blank ? 0 : cast.road;
  const linked = !blank && cast.boost > 0;
  const link = live || blank || nearBase(def) || linked ? "" : linkSourceOf(node);
  // Надбавку приборов меряют в очках, а не в тиках.
  const extra = terms && cast.load == null ? o.points - (def.work ?? 0) : 0;
  const workNotes = [
    extra > 0
      ? `работа +${Math.round((100 * extra) / Math.max(1, def.work))} %: приборы`
      : "",
  ];
  const roadNotes = [
    terms && o.walk > 0 ? trailsNote(node.trails) : "",
    linked ? linkNote(cast.boost, live ? tripRadio(fm) : node.operator) : "",
  ];
  const roadToll = blank ? 0 : (cast.road_toll ?? 0);
  // Что принесут (`missions::order_take`).
  const take = blank ? null : cast;
  // Репутацию и известность режет та же доля, что добычу (§12.43, §12.547).
  const part = (n) => (blank ? n : Math.trunc((n * reap) / 100));
  const lost = (raids[i]?.drops ?? [])
    .map((r) => meta?.recruits?.[r]?.label || meta?.recruits?.[r]?.id || "?")
    .join(", ");

  // Кнопка: команда или причина. Цель зачистки и логова выбирают на карте
  // (§12.294), и без неё идти некуда.
  const blocked = g.cleans && g.targets.length > 0 && aim == null;
  const tag = fm ? plan.why : "";
  const ready = !blocked && (fm ? tag === "" : g.ready);
  const why = ready
    ? ""
    : blocked
      ? "цель не выбрана"
      : fm
        ? (FIELD_WHY[tag] ?? tag)
        : g.reason;
  const [ax, ay] = fm ? [fm.x, fm.y] : [node.x, node.y];
  const cls = fm ? "field-order" : node.nearby ? "nearby-go" : "raid-go";
  // Лапы полны — дело за тем же отрядом, и чинит это одна команда (§12.697).
  const unload = !ready && !blocked && tag === "full" && canGoHome(fm);
  const go = g.distrust
    ? cardStop(capital(g.reason))
    : unload
      ? homeButton(fm, "Отнести домой", capital(FIELD_WHY.full))
      : sendButton({
          why,
          long: fm || blocked ? why : g.title,
          label: `Отправить: ${goersName(node)}`,
          shorts: fm && !blocked ? fieldShortText(plan.short) : "",
          sleeps: fm ? [] : g.sleeps,
          cls,
          data: { key: `go${i}@${ax},${ay}`, def: i, site: aim, x: ax, y: ay },
        });
  const auto =
    fm || !raids[i]?.duty
      ? ""
      : dutyButton(i, node, `будет ездить сюда сама, всем составом${nearBase(def) ? "" : ", и стол держать за собой"}`);
  return taskCard(
    {
      i,
      def,
      spot: aim,
      blank,
      share: blank ? 100 : share,
      failed,
      force,
      danger,
      base: targetId(def, "place") || !hit ? (def.danger ?? 0) : danger,
      guide: live ? fm.guide : g.guide,
      forceTip:
        !blank && !live && !hit && next !== force
          ? `Наденут приписанное — станет ${next}`
          : "",
      work: workSpan,
      workNotes,
      road: roadSpan,
      roadNotes,
      // Связь могла бы быть — это игроку чинить, поэтому на виду.
      roadWarn: esc(link),
      roadTip: homeTip(cast.back),
      roadToll,
      ...(blank
        ? {}
        : {
            reap,
            lootShare: reap,
            toll: cast.toll,
            harm: cast.harm,
            wait: cast.wait,
            load: cast.load,
            stint: cast.stint,
          }),
      take,
      lootTip: lootTip(i, node, !blank && !live && !hit),
      standing: part((blank ? null : cast.standing) ?? def.standing ?? 0),
      fame: part(take?.fame ?? def.fame ?? 0),
    },
    {
      ...(empty && !quiet ? NOBODY : {}),
      crew: crewHtml(def, i, node, g, live && fm.away),
      warns:
        (blank || fm?.away
          ? ""
          : drainWarns(node.crew?.length ? node.crew : node.ready)) +
        cardWarn(lost && `Закроет найм: ${lost}`),
      price: unload ? dropWarn(fm) : fm && ready ? quitWarn(fm) : "",
      act: go + auto,
    },
  );
}
