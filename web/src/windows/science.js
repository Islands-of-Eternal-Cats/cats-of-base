// Окно «Наука».

import { AUTO_LABEL, itemKnownName, itemLabel, skillLabel } from "../labels.js";
import { lastSnap, meta } from "../state.js";
import { liveTitle } from "../ui/livetip.js";
import { payHint } from "../market.js";
import { esc } from "../ui/text.js";
import { mkRegistryHeads, orderNewFirst, setEmptyLine } from "./registry.js";
import { closeOtherWindows } from "./manager.js";
import { readNews } from "../news.js";
import { pairsIn } from "../recipes.js";
import { mkTool } from "../ui/dom.js";
import { costChips } from "../ui/glyph.js";
import { mkWindow } from "../ui/window.js";
import { wikiMark } from "../ui/wikimark.js";
import { sendAction } from "../command.js";
import { aimRaid } from "../hq/aim.js";
import { openRaidWindow } from "../hq/window.js";

// Реестры-окна (§12.118): «Наука» и «Найм» — списки, из которых выбирают одно
// из многих, и в колонке тулбара они не помещались.
const sciWinEl = document.getElementById("sciwin");

const topicButtons = []; // кнопки тем — гасим по технологиям, складу и допуску

// Панель тем. Исследование идёт молча в дальней комнате, и без панели видно
// только кота, который зачем-то стоит в лаборатории (§12.26).
//
// С §12.132 тем идёт столько, сколько лабораторий, — и панель рисует их все.
// Пультом она при этом остаётся, в отличие от сводки заказов (§12.96): каждая
// строка названа своим именем, и «Отменить» у неё законна — игрок целится в
// «Быт колонии», а не в третью строку сверху.
// Доля и состояние идущей темы — **одни на панель и на окно «Наука»**: две
// копии одной строки однажды назовут одну тему по-разному.
export function topicPct(r) {
  return r.total > 0 ? Math.round((r.progress / r.total) * 100) : 0;
}

// Ждёт образец — это не «ждёт исполнителя» (§12.133): первое чинится
// вылазкой, второе временем, и путать их нельзя. Что именно везут, ядро
// называет предметом (`owed`), а не «нужен образец» вообще (§12.53).
export function topicState(r) {
  const owed = r.owed ?? [];
  return owed.length
    ? `ждёт образец: ${owed.map((n) => itemLabel(n.item)).join(", ")}`
    : r.unit || "ждёт исполнителя";
}

// Чего ждёт тема из `mastered` (§12.259): «Наука 3-го уровня» — навык и
// ступень словом. Набор приезжает `Map`, как цена (см. `costChips`).
function masteryHint(need) {
  const parts = [];
  for (const [id, lvl] of need ?? new Map())
    parts.push(`«${skillLabel(id)}» ${lvl}-го уровня — хоть раз на базе`);
  return parts.join(", ");
}

// То же требование в творительном падеже для строки витрины:
// «Нужен кот, у которого „Наука“ 3-го уровня».
function masteryNeed(need) {
  const parts = [];
  for (const [id, lvl] of need ?? new Map())
    parts.push(`«${skillLabel(id)}» ${lvl}-го уровня`);
  return parts.join(" и ");
}

