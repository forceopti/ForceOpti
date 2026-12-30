use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum TweakCategory {
    Power,
    System,
    Gaming,
    Network,
    Cleanup,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TweakRisk {
    Safe,
    Moderate,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TweakKind {
    Toggle,
    Action,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TweakDefinition {
    pub id: String,
    pub title: String,
    pub description: String,
    pub category: TweakCategory,
    pub risk: TweakRisk,
    pub kind: TweakKind,
    #[serde(default)]
    pub requires_reboot: bool,
    pub apply_cmd: String,
    pub revert_cmd: String,
    pub check_cmd: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum VerifyStatus {
    Verified,
    Drift,
    PreExisting,
    Inactive,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TweakWithStatus {
    #[serde(flatten)]
    pub tweak: TweakDefinition,
    pub enabled: bool,
    pub status_checked: bool,
    pub status_error: Option<String>,
    pub is_pre_existing: bool,
    pub applied_by_app: bool,
    pub verify_status: VerifyStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BaselineStore {
    pub created_at: String,
    pub pre_existing_ids: Vec<String>,
    pub applied_by_app_ids: Vec<String>,
    #[serde(default)]
    pub network_baseline_initialized: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CleanerMode {
    Offline,
    Ai,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CleanerVerdict {
    SafeKill,
    Optional,
    Keep,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessRecommendation {
    pub name: String,
    pub count: usize,
    pub memory_mb: f32,
    pub pids: Vec<u32>,
    pub verdict: CleanerVerdict,
    pub reason_ru: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalyzeProcessesResult {
    pub mode: CleanerMode,
    pub total_scanned_groups: usize,
    pub recommendations: Vec<ProcessRecommendation>,
    pub summary_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConfig {
    #[serde(default)]
    pub provider_id: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub provider_keys: HashMap<String, String>,
    #[serde(default)]
    pub provider_models: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProviderPreset {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub badge: String,
    pub base_url: String,
    pub default_model: String,
    pub preset_models: Vec<String>,
    pub key_url: String,
    pub requires_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
    pub resolved_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KillProcessTarget {
    pub pid: u32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KillProcessesResult {
    pub killed_names: Vec<String>,
    pub killed_pids_count: usize,
    pub skipped_whitelisted: Vec<String>,
    pub failed_names: Vec<String>,
    pub freed_mb: f32,
    pub freed_label: String,
    pub log_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemStats {
    pub cpu_usage: f32,
    pub ram_used_gb: f32,
    pub ram_total_gb: f32,
    pub process_count: usize,
    pub is_admin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandResult {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
    pub executed_cmd: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpuInfo {
    pub name: String,
    pub physical_cores: u32,
    pub logical_threads: u32,
    pub base_clock_mhz: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuInfo {
    pub name: String,
    pub driver_version: String,
    pub vram_gb: f32,
    pub vram_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RamInfo {
    pub total_gb: f32,
    pub slots_used: u32,
    pub slots_total: u32,
    pub channels_label: String,
    pub ddr_type: String,
    pub speed_mts: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardInfo {
    pub manufacturer: String,
    pub product: String,
    pub bios_version: String,
    pub bios_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskInfo {
    pub model: String,
    pub media_type: String,
    pub total_gb: f32,
    pub free_gb: f32,
    pub drive_letters: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonitorInfo {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub refresh_hz: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OsInfo {
    pub caption: String,
    pub display_version: String,
    pub build_number: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareSpecs {
    pub collected_at: String,
    pub device_type: String,
    pub on_battery: bool,
    pub cpu: CpuInfo,
    pub gpus: Vec<GpuInfo>,
    pub ram: RamInfo,
    pub board: BoardInfo,
    pub disks: Vec<DiskInfo>,
    pub monitors: Vec<MonitorInfo>,
    pub os: OsInfo,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PowerPlanGoal {
    Esports,
    BalancedGaming,
    QuietCool,
    BatterySaver,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CpuTopology {
    pub vendor: String,
    pub arch: String,
    pub arch_label: String,
    pub cpu_name: String,
    pub physical_cores: u32,
    pub logical_threads: u32,
    pub p_cores: Option<u32>,
    pub e_cores: Option<u32>,
    pub is_x3d: bool,
    pub form_factor: String,
    pub gpu_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowerPlanSettingChange {
    pub key: String,
    #[serde(default)]
    pub alias: String,
    pub title_ru: String,
    pub subgroup_guid: String,
    pub setting_guid: String,
    pub ac_or_dc: String,
    pub unit: String,
    #[serde(default = "default_true")]
    pub supported: bool,
    pub current_value: Option<u32>,
    pub current_display: String,
    pub proposed_value: u32,
    pub proposed_display: String,
    pub reason_ru: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiPowerPlanProposal {
    pub goal: PowerPlanGoal,
    pub plan_name: String,
    pub summary_ru: String,
    pub active_scheme_guid: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub base_scheme_label: String,
    #[serde(default)]
    pub idle_behavior_ru: String,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub topology: Option<CpuTopology>,
    pub changes: Vec<PowerPlanSettingChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowerPlanState {
    pub previous_scheme_guid: String,
    pub created_scheme_guid: String,
    pub plan_name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum UiTheme {
    #[default]
    #[serde(alias = "matte", alias = "glass")]
    Dark,
    Light,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct UiPrefs {
    #[serde(default)]
    pub theme: UiTheme,
    #[serde(default)]
    pub glass: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticStatus {
    Ok,
    Warn,
    Na,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiagnosticItem {
    pub id: String,
    pub title: String,
    pub status: DiagnosticStatus,
    pub current_value: String,
    pub summary_ru: String,
    pub where_to_fix: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SystemDiagnostics {
    pub scanned_at: String,
    pub ok_count: usize,
    pub warn_count: usize,
    pub na_count: usize,
    pub items: Vec<DiagnosticItem>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RestorePointOutcome {
    Created,
    WarnNoAdmin,
    WarnRateLimited,
    WarnDisabled,
    WarnFailed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RestorePointResult {
    pub success: bool,
    pub warning: bool,
    pub outcome: RestorePointOutcome,
    pub message_ru: String,
    pub stdout: String,
    pub stderr: String,
    pub executed_cmd: String,
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BackupServiceState {
    Available,
    Disabled,
    NoAdmin,
    Unavailable,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupStatus {
    pub service_state: BackupServiceState,
    pub service_label_ru: String,
    pub service_detail_ru: String,
    pub last_restore_point_at: Option<String>,
    pub last_restore_point_description: Option<String>,
    pub restore_points_count: usize,
    pub checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupPrefs {
    #[serde(default = "default_true")]
    pub auto_backup_before_first_tweak: bool,
    #[serde(default = "default_true")]
    pub auto_backup_before_first_cleanup: bool,
    #[serde(default)]
    pub last_auto_backup_at: Option<String>,
}

impl Default for BackupPrefs {
    fn default() -> Self {
        Self {
            auto_backup_before_first_tweak: true,
            auto_backup_before_first_cleanup: true,
            last_auto_backup_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaSettingOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaSettingItem {
    pub id: String,
    pub title: String,
    pub drs_id_hex: String,
    pub current_value: String,
    pub current_label: String,
    pub raw_dword: Option<u32>,
    pub hint_ru: String,
    pub options: Vec<NvidiaSettingOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaStatus {
    pub available: bool,
    pub driver_version: Option<String>,
    pub driver_branch: Option<String>,
    pub status_message: String,
    pub has_baseline: bool,
    pub baseline_created_at: Option<String>,
    pub settings: Vec<NvidiaSettingItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaActionResult {
    pub success: bool,
    pub warning: bool,
    pub nvapi_status: Option<i32>,
    pub message_ru: String,
    pub status: NvidiaStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaAppPowerMode {
    pub exe_name: String,
    pub profile_found: bool,
    pub profile_name: Option<String>,
    pub mode: String,
    pub mode_label: String,
    pub raw_dword: Option<u32>,
    pub inherited_dword: Option<u32>,
    pub available: bool,
    pub status_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaAppPowerActionResult {
    pub success: bool,
    pub warning: bool,
    pub nvapi_status: Option<i32>,
    pub message_ru: String,
    pub app_mode: NvidiaAppPowerMode,
    pub status: NvidiaStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkAdapterInfo {
    pub name: String,
    pub interface_description: String,
    pub interface_index: u32,
    pub connection_type: String,
    pub link_speed: String,
    pub driver_version: String,
    pub driver_date: Option<String>,
    pub driver_age_years: Option<f32>,
    pub driver_outdated: bool,
    pub eee_enabled: Option<bool>,
    pub power_saving_enabled: Option<bool>,
    pub power_saving_detail_ru: String,
    pub power_saving_risk: bool,
    pub dns_servers: Vec<String>,
    pub dns_preset: String,
    pub is_dhcp_dns: bool,
    #[serde(default)]
    pub vpn_tun_active: bool,
    #[serde(default)]
    pub vpn_tun_adapter: Option<String>,
    pub scanned_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PingTargetResult {
    pub host: String,
    pub label: String,
    pub sent: u32,
    pub received: u32,
    pub loss_percent: f32,
    pub avg_ms: Option<f32>,
    pub min_ms: Option<f32>,
    pub max_ms: Option<f32>,
    pub jitter_ms: Option<f32>,
    pub warning: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkPingReport {
    pub tested_at: String,
    pub avg_ms: Option<f32>,
    pub jitter_ms: Option<f32>,
    pub loss_percent: f32,
    pub has_warning: bool,
    #[serde(default)]
    pub local_tun_reply: bool,
    pub targets: Vec<PingTargetResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkTweakItem {
    pub id: String,
    pub title: String,
    pub description: String,
    pub risk: String,
    pub enabled: bool,
    pub status_checked: bool,
    pub status_error: Option<String>,
    #[serde(default)]
    pub is_pre_existing: bool,
    #[serde(default)]
    pub applied_by_app: bool,
    pub verify_status: VerifyStatus,
    pub apply_cmd: String,
    pub revert_cmd: String,
    pub check_cmd: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkOverview {
    pub adapter: Option<NetworkAdapterInfo>,
    pub adapter_error: Option<String>,
    pub tweaks: Vec<NetworkTweakItem>,
}
