use std::fs;
use std::path::PathBuf;

use serde::Deserialize;

use crate::baseline::{app_data_dir, utc_now_iso};
use crate::models::{
    BackupPrefs, BackupServiceState, BackupStatus, CommandResult, RestorePointOutcome,
    RestorePointResult,
};
use crate::powershell;

const BACKUP_STATUS_SCRIPT: &str = r#"
$hasCmd = [bool](Get-Command Checkpoint-Computer -ErrorAction SilentlyContinue)
$vss = Get-Service -Name 'VSS' -ErrorAction SilentlyContinue
$vssExists = ($null -ne $vss)
$vssStart = if ($vss) { [string]$vss.StartType } else { '' }
$srKey = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\SystemRestore' -ErrorAction SilentlyContinue
$rpInterval = if ($srKey -and $null -ne $srKey.RPSessionInterval) { [int]$srKey.RPSessionInterval } else { $null }

$rpCount = 0
$lastTime = $null
$lastDesc = $null
$queryErr = $null

try {
  $rps = @(Get-CimInstance -Namespace 'root\default' -ClassName 'SystemRestore' -ErrorAction Stop | Sort-Object -Property SequenceNumber -Descending)
  $rpCount = $rps.Count
  if ($rpCount -gt 0) {
    $latest = $rps[0]
    $lastDesc = if ($latest.Description) { [string]$latest.Description } else { 'Точка восстановления Windows' }
    $rawTime = $latest.CreationTime
    if ($rawTime -is [datetime]) {
      $lastTime = $rawTime.ToString('yyyy-MM-dd HH:mm')
    } elseif ($null -ne $rawTime) {
      $strTime = [string]$rawTime
      try {
        $dt = [System.Management.ManagementDateTimeConverter]::ToDateTime($strTime)
        $lastTime = $dt.ToString('yyyy-MM-dd HH:mm')
      } catch {
        $lastTime = $strTime
      }
    }
  }
} catch {
  $queryErr = $_.Exception.Message
}

$out = [pscustomobject]@{
  has_checkpoint_cmd = [bool]$hasCmd
  vss_exists = [bool]$vssExists
  vss_start_type = $vssStart
  rp_session_interval = $rpInterval
  restore_points_count = [int]$rpCount
  last_creation_time = $lastTime
  last_description = $lastDesc
  query_error = $queryErr
}
ConvertTo-Json -InputObject $out -Compress -Depth 3
"#;

fn backup_prefs_path() -> PathBuf {
    app_data_dir().join("backup_prefs.json")
}

pub fn parse_backup_prefs(raw: &str) -> BackupPrefs {
    serde_json::from_str::<BackupPrefs>(raw).unwrap_or_default()
}

pub fn load_backup_prefs() -> BackupPrefs {
    let Ok(raw) = fs::read_to_string(backup_prefs_path()) else {
        return BackupPrefs::default();
    };
    parse_backup_prefs(&raw)
}

pub fn save_backup_prefs(prefs: &BackupPrefs) -> Result<(), String> {
    let dir = app_data_dir();
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Не удалось создать каталог конфигурации: {err}"))?;
    let json = serde_json::to_string_pretty(prefs)
        .map_err(|err| format!("Не удалось сериализовать backup_prefs.json: {err}"))?;
    fs::write(backup_prefs_path(), json)
        .map_err(|err| format!("Не удалось сохранить backup_prefs.json: {err}"))
}

pub fn sanitize_description(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && *c != '\'' && *c != '`')
        .collect::<String>()
        .trim()
        .chars()
        .take(80)
        .collect();

    if cleaned.is_empty() {
        "ForceOpti Auto Backup".to_string()
    } else {
        cleaned
    }
}

