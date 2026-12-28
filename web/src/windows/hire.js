// Окно «Найм».

import { fame, lastSnap, meta, standing, stores } from "../state.js";
import { liveTitle } from "../ui/livetip.js";
import { costChips, itemGlyph } from "../ui/glyph.js";
import { payHint, trustBlocker, trustGap } from "../market.js";
import { esc, plural } from "../ui/text.js";
import { mkTool, orderChildren } from "../ui/dom.js";
import { newlyOpen, readNews } from "../news.js";
import { closeOtherWindows } from "./manager.js";
import { mkWindow } from "../ui/window.js";
import { wikiMark } from "../ui/wikimark.js";
import { statsHint } from "../labels.js";
import { sendAction } from "../command.js";

const hireWinEl = document.getElementById("hirewin");

const recruitButtons = []; // кнопки найма — гасим по известности и складу

// Доступность кандидата считает ядро (известность + содержимое склада), здесь
// только показываем: дублировать правило в JS значит однажды показать кнопку,
// которую ядро отклонит.
export function syncRecruitButtons(list) {
  recruitButtons.forEach((b, i) => {
    const r = (list ?? [])[i];
    if (!r) return;
    // Нанятый кандидат уникален и второй раз не придёт (§4.2, §12.94), поэтому строка
    // его — не выбор, а память. Убираем совсем: список найма про тех, кого
    // ещё можно позвать.
    // Кандидат, до которого известность не доросла, не показывается вовсе
    // (§12.474): кандидаты открываются по одному с ростом известности, и
    // витрина всего списка с первого отклика отнимала бы у каждого его
    // появление. Известность монотонна (§12.24), так что открывшийся не
    // пропадёт. О тех, кто ещё впереди, говорит одна строка без имён —
    // `syncHireWindow`.
    b.hidden = !!r.hired || !r.unlocked;
    const waits = r.hired || r.unlocked ? "" : "1";
    if ((b.dataset.waits ?? "") !== waits) b.dataset.waits = waits;
    const ready = !r.hired && r.unlocked && r.welcome && r.affordable;
    // ⚠️ Гасим **классом**, а не `disabled` (§12.53, §12.71): по выключенному
    // элементу браузер не шлёт событий мыши, и причина отказа — та самая, что
    // считает ядро и что пишется ниже в `title`, — не показалась бы **никогда**.
    // Кнопка выглядела закрытой и молчала ровно тогда, когда объяснить и надо.
    // Тот же образец, что у кнопок сделки (`syncTradeButtons`, §12.100).
    b.classList.toggle("off", !ready);
    b.classList.toggle("on", ready);
    // Ступень в списке — по тому, **чем чинится отказ** (§12.473): можно
    // сейчас · хватит после уборки на склад · не хватает платы (добыть или
    // купить — минуты) · ждёт известности (вылазки) · не доверяют (репутация
    // фракции — долго, а на чужой ветке развилки и никогда). Несколько причин
    // сразу — решает самая долгая: про детали молчим, пока не решён главный
    // блокер, тот же порядок, что «сбор до прогноза» у автовылазки.
    const open = !r.hired && r.unlocked && r.welcome;
    const block = r.welcome
      ? null
      : trustBlocker((meta.recruits ?? [])[i]?.needs);
    const rank = ready
      ? "0"
      : open && r.tidy
        ? "1"
        : open
          ? "lack"
          : !r.welcome
            ? `trust:${block?.faction ?? -1}`
            : "fame";
    if (b.dataset.rank !== rank) b.dataset.rank = rank;
    // Недостачу пишем словом у строки, а не только в подсказке: в группе «Не
    // хватает» это её главный ответ — сколько добыть. Считает ядро
    // (`RecruitSnap::short`, тот же `on_base`, что у `tidy`).
    const shortEl = b.querySelector(":scope > .hire-short");
    const shortHtml =
      rank === "lack" && r.short?.length
        ? "не хватает " +
          r.short.map((n) => `${itemGlyph(n.item)}${n.left}`).join(" ")
        : "";
    if (shortEl && b.dataset.short !== shortHtml) {
      b.dataset.short = shortHtml;
      shortEl.innerHTML = shortHtml;
      shortEl.hidden = !shortHtml;
    }
    // Своего присылают тем, кому доверяют (§12.43), и репутацией за него не
    // платят — платит склад. Поэтому причин отказа три и они разные.
    // Кандидат, которого база уже держала открытым (§12.272, `RecruitSnap::met`),
    // — «потерял», а не «не дорос»: ленты о его уходе нет, и сказать это
    // словом остаётся здесь.
    const gap = r.welcome ? null : trustGap((meta.recruits ?? [])[i]?.needs);
    const distrust = gap && r.met ? `Отношения испортились: ${gap}` : gap;
    // Порядок причин — тот же, что у групп: самая долгая первой.
    const why = r.hired
      ? "Уже на базе"
      : distrust
        ? distrust
        : !r.unlocked
          ? `Откликнется при известности ${b.dataset.requires}`
          : !r.affordable
            ? `${r.tidy ? "Хватит, когда уберут на склад" : "На складе нечем заплатить"}: ${payHint((meta.recruits ?? [])[i]?.cost)}`
            : "Нанять";
    // Параметры называем и у закрытого кандидата: к нему идут заранее, и
    // «зачем мне этот кот» игрок спрашивает до того, как накопит.
    liveTitle(b, [b.dataset.hint, why].filter(Boolean).join(" · "));
  });
}

