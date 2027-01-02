// Карточка штаба (§12.556, §12.569): каркас и его части. Заказ, вылазка и «Дойти
// сюда» — одна карточка: порядок частей знает только `cardHtml`.

import { meta } from "../state.js";
import { meterCounts, meterLabel } from "../labels.js";
import { esc, scaleText } from "./text.js";

// Чего не дали, того в карточке нет. `alert` — о самом отряде, до состава;
// `warns` — чем обойдётся этот состав; `price` — чем обойдётся сама кнопка.
export const cardHtml = ({
  title,
  verdict = "",
  sub = "",
  alert = "",
  crew = "",
  warns = "",
  facts = [],
  price = "",
  act = "",
}) =>
  `<h2>${title}</h2>` +
  verdict +
  (sub ? `<div class="card-sub">${esc(sub)}</div>` : "") +
  alert +
  crew +
  warns +
  factsHtml(facts) +
  price +
  (act ? `<div class="card-act">${act}</div>` : "");

// Место выбрано, а идти некому: один вопрос у заказа и у «Дойти сюда».
export const NOBODY = {
  verdict: '<div class="card-verdict bad">Кто пойдёт?</div>',
  sub: "отметьте группу или котов слева",
};

// Главная кнопка карточки. `cls` — по нему её ловит слушатель (`hq/clicks.js`)
// и вид (`on` · `off` · `quiet`), `data` — адрес приказа.
export const cardButton = ({ label, cls, tip = "", data = {} }) =>
  `<button class="card-go ${cls}"` +
  Object.entries(data)
    .filter(([, v]) => v != null)
    .map(([k, v]) => ` data-${k}="${v}"`)
    .join("") +
  (tip ? ` data-tip="${esc(tip)}"` : "") +
  `>${esc(label)}</button>`;

// Нажимать нечего — на месте кнопки причина.
export const cardStop = (label, tip = "") =>
  `<div class="card-go off"${tip ? ` data-tip="${esc(tip)}"` : ""}>${esc(label)}</div>`;

export const pipsRow = (ids, pip, attrs = "") =>
  `<div class="pips"${attrs}>${ids.map(pip).join("")}</div>`;

// Состав двумя рядами (§12.522): «работают» и «ждут рядом». `few` — почему
// работников мало; `zone` — атрибуты ряда, куда можно бросить портрет;
// `open` — держать второй ряд и пустым; `haul` — второй ряд не работает, но ношу берёт
// (§12.650); `shifts` — место с запасом: там коты сменяются (§12.667).
export const crewRows = ({
  works,
  waits,
  most,
  pip,
  few = "",
  zone = () => "",
  open = false,
  haul = false,
  shifts = false,
}) =>
  `<div class="card-cap${few ? " bad" : ""}"${few ? ` data-tip="${esc(few)}"` : ""}>Работают ${works.length} из ${most}</div>` +
  pipsRow(works, pip, zone("on")) +
  (waits.length || open
    ? (shifts
        ? '<div class="card-cap" data-tip="Работают по очереди и несут все: усталость и опыт поровну. Сила, раны и риск плена — по тем, кто в первом ряду.">Сменят и помогут нести</div>'
        : `<div class="card-cap">${haul ? "Помогут нести" : "Ждут рядом"}</div>`) +
      pipsRow(waits, pip, zone("off"))
    : "");

// Факты карточки: имя слева, ответ справа. Мелко под ним — только то, что меняет
// решение; отчего число такое — в подсказке строки, её выдаёт пунктир под именем
// (§12.658). `tip` — строка или список строк, без экранирования.
export function factsHtml(rows) {
  const dl = rows
    .filter((r) => r && r[1])
    .map(
      ([k, v, small = [], tip = ""]) => {
        const why = [tip].flat().filter(Boolean).join("\n");
        const at = why ? ` data-tip="${esc(why)}"` : "";
        return (
          `<dt${at}>${at ? `<span>${k}</span>` : k}</dt><dd${at}>${v}` +
          [small]
            .flat()
            .filter(Boolean)
            .map((t) => `<small>${t}</small>`)
            .join("") +
          "</dd>"
        );
      },
    )
    .join("");
  return dl ? `<dl class="card-facts">${dl}</dl>` : "";
}

export const cardWarn = (text, tip = "") =>
  text
    ? `<div class="card-warn"${tip ? ` data-tip="${esc(tip)}"` : ""}>${esc(text)}</div>`
    : "";

// `hauls` — место с запасом: силы хватает, а сколько там останется, скажет «Лежит».
// `paid` — вещи здесь не добыча, а плата (§12.696).
export const verdictHtml = (failed, share, hauls = false, paid = false) =>
  failed
    ? '<div class="card-verdict bad">Провал</div>'
    : share >= 100
      ? `<div class="card-verdict">${hauls ? "Справятся" : paid ? "Вся награда" : "Вся добыча"}</div>`
      : `<div class="card-verdict bad">${share} % ${paid ? "награды" : "добычи"}</div>`;

// Бодрость и раны: дорогу и работу порознь называет подсказка. `toll` и `harm` —
// из ядра (`Forecast`): у места с запасом они по ноше отряда (§12.650).
export function costFacts(def, { toll = def.toll ?? 0, harm = 0, road = 0 }) {
  return [
    toll + road > 0
      ? [
          "Бодрость",
          `−${scaleText(toll + road, "energy")}`,
          [],
          toll > 0
            ? `работа −${scaleText(toll, "energy")}` +
              (road > 0 ? ` · дорога до −${scaleText(road, "energy")}` : "")
            : "Дорога туда и домой",
        ]
      : null,
    harm > 0
      ? ["Раны", `<span class="bad">−${scaleText(harm, "health")}</span>`]
      : null,
    // Плата своими шкалами (§12.634) — в тех же процентах, что бодрость.
    ...meterCounts(def.spends).map(([i, n]) => [
      esc(meterLabel(i)),
      `−${Math.ceil((100 * n) / meta.meters[i].max)} %`,
      [],
      "С каждого, кто работает",
    ]),
  ];
}

// Сложность для этого отряда — словом (§12.711). Провал и долю решает ядро; запас
// силы сверх нужного на исход не влияет, вид лишь называет его.
function hardWord({ share, failed, force, danger }) {
  if (failed) return '<span class="bad">невозможно</span>';
  if (share < 75) return "очень сложно";
  if (share < 100) return "сложно";
  if (force >= danger * 3) return "очень легко";
  if (force >= danger * 1.5) return "легко";
  return "посильно";
}

// Строка «Сложность»: слово на виду, числа и отчего они такие — в подсказке.
export function hardFact({ blank, share, failed, force, danger, base, guide }) {
  // Идти некому — сравнивать не с чем, остаётся само число.
  if (blank) return ["Сложность", `нужна сила ${danger}`, [], []];
  const cut = base > danger ? Math.round((100 * (base - danger)) / base) : 0;
  return [
    "Сложность",
    hardWord({ share, failed, force, danger }),
    [],
    [
      `Сила отряда ${force} против сложности ${danger}`,
      guide && cut > 0
        ? `Сложность ${base}, −${cut} % — ведёт ${guide}`
        : base > 0
          ? "Вести некому: сложность не снижена"
          : "",
    ],
  ];
}