fn build_create_restore_point_script(safe_desc: &str) -> String {
    format!(
        r#"
$ErrorActionPreference = 'Stop'
if (-not (Get-Command Checkpoint-Computer -ErrorAction SilentlyContinue)) {{
  Write-Output 'FORCEOPTI_BACKUP_DISABLED:Командлет Checkpoint-Computer отсутствует на этой сборке Windows.'
  exit 0
}}
$vss = Get-Service -Name 'VSS' -ErrorAction SilentlyContinue
if (-not $vss -or ([string]$vss.StartType -eq 'Disabled')) {{
  Write-Output 'FORCEOPTI_BACKUP_DISABLED:Служба теневого копирования (VSS) отключена или отсутствует.'
  exit 0
}}
try {{
  if (Get-Command Enable-ComputerRestore -ErrorAction SilentlyContinue) {{
    Enable-ComputerRestore -Drive "$env:SystemDrive\" -ErrorAction SilentlyContinue | Out-Null
  }}
  $warnings = @()
  Checkpoint-Computer -Description '{safe_desc}' -RestorePointType 'MODIFY_SETTINGS' -WarningVariable +warnings -WarningAction SilentlyContinue
  if ($warnings -and $warnings.Count -gt 0) {{
    $warnText = ($warnings | ForEach-Object {{ [string]$_ }}) -join ' '
    Write-Output "FORCEOPTI_BACKUP_WARN:$warnText"
  }} else {{
    Write-Output 'FORCEOPTI_BACKUP_OK:Точка восстановления успешно создана.'
  }}
}} catch {{
  Write-Output "FORCEOPTI_BACKUP_ERR:$($_.Exception.Message)"
}}
"#
    )
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| haystack.contains(n))
}

pub fn classify_restore_point_output(
    cmd_res: CommandResult,
    executed_cmd: String,
    now_iso: String,
) -> RestorePointResult {
    let stdout_trim = cmd_res.stdout.trim();
    let stderr_trim = cmd_res.stderr.trim();

    if let Some(ok_msg) = stdout_trim.strip_prefix("FORCEOPTI_BACKUP_OK:") {
        let msg = ok_msg.trim();
        let final_msg = if msg.is_empty() {
            "Точка восстановления успешно создана.".to_string()
        } else {
            msg.to_string()
        };
        return RestorePointResult {
            success: true,
            warning: false,
            outcome: RestorePointOutcome::Created,
            message_ru: final_msg.clone(),
            stdout: final_msg,
            stderr: String::new(),
            executed_cmd,
            created_at: Some(now_iso),
        };
    }

    if let Some(disabled_msg) = stdout_trim.strip_prefix("FORCEOPTI_BACKUP_DISABLED:") {
        let msg = disabled_msg.trim();
        let final_msg = if msg.is_empty() {
            "Защита системы (VSS) отключена или недоступна на этой сборке Windows.".to_string()
        } else {
            msg.to_string()
        };
        return RestorePointResult {
            success: false,
            warning: true,
            outcome: RestorePointOutcome::WarnDisabled,
            message_ru: final_msg.clone(),
            stdout: String::new(),
            stderr: final_msg,
            executed_cmd,
            created_at: None,
        };
    }

    let raw_detail = stdout_trim
        .strip_prefix("FORCEOPTI_BACKUP_WARN:")
        .or_else(|| stdout_trim.strip_prefix("FORCEOPTI_BACKUP_ERR:"))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            if !stderr_trim.is_empty() {
                stderr_trim.to_string()
            } else if !stdout_trim.is_empty() {
                stdout_trim.to_string()
            } else {
                "Не удалось создать точку восстановления Windows.".to_string()
            }
        });

    let lower = raw_detail.to_lowercase();

    if contains_any(
        &lower,
        &[
            "1440",
            "24 hour",
            "24 час",
            "already been created",
            "уже была создана",
            "frequency",
            "частот",
        ],
    ) {
        let msg = "Сработал 24-часовой лимит Windows: свежая точка восстановления уже существует.".to_string();
        return RestorePointResult {
            success: false,
            warning: true,
            outcome: RestorePointOutcome::WarnRateLimited,
            message_ru: msg,
            stdout: String::new(),
            stderr: raw_detail,
            executed_cmd,
            created_at: None,
        };
    }

    if contains_any(
        &lower,
        &[
            "access is denied",
            "отказано в доступе",
            "administrator",
            "администратор",
            "0x80070005",
        ],
    ) {
        let msg = "Точка восстановления не создана: требуются права администратора.".to_string();
        return RestorePointResult {
            success: false,
            warning: true,
            outcome: RestorePointOutcome::WarnNoAdmin,
            message_ru: msg,
            stdout: String::new(),
            stderr: raw_detail,
            executed_cmd,
            created_at: None,
        };
    }

    if contains_any(
        &lower,
        &[
            "disabled",
            "отключ",
            "0x80042302",
            "0x8004230f",
            "1058",
            "system protection",
            "защита системы",
            "vss",
            "service cannot be started",
            "не удается запустить службу",
            "не удаётся запустить службу",
            "недоступ",
        ],
    ) {
        let msg = "Защита системы или служба VSS отключена — точка восстановления пропущена.".to_string();
        return RestorePointResult {
            success: false,
            warning: true,
            outcome: RestorePointOutcome::WarnDisabled,
            message_ru: msg,
            stdout: String::new(),
            stderr: raw_detail,
            executed_cmd,
            created_at: None,
        };
    }

    if cmd_res.success && stdout_trim.is_empty() && stderr_trim.is_empty() {
        let msg = "Точка восстановления успешно создана.".to_string();
        return RestorePointResult {
            success: true,
            warning: false,
            outcome: RestorePointOutcome::Created,
            message_ru: msg.clone(),
            stdout: msg,
            stderr: String::new(),
            executed_cmd,
            created_at: Some(now_iso),
        };
    }

    RestorePointResult {
        success: false,
        warning: true,
        outcome: RestorePointOutcome::WarnFailed,
        message_ru: raw_detail.clone(),
        stdout: String::new(),
        stderr: raw_detail,
        executed_cmd,
        created_at: None,
    }
}

