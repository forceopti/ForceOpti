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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TweakWithStatus {
    #[serde(flatten)]
    pub tweak: TweakDefinition,
    pub enabled: bool,
    pub status_checked: bool,
    pub status_error: Option<String>,
    pub is_pre_existing: bool,
    pub applied_by_app: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BaselineStore {
    pub created_at: String,
    pub pre_existing_ids: Vec<String>,
    pub applied_by_app_ids: Vec<String>,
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
