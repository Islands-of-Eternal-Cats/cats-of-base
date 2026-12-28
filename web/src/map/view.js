// Вид 3/4 или плоский (клавиша V) и высота стен при стройке.

import { mapCells, mode } from "../state.js";
import { wallRise } from "../oblique.js";
import { lighting } from "./stage.js";
import { drawMap } from "./floor.js";

// Вид 3/4 (прототип, `oblique.js`): клавиша V, выбор помнит `localStorage`
// вида — это выбор игрока о своём экране, как свет и звук.
const VIEW_KEY = "sp-view";

export let view34 = (() => {
  try {
    return localStorage.getItem(VIEW_KEY) !== "flat";
  } catch {
    return true;
  }
})();

// Стены вида 3/4 опускаются, пока в руке инструмент стройки: высокое лицо
// северной стены стоит в клетке скалы, и пол рядом со стеной размечали бы
// через клетку. Карта перерисовывается только на смене состояния.
export let wallsDown = false;

export function syncWallsDown() {
  const down = mode === "build";
  if (down === wallsDown) return;
  wallsDown = down;
  if (view34 && mapCells) redrawView();
}

export function redrawView() {
  lighting.setWallRise(view34 ? wallRise(wallsDown) : 0);
  if (mapCells) drawMap({ cells: mapCells });
}

export function toggleView() {
  view34 = !view34;
  try {
    localStorage.setItem(VIEW_KEY, view34 ? "34" : "flat");
  } catch {
    // Хранилища нет — выбор живёт до перезагрузки.
  }
  redrawView();
}
