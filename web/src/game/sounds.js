// Звуки событий мира и клик интерфейса (§12.253).

import { play } from "../sound.js";
import { soundQuiet } from "../state.js";

let awaySeen = null;

let knownSeen = -1;

let teachSeen = null;

// Отряд вернулся: кот был `away` и стал дома. Сравнение между снимками, базовую
// линию снимает первый снимок мира (`awaySeen = null` на `ready`).
export function soundSquads(snap) {
  const now = new Set(
    snap.entities.filter((e) => e.away && !e.captive).map((e) => e.id),
  );
  if (awaySeen && !soundQuiet) {
    for (const id of awaySeen) {
      const e = snap.entities.find((x) => x.id === id);
      if (e && !e.away) {
        play("squad");
        break;
      }
    }
  }
  awaySeen = now;
}

// Звонок на урок (§12.326): учитель дошёл до кафедры и начал учить — занятие
// `teach` у стоящего кота появилось между снимками. Стоящего, а не идущего:
// звонок — это начало урока, а не решение его начать. Базовую линию снимает
// первый снимок мира (`teachSeen = null` на `ready`), иначе загрузка партии с
// идущим уроком прозвенела бы сразу.
export function soundLessons(snap) {
  const now = new Set(
    snap.entities
      .filter((e) => e.job === "teach" && !e.moving)
      .map((e) => e.id),
  );
  if (teachSeen && !soundQuiet && [...now].some((id) => !teachSeen.has(id)))
    play("bell");
  teachSeen = now;
}

// Тема изучена: число `known` у тем выросло между снимками. Базовая линия —
// первый снимок мира (`knownSeen = -1` на `ready`), иначе загрузка партии
// сыграла бы фанфару за каждую давно изученную тему.
export function soundResearch(snap) {
  const n = (snap.topics ?? []).filter((t) => t.known).length;
  if (knownSeen >= 0 && n > knownSeen && !soundQuiet) play("research");
  knownSeen = n;
}

export function setAwaySeen(v) {
  awaySeen = v;
}

export function setKnownSeen(v) {
  knownSeen = v;
}

export function setTeachSeen(v) {
  teachSeen = v;
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initSounds() {
  // Клик интерфейса — одним слушателем на документе, как подсказки (§12.125):
  // кнопки пересоздаются кадром, и свой слушатель на каждой умер бы вместе с ней.
  // Погашенная (`.off`) отвечает глухим «отказом».
  document.addEventListener(
    "mousedown",
    (e) => {
      const b = e.target.closest?.("button, .tool, .sec-head, .speed");
      if (!b) return;
      play(b.closest(".off") ? "deny" : "click");
    },
    true,
  );
}
