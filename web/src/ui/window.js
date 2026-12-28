// Рамка модального окна (§12.118).

import { play } from "../sound.js";
import { esc } from "./text.js";
import { mkTool } from "./dom.js";

// Рамка одна на все реестры: коробка, шапка с заголовком и «Закрыть», тело со
// своей прокруткой. Обобщена **только рамка** — содержимое у окон разное, и
// сводить его к общему знаменателю значило бы заводить конструктор окон вместо
// трёх честных списков.
//
// ⚠️ Окно с прокруткой **не перерисовывается** (§12.118): рамка и строки живут
// от открытия до закрытия, а меняются на месте.
export function mkWindow(el, title, onClose, narrow) {
  play("open");
  el.innerHTML = "";
  const box = document.createElement("div");
  box.className = "win-box" + (narrow ? " narrow" : "");
  const top = document.createElement("div");
  top.className = "win-top";
  top.innerHTML = `<div class="win-title">${esc(title)}</div>`;
  const close = mkTool("Закрыть", () => {
    play("close");
    onClose();
  });
  close.className = "tool win-close";
  top.appendChild(close);
  box.appendChild(top);
  const list = document.createElement("div");
  list.className = "win-list";
  box.appendChild(list);
  el.appendChild(box);
  // Клик по затемнению — тот же выход, что и Escape: окно модальное, и промах
  // мимо него это почти всегда «хватит». Вешаем на само окно один раз за
  // открытие — узел затемнения и есть `el`.
  el.onmousedown = (e) => {
    if (e.target === el) onClose();
  };
  return { box, top, close, list };
}