export function syncHireWindow() {
  if (!hireWinOpen || !hireHeads) return;
  // Строка стоит, пока склада нет и есть кого нанимать, — **не глядя на
  // известность и репутацию**. Окно открывается только после первого отклика
  // (§12.275), так что первым её читает тот, кого уже ждёт кандидат: склад тут
  // и есть следующий шаг, а для следующих кандидатов — предупреждение заранее.
  const noStore =
    stores === 0 && (lastSnap?.recruits ?? []).some((r) => !r.hired);
  hireWarnEl.hidden = !noStore;
  if (noStore) {
    const why =
      "Найм оплачивается со склада — склада на базе нет. " +
      "Детали на полу годятся только на стройку";
    if (hireWarnEl.textContent !== why) hireWarnEl.textContent = why;
  }
  // Группы по тому, чем чинится отказ (§12.473), а не группа «Только что
  // открылись» (§12.241): «Можно нанять» — сперва кликом сейчас, под ними те,
  // кому хватит после уборки на склад; «Не хватает платы» — добыть или купить;
  // по заголовку на фракцию, которая не доверяет; и в конце строкой без имён —
  // сколько ещё откликнется с ростом известности (§12.474). Новизну несёт кольцо на самой строке: ещё одна группа поверх
  // этих делила бы кандидатов по другому признаку.
  const fresh = newlyOpen("recruit");
  recruitButtons.forEach((b, i) => b.classList.toggle("fresh", fresh.has(i)));
  const shown = recruitButtons.filter((b) => !b.hidden);
  const rank = (b) => b.dataset.rank ?? "fame";
  const can = [
    ...shown.filter((b) => rank(b) === "0"),
    ...shown.filter((b) => rank(b) === "1"),
  ];
  const lack = shown.filter((b) => rank(b) === "lack");
  // Ещё не откликнувшиеся — одной строкой без имён (§12.474): сколько и при
  // какой известности следующий. Имя и параметры — спойлер того, что ещё не
  // случилось, а число — повод идти на вылазку.
  const waiting = recruitButtons.filter((b) => b.dataset.waits === "1");
  const next = Math.min(...waiting.map((b) => Number(b.dataset.requires ?? 0)));
  const ahead = waiting.length
    ? `Ещё ${plural(waiting.length, "кандидат откликнется", "кандидата откликнутся", "кандидатов откликнутся")} ` +
      `с ростом известности — следующий при ★ ${next}, у вас ★ ${fame}`
    : "";
  if (hireHeads.fame.textContent !== ahead) hireHeads.fame.textContent = ahead;
  hireHeads.fame.hidden = !ahead;
  hireHeads.can.hidden = !can.length;
  hireHeads.lack.hidden = !lack.length;
  // «Не доверяют» — заголовком на фракцию (§12.473, по образцу `trustLines`
  // в штабе, §12.246): причина у всех её кандидатов одна, и пишется она один
  // раз. Строки при этом остаются — кандидат уникален, и его параметры и есть
  // то, ради чего игрок пойдёт качать репутацию.
  const trust = [];
  hireHeads.trust.forEach((h, f) => {
    const rows = shown.filter((b) => b.dataset.rank === `trust:${f}`);
    h.hidden = !rows.length;
    if (rows.length) {
      const fac = (meta.factions ?? [])[f];
      const text = `${fac?.label || fac?.id || "?"} — не доверяют · у вас ${standing[f] ?? 0}`;
      if (h.textContent !== text) h.textContent = text;
    }
    trust.push(h, ...rows);
  });
  // Подстраховка: фракции, которую вид не нашёл, нет — но строка не теряется.
  const stray = shown.filter((b) => b.dataset.rank === "trust:-1");
  // Все дети до единого, скрытые в конце: `orderChildren` сверяет длины (§12.201).
  orderChildren(hireList, [
    hireHeads.can,
    ...can,
    hireHeads.lack,
    ...lack,
    ...trust,
    ...stray,
    hireHeads.fame,
    ...recruitButtons.filter((b) => b.hidden),
  ]);
  // Строки «Все кандидаты уже на базе» нет (§12.474): нанят последний — дверь
  // прячется, а открытое окно закрывается само (`left` в `syncDoors`).
}

