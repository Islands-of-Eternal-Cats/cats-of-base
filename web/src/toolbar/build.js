// Сборка тулбара и дверей: один раз на мир.

import { TILE_GLYPHS } from "../glyphs.js";
import { setBusOn, setVolume, soundPrefs } from "../sound.js";
import { autoTidy, meta, openSection } from "../state.js";
import { worker } from "../command.js";
import { HIDDEN_TILES } from "../labels.js";
import { COLORS } from "../map/const.js";
import { lighting } from "../map/stage.js";
import { readNews } from "../news.js";
import { mkTool } from "../ui/dom.js";
import { costChips, doorHtml, glyphHtml } from "../ui/glyph.js";
import { liveTitle } from "../ui/livetip.js";
import { wikiMark } from "../ui/wikimark.js";
import { openBuyWindow } from "../windows/buy.js";
import { dossierOpen, openDossier } from "../windows/dossier.js";
import { openHireWindow } from "../windows/hire.js";
import { closeOtherWindows } from "../windows/manager.js";
import { openSciWindow } from "../windows/science.js";
import { openStockWindow } from "../windows/stock.js";
import {
  openWikiDoor,
  setWikiMuteBox,
  setWikiPopups,
  wikiMuteBox,
  wikiPopups,
} from "../windows/wiki.js";
import { camEdges, camLeads, raidWinOpen } from "../hq/state.js";
import { openRaidWindow } from "../hq/window.js";
import {
  buildIdEl,
  buildLabel,
  closeSetWindow,
  lightUi,
  mkSetGroup,
  openSetWindow,
  setBuildIdEl,
  setLightUi,
  setSettingsBody,
  setSoundBtn,
  setSoundBusBtns,
  setWinOpen,
  settingsBody,
  soundBtn,
  soundBusBtns,
  syncLightUi,
  syncSoundBtn,
  toggleSound,
} from "./settings.js";
import {
  RUBBLE_TOOL,
  selectBuild,
  selectCursor,
  selectStructure,
  syncRubbleTool,
  takeFlatTool,
} from "./mode.js";
import { pickSaveFile } from "../game/menu.js";
import { showMainMenu } from "../game/menu.js";
import {
  folds,
  mkSection,
  openOnly,
  sections,
  toggleToolDoor,
} from "./sections.js";
import { structTiles } from "./doors.js";
import { buildScreenBar } from "./rail.js";

export let rubbleBtn = null; // плоская кнопка «Расчистить» — её берёт и «Расчистить» в панели

export let eraseBtn = null; // плоская кнопка «Снести» — видна вместе с «Постройкой» (§12.449)

// Двери-инструменты в рейке и блок правил в «Приказах» (§12.451).
export let buildDoor = null;

export let ordersDoor = null;

export let rulesBox = null;

export let tidyBtn = null; // кнопка «Убирать сам»: подсветку ей ставит снимок (§12.96)

let autoRest = true; // и сами бросают работу на исходе сил (§12.33)

// Раздел вылазок — единственный, который перерисовывается целиком (§12.66):
// строка на отряд, а состав и занятость узла меняются каждым снапшотом. Массива
// живых кнопок у него поэтому нет — только контейнер.
export let raidDoor = null;

// Двери реестров в тулбаре (§12.118): на них же стоит метка «внутри есть
// непрочитанное» (§12.120). Числа рядом с ней нет намеренно — «+3» говорит
// «загляни», но не говорит, что именно, а это ровно тот отказ без причины,
// который запрещает §12.53. Что открылось, названо словом в самой стопке, а
// внутри окна стоит группой.
export let sciDoor = null;

export let hireDoor = null;

export let stockDoor = null;

export let buyDoor = null;

// Две двери без ворот — «Личные дела» и «Справочник». Узлы им нужны вне
// `buildToolbar` ровно ради полосы вкладок экрана (§12.301): она зеркалит
// двери тулбара, а не держит свой список.
export let filesDoor = null;

export let wikiDoor = null;

export let setDoor = null;

export const tileButtons = []; // кнопки палитры, закрытые технологией (§12.27)

