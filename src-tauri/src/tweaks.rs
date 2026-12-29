use std::collections::HashMap;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Deserialize;

use crate::baseline;
use crate::models::{
    CommandResult, TweakDefinition, TweakKind, TweakWithStatus, VerifyStatus,
};
use crate::powershell;

const TWEAKS_JSON: &str = include_str!("../resources/tweaks.json");
const SKIP_OUTPUT_PREFIX: &str = "FORCEOPTI_SKIP:";

#[derive(Debug, Deserialize)]
struct BatchCheckItem {
    id: String,
    enabled: bool,
    ok: bool,
    error: Option<String>,
}

pub fn load_tweaks() -> Result<Vec<TweakDefinition>, String> {
    serde_json::from_str(TWEAKS_JSON)
        .map_err(|err| format!("Ошибка разбора встроенной базы tweaks.json: {err}"))
}

fn build_batch_check_script(tweaks: &[TweakDefinition]) -> String {
    let mut script = String::from(
        r#"function Test-CheckBlock {
  param([string]$IdB64, [string]$CmdB64)
  $id = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($IdB64))
  try {
    $cmdText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($CmdB64))
    $sb = [ScriptBlock]::Create($cmdText)
    $raw = @(& $sb)
    $val = if ($raw.Count -eq 0) { $null } elseif ($raw.Count -eq 1) { $raw[0] } else { $raw[-1] }
    $enabled = $false
    if ($val -is [bool]) {
      $enabled = $val
    } elseif ($val -is [uint64]) {
      $enabled = ($val -eq [uint64]1)
    } elseif ($val -is [byte] -or $val -is [int16] -or $val -is [uint16] -or $val -is [int32] -or $val -is [uint32] -or $val -is [int64]) {
      $enabled = ([int64]$val -eq 1)
    } elseif ($val -is [string]) {
      $trimmed = $val.Trim().ToLowerInvariant()
      $enabled = ($trimmed -eq 'true' -or $trimmed -eq '1')
    }
    return [pscustomobject]@{ id = $id; enabled = [bool]$enabled; ok = $true; error = $null }
  } catch {
    return [pscustomobject]@{ id = $id; enabled = $false; ok = $false; error = $_.Exception.Message }
  }
}
$results = @(
"#,
    );

    for tweak in tweaks {
        let id_b64 = STANDARD.encode(tweak.id.as_bytes());
        let cmd_b64 = STANDARD.encode(tweak.check_cmd.as_bytes());
        script.push_str(&format!("  (Test-CheckBlock '{id_b64}' '{cmd_b64}')\n"));
    }

    script.push_str(")\nConvertTo-Json -InputObject @($results) -Compress -Depth 3\n");
    script
}

pub fn classify_verify_status(
    kind: TweakKind,
    enabled: bool,
    status_checked: bool,
    applied_by_app: bool,
    is_pre_existing: bool,
) -> VerifyStatus {
    if kind == TweakKind::Action || !status_checked {
        return VerifyStatus::Inactive;
    }
    if applied_by_app && enabled {
        return VerifyStatus::Verified;
    }
    if (applied_by_app || is_pre_existing) && !enabled {
        return VerifyStatus::Drift;
    }
    if !applied_by_app && is_pre_existing && enabled {
        return VerifyStatus::PreExisting;
    }
    if enabled {
        VerifyStatus::Verified
    } else {
        VerifyStatus::Inactive
    }
}

pub fn get_tweaks_with_status() -> Result<Vec<TweakWithStatus>, String> {
    get_tweaks_with_status_inner(false)
}

pub fn verify_tweaks() -> Result<Vec<TweakWithStatus>, String> {
    get_tweaks_with_status_inner(false)
}

pub fn refresh_baseline_with_status() -> Result<Vec<TweakWithStatus>, String> {
    get_tweaks_with_status_inner(true)
}

