// Поздняя привязка (§12.567): функции, которые окна зовут, а импортировать не
// могут — те ещё живут в `main.js` или замкнули бы импорт в кольцо. Связывает
// их `main.js` при старте, до первого клика и первого снимка.
//
// Список обязан только убывать: уехала функция из `main.js` в свой модуль —
// импортируем её оттуда, а строку здесь стираем.

export let syncRadioPop;
export let slotHost;
export let syncDossier;
export let showMainMenu;
export let pickSaveFile;

export function bindLate(fns) {
  ({
    syncRadioPop,
    slotHost,
    syncDossier,
    showMainMenu,
    pickSaveFile,
  } = fns);
}
