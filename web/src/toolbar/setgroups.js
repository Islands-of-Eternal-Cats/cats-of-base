// Содержимое окна «Настройки»: звук, свет, партия. Строится раз на мир вместе с
// тулбаром; что показывает каждая кнопка, освежает `settings.js`.

import { setBusOn, setVolume, soundPrefs } from "../sound.js";
import { worker } from "../command.js";
import { lighting } from "../map/stage.js";
import { mkTool } from "../ui/dom.js";
import { liveTitle } from "../ui/livetip.js";
import { closeOtherWindows } from "../windows/manager.js";
import { setWikiMuteBox, setWikiPopups, wikiMuteBox, wikiPopups } from "../windows/wiki.js";
import { camEdges, camLeads } from "../hq/state.js";
import { pickSaveFile, showMainMenu } from "../game/menu.js";
import { folds } from "./sections.js";
import {
  buildIdEl,
  buildLabel,
  lightUi,
  mkSetGroup,
  setBuildIdEl,
  setLightUi,
  setSettingsBody,
  setSoundBtn,
  setSoundBusBtns,
  settingsBody,
  soundBtn,
  soundBusBtns,
  syncLightUi,
  syncSoundBtn,
  toggleSound,
} from "./settings.js";

export function buildSettings() {
  setSettingsBody(document.createElement("div"));
  settingsBody.className = "set-body";
  soundGroup();
  lightGroup();
  gameGroup();
}

function soundGroup() {
  // Звук (§12.253) — свой раздел: общий вкл/выкл, громкость и три шины
  // отдельно. Кнопки раздел не складывают: их жмут, чтобы услышать разницу.
  const snd = mkSetGroup("Звук");
  setSoundBtn(mkTool("", () => toggleSound()));
  liveTitle(soundBtn, "Включить или выключить весь звук (клавиша M)");
  snd.appendChild(soundBtn);
  const vol = document.createElement("input");
  vol.type = "range";
  vol.min = "0";
  vol.max = "100";
  vol.value = String(Math.round(soundPrefs().master * 100));
  vol.className = "sound-vol";
  vol.addEventListener("input", () =>
    setVolume("master", Number(vol.value) / 100),
  );
  liveTitle(vol, "Громкость");
  snd.appendChild(vol);
  setSoundBusBtns([]);
  for (const [bus, label] of [
    ["sfx", "Эффекты"],
    ["ui", "Интерфейс"],
    ["ambient", "Фон"],
  ]) {
    const b = mkTool("", () => {
      setBusOn(bus, !soundPrefs().on[bus]);
      syncSoundBtn();
    });
    b.dataset.bus = bus;
    b.dataset.label = label;
    snd.appendChild(b);
    soundBusBtns.push(b);
  }
  syncSoundBtn();
}

// Ползунки света: ключ, подпись, верх шкалы, подсказка, что меняет.
const LIGHT_SLIDERS = [
  [
    "shade",
    "Тень",
    100,
    "Насколько светло там, куда не достают лампы",
    (v) => lighting.setShade(v),
  ],
  [
    "glow",
    "Лампы",
    60,
    "Насколько лампы высветляют пол под собой",
    (v) => lighting.setGlow(v),
  ],
  [
    "soft",
    "Мягкость",
    12,
    "Размытие края тени от стен",
    (v) => lighting.setSoft(v),
  ],
  [
    "sat",
    "Насыщенность",
    100,
    "Цвет света: слева спокойный белый, справа каждая клетка светится цветом своего типа",
    (v) => lighting.setSat(v),
  ],
  [
    "exposure",
    "Экспозиция (HDR)",
    200,
    "Общая яркость кадра после сведения света; в простом режиме не действует",
    (v) => lighting.setExposure(v),
  ],
  [
    "norm",
    "Нормализация (HDR)",
    100,
    "Экспозиция сама подстраивается под свет базы: тёмное вытягивается, засветы сжимаются. 0 — постоянная экспозиция, 100 — полная подстройка (ночь тогда почти как день); в простом режиме не действует",
    (v) => lighting.setNorm(v),
  ],
  [
    "bloom",
    "Свечение (HDR)",
    100,
    "Ореол вокруг ярких ламп; в простом режиме не действует",
    (v) => lighting.setBloom(v),
  ],
  [
    "bump",
    "Рельеф (HDR)",
    100,
    "Объём плоских текстур: швы плит, крап скалы и зерно бетона ловят свет ламп; в простом режиме не действует",
    (v) => lighting.setBump(v),
  ],
  [
    "round",
    "Объём котов (HDR)",
    100,
    "Коты круглые, а не вырезаны из картона: край тела уходит в тень от лампы; в простом режиме не действует",
    (v) => lighting.setRound(v),
  ],
];

function lightSlider(lit, [key, label, max, tip, set]) {
  const row = document.createElement("div");
  row.className = "light-label";
  row.innerHTML = `<span>${label}</span><span class="light-val"></span>`;
  const range = document.createElement("input");
  range.type = "range";
  range.min = "0";
  range.max = String(max);
  range.className = "sound-vol";
  range.addEventListener("input", () => {
    set(Number(range.value));
    syncLightUi();
  });
  liveTitle(range, tip);
  lit.appendChild(row);
  lit.appendChild(range);
  lightUi[key] = { range, val: row.querySelector(".light-val") };
}

