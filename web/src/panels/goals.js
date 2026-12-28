// Панель целей партии (§12.58).

import { lastSnap, meta } from "../state.js";
import { showAchievement, showFinale } from "./finale.js";
import {
  dayOf,
  days,
  itemLabel,
  missionLabel,
  recipeLabel,
} from "../labels.js";
import { play } from "../sound.js";
import { orderChildren } from "../ui/dom.js";
import { showGoalToast } from "./toasts.js";
import { techLabel } from "../labels.js";

const goalsEl = document.getElementById("goals");

const goalsToggleEl = document.getElementById("goals-toggle");

// Панель по умолчанию свёрнута, а её состояние помнится **между партиями**, в
// `localStorage` рядом с прочитанными новостями: развёрнутость — это выбор
// игрока о своём экране, а не свойство мира, и новая партия его не отменяет
// (перезагрузка страницы — единственный способ продолжить, §12.45). Цель партии
// при этом не теряется: счёт на кнопке в шапке виден всегда, а взятая цель
// приходит уведомлением (§12.58) — то есть панель отвечает на «какие они», а не
// на «что сейчас случилось».
//
// Ни ярлыков, ни подписей в снапшоте нет — только индексы: тексты приезжают
// один раз в `meta.goals`, как рецепты и темы. Скрытой невзятой цели в снапшоте
// нет вовсе, и это решает **ядро**: прятать её здесь значило бы объявить её в
// devtools (§12.28).
export const GOALS_OPEN_KEY = "sp-goals-open";

export let goalsOpen = localStorage.getItem(GOALS_OPEN_KEY) === "1";

// Что было закрыто в прошлом кадре — множеством, а не счётчиком: по нему
// ловятся **оба** перехода, и полнота набора (финал), и каждая отдельная цель
// (уведомление). Два разных «что было в прошлом кадре» однажды разъехались бы.
//
// `null` — кадра **этого мира** ещё не было. Отсюда же и то, что своего флага
// «уже показано» ни у финала, ни у уведомлений нет: первый снапшот мира только
// засевает множество, перехода на нём не случается, и не всплывает ничего.
// Игрока не поздравляют повторно с тем, что он сделал вчера.
//
// Считать «первым кадром» первый кадр **страницы** оказалось мало: воркер
// поднимает новую партию сразу, а снимок приезжает следом (см. `ready`), и её
// пустыми целями засевался счёт — на фоне которого всё взятое в снимке
// выглядело только что сделанным. Поэтому сброс висит на `ready`: мир сменился —
// прошлого кадра нет.
export let goalsDoneSeen = null;

export function goalDef(def) {
  return (meta.goals ?? [])[def] ?? {};
}

// Каркас панели: узел на **каждую** цель палитры, включая скрытые (их строка
// стоит спрятанной, пока ядро о цели молчит). Строится один раз на мир, дальше
// только синхронизируется — идиома §12.118, та же, что у склада и штаба.
//
// Панель прокручиваемая (`max-height` в стилях), а `innerHTML` каждым кадром
// отматывает `scrollTop` в ноль и срывает захват полосы мышью. До §12.158 целей
// было семь и список почти помещался, поэтому расхождение с идиомой не резало;
// восьмая цель увела строку под сгиб, и добраться до неё стало нельзя.
export let goalsUi = null;

function buildGoalsPanel() {
  const defs = meta?.goals ?? [];
  goalsEl.innerHTML = "";
  const title = document.createElement("div");
  title.className = "cat-name";
  title.textContent = "Цели";
  goalsEl.appendChild(title);
  const extraHead = document.createElement("div");
  extraHead.className = "cat-sub goals-extra";
  extraHead.textContent = "сверх того";
  extraHead.hidden = true;
  goalsEl.appendChild(extraHead);

  const rows = defs.map((def, defIndex) => {
    const row = document.createElement("div");
    row.className = "row";
    row.hidden = true;
    row.innerHTML =
      '<div class="cat-row"><span class="goal-label"></span>' +
      '<b class="goal-meter"></b></div>' +
      '<div class="cat-sub goal-hint"></div>' +
      '<div class="cat-sub goal-when"></div>';
    row.querySelector(".goal-label").textContent = def.label || def.id || "?";
    row.querySelector(".goal-hint").textContent = def.hint || "";
    // Взятую ачивку можно открыть заново: даты по частям (§12.159) живут только
    // в поздравлении, а всплыть оно успевает один раз — и, случись в тот же
    // кадр финал, не всплывает вовсе. Слушатель вешается один раз вместе с
    // узлом: панель с §12.118 больше не пересобирается, так что делегирование
    // тут не нужно. У обычной цели рассказывать нечего — строка не кликается.
    if (def.optional) {
      row.classList.add("goal-openable");
      row.addEventListener("click", () => {
        const g = (lastSnap?.goals ?? []).find((x) => x.def === defIndex);
        if (g?.done) showAchievement(g);
      });
    }
    goalsEl.appendChild(row);
    return {
      row,
      meter: row.querySelector(".goal-meter"),
      hint: row.querySelector(".goal-hint"),
      when: row.querySelector(".goal-when"),
    };
  });
  goalsUi = { rows, title, extraHead };
}

