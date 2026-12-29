use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::Deserialize;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use crate::baseline::app_data_dir;
use crate::models::{
    AiConfig, AiConnectionTestResult, AiProviderPreset, AnalyzeProcessesResult, CleanerMode,
    CleanerVerdict, KillProcessTarget, KillProcessesResult, ProcessRecommendation,
};

const MIN_MEMORY_MB: f32 = 5.0;
const MAX_GROUPS: usize = 60;

const CRITICAL_WHITELIST: &[&str] = &[
    "system",
    "registry",
    "smss",
    "csrss",
    "wininit",
    "services",
    "lsass",
    "svchost",
    "winlogon",
    "dwm",
    "explorer",
    "fontdrvhost",
    "audiodg",
    "ctfmon",
    "conhost",
    "sihost",
    "taskhostw",
    "runtimebroker",
    "dllhost",
    "spoolsv",
    "searchindexer",
    "securityhealthservice",
    "msmpeng",
    "nissrv",
    "vgc",
    "vgtray",
    "easyanticheat",
    "easyanticheat_eos",
    "beservice",
    "faceitservice",
    "forceopti",
];

const FORCE_OPTIONAL_NAMES: &[&str] = &[
    "msedgewebview2",
    "steamwebhelper",
    "discordsystemhelper",
    "officeclicktorun",
    "nvidia overlay",
    "nvsphelper64",
    "steamservice",
    "xboxservice",
    "sing-box",
    "xray",
    "warp-svc",
    "happ",
    "happd",
    "tor",
    "clash",
    "v2ray",
    "tailscaled",
    "wireguard",
    "openvpn",
    "wslservice",
    "windowsterminal",
    "powershell",
    "openconsole",
    "cmd",
];

pub fn enforce_verdict_guard(name: &str, verdict: CleanerVerdict) -> CleanerVerdict {
    if verdict == CleanerVerdict::SafeKill {
        let norm = normalize_process_name(name);
        if FORCE_OPTIONAL_NAMES.contains(&norm.as_str()) {
            return CleanerVerdict::Optional;
        }
    }
    verdict
}

#[derive(Debug, Clone)]
struct ProcessGroup {
    name: String,
    count: usize,
    memory_bytes: u64,
    pids: Vec<u32>,
}

pub fn normalize_process_name(name: &str) -> String {
    let trimmed = name.trim().to_ascii_lowercase();
    trimmed.strip_suffix(".exe").unwrap_or(&trimmed).to_string()
}

pub fn is_whitelisted_process(name: &str, pid: Option<u32>, self_pid: u32) -> bool {
    if let Some(id) = pid {
        if id == self_pid || id <= 4 {
            return true;
        }
    }

    let raw_lower = name.trim().to_ascii_lowercase();
    if raw_lower.is_empty()
        || raw_lower == "system idle process"
        || raw_lower == "memory compression"
    {
        return true;
    }

    let normalized = normalize_process_name(&raw_lower);
    CRITICAL_WHITELIST.contains(&normalized.as_str())
}

#[cfg(test)]
pub fn filter_kill_candidates(names: &[String], self_pid: u32) -> (Vec<String>, Vec<String>) {
    let mut allowed = Vec::new();
    let mut skipped = Vec::new();
    let mut seen_allowed = HashSet::new();

    for raw in names {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_whitelisted_process(trimmed, None, self_pid) {
            skipped.push(trimmed.to_string());
        } else {
            let norm = normalize_process_name(trimmed);
            if seen_allowed.insert(norm.clone()) {
                allowed.push(norm);
            }
        }
    }

    (allowed, skipped)
}

fn format_memory_label(bytes: u64) -> String {
    let mb = bytes as f64 / (1024.0 * 1024.0);
    if mb >= 1024.0 {
        format!("{:.1} GB", bytes as f64 / (1024.0 * 1024.0 * 1024.0))
    } else {
        format!("{:.1} MB", mb)
    }
}

#[derive(Debug, Clone)]
struct ProcessEntry {
    pid: u32,
    parent_pid: Option<u32>,
    name: String,
    memory_bytes: u64,
    cmd_line: String,
    exe_path: String,
}

fn refresh_processes_with_metadata(sys: &mut System) {
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_memory()
            .with_cmd(UpdateKind::Always)
            .with_exe(UpdateKind::OnlyIfNotSet)
            .with_cwd(UpdateKind::OnlyIfNotSet),
    );
}

fn snapshot_processes(sys: &System) -> Vec<ProcessEntry> {
    sys.processes()
        .iter()
        .map(|(pid, process)| {
            let cmd_line = process
                .cmd()
                .iter()
                .map(|part| part.to_string_lossy())
                .collect::<Vec<_>>()
                .join(" ");

            let mut path_parts = Vec::new();
            if let Some(exe) = process.exe() {
                path_parts.push(exe.to_string_lossy().into_owned());
            }
            if let Some(cwd) = process.cwd() {
                path_parts.push(cwd.to_string_lossy().into_owned());
            }

            ProcessEntry {
                pid: pid.as_u32(),
                parent_pid: process.parent().map(|p| p.as_u32()),
                name: process.name().to_string_lossy().into_owned(),
                memory_bytes: process.memory(),
                cmd_line,
                exe_path: path_parts.join(" "),
            }
        })
        .collect()
}

fn is_forceopti_webview2_entry(entry: &ProcessEntry) -> bool {
    if normalize_process_name(&entry.name) != "msedgewebview2" {
        return false;
    }
    if entry.cmd_line.trim().is_empty() {
        return true;
    }
    let cmd_lower = entry.cmd_line.to_lowercase();
    let path_lower = entry.exe_path.to_lowercase();
    cmd_lower.contains("com.forceopti.app")
        || cmd_lower.contains("forceopti")
        || path_lower.contains("com.forceopti.app")
        || path_lower.contains("forceopti")
}

fn collect_protected_pids(entries: &[ProcessEntry], self_pid: u32) -> HashSet<u32> {
    let mut protected = HashSet::new();
    let mut queue = VecDeque::new();

    if protected.insert(self_pid) {
        queue.push_back(self_pid);
    }

    let mut children_by_parent: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in entries {
        if let Some(parent) = entry.parent_pid {
            if parent != entry.pid {
                children_by_parent
                    .entry(parent)
                    .or_default()
                    .push(entry.pid);
            }
        }

        let is_seed = normalize_process_name(&entry.name) == "forceopti"
            || is_forceopti_webview2_entry(entry);
        if is_seed && protected.insert(entry.pid) {
            queue.push_back(entry.pid);
        }
    }

    while let Some(parent_pid) = queue.pop_front() {
        if let Some(children) = children_by_parent.get(&parent_pid) {
            for &child_pid in children {
                if protected.insert(child_pid) {
                    queue.push_back(child_pid);
                }
            }
        }
    }

    protected
}

fn build_process_groups(entries: &[ProcessEntry], self_pid: u32) -> Vec<ProcessGroup> {
    let protected_pids = collect_protected_pids(entries, self_pid);
    let mut grouped: HashMap<String, ProcessGroup> = HashMap::new();

    for entry in entries {
        if protected_pids.contains(&entry.pid)
            || is_whitelisted_process(&entry.name, Some(entry.pid), self_pid)
        {
            continue;
        }

        let key = entry.name.to_ascii_lowercase();
        let group = grouped.entry(key).or_insert_with(|| ProcessGroup {
            name: entry.name.clone(),
            count: 0,
            memory_bytes: 0,
            pids: Vec::new(),
        });

        group.count += 1;
        group.memory_bytes = group.memory_bytes.saturating_add(entry.memory_bytes);
        group.pids.push(entry.pid);
    }

    let min_bytes = (MIN_MEMORY_MB as f64 * 1024.0 * 1024.0) as u64;
    let mut groups: Vec<ProcessGroup> = grouped
        .into_values()
        .filter(|g| g.memory_bytes >= min_bytes)
        .collect();

    groups.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
    groups.truncate(MAX_GROUPS);
    groups
}

#[cfg(test)]
fn select_kill_targets(
    entries: &[ProcessEntry],
    allowed_norms: &HashSet<String>,
    self_pid: u32,
) -> Vec<(u32, String, u64)> {
    let protected_pids = collect_protected_pids(entries, self_pid);
    let mut targets = Vec::new();

    for entry in entries {
        if protected_pids.contains(&entry.pid)
            || is_whitelisted_process(&entry.name, Some(entry.pid), self_pid)
        {
            continue;
        }

        let norm = normalize_process_name(&entry.name);
        if allowed_norms.contains(&norm) {
            targets.push((entry.pid, entry.name.clone(), entry.memory_bytes));
        }
    }

    targets
}