pub fn create_restore_point(is_admin: bool, description: &str) -> RestorePointResult {
    let safe_desc = sanitize_description(description);
    let executed_cmd = format!(
        "Checkpoint-Computer -Description '{safe_desc}' -RestorePointType 'MODIFY_SETTINGS'"
    );

    if !is_admin {
        let msg = "Точка восстановления не создана: требуются права администратора.".to_string();
        return RestorePointResult {
            success: false,
            warning: true,
            outcome: RestorePointOutcome::WarnNoAdmin,
            message_ru: msg.clone(),
            stdout: String::new(),
            stderr: msg,
            executed_cmd,
            created_at: None,
        };
    }

    let script = build_create_restore_point_script(&safe_desc);
    let cmd_res = powershell::run_powershell(&script);
    classify_restore_point_output(cmd_res, executed_cmd, utc_now_iso())
}

#[derive(Debug, Deserialize)]
struct RawBackupStatusJson {
    #[serde(default)]
    has_checkpoint_cmd: bool,
    #[serde(default)]
    vss_exists: bool,
    #[serde(default)]
    vss_start_type: String,
    #[serde(default)]
    rp_session_interval: Option<i64>,
    #[serde(default)]
    restore_points_count: usize,
    #[serde(default)]
    last_creation_time: Option<String>,
    #[serde(default)]
    last_description: Option<String>,
    #[serde(default)]
    query_error: Option<String>,
}

pub fn format_wmi_dmtf_if_needed(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() >= 14
        && chars[..12].iter().all(|c| c.is_ascii_digit())
        && (chars.get(14) == Some(&'.') || chars.len() == 14)
    {
        let y: String = chars[0..4].iter().collect();
        let mo: String = chars[4..6].iter().collect();
        let d: String = chars[6..8].iter().collect();
        let h: String = chars[8..10].iter().collect();
        let mi: String = chars[10..12].iter().collect();
        return format!("{y}-{mo}-{d} {h}:{mi}");
    }
    trimmed.to_string()
}

