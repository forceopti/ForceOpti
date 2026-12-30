export type TweakCategory = "Power" | "System" | "Gaming" | "Network" | "Cleanup";
export type TweakRisk = "safe" | "moderate";
export type TweakKind = "toggle" | "action";
export type NavTab =
  | "dashboard"
  | "system"
  | "tweaks"
  | "power"
  | "nvidia"
  | "network"
  | "cleaner";
export type VerifyStatus = "VERIFIED" | "DRIFT" | "PRE_EXISTING" | "INACTIVE";

export interface TweakDefinition {
  id: string;
  title: string;
  description: string;
  category: TweakCategory;
  risk: TweakRisk;
  kind: TweakKind;
  requires_reboot?: boolean;
  apply_cmd: string;
  revert_cmd: string;
  check_cmd: string;
}

export interface TweakWithStatus extends TweakDefinition {
  enabled: boolean;
  status_checked: boolean;
  status_error?: string | null;
  is_pre_existing: boolean;
  applied_by_app: boolean;
  verify_status: VerifyStatus;
}

export interface SystemStats {
  cpu_usage: number;
  ram_used_gb: number;
  ram_total_gb: number;
  process_count: number;
  is_admin: boolean;
}

export interface CommandResult {
  success: boolean;
  stdout: string;
  stderr: string;
  executed_cmd: string;
}

export type ConsoleLogLevel = "ok" | "warn" | "err";

export interface ConsoleLogEntry {
  id: string;
  timestamp: string;
  action: string;
  duration_ms: number;
  level?: ConsoleLogLevel;
  result: CommandResult;
}

export interface PresetProgress {
  mode: "safe" | "revert";
  current: number;
  total: number;
}

export interface ActionTweakResult {
  success: boolean;
  text: string;
}

export type CleanerMode = "offline" | "ai";
export type CleanerVerdict = "safe_kill" | "optional" | "keep";

export interface ProcessRecommendation {
  name: string;
  count: number;
  memory_mb: number;
  pids: number[];
  verdict: CleanerVerdict;
  reason_ru: string;
}

export interface AnalyzeProcessesResult {
  mode: CleanerMode;
  total_scanned_groups: number;
  recommendations: ProcessRecommendation[];
  summary_note: string;
}

export interface AiConfig {
  provider_id: string;
  base_url: string;
  api_key: string;
  model: string;
  provider_keys: Record<string, string>;
  provider_models: Record<string, string>;
}

export interface AiProviderPreset {
  id: string;
  name: string;
  short_name: string;
  badge: string;
  base_url: string;
  default_model: string;
  preset_models: string[];
  key_url: string;
  requires_key: boolean;
}

export interface AiConnectionTestResult {
  ok: boolean;
  latency_ms: number;
  message: string;
  resolved_model?: string | null;
}

export interface KillProcessTarget {
  pid: number;
  name: string;
}

export interface KillProcessesResult {
  killed_names: string[];
  killed_pids_count: number;
  skipped_whitelisted: string[];
  failed_names: string[];
  freed_mb: number;
  freed_label: string;
  log_summary: string;
}

export interface CpuInfo {
  name: string;
  physical_cores: number;
  logical_threads: number;
  base_clock_mhz: number;
}

export interface GpuInfo {
  name: string;
  driver_version: string;
  vram_gb: number;
  vram_source: string;
}

export interface RamInfo {
  total_gb: number;
  slots_used: number;
  slots_total: number;
  channels_label: string;
  ddr_type: string;
  speed_mts: number;
}

export interface BoardInfo {
  manufacturer: string;
  product: string;
  bios_version: string;
  bios_date: string;
}

export interface DiskInfo {
  model: string;
  media_type: string;
  total_gb: number;
  free_gb: number;
  drive_letters: string;
}

export interface MonitorInfo {
  name: string;
  width: number;
  height: number;
  refresh_hz: number;
}

export interface OsInfo {
  caption: string;
  display_version: string;
  build_number: string;
}

export interface HardwareSpecs {
  collected_at: string;
  device_type: string;
  on_battery: boolean;
  cpu: CpuInfo;
  gpus: GpuInfo[];
  ram: RamInfo;
  board: BoardInfo;
  disks: DiskInfo[];
  monitors: MonitorInfo[];
  os: OsInfo;
}

export type PowerPlanGoal =
  | "esports"
  | "balanced_gaming"
  | "quiet_cool"
  | "battery_saver";

export interface CpuTopology {
  vendor: string;
  arch: string;
  arch_label: string;
  cpu_name: string;
  physical_cores: number;
  logical_threads: number;
  p_cores: number | null;
  e_cores: number | null;
  is_x3d: boolean;
  form_factor: string;
  gpu_name: string;
}

export interface PowerPlanSettingChange {
  key: string;
  alias?: string;
  title_ru: string;
  subgroup_guid: string;
  setting_guid: string;
  ac_or_dc: string;
  unit: string;
  supported?: boolean;
  current_value: number | null;
  current_display: string;
  proposed_value: number;
  proposed_display: string;
  reason_ru: string;
}