// Кандидаты уникальны (§4.2): каждый приходит один раз, известность открывает,
// а платит склад — цена теми же фишками, что и у тайлов (§12.24).
export let hireWinOpen = false;

let hireList = null;

let hireHeads = null;

let hireWarnEl = null;

export function openHireWindow() {
  if (hireWinOpen) return;
  closeOtherWindows("hire");
  hireWinOpen = true;
  buildHireWindow();
  syncRecruitButtons(lastSnap?.recruits);
  syncHireWindow();
  hireWinEl.hidden = false;
}

export function closeHireWindow() {
  if (!hireWinOpen) return;
  readNews("recruit");
  hireWinOpen = false;
  hireHeads = null;
  hireWarnEl = null;
  recruitButtons.length = 0;
  hireWinEl.hidden = true;
  hireWinEl.innerHTML = "";
}

function buildHireWindow() {
  const { box, list } = mkWindow(
    hireWinEl,
    "Найм",
    () => closeHireWindow(),
    true,
  );
  hireList = list;
  // Красная строка над списком (§12.100, как у «Покупки»): без склада платить
  // за найм нечем, сколько бы деталей ни валялось на полу (§12.69, §12.215).
  // Одна на окно, а не по строке на кандидата (§12.181): причина у всех общая,
  // и у каждого кота она читалась бы как «мало деталей» — то есть звала бы на
  // вылазку, а не строить склад. Кандидаты при этом стоят: окно отвечает ещё и
  // на «ради кого строить» (§12.151).
  hireWarnEl = document.createElement("div");
  hireWarnEl.className = "win-warn buy-warn";
  hireWarnEl.hidden = true;
  box.insertBefore(hireWarnEl, list);
  const head = (text, cls) => {
    const el = document.createElement("div");
    el.className = cls;
    el.textContent = text;
    el.hidden = true;
    list.appendChild(el);
    return el;
  };
  hireHeads = {
    can: head("Можно нанять", "cat-sub crew-head"),
    lack: head("Не хватает платы", "cat-sub crew-head"),
    fame: head("", "cat-sub hire-ahead"),
    trust: (meta.factions ?? []).map(() => head("", "cat-sub crew-head")),
  };
  recruitButtons.length = 0;
  (meta.recruits ?? []).forEach((r, i) => {
    const b = mkTool(
      wikiMark(`recruit:${r.id}`) +
        `<span class="sw sw-hire"></span><span>${esc(r.label || r.id)}</span>` +
        `<span class="hire-short" hidden></span>` +
        costChips(r.cost),
      // Погашенная классом кнопка события мыши шлёт — тем и ценна (§12.53), —
      // поэтому отказ проверяем сами: причина уже написана в подсказке, а
      // команда, которую ядро всё равно отклонит, только замусорила бы трейс.
      // Значок справочника отсекаем первым (§12.204): он внутри кнопки, и клик
      // по нему всплывает до найма.
      (e) => {
        if (e?.target?.closest(".wiki-mark")) return;
        if (b.classList.contains("off")) return;
        sendAction({ type: "hire", recruit: i });
      },
    );
    b.classList.add("toggle");
    b.dataset.requires = r.requires ?? 0;
    // Врождённое кандидата — это и есть то, ради чего на него смотрят (§12.42):
    // опыт база доберёт работой, а предел даётся раз и навсегда.
    b.dataset.hint = statsHint(r.stats);
    recruitButtons.push(b);
    list.appendChild(b);
  });
}
