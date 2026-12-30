// Панель выбранного кота (`#cat`).

import { onPanelClick } from "../ui/dom.js";
import { openDossier } from "../windows/dossier.js";
import { meta, selectedUnits, setSelectedUnits } from "../state.js";
import { updateSelectionOverlay } from "../map/marks.js";
import { openRaidWindow } from "../hq/window.js";
import {
  JOB_TIPS,
  gearLine,
  nodeNameAt,
  pawsLine,
  perkLabel,
} from "../labels.js";
import { needBars, skillBlock } from "../ui/bars.js";
import { portraitHtml } from "../ui/portrait.js";
import { esc } from "../ui/text.js";
import { jobLabel } from "../hq/raids.js";

const catEl = document.getElementById("cat");

// Панель выбранного кота. Навык растёт молча, и это единственное место, где
// рост виден игроку (§12.17): уровень, полоска до следующего, лапы и перки.
export function renderCatPanel(entities) {
  const last = selectedUnits[selectedUnits.length - 1];
  const e = last ? entities.find((u) => u.id === last) : null;
  if (!e || !meta) {
    catEl.hidden = true;
    return;
  }
  const defs = meta.skills ?? [];
  // В каком отряде кот — той же строкой, что и имя: приписка к гаражу
  // переживает вылазку (§12.61), то есть это свойство кота, а не его занятие.
  // Ведёт она в штаб этого гаража — дословно строка «Отряд N» в панели отрядов
  // (§12.169): там же и состав, и прогноз, и причина отказа словом.
  const crew = nodeNameAt(e.crew.x, e.crew.y);
  const parts = [
    '<div class="cat-head">' +
      portraitHtml(e.sprite) +
      `<div class="cat-name">${esc(e.id)}` +
      (crew
        ? ` · <span class="raid-open raid-link" data-x="${e.crew.x}" data-y="${e.crew.y}">${esc(crew)}</span>`
        : "") +
      "</div>" +
      '<button class="cat-x" data-key="cat-x" aria-label="Закрыть">×</button></div>',
  ];
  if (selectedUnits.length > 1) {
    parts.push(
      `<div class="cat-sub">выбрано ${selectedUnits.length}: ${selectedUnits.map(esc).join(" · ")}</div>`,
    );
  }
  // Занятие — первой строкой и до всех шкал: «чем он вообще занят» игрок
  // спрашивает раньше, чем «сколько у него бодрости». Застрявший объясняется
  // здесь же: `stuck` — состояние легальное, но кот из него сам не выйдет.
  const job = e.stuck ? "не может дойти" : jobLabel(e);
  const jobTip = !e.stuck && JOB_TIPS[e.job];
  if (job)
    parts.push(
      `<div class="cat-job${e.stuck ? " stuck" : ""}"${jobTip ? ` data-tip="${esc(jobTip)}"` : ""}>${job}</div>`,
    );
  // Врождённое — до навыков: оно объясняет их пределы, а не наоборот (§12.42).
  // Опыт кот доберёт работой, а эти числа даны ему навсегда, и ровно поэтому
  // коты остаются разными после того, как бригада выработалась.
  // Врождённое и перки — **одной строкой**: и то и другое дано коту навсегда,
  // и стоят они до навыков, потому что объясняют их пределы, а не наоборот
  // (§12.42). Опыт кот доберёт работой, а эти числа даны ему при рождении —
  // ровно поэтому коты остаются разными после того, как бригада выработалась.
  const born = (meta.stats ?? [])
    .map((st, i) => `${esc(st.label || st.id)} ${e.stats?.[i] ?? 0}`)
    .concat((e.perks ?? []).map((id) => esc(perkLabel(id))));
  if (born.length) parts.push(`<div class="cat-sub">${born.join(" · ")}</div>`);
  // **Один** навык, тот, что растёт сейчас, — а не список из шести полосок, в
  // котором единственная движущаяся тонет. Какой именно, решает ядро
  // (`training`): вывести домен из занятия в JS нельзя — у учёбы он приходит из
  // приписки, а лечение растит «Медицину», а не домен пациента (инвариант 14).
  //
  // Строка **не исчезает**, когда рост встал: она приглушается и говорит об
  // этом словом. Исчезай она — соседи по колонке прыгали бы дважды за каждую
  // ходку кота к месту работы, ровно как §12.172 ругает пропадающую полоску.
  // Полный список навыков и потолки живут в «Личном деле».
  const inner =
    e.learn.training >= 0 && defs[e.learn.training]
      ? skillBlock(
          e,
          defs[e.learn.training],
          e.learn.training,
          {
            note: e.learn.training_now ? undefined : "сейчас не растёт",
            flat: true,
          },
        )
      : "";
  if (inner) {
    parts.push(
      `<div class="cat-skill${e.learn.training_now ? "" : " quiet"}">${inner}</div>`,
    );
  } else {
    // Кот ещё ни за что не брался — говорим это словом (§12.53). Пустое место
    // там, где у соседа полоска, читается как «навыков у него нет», хотя правда
    // ровно обратная: они есть, просто нулевые, и все они в «Личном деле».
    parts.push(
      '<div class="cat-sub">ещё ни за что не брался — навыки в деле</div>',
    );
  }

  // Шкалы — только просевшие (§12.53); в «Личном деле» те же, но все (§12.341).
  parts.push(...needBars(e, false));
  // Пленный — тоже «нет на базе», но по таймеру он не вернётся: за ним надо
  // сходить. Разные слова здесь — это разные решения игрока (§12.40).
  if (e.captive)
    parts.push('<div class="cat-sub">в плену: нужна вылазка за своим</div>');
  else if (e.away) parts.push('<div class="cat-sub">на вылазке</div>');
  // Надетое и лапы — состояние, а не история, поэтому остаются здесь и
  // дублируются в «Личном деле» намеренно. Оба выражения общие с ним.
  parts.push(`<div class="cat-sub">${gearLine(e)}</div>`);
  parts.push(`<div class="cat-sub">${pawsLine(e)}</div>`);
  // Дверь в «Личное дело» — осмотр, а не команда (§12.57), и потому мимо
  // `sendAction`. Панель переписывается `innerHTML` каждым кадром, значит
  // слушатель у кнопки только делегированный (`onPanelClick`, §12.84).
  parts.push(
    `<button class="tool cat-file" data-key="file@${esc(e.id)}" data-id="${esc(e.id)}"><span>Личное дело</span></button>`,
  );
  catEl.innerHTML = parts.join("");
  catEl.hidden = false;
}

/// Слушатели панели. Зовёт `main.js` — на своём месте в порядке подписки.
export function initCatPanel() {
  // Дверь в «Личное дело» из панели кота. Осмотр, а не команда: мимо
  // `sendAction`, выделение не трогаем (§12.57). Делегированием — панель живёт
  // один кадр (§12.84).
  onPanelClick(catEl, ".cat-file", (node) => openDossier(node.dataset.id));
  // «×» панели кота отпускает всех выбранных: оставь прочих — и на место закрытой
  // панели тут же встала бы панель соседа. Клетку не трогает — у неё панель своя.
  onPanelClick(catEl, ".cat-x", () => {
    setSelectedUnits([]);
    updateSelectionOverlay();
    catEl.hidden = true;
  });
  // Та же дверь из панели кота: селектор один, потому что и ответ один —
  // «показать этот отряд целиком». Панель кота перерисовывается кадром, значит
  // делегированием, как и всё в ней (§12.84).
  onPanelClick(catEl, ".raid-open", (b) =>
    openRaidWindow(Number(b.dataset.x), Number(b.dataset.y)),
  );
}