// Кнопка живая, только когда выделено ровно столько котов, сколько уходит:
// ядро неполную заявку отклоняет молча (§12.23), а молчащая кнопка читается
// как сломанная. Заодно подсказка объясняет, чего не хватает.
// Доступность темы считает ядро (технологии, склад, допуск, лаборатория), здесь
// только показываем — и объясняем, чего не хватает: молчащая кнопка читается как
// сломанная, а закрытая цель, наоборот, тянет (§4.4).
export function syncTopicButtons(list) {
  const known = lastSnap?.techs ?? [];
  topicButtons.forEach((b, i) => {
    const t = (list ?? [])[i];
    if (!t) return;
    // Технологии не забываются (§12.18), значит изученная тема — это уже не решение (§12.94).
    // Прячем её, как и тему, запертую другими технологиями: список
    // показывает то, за что можно взяться сейчас. Остальные причины отказа
    // (склад, допуск, лаборатория) кнопку не прячут — они про «пока нечем»,
    // а не про «пока нельзя выбрать».
    // **Закрытая тема про артефакт со склада показывается** (§12.137). Реестр,
    // в отличие от палитры (§12.126), законно показывает то, что существует, но
    // пока недоступно: палитра — инструмент, а окно «Наука» — витрина, и
    // закрытая цель тянет, тогда как закрытый инструмент только мешает.
    //
    // Ворота узкие: только тема **с образцом**, который база видела. Проверка
    // непустого `specimen` обязательна: `sighted` у темы без образца — `true`
    // (пустой список проходит `all`), и без неё в витрину уезжают все закрытые
    // темы разом, включая автоправила, которые не про вещь в руках вовсе.
    // Вторая витрина (§12.259) — тема, ждущая **учёного**: до неё игрок
    // дорастает сам (растит «Науку»), значит строка отвечает на «зачем растить
    // дальше», а не требует невиданной вещи, как у §12.143.
    const unmastered = !t.known && t.unlocked && !t.mastered;
    const teasing =
      (!t.known &&
        !t.unlocked &&
        (t.specimen ?? []).length > 0 &&
        !!t.sighted) ||
      unmastered;
    // **Тема, ждущая находки, не показывается вовсе** (§12.143). Витрина
    // §12.137 сюда не распространяется, и граница между ними ровно в том, что
    // игрок уже держал в руках: там артефакт лежит на складе и вопрос «что с
    // ним делать» у игрока уже возник — строка на него отвечает. Здесь вещи не
    // было никогда, и строка про «Образец» была бы первым и единственным
    // местом, где игра это слово произносит, — то есть тем же требованием
    // несуществующего, ради снятия которого §12.143 и затевалась, только
    // вежливо сформулированным.
    const awaiting =
      !t.known && t.unlocked && (t.specimen ?? []).length > 0 && !t.sighted;
    b.hidden = !!t.known || awaiting || (!t.unlocked && !teasing);
    b.classList.toggle("locked", teasing);
    for (const el of b._details ?? []) el.hidden = teasing;
    if (b._locked) {
      b._locked.hidden = !teasing;
      // Две витрины — две причины (§12.137, §12.259): у вскрытия это
      // непонятый артефакт, у темы, ждущей учёного, — сам учёный, и его
      // называем прямо: до него игрок дорастает сам. Пишем на изменении (§12.84).
      const why = unmastered
        ? `Нужен кот, у которого ${masteryNeed((meta.research ?? [])[i]?.mastered)} — ` +
          "такого на базе ещё не было"
        : "Артефакт со склада. Что с ним делать, база пока не понимает — " +
          "нужна наука, до которой ещё не доросли";
      if (b._locked._text !== why) {
        b._locked._text = why;
        b._locked.textContent = why;
      }
    }
    // «Открывает:» — живая строка (см. `opensAfter`): она называет только то,
    // что станет доступно **сразу** после этой темы, а список известных
    // технологий растёт по ходу партии. Пишем **только на изменении**: узел
    // живёт внутри кнопки, и безусловная перезапись каждые 16 мс убила бы клик
    // между `mousedown` и `mouseup` (§12.84).
    if (b._opens) {
      const opens = teasing
        ? ""
        : opensOf((meta.research ?? [])[i] ?? {}, known);
      const text = opens ? `Открывает: ${opens}` : "";
      if (b._opens._text !== text) {
        b._opens._text = text;
        b._opens.textContent = text;
      }
      b._opens.hidden = !text;
    }
    // Идущая тема (§12.132): доля, исполнитель и «Отменить» — теми же словами,
    // что панель тем. Пишем только на изменении (§12.84).
    const run = t.busy
      ? (lastSnap?.research ?? []).find((r) => r.def === i)
      : null;
    b.classList.toggle("running", !!run);
    if (b._run) {
      b._run.box.hidden = !run;
      if (run) {
        const pct = `${topicPct(run)}%`;
        const state = topicState(run);
        if (b._run.pct.textContent !== pct) {
          b._run.pct.textContent = pct;
          b._run.bar.style.width = pct;
        }
        if (b._run.state.textContent !== state)
          b._run.state.textContent = state;
      }
    }
    const ready =
      !t.known &&
      t.unlocked &&
      !t.busy &&
      t.sighted &&
      t.mastered &&
      t.stocked &&
      t.affordable &&
      t.staffed &&
      t.lab_free;
    // Классом, а не `disabled`, — см. `syncRecruitButtons` выше: иначе причина
    // из `title` («Нужен кот с „Наукой“ 1 уровня») не видна ни разу.
    b.classList.toggle("off", !ready);
    b.classList.toggle("on", ready);
    liveTitle(
      b,
      t.known
        ? "Уже изучено"
        : unmastered
          ? `Нужен учёный: ${masteryHint((meta.research ?? [])[i]?.mastered)}`
          : teasing
            ? // Причина названа классом блокера, а не конкретной темой-предком:
              // «когда-нибудь ты это поймёшь» — обещание, а перечень требований
              // превратил бы витрину в чек-лист (§12.137).
              "Наука до этого ещё не доросла"
            : !t.unlocked
              ? "Нужны предыдущие технологии"
              : t.busy
                ? "Эта тема уже изучается"
                : !t.sighted
                  ? // Первые из двух ворот вскрытия (§12.133) — «видели»: пока
                    // предмет не попадался, вскрывать нечего вовсе.
                    `Нужен образец: «${(t.specimen ?? []).map(itemLabel).join(", ")}» ` +
                    `ещё не попадал на базу`
                  : !t.stocked
                    ? // Вторые (§12.139) — склад: образец везут со складской кучи,
                      // и надетое по котам ею не станет. Слово **дословно то же**,
                      // что у платы ниже, и считает его тот же `payHint`: игрок
                      // видит «Комбинезон ×4» в шапке, и ответить ему надо не
                      // «нет», а «на складе 0 из 1, ещё столько-то валяется» —
                      // то есть числом и следующим шагом. Два отказа про склад,
                      // звучащие по-разному, читались бы как две разные механики.
                      `На складе нет образцов: ${payHint((meta.research ?? [])[i]?.specimen)}`
                    : !t.lab
                      ? "Нет лаборатории"
                      : !t.lab_free
                        ? // «Нет лаборатории» чинится стройкой, «все заняты» —
                          // окончанием чужой темы. Два разных решения (§12.124).
                          "Все лаборатории заняты"
                        : !t.staffed
                          ? `Нужен кот с «Наукой» ${b.dataset.level} уровня`
                          : !t.affordable
                            ? `На складе нет образцов: ${payHint((meta.research ?? [])[i]?.cost)}`
                            : "Взяться за тему",
    );
  });
}

