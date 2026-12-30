mod backup;
mod baseline;
mod cleaner;
mod diagnostics;
mod hardware;
mod models;
mod network;
mod nvidia;
mod power_plan;
mod powershell;
mod system;
mod tweaks;

use tauri::{AppHandle, State};

use crate::models::{
    AiConfig, AiConnectionTestResult, AiPowerPlanProposal, AiProviderPreset,
    AnalyzeProcessesResult, BackupPrefs, BackupStatus, CleanerMode, CommandResult, CpuTopology,
    HardwareSpecs, KillProcessTarget, KillProcessesResult, NetworkOverview, NetworkPingReport,
    NvidiaActionResult, NvidiaAppPowerActionResult, NvidiaAppPowerMode, NvidiaStatus,
    PowerPlanGoal, PowerPlanState, RestorePointResult, SystemDiagnostics, SystemStats,
    TweakWithStatus, UiPrefs,
};
use crate::system::AppState;

#[tauri::command]
fn get_system_stats(state: State<'_, AppState>) -> SystemStats {
    system::collect_stats(&state)
}

#[tauri::command]
async fn get_tweaks() -> Result<Vec<TweakWithStatus>, String> {
    tauri::async_runtime::spawn_blocking(tweaks::get_tweaks_with_status)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_tweaks: {err}"))?
}

#[tauri::command]
async fn apply_tweak(id: String) -> CommandResult {
    match tauri::async_runtime::spawn_blocking(move || tweaks::apply_tweak_by_id(&id)).await {
        Ok(result) => result,
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Ошибка фоновой задачи apply_tweak: {err}"),
            executed_cmd: String::new(),
        },
    }
}

#[tauri::command]
async fn revert_tweak(id: String) -> CommandResult {
    match tauri::async_runtime::spawn_blocking(move || tweaks::revert_tweak_by_id(&id)).await {
        Ok(result) => result,
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Ошибка фоновой задачи revert_tweak: {err}"),
            executed_cmd: String::new(),
        },
    }
}

#[tauri::command]
async fn create_restore_point(
    state: State<'_, AppState>,
    description: String,
) -> Result<RestorePointResult, String> {
    let is_admin = state.is_admin;
    tauri::async_runtime::spawn_blocking(move || {
        backup::create_restore_point(is_admin, &description)
    })
    .await
    .map_err(|err| format!("Ошибка фоновой задачи create_restore_point: {err}"))
}

#[tauri::command]
async fn get_backup_status(state: State<'_, AppState>) -> Result<BackupStatus, String> {
    let is_admin = state.is_admin;
    tauri::async_runtime::spawn_blocking(move || backup::get_backup_status(is_admin))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_backup_status: {err}"))?
}

#[tauri::command]
fn open_system_restore() -> Result<(), String> {
    backup::open_system_restore()
}

#[tauri::command]
fn get_backup_prefs() -> BackupPrefs {
    backup::load_backup_prefs()
}

#[tauri::command]
fn save_backup_prefs(prefs: BackupPrefs) -> Result<(), String> {
    backup::save_backup_prefs(&prefs)
}

#[tauri::command]
async fn get_nvidia_status() -> Result<NvidiaStatus, String> {
    tauri::async_runtime::spawn_blocking(nvidia::get_nvidia_status)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_nvidia_status: {err}"))
}

#[tauri::command]
async fn apply_nvidia_setting(
    setting_id: String,
    value: String,
) -> Result<NvidiaActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || nvidia::apply_nvidia_setting(&setting_id, &value))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи apply_nvidia_setting: {err}"))
}

#[tauri::command]
async fn apply_nvidia_gaming_preset() -> Result<NvidiaActionResult, String> {
    tauri::async_runtime::spawn_blocking(nvidia::apply_nvidia_gaming_preset)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи apply_nvidia_gaming_preset: {err}"))
}

#[tauri::command]
async fn restore_nvidia_baseline() -> Result<NvidiaActionResult, String> {
    tauri::async_runtime::spawn_blocking(nvidia::restore_nvidia_baseline)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи restore_nvidia_baseline: {err}"))
}