fn select_kill_targets_by_pid(
    entries: &[ProcessEntry],
    requested: &[KillProcessTarget],
    self_pid: u32,
) -> (Vec<(u32, String, u64)>, Vec<String>) {
    let protected_pids = collect_protected_pids(entries, self_pid);
    let mut entry_by_pid: HashMap<u32, &ProcessEntry> = HashMap::with_capacity(entries.len());
    for entry in entries {
        entry_by_pid.insert(entry.pid, entry);
    }

    let mut targets = Vec::new();
    let mut skipped_whitelisted = Vec::new();
    let mut seen_skipped: HashSet<String> = HashSet::new();
    let mut seen_pids: HashSet<u32> = HashSet::new();

    for req in requested {
        let req_name = req.name.trim();
        if req_name.is_empty() {
            continue;
        }
        if is_whitelisted_process(req_name, Some(req.pid), self_pid) {
            let norm = normalize_process_name(req_name);
            if seen_skipped.insert(norm) {
                skipped_whitelisted.push(req_name.to_string());
            }
            continue;
        }
        if protected_pids.contains(&req.pid) || !seen_pids.insert(req.pid) {
            continue;
        }
        let Some(entry) = entry_by_pid.get(&req.pid) else {
            continue;
        };
        if is_whitelisted_process(&entry.name, Some(entry.pid), self_pid) {
            let norm = normalize_process_name(&entry.name);
            if seen_skipped.insert(norm) {
                skipped_whitelisted.push(entry.name.clone());
            }
            continue;
        }
        if normalize_process_name(&entry.name) != normalize_process_name(req_name) {
            continue;
        }
        targets.push((entry.pid, entry.name.clone(), entry.memory_bytes));
    }

    (targets, skipped_whitelisted)
}

fn collect_process_groups() -> Vec<ProcessGroup> {
    let mut sys = System::new();
    refresh_processes_with_metadata(&mut sys);
    let entries = snapshot_processes(&sys);
    build_process_groups(&entries, std::process::id())
}

fn ai_config_path() -> PathBuf {
    app_data_dir().join("ai_config.json")
}

pub fn get_ai_providers() -> Vec<AiProviderPreset> {
    vec![
        AiProviderPreset {
            id: "gemini".to_string(),
            name: "Google Gemini".to_string(),
            short_name: "Gemini".to_string(),
            badge: "FREE TIER".to_string(),
            base_url: "https://generativelanguage.googleapis.com/v1beta/openai".to_string(),
            default_model: String::new(),
            preset_models: Vec::new(),
            key_url: "https://aistudio.google.com/apikey".to_string(),
            requires_key: true,
        },
        AiProviderPreset {
            id: "openrouter".to_string(),
            name: "OpenRouter".to_string(),
            short_name: "OpenRouter".to_string(),
            badge: "FREE MODELS".to_string(),
            base_url: "https://openrouter.ai/api/v1".to_string(),
            default_model: "openrouter/free".to_string(),
            preset_models: vec![
                "openrouter/free".to_string(),
                "google/gemma-4-31b-it:free".to_string(),
                "nvidia/nemotron-3.5-lightning:free".to_string(),
                "nvidia/nemotron-3-ultra-550b-a55b:free".to_string(),
            ],
            key_url: "https://openrouter.ai/keys".to_string(),
            requires_key: true,
        },
        AiProviderPreset {
            id: "groq".to_string(),
            name: "Groq".to_string(),
            short_name: "Groq".to_string(),
            badge: "FREE TIER".to_string(),
            base_url: "https://api.groq.com/openai/v1".to_string(),
            default_model: "llama-3.3-70b-versatile".to_string(),
            preset_models: vec![
                "llama-3.3-70b-versatile".to_string(),
                "llama-3.1-8b-instant".to_string(),
            ],
            key_url: "https://console.groq.com/keys".to_string(),
            requires_key: true,
        },
        AiProviderPreset {
            id: "custom".to_string(),
            name: "Custom / Local".to_string(),
            short_name: "Custom".to_string(),
            badge: "LOCAL / API".to_string(),
            base_url: "http://localhost:11434/v1".to_string(),
            default_model: "llama3.2".to_string(),
            preset_models: Vec::new(),
            key_url: String::new(),
            requires_key: false,
        },
    ]
}

pub fn sanitize_input_value(raw: &str) -> String {
    let mut s = raw.replace(['\r', '\n'], "").trim().to_string();
    loop {
        let trimmed = s.trim();
        if trimmed.len() >= 2
            && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
                || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
        {
            s = trimmed[1..trimmed.len() - 1].trim().to_string();
        } else {
            return trimmed.to_string();
        }
    }
}

pub fn normalize_base_url(raw: &str) -> String {
    let cleaned = sanitize_input_value(raw);
    let collapsed = if let Some(idx) = cleaned.find("://") {
        let (scheme, rest) = cleaned.split_at(idx + 3);
        let mut norm_rest = String::with_capacity(rest.len());
        let mut prev_slash = false;
        for ch in rest.chars() {
            if ch == '/' {
                if !prev_slash {
                    norm_rest.push(ch);
                    prev_slash = true;
                }
            } else {
                prev_slash = false;
                norm_rest.push(ch);
            }
        }
        format!("{scheme}{norm_rest}")
    } else {
        cleaned
    };
    collapsed.trim_end_matches('/').to_string()
}

pub fn strip_url_query(url: &str) -> String {
    let no_query = url.split('?').next().unwrap_or(url);
    no_query.split('#').next().unwrap_or(no_query).to_string()
}

pub fn redact_secret(text: &str, api_key: &str) -> String {
    let secret = api_key.trim();
    if secret.is_empty() {
        text.to_string()
    } else {
        text.replace(secret, "[REDACTED]")
    }
}

fn find_provider(id: &str) -> Option<AiProviderPreset> {
    get_ai_providers().into_iter().find(|p| p.id == id)
}

fn infer_provider_id(base_url: &str) -> &'static str {
    let lower = base_url.to_ascii_lowercase();
    if lower.contains("generativelanguage.googleapis.com") {
        "gemini"
    } else if lower.contains("openrouter.ai") {
        "openrouter"
    } else if lower.contains("api.groq.com") {
        "groq"
    } else if lower.is_empty() {
        "gemini"
    } else {
        "custom"
    }
}

pub fn hydrate_ai_config(mut cfg: AiConfig) -> AiConfig {
    let mut provider_id = cfg.provider_id.trim().to_string();
    if provider_id.is_empty() || find_provider(&provider_id).is_none() {
        provider_id = infer_provider_id(&cfg.base_url).to_string();
    }

    let preset = find_provider(&provider_id)
        .unwrap_or_else(|| find_provider("gemini").expect("gemini preset exists"));

    let mut base_url = normalize_base_url(&cfg.base_url);
    if base_url.is_empty() {
        base_url = preset.base_url.clone();
    }

    let mut api_key = cfg.api_key.trim().to_string();
    if api_key.is_empty() {
        if let Some(saved_key) = cfg.provider_keys.get(&provider_id) {
            api_key = saved_key.trim().to_string();
        }
    } else {
        cfg.provider_keys
            .entry(provider_id.clone())
            .or_insert_with(|| api_key.clone());
    }

    let mut model = cfg.model.trim().to_string();
    if model.is_empty() {
        model = cfg
            .provider_models
            .get(&provider_id)
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| preset.default_model.clone());
    } else {
        cfg.provider_models
            .entry(provider_id.clone())
            .or_insert_with(|| model.clone());
    }

    AiConfig {
        provider_id,
        base_url,
        api_key,
        model,
        provider_keys: cfg.provider_keys,
        provider_models: cfg.provider_models,
    }
}

pub fn hydrate_draft_config(cfg: AiConfig) -> AiConfig {
    let mut provider_id = sanitize_input_value(&cfg.provider_id);
    if provider_id.is_empty() || find_provider(&provider_id).is_none() {
        provider_id = infer_provider_id(&cfg.base_url).to_string();
    }

    let preset = find_provider(&provider_id)
        .unwrap_or_else(|| find_provider("gemini").expect("gemini preset exists"));

    let mut base_url = normalize_base_url(&cfg.base_url);
    if base_url.is_empty() {
        base_url = preset.base_url.clone();
    }

    let api_key = sanitize_input_value(&cfg.api_key);
    let model = sanitize_input_value(&cfg.model);

    AiConfig {
        provider_id,
        base_url,
        api_key,
        model,
        provider_keys: cfg.provider_keys,
        provider_models: cfg.provider_models,
    }
}

