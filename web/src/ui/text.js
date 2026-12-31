// Слова и числа: экранирование, склонение, срок словом.

import { lastSnap, meta } from "../state.js";

/// Число со склонённым словом: «2 дня», «5 дней», «21 день». Без этого любая
/// строка с числом читается машинным логом, а арифметика склонения у русского
/// одна на все слова — и второй её экземпляр однажды разойдётся с первым.
/// Спрашивают о ней трое: записка (`days`), возраст партии и размер
/// пачки заказов (§12.164).
export function plural(n, one, few, many) {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return `${n} ${many}`;
  if (ones === 1) return `${n} ${one}`;
  if (ones >= 2 && ones <= 4) return `${n} ${few}`;
  return `${n} ${many}`;
}

export function esc(s) {
  return String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}

export const capital = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

// Срок словом. Тик остаётся единственными часами мира (§12.28, §12.46), но
// «60 тиков» игрок ни с чем не соотносит: рядом переводим в те же сутки, что
// показывают часы в шапке. Календарь — подача, а не механика, и живёт он здесь,
// на стороне вида.
export function spanText(span) {
  const when = whenText(span);
  return when ? `${span} тиков (≈${when})` : `${span} тиков`;
}

// То же без тиков — в карточку штаба (§12.556): точное число в подсказке.
export const hoursText = (span) => {
  const when = whenText(span);
  return when ? `≈ ${when}` : `${span} тиков`;
};

export function whenText(span) {
  const len = meta?.day ?? 0;
  if (len <= 0) return "";
  const days = span / len;
  const hours = days * 24;
  // Меньше часа — минутами, до пяти (§12.388): прежний пол «не меньше часа»
  // писал «≈1 ч» про четверть часа, и короткий выход читался вчетверо длиннее.
  const when =
    days >= 1
      ? `${days.toFixed(1)} дн`
      : hours >= 1
        ? `${Math.round(hours)} ч`
        : `${Math.max(5, Math.round((hours * 60) / 5) * 5)} мин`;
  return when;
}

// Доля от полной шкалы кота. Максимум спрашиваем у самого кота, а не пишем
// числом рядом с рулсетом: второй экземпляр баланса в JS однажды разойдётся с
// YAML, и игрок увидит «−40 %» там, где отнимут половину.
export function scaleText(value, field) {
  const max = Math.max(
    0,
    ...(lastSnap?.entities ?? []).map((e) => e[field].max),
  );
  return max > 0 ? `${Math.round((value / max) * 100)} %` : `${value}`;
}

// Прибавка со знаком: минус — типографский, как во всех числах вида.
export function signed(n) {
  return n < 0 ? `−${-n}` : `+${n}`;
}
