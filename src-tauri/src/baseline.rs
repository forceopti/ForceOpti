use std::ffi::OsString;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;

use crate::models::{BaselineStore, UiPrefs};

static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(0);
static BASELINE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, PartialEq, Eq)]
pub enum JsonLoadOutcome<T> {
    Loaded(T),
    NotFound,
    Corrupted {
        backup_path: Option<PathBuf>,
        error: String,
    },
    IoError(String),
}

pub fn app_data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("ForceOpti")
}

pub fn corrupt_backup_path(path: &Path) -> PathBuf {
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| OsString::from("config.json"));
    name.push(".corrupt");
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(name),
        _ => PathBuf::from(name),
    }
}

pub fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("Не удалось создать каталог конфигурации: {err}"))?;
        }
    }

    let mut tmp_name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| OsString::from("config.json"));
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    tmp_name.push(format!(".{}.{seq}.tmp", std::process::id()));
    let tmp_path = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(tmp_name),
        _ => PathBuf::from(tmp_name),
    };

    let write_res = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp_path)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Не удалось записать временный файл {}: {err}",
            tmp_path.display()
        ));
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Не удалось атомарно сохранить {}: {err}",
            path.display()
        ));
    }

    Ok(())
}

pub fn load_json_checked<T: DeserializeOwned>(path: &Path) -> JsonLoadOutcome<T> {
    let raw = match fs::read_to_string(path) {
        Ok(content) => content,
        Err(err) if err.kind() == ErrorKind::NotFound => return JsonLoadOutcome::NotFound,
        Err(err) => return JsonLoadOutcome::IoError(err.to_string()),
    };

    match serde_json::from_str::<T>(&raw) {
        Ok(parsed) => JsonLoadOutcome::Loaded(parsed),
        Err(parse_err) => {
            let backup = corrupt_backup_path(path);
            let backup_saved = write_atomic(&backup, &raw).is_ok();
            JsonLoadOutcome::Corrupted {
                backup_path: if backup_saved { Some(backup) } else { None },
                error: parse_err.to_string(),
            }
        }
    }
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

fn format_corrupt_baseline_error(backup_path: Option<&Path>, error: &str) -> String {
    match backup_path {
        Some(backup) => format!(
            "Файл baseline.json повреждён ({error}). Копия сохранена в {}. Исходный снимок не перезаписан.",
            backup.display()
        ),
        None => format!(
            "Файл baseline.json повреждён ({error}). Исходный снимок не перезаписан."
        ),
    }
}

pub fn load_baseline_checked_from(path: &Path) -> JsonLoadOutcome<BaselineStore> {
    load_json_checked(path)
}

pub fn load_baseline_checked() -> JsonLoadOutcome<BaselineStore> {
    let _guard = BASELINE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load_baseline_checked_from(&baseline_path())
}

pub fn needs_baseline_creation() -> bool {
    let _guard = BASELINE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    matches!(
        load_baseline_checked_from(&baseline_path()),
        JsonLoadOutcome::NotFound
    )
}

pub fn load_baseline() -> Option<BaselineStore> {
    match load_baseline_checked() {
        JsonLoadOutcome::Loaded(store) => Some(store),
        _ => None,
    }
}

pub fn save_baseline_to(path: &Path, store: &BaselineStore) -> Result<(), String> {
    let json = serde_json::to_string_pretty(store)
        .map_err(|err| format!("Не удалось сериализовать baseline.json: {err}"))?;
    write_atomic(path, &json)
        .map_err(|err| format!("Не удалось сохранить baseline.json: {err}"))
}

pub fn apply_scan_to_store_with_network(
    existing: Option<BaselineStore>,
    enabled_toggle_ids: &[String],
    network_baseline_initialized: bool,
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
        network_baseline_initialized,
    };
    (store, true)
}

#[cfg(test)]
pub fn apply_scan_to_store(
    existing: Option<BaselineStore>,
    enabled_toggle_ids: &[String],
    force_reset: bool,
) -> (BaselineStore, bool) {
    apply_scan_to_store_with_network(existing, enabled_toggle_ids, false, force_reset)
}

pub fn sync_baseline_with_scan_with_network_at(
    path: &Path,
    enabled_toggle_ids: &[String],
    network_baseline_initialized: bool,
    force_reset: bool,
) -> Result<BaselineStore, String> {
    if force_reset {
        let (store, _) = apply_scan_to_store_with_network(
            None,
            enabled_toggle_ids,
            network_baseline_initialized,
            true,
        );
        save_baseline_to(path, &store)?;
        return Ok(store);
    }

    match load_baseline_checked_from(path) {
        JsonLoadOutcome::Loaded(store) => Ok(store),
        JsonLoadOutcome::NotFound => {
            let (store, _) = apply_scan_to_store_with_network(
                None,
                enabled_toggle_ids,
                network_baseline_initialized,
                false,
            );
            save_baseline_to(path, &store)?;
            Ok(store)
        }
        JsonLoadOutcome::Corrupted { backup_path, error } => {
            Err(format_corrupt_baseline_error(backup_path.as_deref(), &error))
        }
        JsonLoadOutcome::IoError(err) => Err(format!(
            "Не удалось прочитать baseline.json: {err}. Исходный снимок не перезаписан."
        )),
    }
}