export interface AiPowerPlanProposal {
  goal: PowerPlanGoal;
  plan_name: string;
  summary_ru: string;
  active_scheme_guid: string;
  source?: string;
  base_scheme_label?: string;
  idle_behavior_ru?: string;
  warnings?: string[];
  topology?: CpuTopology | null;
  changes: PowerPlanSettingChange[];
}

export interface PowerPlanState {
  previous_scheme_guid: string;
  created_scheme_guid: string;
  plan_name: string;
  created_at: string;
}

export type UiTheme = "dark" | "light";

export interface UiPrefs {
  theme: UiTheme;
  glass: boolean;
}

export type DiagnosticStatus = "ok" | "warn" | "na";

export interface DiagnosticItem {
  id: string;
  title: string;
  status: DiagnosticStatus;
  current_value: string;
  summary_ru: string;
  where_to_fix: string;
}

export interface SystemDiagnostics {
  scanned_at: string;
  ok_count: number;
  warn_count: number;
  na_count: number;
  items: DiagnosticItem[];
}

export type RestorePointOutcome =
  | "created"
  | "warn_no_admin"
  | "warn_rate_limited"
  | "warn_disabled"
  | "warn_failed";

export interface RestorePointResult {
  success: boolean;
  warning: boolean;
  outcome: RestorePointOutcome;
  message_ru: string;
  stdout: string;
  stderr: string;
  executed_cmd: string;
  created_at?: string | null;
}

export type BackupServiceState =
  | "available"
  | "disabled"
  | "no_admin"
  | "unavailable";

export interface BackupStatus {
  service_state: BackupServiceState;
  service_label_ru: string;
  service_detail_ru: string;
  last_restore_point_at?: string | null;
  last_restore_point_description?: string | null;
  restore_points_count: number;
  checked_at: string;
}

export interface BackupPrefs {
  auto_backup_before_first_tweak: boolean;
  auto_backup_before_first_cleanup: boolean;
  last_auto_backup_at: string | null;
}

export interface NvidiaSettingOption {
  value: string;
  label: string;
}

export interface NvidiaSettingItem {
  id: string;
  title: string;
  drs_id_hex: string;
  current_value: string;
  current_label: string;
  raw_dword: number | null;
  hint_ru: string;
  options: NvidiaSettingOption[];
}

export interface NvidiaStatus {
  available: boolean;
  driver_version: string | null;
  driver_branch: string | null;
  status_message: string;
  has_baseline: boolean;
  baseline_created_at: string | null;
  settings: NvidiaSettingItem[];
}

export interface NvidiaActionResult {
  success: boolean;
  warning: boolean;
  nvapi_status: number | null;
  message_ru: string;
  status: NvidiaStatus;
}

export interface NvidiaAppPowerMode {
  exe_name: string;
  profile_found: boolean;
  profile_name: string | null;
  mode: string;
  mode_label: string;
  raw_dword: number | null;
  inherited_dword: number | null;
  available: boolean;
  status_message: string;
}

export interface NvidiaAppPowerActionResult {
  success: boolean;
  warning: boolean;
  nvapi_status: number | null;
  message_ru: string;
  app_mode: NvidiaAppPowerMode;
  status: NvidiaStatus;
}

export type DnsPresetId = "dhcp" | "cloudflare" | "google";

export interface NetworkAdapterInfo {
  name: string;
  interface_description: string;
  interface_index: number;
  connection_type: string;
  link_speed: string;
  driver_version: string;
  driver_date: string | null;
  driver_age_years: number | null;
  driver_outdated: boolean;
  eee_enabled: boolean | null;
  power_saving_enabled: boolean | null;
  power_saving_detail_ru: string;
  power_saving_risk: boolean;
  dns_servers: string[];
  dns_preset: string;
  is_dhcp_dns: boolean;
  vpn_tun_active?: boolean;
  vpn_tun_adapter?: string | null;
  scanned_at: string;
}

export interface PingTargetResult {
  host: string;
  label: string;
  sent: number;
  received: number;
  loss_percent: number;
  avg_ms: number | null;
  min_ms: number | null;
  max_ms: number | null;
  jitter_ms: number | null;
  warning: boolean;
}

export interface NetworkPingReport {
  tested_at: string;
  avg_ms: number | null;
  jitter_ms: number | null;
  loss_percent: number;
  has_warning: boolean;
  local_tun_reply?: boolean;
  targets: PingTargetResult[];
}

export interface NetworkTweakItem {
  id: string;
  title: string;
  description: string;
  risk: string;
  enabled: boolean;
  status_checked: boolean;
  status_error: string | null;
  is_pre_existing: boolean;
  applied_by_app: boolean;
  verify_status: VerifyStatus;
  apply_cmd: string;
  revert_cmd: string;
  check_cmd: string;
}

export interface NetworkOverview {
  adapter: NetworkAdapterInfo | null;
  adapter_error: string | null;
  tweaks: NetworkTweakItem[];
}