pub fn parse_backup_status_json(
    raw_json: &str,
    is_admin: bool,
    checked_at: String,
) -> BackupStatus {
    let parsed: RawBackupStatusJson = match serde_json::from_str(raw_json) {
        Ok(v) => v,
        Err(err) => {
            return BackupStatus {
                service_state: BackupServiceState::Unavailable,
                service_label_ru: "Ошибка чтения".to_string(),
                service_detail_ru: format!("Не удалось разобрать статус восстановления: {err}"),
                last_restore_point_at: None,
                last_restore_point_description: None,
                restore_points_count: 0,
                checked_at,
            };
        }
    };

    let last_restore_point_at = parsed
        .last_creation_time
        .as_deref()
        .map(format_wmi_dmtf_if_needed)
        .filter(|s| !s.is_empty());

    let last_restore_point_description = parsed
        .last_description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let vss_disabled = !parsed.vss_exists || parsed.vss_start_type.eq_ignore_ascii_case("Disabled");
    let sr_disabled = parsed.rp_session_interval == Some(0);
    let query_err = parsed
        .query_error
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    let query_err_lower = query_err.to_lowercase();

    let (service_state, service_label_ru, service_detail_ru) = if !parsed.has_checkpoint_cmd {
        (
            BackupServiceState::Disabled,
            "Отсутствует".to_string(),
            "Командлет Checkpoint-Computer отсутствует на данной сборке Windows.".to_string(),
        )
    } else if vss_disabled || sr_disabled {
        (
            BackupServiceState::Disabled,
            "Отключена".to_string(),
            "Служба теневого копирования (VSS) или защита диска отключены.".to_string(),
        )
    } else if contains_any(
        &query_err_lower,
        &["access is denied", "отказано в доступе", "0x80070005"],
    ) {
        (
            BackupServiceState::NoAdmin,
            "Нужны права Admin".to_string(),
            "Для чтения журнала точек восстановления требуются права администратора.".to_string(),
        )
    } else if !is_admin && parsed.restore_points_count == 0 {
        (
            BackupServiceState::NoAdmin,
            "Ограниченно (USER)".to_string(),
            "Служба VSS готова, но чтение и создание точек требуют прав администратора.".to_string(),
        )
    } else if !query_err.is_empty() && parsed.restore_points_count == 0 {
        (
            BackupServiceState::Unavailable,
            "Недоступна".to_string(),
            query_err.to_string(),
        )
    } else {
        (
            BackupServiceState::Available,
            "Доступна".to_string(),
            if parsed.restore_points_count > 0 {
                format!(
                    "Служба VSS готова. Найдено точек: {}.",
                    parsed.restore_points_count
                )
            } else {
                "Служба VSS готова, сохранённых точек пока не найдено.".to_string()
            },
        )
    };

    BackupStatus {
        service_state,
        service_label_ru,
        service_detail_ru,
        last_restore_point_at,
        last_restore_point_description,
        restore_points_count: parsed.restore_points_count,
        checked_at,
    }
}

pub fn get_backup_status(is_admin: bool) -> Result<BackupStatus, String> {
    let raw = powershell::run_powershell_raw(BACKUP_STATUS_SCRIPT)?;
    Ok(parse_backup_status_json(&raw, is_admin, utc_now_iso()))
}

#[cfg(windows)]
fn to_wide_null(value: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    value.encode_wide().chain(std::iter::once(0)).collect()
}

