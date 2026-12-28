// Поздняя привязка (§12.567): функции, которые окна зовут, а импортировать не
// могут — те ещё живут в `main.js` или замкнули бы импорт в кольцо. Связывает
// их `main.js` при старте, до первого клика и первого снимка.
//
// Список обязан только убывать: уехала функция из `main.js` в свой модуль —
// импортируем её оттуда, а строку здесь стираем.

export let selectUnit;
export let openOnly;
export let selectCursor;
export let syncRadioPop;
export let slotHost;
export let syncDossier;
export let setSpeed;
export let cellIsArmed;
export let openNewsTarget;
export let toggleToolDoor;
export let updateHover;
export let stepOutOfBuild;
export let syncLightStats;

export function bindLate(fns) {
  ({
    selectUnit,
    openOnly,
    selectCursor,
    syncRadioPop,
    slotHost,
    syncDossier,
    setSpeed,
    cellIsArmed,
    openNewsTarget,
    toggleToolDoor,
    updateHover,
    stepOutOfBuild,
    syncLightStats,
  } = fns);
}
