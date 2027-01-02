//! Замер для геймдизайнера (§12.704): одна строка чисел о партии.

use serde::Serialize;

/// Что с базой прямо сейчас. Графики складывает вид из строк, снятых раз в минуту игры.
#[derive(Serialize)]
pub(crate) struct ProbeSnap {
    /// Сид партии: по нему вид узнаёт, чья это запись.
    pub(crate) run: u64,
    pub(crate) tick: u64,
    pub(crate) cats: CatsProbe,
    /// Сколько котов за каким делом: слова занятий, по алфавиту. Идущие сюда не входят.
    pub(crate) jobs: Vec<(&'static str, u32)>,
    /// `[на складе, на полу и в лапах, обещано покупателю]` по палитре предметов.
    pub(crate) stock: Vec<[i32; 3]>,
    /// Занято и всего мест на складах.
    pub(crate) room: [i32; 2],
    pub(crate) money: i32,
    /// Заработано продажей за всю партию. Потраченное вид выводит: вошли деньги только
    /// так, вышли только покупкой.
    pub(crate) earned: i32,
    pub(crate) fame: i32,
    pub(crate) standing: Vec<i32>,
    pub(crate) energy: Option<LevelProbe>,
    pub(crate) food: Option<LevelProbe>,
    pub(crate) health: Option<LevelProbe>,
    /// Изученные темы — индексы палитры `research:`.
    pub(crate) topics: Vec<usize>,
    /// Взятые цели — индексы `goals:`.
    pub(crate) goals: Vec<usize>,
    /// Сколько раз выполнен каждый заказ, по палитре `missions:`. Хвост нулей не едет.
    pub(crate) raids: Vec<u32>,
    /// Отрядов снаружи.
    pub(crate) trips: u32,
    /// Числа баланса, с которыми партия шла в этот миг, — по `Sim::knob_names` (§12.705).
    pub(crate) rules: Vec<i32>,
}

/// Сколько котов чем занято. В сумме — все коты партии, пленные тоже (`away`).
#[derive(Serialize, Default, Debug, PartialEq, Eq)]
pub(crate) struct CatsProbe {
    pub(crate) work: u32,
    pub(crate) walk: u32,
    /// Спит, лечится.
    pub(crate) rest: u32,
    /// Дремлет: задачи нет, лежанка есть (§12.52, §12.710).
    pub(crate) nap: u32,
    pub(crate) idle: u32,
    pub(crate) away: u32,
}

/// Шкала по всем котам, в процентах полной: средняя и у худшего.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub(crate) struct LevelProbe {
    pub(crate) mean: i32,
    pub(crate) min: i32,
}
