// Рейка дверей у левого края.

import { layout } from "../map/cam.js";
import { mkTool } from "../ui/dom.js";
import { doorHtml } from "../ui/glyph.js";
import { liveTitle } from "../ui/livetip.js";
import { closeAllWindows, topWindow } from "../windows/manager.js";
import {
  buildDoor,
  buyDoor,
  designDoor,
  filesDoor,
  hireDoor,
  ordersDoor,
  raidDoor,
  sciDoor,
  setDoor,
  stockDoor,
  wikiDoor,
} from "./build.js";
import { openOnly } from "./sections.js";
import { openSection } from "../state.js";
import { raidWinOpen } from "../hq/state.js";

export const screenBarEl = document.getElementById("screenbar");

// Рейка дверей (§12.301, §12.311) — **постоянная**, у левого края, и на базе, и на
// экране. Двери живут в ней **сами**, а не копиями: узел у двери один, его
// строит `buildToolbar`, ворота у него те же (`syncDoors`, §12.151, §12.211,
// §12.275), метка новостей та же (`syncNewsMarks`, §12.120). До этого полоса
// стояла только над экраном и каждым кадром повторяла видимость, `.off`,
// метку и подсказку у дверей тулбара — второй узел на дверь ради одного ряда.
// Своя кнопка одна — «База»: она закрывает открытое окно (как Escape) и
// горит, пока окна с дверью нет. Тулбар остался инструментом карты: постройка, правила, звук,
// свет, партия.
let screenTabs = [];

let baseTab = null;

export function buildScreenBar() {
  if (!screenBarEl) return;
  screenBarEl.innerHTML = "";
  // «База» — то, куда возвращает Escape (§12.451): снимает и окна, и
  // раскрытую панель «Построек» или «Приказов».
  baseTab = mkTool(doorHtml("base", "База"), () => {
    closeAllWindows();
    openOnly(null);
  });
  liveTitle(baseTab, "Карта базы: стройка и коты (Escape — назад сюда)");
  screenBarEl.appendChild(baseTab);
  screenTabs = [
    ["build", buildDoor],
    ["orders", ordersDoor],
    ["raid", raidDoor],
    ["stock", stockDoor],
    ["sci", sciDoor],
    ["hire", hireDoor],
    ["buy", buyDoor],
    ["dossier", filesDoor],
    ["wiki", wikiDoor],
    ["design", designDoor],
    ["settings", setDoor],
  ]
    .filter(([, door]) => door)
    .map(([key, door]) => {
      screenBarEl.appendChild(door);
      return { key, door };
    });
  // Подписи у дверей раскрываются и сворачиваются до глифов; выбор помнит
  // `localStorage` (`sp-rail`), как вид 3/4. Это осмотр, мир не меняет.
  const fold = document.createElement("button");
  fold.className = "tool rail-fold";
  const paint = () => {
    const wide = document.body.classList.contains("rail-wide");
    fold.innerHTML = `<span class="rail-fold-mark">${wide ? "⇤" : "⇥"}</span><span class="door-label">Свернуть</span>`;
    liveTitle(fold, wide ? "Свернуть до значков" : "Показать подписи");
  };
  fold.addEventListener("click", () => {
    const wide = document.body.classList.toggle("rail-wide");
    localStorage.setItem(RAIL_KEY, wide ? "wide" : "narrow");
    paint();
    layout();
  });
  document.body.classList.toggle(
    "rail-wide",
    localStorage.getItem(RAIL_KEY) !== "narrow",
  );
  paint();
  screenBarEl.appendChild(fold);
}

const RAIL_KEY = "sp-rail";

// Рейка видна и рядом с окнами (они встают правее неё), поэтому подсвечена дверь
// открытого окна — экрана или коробки; окна с дверью нет — «База». Пишем
// только на изменении: дверь живёт всю партию, и класс, переставленный
// каждым кадром, сбросил бы ей наведённую подсказку (§12.125).
export function syncScreenBar() {
  if (!baseTab) return;
  const open = topWindow()?.[0];
  // У «Ящика» двери нет: под ним горит штаб, если игрок пришёл из него.
  // Окна нет — горит дверь раскрытой панели (§12.451), а «База» только когда
  // нет ни того, ни другого.
  const lit = screenTabs.some(({ key }) => key === open)
    ? open
    : raidWinOpen
      ? "raid"
      : openSection === "Постройка"
        ? "build"
        : openSection === "Приказы"
          ? "orders"
          : null;
  if (baseTab.classList.contains("active") !== !lit) {
    baseTab.classList.toggle("active", !lit);
  }
  for (const { key, door } of screenTabs) {
    if (door.classList.contains("active") !== (key === lit)) {
      door.classList.toggle("active", key === lit);
    }
  }
}
