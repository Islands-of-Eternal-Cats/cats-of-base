// Автосейв и файлы партии: ключи хранилища, выгрузка на диск (§12.45, §12.535).


// Сохранение партии (§12.45). Слот один: снимок описывает мир целиком, а
// выбирать между слотами пока нечем — ни смерти, ни отката в игре нет.
export const SAVE_KEY = "sp.save.v1";

/// Автосейв, который не подошёл к текущей версии игры (§12.535): продолжить его
/// здесь нельзя, но он подойдёт к прежней сборке — меню отдаёт его файлом.
export const SAVE_OLD_KEY = "sp.save.old";

/// Отложить неподошедший автосейв под свой ключ (§12.535). Сперва снимаем
/// старый: двум снимкам разом может не хватить места в хранилище. Не
/// поместился и так — возвращаем на прежнее место, терять его нельзя.
export function shelveSave() {
  const json = localStorage.getItem(SAVE_KEY);
  if (json === null) return;
  localStorage.removeItem(SAVE_KEY);
  try {
    localStorage.setItem(SAVE_OLD_KEY, json);
  } catch {
    localStorage.setItem(SAVE_KEY, json);
  }
}

export function stamp() {
  return new Date().toISOString().slice(0, 19).replaceAll(":", "-");
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