pub fn open_system_restore() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;

        let verb_w = to_wide_null(OsStr::new("open"));
        let file_w = to_wide_null(OsStr::new("rstrui.exe"));
        const SW_SHOWNORMAL: i32 = 1;

        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb_w.as_ptr(),
                file_w.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };

        let code = result as isize;
        if code <= 32 {
            return Err(format!(
                "Не удалось открыть восстановление системы (rstrui.exe, код: {code})."
            ));
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err("Восстановление системы Windows поддерживается только на Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_create_restore_point_script, classify_restore_point_output,
        format_wmi_dmtf_if_needed, parse_backup_prefs, parse_backup_status_json,
        sanitize_description, BACKUP_STATUS_SCRIPT,
    };
    use crate::models::{BackupPrefs, BackupServiceState, CommandResult, RestorePointOutcome};

    #[test]
    fn classify_restore_point_handles_created_rate_limit_disabled_and_no_admin() {
        let ok = classify_restore_point_output(
            CommandResult {
                success: true,
                stdout: "FORCEOPTI_BACKUP_OK:Точка восстановления создана.".to_string(),
                stderr: String::new(),
                executed_cmd: String::new(),
            },
            "Checkpoint-Computer".to_string(),
            "2026-12-29T10:00:00Z".to_string(),
        );
        assert!(ok.success);
        assert!(!ok.warning);
        assert_eq!(ok.outcome, RestorePointOutcome::Created);
        assert_eq!(ok.created_at.as_deref(), Some("2026-12-29T10:00:00Z"));

        let rate_limited_ru = classify_restore_point_output(
            CommandResult {
                success: true,
                stdout: "FORCEOPTI_BACKUP_WARN:Не удается создать новую точку восстановления системы, так как за последние 1440 минут уже была создана точка восстановления.".to_string(),
                stderr: String::new(),
                executed_cmd: String::new(),
            },
            "Checkpoint-Computer".to_string(),
            "2026-12-29T10:00:00Z".to_string(),
        );
        assert!(!rate_limited_ru.success);
        assert!(rate_limited_ru.warning);
        assert_eq!(rate_limited_ru.outcome, RestorePointOutcome::WarnRateLimited);

        let disabled_vss = classify_restore_point_output(
            CommandResult {
                success: true,
                stdout: "FORCEOPTI_BACKUP_DISABLED:Служба теневого копирования (VSS) отключена.".to_string(),
                stderr: String::new(),
                executed_cmd: String::new(),
            },
            "Checkpoint-Computer".to_string(),
            "2026-12-29T10:00:00Z".to_string(),
        );
        assert!(!disabled_vss.success);
        assert!(disabled_vss.warning);
        assert_eq!(disabled_vss.outcome, RestorePointOutcome::WarnDisabled);

        let no_admin = classify_restore_point_output(
            CommandResult {
                success: true,
                stdout: "FORCEOPTI_BACKUP_ERR:Access is denied. (0x80070005)".to_string(),
                stderr: String::new(),
                executed_cmd: String::new(),
            },
            "Checkpoint-Computer".to_string(),
            "2026-12-29T10:00:00Z".to_string(),
        );
        assert!(!no_admin.success);
        assert!(no_admin.warning);
        assert_eq!(no_admin.outcome, RestorePointOutcome::WarnNoAdmin);
    }

    #[test]
    fn parse_backup_status_handles_available_disabled_no_admin_and_cyrillic() {
        let json_ok = r#"{
            "has_checkpoint_cmd": true,
            "vss_exists": true,
            "vss_start_type": "Manual",
            "rp_session_interval": 1,
            "restore_points_count": 2,
            "last_creation_time": "20261229143000.000000+300",
            "last_description": "Точка восстановления перед твиком",
            "query_error": null
        }"#;
        let status_ok = parse_backup_status_json(json_ok, true, "2026-12-29T10:00:00Z".to_string());
        assert_eq!(status_ok.service_state, BackupServiceState::Available);
        assert_eq!(status_ok.restore_points_count, 2);
        assert_eq!(
            status_ok.last_restore_point_at.as_deref(),
            Some("2026-12-29 14:30")
        );
        assert_eq!(
            status_ok.last_restore_point_description.as_deref(),
            Some("Точка восстановления перед твиком")
        );

        let json_disabled = r#"{
            "has_checkpoint_cmd": true,
            "vss_exists": true,
            "vss_start_type": "Disabled",
            "rp_session_interval": 0,
            "restore_points_count": 0,
            "last_creation_time": null,
            "last_description": null,
            "query_error": null
        }"#;
        let status_dis =
            parse_backup_status_json(json_disabled, true, "2026-12-29T10:00:00Z".to_string());
        assert_eq!(status_dis.service_state, BackupServiceState::Disabled);

        let json_no_admin = r#"{
            "has_checkpoint_cmd": true,
            "vss_exists": true,
            "vss_start_type": "Manual",
            "rp_session_interval": 1,
            "restore_points_count": 0,
            "last_creation_time": null,
            "last_description": null,
            "query_error": "Отказано в доступе"
        }"#;
        let status_na =
            parse_backup_status_json(json_no_admin, false, "2026-12-29T10:00:00Z".to_string());
        assert_eq!(status_na.service_state, BackupServiceState::NoAdmin);

        let bad_json = parse_backup_status_json("{broken", true, "2026-12-29T10:00:00Z".to_string());
        assert_eq!(bad_json.service_state, BackupServiceState::Unavailable);
        assert_eq!(format_wmi_dmtf_if_needed("2026-12-29 18:45"), "2026-12-29 18:45");
    }

    #[test]
    fn backup_prefs_defaults_and_partial_json_parsing() {
        assert_eq!(BackupPrefs::default().auto_backup_before_first_tweak, true);
        assert_eq!(BackupPrefs::default().auto_backup_before_first_cleanup, true);
        assert_eq!(BackupPrefs::default().last_auto_backup_at, None);

        let partial = parse_backup_prefs(r#"{"auto_backup_before_first_tweak":false}"#);
        assert!(!partial.auto_backup_before_first_tweak);
        assert!(partial.auto_backup_before_first_cleanup);
        assert_eq!(partial.last_auto_backup_at, None);

        let full = parse_backup_prefs(
            r#"{"auto_backup_before_first_tweak":true,"auto_backup_before_first_cleanup":false,"last_auto_backup_at":"2026-12-29T10:00:00Z"}"#,
        );
        assert!(full.auto_backup_before_first_tweak);
        assert!(!full.auto_backup_before_first_cleanup);
        assert_eq!(
            full.last_auto_backup_at.as_deref(),
            Some("2026-12-29T10:00:00Z")
        );

        assert_eq!(parse_backup_prefs("invalid json"), BackupPrefs::default());
    }

    #[test]
    fn sanitize_description_handles_cyrillic_and_quotes_without_utf8_panic() {
        let long_cyrillic = "Автоматическая точка восстановления системы перед оптимизацией Windows и игровых параметров драйвера 'test'";
        let sanitized = sanitize_description(long_cyrillic);
        assert_eq!(sanitized.chars().count(), 80);
        assert!(!sanitized.contains('\''));
        assert_eq!(sanitize_description("   \n\t "), "ForceOpti Auto Backup");
    }

    #[test]
    fn backup_powershell_scripts_parse_in_powershell_51() {
        #[cfg(windows)]
        {
            use base64::engine::general_purpose::STANDARD;
            use base64::Engine;

            let create_script = build_create_restore_point_script("ForceOpti Auto Backup");
            for (label, script) in [
                ("BACKUP_STATUS_SCRIPT", BACKUP_STATUS_SCRIPT),
                ("CREATE_RESTORE_SCRIPT", create_script.as_str()),
            ] {
                let b64 = STANDARD.encode(script.as_bytes());
                let validator = format!(
                    "$code = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{b64}'))\n\
                     $t = $null; $e = $null\n\
                     [void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$t, [ref]$e)\n\
                     if ($e -and $e.Count -gt 0) {{ throw (\"{label}: \" + $e[0].Message) }}\n\
                     Write-Output 'BACKUP_SYNTAX_OK'"
                );
                let out = crate::powershell::run_powershell_raw(&validator)
                    .expect("PowerShell 5.1 syntax validation failed for backup script");
                assert_eq!(out.trim(), "BACKUP_SYNTAX_OK");
            }
        }
    }
}
