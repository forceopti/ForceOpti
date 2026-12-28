use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

use serde::Deserialize;

use crate::baseline::{app_data_dir, utc_now_iso};
use crate::cleaner::{
    apply_headers, build_chat_completions_url, build_http_client, build_request_headers,
    format_http_status_error, format_reqwest_error, load_ai_config, normalize_model_for_provider,
    strip_markdown_fences, validate_config_for_request, ChatCompletionResponse,
};
use crate::hardware;
use crate::models::{
    AiPowerPlanProposal, CommandResult, PowerPlanGoal, PowerPlanSettingChange, PowerPlanState,
};
use crate::powershell;

pub struct PowerSettingSpec {
    pub key: &'static str,
    pub title_ru: &'static str,
    pub subgroup_guid: &'static str,
    pub setting_guid: &'static str,
    pub ac_or_dc: &'static str,
    pub unit: &'static str,
    pub min_val: u32,
    pub max_val: u32,
    pub description: &'static str,
}

pub const POWERCFG_ALLOWLIST: &[PowerSettingSpec] = &[
    PowerSettingSpec {
        key: "cpu_min_ac",
        title_ru: "Минимальное состояние CPU (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964c",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0-100% минимальной частоты процессора при питании от сети",
    },
    PowerSettingSpec {
        key: "cpu_max_ac",
        title_ru: "Максимальное состояние CPU (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "bc5038f7-23e0-4960-96da-33abaf5935ec",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 20,
        max_val: 100,
        description: "20-100% максимальной частоты процессора при питании от сети",
    },
    PowerSettingSpec {
        key: "cpu_boost_mode_ac",
        title_ru: "Режим усиления Turbo Boost (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "be337238-0d82-4146-a960-4f3749d470c7",
        ac_or_dc: "ac",
        unit: "mode",
        min_val: 0,
        max_val: 6,
        description: "0=Откл, 1=Вкл, 2=Агрессивный, 3=Эффективный, 4=Эффективный агрессивный",
    },
    PowerSettingSpec {
        key: "cpu_cooling_policy_ac",
        title_ru: "Политика охлаждения системы (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "94d3a615-a899-4ac5-ae2b-e4d8f634367f",
        ac_or_dc: "ac",
        unit: "cooling",
        min_val: 0,
        max_val: 1,
        description: "0=Пассивное (сначала снижение частоты), 1=Активное (сначала кулер)",
    },
    PowerSettingSpec {
        key: "pcie_aspm_ac",
        title_ru: "Энергосбережение PCI Express ASPM (от сети)",
        subgroup_guid: "501a4d13-42af-4429-9fd1-a8218c268e20",
        setting_guid: "ee12f906-d277-404b-b6da-e5fa1a576df5",
        ac_or_dc: "ac",
        unit: "aspm",
        min_val: 0,
        max_val: 2,
        description: "0=Откл (макс. стабильность GPU/NVMe), 1=Умеренное, 2=Макс. экономия",
    },
    PowerSettingSpec {
        key: "usb_suspend_ac",
        title_ru: "Временное отключение USB-портов (от сети)",
        subgroup_guid: "2a737441-1930-4402-8d77-b2bebba308a3",
        setting_guid: "48e6b7a6-50f5-4782-a5d4-53bb8f07e226",
        ac_or_dc: "ac",
        unit: "toggle",
        min_val: 0,
        max_val: 1,
        description: "0=Запрещено (без задержек USB-периферии), 1=Разрешено",
    },
    PowerSettingSpec {
        key: "disk_idle_ac",
        title_ru: "Таймаут отключения дисков (от сети)",
        subgroup_guid: "0012ee47-9041-4b5d-9b77-535fba8b1442",
        setting_guid: "6738e2c4-e8a5-4a42-b16a-e040e769756e",
        ac_or_dc: "ac",
        unit: "sec",
        min_val: 0,
        max_val: 7200,
        description: "Секунды до отключения диска (0=Никогда, 300-1800=для HDD)",
    },
    PowerSettingSpec {
        key: "cpu_min_dc",
        title_ru: "Минимальное состояние CPU (от батареи)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964c",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0-100% минимальной частоты процессора при работе от батареи",
    },
    PowerSettingSpec {
        key: "cpu_max_dc",
        title_ru: "Максимальное состояние CPU (от батареи)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "bc5038f7-23e0-4960-96da-33abaf5935ec",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 20,
        max_val: 100,
        description: "20-100% максимальной частоты процессора при работе от батареи",
    },
];