export function syncSciWindow() {
  if (!sciWinOpen || !sciHeads) return;
  // Лаборатория — свойство базы, а не темы, поэтому `lab` у всех тем один;
  // строка стоит, пока её нет и есть что изучать, — не глядя на ворота тем.
  const allTopics = lastSnap?.topics ?? [];
  const noLab =
    allTopics.some((t) => !t.known) && !allTopics.some((t) => t.lab);
  // Вторая причина той же строкой (§12.263): тема ждёт образца, а привезёт его
  // вылазка. Какая — считает ядро (`TopicSnap::bring`); строка кликабельна и
  // ведёт в штаб на участок заказа — дословно клик по новости о заказе.
  const bring = noLab
    ? undefined
    : allTopics.find((t) => t.bring != null)?.bring;
  sciWarnEl.hidden = !noLab && bring == null;
  sciWarnEl.dataset.raid = bring ?? "";
  if (noLab || bring != null) {
    // Ссылка — только имя вылазки: кликается дело, а не вся причина.
    const why = noLab
      ? esc("Темы изучают в лаборатории — лаборатории на базе нет")
      : "Понимать вещество база начнёт с образцов — их приносит вылазка " +
        `<span class="warn-link">«${esc((meta.missions ?? [])[bring]?.label ?? "?")}»</span>`;
    if (sciWarnEl.innerHTML !== why) sciWarnEl.innerHTML = why;
  }
  orderNewFirst(sciList, topicButtons, "topic", sciHeads);
  // **Пустой список обязан назвать, чего ждать** (§12.151). До сих пор он знал
  // одну причину — «всё изучено», — потому что второй не бывало: дверь с пустым
  // списком просто пряталась. Теперь она пускает, и на старте партии сюда
  // попадают ровно в тот момент, когда изучено **ничего**, — сказать «все темы
  // изучены» там значило бы соврать в самом первом окне, которое игрок открыл.
  const topics = lastSnap?.topics ?? [];
  const done = topics.length > 0 && topics.every((t) => t.known);
  setEmptyLine(
    sciHeads,
    topicButtons,
    done
      ? "Все темы изучены"
      : "Пока не за что взяться: темы открываются находками — сходите на вылазку",
  );
}