function lightGroup() {
  // Свет (прототип, `light.js`) — свой раздел, как звук: вкл/выкл, три
  // ползунка, нагрузка для замера и цифры, сколько свет стоит. Кнопки раздел
  // не складывают: их жмут, чтобы увидеть разницу на карте.
  const lit = mkSetGroup("Свет");
  setLightUi({});
  lightUi.on = mkTool("", () => {
    lighting.toggle();
    syncLightUi();
  });
  liveTitle(lightUi.on, "Включить или выключить освещение (клавиша L)");
  lit.appendChild(lightUi.on);
  lightUi.mode = mkTool("", () => {
    if (!lighting.canHdr) return;
    lighting.setHdr(!lighting.prefs().hdr);
    syncLightUi();
  });
  liveTitle(
    lightUi.mode,
    lighting.canHdr
      ? "HDR: свет считается без потолка в единицу и сводится тонмаппингом; простой — затемнение и высветление двумя слоями"
      : "HDR недоступен: браузер не умеет рисовать во float-текстуру",
  );
  lit.appendChild(lightUi.mode);
  lightUi.cycle = mkTool("", () => {
    lighting.setCycle(!lighting.prefs().cycle);
    syncLightUi();
  });
  liveTitle(
    lightUi.cycle,
    "Смена суток по часам партии: ночью там, куда не достают лампы, темнеет, в сумерках фон теплеет",
  );
  lit.appendChild(lightUi.cycle);
  for (const row of LIGHT_SLIDERS) lightSlider(lit, row);
  lightUi.stress = mkTool("", () => {
    lighting.toggleStress();
    syncLightUi();
  });
  liveTitle(
    lightUi.stress,
    "Лишние лампы для замера скорости: обычный свет → лампа на каждой клетке пола → десять на клетку (Shift+L)",
  );
  lit.appendChild(lightUi.stress);
  const resetLight = mkTool(
    '<span class="sw sw-cursor"></span><span>Сбросить настройки</span>',
    () => {
      lighting.reset();
      syncLightUi();
    },
  );
  lit.appendChild(resetLight);
  lightUi.stats = document.createElement("div");
  lightUi.stats.className = "light-stats";
  lit.appendChild(lightUi.stats);
  syncLightUi();
}

function gameGroup() {
  // Партия (§12.45). Автосохранение идёт само и молча, поэтому здесь только
  // то, что игрок решает сам: начать заново, унести партию файлом, принести
  // обратно и снять трейс.
  // Партия стоит первой: это решения, а звук и свет только подстройка.
  const game = mkSetGroup("Партия", true);

  // Новая партия начинается с выбора режима (§12.465): кнопка ведёт в главное
  // меню, а спрашивает уже оно — на выборе режима.
  const fresh = mkTool(
    '<span class="sw sw-cursor"></span><span>Главное меню</span>',
    folds(() => {
      closeOtherWindows();
      showMainMenu();
    }),
  );
  liveTitle(fresh, "Новая партия, режим, загрузка");
  game.appendChild(fresh);

  const dump = mkTool(
    '<span class="sw sw-scrap"></span><span>Сохранить в файл</span>',
    folds(() => worker.postMessage({ type: "save" })),
  );
  liveTitle(dump, "Скачать снимок партии");
  game.appendChild(dump);

  const restore = mkTool(
    '<span class="sw sw-scrap"></span><span>Загрузить файл</span>',
    folds(() => pickSaveFile()),
  );
  liveTitle(restore, "Открыть снимок партии");
  game.appendChild(restore);

  const trace = mkTool(
    '<span class="sw sw-hire"></span><span>Скачать трейс</span>',
    folds(() => worker.postMessage({ type: "trace" })),
  );
  liveTitle(trace, "Журнал команд: как партия пришла в это состояние");
  game.appendChild(trace);

  muteBox(game);
  // Камера карты штаба (§12.556).
  for (const [key, on, label, tip] of [
    [
      "sp-cam-lead",
      camLeads,
      "Камера ведёт",
      "Выбрали место — камера сама покажет базу и дорогу к нему",
    ],
    [
      "sp-cam-edge",
      camEdges,
      "Сдвиг у края экрана",
      "Подвели мышь к краю карты — карта едет в ту сторону",
    ],
  ])
    camBox(game, key, on, label, tip);

  // Метка сборки (§12.467): мелко и последней — это справка для разбора
  // присланного сейва, а не настройка.
  setBuildIdEl(document.createElement("div"));
  buildIdEl.className = "build-id";
  buildIdEl.textContent = buildLabel();
  game.appendChild(buildIdEl);
}

function muteBox(game) {
  // Модалы «Новая запись» (§12.251): тот же чекбокс, что внизу всплывшей
  // статьи, и обратная дорога к нему. Тулбар строится раз на мир, кадром не
  // перерисовывается — родной `change` доходит.
  const mute = document.createElement("label");
  mute.className = "tool wiki-mute-opt";
  setWikiMuteBox(document.createElement("input"));
  wikiMuteBox.type = "checkbox";
  wikiMuteBox.checked = !wikiPopups;
  wikiMuteBox.addEventListener("change", () =>
    setWikiPopups(!wikiMuteBox.checked),
  );
  mute.append(wikiMuteBox, "Не показывать новые статьи");
  liveTitle(
    mute,
    "Не открывать статью справочника окном, когда она появляется",
  );
  game.appendChild(mute);
}

// Галочка камеры штаба.
function camBox(game, key, on, label, tip) {
  const row = document.createElement("label");
  row.className = "tool wiki-mute-opt";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = on();
  box.addEventListener("change", () =>
    localStorage.setItem(key, box.checked ? "1" : "0"),
  );
  row.append(box, label);
  liveTitle(row, tip);
  game.appendChild(row);
}
