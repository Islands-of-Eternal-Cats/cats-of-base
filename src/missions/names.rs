//! Имя отряда: чем подписан и какое имя можно дать.

/// Самое длинное имя отряда, в символах (§12.300). Имя стоит во вкладке
/// штаба, в строке панели «Отряды» и в чужих подписях («отряд занят: …»), и
/// длинное разламывало бы все три.
pub(crate) const SQUAD_NAME_MAX: usize = 18;

/// Как группа называется на экране (§12.300, §12.524): имя игрока, а без него
/// — номер. «Отрядом» на экране зовутся те, кто пошёл на вылазку.
/// **Одно выражение на снимок и на ворота имени**: «Группа N» — это и подпись, и
/// то, с чем имя игрока не вправе совпасть, и второй экземпляр этой строки в
/// виде разошёлся бы с первым на первой же правке слова.
pub(crate) fn squad_label(n: usize, name: &str) -> String {
    if name.is_empty() {
        format!("Группа {n}")
    } else {
        name.to_string()
    }
}

/// Имя в том виде, в каком его хранят: пробелы по краям сняты, внутри сжаты в
/// один, управляющие символы выброшены. Иначе «Альфа» и «Альфа » — два разных
/// имени, которые на экране не различить.
pub(crate) fn tidy_squad_name(raw: &str) -> String {
    raw.split_whitespace()
        .map(|w| w.chars().filter(|c| !c.is_control()).collect::<String>())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Номер, если имя имеет форму номерной подписи («Группа 3», в любом регистре).
/// Такое имя занято **всегда**, даже когда отряда с этим номером ещё нет: стол
/// построят позже, и две «Группы 5» встанут рядом. Своё же номерное имя —
/// это просто возврат к умолчанию.
pub(crate) fn numbered_as(name: &str) -> Option<usize> {
    let zero = squad_label(0, "");
    let prefix = zero.strip_suffix('0')?.to_lowercase();
    let rest = name.to_lowercase();
    let digits = rest.strip_prefix(&prefix)?;
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// Можно ли дать отряду это имя, уже приведённое `tidy_squad_name` и не
/// номерное (§12.300). `others` — имена прочих отрядов, как их видит игрок
/// (`squad_label`). Пустая строка — «можно»; иначе тег, слово по нему
/// подбирает вид, как у `desk_gate`:
///
/// - `long` — длиннее `SQUAD_NAME_MAX`;
/// - `taken` — так уже зовут другой отряд: две «Альфы» сделали бы
///   бессмысленной подпись «в других отрядах: Альфа», ради которой имя и есть;
/// - `numbered` — имя номерное (`numbered_as`): «Группа 2» у первой группы
///   спорил бы со вторым, а «Группа 5» — с пятой, когда её соберут.
///
/// Сравнение без учёта регистра: «альфа» и «Альфа» глазами одно имя.
pub(crate) fn squad_name_gate(name: &str, others: &[String]) -> &'static str {
    if name.chars().count() > SQUAD_NAME_MAX {
        return "long";
    }
    if numbered_as(name).is_some() {
        return "numbered";
    }
    let low = name.to_lowercase();
    if others.iter().any(|o| o.to_lowercase() == low) {
        return "taken";
    }
    ""
}