#[cfg(test)]
pub fn sync_baseline_with_scan_at(
    path: &Path,
    enabled_toggle_ids: &[String],
    force_reset: bool,
) -> Result<BaselineStore, String> {
    sync_baseline_with_scan_with_network_at(path, enabled_toggle_ids, false, force_reset)
}

pub fn sync_baseline_with_scan_with_network(
    enabled_toggle_ids: &[String],
    network_baseline_initialized: bool,
    force_reset: bool,
) -> Result<BaselineStore, String> {
    let _guard = BASELINE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    sync_baseline_with_scan_with_network_at(
        &baseline_path(),
        enabled_toggle_ids,
        network_baseline_initialized,
        force_reset,
    )
}

pub fn sync_baseline_with_scan(
    enabled_toggle_ids: &[String],
    force_reset: bool,
) -> Result<BaselineStore, String> {
    sync_baseline_with_scan_with_network(enabled_toggle_ids, false, force_reset)
}

pub fn merge_network_baseline_at(
    path: &Path,
    enabled_network_ids: &[String],
) -> Result<Option<BaselineStore>, String> {
    match load_baseline_checked_from(path) {
        JsonLoadOutcome::Loaded(mut store) => {
            if store.network_baseline_initialized {
                return Ok(Some(store));
            }
            for id in enabled_network_ids {
                if !store.applied_by_app_ids.iter().any(|item| item == id)
                    && !store.pre_existing_ids.iter().any(|item| item == id)
                {
                    store.pre_existing_ids.push(id.clone());
                }
            }
            store.pre_existing_ids.sort();
            store.pre_existing_ids.dedup();
            store.network_baseline_initialized = true;
            save_baseline_to(path, &store)?;
            Ok(Some(store))
        }
        JsonLoadOutcome::NotFound => Ok(None),
        JsonLoadOutcome::Corrupted { backup_path, error } => {
            Err(format_corrupt_baseline_error(backup_path.as_deref(), &error))
        }
        JsonLoadOutcome::IoError(err) => Err(format!(
            "Не удалось прочитать baseline.json: {err}. Исходный снимок не перезаписан."
        )),
    }
}

pub fn merge_network_baseline(
    enabled_network_ids: &[String],
) -> Result<Option<BaselineStore>, String> {
    let _guard = BASELINE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    merge_network_baseline_at(&baseline_path(), enabled_network_ids)
}

pub fn add_applied_id(store: &mut BaselineStore, id: &str) {
    if !store.applied_by_app_ids.iter().any(|item| item == id) {
        store.applied_by_app_ids.push(id.to_string());
    }
}

pub fn remove_applied_id(store: &mut BaselineStore, id: &str) {
    store.applied_by_app_ids.retain(|item| item != id);
}

pub fn mark_applied_by_app_at(path: &Path, id: &str) -> Result<(), String> {
    let mut store = match load_baseline_checked_from(path) {
        JsonLoadOutcome::Loaded(s) => s,
        JsonLoadOutcome::NotFound => BaselineStore {
            created_at: utc_now_iso(),
            pre_existing_ids: Vec::new(),
            applied_by_app_ids: Vec::new(),
            network_baseline_initialized: false,
        },
        JsonLoadOutcome::Corrupted { backup_path, error } => {
            return Err(format_corrupt_baseline_error(backup_path.as_deref(), &error));
        }
        JsonLoadOutcome::IoError(err) => {
            return Err(format!(
                "Не удалось прочитать baseline.json: {err}. Исходный снимок не перезаписан."
            ));
        }
    };
    add_applied_id(&mut store, id);
    save_baseline_to(path, &store)
}

pub fn mark_applied_by_app(id: &str) -> Result<(), String> {
    let _guard = BASELINE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    mark_applied_by_app_at(&baseline_path(), id)
}

pub fn unmark_applied_by_app_at(path: &Path, id: &str) -> Result<(), String> {
    match load_baseline_checked_from(path) {
        JsonLoadOutcome::Loaded(mut store) => {
            remove_applied_id(&mut store, id);
            save_baseline_to(path, &store)
        }
        JsonLoadOutcome::NotFound => Ok(()),
        JsonLoadOutcome::Corrupted { backup_path, error } => {
            Err(format_corrupt_baseline_error(backup_path.as_deref(), &error))
        }
        JsonLoadOutcome::IoError(err) => Err(format!(
            "Не удалось прочитать baseline.json: {err}. Исходный снимок не перезаписан."
        )),
    }
}

