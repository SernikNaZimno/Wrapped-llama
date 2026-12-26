//! Gdzie aplikacja trzyma swoje dane.

use std::ffi::OsString;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// Przenosi wszystkie dane aplikacji w inne miejsce. Dzięki temu testy nie
/// dotykają prawdziwych czatów użytkownika.
const DATA_DIR_ENV: &str = "WRAPPED_LLAMA_DATA_DIR";

/// Folder wskazany zmienną środowiskową, jeśli jest ustawiona.
pub fn override_dir() -> Option<PathBuf> {
    parse_override(std::env::var_os(DATA_DIR_ENV))
}

/// Folder na bazę i pliki pomocnicze; powstaje przy pierwszym uruchomieniu.
pub fn data_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    let dir = match override_dir() {
        Some(dir) => dir,
        None => app.path().app_data_dir()?,
    };
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn parse_override(value: Option<OsString>) -> Option<PathBuf> {
    value.filter(|value| !value.is_empty()).map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uzywa_folderu_ze_zmiennej() {
        let dir = parse_override(Some(OsString::from(r"D:\Dane testowe\żółw")));
        assert_eq!(dir, Some(PathBuf::from(r"D:\Dane testowe\żółw")));
    }

    #[test]
    fn brak_zmiennej_albo_pusta_oznacza_folder_domyslny() {
        assert_eq!(parse_override(None), None);
        assert_eq!(parse_override(Some(OsString::new())), None);
    }
}
