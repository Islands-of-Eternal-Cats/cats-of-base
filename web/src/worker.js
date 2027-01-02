// WebWorker: держит симуляцию (bevy_ecs -> WASM) и крутит фиксированный тик.
//
// Модель времени (§11 concept.md): dt тика постоянный, детерминизм не зависит от
// скорости. Множитель (0/1/5/10) = сколько сим-тиков в реальную секунду. Пауза = 0.
// Постройка теперь через чертежи: игрок тянет рамку, коты строят по тикам.
// Карту шлём при росте её версии (правки игрока + завершённые постройки).

import init, { Sim } from "./wasm/sp_sim.js";
import wasmUrl from "./wasm/sp_sim_bg.wasm?url";

const BASE_TPS = 6; // сим-тиков в секунду на ×1
const SIM_DT_MS = 1000 / BASE_TPS;
const MAX_STEPS_PER_FRAME = 2000;
// Автосохранение (§12.45) — по двум часам сразу, что наступит раньше.
//
// Тики меряют потерю в игровом времени и не зависят от скорости. Но на паузе
// они не идут вовсе, а игрок при этом размечает стройку, шлёт приказы и
// заказывает сделки — то есть меняет ровно то, что лежит в снимке. Поэтому
// вторые часы настенные.
//
// В §11 это не дыра: снимок снимается по `&World` и мир не трогает, поэтому
// момент фотографирования ни на что в симуляции повлиять не может. Настенное
// время решает «когда», а не «что».
const AUTOSAVE_EVERY = 120; // сим-тиков (20 с на ×1)
const AUTOSAVE_EVERY_MS = 20000; // и не реже этого по реальным часам

// Команды, которые мир не меняют: после них сохранять нечего.
const READ_ONLY = new Set([
  "setSpeed",
  "save",
  "trace",
  "record",
  "setBuildTile",
  "setHandAim",
  "setHoverAim",
  "setNearbyPick",
  "setSquadPick",
  "setGoAim",
  "setWorkers",
  "setLootFirst",
  "setStay",
]);

// Запись партии для геймдизайнера (§12.704): раз в столько тиков снимаем замер.
const PROBE_EVERY = 60;
let recording = false;
let sinceProbe = 0;

/// Отослать замер. `start` — мир сменился; `rows` — снятое до его объявления.
function sendProbe(start = false, rows = []) {
  sinceProbe = 0;
  postMessage({
    type: "probe",
    start,
    rows: [...rows, sim.probe()],
    knobs: start ? sim.knob_names() : null,
  });
}

let sim = null;
// Идёт ли настоящая партия (§12.535). Мир, поднятый при загрузке страницы, —
// заглушка за главным меню: в слот автосейва он не пишется никогда, иначе
// затирает партию, которую игрок ещё не успел продолжить.
let live = false;
let speed = 1; // 0 (пауза) | 1 | 5 | 10
let acc = 0;
let last = 0;
let lastMapVersion = -1;
// Какой тайл игрок держит в руке. Нужен только маске правила доступа (§12.111):
// она зависит и от карты, и от чертежей, а те меняются между кадрами, поэтому
// считается каждым кадром заново. -1 = игрок не строит, считать нечего.
let maskTile = -1;
// Инструмент «Разбор завала» (§12.432): тайл `-2` в руке — ластик только по
// завалу. Тот же код в `toolbar/mode.js` (`RUBBLE_TOOL`).
const RUBBLE_TOOL = -2;
// Рамка, которую игрок тянет прямо сейчас; нулевая ширина = рамки нет. Внутри
// неё правило считается с накоплением, как при самой разметке: иначе превью
// обещало бы девять полок из мазка три на три, а разметилось бы восемь.
let maskRect = [0, 0, 0, 0];
// Объект-штамп в руке (§12.162): -1 = игрок держит тайл или ластик, а не
// объект. Держится рядом с `maskTile`, но отдельно — маска у объекта отвечает
// на другой вопрос: не «можно ли сюда тайл», а «встанет ли отсюда весь штамп».
let maskStruct = -1;
// Четверть оборота в руке. Едет вместе с инструментом: поворот меняет и рамку,
// и ответ ворот, значит маску надо пересчитать.
let maskRot = 0;
// Маска штампа считается по всей карте (§12.302) — это штамп на каждую клетку,
// и каждым кадром её не гоняем. Ответ меняется только от объекта и поворота
// в руке, от карты (`map_version`) и от команд игрока (чертёж, постановка):
// ключ ловит первые два, `structStale` — команды.
let structMask = null;
let structKey = "";
let structStale = true;
// Текст рулсета нужен и после старта: из него собирается и новая партия, и
// загруженная — правил в снимке нет и быть не должно (§12.45).
let yamlText = null;
// Аддоны (§12.639): тексты и строки меню. Набор партии называет игрок в меню или само
// сохранение, а склеивает его с рулсетом ядро.
let addons = [];
let sinceSave = 0;
let lastSaveAt = 0;
// Менялся ли мир с последнего снимка. Без этого вкладка, забытая на паузе,
// переписывала бы одно и то же каждые двадцать секунд до конца времён.
let dirty = false;

