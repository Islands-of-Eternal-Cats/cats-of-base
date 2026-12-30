//! Партия целиком: снимок и его загрузка, журнал команд, метка сборки, автопилот
//! обжитой базы (§12.45, §12.501).

use super::Sim;
use crate::components::*;
use crate::movement::note_clutter;
use crate::save::{FORMAT, SaveFile, capture, restore};
use bevy_ecs::prelude::*;
use bevy_ecs::system::RunSystemOnce;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Sim {
    /// Собрать мир из снимка — с ошибкой обычной строкой.
    ///
    /// Отделено от `load` намеренно: `JsValue` вне wasm не собирается вовсе
    /// (паника прямо в конструкторе), поэтому отказы, которые нужно уметь
    /// проверять тестами, обязаны существовать до превращения в него.
    pub(crate) fn load_from(ruleset_yaml: &str, save_json: &str) -> Result<Sim, String> {
        let file: SaveFile =
            serde_json::from_str(save_json).map_err(|e| format!("save parse error: {e}"))?;
        if file.version != FORMAT {
            return Err(format!(
                "сохранение от другой версии игры (формат {}, нужен {FORMAT})",
                file.version
            ));
        }
        let mut sim = Sim::new(ruleset_yaml).map_err(|_| "рулсет не читается".to_string())?;
        if file.ruleset != sim.ruleset {
            return Err("сохранение снято на другом рулсете: правила изменились, \
                        и старая партия в них уже не та"
                .to_string());
        }
        restore(&mut sim.world, &file);
        // Снимок старше §12.376 шкалы «дошли» не везёт — добираем по миру.
        let _ = sim.world.run_system_once(crate::seen::note_reached);
        // Завал в снимок не идёт (`BaseMap::drag`) — считаем его из
        // восстановленных куч, как конструктор из стартовых.
        let _ = sim.world.run_system_once(note_clutter);
        // Вещи едут в снимке своими сущностями (§12.317); сверка тут ничего не
        // меняет, пока снимок цел, и чинит его, если он снят с расхождением.
        crate::things::reconcile_world(&mut sim.world);
        // Снимок старше §12.320 разведанных участков не везёт (`#[serde(default)]`):
        // добираем их по самому миру — открытым заказам и очагам. Историю
        // («был открыт, а теперь закрыт») старый снимок не знает и знать не может.
        sim.note_sites();
        // Старый снимок (до §12.469) отрядов не знает: заводим их по столам.
        sim.adopt_tables();
        Ok(sim)
    }

    /// Поставить режим партии (§12.465). Зовут конструктор новой партии и
    /// тесты — до первого тика: на середине партии смена режима означала бы
    /// срок, отсчитанный от тика, которого игрок не видел.
    pub(crate) fn set_mode(&mut self, mode: GameMode) {
        *self.world.resource_mut::<GameMode>() = mode;
    }

    /// Новая партия «с обжитой базы» (§12.501): тот же `new_game`, а пролог
    /// проходит автопилот — порциями по `ticks` через `settle_step`.
    /// Возвращает `true`, когда база отдана игроку.
    pub fn settle_step(&mut self, ticks: u32) -> bool {
        self.settle_ticks(ticks)
    }

    /// Доля пройденного прогона автопилота (§12.501), для полоски
    /// «Обживаемся…»: тик против потолка `SETTLE_LIMIT`. Подача, а не механика.
    pub fn settle_share(&self) -> f64 {
        let tick = self.world.resource::<SimTime>().tick;
        (tick as f64 / crate::prologue::SETTLE_LIMIT as f64).min(1.0)
    }

    /// Метка сборки ядра (§12.467): из какого кода собран этот WASM. Та же
    /// строка уходит в снимок партии полем `build`.
    pub fn build_id() -> String {
        crate::save::BUILD.to_string()
    }

    /// Снять снимок партии (§12.45). Наружу — JSON-текст: главный поток кладёт
    /// его в `localStorage` или отдаёт файлом, воркеру хранить нечем.
    pub fn save(&self) -> Result<String, JsValue> {
        let mut file = capture(&self.world, self.ruleset);
        file.addons = self.addons.clone();
        serde_json::to_string(&file)
            .map_err(|e| JsValue::from_str(&format!("save serialize error: {e}")))
    }

    /// Собрать мир из снимка. Правила берутся из рулсета — в снимке их нет и
    /// быть не должно (§12.45), — поэтому текст YAML нужен и здесь.
    ///
    /// Два отказа, и оба явные: чужая версия формата и чужой рулсет. Индексы
    /// палитр лежат в снимке числами, а имена — только в YAML, поэтому загрузка
    /// снимка от другого контента дала бы не ошибку, а тихо другой мир.
    pub fn load(ruleset_yaml: &str, save_json: &str) -> Result<Sim, JsValue> {
        Sim::load_from(ruleset_yaml, save_json).map_err(|e| JsValue::from_str(&e))
    }

    /// Какие аддоны нужны этому сохранению (§12.639). Спрашивают до `load`: из них
    /// собирают рулсет. У нечитаемого файла набор пуст, а отказ назовёт сам `load`.
    pub fn addons_of(save_json: &str) -> Vec<String> {
        crate::addons::of_save(save_json)
    }

    /// Рулсет с аддонами: `ids[i]` — папка, `texts[i]` — её `addon.yaml`. Пустой набор
    /// возвращает текст как есть, и сохранения без аддонов остаются верны.
    pub fn with_addons(
        core: &str,
        ids: Vec<String>,
        texts: Vec<String>,
    ) -> Result<String, JsValue> {
        let set: Vec<_> = ids.into_iter().zip(texts).collect();
        crate::addons::merge(core, &set).map_err(|e| JsValue::from_str(&e))
    }

    /// Строка аддона для меню: имя, пояснение и ошибка, с которой его не включить.
    pub fn addon_card(core: &str, id: &str, text: &str) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&crate::addons::card(core, id, text))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Отладочный журнал команд — «как игрок дошёл до такого состояния»
    /// (§12.45). Партию он не восстанавливает и источником правды не является.
    pub fn trace(&self) -> String {
        self.world
            .resource::<Trace>()
            .0
            .iter()
            .map(|e| format!("{}\t{}", e.tick, e.cmd))
            .collect::<Vec<_>>()
            .join("\n")
    }
}
