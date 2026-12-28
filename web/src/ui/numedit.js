// Число, которое правят на месте (§12.92, §12.108).

import { liveTitle } from "./livetip.js";

// Число порога, которое **правится на месте** (§12.92): клик по нему — и это
// уже поле ввода, Enter применяет, Escape отменяет. С §12.108 это единственный
// способ его задать: кнопок шага рядом больше нет.
//
// Порог — число, которое у игрока уже в голове («держать пятьсот»), а не
// величина, которую нащупывают: кнопками пятьсот набиралось тремя секундами
// удержания, и промах на семь штук стоил семи кликов. Правка на месте оставляет
// правило там же, где стоит команда (§12.64), и не утолщает строку.
//
// Ею же закрыт и §12.89: **промежуточных значений больше нет вовсе**. Пока
// набирают «1000», ядро не видит ни «1», ни «10» — а видело бы, и на «сверх 1»
// автопродажа успевала выставить весь склад сделкой, которую не отменить
// (§12.44). «Набор устоялся» перестало быть догадкой по таймеру и стало
// нажатием Enter.
let numEdit = null;

export function mkKeepLabel(key, read, write) {
  const label = document.createElement("span");
  label.className = "keep-val";
  liveTitle(label, "Клик — ввести число");
  label.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    // Ворота автоматики (§12.93) гасят подпись классом, а не `hidden` и не
    // `disabled`: по погашенному элементу браузер шлёт события, значит причина
    // словом («Нужно исследование „Автопроизводство“») доедет до игрока
    // (§12.53, §12.121). Поле ввода при закрытых воротах не открываем вовсе:
    // набранное число ядро отклонит, и правка окажется отказом без причины.
    if (label.classList.contains("off")) return;
    e.preventDefault(); // иначе начинается выделение текста, а не правка
    startNumEdit(key, label, read, write);
  });
  return label;
}

// Правится ли сейчас эта строка. Спрашивают подписи: пока игрок печатает, его
// текст затирать снапшотом нельзя — а подписи зовутся каждым кадром (§12.84).
export function numEditing(key) {
  return !!numEdit && numEdit.key === key;
}

// Число, которое игрок печатает в этой строке **прямо сейчас**; `null` — поля
// нет или в нём мусор. Спрашивает это смена стороны у порога сбыта: правило
// переезжает к другому покупателю вместе с набранным, а снапшот про набранное
// ещё не знает (§12.88).
export function numPending(key) {
  if (!numEditing(key)) return null;
  const v = Number.parseInt(numEdit.input.value.trim(), 10);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

function startNumEdit(key, label, read, write) {
  if (numEdit) endNumEdit(true);
  const start = read();

  const input = document.createElement("input");
  input.className = "keep-input";
  input.type = "text";
  input.inputMode = "numeric";
  input.value = String(start);
  label.textContent = "";
  // Свой пунктир подпись на время правки прячет: у поля есть собственная рамка,
  // и две черты под одним числом читаются как артефакт вёрстки.
  label.classList.add("editing");
  label.appendChild(input);
  numEdit = { key, label, input, write };

  // ⚠️ Клавиши игры висят на окне: пробел ставит паузу, цифры переключают
  // скорость. Без этого набор «100» уводил бы игру в ×1 — молча и в чужом
  // месте. Гасим их здесь, у самого поля; на окне стоит вторая, общая защита.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") endNumEdit(true);
    else if (e.key === "Escape") endNumEdit(false);
  });
  input.addEventListener("blur", () => endNumEdit(true));

  input.focus();
  input.select();
}

// Закончить правку: `commit` — применить набранное, иначе бросить.
//
// Мусор и пустая строка равны отмене: «сколько-то» — это не число, а ноль игрок
// вводит явно (ноль снимает правило, §12.87).
export function endNumEdit(commit) {
  if (!numEdit) return;
  const { input, label, write } = numEdit;
  const raw = input.value.trim();
  // Снимаем правку до записи: подпись вернёт ближайший снапшот, а `blur` от
  // `remove()` не должен зайти сюда второй раз.
  numEdit = null;
  input.remove();
  label.classList.remove("editing");
  label.textContent = "";
  if (!commit) return;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0) return;
  write(value);
}