pub fn unmark_applied_by_app(id: &str) -> Result<(), String> {
    let _guard = BASELINE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    unmark_applied_by_app_at(&baseline_path(), id)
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
    let json = serde_json::to_string_pretty(prefs)
        .map_err(|err| format!("Не удалось сериализовать ui_prefs.json: {err}"))?;
    write_atomic(&ui_prefs_path(), &json)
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

    #[test]
    fn write_atomic_creates_and_replaces_without_leaving_tmp_files() {
        use super::write_atomic;
        use std::fs;

        let dir = std::env::temp_dir().join(format!(
            "forceopti_atomic_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let target = dir.join("config.json");

        write_atomic(&target, r#"{"step":1}"#).expect("first atomic write");
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"step":1}"#);

        write_atomic(&target, r#"{"step":2}"#).expect("second atomic replace");
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"step":2}"#);

        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "leftover .tmp files found");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupted_baseline_creates_corrupt_backup_and_refuses_overwrite() {
        use super::{
            corrupt_backup_path, mark_applied_by_app_at, sync_baseline_with_scan_at,
        };
        use std::fs;

        let dir = std::env::temp_dir().join(format!(
            "forceopti_corrupt_baseline_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let missing = dir.join("fresh_baseline.json");
        let fresh = sync_baseline_with_scan_at(&missing, &["tweak_a".to_string()], false)
            .expect("missing baseline should initialize cleanly");
        assert_eq!(fresh.pre_existing_ids, vec!["tweak_a".to_string()]);
        assert!(missing.exists());

        let broken_path = dir.join("baseline.json");
        let broken_raw = "{broken json";
        fs::write(&broken_path, broken_raw).unwrap();

        let err = sync_baseline_with_scan_at(&broken_path, &["tweak_b".to_string()], false)
            .expect_err("corrupted baseline must not be silently overwritten");
        assert!(err.contains("повреждён"));
        assert!(!err.contains('!'));

        let backup = corrupt_backup_path(&broken_path);
        assert!(backup.exists(), ".corrupt backup must be created");
        assert_eq!(fs::read_to_string(&backup).unwrap(), broken_raw);
        assert_eq!(
            fs::read_to_string(&broken_path).unwrap(),
            broken_raw,
            "original corrupted baseline.json must stay untouched"
        );

        let mark_err = mark_applied_by_app_at(&broken_path, "tweak_c")
            .expect_err("mark_applied_by_app must not overwrite corrupted baseline");
        assert!(mark_err.contains("повреждён"));
        assert_eq!(fs::read_to_string(&broken_path).unwrap(), broken_raw);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_network_baseline_migrates_legacy_file_once_and_preserves_existing() {
        use super::{
            mark_applied_by_app_at, merge_network_baseline_at, sync_baseline_with_scan_with_network_at,
        };
        use std::fs;

        let dir = std::env::temp_dir().join(format!(
            "forceopti_net_baseline_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let legacy_path = dir.join("baseline.json");
        fs::write(
            &legacy_path,
            r#"{
              "created_at": "2026-12-20T10:00:00Z",
              "pre_existing_ids": ["gaming_disable_gamedvr"],
              "applied_by_app_ids": ["net_disable_nagle"]
            }"#,
        )
        .unwrap();

        // First merge should add pre-existing network tweaks that are NOT in applied_by_app_ids.
        let merged = merge_network_baseline_at(
            &legacy_path,
            &[
                "net_disable_nagle".to_string(),
                "net_disable_throttling".to_string(),
            ],
        )
        .expect("legacy merge must succeed")
        .expect("baseline store exists");

        assert!(merged.network_baseline_initialized);
        assert!(merged
            .pre_existing_ids
            .contains(&"gaming_disable_gamedvr".to_string()));
        assert!(merged
            .pre_existing_ids
            .contains(&"net_disable_throttling".to_string()));
        assert!(
            !merged
                .pre_existing_ids
                .contains(&"net_disable_nagle".to_string()),
            "tweak already in applied_by_app_ids must not be reclassified as pre-existing"
        );

        // Second merge must be a no-op once network_baseline_initialized is true.
        let second = merge_network_baseline_at(
            &legacy_path,
            &["net_disable_power_saving".to_string()],
        )
        .expect("second merge must succeed")
        .expect("baseline store exists");
        assert!(
            !second
                .pre_existing_ids
                .contains(&"net_disable_power_saving".to_string()),
            "subsequent scans must not mutate pre_existing_ids"
        );

        // Force reset refreshes both main and network pre_existing_ids and clears applied_by_app_ids.
        mark_applied_by_app_at(&legacy_path, "net_disable_power_saving").unwrap();
        let reset = sync_baseline_with_scan_with_network_at(
            &legacy_path,
            &[
                "gaming_disable_gamedvr".to_string(),
                "net_disable_power_saving".to_string(),
            ],
            true,
            true,
        )
        .expect("force reset must succeed");
        assert!(reset.network_baseline_initialized);
        assert!(reset.applied_by_app_ids.is_empty());
        assert_eq!(
            reset.pre_existing_ids,
            vec![
                "gaming_disable_gamedvr".to_string(),
                "net_disable_power_saving".to_string()
            ]
        );

        // Missing file returns Ok(None) without creating an incomplete baseline.
        let missing = dir.join("missing.json");
        assert!(merge_network_baseline_at(&missing, &["net_disable_nagle".to_string()])
            .unwrap()
            .is_none());
        assert!(!missing.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