pub fn default_ai_config() -> AiConfig {
    let gemini = find_provider("gemini").expect("gemini preset exists");

    AiConfig {
        provider_id: gemini.id,
        base_url: gemini.base_url,
        api_key: String::new(),
        model: String::new(),
        provider_keys: HashMap::new(),
        provider_models: HashMap::new(),
    }
}

pub fn load_ai_config() -> AiConfig {
    let Ok(raw) = fs::read_to_string(ai_config_path()) else {
        return default_ai_config();
    };

    match serde_json::from_str::<AiConfig>(&raw) {
        Ok(parsed) => hydrate_ai_config(parsed),
        Err(_) => default_ai_config(),
    }
}

pub fn save_ai_config(config: &AiConfig) -> Result<(), String> {
    let dir = app_data_dir();
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Не удалось создать каталог конфигурации: {err}"))?;

    let mut hydrated = hydrate_ai_config(config.clone());
    hydrated.provider_keys.insert(
        hydrated.provider_id.clone(),
        hydrated.api_key.trim().to_string(),
    );
    if !hydrated.model.trim().is_empty() {
        hydrated
            .provider_models
            .insert(hydrated.provider_id.clone(), hydrated.model.trim().to_string());
    }

    let json = serde_json::to_string_pretty(&hydrated)
        .map_err(|err| format!("Не удалось сериализовать ai_config.json: {err}"))?;
    fs::write(ai_config_path(), json)
        .map_err(|err| format!("Не удалось сохранить ai_config.json: {err}"))
}

pub fn build_chat_completions_url(base_url: &str) -> String {
    let clean = normalize_base_url(base_url);
    if clean.ends_with("/chat/completions") {
        clean
    } else {
        format!("{clean}/chat/completions")
    }
}

pub fn build_models_url(base_url: &str) -> String {
    let clean = normalize_base_url(base_url);
    if let Some(prefix) = clean.strip_suffix("/chat/completions") {
        format!("{prefix}/models")
    } else if clean.ends_with("/models") {
        clean
    } else {
        format!("{clean}/models")
    }
}

pub fn build_request_headers(config: &AiConfig) -> Vec<(String, String)> {
    let mut headers = Vec::new();
    let key = config.api_key.trim();
    if !key.is_empty() {
        headers.push(("Authorization".to_string(), format!("Bearer {key}")));
    }

    let is_openrouter = config.provider_id == "openrouter"
        || config.base_url.to_ascii_lowercase().contains("openrouter.ai");
    if is_openrouter {
        headers.push((
            "HTTP-Referer".to_string(),
            "https://forceopti.local".to_string(),
        ));
        headers.push(("X-Title".to_string(), "ForceOpti".to_string()));
    }
    headers
}

pub fn filter_and_sort_models(ids: Vec<String>, only_free: bool) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut list: Vec<String> = ids
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .filter(|s| {
            if only_free {
                s == "openrouter/free" || s.ends_with(":free")
            } else {
                true
            }
        })
        .filter(|s| seen.insert(s.clone()))
        .collect();

    list.sort_by(|a, b| match (a == "openrouter/free", b == "openrouter/free") {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.cmp(b),
    });
    list
}

