// Испытание: отсчёт в шапке и экран итога (§12.465).

import { finaleEl } from "../panels/finale.js";
import { lastSnap, meta } from "../state.js";
import { dayOf, days } from "../labels.js";
import { goalDef, goalPartLabel } from "../panels/goals.js";
import { liveTitle } from "../ui/livetip.js";
import { play } from "../sound.js";
import { esc } from "../ui/text.js";
import { pickSaveFile, showMainMenu, startGame } from "./menu.js";

const countdownEl = document.getElementById("countdown");

/// Закрыть модал финала. Итог испытания, отложенный финалом (`challengeDue`),
/// встаёт следом: два итога в один кадр не помещаются (§12.465).
function closeFinale() {
  finaleEl.hidden = true;
  delete finaleEl.dataset.hold;
  if (challengeDue && lastSnap) {
    const due = challengeDue;
    challengeDue = null;
    showChallengeEnd(due);
  }
}

/// Состояние испытания в прошлом кадре: `null` — у мира ещё не было кадра
/// (базовая линия, как у `goalsDoneSeen`), иначе `live` · `won` · `lost` ·
/// `none` (испытания нет). Итог встаёт только на **переходе** из `live`:
/// загрузка уже завершённого месяца его не повторяет.
export let challengeSeen = null;

/// Итог, отложенный финалом партии: оба в один кадр не помещаются, и финал
/// старше. Встаёт, когда финал закроют (`closeFinale`).
export let challengeDue = null;

/// Цель испытания в этом кадре: первая цель со сроком. В свободной игре ядро
/// таких не отдаёт вовсе.
export function challengeGoal(snap) {
  if (snap?.mode !== "challenge") return null;
  return (snap.goals ?? []).find((g) => g.before > 0) ?? null;
}

/// ⚠️ **Испытание временно убрано из меню** (§12.575): 100 репутации у обеих
/// сторон за месяц не набрать. Ядро и рулсет не тронуты — начатое испытание
/// доигрывается с отсчётом и итогом. Вернуть — `HIDE_CHALLENGE = false`.
const HIDE_CHALLENGE = true;

/// Цель испытания по палитре — для пункта меню, когда мира ещё нет. `null` —
/// испытания в меню нет.
export function challengeDef() {
  if (HIDE_CHALLENGE) return null;
  return (meta?.goals ?? []).find((g) => g.before > 0) ?? null;
}

function challengeState(g) {
  if (!g) return "none";
  if (g.done) return "won";
  if (g.expired) return "lost";
  return "live";
}

/// Отсчёт в шапке: «осталось N дней», за неделю — жёлтый, в последние сутки —
/// красный. Виден, только пока месяц идёт: после итога шапка говорит обычным
/// «день N», он и так стоит рядом.
export function syncCountdown(snap) {
  const g = challengeGoal(snap);
  const len = meta?.day ?? 0;
  const live = challengeState(g) === "live";
  if (countdownEl.hidden === live) countdownEl.hidden = !live;
  if (!live) return;
  // `before` — последний тик, на котором цель ещё берётся. Дни округляем
  // вверх: «осталось 0 дней» при живом сроке читалось бы концом, а на нулевом
  // тике месяц обязан читаться тридцатью днями, а не тридцатью одним.
  const left = g.before - snap.tick;
  const n = len > 0 ? Math.max(1, Math.ceil(left / len)) : left;
  const text = len > 0 ? `осталось ${days(n)}` : `осталось ${left}`;
  if (countdownEl.textContent !== text) countdownEl.textContent = text;
  const alarm = len > 0 && left < len;
  const warn = !alarm && len > 0 && left < 7 * len;
  countdownEl.classList.toggle("alarm", alarm);
  countdownEl.classList.toggle("warn", warn);
  const def = goalDef(g.def);
  liveTitle(
    countdownEl,
    `Испытание «${def.label || def.id}»: ${def.hint || ""}`,
  );
}