fn get_tweaks_with_status_inner(force_reset_baseline: bool) -> Result<Vec<TweakWithStatus>, String> {
    let definitions = load_tweaks()?;
    let toggle_defs: Vec<&TweakDefinition> = definitions
        .iter()
        .filter(|t| t.kind == TweakKind::Toggle)
        .collect();

    let mut status_map: HashMap<String, BatchCheckItem> = HashMap::new();
    let mut batch_error: Option<String> = None;

    if !toggle_defs.is_empty() {
        let toggle_owned: Vec<TweakDefinition> = toggle_defs.into_iter().cloned().collect();
        let script = build_batch_check_script(&toggle_owned);

        match powershell::run_powershell_raw(&script) {
            Ok(json_output) => match serde_json::from_str::<Vec<BatchCheckItem>>(&json_output) {
                Ok(items) => {
                    status_map = items
                        .into_iter()
                        .map(|item| (item.id.clone(), item))
                        .collect();
                }
                Err(err) => {
                    batch_error = Some(format!(
                        "Не удалось разобрать ответ проверки статусов: {err}"
                    ));
                }
            },
            Err(err) => {
                batch_error = Some(err);
            }
        }
    }

    if let Some(err) = batch_error {
        let existing_store = baseline::load_baseline();
        return Ok(definitions
            .into_iter()
            .map(|tweak| {
                let is_pre_existing = existing_store
                    .as_ref()
                    .is_some_and(|s| s.pre_existing_ids.contains(&tweak.id));
                let applied_by_app = existing_store
                    .as_ref()
                    .is_some_and(|s| s.applied_by_app_ids.contains(&tweak.id));

                if tweak.kind == TweakKind::Action {
                    TweakWithStatus {
                        tweak,
                        enabled: false,
                        status_checked: true,
                        status_error: None,
                        is_pre_existing: false,
                        applied_by_app: false,
                        verify_status: VerifyStatus::Inactive,
                    }
                } else {
                    TweakWithStatus {
                        tweak,
                        enabled: false,
                        status_checked: false,
                        status_error: Some(err.clone()),
                        is_pre_existing,
                        applied_by_app,
                        verify_status: VerifyStatus::Inactive,
                    }
                }
            })
            .collect());
    }

    let enabled_toggle_ids: Vec<String> = definitions
        .iter()
        .filter(|t| t.kind == TweakKind::Toggle)
        .filter(|t| status_map.get(&t.id).is_some_and(|s| s.ok && s.enabled))
        .map(|t| t.id.clone())
        .collect();

    let baseline_store =
        baseline::sync_baseline_with_scan(&enabled_toggle_ids, force_reset_baseline)?;

    Ok(definitions
        .into_iter()
        .map(|tweak| {
            if tweak.kind == TweakKind::Action {
                return TweakWithStatus {
                    tweak,
                    enabled: false,
                    status_checked: true,
                    status_error: None,
                    is_pre_existing: false,
                    applied_by_app: false,
                    verify_status: VerifyStatus::Inactive,
                };
            }

            let is_pre_existing = baseline_store.pre_existing_ids.contains(&tweak.id);
            let applied_by_app = baseline_store.applied_by_app_ids.contains(&tweak.id);

            if let Some(status) = status_map.remove(&tweak.id) {
                let verify_status = classify_verify_status(
                    tweak.kind,
                    status.enabled,
                    status.ok,
                    applied_by_app,
                    is_pre_existing,
                );
                TweakWithStatus {
                    tweak,
                    enabled: status.enabled,
                    status_checked: status.ok,
                    status_error: if status.ok { None } else { status.error },
                    is_pre_existing,
                    applied_by_app,
                    verify_status,
                }
            } else {
                TweakWithStatus {
                    tweak,
                    enabled: false,
                    status_checked: false,
                    status_error: Some("Статус твика не возвращён PowerShell.".to_string()),
                    is_pre_existing,
                    applied_by_app,
                    verify_status: VerifyStatus::Inactive,
                }
            }
        })
        .collect())
}