export const tileHints = []; // все кнопки палитры: причина отказа словом (§12.157)

// Кнопки объектов-штампов, закрытых технологией (§12.162): прячет их тот же
// код, что прячет закрытые тайлы, — палитра это инструмент, а не витрина
// (§12.126).
export const structButtons = [];

export function buildToolbar() {
  closeSetWindow();
  const el = document.getElementById("toolbar");
  el.innerHTML = "";
  sections.length = 0;

  // ⚠️ **Кнопки «Курсор» здесь больше нет** (§12.212). Она называла состояние
  // «ничего не размечаю», то есть предлагала **перестать** — а из липкого
  // режима (§12.62) и без неё ведут три выхода, и все три уже написаны:
  // Escape первым же нажатием, свёрнутый щелчком заголовок «Постройки» и любая
  // другая кнопка верхнего уровня (§12.194, `folds` → `openOnly` → инструмент
  // из рук). Четвёртая дорога к тому же — не инструмент, а строка в столбце,
  // где место дорогое, и стояла она первой. `selectCursor` жив и зовётся всеми
  // тремя.
  //
  // Дверь — вне разделов: это не режим, а окно (§12.100). Раздел из одной
  // кнопки был бы лишним кликом — окно на базе одно, выбирать в списке нечего.
  //
  // ⚠️ **Зовётся она «Ресурсы», а не «Складом»** (§12.217): «Склад» — это тайл,
  // одна клетка с ёмкостью, и одно слово на клетку и на всё имущество базы
  // читалось как «открыть ту постройку». Окно же отвечает на «что у базы есть»
  // целиком, считая пол, лапы и бронь (§12.53), — то есть ровно не про склад.
  const ware = mkTool(
    doorHtml("stock", "Ресурсы"),
    folds(() => openStockWindow()),
  );
  liveTitle(
    ware,
    "Что есть на базе, почём его берут и какие правила это двигают",
  );
  stockDoor = ware;

  // «Постройка» стоит сразу под «Складом», а двери-реестры — ниже неё: это
  // единственный раздел-инструмент, то есть то, чем размечают карту, и держать
  // его в конце списка значило бы уводить самый частый клик за три двери.
  const build = mkSection(el, "Постройка", "sw-build");
  // С §12.451 заголовков разделов на экране нет: раздел открывает дверь в
  // рейке, а колонка тулбара — его выезжающая панель.
  buildDoor = mkTool(doorHtml("build", "Постройки"), () =>
    toggleToolDoor("Постройка"),
  );
  liveTitle(buildDoor, "Что поставить на базе и почём");
  buildDoor.hidden = true;
  // «Приказы» (§12.451): разовые работы на карте — «Расчистить», «Снести» — и
  // постоянные приказы котам, «Правила».
  const orders = mkSection(el, "Приказы");
  ordersDoor = mkTool(doorHtml("orders", "Приказы"), () =>
    toggleToolDoor("Приказы"),
  );
  liveTitle(ordersDoor, "Расчистить, снести и правила для котов");
  ordersDoor.hidden = true;

  // Ещё две двери, по тому же доводу (§12.118): реестр живёт окном, инструмент
  // — разделом. Раздел из одной кнопки был бы лишним кликом, а выбирать в нём
  // нечего: и наука, и найм на базе одни.
  sciDoor = null;
  hireDoor = null;
  if ((meta.research ?? []).length) {
    // ⚠️ **Гаснет, но пускает** (§12.151). Отсечка по `.off` здесь была и
    // убрана: §12.137 уже отменял её ради витрины тем, а §12.151 делает это
    // общим правилом — тусклая дверь отвечает на «почему нельзя», открывшееся
    // окно на «чего ждать», и запертая теряет второй ответ. Гасим классом, а не
    // `disabled`: по выключенному элементу браузер не шлёт событий мыши, и
    // причина не показалась бы ни разу (§12.53, §12.124).
    sciDoor = mkTool(
      doorHtml("sci", "Наука"),
      folds(() => openSciWindow()),
    );
    liveTitle(sciDoor, "За какую тему взяться и чего для этого не хватает");
  }
  if ((meta.recruits ?? []).length) {
    hireDoor = mkTool(
      doorHtml("hire", "Найм"),
      folds(() => openHireWindow()),
    );
    liveTitle(hireDoor, "Кто откликнется на известность базы и чего он стоит");
    // До первого снимка спрятана: показать её решает `syncDoors` (§12.275),
    // и видимая с рождения дверь мелькнула бы кадр на старте партии.
    hireDoor.hidden = true;
  }
  // Четвёртая дверь (§12.150). Дверь, а не строка «Склада»: витрина приходит от
  // прайса, и в ней стоит то, чего база не видела ни разу, — то есть ровно то,
  // что окно «Склад» прячет (§12.131).
  //
  // Отсутствие торгового поста дверь **не гасит**: это «нет ячейки», а не «нет
  // технологии», и §12.100 такое называет словом внутри окна — там же, где
  // видно, ради чего пост строить.
  buyDoor = null;
  if (
    (meta.factions ?? []).some((f) =>
      f.prices instanceof Map
        ? f.prices.size
        : Object.keys(f.prices ?? {}).length,
    )
  ) {
    // ⚠️ **Гаснет, но пускает** (§12.150), и это не полумера, а тот же случай,
    // что у «Науки» в §12.137: витрина **отменяет** отсечку по `.off`. Дверь
    // тусклая отвечает на «почему нельзя торговать», а открытая — на «зачем мне
    // торговый пост»: закрой её, и второй вопрос останется без ответа ровно там,
    // где игрок его задаёт. Гасим классом, а не `disabled`: по выключенному
    // элементу браузер не шлёт событий мыши, и причина не показалась бы ни разу
    // (§12.53, §12.124).
    buyDoor = mkTool(
      doorHtml("buy", "Покупка"),
      folds(() => openBuyWindow()),
    );
    liveTitle(
      buyDoor,
      "Что продают снаружи, почём и до чего база ещё не доросла",
    );
  }

  tileButtons.length = 0;
  tileHints.length = 0;
  meta.palette.forEach((p, i) => {
    // Внутренность объекта в палитру не идёт вовсе (§12.163): сама по себе она
    // не постройка, а деталь другой постройки, и ставится только штампом. Это
    // не то же, что закрытый технологией тайл: тот однажды появится, а этот —
    // никогда, поэтому и прячет его вид, а не ворота.
    if (p.internal) return;
    // Недоделанная механика — тем же способом и тут же рядом: разница только в
    // том, что `internal` про «никогда», а это про «пока» (см. `HIDDEN_TILES`).
    if (HIDDEN_TILES.has(p.id)) return;
    // Цена набором — рядом с образцом: что и сколько завезти на клетку.
    const cost = costChips(p.cost);
    // Образец тайла — глиф в цвете тайла, а не голая заливка (§12.109). Обе
    // вещи в одном месте: краска говорит, каким игрок увидит тайл на карте,
    // глиф — что клетка делает. Тот же глиф стоит и на самой клетке, поэтому
    // палитра и карта читаются одним словарём.
    //
    // Пол глифа не имеет, и подменять его на этот случай нечем — остаётся
    // заливка, как было у всех до §12.109.
    const glyph = TILE_GLYPHS[p.id]
      ? glyphHtml(`g-tile-${p.id}`, p.color, "sw-glyph")
      : `<span class="sw" style="background:${p.color}"></span>`;
    // Значок «i» — **первым в строке** (§12.218) и внутри самой кнопки, как у
    // темы и кандидата: палитра это столбик кнопок, и вынести сноску наружу
    // значило бы перестроить вёрстку ради неё. Место у него тут единственное
    // возможное: справа стоит цена набором с `margin-left: auto` (§12.225), и
    // всё, что встанет за именем, отожмёт последнюю фишку за край.
    const b = mkTool(
      `${wikiMark(`tile:${p.id}`)}${glyph}<span>${p.label || p.id}</span>${cost}`,
      (e) => {
        // Клик по «i» всплывает до самой кнопки, поэтому отсекается первым
        // (§12.204): без этого справочник брал бы постройку в руки и гасил её
        // новость (§12.224) — то есть отвечал бы на «что это» действием.
        if (e.target.closest?.(".wiki-mark")) return;
        // Закрытый технологией тайл гасится классом, а не `disabled` (§12.53),
        // поэтому клик по нему сюда доходит — и отсекается здесь. Причина
        // («Откроет тема „Материаловедение“») написана в подсказке.
        if (b.classList.contains("off")) return;
        // ⚠️ **Кнопка гасит свою новость поштучно** (§12.224). До этого метку
        // палитры снимал только выход из раздела (`openOnly`) — то есть все
        // постройки разом и ни одной в отдельности, — и взятая в руки
        // «Лаборатория» оставалась обведённой, а её тикер висел внизу, пока
        // игрок её строил. Клик по кнопке — свидетельство сильнее, чем уход из
        // раздела: список игрок не просто увидел, он **взял отсюда инструмент**.
        // Гашение на открытии (§12.120) сюда не относится — раздел уже раскрыт,
        // и это действие, а не дорога посмотреть.
        readNews("tile", [i]);
        selectBuild(i, b);
      },
    );
    // Ворота разметки названы словом на самой кнопке (§12.53, §12.111,
    // §12.157): на карте отказ показан крестом, но крест говорит «эту клетку
    // нельзя», а не «почему». Условие — те же свойства, на которых висят и
    // сами правила.
    tileHints.push({ btn: b, def: i });
    // Закрытый тайл в палитре не показывается вовсе (§12.126), а его
    // появление объявляет лента новостей — иначе список молча становится
    // длиннее. Номер записи нужен ровно для этого: новость адресуется им, и по
    // нему же читается ответ ядра (`tiles_open`).
    //
    // ⚠️ **В список идут все кнопки, а не только закрытые технологией**
    // (§12.210): ворот у тайла трое — наука, находка и постройка, — и считает
    // их ядро одним выражением. Отбирать здесь по `p.tech` значило бы завести
    // второй экземпляр правила, знающий только про одни ворота из трёх.
    tileButtons.push({ btn: b, def: i });
    build.appendChild(b);
  });

  // Объекты-штампы идут **после тайлов и перед ластиком** (§12.162): это та же
  // палитра построек, только крупными вещами, и заводить им свой раздел значило
  // бы делить один вопрос («что я сейчас строю») на два места.
  structButtons.length = 0;
  (meta.structures ?? []).forEach((d, i) => {
    const glyph = TILE_GLYPHS[d.id]
      ? glyphHtml(`g-struct-${d.id}`, COLORS.build, "sw-glyph")
      : `<span class="sw" style="background:${COLORS.build}"></span>`;
    // Цену всего объекта считает ядро (§12.162): складывать цены его клеток
    // здесь значило бы завести второе место, знающее, из чего он состоит.
    const b = mkTool(
      `${wikiMark(`structure:${d.id}`)}${glyph}<span>${d.label || d.id}</span>${costChips(new Map(d.cost.map(([it, n]) => [meta.items[it]?.id ?? it, n])))}`,
      () => {
        if (b.classList.contains("off")) return;
        // Новость про клетки штампа гаснет кликом по штампу, как у тайла
        // (§12.224, §12.358).
        readNews("tile", structTiles(i));
        selectStructure(i, b);
      },
    );
    liveTitle(b, "Ставится одним кликом · R — повернуть");
    // Закрытый технологией объект прячется ровно как закрытый тайл (§12.126).
    structButtons.push({ btn: b, def: i });
    build.appendChild(b);
  });

  // **Разбор вынесен из «Постройки» двумя плоскими кнопками** (§12.448):
  // «поставить» и «убрать» — разные намерения, а первое дело партии — расчистка,
  // когда палитра ещё пуста (§12.372). Стоят сразу под разделом, без своего
  // заголовка: раздел ради двух кнопок — лишний клик. Режим держится на
  // инструменте в руке, а не на раскрытом разделе: кнопка сворачивает
  // «Постройку» и берёт инструмент, повторный клик кладёт его — режима без
  // инструмента у них нет (`putDownTool`).
  //
  // «Расчистить» (§12.432): ластик только по завалу — постройку им не снести.
  // Виден, пока на карте есть завал, — и только после первого разбора с
  // клетки (§12.449, `syncRubbleTool`): кнопка в панели завала размечает одну
  // клетку, а эта встаёт рядом с кольцом «новое» — инструмент предлагают, а не
  // суют в руку.
  const rb = mkTool(
    '<span class="sw sw-rubble"></span><span>Расчистить</span>',
    () => takeFlatTool(RUBBLE_TOOL, rb),
  );
  liveTitle(rb, "Только завал: клик или рамка. Постройки не трогает");
  rubbleBtn = rb;
  orders.appendChild(rb);
  syncRubbleTool();

  // «Снести» — полный ластик: снимает один слой с чего угодно (§12.237).
  const er = mkTool(
    '<span class="sw sw-erase"></span><span>Снести</span>',
    () => takeFlatTool(-1, er),
  );
  liveTitle(er, "Снимает верхний слой: постройку до пола, пол до пустоты");
  // Прячется вместе с «Постройкой» (§12.449, `syncTileButtons`): что нельзя
  // построить, того нельзя и разобрать (§12.372), и при пустой палитре
  // сносить нечего — кнопка отвечала бы на клик ничем.
  er.hidden = true;
  eraseBtn = er;
  orders.appendChild(er);

  // Вылазки — **дверь, а не раздел** (сужает §12.66): щелчок ведёт прямо в штаб
  // (§12.71), где рядом стоят состав, прогноз и причина отказа словом. Раздел
  // был лишним экраном на пути к единственному месту, где об отряде вообще
  // что-то решают: всё, что он показывал, стоит в штабе — состав, занятость и
  // таймер в шапке, пауза и снятие правила и «Отозвать» в карточке идущей
  // вылазки, — а отряды переключаются его вкладками (§12.71). §12.101 при этом
  // цел: модал открывается кликом в тулбаре, а не по карте.
  raidDoor = null;
  if ((meta.missions ?? []).length) {
    raidDoor = mkTool(
      doorHtml("raid", "Вылазки"),
      // Дверь стоит и над открытым штабом (§12.301): повторный клик по ней
      // не должен сбрасывать выбранный отряд к первому.
      // А коробку поверх него (§12.308) снимает: дверь подсвечена, и щелчок по
      // ней значит «вернуться в штаб».
      folds(() => (raidWinOpen ? closeOtherWindows("raid") : openRaidWindow())),
    );
    liveTitle(raidDoor, "Кто в какой группе, чем занят и куда его отправить");
  }

  // «Личные дела» (§12.N). Дверь не гаснет никогда: без котов партии не бывает,
  // значит ни ветки в `syncDoors`, ни `.off` ей не нужно. Кота окно выбирает
  // само — выделенного, иначе первого по `id`, — а дальше их листают вкладками.
  // ⚠️ **Своей двери у карты нет** (§12.199): она живёт средней колонкой в
  // штабе, потому что заказ и есть место (§12.198), и выбор заказа с выбором
  // места — один жест. Дверь «Карта» тут была ровно один заход и вела в окно,
  // которое отвечало «где горит» и отсылало тушить в другое окно.
  const files = mkTool(
    doorHtml("dossier", "Личные дела"),
    folds(() => dossierOpen || openDossier(null)),
  );
  liveTitle(files, "Кто каков, что с ним было и чему его выучить");
  filesDoor = files;

  // «Справочник» (§12.204). Дверь не гаснет и не прячется: лор партии не
  // принадлежит и от изученного не зависит — это единственная дверь в тулбаре,
  // у которой ворот нет вовсе. Ведёт она в оглавление, потому что адресата у
  // неё нет: к вещам ведут значки «i» рядом с самими вещами.
  const wiki = mkTool(
    doorHtml("wiki", "Справочник"),
    folds(() => openWikiDoor()),
  );
  liveTitle(wiki, "Что это за мир, кто в нём есть и как всё устроено");
  wikiDoor = wiki;
  // «Настройки» (§12.312): стоит внизу рейки, это не про партию, а про вид и файл.
  setDoor = mkTool(
    doorHtml("settings", "Настройки"),
    folds(() => (setWinOpen ? closeSetWindow() : openSetWindow())),
  );
  setDoor.classList.add("door-end");
  liveTitle(
    setDoor,
    "Звук, свет и партия: сохранить, загрузить, начать заново",
  );
  buildScreenBar();

  // Правила симуляции — не режимы ввода, а тумблеры поведения котов, поэтому
  // они живут отдельно от инструментов и своей подсветкой их не сбивают.
  // С §12.451 — блок внутри «Приказов»: правило и есть приказ, только
  // постоянный. Прячется целиком, пока переключать нечего (§12.387).
  const rules = document.createElement("div");
  rules.className = "sec-body";
  rules.innerHTML = '<div class="tt">Правила</div>';
  orders.appendChild(rules);
  rulesBox = rules;

  // Подсветку кнопки ведёт снимок, а не сам клик (§12.96): правда о правиле
  // живёт в ядре и переживает загрузку партии, а зеркало в виде — нет.
  const auto = mkTool(
    '<span class="sw sw-scrap"></span><span>Убирать сам</span>',
    () => worker.postMessage({ type: "setAutoTidy", on: !autoTidy }),
  );
  auto.classList.add("toggle", "on");
  liveTitle(auto, "Коты свозят лом на склад без разметки");
  rules.appendChild(auto);
  tidyBtn = auto;

  // Второй порог усталости (§12.33). Выключено — коты доработают до нуля и
  // свалятся где стоят: это осознанный выбор игрока гнать базу до упора.
  const care = mkTool(
    '<span class="sw sw-rest"></span><span>Беречь себя</span>',
    () => {
      autoRest = !autoRest;
      care.classList.toggle("on", autoRest);
      worker.postMessage({ type: "setAutoRest", on: autoRest });
    },
  );
  care.classList.add("toggle", "on");
  liveTitle(care, "На исходе сил кот бросает работу и уходит спать");
  rules.appendChild(care);

  // Разделов «Наука» и «Найм» здесь нет с §12.118: оба переехали в окна, как
  // раздел «Производство» до них (§12.105). Реестр — список, из которого
  // выбирают одно из многих, и колонка тулбара для него слишком узка: строка
  // сжимается до многоточия, а метка «вот это новое» уезжает за пределы вида.

  // Раздела «Производство» здесь нет с §12.105: заказ переехал в строку предмета
  // окна «Склад», к своему порогу «делать до N». Правило и разовый заказ — одно
  // решение с двух сторон, и цена у них общая; разложенные по разным экранам,
  // они заставляли игрока держать в голове то, что можно показать рядом.

  // Звук (§12.253) — свой раздел: общий вкл/выкл, громкость и три шины
  // отдельно. Кнопки раздел не складывают: их жмут, чтобы услышать разницу.
  setSettingsBody(document.createElement("div"));
  settingsBody.className = "set-body";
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
  for (const [key, label, max, tip, set] of [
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
  ]) {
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
  ]) {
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

  // Метка сборки (§12.467): мелко и последней — это справка для разбора
  // присланного сейва, а не настройка.
  setBuildIdEl(document.createElement("div"));
  buildIdEl.className = "build-id";
  buildIdEl.textContent = buildLabel();
  game.appendChild(buildIdEl);

  // Раскрыт тот раздел, что был открыт до перестройки; на первом кадре не
  // раскрыт никакой.
  // `null` — это выбор игрока «всё свёрнуто», а не «раздел потерялся», поэтому
  // подстановка палитры его не касается.
  openOnly(
    openSection === null || sections.some((s) => s.title === openSection)
      ? openSection
      : "Постройка",
  );
  selectCursor(); // режим по умолчанию
}