/// Файл из `assets/`; нет его — пустая строка. Дев-сервер на чужой путь отвечает
/// страницей игры, поэтому HTML — тоже «нет файла».
async function asset(path) {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}${path}`);
    const html = (r.headers.get("content-type") ?? "").includes("text/html");
    return r.ok && !html ? await r.text() : "";
  } catch {
    return "";
  }
}

/// Прочесть аддоны из списка `addons/index.json`. Беда с ними игру не роняет: без
/// списка их просто нет, а сломанный стоит в меню с причиной.
async function loadAddons() {
  let ids = [];
  try {
    ids = JSON.parse((await asset("addons/index.json")) || "[]");
  } catch (err) {
    console.error("addons/index.json", err);
  }
  return Promise.all(
    ids.map(async (id) => {
      const [text, wiki] = await Promise.all([
        asset(`addons/${id}/addon.yaml`),
        asset(`addons/${id}/wiki.md`),
      ]);
      const card = text
        ? Sim.addon_card(yamlText, id, text)
        : { id, label: id, hint: "", error: "файл addon.yaml не загрузился" };
      return { id, text, wiki, card };
    }),
  );
}

/// Рулсет с этим набором аддонов. Чего в игре нет, то названо ошибкой.
function rulesWith(ids) {
  const set = ids.map((id) => {
    const a = addons.find((x) => x.id === id);
    if (!a?.text) throw new Error(`нужен аддон «${id}», а в игре его нет`);
    return a;
  });
  return Sim.with_addons(yamlText, ids, set.map((a) => a.text));
}

function announce(ids, rows) {
  lastMapVersion = sim.map_version();
  sinceSave = 0;
  lastSaveAt = performance.now();
  dirty = false;
  // `tickMs` — сколько реального времени стоит сим-тик на ×1. Виду он нужен на
  // долю тика внутри шага (§12.140): ядро считает шаг тиками, а между тиками
  // кадров десяток, и промежуточные кадры больше считать не по чему. Едет
  // отсюда, потому что модель времени — воркерова: второй копии `BASE_TPS` в
  // `main.js` быть не должно.
  postMessage({
    type: "ready",
    meta: sim.map_meta(),
    map: sim.base_map(),
    tickMs: SIM_DT_MS,
    // Метка сборки ядра (§12.467): по ней сверяют, на каком коде снят сейв.
    build: Sim.build_id(),
    addons: addons.map((a) => a.card),
    // Статьи справочника от аддонов этой партии.
    addonWiki: ids.map((id) => addons.find((a) => a.id === id).wiki),
  });
  if (recording && live) sendProbe(true, rows);
}

async function boot() {
  await init(wasmUrl);
  yamlText = await (
    await fetch(`${import.meta.env.BASE_URL}rulesets/core.yaml`)
  ).text();
  addons = await loadAddons();
  sim = new Sim(yamlText);
  announce([]);
  last = performance.now();
  loop();
}

function loop() {
  const now = performance.now();
  let dt = now - last;
  last = now;
  if (dt > 250) dt = 250;

  if (sim && speed > 0) {
    acc += dt * speed;
    let steps = 0;
    while (acc >= SIM_DT_MS && steps < MAX_STEPS_PER_FRAME) {
      sim.tick();
      if (recording && live && ++sinceProbe >= PROBE_EVERY) sendProbe();
      acc -= SIM_DT_MS;
      steps++;
    }
    sinceSave += steps;
    if (steps > 0) dirty = true;
  } else {
    acc = 0;
  }

  // Снимок кладёт в localStorage главный поток: у воркера его нет вовсе.
  // Проверка снаружи ветки скорости — иначе на паузе она не выполнялась бы
  // никогда, а размеченное игроком терялось бы целиком.
  if (
    live &&
    dirty &&
    (sinceSave >= AUTOSAVE_EVERY || now - lastSaveAt >= AUTOSAVE_EVERY_MS)
  ) {
    sinceSave = 0;
    lastSaveAt = now;
    dirty = false;
    postMessage({ type: "saved", json: sim.save(), auto: true });
  }

  if (sim) {
    const v = sim.map_version();
    if (v !== lastMapVersion) {
      postMessage({ type: "map", map: sim.base_map() });
      lastMapVersion = v;
    }
    // Маска едет вместе со снимком: она про тот же кадр. Пустая (тайл правилу
    // не подчиняется) — не едет вовсе, и рендер не красит ничего.
    let mask = null;
    if (maskStruct >= 0) {
      const key = `${maskStruct}:${maskRot}:${v}`;
      if (structStale || key !== structKey) {
        structMask = sim.structure_buildable(maskStruct, maskRot);
        structKey = key;
        structStale = false;
      }
      mask = structMask;
    } else if (maskTile >= 0) {
      mask = sim.buildable(maskTile, ...maskRect);
    } else if (maskTile === RUBBLE_TOOL) {
      // «Разбор завала» (§12.432): зелёным — неразмеченный завал.
      mask = sim.rubble_mask();
    }
    postMessage({
      type: "snapshot",
      snap: sim.snapshot(),
      mask: mask && mask.length ? mask : null,
      // Что сделает клик по выбранной клетке и почему лежит куча (§12.303):
      // считает ядро и только для клетки под вниманием игрока.
      hand: handAim && {
        key: handAim.key,
        verb: handAim.id ? sim.hand_tag(handAim.id, handAim.x, handAim.y) : "",
        why: sim.pile_why(handAim.x, handAim.y),
        // Чем чинить руину (§12.419, §12.426): `lacks` · `built` · `unseen` · `unknown`.
        fix: sim.fix_why(handAim.x, handAim.y),
      },
      // Что значил бы приказ по клетке под курсором: им красится рамка
      // наведения, пока выбран кот. Тот же `hand_tag`, что у выбранной клетки.
      hover: hoverAim && {
        key: hoverAim.key,
        verb: sim.hand_tag(hoverAim.id, hoverAim.x, hoverAim.y),
      },
    });
  }
  setTimeout(loop, 16);
}

let handAim = null;
let hoverAim = null;

onmessage = (e) => {
  const m = e.data;
  // Любая команда, кроме читающих, делает мир несохранённым — в том числе на
  // паузе, где тиков нет, а разметка есть.
  if (!READ_ONLY.has(m.type)) {
    dirty = true;
    structStale = true;
  }
  if (m.type === "setSpeed") {
    speed = m.speed;
  } else if (m.type === "setNearbyPick") {
    // Кого отметили в «Пошарить рядом» (§12.349): только для прогноза.
    sim?.set_nearby_pick(m.units);
  } else if (m.type === "setSquadPick") {
    // Какие отряды взяты с собой (§12.364): только для прогноза общей вылазки.
    sim?.set_squad_pick(new Int32Array(m.cells));
  } else if (m.type === "setWorkers") {
    // Кому работать на заказе (§12.522): читают прогноз и заявка. `crew` —
    // отряд, для которого выбирали; пустой список — выбирает ядро.
    sim?.set_workers(m.mission, m.units, m.crew);
  } else if (m.type === "setLootFirst") {
    // Что взять первым, если всё не влезет (§12.662); -1 — порядок рулсета.
    sim?.set_loot_first(m.mission, m.item);
  } else if (m.type === "setStay") {
    // Кто из выбранных групп остаётся дома (§12.524): прогноз и заявка.
    sim?.set_stay_pick(m.units);
  } else if (m.type === "setGoAim") {
    // Кто выбран и на какой гекс смотрит (§12.509): для досягаемого и
    // прогноза карточки. Нет гекса или отряда — `i32::MIN`.
    const none = -2147483648;
    sim?.set_go_aim(m.x ?? none, m.y ?? 0, m.q ?? none, m.r ?? 0);
  } else if (m.type === "setHandAim") {
    handAim = m.aim;
  } else if (m.type === "setHoverAim") {
    hoverAim = m.aim;
  } else if (m.type === "setBuildTile") {
    // Инструмент в руке игрока — состояние вида, и живёт оно здесь: ядру он не
    // нужен ни для чего, кроме ответа «где этот тайл поставить можно».
    maskTile = m.tile;
    maskRect = m.rect ?? [0, 0, 0, 0];
    // Тайл и объект взаимно исключают друг друга: в руке одно.
    maskStruct = m.structure ?? -1;
    maskRot = m.rot ?? 0;
  } else if (m.type === "build" && sim) {
    // Один жест игрока = одна рамка = один вызов. Ластик не сносит мгновенно:
    // сначала снимает чертежи в рамке, и только если снимать было нечего —
    // планирует снос, который выполняют коты (см. `plan_demolish_rect` в ядре).
    if (m.tile >= 0) sim.add_blueprint_rect(m.x, m.y, m.w, m.h, m.tile);
    else if (m.tile === RUBBLE_TOOL) sim.clear_rubble_rect(m.x, m.y, m.w, m.h);
    else sim.plan_demolish_rect(m.x, m.y, m.w, m.h);
  } else if (m.type === "place" && sim) {
    // Объект ставится **одним кликом**, без рамки: размер у него свой, и
    // тянуть его мышью значило бы дать игроку выбрать то, что выбрано в
    // рулсете. Решение атомарно — ворота считает фасад (§12.160).
    sim.place_structure(m.structure, m.x, m.y, m.rot);
  } else if (m.type === "dismantle" && sim) {
    // «Разобрать» в панели завала (§12.381): ластик на одну клетку.
    sim.plan_demolish_rect(m.x, m.y, 1, 1);
  } else if (m.type === "fix" && sim) {
    // Обследовать или починить руину (§12.379): что именно, решает сама руина,
    // а исполнителя — раздача, как у чертежа.
    sim.fix_at(m.x, m.y);
  } else if (m.type === "store" && sim) {
    // Разметка уборки: кота не выбираем — как и чертёж, задачу возьмёт любой
    // свободный. Повторный жест по помеченному снимает пометку.
    sim.mark_to_store_rect(m.x, m.y, m.w, m.h);
  } else if (m.type === "setBin" && sim) {
    // Что держать в ящике (§12.195). Ворота одни — у клетки должен быть ярус, —
    // и считает их фасад: второй экземпляр в JS однажды покажет живой значок
    // там, где ядро откажет.
    sim.set_bin(m.x, m.y, m.item, m.on);
  } else if (m.type === "setAutoTidy" && sim) {
    sim.set_auto_tidy(m.on);
  } else if (m.type === "setAutoRest" && sim) {
    // Второй порог усталости: бросает ли кот работу, когда бодрость на исходе
    // (см. `set_auto_rest` в ядре, §12.33). Выключение никого не будит.
    sim.set_auto_rest(m.on);
  } else if (m.type === "move" && sim) {
    sim.command_at(m.id, m.x, m.y);
  } else if (m.type === "scavenge" && sim) {
    // «Пошарить рядом» (§12.349): свободные коты без стола и слота. Ворота и
    // прогноз считает ядро.
    sim.scavenge(m.mission, m.units, m.site ?? -1);
  } else if (m.type === "launchNodes" && sim) {
    // Общая вылазка нескольких отрядов (§12.364): клетки столов плоским
    // списком, первый — ведущий.
    sim.launch_nodes(m.mission, new Int32Array(m.cells), m.units ?? [], m.site);
  } else if (m.type === "sortie" && sim) {
    // Выход наружу без заказа (§12.498): отряды (клетки столов плоским
    // списком) и свободные коты; `site` — гекс, куда идти, `-1` — стоять у
    // порога.
    sim.sortie(new Int32Array(m.cells ?? []), m.units ?? [], m.site ?? -1);
  } else if (m.type === "fieldGo" && sim) {
    // Полевой отряд (§12.498): идти на гекс и стоять. Ворота — в ядре.
    sim.field_go(m.x, m.y, m.site);
  } else if (m.type === "fieldOrder" && sim) {
    // Полевой отряд: идти к заказу и выполнить его.
    sim.field_order(m.x, m.y, m.mission, m.site ?? -1);
  } else if (m.type === "fieldHome" && sim) {
    // Полевой отряд: домой.
    sim.field_home(m.x, m.y);
  } else if (m.type === "launch" && sim) {
    // **Узел заменяет выбор отряда** (§12.61): состав живёт на клетке рации, и
    // кнопка адресуется узлом, а не списком котов. С двумя узлами иначе не
    // сказать, чей отряд идёт. Состав, не подходящий заказу, ядро отклоняет
    // само — второй проверки в JS быть не должно.
    // `site` — куда идти (§12.198). У обычного заказа место своё, и вид его не
    // называет: `-1` значит «не назван», и ядро берёт место самого заказа. У
    // зачистки это и есть решение игрока — какой очаг тушить первым.
    sim.launch_node(m.mission, m.x, m.y, m.site ?? -1);
  } else if (m.type === "setDuty" && sim) {
    // Обязанность группы (§12.673) — правило, а не заявка: в поле её отправляет
    // ядро, каждым тиком, пока есть посильная цель.
    sim.set_duty(m.mission, m.x, m.y, m.on);
  } else if (m.type === "setScout" && sim) {
    // Разведка видимых «?» (§12.675) — такая же обязанность, но заказа у неё нет.
    sim.set_scout(m.x, m.y, m.on);
  } else if (m.type === "moveFloor" && sim) {
    // Граница репутации (§12.674) — одна на все группы с обязанностями.
    sim.move_floor(m.faction, m.up);
  } else if (m.type === "dropFloor" && sim) {
    sim.drop_floor(m.faction);
  } else if (m.type === "dropDuties" && sim) {
    sim.drop_duties(m.x, m.y);
  } else if (m.type === "renameSquad" && sim) {
    // Имя отряда (§12.300). Ворота имени — в ядре: ответ уезжает обратно тегом,
    // и вид называет отказ словом у самого поля, а не гасит его молча.
    const why = sim.rename_squad(m.x, m.y, m.name);
    postMessage({ type: "renamed", x: m.x, y: m.y, name: m.name, why });
  } else if (m.type === "cancelMission" && sim) {
    // По столу отряда (§12.315): у стола вылазка всегда одна, а по заказу две
    // зачистки разных очагов не различить.
    // Вылазка свободных котов стола не держит (§12.349) — по заказу.
    if (m.def != null) sim.cancel_mission(m.def);
    else sim.cancel_mission_at(m.x, m.y);
  } else if (m.type === "research" && sim) {
    // Тема — разметка работы: кота не выбираем, за неё сядет ближайший, кому
    // хватает «Науки» (см. `start_research` в ядре, §12.26). Платит склад.
    sim.start_research(m.topic);
  } else if (m.type === "cancelResearch" && sim) {
    sim.cancel_research(m.topic);
  } else if (m.type === "craft" && sim) {
    // Заказ — разметка работы со счётчиком штук: кота не выбираем, к верстаку
    // встанет ближайший свободный (см. `start_craft` в ядре, §12.30). Склад
    // платит за каждую штуку отдельно, поэтому пустой склад заявку не отменяет —
    // заказ ждёт материала.
    sim.start_craft(m.recipe, m.count);
  } else if (m.type === "setStock" && sim) {
    // Порог — **правило, а не заказ** (§12.64): команда пишет число, а заказы
    // заводит и снимает ядро каждым тиком. Отсюда и отсутствие пары «отменить»:
    // ноль и есть отмена.
    sim.set_stock(m.recipe, m.min);
  } else if (m.type === "cancelCraft" && sim) {
    // **По клетке** (§12.96): заказов на один рецепт бывает несколько, и рецепт
    // их больше не различает, — а ячейка различает полностью. Довод против
    // номера строки прежний: порядок сущностей в ядре недетерминирован, и
    // закрывшийся сосед сдвинул бы номера под курсором игрока.
    sim.cancel_craft(m.x, m.y);
  } else if (m.type === "teach" && sim) {
    // Обучение адресно: игрок решает судьбу конкретного кота, а не размечает
    // работу базе (см. `teach` в ядре, §12.18).
    sim.teach(m.id, m.skill);
  } else if (m.type === "unteach" && sim) {
    // Снять с учёбы: с §12.84 обучение — приписка, и без своей команды отменить
    // её можно было только приказом «иди туда», то есть побочным действием.
    sim.unteach(m.id);
  } else if (m.type === "setSelfStudy" && sim) {
    // Галочка «учиться в простое» (§12.314): правило на кота и навык. Сажает по
    // нему ядро — последним перед дремотой и только к свободному учителю.
    sim.set_self_study(m.id, m.skill, m.on);
  } else if (m.type === "setOutfit" && sim) {
    // Приписка снаряжения (§12.268): «этот кот носит …». За вещью кот сходит
    // сам; снятие роняет надетое под ноги. Личную вещь ворота не пустят.
    sim.set_outfit(m.id, m.item, m.on);
  } else if (m.type === "setKit" && sim) {
    // Ячейка пояса или место рюкзака (§12.499, §12.665): что кот носит в поле. Приписка, как у
    // снаряжения: добирает кот сам, лишнее кладёт под ноги.
    sim.set_kit(m.id, m.slot, m.item, m.count);
  } else if (m.type === "enlist" && sim) {
    // Зачисление в отряд узла — адресно (§12.61): это
    // конфигурация, которая переживает вылазку, а не разовый выбор перед уходом.
    sim.enlist(m.id, m.x, m.y);
  } else if (m.type === "dismiss" && sim) {
    // Вычёркивание мира не трогает: ушедшего держит `Squad`, а не состав узла.
    sim.dismiss(m.id);
  } else if (m.type === "newSquad" && sim) {
    // Отряд — группа котов, не постройка (§12.469); с §12.504 он собирается
    // из отмеченных свободных котов, пустой заготовки вид не заводит.
    if (m.units?.length) sim.new_squad_of(m.units);
    else sim.new_squad();
  } else if (m.type === "deleteSquad" && sim) {
    sim.delete_squad(m.x, m.y);
  } else if (m.type === "setRole" && sim) {
    // Специализация кота (§12.475): "" · "radio" · "science".
    sim.set_role(m.id, m.role ?? "");
  } else if (m.type === "trade" && sim) {
    // Сделка с внешним миром (см. `trade` в ядре, §12.44). Курс фиксируется
    // здесь и сейчас, покупка платится сразу, а товар едет `lead` тиков.
    // Команды отмены нет намеренно: деньги ушли, как уходят образцы за тему.
    sim.trade(m.faction, m.item, m.count, m.buying);
  } else if (m.type === "setSale" && sim) {
    // Порог автопродажи — **правило, а не сделка** (§12.87): команда пишет
    // число, а заявки подаёт ядро каждым тиком, пока есть излишек. Ноль и есть
    // снятие, как у порога производства. Адресат — та же пара «фракция +
    // предмет», по которой продают руками: у продажи есть сторона, и выбирает
    // её игрок, а не «кто в этот тик даёт больше».
    sim.set_sale(m.faction, m.item, m.keep);
  } else if (m.type === "setSalvage" && sim) {
    // Второй адресат **того же** правила (§12.115): пишется в тот же слот, что
    // и порог сбыта, поэтому «разбирать сверх N» стирает «продавать сверх K»
    // вместе с покупателем. Два правила на один излишек спорили бы за один и
    // тот же предмет, и кто победит, решал бы порядок вызовов в ядре.
    sim.set_salvage_rule(m.item, m.keep);
  } else if (m.type === "setFavorite" && sim) {
    // Избранное — закладка, а не правило (§12.100): она поднимает строку наверх
    // окна «Склад» и больше ничего не делает. Ворот у неё нет вовсе, поэтому
    // закрепить можно и то, чем не торгует никто.
    sim.set_favorite(m.item, m.on);
  } else if (m.type === "setHidden" && sim) {
    // Третья закладка «Ресурсов» (§12.418): глазик уводит строку в группу
    // «Скрытые». Механики не трогает, ворот нет — как у избранного.
    sim.set_hidden(m.item, m.on);
  } else if (m.type === "setTicker" && sim) {
    // Тикер — вторая закладка и другой вопрос (§12.100): строка уезжает лентой
    // на главный экран, и там по ней торгуют в один клик. Сторона поэтому
    // обязательна и проверяется прайсом — теми же воротами, что у `set_sale`.
    sim.set_ticker(m.item, m.faction, m.on);
  } else if (m.type === "hire" && sim) {
    // Известность открывает кандидата, платит склад (см. `hire` в ядре, §12.24).
    sim.hire(m.recruit);
  } else if (m.type === "save" && sim) {
    // Один запрос, два адресата: `toSlot` — это уход со вкладки (пишем в
    // хранилище), без него — кнопка «Сохранить в файл».
    if (m.toSlot && !live) return; // за меню заглушка (§12.535)
    if (m.toSlot) {
      sinceSave = 0;
      lastSaveAt = performance.now();
      dirty = false;
    }
    postMessage({ type: "saved", json: sim.save(), auto: !!m.toSlot });
  } else if (m.type === "load" && yamlText) {
    // Снимок собирается в мир из **того же** рулсета: правил в нём нет (§12.45).
    // Отказ — это чужая версия формата или чужой рулсет, и он именно отказ:
    // молча загруженная чужая партия была бы тихо другим миром.
    try {
      const ids = Sim.addons_of(m.json);
      sim = Sim.load(rulesWith(ids), m.json);
      live = true;
      announce(ids);
    } catch (err) {
      postMessage({
        type: "loadFailed",
        message: String((err && err.message) || err),
        slot: !!m.slot,
      });
    }
  } else if (m.type === "newGame" && yamlText) {
    // Режим партии (§12.465): `challenge` — испытание со сроком, иначе
    // свободная игра. Ставится до первого тика и дальше не меняется.
    // Сид партии (§12.619) бросает вид, один раз: ядро случайности не знает.
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const ids = m.addons ?? [];
    try {
      sim = Sim.new_game(rulesWith(ids), m.mode === "challenge", seed);
    } catch (err) {
      // Порознь аддоны проверены при старте, а вместе могут и не сойтись (§12.639).
      postMessage({ type: "newFailed", message: String(err?.message || err) });
      return;
    }
    live = true;
    // Обжитая база (§12.501): пролог проходит автопилот ядра, порциями — между
    // ними главный поток рисует полоску. Тиков воркера в это время нет: цикл
    // синхронный, и таймер тика встанет в очередь за ним.
    const rows = [];
    if (m.settled) {
      if (recording) rows.push(sim.probe());
      while (!sim.settle_step(recording ? PROBE_EVERY : 200)) {
        postMessage({ type: "settling", share: sim.settle_share() });
        if (recording) rows.push(sim.probe());
      }
    }
    announce(ids, rows);
  } else if (m.type === "record") {
    recording = true;
  } else if (m.type === "tune") {
    // Ползунки геймдизайнера (§12.705). Замер сразу: на паузе тиков нет, а окно ждёт
    // ответа, и на графике правка стоит в свой тик.
    try {
      sim.tune(m.names, new Int32Array(m.values));
      sendProbe();
    } catch (err) {
      postMessage({ type: "tuneFailed", message: String(err?.message || err) });
    }
  } else if (m.type === "trace" && sim) {
    postMessage({ type: "traced", text: sim.trace() });
  }
};

boot().catch((err) =>
  postMessage({ type: "error", message: String((err && err.stack) || err) }),
);