fn not_found_result(id: &str) -> CommandResult {
    CommandResult {
        success: false,
        stdout: String::new(),
        stderr: format!("Твик с идентификатором '{id}' не найден"),
        executed_cmd: String::new(),
    }
}

fn normalize_apply_result(mut result: CommandResult) -> (CommandResult, bool) {
    if !result.success {
        return (result, false);
    }
    let trimmed = result.stdout.trim();
    if let Some(msg) = trimmed.strip_prefix(SKIP_OUTPUT_PREFIX) {
        result.stdout = msg.trim().to_string();
        if result.stderr.trim().is_empty() {
            result.stderr =
                "Предупреждение: целевые компоненты или службы отсутствуют на этой системе, твик пропущен без статуса DRIFT."
                    .to_string();
        }
        return (result, true);
    }
    (result, false)
}

pub fn apply_tweak_by_id(id: &str) -> CommandResult {
    let tweaks = match load_tweaks() {
        Ok(list) => list,
        Err(err) => {
            return CommandResult {
                success: false,
                stdout: String::new(),
                stderr: err,
                executed_cmd: String::new(),
            };
        }
    };

    let Some(tweak) = tweaks.into_iter().find(|t| t.id == id) else {
        return not_found_result(id);
    };

    let (mut result, skipped) = normalize_apply_result(powershell::run_powershell(&tweak.apply_cmd));
    if result.success && tweak.kind == TweakKind::Toggle {
        let baseline_res = if skipped {
            baseline::unmark_applied_by_app(&tweak.id)
        } else {
            baseline::mark_applied_by_app(&tweak.id)
        };
        if let Err(warn) = baseline_res {
            if result.stderr.trim().is_empty() {
                result.stderr = warn;
            } else {
                result.stderr = format!("{} {warn}", result.stderr.trim());
            }
        }
    }
    result
}

