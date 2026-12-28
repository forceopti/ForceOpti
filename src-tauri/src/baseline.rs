use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::models::{BaselineStore, UiPrefs};

pub fn app_data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("ForceOpti")
}

fn baseline_path() -> PathBuf {
    app_data_dir().join("baseline.json")
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

pub fn utc_now_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;

    let mut days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    let mut year: i64 = 1970;
    loop {
        let year_days = if is_leap_year(year) { 366 } else { 365 };
        if days < year_days {
            break;
        }
        days -= year_days;
        year += 1;
    }

    let month_lengths: [i64; 12] = if is_leap_year(year) {
        [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    } else {
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    };

    let mut month = 1;
    for len in month_lengths {
        if days < len {
            break;
        }
        days -= len;
        month += 1;
    }
    let day = days + 1;

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

pub fn load_baseline() -> Option<BaselineStore> {
    let path = baseline_path();
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_baseline(store: &BaselineStore) -> Result<(), String> {
    let dir = app_data_dir();
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Не удалось создать каталог конфигурации: {err}"))?;
    let json = serde_json::to_string_pretty(store)
        .map_err(|err| format!("Не удалось сериализовать baseline.json: {err}"))?;
    fs::write(baseline_path(), json)
        .map_err(|err| format!("Не удалось сохранить baseline.json: {err}"))
}

pub fn apply_scan_to_store(
    existing: Option<BaselineStore>,
    enabled_toggle_ids: &[String],
    force_reset: bool,
) -> (BaselineStore, bool) {
    if !force_reset {
        if let Some(store) = existing {
            return (store, false);
        }
    }

    let mut pre_existing = enabled_toggle_ids.to_vec();
    pre_existing.sort();
    pre_existing.dedup();

    let store = BaselineStore {
        created_at: utc_now_iso(),
        pre_existing_ids: pre_existing,
        applied_by_app_ids: Vec::new(),
    };
    (store, true)
}

pub fn sync_baseline_with_scan(enabled_toggle_ids: &[String], force_reset: bool) -> BaselineStore {
    let existing = if force_reset { None } else { load_baseline() };
    let (store, should_save) = apply_scan_to_store(existing, enabled_toggle_ids, force_reset);
    if should_save {
        let _ = save_baseline(&store);
    }
    store
}

pub fn add_applied_id(store: &mut BaselineStore, id: &str) {
    if !store.applied_by_app_ids.iter().any(|item| item == id) {
        store.applied_by_app_ids.push(id.to_string());
    }
}

pub fn remove_applied_id(store: &mut BaselineStore, id: &str) {
    store.applied_by_app_ids.retain(|item| item != id);
}

pub fn mark_applied_by_app(id: &str) {
    let mut store = load_baseline().unwrap_or_else(|| BaselineStore {
        created_at: utc_now_iso(),
        pre_existing_ids: Vec::new(),
        applied_by_app_ids: Vec::new(),
    });
    add_applied_id(&mut store, id);
    let _ = save_baseline(&store);
}

pub fn unmark_applied_by_app(id: &str) {
    if let Some(mut store) = load_baseline() {
        remove_applied_id(&mut store, id);
        let _ = save_baseline(&store);
    }
}

fn ui_prefs_path() -> PathBuf {
    app_data_dir().join("ui_prefs.json")
}

#[derive(Debug, serde::Deserialize)]
struct RawUiPrefs {
    theme: Option<String>,
    glass: Option<bool>,
}

pub fn parse_ui_prefs(raw: &str) -> UiPrefs {
    let Ok(parsed) = serde_json::from_str::<RawUiPrefs>(raw) else {
        return UiPrefs::default();
    };
    let theme_str = parsed
        .theme
        .as_deref()
        .map(str::trim)
        .unwrap_or("dark")
        .to_ascii_lowercase();

    match theme_str.as_str() {
        "light" => UiPrefs {
            theme: crate::models::UiTheme::Light,
            glass: parsed.glass.unwrap_or(false),
        },
        "glass" => UiPrefs {
            theme: crate::models::UiTheme::Dark,
            glass: parsed.glass.unwrap_or(true),
        },
        _ => UiPrefs {
            theme: crate::models::UiTheme::Dark,
            glass: parsed.glass.unwrap_or(false),
        },
    }
}

pub fn load_ui_prefs() -> UiPrefs {
    let Ok(raw) = fs::read_to_string(ui_prefs_path()) else {
        return UiPrefs::default();
    };
    parse_ui_prefs(&raw)
}

pub fn save_ui_prefs(prefs: &UiPrefs) -> Result<(), String> {
    let dir = app_data_dir();
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Не удалось создать каталог конфигурации: {err}"))?;
    let json = serde_json::to_string_pretty(prefs)
        .map_err(|err| format!("Не удалось сериализовать ui_prefs.json: {err}"))?;
    fs::write(ui_prefs_path(), json)
        .map_err(|err| format!("Не удалось сохранить ui_prefs.json: {err}"))
}

#[cfg(test)]
mod tests {
    use super::{add_applied_id, apply_scan_to_store, remove_applied_id};

    #[test]
    fn baseline_preserves_pre_existing_unless_forced() {
        let initial_enabled = vec![
            "gaming_disable_gamedvr".to_string(),
            "system_disable_uwp_bg".to_string(),
        ];
        let (first, changed) = apply_scan_to_store(None, &initial_enabled, false);
        assert!(changed);
        assert_eq!(first.pre_existing_ids.len(), 2);
        assert!(first.applied_by_app_ids.is_empty());

        let later_enabled = vec!["power_high_performance".to_string()];
        let (second, changed_second) =
            apply_scan_to_store(Some(first.clone()), &later_enabled, false);
        assert!(!changed_second);
        assert_eq!(second.pre_existing_ids, first.pre_existing_ids);

        let (reset, changed_reset) = apply_scan_to_store(Some(second), &later_enabled, true);
        assert!(changed_reset);
        assert_eq!(reset.pre_existing_ids, later_enabled);
        assert!(reset.applied_by_app_ids.is_empty());
    }

    #[test]
    fn applied_by_app_tracks_add_and_remove_without_duplicates() {
        let (mut store, _) = apply_scan_to_store(None, &[], false);
        add_applied_id(&mut store, "power_high_performance");
        add_applied_id(&mut store, "power_high_performance");
        add_applied_id(&mut store, "gaming_disable_gamedvr");
        assert_eq!(
            store.applied_by_app_ids,
            vec![
                "power_high_performance".to_string(),
                "gaming_disable_gamedvr".to_string()
            ]
        );

        remove_applied_id(&mut store, "power_high_performance");
        assert_eq!(
            store.applied_by_app_ids,
            vec!["gaming_disable_gamedvr".to_string()]
        );
    }

    #[test]
    fn ui_prefs_migrates_legacy_glass_and_matte_without_error() {
        use super::parse_ui_prefs;
        use crate::models::{UiPrefs, UiTheme};

        assert_eq!(
            parse_ui_prefs(r#"{"theme":"glass"}"#),
            UiPrefs {
                theme: UiTheme::Dark,
                glass: true,
            }
        );
        assert_eq!(
            parse_ui_prefs(r#"{"theme":"matte"}"#),
            UiPrefs {
                theme: UiTheme::Dark,
                glass: false,
            }
        );
        assert_eq!(
            parse_ui_prefs(r#"{"theme":"light","glass":true}"#),
            UiPrefs {
                theme: UiTheme::Light,
                glass: true,
            }
        );
        assert_eq!(
            parse_ui_prefs(r#"{"theme":"dark"}"#),
            UiPrefs {
                theme: UiTheme::Dark,
                glass: false,
            }
        );
        assert_eq!(parse_ui_prefs("not valid json"), UiPrefs::default());
    }
}