fn format_error_chain(err: &(dyn std::error::Error + 'static), api_key: &str) -> String {
    let mut parts = vec![err.to_string()];
    let mut current = err.source();
    while let Some(source) = current {
        parts.push(source.to_string());
        current = source.source();
    }
    redact_secret(&parts.join(" -> "), api_key)
}

pub(crate) fn format_reqwest_error(
    target_url: &str,
    latency_ms: u64,
    err: &reqwest::Error,
    api_key: &str,
) -> String {
    let clean_url = redact_secret(&strip_url_query(target_url), api_key);
    let status_part = err
        .status()
        .map(|s| format!(" | status={s}"))
        .unwrap_or_default();
    let chain = format_error_chain(err, api_key);
    format!(
        "URL: {clean_url} | {latency_ms} ms | flags: timeout={}, connect={}, builder={}, request={}, decode={}{status_part} | {chain}",
        err.is_timeout(),
        err.is_connect(),
        err.is_builder(),
        err.is_request(),
        err.is_decode()
    )
}

pub(crate) fn format_http_status_error(
    target_url: &str,
    latency_ms: u64,
    status: reqwest::StatusCode,
    body: &str,
    api_key: &str,
) -> String {
    let code = status.as_u16();
    let lower = body.to_ascii_lowercase();
    let hint = if code == 401 {
        "Неверный API-ключ для выбранного провайдера. "
    } else if code == 403
        || (code == 400
            && (lower.contains("location")
                || lower.contains("region")
                || lower.contains("country")
                || lower.contains("not available")
                || lower.contains("unsupported")))
    {
        "Доступ к API ограничен в вашем регионе (проверьте системный VPN/TUN). "
    } else if code == 429 {
        "Превышен лимит запросов (429). "
    } else if code == 404 {
        "Ресурс или модель не найдены (404). "
    } else if code == 502 {
        "Ошибка шлюза провайдера (HTTP 502 Bad Gateway). "
    } else if code == 503 {
        "Сервер провайдера временно перегружен (HTTP 503 Service Unavailable). "
    } else if code == 504 {
        "Таймаут ответа от шлюза провайдера (HTTP 504 Gateway Timeout). "
    } else {
        ""
    };

    let clean_url = redact_secret(&strip_url_query(target_url), api_key);
    let clean_body: String = redact_secret(body.trim(), api_key).chars().take(300).collect();
    if clean_body.is_empty() {
        format!("{hint}URL: {clean_url} | HTTP {status} | {latency_ms} ms")
    } else {
        format!("{hint}URL: {clean_url} | HTTP {status} | {latency_ms} ms | body: {clean_body}")
    }
}

pub fn normalize_model_for_provider(provider_id: &str, base_url: &str, model: &str) -> String {
    let trimmed = model.trim();
    let is_gemini = provider_id == "gemini"
        || base_url
            .to_ascii_lowercase()
            .contains("generativelanguage.googleapis.com");
    if is_gemini {
        trimmed.strip_prefix("models/").unwrap_or(trimmed).to_string()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(timeout_secs))
        .pool_max_idle_per_host(0)
        .http1_only()
        .build()
        .map_err(|err| format!("Не удалось инициализировать HTTP-клиент: {err}"))
}

pub(crate) fn apply_headers(
    mut builder: reqwest::RequestBuilder,
    headers: &[(String, String)],
) -> reqwest::RequestBuilder {
    for (k, v) in headers {
        builder = builder.header(k.as_str(), v.as_str());
    }
    builder
}

pub(crate) fn validate_config_for_request(
    config: AiConfig,
    require_model: bool,
) -> Result<AiConfig, String> {
    let hydrated = hydrate_draft_config(config);
    if hydrated.base_url.trim().is_empty() {
        return Err("Не заполнен Base URL в настройках API Config.".to_string());
    }
    if require_model && hydrated.model.trim().is_empty() {
        return Err("Не выбрана модель в настройках API Config.".to_string());
    }
    let requires_key = find_provider(&hydrated.provider_id)
        .map(|p| p.requires_key)
        .unwrap_or(false);
    if requires_key && hydrated.api_key.trim().is_empty() {
        return Err("Не указан API-ключ для выбранного провайдера.".to_string());
    }
    Ok(hydrated)
}

fn classify_offline_signature(norm_name: &str) -> Option<(CleanerVerdict, &'static str)> {
    match norm_name {
        "onedrive" | "onedrive.sync.service" | "filecoauth" => Some((
            CleanerVerdict::SafeKill,
            "Фоновая синхронизация OneDrive; можно закрыть перед игрой.",
        )),
        "googleupdate" | "microsoftedgeupdate" | "edgeupdate" | "opera_autoupdate"
        | "braveupdate" | "jusched" | "acrotray" | "adobearm" | "adobeupdateservice"
        | "ccxprocess" | "coresync" | "armsvc" => Some((
            CleanerVerdict::SafeKill,
            "Фоновый сервис обновлений и телеметрии стороннего ПО.",
        )),
        "widgets" | "widgetservice" | "phoneexperiencehost" | "yourphone"
        | "gamebarpresencewriter" | "gamebarftserver" | "cortana" => Some((
            CleanerVerdict::SafeKill,
            "Фоновый системный компонент или оверлей Windows, не нужен в игре.",
        )),
        "armourycrate"
        | "armourycrate.usersessionhelper"
        | "acpowernotification"
        | "lightingservice"
        | "razercentral"
        | "razercentralservice"
        | "razer synapse 3"
        | "razersynapse"
        | "lghub_agent"
        | "lghub_updater"
        | "icue"
        | "corsair.service"
        | "nahimicsvc" => Some((
            CleanerVerdict::SafeKill,
            "Фоновая утилита периферии/RGB; профиль железа обычно сохраняется.",
        )),
        "skypebackgroundhost" | "skype" => Some((
            CleanerVerdict::SafeKill,
            "Фоновый процесс Skype, потребляющий память в простое.",
        )),
        "gamebar" | "searchhost" => Some((
            CleanerVerdict::Optional,
            "Компонент интерфейса Windows (Game Bar / Поиск); система перезапустит при вызове.",
        )),
        "msteams" | "ms-teams" | "teams" | "zoom" | "slack" => Some((
            CleanerVerdict::Optional,
            "Фоновый мессенджер или клиент видеосвязи; закройте, если не на созвоне.",
        )),
        "steam" | "steamwebhelper" => Some((
            CleanerVerdict::Optional,
            "Клиент и веб-оверлей Steam; закрывать, если не играете через Steam.",
        )),
        "epicgameslauncher" | "epicwebhelper" => Some((
            CleanerVerdict::Optional,
            "Лаунчер Epic Games; безопасно закрывается при запуске других игр.",
        )),
        "battle.net" | "agent" | "eadesktop" | "eabackgroundservice" | "upc"
        | "ubisoftconnect" | "riotclientservices" | "riotclientux" => Some((
            CleanerVerdict::Optional,
            "Игровой лаунчер; можно выгрузить, если игра запущена не из него.",
        )),
        "discord" | "discordptb" | "discordcanary" => Some((
            CleanerVerdict::Optional,
            "Голосовой и текстовый клиент Discord; закройте, если не в звонке.",
        )),
        "telegram" | "ayugram" => Some((
            CleanerVerdict::Optional,
            "Фоновый клиент Telegram, удерживающий медиа-кэш в памяти.",
        )),
        "chrome" | "msedge" | "msedgewebview2" | "firefox" | "opera" | "brave"
        | "yandex" | "vivaldi" => Some((
            CleanerVerdict::Optional,
            "Браузер или WebView-процессы; закрытие освободит заметный объём RAM.",
        )),
        "spotify" | "yandexmusic" => Some((
            CleanerVerdict::Optional,
            "Музыкальный плеер в фоне; безопасно закрывается перед игрой.",
        )),
        "obs64" | "obs32" | "streamlabs obs" => Some((
            CleanerVerdict::Optional,
            "Программа записи/стриминга; закрывайте только если запись не идёт.",
        )),
        "qbittorrent" | "utorrent" | "bittorrent" => Some((
            CleanerVerdict::Optional,
            "Торрент-клиент, создающий нагрузку на диск и сетевой стек.",
        )),
        "code" | "cursor" | "devenv" => Some((
            CleanerVerdict::Optional,
            "Редактор кода или IDE с высоким потреблением оперативной памяти.",
        )),
        _ => None,
    }
}

fn build_offline_recommendations(groups: &[ProcessGroup]) -> Vec<ProcessRecommendation> {
    let self_pid = std::process::id();
    let mut recs = Vec::new();

    for group in groups {
        if is_whitelisted_process(&group.name, None, self_pid) {
            continue;
        }
        let norm = normalize_process_name(&group.name);
        if let Some((verdict, reason)) = classify_offline_signature(&norm) {
            let final_verdict = enforce_verdict_guard(&group.name, verdict);
            let memory_mb = ((group.memory_bytes as f64 / (1024.0 * 1024.0)) * 10.0).round()
                as f32
                / 10.0;
            recs.push(ProcessRecommendation {
                name: group.name.clone(),
                count: group.count,
                memory_mb,
                pids: group.pids.clone(),
                verdict: final_verdict,
                reason_ru: reason.to_string(),
            });
        }
    }

    recs.sort_by(|a, b| {
        let rank_a = match a.verdict {
            CleanerVerdict::SafeKill => 0,
            CleanerVerdict::Optional => 1,
            CleanerVerdict::Keep => 2,
        };
        let rank_b = match b.verdict {
            CleanerVerdict::SafeKill => 0,
            CleanerVerdict::Optional => 1,
            CleanerVerdict::Keep => 2,
        };
        rank_a.cmp(&rank_b).then_with(|| {
            b.memory_mb
                .partial_cmp(&a.memory_mb)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });

    recs
}

#[derive(Debug, Deserialize)]
pub(crate) struct ChatCompletionResponse {
    pub(crate) choices: Vec<ChatChoice>,
    #[serde(default)]
    pub(crate) model: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModelsListResponse {
    data: Vec<ModelEntry>,
}

#[derive(Debug, Deserialize)]
struct ModelEntry {
    id: String,
}

#[derive(Debug, Deserialize)]
struct GeminiNativeModelsResponse {
    #[serde(default)]
    models: Vec<GeminiNativeModelEntry>,
}

#[derive(Debug, Deserialize)]
struct GeminiNativeModelEntry {
    name: String,
}

pub fn parse_gemini_native_models(raw_json: &str) -> Result<Vec<String>, String> {
    let parsed: GeminiNativeModelsResponse = serde_json::from_str(raw_json)
        .map_err(|err| format!("Не удалось разобрать ответ нативного Gemini API: {err}"))?;
    let ids: Vec<String> = parsed
        .models
        .into_iter()
        .map(|m| m.name.trim().strip_prefix("models/").unwrap_or(m.name.trim()).to_string())
        .collect();
    Ok(filter_and_sort_models(ids, false))
}

#[derive(Debug, Deserialize)]
pub(crate) struct ChatChoice {
    pub(crate) message: ChatMessage,
}

#[derive(Debug, Deserialize)]
pub(crate) struct ChatMessage {
    pub(crate) content: String,
}

#[derive(Debug, Deserialize)]
struct RawAiRecommendation {
    name: String,
    verdict: CleanerVerdict,
    reason_ru: String,
}

#[derive(Debug, Deserialize)]
struct RawAiWrapper {
    #[serde(alias = "recommendations", alias = "items")]
    processes: Vec<RawAiRecommendation>,
}

pub(crate) fn strip_markdown_fences(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(rest);
        return after_lang
            .trim()
            .strip_suffix("```")
            .unwrap_or(after_lang)
            .trim()
            .to_string();
    }
    trimmed.to_string()
}

fn parse_ai_recommendations(
    content: &str,
    groups: &[ProcessGroup],
    self_pid: u32,
) -> Result<Vec<ProcessRecommendation>, String> {
    let cleaned = strip_markdown_fences(content);

    let raw_items: Vec<RawAiRecommendation> =
        if let Ok(list) = serde_json::from_str::<Vec<RawAiRecommendation>>(&cleaned) {
            list
        } else if let Ok(wrapped) = serde_json::from_str::<RawAiWrapper>(&cleaned) {
            wrapped.processes
        } else {
            return Err(
                "Модель вернула невалидный JSON. Ожидался массив { name, verdict, reason_ru }."
                    .to_string(),
            );
        };

    let mut group_by_norm: HashMap<String, &ProcessGroup> = HashMap::new();
    for group in groups {
        group_by_norm.insert(normalize_process_name(&group.name), group);
    }

    let mut recs = Vec::new();
    let mut seen = HashSet::new();

    for item in raw_items {
        if item.verdict == CleanerVerdict::Keep {
            continue;
        }
        if is_whitelisted_process(&item.name, None, self_pid) {
            continue;
        }

        let norm = normalize_process_name(&item.name);
        if !seen.insert(norm.clone()) {
            continue;
        }

        let Some(group) = group_by_norm.get(&norm) else {
            continue;
        };

        let memory_mb =
            ((group.memory_bytes as f64 / (1024.0 * 1024.0)) * 10.0).round() as f32 / 10.0;
        let reason = item.reason_ru.trim();
        let guarded_verdict = enforce_verdict_guard(&group.name, item.verdict);
        recs.push(ProcessRecommendation {
            name: group.name.clone(),
            count: group.count,
            memory_mb,
            pids: group.pids.clone(),
            verdict: guarded_verdict,
            reason_ru: if reason.is_empty() {
                "Рекомендовано ИИ-анализом к выгрузке.".to_string()
            } else {
                reason.to_string()
            },
        });
    }

    recs.sort_by(|a, b| {
        let rank_a = match a.verdict {
            CleanerVerdict::SafeKill => 0,
            CleanerVerdict::Optional => 1,
            CleanerVerdict::Keep => 2,
        };
        let rank_b = match b.verdict {
            CleanerVerdict::SafeKill => 0,
            CleanerVerdict::Optional => 1,
            CleanerVerdict::Keep => 2,
        };
        rank_a.cmp(&rank_b).then_with(|| {
            b.memory_mb
                .partial_cmp(&a.memory_mb)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });

    Ok(recs)
}

pub async fn analyze_processes(mode: CleanerMode) -> Result<AnalyzeProcessesResult, String> {
    let groups = tauri::async_runtime::spawn_blocking(collect_process_groups)
        .await
        .map_err(|err| format!("Ошибка сбора списка процессов: {err}"))?;
    let total_scanned_groups = groups.len();

    match mode {
        CleanerMode::Offline => {
            let recs = build_offline_recommendations(&groups);
            let note = format!(
                "Offline-анализ: проверено групп процессов (>5 MB): {total_scanned_groups}, найдено рекомендаций: {}.",
                recs.len()
            );
            Ok(AnalyzeProcessesResult {
                mode,
                total_scanned_groups,
                recommendations: recs,
                summary_note: note,
            })
        }
        CleanerMode::Ai => {
            let config = validate_config_for_request(load_ai_config(), true)?;
            let endpoint = build_chat_completions_url(&config.base_url);
            let headers = build_request_headers(&config);
            let effective_model = normalize_model_for_provider(
                &config.provider_id,
                &config.base_url,
                &config.model,
            );

            let compact_input: Vec<serde_json::Value> = groups
                .iter()
                .map(|g| {
                    let mb = ((g.memory_bytes as f64 / (1024.0 * 1024.0)) * 10.0).round() / 10.0;
                    serde_json::json!({
                        "name": g.name,
                        "count": g.count,
                        "memory_mb": mb,
                    })
                })
                .collect();

            let system_prompt = "Ты системный аналитик Windows. Тебе передан JSON-список активных групп процессов (>5 MB RAM), из которых уже исключены критические системные процессы. Ищи не только тяжёлые приложения (браузеры, лаунчеры, мессенджеры), но и фоновый системный мусор Windows: виджеты, телеметрию, апдейтеры, хелперы периферии и оверлеи. НИКОГДА не ставь safe_kill для VPN/прокси (sing-box, xray, warp-svc, happ, clash, v2ray, wireguard, openvpn, tailscaled, tor), терминалов/консолей (windowsterminal, powershell, openconsole, cmd, wslservice) и общих рантаймов/хелперов активных программ (msedgewebview2, steamwebhelper, discordsystemhelper, officeclicktorun, nvidia overlay, nvsphelper64, steamservice, xboxservice) — для них используй только optional или keep. Верни СТРОГО валидный JSON-массив объектов без пояснений и без markdown: [{\"name\": \"...\", \"verdict\": \"safe_kill\" | \"optional\" | \"keep\", \"reason_ru\": \"краткая причина на русском до 90 символов\"}]. Используй safe_kill только для фонового мусора, виджетов и апдейтеров; optional — для браузеров, лаунчеров, мессенджеров и VPN/терминалов; keep — для драйверов, аудио и нужных сервисов.";

            let payload = serde_json::json!({
                "model": effective_model,
                "temperature": 0.1,
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": serde_json::to_string(&compact_input).unwrap_or_default() }
                ]
            });

            let client = build_http_client(60)?;
            let started = Instant::now();
            let req = apply_headers(client.post(&endpoint).json(&payload), &headers);
            let response = req.send().await.map_err(|err| {
                format_reqwest_error(
                    &endpoint,
                    started.elapsed().as_millis() as u64,
                    &err,
                    &config.api_key,
                )
            })?;

            let latency_ms = started.elapsed().as_millis() as u64;
            let status = response.status();
            if !status.is_success() {
                let body = response.text().await.unwrap_or_default();
                return Err(format_http_status_error(
                    &endpoint,
                    latency_ms,
                    status,
                    &body,
                    &config.api_key,
                ));
            }

            let completion: ChatCompletionResponse = response.json().await.map_err(|err| {
                format_reqwest_error(
                    &endpoint,
                    started.elapsed().as_millis() as u64,
                    &err,
                    &config.api_key,
                )
            })?;

            let content = completion
                .choices
                .first()
                .map(|c| c.message.content.as_str())
                .ok_or_else(|| "AI API вернул пустой список choices.".to_string())?;

            let recs = parse_ai_recommendations(content, &groups, std::process::id())?;
            let note = format!(
                "AI-анализ ({}) завершён: проверено {total_scanned_groups} групп, рекомендаций: {}.",
                effective_model,
                recs.len()
            );

            Ok(AnalyzeProcessesResult {
                mode,
                total_scanned_groups,
                recommendations: recs,
                summary_note: note,
            })
        }
    }
}

pub async fn test_ai_connection(config: AiConfig) -> AiConnectionTestResult {
    let started = Instant::now();
    let validated = match validate_config_for_request(config, true) {
        Ok(cfg) => cfg,
        Err(msg) => {
            return AiConnectionTestResult {
                ok: false,
                latency_ms: 0,
                message: msg,
                resolved_model: None,
            };
        }
    };

    let endpoint = build_chat_completions_url(&validated.base_url);
    let headers = build_request_headers(&validated);
    let effective_model = normalize_model_for_provider(
        &validated.provider_id,
        &validated.base_url,
        &validated.model,
    );
    let payload = serde_json::json!({
        "model": effective_model,
        "temperature": 0,
        "max_tokens": 16,
        "messages": [
            { "role": "user", "content": "Reply OK" }
        ]
    });

    let client = match build_http_client(45) {
        Ok(c) => c,
        Err(err) => {
            return AiConnectionTestResult {
                ok: false,
                latency_ms: started.elapsed().as_millis() as u64,
                message: err,
                resolved_model: None,
            };
        }
    };

    let response = match apply_headers(client.post(&endpoint).json(&payload), &headers)
        .send()
        .await
    {
        Ok(res) => res,
        Err(err) => {
            let latency_ms = started.elapsed().as_millis() as u64;
            return AiConnectionTestResult {
                ok: false,
                latency_ms,
                message: format_reqwest_error(&endpoint, latency_ms, &err, &validated.api_key),
                resolved_model: None,
            };
        }
    };

    let latency_ms = started.elapsed().as_millis() as u64;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return AiConnectionTestResult {
            ok: false,
            latency_ms,
            message: format_http_status_error(
                &endpoint,
                latency_ms,
                status,
                &body,
                &validated.api_key,
            ),
            resolved_model: None,
        };
    }

    let resolved_model = response
        .json::<ChatCompletionResponse>()
        .await
        .ok()
        .and_then(|c| c.model);

    AiConnectionTestResult {
        ok: true,
        latency_ms,
        message: "Подключение успешно".to_string(),
        resolved_model,
    }
}

pub async fn fetch_provider_models(
    config: AiConfig,
    only_free: bool,
) -> Result<Vec<String>, String> {
    let hydrated = validate_config_for_request(config, false)?;
    let endpoint = build_models_url(&hydrated.base_url);
    let headers = build_request_headers(&hydrated);
    let client = build_http_client(15)?;

    let started = Instant::now();
    let response = apply_headers(client.get(&endpoint), &headers)
        .send()
        .await
        .map_err(|err| {
            format_reqwest_error(
                &endpoint,
                started.elapsed().as_millis() as u64,
                &err,
                &hydrated.api_key,
            )
        })?;

    let latency_ms = started.elapsed().as_millis() as u64;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let is_gemini = hydrated.provider_id == "gemini"
            || hydrated
                .base_url
                .to_ascii_lowercase()
                .contains("generativelanguage.googleapis.com");

        if status.as_u16() == 404 && is_gemini {
            let native_url = "https://generativelanguage.googleapis.com/v1beta/models";
            let fallback_started = Instant::now();
            let fallback_resp = client
                .get(native_url)
                .header("x-goog-api-key", hydrated.api_key.trim())
                .send()
                .await
                .map_err(|err| {
                    format_reqwest_error(
                        native_url,
                        fallback_started.elapsed().as_millis() as u64,
                        &err,
                        &hydrated.api_key,
                    )
                })?;

            let fallback_ms = fallback_started.elapsed().as_millis() as u64;
            let fallback_status = fallback_resp.status();
            let fallback_body = fallback_resp.text().await.unwrap_or_default();
            if !fallback_status.is_success() {
                return Err(format_http_status_error(
                    native_url,
                    fallback_ms,
                    fallback_status,
                    &fallback_body,
                    &hydrated.api_key,
                ));
            }
            return parse_gemini_native_models(&fallback_body).map_err(|err| {
                format!(
                    "URL: {native_url} | {fallback_ms} ms | {}",
                    redact_secret(&err, &hydrated.api_key)
                )
            });
        }

        return Err(format_http_status_error(
            &endpoint,
            latency_ms,
            status,
            &body,
            &hydrated.api_key,
        ));
    }

    let list: ModelsListResponse = response.json().await.map_err(|err| {
        format_reqwest_error(
            &endpoint,
            started.elapsed().as_millis() as u64,
            &err,
            &hydrated.api_key,
        )
    })?;

    let ids: Vec<String> = list
        .data
        .into_iter()
        .map(|m| normalize_model_for_provider(&hydrated.provider_id, &hydrated.base_url, &m.id))
        .collect();
    Ok(filter_and_sort_models(ids, only_free))
}

pub fn kill_selected_processes(requested_targets: Vec<KillProcessTarget>) -> KillProcessesResult {
    let self_pid = std::process::id();

    let mut sys = System::new();
    sys.refresh_memory();
    let used_before = sys.used_memory();
    refresh_processes_with_metadata(&mut sys);

    let initial_entries = snapshot_processes(&sys);
    let (targets, skipped_whitelisted) =
        select_kill_targets_by_pid(&initial_entries, &requested_targets, self_pid);

    // Recompute protected PIDs right before issuing kill() by concrete PID.
    refresh_processes_with_metadata(&mut sys);
    let fresh_entries = snapshot_processes(&sys);
    let fresh_protected = collect_protected_pids(&fresh_entries, self_pid);

    let mut killed_names_set: HashSet<String> = HashSet::new();
    let mut failed_candidates: Vec<(sysinfo::Pid, String)> = Vec::new();
    let mut killed_pids_count: usize = 0;
    let mut working_set_bytes: u64 = 0;

    for (pid_u32, name, mem) in targets {
        if fresh_protected.contains(&pid_u32) {
            continue;
        }
        let pid = sysinfo::Pid::from_u32(pid_u32);
        let Some(process) = sys.process(pid) else {
            continue;
        };
        let live_name = process.name().to_string_lossy().into_owned();
        if is_whitelisted_process(&live_name, Some(pid_u32), self_pid)
            || normalize_process_name(&live_name) != normalize_process_name(&name)
        {
            continue;
        }
        if process.kill() {
            killed_pids_count += 1;
            working_set_bytes = working_set_bytes.saturating_add(mem);
            killed_names_set.insert(name);
        } else {
            failed_candidates.push((pid, name));
        }
    }

    if killed_pids_count > 0 || !failed_candidates.is_empty() {
        std::thread::sleep(Duration::from_millis(500));
        sys.refresh_memory();
        refresh_processes_with_metadata(&mut sys);
    }

    let post_entries = snapshot_processes(&sys);
    let post_protected = collect_protected_pids(&post_entries, self_pid);

    let mut failed_names_set: HashSet<String> = HashSet::new();
    for (pid, name) in failed_candidates {
        if sys.process(pid).is_some() && !post_protected.contains(&pid.as_u32()) {
            failed_names_set.insert(name);
        }
    }

    let delta_bytes = used_before.saturating_sub(sys.used_memory());

    let mut killed_names: Vec<String> = killed_names_set.into_iter().collect();
    killed_names.sort();

    let mut failed_names: Vec<String> = failed_names_set.into_iter().collect();
    failed_names.sort();

    let freed_mb = ((delta_bytes as f64 / (1024.0 * 1024.0)) * 10.0).round() as f32 / 10.0;
    let freed_label = format_memory_label(delta_bytes);
    let ws_label = format_memory_label(working_set_bytes);

    let log_summary = if killed_pids_count > 0 {
        if delta_bytes > 0 {
            format!(
                "Завершено процессов: {killed_pids_count} ({}), фактическая дельта RAM: -{freed_label} (рабочие наборы: ~{ws_label}).",
                killed_names.join(", ")
            )
        } else {
            format!(
                "Завершено процессов: {killed_pids_count} ({}), фактическая дельта RAM: 0.0 MB (оценка по рабочим наборам: ~{ws_label}, может включать общие библиотеки).",
                killed_names.join(", ")
            )
        }
    } else if !skipped_whitelisted.is_empty() {
        format!(
            "Заблокировано whitelist: {}. Активных целей не завершено.",
            skipped_whitelisted.join(", ")
        )
    } else if !failed_names.is_empty() {
        format!(
            "Не удалось завершить выбранные процессы: {}.",
            failed_names.join(", ")
        )
    } else {
        "Указанные процессы не найдены или уже завершены.".to_string()
    };

    KillProcessesResult {
        killed_names,
        killed_pids_count,
        skipped_whitelisted,
        failed_names,
        freed_mb,
        freed_label,
        log_summary,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_chat_completions_url, build_models_url, build_offline_recommendations,
        build_process_groups, build_request_headers, collect_protected_pids, enforce_verdict_guard,
        filter_and_sort_models, filter_kill_candidates, get_ai_providers, hydrate_ai_config,
        is_whitelisted_process, normalize_base_url, normalize_model_for_provider,
        parse_ai_recommendations, parse_gemini_native_models, redact_secret, select_kill_targets,
        ProcessEntry, ProcessGroup,
    };
    use std::collections::HashSet;
    use crate::models::{AiConfig, CleanerVerdict};

    #[test]
    fn critical_whitelist_blocks_core_and_anticheat_processes() {
        let self_pid = 4242;
        for critical in [
            "csrss.exe",
            "CSRSS.EXE",
            "lsass.exe",
            "svchost.exe",
            "SVCHOST.EXE",
            "vgc.exe",
            "vgtray.exe",
            "explorer.exe",
            "EasyAntiCheat_EOS.exe",
            "BEService.exe",
            "FACEITService.exe",
            "ForceOpti.exe",
        ] {
            assert!(
                is_whitelisted_process(critical, None, self_pid),
                "expected {critical} to be whitelisted"
            );
        }

        assert!(is_whitelisted_process("custom.exe", Some(self_pid), self_pid));
        assert!(!is_whitelisted_process("OneDrive.exe", Some(9999), self_pid));

        let requested = vec![
            "csrss.exe".to_string(),
            "lsass.exe".to_string(),
            "svchost.exe".to_string(),
            "vgc.exe".to_string(),
            "explorer.exe".to_string(),
            "OneDrive.exe".to_string(),
            "Discord.exe".to_string(),
        ];

        let (allowed, skipped) = filter_kill_candidates(&requested, self_pid);
        assert_eq!(allowed, vec!["onedrive".to_string(), "discord".to_string()]);
        assert_eq!(
            skipped,
            vec![
                "csrss.exe".to_string(),
                "lsass.exe".to_string(),
                "svchost.exe".to_string(),
                "vgc.exe".to_string(),
                "explorer.exe".to_string(),
            ]
        );
    }

    #[test]
    fn offline_classifier_marks_safe_kill_and_optional_without_whitelist() {
        let groups = vec![
            ProcessGroup {
                name: "svchost.exe".to_string(),
                count: 42,
                memory_bytes: 500 * 1024 * 1024,
                pids: vec![400, 401],
            },
            ProcessGroup {
                name: "widgets.exe".to_string(),
                count: 1,
                memory_bytes: 28 * 1024 * 1024,
                pids: vec![1100],
            },
            ProcessGroup {
                name: "phoneexperiencehost.exe".to_string(),
                count: 1,
                memory_bytes: 18 * 1024 * 1024,
                pids: vec![1200],
            },
            ProcessGroup {
                name: "gamebar.exe".to_string(),
                count: 1,
                memory_bytes: 22 * 1024 * 1024,
                pids: vec![1300],
            },
            ProcessGroup {
                name: "Discord.exe".to_string(),
                count: 4,
                memory_bytes: 340 * 1024 * 1024,
                pids: vec![2001, 2002, 2003, 2004],
            },
        ];

        let recs = build_offline_recommendations(&groups);
        assert_eq!(recs.len(), 4);
        assert_eq!(recs[0].name, "widgets.exe");
        assert_eq!(recs[0].verdict, CleanerVerdict::SafeKill);
        assert_eq!(recs[1].name, "phoneexperiencehost.exe");
        assert_eq!(recs[1].verdict, CleanerVerdict::SafeKill);
        assert_eq!(recs[2].name, "Discord.exe");
        assert_eq!(recs[2].verdict, CleanerVerdict::Optional);
        assert_eq!(recs[3].name, "gamebar.exe");
        assert_eq!(recs[3].verdict, CleanerVerdict::Optional);
    }

    #[test]
    fn ai_response_parser_strips_fences_and_blocks_whitelist() {
        let groups = vec![
            ProcessGroup {
                name: "Discord.exe".to_string(),
                count: 3,
                memory_bytes: 256 * 1024 * 1024,
                pids: vec![10, 11, 12],
            },
            ProcessGroup {
                name: "GoogleUpdate.exe".to_string(),
                count: 1,
                memory_bytes: 32 * 1024 * 1024,
                pids: vec![20],
            },
        ];

        let ai_reply = "```json\n[\n  {\"name\":\"lsass.exe\",\"verdict\":\"safe_kill\",\"reason_ru\":\"опасно\"},\n  {\"name\":\"vgc.exe\",\"verdict\":\"optional\",\"reason_ru\":\"античит\"},\n  {\"name\":\"GoogleUpdate.exe\",\"verdict\":\"safe_kill\",\"reason_ru\":\"Фоновый апдейтер Chrome.\"},\n  {\"name\":\"Discord.exe\",\"verdict\":\"optional\",\"reason_ru\":\"Голосовой чат.\"}\n]\n```";

        let recs = parse_ai_recommendations(ai_reply, &groups, 4242).expect("must parse");
        assert_eq!(recs.len(), 2);
        assert_eq!(recs[0].name, "GoogleUpdate.exe");
        assert_eq!(recs[1].name, "Discord.exe");
    }

    #[test]
    fn normalize_base_url_strips_trailing_slashes() {
        assert_eq!(
            normalize_base_url("  \"https://openrouter.ai//api//v1///\n\"  "),
            "https://openrouter.ai/api/v1"
        );
        assert_eq!(
            build_chat_completions_url("https://api.groq.com/openai/v1/"),
            "https://api.groq.com/openai/v1/chat/completions"
        );
        assert_eq!(
            build_models_url("https://api.groq.com/openai/v1/"),
            "https://api.groq.com/openai/v1/models"
        );
    }

    #[test]
    fn redact_secret_removes_api_key_everywhere() {
        let key = "AIzaSyTestSecretKey123";
        let raw = format!("URL: https://example.com | key={key} | failed for {key}");
        assert_eq!(
            redact_secret(&raw, key),
            "URL: https://example.com | key=[REDACTED] | failed for [REDACTED]"
        );
    }

    #[test]
    fn parse_gemini_native_models_strips_prefix() {
        let json = r#"{
            "models": [
                { "name": "models/gemini-2.5-pro" },
                { "name": "models/gemini-2.0-flash" }
            ]
        }"#;
        let parsed = parse_gemini_native_models(json).expect("must parse native gemini models");
        assert_eq!(
            parsed,
            vec!["gemini-2.0-flash".to_string(), "gemini-2.5-pro".to_string()]
        );
    }

    #[test]
    fn gemini_preset_has_no_deprecated_hardcoded_models() {
        let providers = get_ai_providers();
        let gemini = providers
            .into_iter()
            .find(|p| p.id == "gemini")
            .expect("gemini preset exists");
        assert!(gemini.default_model.is_empty());
        assert!(gemini.preset_models.is_empty());
    }

    #[test]
    fn force_optional_downgrades_helpers_vpn_and_terminals() {
        for name in [
            "msedgewebview2.exe",
            "steamwebhelper.exe",
            "sing-box.exe",
            "warp-svc.exe",
            "windowsterminal.exe",
            "powershell.exe",
            "cmd.exe",
        ] {
            assert_eq!(
                enforce_verdict_guard(name, CleanerVerdict::SafeKill),
                CleanerVerdict::Optional,
                "expected {name} to be downgraded to optional"
            );
        }

        let groups = vec![
            ProcessGroup {
                name: "msedgewebview2.exe".to_string(),
                count: 5,
                memory_bytes: 180 * 1024 * 1024,
                pids: vec![1, 2, 3, 4, 5],
            },
            ProcessGroup {
                name: "sing-box.exe".to_string(),
                count: 1,
                memory_bytes: 64 * 1024 * 1024,
                pids: vec![6],
            },
            ProcessGroup {
                name: "GoogleUpdate.exe".to_string(),
                count: 1,
                memory_bytes: 24 * 1024 * 1024,
                pids: vec![7],
            },
        ];

        let ai_reply = r#"[
            {"name":"msedgewebview2.exe","verdict":"safe_kill","reason_ru":"WebView"},
            {"name":"sing-box.exe","verdict":"safe_kill","reason_ru":"VPN"},
            {"name":"GoogleUpdate.exe","verdict":"safe_kill","reason_ru":"Апдейтер"}
        ]"#;
        let recs = parse_ai_recommendations(ai_reply, &groups, 9999).expect("must parse");
        assert_eq!(recs[0].name, "GoogleUpdate.exe");
        assert_eq!(recs[0].verdict, CleanerVerdict::SafeKill);
        assert_eq!(recs[1].verdict, CleanerVerdict::Optional);
        assert_eq!(recs[2].verdict, CleanerVerdict::Optional);

        let offline = build_offline_recommendations(&groups);
        let webview = offline
            .iter()
            .find(|r| r.name == "msedgewebview2.exe")
            .expect("webview in offline");
        assert_eq!(webview.verdict, CleanerVerdict::Optional);
    }

    #[test]
    fn normalize_model_strips_gemini_prefix_only() {
        assert_eq!(
            normalize_model_for_provider(
                "gemini",
                "https://generativelanguage.googleapis.com/v1beta/openai",
                "models/gemini-2.5-pro"
            ),
            "gemini-2.5-pro"
        );
        assert_eq!(
            normalize_model_for_provider(
                "openrouter",
                "https://openrouter.ai/api/v1",
                "models/some-model"
            ),
            "models/some-model"
        );
    }

    #[test]
    fn request_headers_openrouter_and_custom_without_key() {
        let openrouter_cfg = AiConfig {
            provider_id: "openrouter".to_string(),
            base_url: "https://openrouter.ai/api/v1".to_string(),
            api_key: "sk-or-test".to_string(),
            model: "openrouter/free".to_string(),
            provider_keys: Default::default(),
            provider_models: Default::default(),
        };
        let or_headers = build_request_headers(&openrouter_cfg);
        assert!(or_headers
            .iter()
            .any(|(k, v)| k == "Authorization" && v == "Bearer sk-or-test"));
        assert!(or_headers
            .iter()
            .any(|(k, v)| k == "HTTP-Referer" && v == "https://forceopti.local"));
        assert!(or_headers
            .iter()
            .any(|(k, v)| k == "X-Title" && v == "ForceOpti"));

        let custom_no_key = AiConfig {
            provider_id: "custom".to_string(),
            base_url: "http://localhost:11434/v1".to_string(),
            api_key: "".to_string(),
            model: "llama3.2".to_string(),
            provider_keys: Default::default(),
            provider_models: Default::default(),
        };
        let custom_headers = build_request_headers(&custom_no_key);
        assert!(custom_headers.is_empty());
    }

    #[test]
    fn filter_models_only_free_keeps_router_and_free_suffix() {
        let raw = vec![
            "openai/gpt-4o-mini".to_string(),
            "google/gemma-4-31b-it:free".to_string(),
            "openrouter/free".to_string(),
            "nvidia/nemotron-3.5-lightning:free".to_string(),
            "openrouter/free".to_string(),
        ];
        let free_only = filter_and_sort_models(raw.clone(), true);
        assert_eq!(
            free_only,
            vec![
                "openrouter/free".to_string(),
                "google/gemma-4-31b-it:free".to_string(),
                "nvidia/nemotron-3.5-lightning:free".to_string(),
            ]
        );
        let all_models = filter_and_sort_models(raw, false);
        assert_eq!(all_models.len(), 4);
    }

    #[test]
    fn legacy_ai_config_deserializes_with_backwards_compatibility() {
        let legacy_json = r#"{
            "base_url": "https://openrouter.ai/api/v1/",
            "api_key": "sk-legacy-123",
            "model": "google/gemma-4-31b-it:free"
        }"#;
        let parsed: AiConfig = serde_json::from_str(legacy_json).expect("legacy json parses");
        let hydrated = hydrate_ai_config(parsed);
        assert_eq!(hydrated.provider_id, "openrouter");
        assert_eq!(hydrated.base_url, "https://openrouter.ai/api/v1");
        assert_eq!(
            hydrated.provider_keys.get("openrouter").map(String::as_str),
            Some("sk-legacy-123")
        );
        assert_eq!(
            hydrated.provider_models.get("openrouter").map(String::as_str),
            Some("google/gemma-4-31b-it:free")
        );
    }

    fn make_entry(
        pid: u32,
        parent_pid: Option<u32>,
        name: &str,
        mb: u64,
        cmd_line: &str,
        exe_path: &str,
    ) -> ProcessEntry {
        ProcessEntry {
            pid,
            parent_pid,
            name: name.to_string(),
            memory_bytes: mb * 1024 * 1024,
            cmd_line: cmd_line.to_string(),
            exe_path: exe_path.to_string(),
        }
    }

    #[test]
    fn protected_pids_covers_multilevel_tree_and_forceopti_webview2_cmdline() {
        let self_pid = 1000;
        let entries = vec![
            make_entry(1000, Some(500), "ForceOpti.exe", 90, "ForceOpti.exe", ""),
            // Direct child msedgewebview2
            make_entry(1010, Some(1000), "msedgewebview2.exe", 64, "--type=browser", ""),
            // Grandchildren (GPU + Renderer)
            make_entry(1020, Some(1010), "msedgewebview2.exe", 110, "--type=gpu-process", ""),
            make_entry(1030, Some(1010), "msedgewebview2.exe", 145, "--type=renderer", ""),
            // Deep descendants (levels 4..8, beyond old 6-hop cap)
            make_entry(1040, Some(1030), "msedgewebview2.exe", 35, "--type=utility", ""),
            make_entry(1050, Some(1040), "msedgewebview2.exe", 28, "--type=utility", ""),
            make_entry(1060, Some(1050), "msedgewebview2.exe", 22, "--type=utility", ""),
            make_entry(1070, Some(1060), "msedgewebview2.exe", 18, "--type=utility", ""),
            make_entry(1080, Some(1070), "msedgewebview2.exe", 16, "--type=utility", ""),
            // Reparented / orphaned ForceOpti WebView2 identified by Cyrillic user-data-dir
            make_entry(
                2010,
                Some(99999),
                "msedgewebview2.exe",
                85,
                r#"msedgewebview2.exe --user-data-dir="C:\Users\Тест\AppData\Local\com.forceopti.app\EBWebView""#,
                "",
            ),
            // Child of orphaned ForceOpti WebView2
            make_entry(2020, Some(2010), "msedgewebview2.exe", 55, "--type=renderer", ""),
            // Mixed-case FORCEOPTI path
            make_entry(
                2030,
                Some(88888),
                "MsEdgeWebView2.exe",
                42,
                "",
                r#"C:\Program Files\FORCEOPTI\EBWebView"#,
            ),
        ];

        let protected = collect_protected_pids(&entries, self_pid);
        for pid in [1000, 1010, 1020, 1030, 1040, 1050, 1060, 1070, 1080, 2010, 2020, 2030] {
            assert!(protected.contains(&pid), "expected PID {pid} to be protected");
        }

        let groups = build_process_groups(&entries, self_pid);
        assert!(
            groups.is_empty(),
            "no ForceOpti or its WebView2 processes may appear in scanned groups"
        );
    }

    #[test]
    fn foreign_msedgewebview2_preserved_when_outside_forceopti_tree() {
        let self_pid = 1000;
        let entries = vec![
            make_entry(1000, Some(500), "ForceOpti.exe", 80, "", ""),
            make_entry(1010, Some(1000), "msedgewebview2.exe", 120, "--type=browser", ""),
            make_entry(1020, Some(1010), "msedgewebview2.exe", 80, "--type=renderer", ""),
            make_entry(
                1030,
                Some(7777),
                "msedgewebview2.exe",
                60,
                "--user-data-dir=C:\\AppData\\Local\\com.forceopti.app\\EBWebView",
                "",
            ),
            // Foreign WebView2 tree (e.g. Widgets / Teams)
            make_entry(
                3000,
                Some(900),
                "Widgets.exe",
                45,
                "",
                "",
            ),
            make_entry(
                3010,
                Some(3000),
                "msedgewebview2.exe",
                40,
                "--user-data-dir=C:\\Users\\User\\AppData\\Local\\Microsoft\\Windows\\Widgets\\EBWebView",
                "",
            ),
            make_entry(
                3020,
                Some(3010),
                "msedgewebview2.exe",
                35,
                "--type=renderer",
                "",
            ),
        ];

        let groups = build_process_groups(&entries, self_pid);
        let webview_group = groups
            .iter()
            .find(|g| g.name.eq_ignore_ascii_case("msedgewebview2.exe"))
            .expect("foreign msedgewebview2.exe group must remain visible");

        assert_eq!(webview_group.count, 2);
        assert_eq!(webview_group.memory_bytes, (40 + 35) * 1024 * 1024);
        assert_eq!(webview_group.pids, vec![3010, 3020]);

        let mut allowed = HashSet::new();
        allowed.insert("msedgewebview2".to_string());
        let targets = select_kill_targets(&entries, &allowed, self_pid);
        let target_pids: Vec<u32> = targets.into_iter().map(|(pid, _, _)| pid).collect();
        assert_eq!(target_pids, vec![3010, 3020]);
    }

    #[test]
    fn empty_cmdline_webview2_is_protected_and_kill_targets_match_pid_and_name() {
        use super::select_kill_targets_by_pid;
        use crate::models::KillProcessTarget;

        let self_pid = 1000;
        let entries = vec![
            make_entry(1000, Some(500), "ForceOpti.exe", 80, "ForceOpti.exe", ""),
            // Sandboxed msedgewebview2.exe with unreadable/empty cmd_line must be protected conservatively
            make_entry(2100, Some(8888), "msedgewebview2.exe", 95, "   ", ""),
            // Child of that sandboxed msedgewebview2.exe is also protected
            make_entry(2101, Some(2100), "msedgewebview2.exe", 40, "--type=renderer", ""),
            // Foreign msedgewebview2.exe with readable non-ForceOpti cmd_line
            make_entry(
                3100,
                Some(900),
                "msedgewebview2.exe",
                50,
                "--user-data-dir=C:\\Users\\User\\AppData\\Local\\Widgets\\EBWebView",
                "",
            ),
            // Newly spawned Discord instance not included in scanned PIDs
            make_entry(4200, Some(900), "Discord.exe", 120, "Discord.exe", ""),
            // Scanned Discord instance
            make_entry(4201, Some(900), "Discord.exe", 110, "Discord.exe", ""),
            // Reused PID now belonging to a different process name
            make_entry(4300, Some(900), "obs64.exe", 150, "obs64.exe", ""),
        ];

        let protected = collect_protected_pids(&entries, self_pid);
        assert!(
            protected.contains(&2100),
            "msedgewebview2.exe with empty cmd_line must be protected"
        );
        assert!(
            protected.contains(&2101),
            "descendant of empty-cmdline msedgewebview2.exe must be protected"
        );
        assert!(
            !protected.contains(&3100),
            "foreign msedgewebview2.exe with explicit non-ForceOpti cmd_line remains selectable"
        );

        let groups = build_process_groups(&entries, self_pid);
        let webview_group = groups
            .iter()
            .find(|g| g.name.eq_ignore_ascii_case("msedgewebview2.exe"))
            .expect("foreign webview2 group exists");
        assert_eq!(webview_group.pids, vec![3100]);

        let requested = vec![
            // Protected empty-cmdline webview2 must be skipped
            KillProcessTarget {
                pid: 2100,
                name: "msedgewebview2.exe".to_string(),
            },
            // Foreign readable webview2 is allowed
            KillProcessTarget {
                pid: 3100,
                name: "msedgewebview2.exe".to_string(),
            },
            // Only scanned PID 4201 of Discord.exe is requested (PID 4200 must not be touched)
            KillProcessTarget {
                pid: 4201,
                name: "Discord.exe".to_string(),
            },
            // Mismatched PID + name (PID 4300 is obs64.exe, not Discord.exe) must be skipped
            KillProcessTarget {
                pid: 4300,
                name: "Discord.exe".to_string(),
            },
            // Whitelisted process must be blocked
            KillProcessTarget {
                pid: 5000,
                name: "svchost.exe".to_string(),
            },
        ];

        let (selected, skipped) = select_kill_targets_by_pid(&entries, &requested, self_pid);
        let selected_pids: Vec<u32> = selected.into_iter().map(|(pid, _, _)| pid).collect();
        assert_eq!(selected_pids, vec![3100, 4201]);
        assert_eq!(skipped, vec!["svchost.exe".to_string()]);
    }
}
