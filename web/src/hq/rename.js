// Имя группы: поле поверх имени.

import { meta } from "../state.js";
import { nodeAt } from "../labels.js";
import {
  raidUi,
  raidWinAt,
  raidWinOpen,
  setCrewEdit,
  setSquadEdit,
  squadEdit,
} from "./state.js";
import { renderRaidWindow } from "./window.js";
import { sendAction } from "../command.js";

const SQUAD_NAME_WHY = {
  long: () => `не длиннее ${meta?.squad_name_max ?? 0} знаков`,
  taken: () => "так уже зовут другую группу",
  numbered: () => "номер — не имя: «Группа N» занято за группами",
  nonode: () => "группы здесь больше нет",
};

export function startSquadRename(x, y, text = null, why = "", focus = true) {
  const node = nodeAt(x, y);
  if (!raidUi || !node) return;
  endSquadRename(false);
  const input = document.createElement("input");
  input.className = "squad-input";
  input.type = "text";
  input.maxLength = meta?.squad_name_max ?? 0;
  // Пустое имя — это и есть номер; нетронутое поле не шлёт ничего.
  input.value = text ?? node.name;
  input.placeholder = node.name;
  // Поле встаёт поверх имени в карточке отряда (§12.359), соседом кнопки-шапки
  // в `.squad-head`: внутрь кнопки поле класть нельзя. Место меряем у самого
  // имени, а не переписываем отступы шапки числами.
  const head = raidUi.crewEls.get(`shead:sq${x},${y}`);
  const name = head?.querySelector(".squad-title");
  if (!head || !name) return;
  const hr = head.getBoundingClientRect();
  const nr = name.getBoundingClientRect();
  input.style.left = `${nr.left - hr.left}px`;
  input.style.top = `${nr.top - hr.top - 2}px`;
  head.classList.add("renaming");
  const extra = [input];
  if (why) {
    const w = document.createElement("span");
    w.className = "squad-why";
    w.textContent = SQUAD_NAME_WHY[why]?.() ?? why;
    w.style.left = input.style.left;
    w.style.top = `${nr.bottom - hr.top + 2}px`;
    extra.push(w);
  }
  for (const n of extra) head.appendChild(n);
  setSquadEdit({ x, y, input, extra, head, sent: input.value });
  // Клавиши игры висят на окне (пробел — пауза, цифры — скорость), и имя
  // «Отряд 5» уводило бы игру в ×5 — гасим их у самого поля.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key !== "Enter" && e.key !== "Escape") return;
    // Конец набора — конец и правки состава, как «✓» (§12.556).
    endSquadRename(e.key === "Enter");
    setCrewEdit(null);
    renderRaidWindow();
  });
  // Поле стоит, пока идёт правка состава: уход из него имя отдаёт, но не убирает.
  input.addEventListener("blur", sendSquadName);
  if (!focus) return;
  input.focus();
  input.select();
}

function sendSquadName() {
  if (!squadEdit || squadEdit.input.value === squadEdit.sent) return;
  const { x, y, input } = squadEdit;
  squadEdit.sent = input.value;
  sendAction({ type: "renameSquad", x, y, name: input.value });
}

// Закончить правку: `commit` — отправить набранное, иначе бросить. Шапку
// вернёт ближайший снимок.
export function endSquadRename(commit) {
  if (!squadEdit) return;
  if (commit) sendSquadName();
  const { extra, head } = squadEdit;
  setSquadEdit(null);
  for (const n of extra) n.remove();
  head.classList.remove("renaming");
}

// Ответ ядра на переименование. Отказ возвращает поле с набранным и причиной —
// только если штаб всё ещё открыт на этом отряде.
export function onSquadRenamed(m) {
  if (!m.why) return;
  if (!raidWinOpen || raidWinAt?.x !== m.x || raidWinAt?.y !== m.y) return;
  // Правка могла уже кончиться («✓», Enter), а поле без неё не живёт.
  setCrewEdit(`${m.x},${m.y}`);
  startSquadRename(m.x, m.y, m.name, m.why);
}
