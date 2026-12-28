// Сторож (§12.462): тревоги справа.

import { meta, openSection, setSelectedUnits } from "../state.js";
import { esc, plural } from "../ui/text.js";
import { topicLabel } from "../labels.js";
import { onPanelClick } from "../ui/dom.js";
import { topWindow } from "../windows/manager.js";
import { toggleToolDoor } from "../toolbar/sections.js";
import { updateSelectionOverlay } from "../map/marks.js";

const watchEl = document.getElementById("watch");

// Панель тревог: склад полон, негде спать, нет лаборатории. Что тревожно, решает **ядро**
// (`Snapshot::watch`, тем же выражением, каким работа видит отказ, —
// инвариант 14), а вид только называет тег словом и держит строку на месте.
//
// ⚠️ **Строка не мигает** (§12.169): тревога встаёт, только продержавшись
// `WATCH_RISE` тиков, и гаснет, только пропав на `WATCH_FALL` — иначе склад,
// который коты то наполняют, то разгружают, дёргал бы колонку под курсором.
// Счёт в тиках, а не в секундах: на паузе мир стоит, и тревога тоже.
const WATCH_RISE = 30;

const WATCH_FALL = 18;

// «Нет лаборатории» встаёт вместе с новостью «в палитре появилась
// Лаборатория», и тем же кадром это дубль (§12.462). Поэтому строка ждёт, пока
// тикер новости догорит (`meta.news` тиков): сторож подхватывает то, что
// пролетело, а не повторяет то, что ещё на экране.
function watchRise(kind) {
  return kind === "no_lab" ? Math.max(WATCH_RISE, meta?.news ?? 0) : WATCH_RISE;
}

// Тег → { since, last, row }: с какого тика тревога держится, когда видели
// последний раз и её последняя строка (её и показываем, пока гаснет).
const watchSeen = new Map();

const WATCH_WORDS = {
  store_full: (w) => ({
    head: "Склад полон",
    sub: `ждёт места: ${plural(w.count, "штука", "штуки", "штук")}`,
    tip: "Уборке есть что везти, а места на складе нет. Постройте ещё склад или стеллаж.",
  }),
  no_bed: (w) => ({
    head: "Негде спать",
    sub: `лежанок нет · ${w.units.map(esc).join(", ")}`,
    tip: "Уставшие коты спят на полу — там сон вшестеро медленнее. Нужна лежанка.",
  }),
  // Темы готовы ко всему, кроме места (§12.462): ядро молчит, пока
  // лаборатории нет в палитре, поэтому строка не зовёт строить невиданное.
  no_lab: (w) => {
    const names = (w.defs ?? []).map((d) => esc(topicLabel(d)));
    const sub =
      names.length > 2
        ? `ждут: ${names.slice(0, 2).join(", ")} и ещё ${names.length - 2}`
        : `ждут: ${names.join(", ")}`;
    return {
      head: "Нет лаборатории",
      sub,
      tip: "Темы можно начать, но изучать их негде. Лаборатория — в «Постройках».",
    };
  },
  beds_taken: (w) => ({
    head: "Негде спать",
    sub: `все лежанки заняты · ${w.units.map(esc).join(", ")}`,
    tip: "Лежанки есть, но на всех не хватает: уставшие спят на полу. Нужна ещё лежанка.",
  }),
};

export function renderWatch(snap) {
  const tick = snap.tick ?? 0;
  const now = new Map((snap.watch ?? []).map((w) => [w.kind, w]));
  for (const [kind, w] of now) {
    const seen = watchSeen.get(kind);
    if (seen && tick - seen.last <= WATCH_FALL) {
      seen.last = tick;
      seen.row = w;
    } else watchSeen.set(kind, { since: tick, last: tick, row: w });
  }
  const shown = [];
  for (const [kind, seen] of watchSeen) {
    if (tick < seen.last || tick - seen.last > WATCH_FALL) {
      // Ушло насовсем (или мир сменился — тик пошёл назад).
      watchSeen.delete(kind);
      continue;
    }
    if (seen.last - seen.since >= watchRise(kind)) shown.push([kind, seen.row]);
  }
  if (!shown.length || !meta) {
    watchEl.hidden = true;
    return;
  }
  // Порядок — по списку, а не по приходу: строки не меняются местами.
  // Сперва вред коту, потом застрявшее решение (§12.462).
  const order = ["no_bed", "beds_taken", "store_full", "no_lab"];
  shown.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const rows = shown.map(([kind, w]) => {
    const words = WATCH_WORDS[kind]?.(w);
    if (!words) return "";
    return `<div class="watch-row" data-key="${kind}" data-tip="${esc(words.tip)}">
      <div class="watch-head">${words.head}</div>
      <div class="watch-sub">${words.sub}</div>
    </div>`;
  });
  watchEl.innerHTML = rows.join("");
  watchEl.hidden = false;
}

/// Слушатели панели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initWatch() {
  // Клик ведёт туда, где тревога чинится (§12.75): склад и лаборатория — в «Постройки»,
  // коты — выбор этих котов (панель кота скажет, что с ними).
  onPanelClick(watchEl, ".watch-row", (row) => {
    const kind = row.dataset.key;
    const w = watchSeen.get(kind)?.row;
    if (!w) return;
    if (kind === "store_full" || kind === "no_lab") {
      if (openSection !== "Постройка" || topWindow()) toggleToolDoor("Постройка");
      return;
    }
    if (w.units?.length) {
      setSelectedUnits([...w.units]);
      updateSelectionOverlay();
    }
  });
}
