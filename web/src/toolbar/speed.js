// Скорость времени: кнопки, часы и темп, к которому возвращает пробел.

import { setPaused } from "../sound.js";
import { noteSpeed } from "../state.js";
import { worker } from "../command.js";

export const tickEl = document.getElementById("tick");


// Темп, к которому возвращает пробел (см. `speed` в `state.js`).
export let lastSpeed = 1;

export function setSpeed(s) {
  // Мусор до воркера не доходит: скорость приходит из разметки и с клавиш, и
  // одна опечатка в `data-speed` иначе тихо замораживает симуляцию.
  if (!Number.isFinite(s) || s < 0) return;
  // Темп ничего в тулбаре не трогает: ни раскрытый раздел, ни выбранный
  // инструмент (§12.86). «СТРОЙКА: Пол» поверх идущего ×10 — законное
  // состояние: разметка это команда на будущее, а не действие по живой карте, и
  // ждать паузы ради неё игрока никто не заставляет.
  if (s > 0) lastSpeed = s;
  noteSpeed(s);
  setPaused(s === 0);
  worker.postMessage({ type: "setSpeed", speed: s });
  for (const b of document.querySelectorAll(".speed")) {
    b.classList.toggle("active", Number(b.dataset.speed) === s);
  }
  // Мигают часы, а не кнопка «⏸»: нажатая кнопка отвечает на «что я сделал», а
  // застывший мир игрок читает по единственному месту, где время должно идти,
  // — и, не найдя там движения, решает, что игра повисла. Поэтому знак ставится
  // ровно туда, куда он смотрит с этим вопросом.
  tickEl.parentElement.classList.toggle("paused", s === 0);
}

/// Слушатели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initSpeed() {
  // Только кнопки с самой скоростью: без фильтра сюда попадала соседняя «?», и
  // клик по ней слал в воркер `Number(undefined)` — то есть останавливал время.
  for (const b of document.querySelectorAll(".speed[data-speed]")) {
    b.addEventListener("click", () => setSpeed(Number(b.dataset.speed)));
  }
  // Партия начинается на ×1 (§12.304): на паузе стоящие коты читались зависшей
  // игрой, и новый игрок не знал, что время надо пустить самому. Паузу ставит игрок.
  setSpeed(1);
}
