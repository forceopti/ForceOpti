export type TweakCategory = "Power" | "System" | "Gaming" | "Network" | "Cleanup";
export type TweakRisk = "safe" | "moderate";
export type TweakKind = "toggle" | "action";
export type NavTab = "dashboard" | "tweaks" | "cleaner" | "console";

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

export interface KillProcessesResult {
  killed_names: string[];
  killed_pids_count: number;
  skipped_whitelisted: string[];
  failed_names: string[];
  freed_mb: number;
  freed_label: string;
  log_summary: string;
}
