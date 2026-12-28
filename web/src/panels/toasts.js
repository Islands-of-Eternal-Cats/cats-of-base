// Всплывающие уведомления: цель взята, навык вырос.

import { play } from "../sound.js";
import { goalDef } from "./goals.js";
import { meta } from "../state.js";
import { esc } from "../ui/text.js";

const toastsEl = document.getElementById("toasts");

// Живёт **в реальных секундах, а не в тиках**, и это главное в нём: на ×10 тик
// длится 16 мс, и отмеренное тиками уведомление мигнуло бы и пропало. Ядру
// wall-clock запрещён (§11: любой недетерминизм ломает и тесты, и модель
// времени), но здесь вид — ему часы мира не указ, и на паузе уведомление точно
// так же честно досчитает своё и уйдёт.
const TOAST_MS = 7000;

export function showGoalToast(goal) {
  play("goal");
  const def = goalDef(goal.def);
  showToast(
    goal.kind === "hidden" ? "скрытая цель" : "цель закрыта",
    def.label || def.id || "?",
  );
}

/// Рост навыка на ступень: уровень — единственное, что меняет скорость работы
/// (инвариант 9), а видно его было только в панели выбранного кота. Сравниваем
/// кадр с прошлым в виде — ядро уровень уже везёт, второго счёта ему не нужно.
/// Первый кадр мира — базовая линия (как `goalsDoneSeen`), иначе загрузка
/// партии выстрелила бы тостом за каждый навык каждого кота.
export let skillLevelsSeen = null;

export function noteSkillUps(snap) {
  const first = skillLevelsSeen === null;
  // Память дописывается, а не заменяется: кот, пропавший из кадра (за шлюзом),
  // вернётся к своей прошлой записи, и рост за вылазку не спишется в «найм».
  const now = skillLevelsSeen ?? new Map();
  for (const e of snap.entities) {
    if (!e.skills?.length) continue;
    const levels = e.skills.map((s) => s?.level ?? 0);
    const was = first ? null : now.get(e.id);
    now.set(e.id, levels);
    // Новичок без прошлой записи — не рост, а найм.
    if (!was) continue;
    levels.forEach((lv, i) => {
      if (lv <= (was[i] ?? 0)) return;
      const def = (meta.skills ?? [])[i];
      showToast(
        "навык вырос",
        `${e.id}: ${def?.label || def?.id || "?"} ${lv}`,
      );
    });
  }
  skillLevelsSeen = now;
}

export function showToast(kind, label) {
  const node = document.createElement("div");
  node.className = "toast";
  node.innerHTML =
    `<div class="toast-kind">${esc(kind)}</div>` +
    `<div class="toast-label">${esc(label)}</div>`;

  // Уходит либо само, либо по клику — но убирается **одним** путём: иначе клик
  // по уже угасающему уведомлению снимал бы его дважды.
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    node.classList.add("leaving");
    // Ждём конца перехода, а не таймером на ту же длительность: второй таймер
    // разъехался бы с CSS при первой же правке анимации.
    node.addEventListener("transitionend", () => node.remove(), { once: true });
  };
  const timer = setTimeout(close, TOAST_MS);
  node.addEventListener("click", close);

  toastsEl.appendChild(node);
  // Класс появления вешаем следующим кадром: навешанный сразу, он совпал бы с
  // вставкой узла, и браузер не увидел бы перехода — уведомление возникало бы
  // рывком.
  requestAnimationFrame(() => node.classList.add("shown"));
}

export function setSkillLevelsSeen(v) {
  skillLevelsSeen = v;
}