fn goal_label_ru(goal: PowerPlanGoal) -> &'static str {
    match goal {
        PowerPlanGoal::Esports => "Esports / Low Latency",
        PowerPlanGoal::BalancedGaming => "Balanced Gaming",
        PowerPlanGoal::QuietCool => "Quiet / Cool",
        PowerPlanGoal::BatterySaver => "Battery Saver",
    }
}

pub fn format_setting_value(unit: &str, value: u32) -> String {
    match unit {
        "%" => format!("{value}%"),
        "mode" => match value {
            0 => "Откл (0)".to_string(),
            1 => "Вкл (1)".to_string(),
            2 => "Агрессивный (2)".to_string(),
            3 => "Эффективный (3)".to_string(),
            4 => "Эффективный агрессивный (4)".to_string(),
            _ => format!("Режим {value}"),
        },
        "cooling" => match value {
            0 => "Пассивное (0)".to_string(),
            1 => "Активное (1)".to_string(),
            _ => value.to_string(),
        },
        "aspm" => match value {
            0 => "Откл (0)".to_string(),
            1 => "Умеренное (1)".to_string(),
            2 => "Макс. экономия (2)".to_string(),
            _ => value.to_string(),
        },
        "toggle" => match value {
            0 => "Запрещено (0)".to_string(),
            1 => "Разрешено (1)".to_string(),
            _ => value.to_string(),
        },
        "sec" => {
            if value == 0 {
                "Никогда (0)".to_string()
            } else {
                format!("{value} сек")
            }
        }
        _ => value.to_string(),
    }
}

fn find_allowlist_spec(
    subgroup_guid: &str,
    setting_guid: &str,
    ac_or_dc: &str,
) -> Option<&'static PowerSettingSpec> {
    let sub = subgroup_guid.trim().to_ascii_lowercase();
    let set = setting_guid.trim().to_ascii_lowercase();
    let mode = ac_or_dc.trim().to_ascii_lowercase();
    POWERCFG_ALLOWLIST.iter().find(|spec| {
        spec.subgroup_guid == sub && spec.setting_guid == set && spec.ac_or_dc == mode
    })
}

fn power_plan_state_path() -> PathBuf {
    app_data_dir().join("power_plan_state.json")
}