#[tauri::command]
async fn get_nvidia_app_power_mode(exe_name: String) -> Result<NvidiaAppPowerMode, String> {
    tauri::async_runtime::spawn_blocking(move || nvidia::get_nvidia_app_power_mode(&exe_name))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_nvidia_app_power_mode: {err}"))
}

#[tauri::command]
async fn set_nvidia_app_power_mode(
    exe_name: String,
    mode: String,
) -> Result<NvidiaAppPowerActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || nvidia::set_nvidia_app_power_mode(&exe_name, &mode))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи set_nvidia_app_power_mode: {err}"))
}

#[tauri::command]
async fn pick_game_executable(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let owner_hwnd = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(windows))]
    let owner_hwnd: Option<isize> = {
        let _ = window;
        None
    };

    tauri::async_runtime::spawn_blocking(move || nvidia::pick_game_executable(owner_hwnd))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи pick_game_executable: {err}"))?
}

#[tauri::command]
fn restart_as_admin(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if state.is_admin {
        return Ok(());
    }
    system::launch_elevated_self()?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn rescan_system() -> Result<Vec<TweakWithStatus>, String> {
    tauri::async_runtime::spawn_blocking(tweaks::get_tweaks_with_status)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи rescan_system: {err}"))?
}

#[tauri::command]
async fn refresh_baseline() -> Result<Vec<TweakWithStatus>, String> {
    tauri::async_runtime::spawn_blocking(tweaks::refresh_baseline_with_status)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи refresh_baseline: {err}"))?
}

#[tauri::command]
fn get_ai_config() -> Result<AiConfig, String> {
    Ok(cleaner::load_ai_config())
}

#[tauri::command]
fn save_ai_config(config: AiConfig) -> Result<(), String> {
    cleaner::save_ai_config(&config)
}

#[tauri::command]
async fn analyze_processes(mode: CleanerMode) -> Result<AnalyzeProcessesResult, String> {
    cleaner::analyze_processes(mode).await
}

#[tauri::command]
async fn kill_selected_processes(
    targets: Vec<KillProcessTarget>,
) -> Result<KillProcessesResult, String> {
    tauri::async_runtime::spawn_blocking(move || cleaner::kill_selected_processes(targets))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи kill_selected_processes: {err}"))
}

#[tauri::command]
fn get_ai_providers() -> Vec<AiProviderPreset> {
    cleaner::get_ai_providers()
}

#[tauri::command]
async fn test_ai_connection(config: AiConfig) -> AiConnectionTestResult {
    cleaner::test_ai_connection(config).await
}

#[tauri::command]
async fn fetch_provider_models(
    config: AiConfig,
    only_free: bool,
) -> Result<Vec<String>, String> {
    cleaner::fetch_provider_models(config, only_free).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    system::open_external_url(&url)
}

#[tauri::command]
fn open_data_dir() -> Result<String, String> {
    system::open_data_dir()
}

#[tauri::command]
async fn get_hardware_specs(force_refresh: bool) -> Result<HardwareSpecs, String> {
    tauri::async_runtime::spawn_blocking(move || hardware::get_hardware_specs(force_refresh))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_hardware_specs: {err}"))?
}

#[tauri::command]
async fn run_system_diagnostics() -> Result<SystemDiagnostics, String> {
    tauri::async_runtime::spawn_blocking(diagnostics::run_system_diagnostics)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи run_system_diagnostics: {err}"))?
}

#[tauri::command]
async fn verify_tweaks() -> Result<Vec<TweakWithStatus>, String> {
    tauri::async_runtime::spawn_blocking(tweaks::verify_tweaks)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи verify_tweaks: {err}"))?
}

#[tauri::command]
async fn get_cpu_topology() -> Result<CpuTopology, String> {
    tauri::async_runtime::spawn_blocking(power_plan::get_cpu_topology)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_cpu_topology: {err}"))?
}

#[tauri::command]
async fn propose_offline_power_plan(goal: PowerPlanGoal) -> Result<AiPowerPlanProposal, String> {
    tauri::async_runtime::spawn_blocking(move || power_plan::propose_offline_power_plan(goal))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи propose_offline_power_plan: {err}"))?
}

#[tauri::command]
async fn propose_ai_power_plan(
    goal: PowerPlanGoal,
    comment: String,
) -> Result<AiPowerPlanProposal, String> {
    power_plan::propose_ai_power_plan(goal, comment).await
}

#[tauri::command]
async fn apply_ai_power_plan(proposal: AiPowerPlanProposal) -> Result<CommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || power_plan::apply_ai_power_plan(proposal))
        .await
        .map_err(|err| format!("Ошибка фоновой задачи apply_ai_power_plan: {err}"))
}

