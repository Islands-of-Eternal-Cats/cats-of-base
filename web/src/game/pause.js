// Пауза за тем, что встало поверх игры само (§12.254, §12.700).

import { speed } from "../state.js";
import { menuEl } from "./menu.js";
import { finaleEl } from "../panels/finale.js";
import { setSpeed } from "../toolbar/speed.js";
import { wikiHeld, wikiOpen } from "../windows/wiki.js";

// **Закладки темпа не трогают** (§12.700): окно или режим стройки открыл игрок,
// и нужна ли ему пауза, он решает сам. Время встаёт только там, где игру накрыло
// без его просьбы или играть нельзя вовсе: главное меню, поздравление с итогом и
// всплывшие «Новые записи», которые держат до «Ок».
//
// Живёт это здесь, по состоянию, раз в кадр: переход одного в другое внутри
// кадра паузу не снимает и не ставит заново.
//
// Паузу игрока не трогаем: накрыло на паузе — закрытие её оставит. А темп,
// выбранный игроком под накрытием (пробел, цифры), закрытие не перебивает:
// вернуть прежний значило бы отменить его решение молча.
let heldWas = false;

let heldResume = null;

export function syncModalPause() {
  const held = !finaleEl.hidden || !menuEl.hidden || (wikiOpen && wikiHeld);
  if (held === heldWas) return;
  heldWas = held;
  if (held) {
    heldResume = speed > 0 ? speed : null;
    if (heldResume !== null) setSpeed(0);
  } else {
    if (heldResume !== null && speed === 0) setSpeed(heldResume);
    heldResume = null;
  }
}
