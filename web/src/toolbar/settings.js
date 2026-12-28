// Окно «Настройки»: звук, свет, метка сборки.

import { lighting } from "../map/stage.js";
import { setMuted, soundPrefs } from "../sound.js";
import { mkWindow } from "../ui/window.js";
import { closeOtherWindows } from "../windows/manager.js";
import { hideLiveTip } from "../ui/livetip.js";

const setWinEl = document.getElementById("setwin");

// Метка сборки ядра (§12.467) и её строка в «Настройках»: из какого кода
// собран WASM. Приезжает с `ready`; строка живёт в разделе «Партия».
export let buildId = "";

export let buildIdEl = null;

export const buildLabel = () => (buildId ? `сборка ${buildId}` : "");

export let lightUi = null;

const STRESS_LABEL = { 0: "обычная", 1: "лампа на клетку", 10: "10 на клетку" };

/// Подписи раздела «Свет» — только на изменении (§12.84): зовут их клик,
/// ползунок и клавиша L, а не кадр.
export function syncLightUi() {
  if (!lightUi) return;
  const p = lighting.prefs();
  const text = (el, html) => {
    if (el.innerHTML !== html) el.innerHTML = html;
  };
  text(
    lightUi.on,
    `<span class="sw sw-cursor"></span><span>Свет: ${p.on ? "вкл" : "выкл"}</span>`,
  );
  text(
    lightUi.mode,
    `<span class="sw sw-cursor"></span><span>Режим: ${p.hdr ? "HDR" : "простой"}</span>`,
  );
  lightUi.mode.classList.toggle("snd-off", !lighting.canHdr);
  text(
    lightUi.cycle,
    `<span class="sw sw-cursor"></span><span>День и ночь: ${p.cycle ? "вкл" : "выкл"}</span>`,
  );
  text(
    lightUi.stress,
    `<span class="sw sw-cursor"></span><span>Нагрузка: ${STRESS_LABEL[p.stress]}</span>`,
  );
  for (const key of [
    "shade",
    "glow",
    "soft",
    "sat",
    "exposure",
    "norm",
    "bloom",
    "bump",
    "round",
  ]) {
    const u = lightUi[key];
    if (u.range.value !== String(p[key])) u.range.value = String(p[key]);
    u.val.textContent = String(p[key]);
  }
  lightUi.stats.classList.toggle("off", !p.on);
}

/// Цифры раздела — раз в секунду, вместе со счётчиком кадров в шапке.
export function syncLightStats() {
  if (!lightUi) return;
  const n = lighting.count();
  const cost = lighting.takeCost().toFixed(2);
  const bake = lighting.bakeCost().toFixed(1);
  lightUi.stats.textContent =
    n === "выкл"
      ? "свет выключен"
      : `источников ${n} · ${cost} мс на кадр · запекание ${bake} мс` +
        (lighting.prefs().hdr
          ? ` · автоэкспозиция ×${lighting.autoExposure().toFixed(2)}`
          : "");
}

export let soundBtn = null;

export let soundBusBtns = [];

export function toggleSound() {
  setMuted(!soundPrefs().mute);
  syncSoundBtn();
}

export function syncSoundBtn() {
  if (!soundBtn) return;
  const on = !soundPrefs().mute;
  soundBtn.innerHTML = `<span class="sw sw-cursor"></span><span>Звук: ${on ? "вкл" : "выкл"}</span>`;
  const p = soundPrefs();
  for (const b of soundBusBtns) {
    const bon = p.on[b.dataset.bus];
    b.innerHTML = `<span class="sw sw-cursor"></span><span>${b.dataset.label}: ${bon ? "вкл" : "выкл"}</span>`;
    b.classList.toggle("snd-off", !on || !bon);
  }
}

// Группа окна «Настройки» (§12.312). Узлы строит `buildToolbar`, и живут они всю
// партию: их держат покадровые `sync*`, поэтому окно их только показывает.
export let settingsBody = null;

export let setWinOpen = false;

export function mkSetGroup(title, first = false) {
  const head = document.createElement("div");
  head.className = "set-head";
  head.textContent = title;
  const body = document.createElement("div");
  body.className = "sec-body";
  if (first) settingsBody.prepend(head, body);
  else settingsBody.append(head, body);
  return body;
}

export function openSetWindow() {
  if (setWinOpen) return;
  closeOtherWindows("settings");
  setWinOpen = true;
  mkWindow(
    setWinEl,
    "Настройки",
    () => closeSetWindow(),
    true,
  ).list.appendChild(settingsBody);
  setWinEl.hidden = false;
}

export function closeSetWindow() {
  if (!setWinOpen) return;
  setWinOpen = false;
  settingsBody.remove();
  setWinEl.hidden = true;
  setWinEl.innerHTML = "";
  hideLiveTip();
}

export function setBuildId(v) {
  buildId = v;
}

export function setBuildIdEl(v) {
  buildIdEl = v;
}

export function setLightUi(v) {
  lightUi = v;
}

export function setSoundBtn(v) {
  soundBtn = v;
}

export function setSoundBusBtns(v) {
  soundBusBtns = v;
}

export function setSettingsBody(v) {
  settingsBody = v;
}