// Срок словами и в днях, как у записки: «через 21600» не переводится в решение,
// а «через 6 дней» переводится. Считаем по номеру суток, а не делением остатка,
// — иначе срок в конце дня показывался бы «сегодня» до самого утра.
function goalDeadline(before, tick) {
  if (!dayOf(tick)) return `через ${before}`;
  const until = dayOf(before) - dayOf(tick);
  if (until <= 0) return "сегодня";
  if (until === 1) return "завтра";
  return `через ${days(until)}`;
}

export function renderGoalsPanel(goals, required, snap) {
  if (!goals?.length || !meta) {
    goalsToggleEl.hidden = true;
    goalsEl.hidden = true;
    return;
  }
  if (!goalsUi) buildGoalsPanel();
  goalsToggleEl.hidden = false;

  // В счёт идут только обязательные: взятая скрытая или необязательная раздула
  // бы знаменатель, и «8 / 7» игрок прочтёт как поломку. Статус приезжает
  // словом (§12.158) — трёх состояний двумя флагами в JS не различить.
  const done = goals.filter((g) => g.done && g.kind === "required").length;
  const count = `цели ${done}/${required}`;
  if (goalsToggleEl.textContent !== count) goalsToggleEl.textContent = count;
  goalsToggleEl.classList.toggle("done", done >= required);

  const sync = (g) => {
    const ui = goalsUi.rows[g.def];
    if (!ui) return null;
    ui.row.hidden = false;
    // «Прошедшая» строка — и взятая, и просроченная: обе уже ничем не двинутся.
    ui.row.classList.toggle("past", g.done || g.expired);
    if (g.done) {
      ui.meter.textContent = dayOf(g.at) ? `день ${dayOf(g.at)}` : "✓";
      ui.meter.classList.remove("warn");
      // Подсказка гаснет при взятии: она говорит, что надо сделать, а делать
      // уже нечего (§12.58).
      ui.hint.hidden = true;
      ui.when.hidden = true;
      return ui.row;
    }
    // Промах по сроку виден строкой, а не исчезновением цели (§12.158): ачивка
    // тем и вызов, что о промахе сказано вслух. Молча оставленный счётчик
    // читался бы поломкой — он больше не двинется, а почему, не сказано (§12.53).
    ui.hint.hidden = false;
    ui.meter.classList.toggle("warn", g.expired);
    if (g.expired) {
      ui.meter.textContent = "не успели";
      ui.when.hidden = true;
      return ui.row;
    }
    // Счётчик показываем только там, где есть что мерить: у двоичной цели
    // «0 / 1» — это шум, а не сведения.
    ui.meter.textContent = g.need > 1 ? `${g.have} / ${g.need}` : "";
    ui.when.hidden = !g.before;
    if (g.before) {
      ui.when.textContent = `срок: ${goalDeadline(g.before, snap.tick)}`;
    }
    return ui.row;
  };

  // Скрытая сюда попадает только взятой — невзятую ядро наружу не отдаёт вовсе.
  // Необязательная стоит с ней в одной группе и по той же причине: обе не про
  // финал, а «сверх того» — это ровно про то, что партию не держит.
  const shown = new Set();
  const open = [];
  const extra = [];
  for (const g of goals) {
    const row = sync(g);
    if (!row) continue;
    shown.add(g.def);
    (g.kind === "required" ? open : extra).push(row);
  }
  // Цель, пропавшая из снапшота, прячется, а не удаляется: её узел ещё
  // понадобится — так уходит скрытая, пока ядро о ней молчит.
  const rest = [];
  goalsUi.rows.forEach((ui, def) => {
    if (shown.has(def)) return;
    ui.row.hidden = true;
    rest.push(ui.row);
  });
  // Заголовка нет, пока нечего отделять: подпись над пустотой — это подпись к
  // ничему (§12.73). Порядок — перестановкой **узлов** (`orderChildren`), и в
  // список идут **все** дети, спрятанные в конце: сравнение длин в
  // `orderChildren` иначе не сойдётся никогда, и он пересобирал бы порядок
  // каждым кадром — ровно та работа, ради ухода от которой панель и переехала.
  goalsUi.extraHead.hidden = !extra.length;
  orderChildren(goalsEl, [
    goalsUi.title,
    ...open,
    goalsUi.extraHead,
    ...extra,
    ...rest,
  ]);

  // Оба перехода считаются по одному множеству — тому, что было в прошлом кадре.
  const doneNow = new Set(goals.filter((g) => g.done).map((g) => g.def));
  const first = goalsDoneSeen === null;
  // Мир, поднятый уже пройденным (обновление страницы, загрузка снимка), панель
  // тоже не разворачивает: перехода к полноте на первом кадре не случается —
  // значит, свернуть её финалу будет уже нечем.
  if (first && done >= required) goalsOpen = false;
  const fresh = first
    ? []
    : goals.filter((g) => g.done && !goalsDoneSeen.has(g.def));
  // Финал — по **переходу** к полноте, а не по факту полноты: иначе он всплывал
  // бы каждым кадром после закрытия.
  const finale = !first && goalsDoneSeen.size < required && done >= required;

  if (finale) {
    // Список целей своё отслужил: всё в нём закрыто, и финал уже перечислил это
    // разом. Сворачиваем панель — но кнопку оставляем, и открыть её обратно
    // никто не мешает.
    goalsOpen = false;
    showFinale(goals, snap);
  }
  // Уведомления **и о скрытых тоже**: взятая скрытая цель — это ровно тот момент,
  // ради которого её прятали, и промолчать о нём значит спрятать её насовсем.
  // А вот вместе с финалом их не показываем: модал уже перечисляет всё разом, и
  // семь всплывающих поверх него — это шум, а не сведения.
  //
  // У ачивки вместо тикера — **свой модал** (§12.159): у неё есть то, чего нет
  // ни у одной другой цели, — даты по каждой части, и в семисекундную плашку
  // они не помещаются. Тикер при этом не дублируется: одно событие — одно
  // сообщение. Финал старше и забирает узел себе, но взятая ачивка остаётся
  // кликабельной строкой, так что рассказ не теряется.
  // Цель со сроком — это испытание (§12.465): о ней говорит его итог
  // (`noteChallenge`), а не тикер и не поздравление ачивки.
  const plain = fresh.filter((g) => !g.before);
  const award = finale ? null : plain.find((g) => g.kind === "optional");
  if (!finale) plain.forEach((g) => g !== award && showGoalToast(g));
  if (award) {
    // Фанфара — только на взятии: повторное открытие строкой панели — это
    // перечитывание, а не победа (§12.255).
    play("victory");
    showAchievement(award);
  }

  goalsDoneSeen = doneNow;
  // В самом конце: до сюда `goalsOpen` мог свернуться и финалом, и первым кадром
  // уже пройденного мира.
  goalsEl.hidden = !goalsOpen;
}