// Тема — разметка работы, как чертёж: кота не выбираем (§12.26). Цена теми же
// фишками, что у тайлов и найма: образцы — обычный предмет.
//
// Разделом тулбара это быть перестало: двадцать пять тем в колонке шириной
// 190px нечитаемы физически, а у темы есть что показать — цена образцами,
// допуск по «Науке», нужна ли лаборатория. Прецедент тот же, что у §12.105:
// раздел «Производство» ушёл целиком, и клетка станка не онемела.
export let sciWinOpen = false;

let sciList = null;

let sciHeads = null;

let sciWarnEl = null;

export function openSciWindow() {
  if (sciWinOpen) return;
  closeOtherWindows("sci");
  sciWinOpen = true;
  buildSciWindow();
  syncTopicButtons(lastSnap?.topics);
  syncSciWindow();
  sciWinEl.hidden = false;
  // Гасим метку **при закрытии**, а не сейчас: пока окно открыто, группа
  // «Только что открылись» и есть весь ответ на «что нового», и стереть её в
  // тот же миг, когда игрок на неё посмотрел, значило бы не показать ничего.
}

export function closeSciWindow() {
  if (!sciWinOpen) return;
  readNews("topic");
  sciWinOpen = false;
  sciHeads = null;
  sciWarnEl = null;
  topicButtons.length = 0;
  sciWinEl.hidden = true;
  sciWinEl.innerHTML = "";
}

// Что тема открывает — **строкой в самой теме** (§12.126). Пока закрытые тайлы
// стояли в палитре погашенными, на вопрос «ради чего это учить» отвечала она:
// игрок видел стеллаж и подпись «Откроет тема „…“». Спрятав их, ответ надо
// вернуть — и место у него ровно одно: строка темы, там же, где принимается
// решение взяться. Иначе выбор темы становится покупкой кота в мешке.
//
// Считается **перекличкой палитр**, а не вторым списком в рулсете: ворота уже
// записаны у самих вещей (`tech` у тайла, `requires` у рецепта, предмета и
// темы, `auto_gates` у правил), и отдельное поле «что я открываю» разошлось бы
// с ними на первой же правке контента. Инварианта 14 это не касается: здесь не
// исход, а имена — ядро о них ничего не решает.
// Что тема **даёт на руки** (§12.133) — отдельной строкой, а не группой внутри
// «Открывает:»: у вскрытия это и есть главный ответ на «ради чего», а
// открывать оно может и вовсе ничего. Слепив их, получаем «Открывает: даёт
// Ткань ×2» — фразу, которую никто не писал.
function givesOf(topic) {
  return pairsIn(topic.gives)
    .map(([gid, n]) => {
      const idx = (meta.items ?? []).findIndex((it) => it.id === gid);
      return `${itemKnownName(idx)} ×${n}`;
    })
    .join(", ");
}

// Строка «Открывает:» обещает то, что будет доступно **сразу после** этой темы,
// а не когда-нибудь потом: у рецепта, предмета и темы `requires` бывает
// несколько, и «Открывает: темы Автопроизводство» под «Автоматизацией», которой
// не хватает ещё и «Мастерской», — это обещание, которого изучение не выполнит.
// Поэтому запись показывается, только когда все её **остальные** требования уже
// изучены; изучили «Мастерскую» — «Автопроизводство» в строке появилось.
// Отсюда же и то, что строка пересчитывается кадром (`syncTopicButtons`), а не
// печётся раз при сборке окна: список известных технологий растёт по ходу партии.
function opensAfter(reqs, id, known) {
  return (reqs ?? []).every((r) => r === id || known.includes(r));
}