pub fn revert_tweak_by_id(id: &str) -> CommandResult {
    let tweaks = match load_tweaks() {
        Ok(list) => list,
        Err(err) => {
            return CommandResult {
                success: false,
                stdout: String::new(),
                stderr: err,
                executed_cmd: String::new(),
            };
        }
    };

    let Some(tweak) = tweaks.into_iter().find(|t| t.id == id) else {
        return not_found_result(id);
    };

    if tweak.kind == TweakKind::Action {
        return CommandResult {
            success: false,
            stdout: String::new(),
            stderr: "Разовое действие не поддерживает откат.".to_string(),
            executed_cmd: String::new(),
        };
    }

    let mut result = powershell::run_powershell(&tweak.revert_cmd);
    if result.success {
        if let Err(warn) = baseline::unmark_applied_by_app(&tweak.id) {
            if result.stderr.trim().is_empty() {
                result.stderr = warn;
            } else {
                result.stderr = format!("{} {warn}", result.stderr.trim());
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};

    use super::{
        build_batch_check_script, classify_verify_status, load_tweaks, normalize_apply_result,
    };
    use crate::models::{
        CommandResult, TweakCategory, TweakDefinition, TweakKind, TweakRisk, VerifyStatus,
    };

    #[test]
    fn verify_status_classification_covers_all_states() {
        assert_eq!(
            classify_verify_status(TweakKind::Toggle, true, true, true, false),
            VerifyStatus::Verified
        );
        assert_eq!(
            classify_verify_status(TweakKind::Toggle, false, true, true, false),
            VerifyStatus::Drift
        );
        assert_eq!(
            classify_verify_status(TweakKind::Toggle, false, true, false, true),
            VerifyStatus::Drift
        );
        assert_eq!(
            classify_verify_status(TweakKind::Toggle, true, true, false, true),
            VerifyStatus::PreExisting
        );
        assert_eq!(
            classify_verify_status(TweakKind::Toggle, false, true, false, false),
            VerifyStatus::Inactive
        );
        assert_eq!(
            classify_verify_status(TweakKind::Action, true, true, true, false),
            VerifyStatus::Inactive
        );
    }

    #[test]
    fn tweaks_json_is_valid_and_complete() {
        let tweaks = load_tweaks().expect("tweaks.json must parse cleanly");
        assert!(
            tweaks.len() >= 29,
            "expected at least 29 tweaks, got {}",
            tweaks.len()
        );
        assert_eq!(tweaks.len(), 29, "expected exactly 29 tweaks");

        let mut ids = HashSet::new();
        let mut has_power = false;
        let mut has_system = false;
        let mut has_gaming = false;
        let mut has_network = false;
        let mut has_cleanup = false;

        let action_ids: HashSet<&str> = [
            "cleanup_temp_and_dx_cache",
            "cleanup_gpu_shader_cache",
            "network_flush_dns",
        ]
        .into_iter()
        .collect();

        for tweak in &tweaks {
            assert!(!tweak.id.trim().is_empty(), "tweak id must be non-empty");
            assert!(ids.insert(&tweak.id), "duplicate tweak id: {}", tweak.id);
            assert!(
                !tweak.title.trim().is_empty(),
                "empty title for {}",
                tweak.id
            );
            assert!(
                !tweak.description.trim().is_empty(),
                "empty description for {}",
                tweak.id
            );
            assert!(
                !tweak.apply_cmd.trim().is_empty(),
                "empty apply_cmd for {}",
                tweak.id
            );

            if tweak.kind == TweakKind::Toggle {
                assert!(
                    !tweak.revert_cmd.trim().is_empty(),
                    "empty revert_cmd for toggle {}",
                    tweak.id
                );
                assert!(
                    !tweak.check_cmd.trim().is_empty(),
                    "empty check_cmd for toggle {}",
                    tweak.id
                );
            }

            match tweak.category {
                TweakCategory::Power => has_power = true,
                TweakCategory::System => has_system = true,
                TweakCategory::Gaming => has_gaming = true,
                TweakCategory::Network => has_network = true,
                TweakCategory::Cleanup => has_cleanup = true,
            }

            if action_ids.contains(tweak.id.as_str()) {
                assert_eq!(
                    tweak.kind,
                    TweakKind::Action,
                    "tweak {} must be action",
                    tweak.id
                );
            } else {
                assert_eq!(
                    tweak.kind,
                    TweakKind::Toggle,
                    "tweak {} must be toggle",
                    tweak.id
                );
            }
        }

        assert!(has_power, "Power category missing");
        assert!(has_system, "System category missing");
        assert!(has_gaming, "Gaming category missing");
        assert!(has_network, "Network category missing");
        assert!(has_cleanup, "Cleanup category missing");

        #[cfg(windows)]
        {
            use base64::engine::general_purpose::STANDARD;
            use base64::Engine;

            for chunk in tweaks.chunks(6) {
                let mut script = String::from(
                    "$errors = @()\nfunction Test-PsSyntax {\n  param([string]$Label, [string]$B64)\n  $code = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($B64))\n  $tokens = $null\n  $parseErrors = $null\n  [void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$tokens, [ref]$parseErrors)\n  if ($parseErrors -and $parseErrors.Count -gt 0) {\n    foreach ($pe in $parseErrors) { $script:errors += \"${Label}: $($pe.Message)\" }\n  }\n}\n",
                );

                for tweak in chunk {
                    for (field, cmd) in [
                        ("apply_cmd", &tweak.apply_cmd),
                        ("revert_cmd", &tweak.revert_cmd),
                        ("check_cmd", &tweak.check_cmd),
                    ] {
                        if !cmd.trim().is_empty() {
                            let label = format!("{}.{}", tweak.id, field);
                            let b64 = STANDARD.encode(cmd.as_bytes());
                            script.push_str(&format!("Test-PsSyntax '{label}' '{b64}'\n"));
                        }
                    }
                }

                script.push_str(
                    "if ($errors.Count -gt 0) { Write-Error ($errors -join \"`n\") } else { Write-Output 'ALL_SYNTAX_OK' }\n",
                );

                let out = crate::powershell::run_powershell_raw(&script)
                    .expect("PowerShell 5.1 syntax validation failed");
                assert_eq!(out.trim(), "ALL_SYNTAX_OK");
            }
        }
    }

    #[test]
    fn tweaks_revert_and_check_invariants_hold() {
        let tweaks = load_tweaks().expect("tweaks.json must parse cleanly");
        let by_id: HashMap<&str, &TweakDefinition> =
            tweaks.iter().map(|t| (t.id.as_str(), t)).collect();

        for id in ["gaming_disable_mpo", "cleanup_delivery_opt"] {
            let t = by_id[id];
            assert!(
                t.revert_cmd.contains("Remove-ItemProperty")
                    && t.revert_cmd.contains("-ErrorAction Stop"),
                "{id}.revert_cmd must use Remove-ItemProperty -ErrorAction Stop"
            );
            assert!(
                !t.revert_cmd.contains("Remove-ItemProperty -Path $p -Name 'OverlayTestMode' -ErrorAction SilentlyContinue")
                    && !t.revert_cmd.contains("Remove-ItemProperty -Path $p -Name 'DODownloadMode' -ErrorAction SilentlyContinue"),
                "{id}.revert_cmd must not swallow Remove-ItemProperty errors"
            );
        }

        assert!(
            by_id["power_high_performance"]
                .check_cmd
                .contains("245d8541-3943-4422-b025-13a784f679b7"),
            "power_high_performance.check_cmd must check PERSONALITY for duplicated schemes"
        );

        assert!(
            by_id["gaming_network_throttling"]
                .check_cmd
                .contains("NetworkThrottlingIndex")
                && by_id["gaming_network_throttling"]
                    .check_cmd
                    .contains("SystemResponsiveness"),
            "gaming_network_throttling.check_cmd must verify both NetworkThrottlingIndex and SystemResponsiveness"
        );

        let mmcss = by_id["gaming_mmcss_priority"];
        assert!(
            mmcss.check_cmd.contains("GPU Priority")
                && mmcss.check_cmd.contains("Priority")
                && mmcss.check_cmd.contains("Scheduling Category"),
            "gaming_mmcss_priority.check_cmd must verify GPU Priority, Priority, and Scheduling Category"
        );

        let mouse = by_id["gaming_disable_mouse_accel"];
        assert!(
            mouse.check_cmd.contains("MouseSpeed")
                && mouse.check_cmd.contains("MouseThreshold1")
                && mouse.check_cmd.contains("MouseThreshold2"),
            "gaming_disable_mouse_accel.check_cmd must verify all 3 mouse values"
        );

        let eee = by_id["network_disable_eee"];
        for cmd in [&eee.apply_cmd, &eee.revert_cmd, &eee.check_cmd] {
            assert!(
                cmd.contains("EEELinkAdvertisement") && cmd.contains("AdvancedEEE"),
                "network_disable_eee must match Intel/Realtek EEE keywords"
            );
        }
        assert!(
            eee.apply_cmd.contains("FORCEOPTI_SKIP:"),
            "network_disable_eee.apply_cmd must emit FORCEOPTI_SKIP: when EEE is unsupported"
        );

        for id in ["cleanup_temp_and_dx_cache", "cleanup_gpu_shader_cache"] {
            let cmd = &by_id[id].apply_cmd;
            assert!(
                cmd.contains("Get-ChildItem -LiteralPath $d")
                    && cmd.contains("Test-Path -LiteralPath $_")
                    && !cmd.contains("Get-ChildItem -Path $d"),
                "{id}.apply_cmd must use -LiteralPath for paths with brackets"
            );
        }

        for id in [
            "system_disable_sysmain",
            "system_disable_wsearch",
            "system_disable_spooler",
            "system_disable_bloat_services",
            "gaming_disable_xbox_services",
        ] {
            assert!(
                by_id[id].apply_cmd.contains("FORCEOPTI_SKIP:"),
                "{id}.apply_cmd must emit FORCEOPTI_SKIP: when target service(s) are missing"
            );
        }

        for id in [
            "gaming_disable_fso",
            "gaming_disable_mpo",
            "gaming_mmcss_priority",
            "gaming_network_throttling",
            "gaming_enable_hags",
            "power_high_performance",
        ] {
            assert_eq!(
                by_id[id].risk,
                TweakRisk::Moderate,
                "{id} must have moderate risk to stay out of Safe preset"
            );
        }

        let hp_desc = &by_id["power_high_performance"].description;
        assert!(
            hp_desc.contains("Intel Hybrid")
                && hp_desc.contains("AMD X3D")
                && hp_desc.contains("Power"),
            "power_high_performance.description must mention Intel Hybrid, AMD X3D, and Power"
        );

        for id in ["cleanup_temp_and_dx_cache", "cleanup_gpu_shader_cache"] {
            assert!(
                by_id[id].description.contains("шейдеров"),
                "{id}.description must warn about shader recompilation stutters"
            );
        }
    }

    #[test]
    fn skipped_missing_service_does_not_cause_drift() {
        let skipped_raw = CommandResult {
            success: true,
            stdout: "FORCEOPTI_SKIP:Служба SysMain отсутствует в системе — пропуск без изменений.".to_string(),
            stderr: String::new(),
            executed_cmd: "cmd".to_string(),
        };
        let (normalized, skipped) = normalize_apply_result(skipped_raw);
        assert!(skipped);
        assert!(normalized.success);
        assert!(!normalized.stdout.contains("FORCEOPTI_SKIP:"));
        assert!(normalized.stdout.contains("SysMain"));
        assert!(normalized.stderr.contains("DRIFT"));

        assert_eq!(
            classify_verify_status(TweakKind::Toggle, false, true, false, false),
            VerifyStatus::Inactive
        );

        let normal_raw = CommandResult {
            success: true,
            stdout: "Служба SysMain остановлена и отключена.".to_string(),
            stderr: String::new(),
            executed_cmd: "cmd".to_string(),
        };
        let (normal_res, normal_skipped) = normalize_apply_result(normal_raw);
        assert!(!normal_skipped);
        assert_eq!(normal_res.stdout, "Служба SysMain остановлена и отключена.");

        let err_raw = CommandResult {
            success: false,
            stdout: "FORCEOPTI_SKIP:ignored".to_string(),
            stderr: "Access denied".to_string(),
            executed_cmd: "cmd".to_string(),
        };
        let (err_res, err_skipped) = normalize_apply_result(err_raw);
        assert!(!err_skipped);
        assert!(!err_res.success);
    }

    #[test]
    fn batch_check_script_handles_cyrillic_and_utf8_safely() {
        let tweak = TweakDefinition {
            id: "твик_проверка_кириллицы".to_string(),
            title: "Проверка кириллицы".to_string(),
            description: "Тест UTF-8 границы".to_string(),
            category: TweakCategory::System,
            risk: TweakRisk::Safe,
            kind: TweakKind::Toggle,
            requires_reboot: false,
            apply_cmd: "Write-Output 'ok'".to_string(),
            revert_cmd: "Write-Output 'revert'".to_string(),
            check_cmd: "#     GUID настройки питания: проверка\n$true".to_string(),
        };

        let script = build_batch_check_script(&[tweak]);
        assert!(script.contains("Test-CheckBlock '"));

        #[cfg(windows)]
        {
            use base64::engine::general_purpose::STANDARD;
            use base64::Engine;

            let b64 = STANDARD.encode(script.as_bytes());
            let validator = format!(
                "$code = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{b64}'))\n\
                 $t = $null; $e = $null\n\
                 [void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$t, [ref]$e)\n\
                 if ($e -and $e.Count -gt 0) {{ throw ($e[0].Message) }}\n\
                 Write-Output 'BATCH_SYNTAX_OK'"
            );
            let out = crate::powershell::run_powershell_raw(&validator)
                .expect("batch check script syntax validation failed");
            assert_eq!(out.trim(), "BATCH_SYNTAX_OK");
        }
    }
}