/// Итог испытания — на переходе из «месяц идёт» в «собрано» или «истёк».
export function noteChallenge(snap) {
  const g = challengeGoal(snap);
  const now = challengeState(g);
  const was = challengeSeen;
  challengeSeen = now;
  if (was !== "live" || now === "live" || now === "none") return;
  // Финал партии старше и забирает узел (§12.159): итог встанет следом.
  if (!finaleEl.hidden) {
    challengeDue = g;
    return;
  }
  showChallengeEnd(g);
}

/// Экран итога: один на оба исхода, и путей дальше у него четыре —
/// «Продолжить», «Начать сначала», «Загрузить сохранение», «В главное меню».
/// Промах по сроку не кончает партию (§12.158): «Продолжить» оставляет мир
/// целым, и отсчёт уступает обычному дню.
function showChallengeEnd(g) {
  const def = goalDef(g.def);
  const parts = def.parts ?? [];
  const won = g.done;
  play(won ? "victory" : "goal");
  const lines = parts
    .map((part, i) => {
      let right;
      if (won) {
        const at = g.parts?.[i];
        right = at !== undefined && dayOf(at) ? `день ${dayOf(at)}` : "✓";
      } else {
        // Чего и сколько не хватило — поусловно, тем же счётом, что и
        // узкое место в панели (`GoalSnap::steps`).
        const [have, need] = g.steps?.[i] ?? [0, 0];
        right =
          have >= need
            ? "✓"
            : `<b class="short">${Math.max(0, have)} / ${need}</b>`;
        return `<div class="cat-row"><span>${esc(goalPartLabel(part))}</span>${right}</div>`;
      }
      return `<div class="cat-row"><span>${esc(goalPartLabel(part))}</span><b>${right}</b></div>`;
    })
    .join("");
  const title = won ? esc(def.label || def.id) : "Месяц истёк";
  const sub = won
    ? `уложились за ${days(dayOf(g.at) || 1)}`
    : `«${esc(def.label || def.id)}» не собран — вот чего не хватило`;
  finaleEl.innerHTML =
    `<div class="finale-box"><div class="finale-title">${title}</div>` +
    `<div class="cat-sub">${sub}</div>` +
    `<div class="finale-list">${lines}</div>` +
    (won
      ? ""
      : `<div class="cat-sub">партия цела: можно играть дальше без срока</div>`) +
    `<div class="finale-actions">` +
    `<button class="finale-close" data-end="go">Продолжить</button>` +
    `<button class="finale-close minor" data-end="again">Начать сначала</button>` +
    `<button class="finale-close minor" data-end="load">Загрузить сохранение</button>` +
    `<button class="finale-close minor" data-end="menu">В главное меню</button>` +
    `</div></div>`;
  finaleEl.dataset.hold = "1";
  finaleEl.hidden = false;
  // Паузу ставит общий `syncModalPause`, как у любого модала.
}

function endChoice(act) {
  if (act === "go") {
    closeFinale();
  } else if (act === "again") {
    // Выбор на итоге и есть согласие: спрашивать второй раз незачем.
    closeFinale();
    startGame("challenge");
  } else if (act === "load") {
    // Итог стоит, пока снимок не загрузится: отменённый выбор файла
    // возвращает к тем же четырём путям. Закроет его `ready` нового мира.
    pickSaveFile();
  } else if (act === "menu") {
    closeFinale();
    showMainMenu();
  }
}

export function setChallengeSeen(v) {
  challengeSeen = v;
}

export function setChallengeDue(v) {
  challengeDue = v;
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initChallenge() {
  // Модал живёт вне потока панелей и не перерисовывается каждым кадром, поэтому
  // обычный `click` тут уместен — узел под курсором не сменится (ср. §12.55).
  finaleEl.addEventListener("click", (e) => {
    const act = e.target.closest("[data-end]")?.dataset.end;
    if (act) {
      endChoice(act);
      return;
    }
    // Итог испытания держит экран до выбора (§12.465): клик мимо коробки — не
    // ответ на «что дальше».
    if (finaleEl.dataset.hold) return;
    if (!e.target.closest(".finale-close") && e.target !== finaleEl) return;
    closeFinale();
  });
}