export function opensOf(topic, known = []) {
  const id = topic.id;
  // ⚠️ `auto_gates` везёт **ярлык** темы, а не её `id` (так его читает
  // `autoGateHint`), — сверяем с обоими: у тем без `label` они совпадают.
  const gateNames = [id, topic.label].filter(Boolean);
  const names = (xs, pick) =>
    (xs ?? []).filter(pick).map((x) => x.label || x.id);
  const groups = [
    // Объект со своей технологией (большая лаборатория, большая парта,
    // §12.287) в палитре клеткой не стоит, и без второго списка его тема
    // не обещала бы ничего.
    [
      "постройки",
      [
        ...names(meta.palette, (t) => t.tech === id),
        ...names(meta.structures, (d) => d.tech === id),
      ],
    ],
    // Заказ за технологией (§12.260): «Полевая методика» обещает вылазку
    // «Калибровка анализатора». Ворота у заказа одни — `tech`, — так что обещание
    // исполняется ровно по названной причине.
    ["вылазки", names(meta.missions, (m) => m.tech === id)],
    // Разбор — тот же рецепт (§12.114), и называется он входом, а не выходом.
    [
      "рецепты",
      names(
        meta.recipes,
        (r) =>
          (r.requires ?? []).includes(id) && opensAfter(r.requires, id, known),
      ),
    ],
    // С §12.131 `requires` у предмета значит не «носить», а «понимать»: такой
    // предмет до темы не идёт ни в одну цену и стоит на складе как «Ткань(?)».
    [
      "понимать",
      names(
        meta.items,
        (it) =>
          (it.requires ?? []).includes(id) &&
          opensAfter(it.requires, id, known),
      ),
    ],
    // Тема-вскрытие в этот список не идёт (§12.143): её ворот двое, и второе —
    // `sighted`, то есть появление образца на складе. Пообещать «открывает тему
    // „Свойства ткани“» значит назвать причиной изучение, тогда как строка эта
    // зажжётся сама, когда в мир приедет «Ткань(?)», — и наоборот, не зажжётся,
    // сколько ни учись. Обещание, которое игра не исполняет по названной
    // причине, хуже молчания (§12.53).
    [
      "темы",
      names(
        meta.research,
        (r) =>
          (r.requires ?? []).includes(id) &&
          // ⚠️ `specimen` тут приезжает **`Map`**, а не массивом: это `meta`,
          // а не снимок (в `TopicSnap` он список индексов). `.length` у `Map`
          // — `undefined`, то есть фильтр пропускал **все** темы-вскрытия
          // разом, и «Мастерская» палила «Вскрыть аптечку» ещё до того, как
          // база увидела первую аптечку. Идиома чтения наборов одна на проект
          // — `pairsIn` (§12.192).
          !pairsIn(r.specimen).length &&
          opensAfter(r.requires, id, known),
      ),
    ],
    [
      "правила",
      (meta.auto_gates ?? [])
        .filter((g) => gateNames.includes(g.tech))
        .map((g) => AUTO_LABEL[g.kind] ?? g.kind),
    ],
  ];

  return groups
    .filter(([, xs]) => xs.length)
    .map(([kind, xs]) => `${kind} ${xs.join(", ")}`)
    .join(" · ");
}