// Условие связки словом (§12.159). Описание приезжает **разобранным ядром** —
// `meta.goals[def].parts` это сам словарь `GoalTest` с тегом и содержимым, — а
// вид только называет его на языке своих палитр. Собери он список сам из полей
// цели, и на первой же новой форме условия даты встали бы не напротив строк.
export function goalPartLabel(part) {
  const need = part?.need;
  switch (part?.kind) {
    case "Tile":
      return `${meta.palette?.[need[0]]?.label || "?"} ×${need[1]}`;
    // Наборы ядро раскладывает по одному элементу на условие: у лома и образцов
    // свои даты. Список тут всё равно перебираем — форма словаря общая.
    case "Stored":
      return need.map(([i, n]) => `${itemLabel(i)} ×${n}`).join(" · ");
    case "Standing":
      return need
        .map(([f, n]) => `${(meta.factions ?? [])[f]?.label || "—"}: ${n}`)
        .join(" · ");
    case "Tech":
      return techLabel(need);
    case "Cats":
      return `котов: ${need}`;
    case "Raid":
      return missionLabel(need);
    case "Craft":
      return recipeLabel(need);
    case "Earned":
      return `заработано ${need}¤`;
    case "Money":
      return `в казне ${need}¤`;
    default:
      return "?";
  }
}

export function setGoalsOpen(v) {
  goalsOpen = v;
}

export function setGoalsDoneSeen(v) {
  goalsDoneSeen = v;
}

export function setGoalsUi(v) {
  goalsUi = v;
}

/// Слушатели панели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initGoals() {
  goalsToggleEl.addEventListener("click", () => {
    goalsOpen = !goalsOpen;
    goalsEl.hidden = !goalsOpen;
    // Пишем только здесь: сворачивание финалом и первым кадром пройденного мира —
    // не решение игрока, и запоминать за него мы его не вправе.
    localStorage.setItem(GOALS_OPEN_KEY, goalsOpen ? "1" : "0");
  });
}
