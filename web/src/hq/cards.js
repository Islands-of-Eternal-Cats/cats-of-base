// Карточка справа: заказ, идущая вылазка, «Дойти сюда».

import {
  captives,
  exits,
  fame,
  lastSnap,
  meta,
  missionsOut,
  nodes,
  raids,
  sites,
  standing,
  stock,
} from "../state.js";
import { capital, esc, hoursText, plural, spanText } from "../ui/text.js";
import {
  autoGateHint,
  factionName,
  itemLabel,
  missionLabel,
} from "../labels.js";
import { trustGap } from "../market.js";
import { facePip, fieldShortText, pipLack } from "../ui/portrait.js";
import {
  homeReport,
  nearbyPick,
  pickedHex,
  raidDone,
  raidSeenDefs,
  raidShared,
  raidUi,
  running,
} from "./state.js";
import {
  aimedRaid,
  atHome,
  fieldOfNode,
  gateHint,
  goersName,
  hiddenRaid,
  linkSourceOf,
  lootShare,
  missionHolds,
  onTask,
  raidHead,
  raidKey,
  roadCut,
  ruledByOther,
  ruleOfRaid,
  sceneRaid,
  shownRaid,
  squadBounds,
  tablesBusyWhy,
  tripPhase,
  tripWhere,
  untrustedRaid,
} from "./raids.js";
import {
  cellOf,
  entranceLabel,
  entranceOvergrown,
  goAim,
  lairAt,
  lairLabel,
  openOrders,
  pickedPlace,
  pickedTarget,
  placeAt,
  raidHere,
  rankedDef,
  sameHex,
  siteWhy,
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
import { costChips, statGlyph } from "../ui/glyph.js";
import { newlyOpen } from "../news.js";
import { orderChildren, setHtml } from "../ui/dom.js";
import { tripPicked } from "./aim.js";
import { wikiMark } from "../ui/wikimark.js";
import { crewHtml } from "./workers.js";

// Недостающие возможности отряда словом (§12.260): «нужен сбор образцов — у
// Антенны». Кто её несёт, берётся из самого кота (`EntitySnap::abilities`,
// считает ядро по надетому); пленных и ушедших не называем — их не взять.
function abilityWhy(lacks, crew) {
  const names = lacks.map((a) => (meta.abilities ?? [])[a]?.label ?? "?");
  const carriers = (lastSnap?.entities ?? [])
    .filter(
      (e) => !e.away && lacks.some((a) => (e.abilities ?? []).includes(a)),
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

// Пойдёт ли этот отряд по этому заказу — и если нет, то почему словом. Ворота
// считает ядро (§12.24, §12.43, §12.59): те же проверки стоят в `launch`, и
// второй их экземпляр здесь однажды разойдётся с фасадом. Здесь только причина
// отказа: молчащая кнопка читается как поломка.
export function raidGate(i, node) {
  const def = (meta.missions ?? [])[i] ?? {};
  const [need, most] = squadBounds(def);
  // Цена решения — до нажатия (§12.70): сколько лап уйдёт, столько и срок, и
  // доля. Оба числа считает ядро (`node.spans`, `node.dangers`) теми же
  // выражениями, какими они посчитаются на уходе, — второй экземпляр обещал бы
  // игроку не то, что он получит.
  const paws = node.ready?.length ?? 0;
  // Кто из них работает (§12.522): предел и минимум заказа меряют работников.
  const hands = node.workers?.[i]?.length ?? paws;
  const lead = node.leads?.[i] ?? node.guide;
  const span = node.spans?.[i];
  const danger = node.dangers?.[i] ?? def.danger ?? 0;
  const cut =
    danger !== (def.danger ?? 0)
      ? ` (было ${def.danger}${lead ? `, ведёт ${lead}` : ""})`
      : "";
  // Срок пустому отряду не обещаем и здесь (§12.71): на нуле лап работа на месте
  // не делится, и ядро честно возвращает одну дорогу — а для игрока это лучший
  // случай, который не наступит никогда.
  const hint =
    `идут ${paws} из ${node.crew.length}` +
    (hands < paws ? `, работают ${hands}` : "") +
    (span == null || paws === 0 ? "" : ` · ${span} тиков`) +
    ` · сложность ${danger}${cut}` +
    // Недобор больше не отказ, но и не молчание (§12.113, §12.53): доля и срок
    // уже названы выше, здесь называется само решение — заказ рассчитан на
    // большее, и идти меньшим составом игрок решает сам.
    (paws > 0 && hands < need ? ` · недобор: заказ рассчитан на ${need}` : "") +
    (def.harm ? ` · раны при провале ${def.harm}` : "");
  // До первого снапшота ворот ещё нет — считаем закрытыми.
  const gates = raids[i];
  const known = !!gates?.unlocked;
  // Цели у заказа нет вовсе: за своим — все дома, у зачистки — нигде не горит
  // (§12.199). Обе ветки защитные: по этому же признаку `goneRaid` карточку
  // прячет, и до причины дело не доходит. Держим их по тому же доводу, что и
  // «нужна известность»: ворота у обеих функций одни, и молчащая карточка при
  // расхождении хуже лишней строки.
  const nobody = !(gates?.possible ?? true);
  const nothingWhy = def.cleanses
    ? "нигде не горит — тушить нечего"
    : def.hunts
      ? "логов на карте не видно"
      : "все дома — спасать некого";
  // Заказчик с базой не разговаривает (§12.43). Отдельно от известности: «не
  // дорос» и «эти вас не жалуют» — разные новости, и вторая обратима.
  const welcome = !!gates?.welcome;
  const distrust = welcome ? null : trustGap(def.needs);
  // Раненого и пленного ядро в отряд не пустит (§12.37, §12.40) — причину
  // называем словом, как и нехватку известности.
  // Раненый и пленный вылазку больше не отменяют — они просто остаются дома
  // (§12.70), и ядро их уже вычло из `ready`. Называем их словом всё равно:
  // «идут трое из пяти» без объяснения читается как поломка.
  const home = node.unfit ?? [];
  // Двух вылазок по одному заказу не бывает (§12.59), и это другая новость, чем
  // «этот узел занят»: там ждать своего отряда, здесь — брать другой заказ.
  //
  // ⚠️ **Заказ занимает и живое правило соседа** (§12.183): для «свободен ли
  // заказ» идущая вылазка соседа и его же круг по тому же заказу — один ответ,
  // и строка «эту вылазку уже ведёт: Отряд N» стоит в карточке одна на обе
  // причины. Живая кнопка под ней предлагала бы второй отряд туда же, а игрок
  // потом видел бы, что на заказ ходят по очереди двое, и читал бы это как
  // случайность.
  //
  // **Усыплённое правило (§12.77) заказ не держит**: оно помнит его, но отряд
  // не уводит, — гасить по нему кнопку значило бы запереть заказ ничем.
  //
  // Это единственные ворота вылазки, которых нет в ядре: `launch_node`
  // отклоняет только уже идущую вылазку (`mission_of`), а правило соседа ему
  // не мешает. Расхождение здесь безопасно и однонаправленно — вид **строже**
  // фасада, то есть обещанного и отклонённого не бывает (ср. §12.111, где
  // запрещено обратное: показать живым то, что фасад отклонит).
  // Правило соседа на зачистку очаг не держит (§12.315): без названной цели
  // ядро уведёт его в очаг, куда ещё никто не идёт.
  // У «Пошарить рядом» правило соседа заказ тоже не держит (§12.363): мест
  // у заказа несколько, и делят их по сумме котов (`room` ниже).
  const ruled =
    !def.nearby && ruledByOther(i, node);
  // «Пошарить рядом» занят не идущей вылазкой, а исчерпанным пределом
  // (§12.363): сколько котов заказ ещё возьмёт, считает ядро
  // (`RaidSnap::room`) тем же выражением, каким заявка отклонит лишних.
  const room = def.nearby ? (gates?.room ?? 0) : null;
  // На одну вылазку идёт один отряд (§12.368): ядро пустило бы на «Пошарить
  // рядом» и второй (§12.363), но вид его не отправляет — пока заказ ведёт
  // другой отряд, кнопка гаснет. Свободные коты этим не заняты: они не отряд.
  const otherSquad =
    def.nearby && !node.nearby
      ? missionsOut.find(
          (m) =>
            m.def === i &&
            !raidDone(m) &&
            !m.solo &&
            !missionHolds(m, node.x, node.y),
        )
      : null;
  // У зачистки занят только выбранный на карте очаг (§12.315).
  const taken =
    room != null
      ? room === 0 || !!otherSquad
      : (running.has(raidKey(i, pickedTarget(i))) && !raidShared(i)) || ruled;
  // Ворота места (§12.198): участок заказа заражён — или у зачистки не осталось
  // ни одного очага. Считает их ядро (`RaidSnap::reachable`), здесь только
  // называем словом: у обычного заказа это «где горит, туда не ходят», у
  // зачистки — «тушить нечего». Список целей тоже из ядра — тем же выражением,
  // каким заявка выберет цель (инвариант 14).
  // Место заказа заражено (§12.198). Только про заказ **со своим местом**:
  // у зачистки места нет, а «есть ли что тушить» спрашивает `possible` выше.
  const reachable = gates?.reachable ?? true;
  const targets = gates?.targets ?? [];
  const cleans = aimedRaid(i);
  // Заросший вход закрывает все уходы (§12.497): чинится он «Расчистить
  // вход», и причина называет его — раньше, чем заражённый участок.
  const blightWhy = reachable
    ? null
    : entranceOvergrown() || !def.site
      ? `вход зарос — сначала «${esc(entranceLabel())}»`
      : `участок заражён: ${esc(siteWhy(def.site))}`;
  // Дверь наружу — старше всех прочих причин: гаража нет, и слота нет ни у
  // одного отряда, то есть заявку фасад отклонит молча (§12.53).
  // «Пошарить рядом» стола не просит (§12.349, §12.541): нужна только дверь.
  const nogate = node.nearby
    ? exits === 0
      ? "на базе нет шлюза — выйти наружу не через что"
      : null
    : gateHint(!!def.nearby);
  // Занят ли **этот** гараж (§12.59) — то же выражение, каким штаб находит свою
  // карточку «в работе». Раньше занятость до карточек не доходила: колонка
  // подменялась одной карточкой, и заказов не было видно вовсе — то есть отказ
  // без причины ровно там, где §12.53 требует причину словом. Теперь она такая
  // же причина, как нехватка известности: заказы видны, кнопка погашена.
  const mine = missionsOut.find((m) => missionHolds(m, node.x, node.y));
  const busyHere = !!mine;
  // Своя же вылазка — не «занят», а «она и идёт»: карточка с прогнозом и
  // отзывом стоит первой в колонке, и посылать второй раз некуда.
  const busyWhy = !mine
    ? null
    : mine.def === i
      ? "эта группа её сейчас и ведёт — прогноз и отзыв в карточке выше"
      : `группа в деле: ${esc(missionLabel(mine.def))}` +
        (mine.away
          ? ` — вернутся через ${mine.left}`
          : ` — ${tripPhase(mine)}`);
  // Отряд на автомиссии расписан (§12.400): на чужой заказ ядро его не
  // отпустит (`AutoRaids::of` в `launch_node` — тот же `auto`), пока игрок
  // сам не снимет правило. Причина
  // одна на все карточки колонки, поэтому строкой не пишется — только в
  // подсказке кнопки (§12.181), а шапка отряда стоит в «Автомиссиях».
  const ruleWhy =
    !node.nearby && node.auto >= 0 && node.auto !== i
      ? `группа ходит сама на «${esc(missionLabel(node.auto))}» — снимите правило ×`
      : null;
  // Недокомплект вылазку не закрывает (§12.113): минимум вилки — рекомендация,
  // и цена его видна тут же, в доле и сроке. Безусловный минимум остался у
  // вылазки за своим — им ядро меряет обратимость плена, и разойтись с ним
  // нельзя (инвариант 14).
  const least = def.rescue ? need : 1;
  // Отряд больше предела — не отказ (§12.522): лишние ждут рядом.
  const enlisted = node.crew.length;
  // **Неготовый отряд кнопку больше не гасит** (§12.191, сужает §12.148):
  // заказ назначается отряду целиком, а уход откладывается до того тика, когда
  // последний из состава встанет на шлюз. Ядро (`NodeSnap::fit`) осталось
  // воротами **правила** автовылазки, а не кнопки, — здесь оно только называет
  // словом, чего ждать после нажатия.
  const fit = enlisted === 0 || node.fit !== false;
  // Кого ждём — поимённо и из ядра (`unfit`, §12.184): тот же список, каким
  // ядро гасит кнопку, значит названы ровно те, из-за кого нельзя выйти. До
  // §12.184 вид считал его вычитанием `ready` из состава и промахивался мимо
  // вымотанных — их ядро в `ready` держало, а `fit` не пускал, и строка
  // говорила «кто-то вымотан», не называя кто.
  const waiting = home.length ? ` (${home.join(", ")})` : "";
  // Чего отряду не хватает в поле (§12.260): возможности («сбор образцов»)
  // вешает снаряжение, и заказ спрашивает её, а не кота по имени. Чего нет,
  // считает ядро (`NodeSnap::lacks`) тем же `crew_traits`, каким отклонит
  // заявку; здесь только называем словом — и кто на базе её несёт.
  const lacks = node.lacks?.[i] ?? [];
  const lackWhy = lacks.length ? abilityWhy(lacks, node.crew) : null;
  // Не хватит запаса даже выспавшись (§12.514): ядро отклонит заявку тем же
  // `field_gap`, что и приказ полевому отряду, — сон тут не поможет, и
  // чинится это составом или снаряжением, поэтому названо рядом с `lackWhy`.
  const nevers = node.nevers?.[i] ?? [];
  const neverWhy = nevers.length
    ? fieldShortText(nevers, true)
    : null;
  // Предел «Пошарить рядом» общий на всех, кто туда ходит (§12.363): отряды
  // и свободные коты делят его по сумме работников (§12.522).
  const roomWhy =
    room == null || !taken
      ? null
      : otherSquad
        ? `эту вылазку уже ведёт ${esc(nodes.find((o) => missionHolds(otherSquad, o.x, o.y))?.name ?? "другой отряд")}`
        : `мест нет: на заказе уже ${most} — дождитесь, пока вернутся`;
  // Кто может пойти без стола (§12.367) — признак заказа, тот же, что у ядра
  // (`MissionRule::free_may_go`): рядом с базой — свободные коты, сюжетный
  // «один» — названный кот, дальние — только отрядом. Вид его не считает, а
  // называет: поля едут из рулсета.
  const crewWhy = def.alone
    ? node.nearby
      ? node.crew.length === 1 && node.crew[0] === def.alone
        ? null
        : `приходи один: пойти может только ${esc(def.alone)}, и один`
      : `только ${esc(def.alone)}, один и без группы — снимите выбор группы`
    : !node.busy && !node.loose && !def.nearby
      ? // Стол нужен любому отряду, кроме заказов рядом с базой (§12.469,
        // §12.541). Держат его и отряды на автоповторе, пока дома (§12.525).
        !(lastSnap?.tables ?? 0)
        ? "дальним вылазкам нужен хотя бы один стол брифинга на базе"
        : (lastSnap?.tables_busy ?? 0) >= (lastSnap?.tables ?? 0)
          ? tablesBusyWhy()
          : null
      : null;
  const ready =
    !crewWhy &&
    !nogate &&
    !busyHere &&
    !ruleWhy &&
    !taken &&
    known &&
    welcome &&
    !nobody &&
    reachable &&
    paws > 0 &&
    hands >= least &&
    !lackWhy &&
    !neverWhy;
  // Закрытая вылазка видна и объясняется словом: лестница ответственности —
  // это то, к чему игрок идёт (§4.4). Исключения перечислены у `hiddenRaid`
  // (с §12.242 среди них и заражённый участок), и до карточки они не доходят
  // вовсе — ветки «нужна известность» и «участок заражён» здесь держим
  // защитными: ворота у обеих функций одни (`RaidSnap`), и молчащая карточка
  // при расхождении хуже лишней строки.
  //
  // ⚠️ **Репутация называется раньше занятости.** Отказ заказчика — свойство
  // самого заказа и не пройдёт сам собой, а «отряд занят» пройдёт: игрок ждёт
  // возвращения отряда, чтобы взять эту карточку, и узнаёт про ссору с
  // заказчиком только тогда. То же и у «эту вылазку уже ведёт другой отряд».
  // Сперва то, что чинится решением игрока, потом то, что чинится временем, —
  // тот же порядок, что у строки правила автовылазки (§12.116).
  const title = crewWhy
    ? crewWhy
    : nogate
      ? `${hint} · ${nogate}`
      : distrust
        ? `${hint} · ${distrust}`
        : // ⚠️ **Заражение называется раньше занятости** — по тому же доводу, что и
          // репутация: «отряд занят» пройдёт само, а очаг сам не уйдёт, он только
          // растёт. Игрок, дождавшийся отряда ради этой карточки, узнал бы про
          // закрытый участок последним (§12.116).
          blightWhy
          ? `${hint} · ${blightWhy}`
          : busyWhy
            ? // ⚠️ **Прогноза здесь нет вовсе** (§12.182): пока узел занят, `hint`
              // считается по оставшимся дома, то есть по нулю лап, — «идут 0 из 1 ·
              // сложность 6» под карточкой, где стоит «сила 5 против сложности 4»,
              // это не уточнение, а второй, неверный ответ: состав ушёл, опасность
              // урезана проводником, и оба числа заморожены на уходе (§12.22).
              busyWhy
            : ruleWhy
              ? `${hint} · ${ruleWhy}`
              : roomWhy
                ? roomWhy
                : taken
                  ? // Одним словом на обе причины (§12.183): «ведёт» — это ответ на
                    // «свободен ли заказ», а кто именно ведёт, названо строкой выше
                    // номером отряда.
                    "эту вылазку уже ведёт другой отряд — он назван строкой выше"
                  : !known
                    ? `${hint} · нужна известность ${def.requires ?? 0}`
                    : nobody
                      ? `${hint} · ${nothingWhy}`
                      : // ⚠️ **Нехватка возможности называется раньше сбора**
                          // (§12.455): она чинится составом, а сбор — временем
                          // (§12.116), и пока отряд спит, «возьмите в отряд» иначе
                          // не прозвучало бы — кнопка молча говорила «Нельзя».
                          lackWhy
                          ? `${hint} · ${lackWhy}`
                          : neverWhy
                            ? `${hint} · ${neverWhy}`
                            : !fit
                              ? `${hint} · уйдут, когда соберутся все${waiting}`
                              : hands < least
                                ? `${hint} · работают ${hands}, нужно ${need}`
                                : hint;
  // Причина отказа отдельной строкой от подсказки: тулбар склеивает их в один
  // `title`, а штаб (§12.71) печатает причину словом под заказом — там она и
  // должна читаться, не наводя мышь.
  // ⚠️ **Занятость узла строкой под заказом не пишется** (§12.181). Она одна и
  // та же у всех карточек колонки — «отряд занят: Свалка — вернутся через 75»
  // повторялось столбиком, — а отвечает на неё карточка идущей вылазки, которая
  // стоит над колонкой первой и говорит то же самое подробнее. Причина при этом
  // не пропала: она осталась в подсказке кнопки (`title`), где отвечает на «что
  // будет, если нажать», — §12.53 требует названной причины, а не названной
  // причины в каждой карточке.
  const reason = crewWhy
    ? crewWhy
    : nogate
      ? nogate
      : distrust
        ? distrust
        : blightWhy
          ? blightWhy
          : busyWhy
            ? null
            : roomWhy && !otherSquad
              ? roomWhy
              : taken
                ? // Кто именно её ведёт, названо серой строкой выше — номером отряда
                  // (§12.183). Второй раз красным это тот же ответ без своего вопроса;
                  // в подсказке кнопки он остаётся.
                  null
                : !known
                  ? `нужна известность ${def.requires ?? 0}, у базы ${fame}`
                  : nobody
                    ? nothingWhy
                    : // Раньше сбора (§12.455): чинится составом, а не временем.
                        lackWhy
                        ? lackWhy
                        : neverWhy
                          ? neverWhy
                          : !fit
                            ? // Не в сборе — состояние **отряда**, а не заказа (§12.184):
                              // причина одна на все карточки, и красной строкой в каждой
                              // она была той же стеной, что «отряд занят» до §12.181.
                              // Названа она один раз в шапке слева, где стоит и состав, —
                              // а здесь остаётся в подсказке кнопки.
                              null
                            : hands < least || paws === 0
                              ? // Пустой отряд — одна строка в шапке (§12.349, по §12.181):
                                // «готовы идти 0» красным под каждой карточкой — та же
                                // стена, причина у всех одна.
                                enlisted === 0
                                ? null
                                : `работают ${hands}, а нужно ${need}`
                              : null;
  return {
    ready,
    // Заказчик закрыл виданный заказ (§12.246): карточка без кнопки.
    distrust: known && !!distrust,
    // Куда этот заказ может пойти (§12.198). У обычного пусто: место у него
    // одно и названо в палитре, выбирать нечего.
    targets,
    cleans,
    // Занят ли узел прямо сейчас: пока отряд в поле, карточка чужого заказа о
    // составе не говорит вовсе (§12.182) — всё, что про него, стоит в карточке
    // идущей вылазки.
    busy: busyHere,
    title,
    reason,
    paws,
    hands,
    need,
    most,
    span,
    danger,
    base: def.danger ?? 0,
    guide: lead ?? "",
    home,
    share: node.shares?.[i] ?? 0,
    failed: !!node.fails?.[i],
    // Кто ляжет спать перед уходом (§12.514): заявку это не гасит, а говорит,
    // почему отряд выйдет не сразу.
    sleeps: node.sleeps?.[i] ?? [],
  };
}

// Прогноз отряда в деле по этому заказу (§12.508): у зачистки и логова — по выбранной на
// карте цели (`FieldSnap::aims`), у прочих — по заказу. Форма одна.
export function fieldPlan(fm, i) {
  const f = fm.field;
  const spot = pickedTarget(i);
  const a = (f.aims ?? []).find((o) => o.def === i && o.spot === spot);
  return a
    ? { cast: a.cast, why: a.why, span: a.span, short: a.short, weak: a.weak }
    : {
        cast: f.casts?.[i] ?? null,
        why: f.orders?.[i] ?? "closed",
        span: f.spans?.[i] ?? 0,
        short: f.shorts?.[i],
        weak: f.weaks?.[i],
      };
}

// Чего нет на экране карточки, но знать полезно, — подсказкой у добычи: остаток
// места (§12.546), можно ли бросить на полпути, что изменит приписанное.
function lootTip(def, i, node, live) {
  const items = meta?.items ?? [];
  const list = (rows) =>
    rows.map(([k, n]) => `${itemLabel(k)} ${n}`).join(", ");
  const r = raids[i]?.reserve;
  const left = (r?.left ?? []).filter(
    ([k, n]) => n > 0 && (!items[k]?.collected || stock[k]?.seen),
  );
  const now = new Map(node?.loots?.[i] ?? []);
  const next = live
    ? (node?.loots_next?.[i] ?? []).filter(([k, n]) => (now.get(k) ?? 0) !== n)
    : [];
  return [
    left.length ? `на месте ещё ${list(left)}` : "",
    r?.next > 0 ? `наберётся ещё ходка через ${spanText(r.next)}` : "",
    def.partial ? "можно бросить на полпути: добыча по отработанному" : "",
    next.length ? `наденут приписанное — станет: ${list(next)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// Строка на фракцию про невиданные заказы, закрытые её недоверием (§12.246): сколько их и
// какой порог. Порог — первая недостающая фракция из `needs`, та же, что
// называет `trustGap`; у заказа с двумя порогами вторая ждёт своей очереди.
// Режется участком, как карточки (§12.405): `here` — то же выражение колонки.
function trustLines(node, here) {
  const factions = meta?.factions ?? [];
  const byFaction = new Map();
  (meta?.missions ?? []).forEach((def, i) => {
    if (hiddenRaid(i) || !untrustedRaid(i) || node.auto === i || !here(i))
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
  auto: "группа на автоправиле — снимите правило",
  story: "этот заказ отряду снаружи не взять",
  closed: "заказ сейчас закрыт",
  base: "за этим ходят только с базы",
  few: "на этом заказе должно работать больше котов",
  taken: "этот заказ уже ведёт другой отряд",
  lacks: "отряду нечем делать этот заказ",
  hurt: "в отряде раненый — сначала домой",
  tired: "не хватит бодрости дойти, сделать и вернуться на базу",
  hungry: "не хватит сытости дойти, сделать и вернуться на базу",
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

// Зачем идти на гекс (§12.565): к следу рейдеров и на «?» — на разведку.
function goTitle(aim) {
  const { lair, site } = placeAt(aim);
  if (lair && !lair.known) return "Подойти и разведать";
  return sites[site]?.met === false ? "Дойти и разведать" : "Дойти сюда";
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
  return taskCard(
    {
      title,
      span: road + back > 0 ? road : null,
      notes: [
        trailsNote(go.trails),
        road + back < go.road + go.back ? linkNote(go.boost) : "",
      ],
      tip: `${road} туда` + (home ? "" : ` · домой ещё ${back}`),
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
      }),
    },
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

// Насколько связь ускоряет дорогу, словом — одно на все карточки.
const linkNote = (boost, who = "") =>
  `дорога быстрее на ${roadCut(boost)} %: связь${who ? `, ${esc(who)}` : ""}`;

const trailsNote = (pct) => (pct > 0 ? `дорога −${pct} %: тропы` : "");

// Кто ведёт вылазку по связи: до ухода — кого отдали на брифинг.
function tripLink(m) {
  const who = !m.away
    ? (lastSnap?.entities ?? []).find(
        (e) => e.post_lent && e.post_x === m.x && e.post_y === m.y,
      )?.id
    : m.boost > 0
      ? m.operator
      : "";
  if (!who) return "";
  // На месте связь ничего не ускоряет.
  const road = !onTask(m) || m.phase !== "work";
  return m.boost > 0 && road ? linkNote(m.boost, who) : `связь: ${esc(who)}`;
}

const tripReserve = (m) =>
  m.away && m.field && m.field.reserve < 1e9 ? spanText(m.field.reserve) : "";

const canGoHome = (m) => m.away && !!m.field && m.phase !== "back";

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
      ? cardButton({
          label: "Домой",
          cls: "quiet field-home",
          tip: HOME_TIP,
          data: { key: `home@${m.x},${m.y}`, ...at },
        })
      : none;
  return act + (rule ? ruleButtons(rule) : "");
}

const turnedWarn = (m) =>
  m.field?.turned && m.field.goal === "home"
    ? cardWarn("Повернули домой: кончается запас")
    : "";

// Выбран сам отряд в деле — карточка о нём: где, что делает, когда вернётся и
// что несёт. О задании здесь ни слова (§12.582).
function squadCard(m) {
  const reserve = tripReserve(m);
  const [label, time] = !m.away
    ? ["Срок", hoursText(m.total)]
    : onTask(m)
      ? ["Вернутся", `через ${hoursText(m.left)}`]
      : ["До базы", hoursText(m.field.home)];
  return cardHtml({
    title: esc(raidHead(m).name),
    sub: capital(onTask(m) ? tripWhere(m) : tripPhase(m)),
    alert: turnedWarn(m),
    crew: pipsRow(m.squad, (id) => facePip(id, [])),
    facts: [
      [label, time, [tripLink(m)], reserve && `Запас хода ${reserve}`],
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
  const span = m.away ? m.left : m.total;
  const reserve = tripReserve(m);
  const kept = (m.field?.kept ?? [])
    .map(([i, n]) => `${itemLabel(i)} ${n}`)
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
      span,
      notes: [tripLink(m)],
      tip: [
        m.away ? `вернутся через ${span}` : `займёт ${span}`,
        reserve && `запас хода ${reserve}`,
      ]
        .filter(Boolean)
        .join(" · "),
      take: m,
      lootShare: lootShare(m),
      lootTip: kept && `Уже собрали: ${kept}`,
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
  if (def.rescue) {
    return { loot: captives.map(esc).join(", "), gather: "" };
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
  // Место с запасом (§12.546) — полная порция следующего выхода из ядра; у
  // идущей вылазки она уже своя (`counts`).
  const depleting = (def.yields ?? []).length || (def.floor ?? []).length;
  const reserve = raids[i]?.reserve;
  const named = reserve && !sent ? reserve.portion : counts;
  // Логово идущей вылазки (§12.552) — по его ступени, её знает ядро.
  const all =
    depleting || reserve || (def.hunts && sent)
      ? (named ?? [])
          .filter(([, n]) => !reserve || n > 0)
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
  const loot = costChips(new Map(plain.map(([id, n]) => [id, cut(n)])), true);
  // Образцы — своей строкой (§12.264): ради них заказы и ходят в поле с
  // прибором, и в общей добыче фишка терялась среди лома. Недобор — долей
  // сбора при числе (§12.267; считает ядро, `gathers`).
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
  if (def.patron && standing)
    moves.push(`${esc(factionName(def.patron))} +${standing}`);
  if (def.against && standing)
    moves.push(`${esc(factionName(def.against))} −${standing}`);
  return [
    "Репутация",
    moves.join(" · ") || "никого не заденет",
    [],
    fame > 0 ? `Известность +${fame}` : "",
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
//   `blank` — прогноза нет: идти некому или отряд занят;
//   `share`, `failed`, `force`, `danger`, `base`, `guide` — чем кончится и отчего;
//   `span`, `notes`, `tip` — срок, отчего он такой и разложение;
//   `stay` — сколько простоят на месте;
//   `roadToll` — бодрость за дорогу; нет — цена решения уже принята;
//   `take`, `lootShare`, `lootTip`, `sent` — добыча (`missionLoot`);
//   `standing`, `fame` — уже долей исхода.
// `rest` — чем карточки и правда различаются: состав, кнопка, предупреждения.
function taskCard(t, rest) {
  const { def, blank } = t;
  const got = def ? missionLoot(t) : null;
  return cardHtml({
    title: def ? orderTitle(t) : t.title,
    // Своих возвращают целиком: доли у спасения нет (§12.40).
    verdict:
      def && !blank
        ? verdictHtml(t.failed, def.rescue && !t.failed ? 100 : t.share)
        : "",
    facts: [
      def && strengthFact(t),
      t.span != null && ["Срок", hoursText(t.span), t.notes, t.tip],
      stayFact(t.stay),
      ...(t.roadToll != null
        ? costFacts(def ?? {}, blank ? null : t.share, t.roadToll)
        : []),
      ...(def
        ? [
            ["Добыча", got.loot, [], t.lootTip],
            ["Образцы", got.gather],
            sidesFact(def, t.standing, t.fame),
          ]
        : []),
    ],
    ...rest,
  });
}

// Справка о заказе — щелчком по названию: знака «i» в карточке нет (§12.556).
function orderTitle({ def, spot }) {
  const lair = def.hunts ? lairAt(spot) : null;
  const name =
    esc(def.label || def.id || "Вылазка") +
    (lair ? `: ${esc(lairLabel(lair).toLowerCase())}` : "");
  return wikiMark(`raid:${def.id ?? ""}`, "", name) || name;
}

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
  const cell = def.hunts ? null : cellOf(spot);
  if (cell) row[2] = `${cell.root ? "корень" : "край"} очага, ступень ${cell.stage}`;
  if (forceTip) row[3] = forceTip;
  return row;
}

// Карточка заказа (§12.556): название, вердикт, кто пойдёт и чем это
// обернётся. Прогноз — только из ядра (инвариант 14), чего не хватает — на
// самой кнопке, подробности — в подсказках.
function raidCard(i, node) {
  const aimAt = pickedTarget(i);
  const def = rankedDef(i, aimAt);
  const g = raidGate(i, node);
  // Отряд в деле (§12.508, §12.596): прогноз — от его гекса и по тем, кто идёт.
  const fm = fieldOfNode(node);
  const plan = fm ? fieldPlan(fm, i) : null;
  const cast = plan?.cast ?? null;
  const empty = !cast && g.paws === 0;
  // Прогноз зачистки и логова — по выбранному гексу (§12.495).
  const aim = g.cleans ? aimAt : null;
  const hit =
    aim == null
      ? null
      : (node.aims ?? []).find((a) => a.def === i && a.spot === aim);
  const from = cast ?? hit;
  const share = from ? from.share : g.share;
  const failed = from ? from.failed : g.failed;
  const danger = from ? from.danger : g.danger;
  // Отряд в деле и приказов не слушает — прогноза по нему нет (§12.182).
  const quiet = g.busy && !cast;
  const blank = empty || quiet;

  const force = cast ? cast.force : (node.powers?.[i] ?? node.force ?? 0);
  const next = node.powers_next?.[i] ?? force;

  // Срок: число крупно, отчего он такой — мелко, разложение — в подсказке.
  const terms = !blank && !from && node.roads?.[i] != null;
  const roadRaw = raids[i]?.road ?? def.travel ?? 0;
  const roadN = from ? from.road : terms ? node.roads[i] : roadRaw;
  const work = from ? from.work : terms ? node.works[i] : (def.work ?? 0);
  const plain = cast
    ? cast.road + cast.work
    : hit && !blank
      ? hit.span
      : blank
        ? (hit?.slow ?? raids[i]?.span_slow ?? g.span)
        : g.span;
  const linked =
    !blank &&
    !from &&
    node.operator_boost > 0 &&
    node.linked_spans?.[i] != null &&
    node.linked_spans[i] !== node.spans[i];
  const span = linked ? node.linked_spans[i] : plain;
  const link = cast || blank || def.nearby || linked ? "" : linkSourceOf(node);
  const notes = [
    terms && roadN < roadRaw ? trailsNote(node.trails) : "",
    linked ? linkNote(node.operator_boost, node.operator) : esc(link),
    terms && work > (def.work ?? 0)
      ? `работа +${Math.round((100 * (work - def.work)) / Math.max(1, def.work))} %: приборы`
      : "",
  ];
  const roadToll = from
    ? from.road_toll
    : (!blank && node.road_tolls?.[i]) || raids[i]?.road_toll || 0;
  // Что принесут: снаружи — по тем, кто снаружи, дома — по группе. Набор один
  // (`missions::order_take`).
  const take = blank
    ? null
    : (cast ?? {
        loot: node.loots?.[i],
        fame: node.fames?.[i],
        gather: node.gathers?.[i],
        samples: node.samples_for?.[i] ?? node.samples,
      });
  // Репутацию и известность режет та же доля, что добычу (§12.43, §12.547).
  const part = (n) => (blank ? n : Math.trunc((n * share) / 100));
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
        : empty && !g.reason
          ? "никто не выбран"
          : g.reason || (g.busy ? "отряд занят" : "нельзя");
  const [ax, ay] = fm ? [fm.x, fm.y] : [node.x, node.y];
  const cls = fm ? "field-order" : node.nearby ? "nearby-go" : "raid-go";
  const go = g.distrust
    ? cardStop(capital(g.reason ?? why))
    : sendButton({
        why,
        long: fm || blocked ? why : g.title || why,
        label: `Отправить: ${goersName(node)}`,
        shorts: fm && !blocked ? fieldShortText(plan.short) : "",
        sleeps: fm ? [] : g.sleeps,
        cls,
        data: { key: `go${i}@${ax},${ay}`, def: i, site: aim, x: ax, y: ay },
      });
  // Правило автовылазки (§12.67) — на весь собранный отряд (§12.525).
  const auto =
    fm || autoGateHint("raids") || node.loose || !(node.crew ?? []).length
      ? ""
      : `<button class="tool raid-icon raid-auto"` +
        ` data-key="auto${i}@${ax},${ay}" data-def="${i}" data-x="${ax}" data-y="${ay}"` +
        ` data-tip="Повторять этим отрядом: ходят сами, как только все готовы${def.nearby ? "" : ", и стол держат за собой"}">↻</button>`;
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
      base: def.hunts || !hit ? (def.danger ?? 0) : danger,
      guide: cast ? fm.guide : g.guide,
      forceTip:
        !blank && !from && next !== force
          ? `Наденут приписанное — станет ${next}`
          : "",
      span,
      notes,
      tip:
        `${span}: дорога ${roadN}` +
        (work > 0 ? `, работа ${work}` : "") +
        (cast ? ` · домой ещё ${cast.back}` : ""),
      roadToll,
      take,
      lootTip: lootTip(def, i, node, !blank && !from),
      standing: part(def.standing ?? 0),
      // У названной с базы цели известность — её ступени, а не слабейшей.
      fame: part((hit && !cast ? null : take?.fame) ?? def.fame ?? 0),
    },
    {
      ...(empty && !quiet ? NOBODY : {}),
      crew: crewHtml(def, i, node, g, !!cast && fm.away),
      warns:
        (blank || fm?.away
          ? ""
          : drainWarns(node.crew?.length ? node.crew : node.ready)) +
        cardWarn(lost && `Закроет найм: ${lost}`),
      price: fm && ready ? quitWarn(fm) : "",
      act: go + auto,
    },
  );
}