#[tauri::command]
async fn revert_ai_power_plan() -> Result<CommandResult, String> {
    tauri::async_runtime::spawn_blocking(power_plan::revert_ai_power_plan)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи revert_ai_power_plan: {err}"))
}

#[tauri::command]
fn get_ai_power_plan_state() -> Option<PowerPlanState> {
    power_plan::load_power_plan_state()
}

#[tauri::command]
async fn get_network_overview() -> Result<NetworkOverview, String> {
    tauri::async_runtime::spawn_blocking(network::get_network_overview)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи get_network_overview: {err}"))?
}

#[tauri::command]
async fn run_network_ping_test() -> Result<NetworkPingReport, String> {
    tauri::async_runtime::spawn_blocking(network::run_network_ping_test)
        .await
        .map_err(|err| format!("Ошибка фоновой задачи run_network_ping_test: {err}"))?
}

#[tauri::command]
async fn apply_network_tweak(id: String) -> CommandResult {
    match tauri::async_runtime::spawn_blocking(move || network::apply_network_tweak(&id)).await {
        Ok(res) => res,
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Ошибка фоновой задачи apply_network_tweak: {err}"),
            executed_cmd: String::new(),
        },
    }
}

#[tauri::command]
async fn revert_network_tweak(id: String) -> CommandResult {
    match tauri::async_runtime::spawn_blocking(move || network::revert_network_tweak(&id)).await {
        Ok(res) => res,
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Ошибка фоновой задачи revert_network_tweak: {err}"),
            executed_cmd: String::new(),
        },
    }
}

#[tauri::command]
async fn flush_network_dns() -> CommandResult {
    match tauri::async_runtime::spawn_blocking(network::flush_network_dns).await {
        Ok(res) => res,
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Ошибка фоновой задачи flush_network_dns: {err}"),
            executed_cmd: String::new(),
        },
    }
}

#[tauri::command]
async fn set_network_dns_preset(preset: String) -> CommandResult {
    match tauri::async_runtime::spawn_blocking(move || network::set_network_dns_preset(&preset))
        .await
    {
        Ok(res) => res,
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Ошибка фоновой задачи set_network_dns_preset: {err}"),
            executed_cmd: String::new(),
        },
    }
}

#[tauri::command]
fn get_ui_prefs() -> UiPrefs {
    baseline::load_ui_prefs()
}

#[tauri::command]
fn save_ui_prefs(prefs: UiPrefs) -> Result<(), String> {
    baseline::save_ui_prefs(&prefs)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            get_system_stats,
            get_tweaks,
            apply_tweak,
            revert_tweak,
            create_restore_point,
            get_backup_status,
            open_system_restore,
            get_backup_prefs,
            save_backup_prefs,
            get_nvidia_status,
            apply_nvidia_setting,
            apply_nvidia_gaming_preset,
            restore_nvidia_baseline,
            get_nvidia_app_power_mode,
            set_nvidia_app_power_mode,
            pick_game_executable,
            restart_as_admin,
            rescan_system,
            refresh_baseline,
            get_ai_config,
            save_ai_config,
            get_ai_providers,
            test_ai_connection,
            fetch_provider_models,
            open_external_url,
            open_data_dir,
            analyze_processes,
            kill_selected_processes,
            get_hardware_specs,
            run_system_diagnostics,
            get_cpu_topology,
            verify_tweaks,
            propose_offline_power_plan,
            propose_ai_power_plan,
            apply_ai_power_plan,
            revert_ai_power_plan,
            get_ai_power_plan_state,
            get_network_overview,
            run_network_ping_test,
            apply_network_tweak,
            revert_network_tweak,
            flush_network_dns,
            set_network_dns_preset,
            get_ui_prefs,
            save_ui_prefs
        ])
        .run(tauri::generate_context!())
        .expect("error while running ForceOpti");
}