pub fn load_power_plan_state() -> Option<PowerPlanState> {
    let raw = fs::read_to_string(power_plan_state_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_power_plan_state(state: &PowerPlanState) -> Result<(), String> {
    let dir = app_data_dir();
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Не удалось создать каталог конфигурации: {err}"))?;
    let json = serde_json::to_string_pretty(state)
        .map_err(|err| format!("Не удалось сериализовать power_plan_state.json: {err}"))?;
    fs::write(power_plan_state_path(), json)
        .map_err(|err| format!("Не удалось сохранить power_plan_state.json: {err}"))
}

#[derive(Debug, Deserialize)]
struct CurrentPowerSnapshot {
    active_guid: String,
    blocks: HashMap<String, String>,
}

fn extract_hex_after_colon(line: &str) -> Option<u32> {
    let (_, rhs) = line.split_once(':')?;
    let rhs_trim = rhs.trim();
    let idx = rhs_trim.find("0x").or_else(|| rhs_trim.find("0X"))?;
    let hex_part = &rhs_trim[idx + 2..];
    let digits: String = hex_part
        .chars()
        .take_while(|c| c.is_ascii_hexdigit())
        .collect();
    if digits.is_empty() || digits.len() > 8 {
        return None;
    }
    u32::from_str_radix(&digits, 16).ok()
}

fn is_range_metadata_line(line_lower: &str) -> bool {
    const METADATA_MARKERS: &[&str] = &[
        "минимальная",
        "максимальная",
        "возможная настройка",
        "шаг",
        "единица",
        "minimum",
        "maximum",
        "possible setting",
        "increment",
        "units",
    ];
    METADATA_MARKERS.iter().any(|m| line_lower.contains(m))
}

pub fn parse_powercfg_qh_block(block: &str) -> (Option<u32>, Option<u32>) {
    let mut ac: Option<u32> = None;
    let mut dc: Option<u32> = None;

    for raw_line in block.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let lower = line.to_lowercase();
        if lower.contains("текущий индекс настройки питания от сети:")
            || lower.contains("current ac power setting index:")
        {
            if let Some(val) = extract_hex_after_colon(line) {
                ac = Some(val);
            }
        } else if lower.contains("текущий индекс настройки питания от батарей:")
            || lower.contains("текущий индекс настройки питания от батареи:")
            || lower.contains("current dc power setting index:")
        {
            if let Some(val) = extract_hex_after_colon(line) {
                dc = Some(val);
            }
        }
    }

    if ac.is_some() || dc.is_some() {
        return (ac, dc);
    }

    let non_empty: Vec<&str> = block
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();

    if non_empty.len() >= 2 {
        let pair = &non_empty[non_empty.len() - 2..];
        let first_lower = pair[0].to_lowercase();
        let second_lower = pair[1].to_lowercase();
        if !is_range_metadata_line(&first_lower) && !is_range_metadata_line(&second_lower) {
            if let (Some(a), Some(d)) = (
                extract_hex_after_colon(pair[0]),
                extract_hex_after_colon(pair[1]),
            ) {
                return (Some(a), Some(d));
            }
        }
    }

    (None, None)
}

fn read_current_power_settings() -> Result<(String, HashMap<String, u32>), String> {
    let mut script = String::from(
        "$OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n\
         [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n\
         $activeOut = (powercfg /getactivescheme 2>$null) -join ' '\n\
         $activeGuid = ''\n\
         if ($activeOut -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { $activeGuid = $Matches[1].ToLowerInvariant() }\n\
         $blocks = @{}\n",
    );

    let mut seen_pairs: Vec<(&str, &str)> = Vec::new();
    for spec in POWERCFG_ALLOWLIST {
        let pair = (spec.subgroup_guid, spec.setting_guid);
        if !seen_pairs.contains(&pair) {
            seen_pairs.push(pair);
            script.push_str(&format!(
                "$q = (powercfg /qh SCHEME_CURRENT {sub} {set} 2>$null) -join \"`n\"\n\
                 $blocks['{sub}|{set}'] = $q\n",
                sub = spec.subgroup_guid,
                set = spec.setting_guid,
            ));
        }
    }

    script.push_str(
        "ConvertTo-Json -InputObject ([pscustomobject]@{ active_guid = $activeGuid; blocks = $blocks }) -Compress -Depth 3\n",
    );

    let raw = powershell::run_powershell_raw(&script)?;
    let parsed: CurrentPowerSnapshot = serde_json::from_str(&raw)
        .map_err(|err| format!("Не удалось разобрать текущие параметры powercfg: {err}"))?;

    let mut values = HashMap::new();
    for spec in POWERCFG_ALLOWLIST {
        let block_key = format!("{}|{}", spec.subgroup_guid, spec.setting_guid);
        if let Some(block) = parsed.blocks.get(&block_key) {
            let (ac, dc) = parse_powercfg_qh_block(block);
            let chosen = if spec.ac_or_dc == "dc" { dc } else { ac };
            if let Some(val) = chosen {
                values.insert(spec.key.to_string(), val);
            }
        }
    }

    Ok((parsed.active_guid, values))
}

#[derive(Debug, Deserialize)]
struct RawPowerPlanJson {
    #[serde(default)]
    plan_name: String,
    #[serde(default)]
    summary_ru: String,
    changes: Vec<RawPowerPlanChange>,
}

#[derive(Debug, Deserialize)]
struct RawPowerPlanChange {
    subgroup_guid: String,
    setting_guid: String,
    ac_or_dc: String,
    proposed_value: i64,
    #[serde(default)]
    reason_ru: String,
}

pub fn parse_and_validate_ai_power_plan(
    raw_content: &str,
    goal: PowerPlanGoal,
    active_scheme_guid: &str,
    current_values: &HashMap<String, u32>,
) -> Result<AiPowerPlanProposal, String> {
    let cleaned = strip_markdown_fences(raw_content);
    let parsed: RawPowerPlanJson = serde_json::from_str(&cleaned).map_err(|err| {
        format!("ИИ вернул невалидный JSON для схемы питания: {err}")
    })?;

    if parsed.changes.is_empty() {
        return Err("ИИ вернул пустой список изменений параметров питания.".to_string());
    }

    let mut validated_changes = Vec::new();
    let mut seen_keys = std::collections::HashSet::new();

    for item in parsed.changes {
        let mode_lower = item.ac_or_dc.trim().to_ascii_lowercase();
        if mode_lower != "ac" && mode_lower != "dc" {
            return Err(format!(
                "Недопустимый режим питания '{}': ожидается 'ac' или 'dc'.",
                item.ac_or_dc
            ));
        }

        let Some(spec) = find_allowlist_spec(&item.subgroup_guid, &item.setting_guid, &mode_lower)
        else {
            return Err(format!(
                "Отклонён неизвестный параметр powercfg: {}/{} ({}).",
                item.subgroup_guid, item.setting_guid, mode_lower
            ));
        };

        if item.proposed_value < i64::from(spec.min_val)
            || item.proposed_value > i64::from(spec.max_val)
        {
            return Err(format!(
                "Значение {} для '{}' вне допустимого диапазона {}..={}.",
                item.proposed_value, spec.title_ru, spec.min_val, spec.max_val
            ));
        }

        if !seen_keys.insert(spec.key) {
            continue;
        }

        let proposed_u32 = item.proposed_value as u32;
        let current_val = current_values.get(spec.key).copied();
        let current_display = current_val
            .map(|v| format_setting_value(spec.unit, v))
            .unwrap_or_else(|| "н/д".to_string());
        let proposed_display = format_setting_value(spec.unit, proposed_u32);
        let reason = item.reason_ru.trim();

        validated_changes.push(PowerPlanSettingChange {
            key: spec.key.to_string(),
            title_ru: spec.title_ru.to_string(),
            subgroup_guid: spec.subgroup_guid.to_string(),
            setting_guid: spec.setting_guid.to_string(),
            ac_or_dc: spec.ac_or_dc.to_string(),
            unit: spec.unit.to_string(),
            current_value: current_val,
            current_display,
            proposed_value: proposed_u32,
            proposed_display,
            reason_ru: if reason.is_empty() {
                "Оптимизация под выбранный профиль и конфигурацию.".to_string()
            } else {
                reason.to_string()
            },
        });
    }

    let raw_name = parsed.plan_name.trim();
    let plan_name = if raw_name.is_empty() {
        format!("ForceOpti · {}", goal_label_ru(goal))
    } else if raw_name.starts_with("ForceOpti") {
        raw_name.to_string()
    } else {
        format!("ForceOpti · {raw_name}")
    };

    let summary_ru = if parsed.summary_ru.trim().is_empty() {
        format!("Профиль «{}» адаптирован под ваше железо.", goal_label_ru(goal))
    } else {
        parsed.summary_ru.trim().to_string()
    };

    Ok(AiPowerPlanProposal {
        goal,
        plan_name,
        summary_ru,
        active_scheme_guid: active_scheme_guid.to_string(),
        changes: validated_changes,
    })
}

pub async fn propose_ai_power_plan(
    goal: PowerPlanGoal,
    comment: String,
) -> Result<AiPowerPlanProposal, String> {
    let config = validate_config_for_request(load_ai_config(), true)?;

    let specs = match hardware::get_cached_hardware_specs() {
        Some(cached) => cached,
        None => tauri::async_runtime::spawn_blocking(|| hardware::get_hardware_specs(false))
            .await
            .map_err(|err| format!("Ошибка сбора паспорта железа: {err}"))??,
    };

    let (active_guid, current_values) =
        tauri::async_runtime::spawn_blocking(read_current_power_settings)
            .await
            .map_err(|err| format!("Ошибка чтения параметров powercfg: {err}"))??;

    let allowlist_payload: Vec<serde_json::Value> = POWERCFG_ALLOWLIST
        .iter()
        .map(|s| {
            serde_json::json!({
                "key": s.key,
                "title": s.title_ru,
                "subgroup_guid": s.subgroup_guid,
                "setting_guid": s.setting_guid,
                "ac_or_dc": s.ac_or_dc,
                "min": s.min_val,
                "max": s.max_val,
                "current_value": current_values.get(s.key).copied(),
                "description": s.description,
            })
        })
        .collect();

    let hw_summary = serde_json::json!({
        "device_type": specs.device_type,
        "on_battery": specs.on_battery,
        "cpu": specs.cpu,
        "gpus": specs.gpus,
        "ram": specs.ram,
        "disks": specs.disks,
    });

    let system_prompt = "Ты инженер по электропитанию Windows. Тебе передан паспорт железа пользователя и allowlist безопасных параметров powercfg с допустимыми диапазонами min..max и текущими значениями. Выбери оптимальные значения для цели пользователя. ЗАПРЕЩЕНО придумывать новые GUID или выходить за min..max. Верни СТРОГО валидный JSON-объект без markdown и без PowerShell-кода: {\"plan_name\": \"ForceOpti · ...\", \"summary_ru\": \"короткое резюме до 140 символов\", \"changes\": [{\"subgroup_guid\": \"...\", \"setting_guid\": \"...\", \"ac_or_dc\": \"ac\" | \"dc\", \"proposed_value\": 0, \"reason_ru\": \"почему именно это значение под данное железо (до 90 символов)\"}]}.";

    let user_prompt = serde_json::json!({
        "goal": goal_label_ru(goal),
        "user_comment": comment.trim(),
        "hardware": hw_summary,
        "allowlist": allowlist_payload,
    });

    let endpoint = build_chat_completions_url(&config.base_url);
    let headers = build_request_headers(&config);
    let effective_model =
        normalize_model_for_provider(&config.provider_id, &config.base_url, &config.model);

    let payload = serde_json::json!({
        "model": effective_model,
        "temperature": 0.1,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": serde_json::to_string(&user_prompt).unwrap_or_default() }
        ]
    });

    let client = build_http_client(60)?;
    let started = Instant::now();
    let response = apply_headers(client.post(&endpoint).json(&payload), &headers)
        .send()
        .await
        .map_err(|err| {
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

    parse_and_validate_ai_power_plan(content, goal, &active_guid, &current_values)
}

pub fn apply_ai_power_plan(proposal: AiPowerPlanProposal) -> CommandResult {
    if proposal.changes.is_empty() {
        return CommandResult {
            success: false,
            stdout: String::new(),
            stderr: "Список параметров схемы питания пуст.".to_string(),
            executed_cmd: String::new(),
        };
    }

    for item in &proposal.changes {
        let Some(spec) =
            find_allowlist_spec(&item.subgroup_guid, &item.setting_guid, &item.ac_or_dc)
        else {
            return CommandResult {
                success: false,
                stdout: String::new(),
                stderr: format!(
                    "Отклонён неизвестный параметр powercfg: {}/{}",
                    item.subgroup_guid, item.setting_guid
                ),
                executed_cmd: String::new(),
            };
        };
        if item.proposed_value < spec.min_val || item.proposed_value > spec.max_val {
            return CommandResult {
                success: false,
                stdout: String::new(),
                stderr: format!(
                    "Значение {} для '{}' вне диапазона {}..={}.",
                    item.proposed_value, spec.title_ru, spec.min_val, spec.max_val
                ),
                executed_cmd: String::new(),
            };
        }
    }

    let safe_name: String = proposal
        .plan_name
        .chars()
        .filter(|c| !c.is_control() && *c != '\'' && *c != '"')
        .collect::<String>()
        .trim()
        .to_string();
    let final_name = if safe_name.is_empty() {
        format!("ForceOpti - {}", goal_label_ru(proposal.goal))
    } else {
        safe_name
    };

    let existing_state = load_power_plan_state();
    let base_guid = existing_state
        .as_ref()
        .map(|s| s.previous_scheme_guid.clone())
        .filter(|g| !g.trim().is_empty())
        .unwrap_or_else(|| proposal.active_scheme_guid.clone());

    let mut script = String::from(
        "$activeOut = (powercfg /getactivescheme 2>$null) -join ' '\n\
         $prevGuid = ''\n\
         if ($activeOut -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { $prevGuid = $Matches[1].ToLowerInvariant() }\n\
         $dupOut = (powercfg /duplicatescheme SCHEME_CURRENT 2>&1) -join ' '\n\
         if ($LASTEXITCODE -ne 0 -or $dupOut -notmatch '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { throw \"Не удалось клонировать схему питания: $dupOut\" }\n\
         $newGuid = $Matches[1].ToLowerInvariant()\n",
    );

    script.push_str(&format!(
        "powercfg /changename $newGuid '{final_name}' 'Создано ForceOpti AI Power Plan' | Out-Null\n"
    ));

    for item in &proposal.changes {
        let cmd_flag = if item.ac_or_dc == "dc" {
            "/setdcvalueindex"
        } else {
            "/setacvalueindex"
        };
        script.push_str(&format!(
            "powercfg {cmd_flag} $newGuid {} {} {} | Out-Null\n",
            item.subgroup_guid, item.setting_guid, item.proposed_value
        ));
    }

    script.push_str(
        "powercfg /setactive $newGuid | Out-Null\n\
         if ($LASTEXITCODE -ne 0) { throw \"Не удалось активировать схему $newGuid\" }\n\
         Write-Output \"FORCEOPTI_PLAN_GUID=$newGuid\"\n\
         Write-Output \"FORCEOPTI_PREV_GUID=$prevGuid\"\n",
    );

    let res = powershell::run_powershell(&script);
    if !res.success {
        return res;
    }

    let mut created_guid = String::new();
    let mut detected_prev = base_guid;
    for line in res.stdout.lines() {
        if let Some(g) = line.trim().strip_prefix("FORCEOPTI_PLAN_GUID=") {
            created_guid = g.trim().to_string();
        } else if let Some(g) = line.trim().strip_prefix("FORCEOPTI_PREV_GUID=") {
            if detected_prev.trim().is_empty() {
                detected_prev = g.trim().to_string();
            }
        }
    }

    if !created_guid.is_empty() {
        if let Some(old) = existing_state {
            if old.created_scheme_guid != created_guid {
                let cleanup_cmd = format!(
                    "powercfg /delete {} 2>$null | Out-Null",
                    old.created_scheme_guid
                );
                let _ = powershell::run_powershell(&cleanup_cmd);
            }
        }

        let state = PowerPlanState {
            previous_scheme_guid: detected_prev,
            created_scheme_guid: created_guid.clone(),
            plan_name: final_name.clone(),
            created_at: utc_now_iso(),
        };
        let _ = save_power_plan_state(&state);
    }

    CommandResult {
        success: true,
        stdout: format!("Активирована кастомная схема '{final_name}' ({created_guid})."),
        stderr: String::new(),
        executed_cmd: script,
    }
}

pub fn revert_ai_power_plan() -> CommandResult {
    let Some(state) = load_power_plan_state() else {
        return CommandResult {
            success: false,
            stdout: String::new(),
            stderr: "Активная кастомная схема ForceOpti не найдена.".to_string(),
            executed_cmd: String::new(),
        };
    };

    let target_restore = if state.previous_scheme_guid.trim().is_empty() {
        "381b4222-f694-41f0-9685-ff5bb260df2e".to_string()
    } else {
        state.previous_scheme_guid.clone()
    };

    let script = format!(
        "powercfg /setactive {target_restore} | Out-Null\n\
         if ($LASTEXITCODE -ne 0) {{ powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e | Out-Null }}\n\
         powercfg /delete {} 2>$null | Out-Null\n\
         Write-Output 'Прежняя схема питания восстановлена, временная схема ForceOpti удалена.'",
        state.created_scheme_guid
    );

    let res = powershell::run_powershell(&script);
    if res.success {
        let _ = fs::remove_file(power_plan_state_path());
    }
    res
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::{parse_and_validate_ai_power_plan, parse_powercfg_qh_block};
    use crate::models::PowerPlanGoal;

    #[test]
    fn validate_power_plan_accepts_valid_json_and_fences() {
        let mut current = HashMap::new();
        current.insert("cpu_min_ac".to_string(), 5);
        current.insert("usb_suspend_ac".to_string(), 1);

        let raw = r#"```json
{
  "plan_name": "ForceOpti · Esports",
  "summary_ru": "Минимальные задержки для Ryzen и NVMe.",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "893dee8e-2bef-41e0-89c6-b55d0929964c",
      "ac_or_dc": "ac",
      "proposed_value": 100,
      "reason_ru": "Убирает задержки поднятия частот."
    },
    {
      "subgroup_guid": "2a737441-1930-4402-8d77-b2bebba308a3",
      "setting_guid": "48e6b7a6-50f5-4782-a5d4-53bb8f07e226",
      "ac_or_dc": "ac",
      "proposed_value": 0,
      "reason_ru": "Стабильный отклик мыши."
    }
  ]
}
```"#;

        let proposal = parse_and_validate_ai_power_plan(
            raw,
            PowerPlanGoal::Esports,
            "381b4222-f694-41f0-9685-ff5bb260df2e",
            &current,
        )
        .expect("valid power plan json must pass");

        assert_eq!(proposal.changes.len(), 2);
        assert_eq!(proposal.changes[0].proposed_value, 100);
        assert_eq!(proposal.changes[0].current_display, "5%");
        assert_eq!(proposal.changes[1].proposed_display, "Запрещено (0)");
    }

    #[test]
    fn validate_power_plan_rejects_unknown_guid() {
        let raw = r#"{
  "plan_name": "Bad",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "00000000-0000-0000-0000-000000000000",
      "setting_guid": "11111111-1111-1111-1111-111111111111",
      "ac_or_dc": "ac",
      "proposed_value": 1,
      "reason_ru": "Test"
    }
  ]
}"#;
        let err = parse_and_validate_ai_power_plan(
            raw,
            PowerPlanGoal::Esports,
            "381b4222-f694-41f0-9685-ff5bb260df2e",
            &HashMap::new(),
        )
        .unwrap_err();
        assert!(err.contains("неизвестный параметр"), "unexpected err: {err}");
    }

    #[test]
    fn validate_power_plan_rejects_out_of_range_value() {
        let raw = r#"{
  "plan_name": "OutOfRange",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "893dee8e-2bef-41e0-89c6-b55d0929964c",
      "ac_or_dc": "ac",
      "proposed_value": 150,
      "reason_ru": "Over 100%"
    }
  ]
}"#;
        let err = parse_and_validate_ai_power_plan(
            raw,
            PowerPlanGoal::Esports,
            "381b4222-f694-41f0-9685-ff5bb260df2e",
            &HashMap::new(),
        )
        .unwrap_err();
        assert!(err.contains("вне допустимого диапазона"), "unexpected err: {err}");
    }

    #[test]
    fn validate_power_plan_rejects_invalid_ac_dc() {
        let raw = r#"{
  "plan_name": "BadMode",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "893dee8e-2bef-41e0-89c6-b55d0929964c",
      "ac_or_dc": "both",
      "proposed_value": 50,
      "reason_ru": "Invalid mode"
    }
  ]
}"#;
        let err = parse_and_validate_ai_power_plan(
            raw,
            PowerPlanGoal::Esports,
            "381b4222-f694-41f0-9685-ff5bb260df2e",
            &HashMap::new(),
        )
        .unwrap_err();
        assert!(err.contains("Недопустимый режим питания"), "unexpected err: {err}");
    }

    #[test]
    fn parse_powercfg_qh_russian_range_block() {
        let block = "\
GUID схемы питания: 381b4222-f694-41f0-9685-ff5bb260df2e  (Сбалансированная)
  GUID подгруппы: 54533251-82be-4824-96c1-47b60b740d00  (Управление питанием процессора)
    GUID параметра питания: 893dee8e-2bef-41e0-89c6-b55d0929964c  (Минимальное состояние процессора)
      Минимальная возможная настройка: 0x00000000
      Максимальная возможная настройка: 0x00000064
      Шаг возможной настройки: 0x00000001
      Единицы возможной настройки: %
    Текущий индекс настройки питания от сети: 0x00000064
    Текущий индекс настройки питания от батарей: 0x00000005";

        let (ac, dc) = parse_powercfg_qh_block(block);
        assert_eq!(ac, Some(100));
        assert_eq!(dc, Some(5));
    }

    #[test]
    fn parse_powercfg_qh_english_block() {
        let block = "\
Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)
  Subgroup GUID: 54533251-82be-4824-96c1-47b60b740d00  (Processor power management)
    Power Setting GUID: bc5038f7-23e0-4960-96da-33abaf5935ec  (Maximum processor state)
      Minimum Possible Setting: 0x00000000
      Maximum Possible Setting: 0x00000064
      Possible Settings increment: 0x00000001
      Possible Settings units: %
    Current AC Power Setting Index: 0x00000064
    Current DC Power Setting Index: 0x00000032";

        let (ac, dc) = parse_powercfg_qh_block(block);
        assert_eq!(ac, Some(100));
        assert_eq!(dc, Some(50));
    }

    #[test]
    fn parse_powercfg_qh_unknown_locale_fallback_uses_last_two_lines() {
        let block = "\
      Minimum: 0x00000000
      Maximum: 0x00000064
    Aktueller AC-Index: 0x00000064
    Aktueller DC-Index: 0x00000005";

        let (ac, dc) = parse_powercfg_qh_block(block);
        assert_eq!(ac, Some(100));
        assert_eq!(dc, Some(5));
    }

    #[test]
    fn parse_powercfg_qh_missing_indices_returns_none() {
        let block = "\
      Минимальная возможная настройка: 0x00000000
      Максимальная возможная настройка: 0x00000064
      Шаг возможной настройки: 0x00000001";

        let (ac, dc) = parse_powercfg_qh_block(block);
        assert_eq!(ac, None);
        assert_eq!(dc, None);
    }

    #[test]
    fn missing_current_value_displays_na() {
        let raw = r#"{
  "plan_name": "Esports",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "893dee8e-2bef-41e0-89c6-b55d0929964c",
      "ac_or_dc": "ac",
      "proposed_value": 100,
      "reason_ru": "Max min state"
    }
  ]
}"#;
        let proposal = parse_and_validate_ai_power_plan(
            raw,
            PowerPlanGoal::Esports,
            "381b4222-f694-41f0-9685-ff5bb260df2e",
            &HashMap::new(),
        )
        .expect("valid proposal");
        assert_eq!(proposal.changes[0].current_value, None);
        assert_eq!(proposal.changes[0].current_display, "н/д");
    }
}