function buildSciWindow() {
  const { box, list } = mkWindow(
    sciWinEl,
    "Наука",
    () => closeSciWindow(),
    true,
  );
  sciList = list;
  sciHeads = mkRegistryHeads(list, true);
  // Пара к «Сейчас изучаются» справа — «Остальное» здесь назвало бы группу
  // по отношению к соседней, которой может и не быть.
  sciHeads.rest.textContent = "Доступны к изучению";
  // Две колонки: слева то, за что можно взяться, справа — что уже идёт.
  // Правая стоит всегда, пустая — со словом, иначе окно меняло бы ширину на
  // первой же теме.
  box.classList.add("sci");
  const cols = document.createElement("div");
  cols.className = "sci-cols";
  const col = document.createElement("div");
  col.className = "win-list sci-run";
  const head = document.createElement("div");
  head.className = "cat-sub crew-head";
  head.textContent = "Сейчас изучаются";
  const empty = document.createElement("div");
  empty.className = "cat-sub";
  empty.textContent = "Ничего не изучается — выберите тему слева";
  col.append(head, empty);
  // Красная строка над колонками — дословно «Найм»: без лаборатории тему не
  // изучить, и сказать это одной строкой заранее, а не отказом у каждой темы.
  sciWarnEl = document.createElement("div");
  sciWarnEl.className = "win-warn buy-warn";
  sciWarnEl.hidden = true;
  // Узел живёт всё окно и текст пишет только на изменении — `click` здесь
  // законен (граблей §12.84 нет).
  sciWarnEl.addEventListener("click", (e) => {
    const def = sciWarnEl.dataset.raid;
    if (def === "" || !e.target.closest(".warn-link")) return;
    openRaidWindow(null, null, null, () => aimRaid(Number(def)));
  });
  box.appendChild(sciWarnEl);
  box.appendChild(cols);
  cols.append(list, col);
  sciHeads.run = { col, head, empty };
  topicButtons.length = 0;
  (meta.research ?? []).forEach((r, i) => {
    const gives = givesOf(r);
    const b = mkTool(
      '<span class="topic-main">' +
        // Значок «i» живёт **внутри** кнопки темы: список окна — столбик
        // кнопок, и вынести его наружу значило бы перестроить вёрстку ради
        // сноски. Стоит он **первым в строке имени** (§12.218) — там же, где у
        // клетки, новости, кандидата, заказа и предмета. Отсюда и отсечка в
        // обработчике ниже (§12.204): клик по «i» всплывает до самой кнопки, и
        // без неё справочник запускал бы исследование.
        wikiMark(`topic:${r.id}`) +
        `<span class="sw sw-lab"></span><span>${esc(r.label || r.id)}</span>` +
        // Цена и образец идут одними и теми же фишками, и это не небрежность:
        // с точки зрения игрока оба отвечают на «что это стоит». Разницу —
        // «платят со склада» против «везут ногами» — называет отказ словом,
        // где она и решает (§12.133).
        // Обёртка ради §12.137: у закрытой темы цену гасят, а имя оставляют —
        // имя про артефакт, который у игрока уже в руках, и спойлером не
        // является.
        `<span class="topic-cost">${costChips(r.cost)}` +
        `${costChips(r.specimen)}</span></span>` +
        // Тема, за которой ничего не стоит, строки не получает: пустое
        // «Открывает:» читалось бы как «ничего не даёт» (§12.53).
        (gives ? `<span class="topic-opens">Даёт: ${esc(gives)}</span>` : "") +
        // Пустой узел — не «ничего не даёт»: список пересчитывается кадром, и
        // строка зажигается, как только остальные требования изучены.
        '<span class="topic-opens topic-opens-live" hidden></span>' +
        // Строка для темы, до которой база ещё не доросла (§12.137). Стоит
        // всегда, показывается только у закрытых: подробностей у них нет —
        // ни цены, ни «даёт», ни «открывает», — но **причина словом есть**,
        // иначе это молчащая кнопка (§12.53). Класс блокера назван, конкретная
        // тема-предок — нет: в этом и смысл.
        // Текст пишет кадр: у витрины две причины (§12.137, §12.259).
        '<span class="topic-locked" hidden></span>' +
        // Идущая тема — тем же, чем её показывает панель тем справа: доля,
        // кто за ней и «Отменить». Панель накрыта самим модалом (§12.101), и
        // без этого блока окно отвечало на идущую тему одним «уже изучается».
        // Узел стоит всегда и зажигается кадром — пересборка кнопки убила бы
        // клик (§12.84). «Отменить» — `span`, а не `button`: кнопка в кнопке
        // невалидна, и отсекает её обработчик ниже, как «i».
        '<span class="topic-run" hidden>' +
        '<span class="cat-row"><span>Изучено</span><b class="topic-pct"></b></span>' +
        '<span class="bar"><i class="topic-bar"></i></span>' +
        '<span class="topic-state"></span>' +
        '<span class="tool research-cancel topic-cancel">Отменить</span>' +
        "</span>",
      (e) => {
        if (e?.target?.closest(".wiki-mark")) return;
        if (e?.target?.closest(".topic-cancel")) {
          sendAction({ type: "cancelResearch", topic: i });
          return;
        }
        if (b.classList.contains("off")) return;
        sendAction({ type: "research", topic: i });
      },
    );
    b.classList.add("toggle", "topic");
    b.dataset.level = r.level ?? 0;
    // Узлы подробностей держим на кнопке: у закрытой темы они гасятся кадром,
    // а пересобирать её разметку нельзя — клик умрёт между `mousedown` и
    // `mouseup` (§12.84).
    b._details = [
      ...b.querySelectorAll(".topic-cost, .topic-opens:not(.topic-opens-live)"),
    ];
    b._locked = b.querySelector(".topic-locked");
    b._opens = b.querySelector(".topic-opens-live");
    b._run = {
      box: b.querySelector(".topic-run"),
      pct: b.querySelector(".topic-pct"),
      bar: b.querySelector(".topic-bar"),
      state: b.querySelector(".topic-state"),
    };
    liveTitle(
      b.querySelector(".topic-cancel"),
      "Отменить тему: образцы, которыми за неё заплатили, не вернутся",
    );
    topicButtons.push(b);
    list.appendChild(b);
  });
}
