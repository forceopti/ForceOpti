use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::Deserialize;

use crate::baseline::{app_data_dir, utc_now_iso, write_atomic};
use crate::cleaner::{
    apply_headers, build_chat_completions_url, build_http_client, build_request_headers,
    format_http_status_error, format_reqwest_error, load_ai_config, normalize_model_for_provider,
    strip_markdown_fences, validate_config_for_request, ChatCompletionResponse,
};
use crate::hardware;
use crate::models::{
    AiPowerPlanProposal, CommandResult, CpuTopology, PowerPlanGoal, PowerPlanSettingChange,
    PowerPlanState,
};
use crate::powershell;

pub const BALANCED_SCHEME_GUID: &str = "381b4222-f694-41f0-9685-ff5bb260df2e";
pub const SUB_PROCESSOR_GUID: &str = "54533251-82be-4824-96c1-47b60b740d00";
pub const SUB_PCIEXPRESS_GUID: &str = "501a4d13-42af-4429-9fd1-a8218c268e20";
pub const SUB_USB_GUID: &str = "2a737441-1930-4402-8d77-b2bebba308a3";
pub const SUB_DISK_GUID: &str = "0012ee47-9041-4b5d-9b77-535fba8b1442";

pub struct PowerSettingSpec {
    pub key: &'static str,
    pub alias: &'static str,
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
    // --- SUB_PROCESSOR (AC) ---
    PowerSettingSpec {
        key: "cpu_min_ac",
        alias: "PROCTHROTTLEMIN",
        title_ru: "Минимальное состояние CPU (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964c",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0-100% минимальной частоты процессора при питании от сети",
    },
    PowerSettingSpec {
        key: "cpu_min_c1_ac",
        alias: "PROCTHROTTLEMIN1",
        title_ru: "Минимальное состояние CPU · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964d",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0-100% минимальной частоты P-ядер (Class 1) при питании от сети",
    },
    PowerSettingSpec {
        key: "cpu_max_ac",
        alias: "PROCTHROTTLEMAX",
        title_ru: "Максимальное состояние CPU (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "bc5038f7-23e0-4960-96da-33abaf5935ec",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 20,
        max_val: 100,
        description: "20-100% максимальной частоты процессора при питании от сети",
    },
    PowerSettingSpec {
        key: "cpu_epp_c0_ac",
        alias: "PERFEPP",
        title_ru: "Энергопредпочтение EPP · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "36687f9e-e3a5-4dbf-b1dc-15eb381c6863",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0=макс. скорость отклика, 100=макс. экономия (E-ядра на Intel Hybrid / все ядра)",
    },
    PowerSettingSpec {
        key: "cpu_epp_c1_ac",
        alias: "PERFEPP1",
        title_ru: "Энергопредпочтение EPP · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "36687f9e-e3a5-4dbf-b1dc-15eb381c6864",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0=мгновенный буст P-ядер, 100=макс. экономия (Class 1 / P-ядра Intel Hybrid)",
    },
    PowerSettingSpec {
        key: "cpu_min_cores_c0_ac",
        alias: "CPMINCORES",
        title_ru: "Мин. непаркованных ядер · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "0cc5b647-c1df-4637-891a-dec35c318583",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Минимальный % активных ядер Class 0 без парковки (0-100%)",
    },
    PowerSettingSpec {
        key: "cpu_min_cores_c1_ac",
        alias: "CPMINCORES1",
        title_ru: "Мин. непаркованных ядер · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "0cc5b647-c1df-4637-891a-dec35c318584",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Минимальный % активных P-ядер без парковки (100%=без парковки P-ядер)",
    },
    PowerSettingSpec {
        key: "cpu_max_cores_c0_ac",
        alias: "CPMAXCORES",
        title_ru: "Макс. непаркованных ядер · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "ea062031-0e34-4ff1-9b6d-eb1059334028",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Максимальный % активных ядер Class 0 (100% в игровых режимах)",
    },
    PowerSettingSpec {
        key: "cpu_max_cores_c1_ac",
        alias: "CPMAXCORES1",
        title_ru: "Макс. непаркованных ядер · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "ea062031-0e34-4ff1-9b6d-eb1059334029",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Максимальный % активных P-ядер (100% в игровых режимах)",
    },
    PowerSettingSpec {
        key: "cpu_boost_mode_ac",
        alias: "PERFBOOSTMODE",
        title_ru: "Режим усиления Turbo Boost (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "be337238-0d82-4146-a960-4f3749d470c7",
        ac_or_dc: "ac",
        unit: "mode",
        min_val: 0,
        max_val: 6,
        description: "0=Откл, 1=Вкл, 2=Агрессивный, 3=Эффективно вкл., 4=Эффективно агрессивный, 5-6=При гарантированном",
    },
    PowerSettingSpec {
        key: "cpu_sched_policy_ac",
        alias: "SCHEDPOLICY",
        title_ru: "Политика планировщика потоков (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "93b8b6dc-0698-4d1c-9ee4-0644e900c85d",
        ac_or_dc: "ac",
        unit: "sched",
        min_val: 0,
        max_val: 5,
        description: "0=Все, 1=P-ядра, 2=Предпочитать P-ядра, 3=E-ядра, 4=Предпочитать E-ядра, 5=Авто",
    },
    PowerSettingSpec {
        key: "cpu_short_sched_policy_ac",
        alias: "SHORTSCHEDPOLICY",
        title_ru: "Политика краткосрочных потоков (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "bae08b81-2d5e-4688-ad6a-13243356654b",
        ac_or_dc: "ac",
        unit: "sched",
        min_val: 0,
        max_val: 5,
        description: "0=Все, 1=P-ядра, 2=Предпочитать P-ядра, 3=E-ядра, 4=Предпочитать E-ядра, 5=Авто",
    },
    PowerSettingSpec {
        key: "cpu_hetero_policy_ac",
        alias: "HETEROPOLICY",
        title_ru: "Гетерогенная политика Thread Director (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5",
        ac_or_dc: "ac",
        unit: "hetero",
        min_val: 0,
        max_val: 4,
        description: "0-4: профиль распределения нагрузки между P/E-ядрами",
    },
    PowerSettingSpec {
        key: "cpu_inc_threshold_c0_ac",
        alias: "PERFINCTHRESHOLD",
        title_ru: "Порог повышения частоты · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "06cadf0e-64ed-448a-8927-ce7bf90eb35d",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Порог загрузки (%) для повышения частоты Class 0",
    },
    PowerSettingSpec {
        key: "cpu_inc_threshold_c1_ac",
        alias: "PERFINCTHRESHOLD1",
        title_ru: "Порог повышения частоты · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "06cadf0e-64ed-448a-8927-ce7bf90eb35e",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Порог загрузки (%) для повышения частоты P-ядер",
    },
    PowerSettingSpec {
        key: "cpu_dec_threshold_c0_ac",
        alias: "PERFDECTHRESHOLD",
        title_ru: "Порог снижения частоты · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "12a0ab44-fe28-4fa9-b3bd-4b64f44960a6",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Порог загрузки (%) для снижения частоты Class 0",
    },
    PowerSettingSpec {
        key: "cpu_dec_threshold_c1_ac",
        alias: "PERFDECTHRESHOLD1",
        title_ru: "Порог снижения частоты · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "12a0ab44-fe28-4fa9-b3bd-4b64f44960a7",
        ac_or_dc: "ac",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Порог загрузки (%) для снижения частоты P-ядер",
    },
    PowerSettingSpec {
        key: "cpu_inc_time_c0_ac",
        alias: "PERFINCTIME",
        title_ru: "Время повышения частоты · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "984cf492-3bed-4488-a8f9-4286c97bf5aa",
        ac_or_dc: "ac",
        unit: "ticks",
        min_val: 1,
        max_val: 100,
        description: "Интервалы проверки (1-100) перед повышением частоты Class 0",
    },
    PowerSettingSpec {
        key: "cpu_inc_time_c1_ac",
        alias: "PERFINCTIME1",
        title_ru: "Время повышения частоты · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "984cf492-3bed-4488-a8f9-4286c97bf5ab",
        ac_or_dc: "ac",
        unit: "ticks",
        min_val: 1,
        max_val: 100,
        description: "Интервалы проверки (1-100) перед повышением частоты P-ядер",
    },
    PowerSettingSpec {
        key: "cpu_dec_time_c0_ac",
        alias: "PERFDECTIME",
        title_ru: "Время снижения частоты · Class 0 (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "d8edeb9b-95cf-4f95-a73c-b061973693c8",
        ac_or_dc: "ac",
        unit: "ticks",
        min_val: 1,
        max_val: 100,
        description: "Интервалы проверки (1-100) перед снижением частоты Class 0",
    },
    PowerSettingSpec {
        key: "cpu_dec_time_c1_ac",
        alias: "PERFDECTIME1",
        title_ru: "Время снижения частоты · Class 1 P-ядра (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "d8edeb9b-95cf-4f95-a73c-b061973693c9",
        ac_or_dc: "ac",
        unit: "ticks",
        min_val: 1,
        max_val: 100,
        description: "Интервалы проверки (1-100) перед снижением частоты P-ядер",
    },
    PowerSettingSpec {
        key: "cpu_idle_disable_ac",
        alias: "IDLEDISABLE",
        title_ru: "Отключение состояния простоя C-states (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "5d76a2ca-e8c0-402f-a133-2158492d58ad",
        ac_or_dc: "ac",
        unit: "idle",
        min_val: 0,
        max_val: 1,
        description: "0=C-states включены (нормальный турбобуст и температуры), 1=Заблокировано предохранителем",
    },
    PowerSettingSpec {
        key: "cpu_cooling_policy_ac",
        alias: "SYSCOOLPOL",
        title_ru: "Политика охлаждения системы (от сети)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "94d3a615-a899-4ac5-ae2b-e4d8f634367f",
        ac_or_dc: "ac",
        unit: "cooling",
        min_val: 0,
        max_val: 1,
        description: "0=Пассивное (сначала снижение частоты), 1=Активное (сначала кулер)",
    },
    // --- PCIe / USB / Disk (AC) ---
    PowerSettingSpec {
        key: "pcie_aspm_ac",
        alias: "ASPM",
        title_ru: "Энергосбережение PCI Express ASPM (от сети)",
        subgroup_guid: SUB_PCIEXPRESS_GUID,
        setting_guid: "ee12f906-d277-404b-b6da-e5fa1a576df5",
        ac_or_dc: "ac",
        unit: "aspm",
        min_val: 0,
        max_val: 2,
        description: "0=Откл (макс. стабильность GPU/NVMe), 1=Умеренное, 2=Макс. экономия",
    },
    PowerSettingSpec {
        key: "usb_suspend_ac",
        alias: "USBSELECTIVE",
        title_ru: "Временное отключение USB-портов (от сети)",
        subgroup_guid: SUB_USB_GUID,
        setting_guid: "48e6b7a6-50f5-4782-a5d4-53bb8f07e226",
        ac_or_dc: "ac",
        unit: "toggle",
        min_val: 0,
        max_val: 1,
        description: "0=Запрещено (без задержек USB-периферии), 1=Разрешено",
    },
    PowerSettingSpec {
        key: "disk_idle_ac",
        alias: "DISKIDLE",
        title_ru: "Таймаут отключения дисков (от сети)",
        subgroup_guid: SUB_DISK_GUID,
        setting_guid: "6738e2c4-e8a5-4a42-b16a-e040e769756e",
        ac_or_dc: "ac",
        unit: "sec",
        min_val: 0,
        max_val: 7200,
        description: "Секунды до отключения диска (0=Никогда, 300-1800=для HDD)",
    },
    // --- DC (от батареи) ---
    PowerSettingSpec {
        key: "cpu_min_dc",
        alias: "PROCTHROTTLEMIN",
        title_ru: "Минимальное состояние CPU (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964c",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0-100% минимальной частоты процессора при работе от батареи",
    },
    PowerSettingSpec {
        key: "cpu_min_c1_dc",
        alias: "PROCTHROTTLEMIN1",
        title_ru: "Минимальное состояние CPU · Class 1 P-ядра (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964d",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "0-100% минимальной частоты P-ядер (Class 1) при работе от батареи",
    },
    PowerSettingSpec {
        key: "cpu_max_dc",
        alias: "PROCTHROTTLEMAX",
        title_ru: "Максимальное состояние CPU (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "bc5038f7-23e0-4960-96da-33abaf5935ec",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 20,
        max_val: 100,
        description: "20-100% максимальной частоты процессора при работе от батареи",
    },
    PowerSettingSpec {
        key: "cpu_epp_c0_dc",
        alias: "PERFEPP",
        title_ru: "Энергопредпочтение EPP · Class 0 (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "36687f9e-e3a5-4dbf-b1dc-15eb381c6863",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Энергопредпочтение Class 0 при работе от батареи (выше=экономичнее)",
    },
    PowerSettingSpec {
        key: "cpu_epp_c1_dc",
        alias: "PERFEPP1",
        title_ru: "Энергопредпочтение EPP · Class 1 P-ядра (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "36687f9e-e3a5-4dbf-b1dc-15eb381c6864",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Энергопредпочтение Class 1 / P-ядер при работе от батареи",
    },
    PowerSettingSpec {
        key: "cpu_min_cores_c0_dc",
        alias: "CPMINCORES",
        title_ru: "Мин. непаркованных ядер · Class 0 (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "0cc5b647-c1df-4637-891a-dec35c318583",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Минимальный % активных ядер Class 0 от батареи",
    },
    PowerSettingSpec {
        key: "cpu_min_cores_c1_dc",
        alias: "CPMINCORES1",
        title_ru: "Мин. непаркованных ядер · Class 1 P-ядра (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "0cc5b647-c1df-4637-891a-dec35c318584",
        ac_or_dc: "dc",
        unit: "%",
        min_val: 0,
        max_val: 100,
        description: "Минимальный % активных P-ядер от батареи",
    },
    PowerSettingSpec {
        key: "cpu_boost_mode_dc",
        alias: "PERFBOOSTMODE",
        title_ru: "Режим усиления Turbo Boost (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "be337238-0d82-4146-a960-4f3749d470c7",
        ac_or_dc: "dc",
        unit: "mode",
        min_val: 0,
        max_val: 6,
        description: "Режим Turbo Boost при работе от батареи",
    },
    PowerSettingSpec {
        key: "cpu_sched_policy_dc",
        alias: "SCHEDPOLICY",
        title_ru: "Политика планировщика потоков (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "93b8b6dc-0698-4d1c-9ee4-0644e900c85d",
        ac_or_dc: "dc",
        unit: "sched",
        min_val: 0,
        max_val: 5,
        description: "Политика планирования потоков от батареи",
    },
    PowerSettingSpec {
        key: "cpu_short_sched_policy_dc",
        alias: "SHORTSCHEDPOLICY",
        title_ru: "Политика краткосрочных потоков (от батареи)",
        subgroup_guid: SUB_PROCESSOR_GUID,
        setting_guid: "bae08b81-2d5e-4688-ad6a-13243356654b",
        ac_or_dc: "dc",
        unit: "sched",
        min_val: 0,
        max_val: 5,
        description: "Политика краткосрочных потоков от батареи",
    },
    PowerSettingSpec {
        key: "pcie_aspm_dc",
        alias: "ASPM",
        title_ru: "Энергосбережение PCI Express ASPM (от батареи)",
        subgroup_guid: SUB_PCIEXPRESS_GUID,
        setting_guid: "ee12f906-d277-404b-b6da-e5fa1a576df5",
        ac_or_dc: "dc",
        unit: "aspm",
        min_val: 0,
        max_val: 2,
        description: "Энергосбережение PCIe от батареи",
    },
    PowerSettingSpec {
        key: "usb_suspend_dc",
        alias: "USBSELECTIVE",
        title_ru: "Временное отключение USB-портов (от батареи)",
        subgroup_guid: SUB_USB_GUID,
        setting_guid: "48e6b7a6-50f5-4782-a5d4-53bb8f07e226",
        ac_or_dc: "dc",
        unit: "toggle",
        min_val: 0,
        max_val: 1,
        description: "Временное отключение USB от батареи",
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
            3 => "Эффективно вкл. (3)".to_string(),
            4 => "Эффективно агресс. (4)".to_string(),
            5 => "Агресс. гарант. (5)".to_string(),
            6 => "Эфф. агресс. гарант. (6)".to_string(),
            _ => format!("Режим {value}"),
        },
        "sched" => match value {
            0 => "Все ядра (0)".to_string(),
            1 => "Только P-ядра (1)".to_string(),
            2 => "Предпочитать P-ядра (2)".to_string(),
            3 => "Только E-ядра (3)".to_string(),
            4 => "Предпочитать E-ядра (4)".to_string(),
            5 => "Автоматически (5)".to_string(),
            _ => format!("Политика {value}"),
        },
        "hetero" => format!("Политика {value}"),
        "ticks" => format!("{value} инт."),
        "idle" => match value {
            0 => "C-states вкл. (0)".to_string(),
            1 => "Отключено (1)".to_string(),
            _ => value.to_string(),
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

pub fn resolve_setting_title_ru(
    spec: &PowerSettingSpec,
    topology: Option<&CpuTopology>,
) -> String {
    let is_intel_hybrid = topology.is_some_and(|t| t.arch == "intel_hybrid");
    if !is_intel_hybrid {
        return spec.title_ru.to_string();
    }
    match spec.key {
        "cpu_min_ac" => "Минимальное состояние CPU · Class 0 E-ядра (от сети)".to_string(),
        "cpu_min_dc" => "Минимальное состояние CPU · Class 0 E-ядра (от батареи)".to_string(),
        _ if spec.title_ru.contains("Class 0") && !spec.title_ru.contains("Class 0 E-ядра") => {
            spec.title_ru.replace("Class 0", "Class 0 E-ядра")
        }
        _ => spec.title_ru.to_string(),
    }
}

fn find_allowlist_spec_by_key(key: &str) -> Option<&'static PowerSettingSpec> {
    POWERCFG_ALLOWLIST.iter().find(|spec| spec.key == key)
}

fn power_plan_state_path() -> PathBuf {
    app_data_dir().join("power_plan_state.json")
}

pub fn load_power_plan_state() -> Option<PowerPlanState> {
    let raw = fs::read_to_string(power_plan_state_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_power_plan_state_to(path: &Path, state: &PowerPlanState) -> Result<(), String> {
    let json = serde_json::to_string_pretty(state)
        .map_err(|err| format!("Не удалось сериализовать power_plan_state.json: {err}"))?;
    write_atomic(path, &json)
        .map_err(|err| format!("Не удалось сохранить power_plan_state.json: {err}"))
}

fn save_power_plan_state(state: &PowerPlanState) -> Result<(), String> {
    save_power_plan_state_to(&power_plan_state_path(), state)
}

pub fn format_power_plan_save_warning(created_guid: &str, err: &str) -> String {
    format!(
        "Схема питания активирована (GUID {created_guid}), но не удалось сохранить power_plan_state.json ({err}). Откат через кнопку может быть недоступен."
    )
}

// --- CPU Topology Detection ---

#[cfg(windows)]
fn query_os_pe_core_counts() -> Option<(u32, u32)> {
    const RELATION_PROCESSOR_CORE: u32 = 0;
    const ERROR_INSUFFICIENT_BUFFER: u32 = 122;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalProcessorInformationEx(
            relationship_type: u32,
            buffer: *mut u8,
            returned_length: *mut u32,
        ) -> i32;
        fn GetLastError() -> u32;
    }

    let mut len: u32 = 0;
    unsafe {
        let ok = GetLogicalProcessorInformationEx(
            RELATION_PROCESSOR_CORE,
            std::ptr::null_mut(),
            &mut len,
        );
        if ok != 0 || GetLastError() != ERROR_INSUFFICIENT_BUFFER || len == 0 {
            return None;
        }
        let mut buf = vec![0u8; len as usize];
        if GetLogicalProcessorInformationEx(
            RELATION_PROCESSOR_CORE,
            buf.as_mut_ptr(),
            &mut len,
        ) == 0
        {
            return None;
        }

        let mut class_counts: HashMap<u8, u32> = HashMap::new();
        let mut offset: usize = 0;
        let total = (len as usize).min(buf.len());
        while offset + 10 <= total {
            let relationship = u32::from_le_bytes([
                buf[offset],
                buf[offset + 1],
                buf[offset + 2],
                buf[offset + 3],
            ]);
            let size = u32::from_le_bytes([
                buf[offset + 4],
                buf[offset + 5],
                buf[offset + 6],
                buf[offset + 7],
            ]) as usize;
            if size < 10 || offset + size > total {
                break;
            }
            if relationship == RELATION_PROCESSOR_CORE {
                let efficiency_class = buf[offset + 9];
                *class_counts.entry(efficiency_class).or_insert(0) += 1;
            }
            offset += size;
        }

        if class_counts.len() >= 2 {
            let mut classes: Vec<u8> = class_counts.keys().copied().collect();
            classes.sort_unstable();
            let e_class = classes[0];
            let p_class = *classes.last()?;
            let e_cores = class_counts.get(&e_class).copied().unwrap_or(0);
            let p_cores = class_counts.get(&p_class).copied().unwrap_or(0);
            if p_cores > 0 && e_cores > 0 {
                return Some((p_cores, e_cores));
            }
        }
    }
    None
}

#[cfg(not(windows))]
fn query_os_pe_core_counts() -> Option<(u32, u32)> {
    None
}

pub fn classify_cpu_topology(
    cpu_name: &str,
    physical_cores: u32,
    logical_threads: u32,
    device_type: &str,
    gpu_name: &str,
    os_pe_counts: Option<(u32, u32)>,
) -> CpuTopology {
    let lower = cpu_name.to_ascii_lowercase();
    let vendor = if lower.contains("intel") || lower.contains("core(tm)") || lower.contains("xeon")
    {
        "intel"
    } else if lower.contains("amd") || lower.contains("ryzen") || lower.contains("epyc") {
        "amd"
    } else {
        "other"
    };

    let form_factor = if device_type.eq_ignore_ascii_case("laptop") {
        "laptop"
    } else {
        "desktop"
    };

    let is_x3d = lower.contains("x3d");

    if vendor == "intel" {
        let pe = os_pe_counts.or_else(|| {
            if logical_threads > physical_cores
                && physical_cores > 0
                && logical_threads < physical_cores.saturating_mul(2)
            {
                let p = logical_threads - physical_cores;
                let e = physical_cores.saturating_sub(p);
                if p > 0 && e > 0 {
                    return Some((p, e));
                }
            }
            None
        });

        if let Some((p, e)) = pe {
            return CpuTopology {
                vendor: vendor.to_string(),
                arch: "intel_hybrid".to_string(),
                arch_label: format!("Intel Hybrid · {p}P + {e}E"),
                cpu_name: cpu_name.trim().to_string(),
                physical_cores,
                logical_threads,
                p_cores: Some(p),
                e_cores: Some(e),
                is_x3d: false,
                form_factor: form_factor.to_string(),
                gpu_name: gpu_name.trim().to_string(),
            };
        }

        if lower.contains("core(tm) ultra") || lower.contains("core ultra") {
            return CpuTopology {
                vendor: vendor.to_string(),
                arch: "intel_hybrid".to_string(),
                arch_label: "Intel Hybrid".to_string(),
                cpu_name: cpu_name.trim().to_string(),
                physical_cores,
                logical_threads,
                p_cores: None,
                e_cores: None,
                is_x3d: false,
                form_factor: form_factor.to_string(),
                gpu_name: gpu_name.trim().to_string(),
            };
        }

        return CpuTopology {
            vendor: vendor.to_string(),
            arch: "intel_classic".to_string(),
            arch_label: "Intel Classic".to_string(),
            cpu_name: cpu_name.trim().to_string(),
            physical_cores,
            logical_threads,
            p_cores: None,
            e_cores: None,
            is_x3d: false,
            form_factor: form_factor.to_string(),
            gpu_name: gpu_name.trim().to_string(),
        };
    }

    if vendor == "amd" {
        if is_x3d {
            let is_dual_ccd = lower.contains("7900x3d")
                || lower.contains("7950x3d")
                || lower.contains("9900x3d")
                || lower.contains("9950x3d")
                || physical_cores >= 12;
            let (arch, arch_label) = if is_dual_ccd {
                ("amd_x3d_dual_ccd", "AMD X3D · 2 CCD")
            } else {
                ("amd_x3d_single_ccd", "AMD X3D · 1 CCD")
            };
            return CpuTopology {
                vendor: vendor.to_string(),
                arch: arch.to_string(),
                arch_label: arch_label.to_string(),
                cpu_name: cpu_name.trim().to_string(),
                physical_cores,
                logical_threads,
                p_cores: None,
                e_cores: None,
                is_x3d: true,
                form_factor: form_factor.to_string(),
                gpu_name: gpu_name.trim().to_string(),
            };
        }

        return CpuTopology {
            vendor: vendor.to_string(),
            arch: "amd_ryzen".to_string(),
            arch_label: "AMD Ryzen".to_string(),
            cpu_name: cpu_name.trim().to_string(),
            physical_cores,
            logical_threads,
            p_cores: None,
            e_cores: None,
            is_x3d: false,
            form_factor: form_factor.to_string(),
            gpu_name: gpu_name.trim().to_string(),
        };
    }

    CpuTopology {
        vendor: vendor.to_string(),
        arch: "generic".to_string(),
        arch_label: "Generic CPU".to_string(),
        cpu_name: cpu_name.trim().to_string(),
        physical_cores,
        logical_threads,
        p_cores: None,
        e_cores: None,
        is_x3d: false,
        form_factor: form_factor.to_string(),
        gpu_name: gpu_name.trim().to_string(),
    }
}

pub fn get_cpu_topology() -> Result<CpuTopology, String> {
    let specs = match hardware::get_cached_hardware_specs() {
        Some(cached) => cached,
        None => hardware::get_hardware_specs(false)?,
    };
    let os_pe = query_os_pe_core_counts();
    let gpu_name = specs
        .gpus
        .first()
        .map(|g| g.name.as_str())
        .unwrap_or("Unknown GPU");
    Ok(classify_cpu_topology(
        &specs.cpu.name,
        specs.cpu.physical_cores,
        specs.cpu.logical_threads,
        &specs.device_type,
        gpu_name,
        os_pe,
    ))
}

// --- powercfg /qh Parsing ---

#[derive(Debug, Deserialize)]
struct CurrentPowerSnapshot {
    active_guid: String,
    balanced_present: bool,
    subgroups: HashMap<String, String>,
}

struct PowerSnapshot {
    active_guid: String,
    balanced_present: bool,
    current_values: HashMap<String, u32>,
    supported_guids: HashSet<String>,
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

fn extract_guid(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    if bytes.len() < 36 {
        return None;
    }
    for i in 0..=bytes.len() - 36 {
        let b = &bytes[i..i + 36];
        if b[8] == b'-'
            && b[13] == b'-'
            && b[18] == b'-'
            && b[23] == b'-'
            && b.iter()
                .enumerate()
                .all(|(idx, ch)| matches!(idx, 8 | 13 | 18 | 23) || ch.is_ascii_hexdigit())
        {
            return std::str::from_utf8(b)
                .ok()
                .map(|s| s.to_ascii_lowercase());
        }
    }
    None
}

#[allow(dead_code)]
pub fn truncate_utf8_safe(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    if max_bytes <= 3 {
        let end = s
            .char_indices()
            .map(|(i, _)| i)
            .take_while(|&i| i <= max_bytes)
            .last()
            .unwrap_or(0);
        return s[..end].to_string();
    }
    let limit = max_bytes - 3;
    let end = s
        .char_indices()
        .map(|(i, _)| i)
        .take_while(|&i| i <= limit)
        .last()
        .unwrap_or(0);
    format!("{}...", &s[..end])
}

fn is_range_metadata_line(line_lower: &str) -> bool {
    const METADATA_MARKERS: &[&str] = &[
        "минимальная",
        "максимальная",
        "возможная настройка",
        "шаг",
        "инкремент",
        "единиц",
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

pub fn parse_powercfg_qh_subgroup(output: &str) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut map = HashMap::new();
    let mut current_guid: Option<String> = None;
    let mut current_block = String::new();

    for line in output.lines() {
        let lower = line.to_lowercase();
        let is_setting_header = lower.contains("guid настройки питания:")
            || lower.contains("power setting guid:");
        if is_setting_header {
            if let Some(guid) = current_guid.take() {
                map.insert(guid, parse_powercfg_qh_block(&current_block));
            }
            current_guid = extract_guid(line);
            current_block.clear();
        }
        if current_guid.is_some() {
            current_block.push_str(line);
            current_block.push('\n');
        }
    }

    if let Some(guid) = current_guid.take() {
        map.insert(guid, parse_powercfg_qh_block(&current_block));
    }

    map
}

fn read_balanced_power_snapshot() -> Result<PowerSnapshot, String> {
    let script = format!(
        "$OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n\
         [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n\
         $activeOut = (powercfg /getactivescheme 2>$null) -join ' '\n\
         $activeGuid = ''\n\
         if ($activeOut -match '([0-9a-fA-F]{{8}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{12}})') {{ $activeGuid = $Matches[1].ToLowerInvariant() }}\n\
         $listOut = (powercfg /list 2>$null) -join ' '\n\
         $balancedPresent = $listOut -match '{balanced}'\n\
         $baseScheme = if ($balancedPresent) {{ '{balanced}' }} else {{ 'SCHEME_CURRENT' }}\n\
         $subgroups = @{{}}\n\
         foreach ($sub in @('{sub_proc}', '{sub_pcie}', '{sub_usb}', '{sub_disk}')) {{\n\
             $q = (powercfg /qh $baseScheme $sub 2>$null) -join \"`n\"\n\
             $subgroups[$sub] = $q\n\
         }}\n\
         ConvertTo-Json -InputObject ([pscustomobject]@{{ active_guid = $activeGuid; balanced_present = [bool]$balancedPresent; subgroups = $subgroups }}) -Compress -Depth 3\n",
        balanced = BALANCED_SCHEME_GUID,
        sub_proc = SUB_PROCESSOR_GUID,
        sub_pcie = SUB_PCIEXPRESS_GUID,
        sub_usb = SUB_USB_GUID,
        sub_disk = SUB_DISK_GUID,
    );

    let raw = powershell::run_powershell_raw(&script)?;
    let parsed: CurrentPowerSnapshot = serde_json::from_str(&raw)
        .map_err(|err| format!("Не удалось разобрать текущие параметры powercfg: {err}"))?;

    let mut parsed_settings: HashMap<String, (Option<u32>, Option<u32>)> = HashMap::new();
    for text in parsed.subgroups.values() {
        for (guid, vals) in parse_powercfg_qh_subgroup(text) {
            parsed_settings.insert(guid, vals);
        }
    }

    let supported_guids: HashSet<String> = parsed_settings.keys().cloned().collect();
    let mut current_values = HashMap::new();

    for spec in POWERCFG_ALLOWLIST {
        if let Some((ac, dc)) = parsed_settings.get(spec.setting_guid) {
            let chosen = if spec.ac_or_dc == "dc" { *dc } else { *ac };
            if let Some(val) = chosen {
                current_values.insert(spec.key.to_string(), val);
            }
        }
    }

    Ok(PowerSnapshot {
        active_guid: parsed.active_guid,
        balanced_present: parsed.balanced_present,
        current_values,
        supported_guids,
    })
}

// --- Offline Architecture Presets ---

#[derive(Debug, Clone)]
pub struct PowerSettingTarget {
    pub key: &'static str,
    pub value: u32,
    pub reason_ru: &'static str,
}

fn push_target(list: &mut Vec<PowerSettingTarget>, key: &'static str, value: u32, reason_ru: &'static str) {
    list.push(PowerSettingTarget {
        key,
        value,
        reason_ru,
    });
}

pub fn build_arch_power_plan(
    topology: &CpuTopology,
    goal: PowerPlanGoal,
) -> Vec<PowerSettingTarget> {
    let mut targets = Vec::new();
    let is_laptop = topology.form_factor == "laptop";

    match topology.arch.as_str() {
        "intel_hybrid" => match goal {
            PowerPlanGoal::Esports => {
                push_target(&mut targets, "cpu_epp_c1_ac", 0, "Мгновенный отклик и буст P-ядер (Class 1) в нагрузке.");
                push_target(&mut targets, "cpu_epp_c0_ac", 15, "Быстрый отклик E-ядер без лишнего нагрева.");
                push_target(&mut targets, "cpu_min_cores_c1_ac", 100, "Исключает микрофризы от парковки P-ядер.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 50, "Держит половину E-ядер готовыми под фон.");
                push_target(&mut targets, "cpu_max_cores_c1_ac", 100, "Все P-ядра доступны без ограничений.");
                push_target(&mut targets, "cpu_max_cores_c0_ac", 100, "Все E-ядра доступны в многопотоке.");
                push_target(&mut targets, "cpu_min_ac", 5, "Позволяет E-ядрам сбрасывать частоту в простое, не залипая на макс. GHz.");
                push_target(&mut targets, "cpu_min_c1_ac", 5, "Позволяет P-ядрам сбрасывать частоту в полном простое без залипания на макс. GHz.");
                push_target(&mut targets, "cpu_max_ac", 100, "Полная частота P/E-ядер в играх.");
                push_target(&mut targets, "cpu_boost_mode_ac", 2, "Агрессивный Turbo Boost при скачках нагрузки.");
                push_target(&mut targets, "cpu_sched_policy_ac", 2, "Приоритет производительных P-ядер для игровых потоков.");
                push_target(&mut targets, "cpu_short_sched_policy_ac", 2, "Приоритет P-ядер для коротких задач.");
                push_target(&mut targets, "cpu_inc_threshold_c1_ac", 15, "Быстрое повышение частоты P-ядер.");
                push_target(&mut targets, "cpu_dec_threshold_c1_ac", 8, "Удерживает частоту P-ядер во время коротких пауз.");
                push_target(&mut targets, "cpu_inc_time_c1_ac", 1, "Минимальная задержка реакции P-ядер.");
                push_target(&mut targets, "cpu_dec_time_c1_ac", 4, "Плавный спад после пика нагрузки.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны для нормального однопоточного турбобуста.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 1, "Активное охлаждение до снижения частот.");
                push_target(&mut targets, "pcie_aspm_ac", 0, "Отключает энергосбережение шины PCIe для GPU и NVMe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Исключает микрозадержки USB-мыши и гарнитуры.");
            }
            PowerPlanGoal::BalancedGaming => {
                push_target(&mut targets, "cpu_epp_c1_ac", 15, "Быстрый буст P-ядер с экономией в простое.");
                push_target(&mut targets, "cpu_epp_c0_ac", 35, "Сбалансированная работа E-ядер.");
                push_target(&mut targets, "cpu_min_cores_c1_ac", 50, "Половина P-ядер активна для ровного старта сцен.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 10, "Фоновые E-ядра паркуются в простое.");
                push_target(&mut targets, "cpu_min_ac", 5, "Снижение частот и температур E-ядер в простое.");
                push_target(&mut targets, "cpu_min_c1_ac", 5, "Снижение частот и температур P-ядер в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Полная производительность в играх.");
                push_target(&mut targets, "cpu_boost_mode_ac", 4, "Эффективно агрессивный Turbo Boost.");
                push_target(&mut targets, "cpu_sched_policy_ac", 2, "Предпочтение P-ядер для основных потоков.");
                push_target(&mut targets, "cpu_short_sched_policy_ac", 5, "Автоматический подбор ядра Thread Director.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 1, "Активное охлаждение.");
                push_target(&mut targets, "pcie_aspm_ac", 0, "Стабильная работа GPU и NVMe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Стабильный отклик периферии.");
            }
            PowerPlanGoal::QuietCool => {
                push_target(&mut targets, "cpu_epp_c1_ac", 50, "Плавный набор частот P-ядер без лишних пиков.");
                push_target(&mut targets, "cpu_epp_c0_ac", 65, "Экономичная работа E-ядер.");
                push_target(&mut targets, "cpu_min_cores_c1_ac", 10, "Разрешена парковка лишних P-ядер.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 4, "Штатная парковка E-ядер.");
                push_target(&mut targets, "cpu_min_ac", 5, "Минимальные частоты и шум E-ядер в простое.");
                push_target(&mut targets, "cpu_min_c1_ac", 5, "Минимальные частоты и шум P-ядер в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Сохраняет полный потолок без жёсткого троттлинга.");
                push_target(&mut targets, "cpu_boost_mode_ac", 3, "Эффективно включённый Turbo Boost без скачков.");
                push_target(&mut targets, "cpu_sched_policy_ac", 5, "Автоматическое распределение нагрузки.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 0, "Тише кулер при умеренной нагрузке.");
                push_target(&mut targets, "pcie_aspm_ac", 1, "Умеренное энергосбережение PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Без отключения USB-устройств.");
            }
            PowerPlanGoal::BatterySaver => {
                push_target(&mut targets, "cpu_epp_c1_ac", 70, "Экономный профиль P-ядер.");
                push_target(&mut targets, "cpu_epp_c0_ac", 80, "Приоритет экономии E-ядер.");
                push_target(&mut targets, "cpu_min_cores_c1_ac", 0, "Максимальная парковка простаивающих P-ядер.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 0, "Парковка простаивающих E-ядер.");
                push_target(&mut targets, "cpu_min_ac", 5, "Низкие частоты E-ядер в простое.");
                push_target(&mut targets, "cpu_min_c1_ac", 5, "Низкие частоты P-ядер в простое.");
                push_target(&mut targets, "cpu_max_ac", 90, "Ограничивает пиковое потребление.");
                push_target(&mut targets, "cpu_boost_mode_ac", 3, "Эффективный буст без агрессивного жора.");
                push_target(&mut targets, "cpu_sched_policy_ac", 4, "Предпочтение энергоэффективных E-ядер.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны.");
                push_target(&mut targets, "pcie_aspm_ac", 2, "Максимальное энергосбережение PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 1, "Разрешает экономию питания USB.");
            }
        },
        "amd_x3d_dual_ccd" => match goal {
            PowerPlanGoal::Esports => {
                // CRITICAL SAFETY: Never set CPMINCORES=100 on dual-CCD X3D so AMD 3D V-Cache core parking works.
                push_target(&mut targets, "cpu_epp_c0_ac", 0, "Быстрый отклик частот без поломки парковки CCD.");
                push_target(&mut targets, "cpu_min_ac", 5, "Позволяет сбрасывать частоты в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Максимальная частота в играх.");
                push_target(&mut targets, "cpu_boost_mode_ac", 2, "Агрессивный Precision Boost.");
                push_target(&mut targets, "cpu_inc_threshold_c0_ac", 15, "Быстрый подъём частот активного CCD.");
                push_target(&mut targets, "cpu_dec_threshold_c0_ac", 8, "Удерживает частоту при кратковременных спадах.");
                push_target(&mut targets, "cpu_inc_time_c0_ac", 1, "Минимальная задержка повышения частоты.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states включены для корректного буста X3D.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 1, "Активное охлаждение.");
                push_target(&mut targets, "pcie_aspm_ac", 0, "Максимальная стабильность GPU и NVMe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Стабильный отклик USB-периферии.");
            }
            PowerPlanGoal::BalancedGaming => {
                push_target(&mut targets, "cpu_epp_c0_ac", 15, "Быстрый отклик с сохранением парковки второго CCD.");
                push_target(&mut targets, "cpu_min_ac", 5, "Сброс частот в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Полный буст в нагрузке.");
                push_target(&mut targets, "cpu_boost_mode_ac", 4, "Эффективно агрессивный буст.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states включены.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 1, "Активное охлаждение.");
                push_target(&mut targets, "pcie_aspm_ac", 0, "Стабильность PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Без отключения USB.");
            }
            PowerPlanGoal::QuietCool => {
                push_target(&mut targets, "cpu_epp_c0_ac", 55, "Снижает тепловыделение и шум кулера.");
                push_target(&mut targets, "cpu_min_ac", 5, "Минимальные частоты в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Полный потолок при тяжёлой нагрузке.");
                push_target(&mut targets, "cpu_boost_mode_ac", 3, "Эффективный буст.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states включены.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 0, "Приоритет тишины.");
                push_target(&mut targets, "pcie_aspm_ac", 1, "Умеренное энергосбережение PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Без отключения USB.");
            }
            PowerPlanGoal::BatterySaver => {
                push_target(&mut targets, "cpu_epp_c0_ac", 75, "Максимальная экономия энергии.");
                push_target(&mut targets, "cpu_min_ac", 5, "Низкие частоты в простое.");
                push_target(&mut targets, "cpu_max_ac", 90, "Ограничение пикового потребления.");
                push_target(&mut targets, "cpu_boost_mode_ac", 3, "Эффективный буст.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states включены.");
                push_target(&mut targets, "pcie_aspm_ac", 2, "Макс. экономия PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 1, "Разрешена экономия USB.");
            }
        },
        _ => match goal {
            PowerPlanGoal::Esports => {
                push_target(&mut targets, "cpu_epp_c0_ac", 0, "Максимальная отзывчивость частот CPU.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 100, "Все ядра активны без задержек парковки.");
                push_target(&mut targets, "cpu_max_cores_c0_ac", 100, "100% ядер доступно.");
                push_target(&mut targets, "cpu_min_ac", 5, "Сброс частот в простое без постоянного нагрева.");
                push_target(&mut targets, "cpu_max_ac", 100, "Максимальная частота CPU.");
                push_target(&mut targets, "cpu_boost_mode_ac", 2, "Агрессивный Turbo/Precision Boost.");
                push_target(&mut targets, "cpu_inc_threshold_c0_ac", 15, "Быстрый подъём частоты при нагрузке.");
                push_target(&mut targets, "cpu_dec_threshold_c0_ac", 8, "Удержание частоты в игровых сценах.");
                push_target(&mut targets, "cpu_inc_time_c0_ac", 1, "Минимальная задержка повышения частоты.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны для максимального однопоточного буста.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 1, "Активное охлаждение.");
                push_target(&mut targets, "pcie_aspm_ac", 0, "Отключает энергосбережение шины PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Стабильный отклик USB-периферии.");
            }
            PowerPlanGoal::BalancedGaming => {
                push_target(&mut targets, "cpu_epp_c0_ac", 15, "Быстрый отклик с низким потреблением в простое.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 50, "Половина ядер активна для быстрого старта.");
                push_target(&mut targets, "cpu_min_ac", 5, "Снижение частот в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Полная производительность в играх.");
                push_target(&mut targets, "cpu_boost_mode_ac", 4, "Эффективно агрессивный буст.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 1, "Активное охлаждение.");
                push_target(&mut targets, "pcie_aspm_ac", 0, "Стабильность GPU и NVMe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Без отключения USB.");
            }
            PowerPlanGoal::QuietCool => {
                push_target(&mut targets, "cpu_epp_c0_ac", 55, "Плавный набор частот и меньше нагрева.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 10, "Разрешена парковка лишних ядер.");
                push_target(&mut targets, "cpu_min_ac", 5, "Минимальные частоты в простое.");
                push_target(&mut targets, "cpu_max_ac", 100, "Сохраняет запас под нагрузкой.");
                push_target(&mut targets, "cpu_boost_mode_ac", 3, "Эффективно включённый буст.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны.");
                push_target(&mut targets, "cpu_cooling_policy_ac", 0, "Приоритет тишины кулера.");
                push_target(&mut targets, "pcie_aspm_ac", 1, "Умеренное энергосбережение PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 0, "Без отключения USB.");
            }
            PowerPlanGoal::BatterySaver => {
                push_target(&mut targets, "cpu_epp_c0_ac", 75, "Максимальная экономия энергии.");
                push_target(&mut targets, "cpu_min_cores_c0_ac", 0, "Полная парковка простаивающих ядер.");
                push_target(&mut targets, "cpu_min_ac", 5, "Низкие частоты в простое.");
                push_target(&mut targets, "cpu_max_ac", 90, "Ограничивает пиковое потребление.");
                push_target(&mut targets, "cpu_boost_mode_ac", 3, "Эффективный буст.");
                push_target(&mut targets, "cpu_idle_disable_ac", 0, "C-states активны.");
                push_target(&mut targets, "pcie_aspm_ac", 2, "Максимальная экономия PCIe.");
                push_target(&mut targets, "usb_suspend_ac", 1, "Экономия питания USB.");
            }
        },
    }

    if is_laptop {
        match goal {
            PowerPlanGoal::BatterySaver => {
                push_target(&mut targets, "cpu_min_dc", 5, "Минимальная частота от батареи.");
                if topology.arch == "intel_hybrid" {
                    push_target(&mut targets, "cpu_min_c1_dc", 5, "Минимальная частота P-ядер от батареи.");
                }
                push_target(&mut targets, "cpu_max_dc", 75, "Продлевает автономность ноутбука.");
                push_target(&mut targets, "cpu_epp_c0_dc", 85, "Макс. экономия от батареи.");
                push_target(&mut targets, "cpu_epp_c1_dc", 80, "Экономный режим P-ядер от батареи.");
                push_target(&mut targets, "cpu_boost_mode_dc", 0, "Отключает буст от батареи для автономности.");
                push_target(&mut targets, "pcie_aspm_dc", 2, "Макс. экономия PCIe от батареи.");
                push_target(&mut targets, "usb_suspend_dc", 1, "Экономия USB от батареи.");
            }
            _ => {
                // Keep DC conservative even on gaming/esports laptop profiles so unplugging doesn't drain battery.
                push_target(&mut targets, "cpu_min_dc", 5, "Экономичный простой при работе от батареи.");
                if topology.arch == "intel_hybrid" {
                    push_target(&mut targets, "cpu_min_c1_dc", 5, "Экономичный простой P-ядер от батареи.");
                }
                push_target(&mut targets, "cpu_max_dc", 90, "Бережёт аккумулятор без розетки.");
                push_target(&mut targets, "cpu_epp_c0_dc", 60, "Умеренный отклик от батареи.");
                push_target(&mut targets, "cpu_epp_c1_dc", 50, "Умеренный отклик P-ядер от батареи.");
                push_target(&mut targets, "cpu_boost_mode_dc", 3, "Эффективный буст от батареи.");
                push_target(&mut targets, "pcie_aspm_dc", 1, "Умеренное энергосбережение PCIe от батареи.");
            }
        }
    }

    targets
}

fn compute_idle_behavior_ru(changes: &[PowerPlanSettingChange]) -> String {
    let min_ac = changes
        .iter()
        .find(|c| c.key == "cpu_min_ac" && c.supported)
        .map(|c| c.proposed_value);
    let epp_c1 = changes
        .iter()
        .find(|c| c.key == "cpu_epp_c1_ac" && c.supported)
        .map(|c| c.proposed_value);
    let epp_c0 = changes
        .iter()
        .find(|c| c.key == "cpu_epp_c0_ac" && c.supported)
        .map(|c| c.proposed_value);
    let epp_primary = epp_c1.or(epp_c0);

    if let Some(min) = min_ac {
        if min >= 80 {
            return format!("Простой: держит повышенную частоту (мин. {min}%).");
        }
    }

    if epp_c1 == Some(0) {
        return "Простой: при движении мыши и фоновой активности P-ядра быстро поднимают частоту (PERFEPP1 = 0%), а в полном простое уходят в сон за счёт IDLEDISABLE = 0.".to_string();
    }

    if epp_c0 == Some(0) {
        return "Простой: при движении мыши и фоновой активности CPU быстро поднимает частоту (EPP 0%), а в полном простое сбрасывает частоты и уходит в сон за счёт IDLEDISABLE = 0.".to_string();
    }

    match (min_ac, epp_primary) {
        (Some(min), Some(epp)) => {
            format!(
                "Простой: сбрасывает частоты (мин. {min}%), быстрый буст в нагрузке (EPP {epp}%)."
            )
        }
        (Some(min), None) => {
            format!("Простой: сбрасывает частоты до {min}% при отсутствии нагрузки.")
        }
        (None, Some(epp)) => {
            format!("Простой: штатный сброс частот Balanced, отклик EPP {epp}%.")
        }
        (None, None) => "Простой: штатный сброс частот от базы Balanced.".to_string(),
    }
}

pub fn propose_offline_power_plan(goal: PowerPlanGoal) -> Result<AiPowerPlanProposal, String> {
    let topology = get_cpu_topology()?;
    let snapshot = read_balanced_power_snapshot()?;
    let targets = build_arch_power_plan(&topology, goal);

    let mut warnings = Vec::new();
    if !snapshot.balanced_present {
        warnings.push(
            "Базовая схема Balanced не найдена в системе — клонирование пойдёт от текущей схемы."
                .to_string(),
        );
    }

    let mut changes = Vec::new();
    let mut unsupported_aliases = Vec::new();

    for target in targets {
        let Some(spec) = find_allowlist_spec_by_key(target.key) else {
            continue;
        };

        let mut proposed_val = target.value.clamp(spec.min_val, spec.max_val);
        if spec.alias == "IDLEDISABLE" && proposed_val != 0 {
            proposed_val = 0;
            warnings.push("Предохранитель удержал IDLEDISABLE = 0.".to_string());
        }

        let supported = snapshot.supported_guids.is_empty()
            || snapshot.supported_guids.contains(spec.setting_guid);
        if spec.alias == "PROCTHROTTLEMIN1" && !supported {
            continue;
        }
        let current_val = if supported {
            snapshot.current_values.get(spec.key).copied()
        } else {
            unsupported_aliases.push(spec.alias);
            None
        };

        let current_display = if !supported {
            "не поддерживается CPU".to_string()
        } else {
            current_val
                .map(|v| format_setting_value(spec.unit, v))
                .unwrap_or_else(|| "н/д".to_string())
        };

        changes.push(PowerPlanSettingChange {
            key: spec.key.to_string(),
            alias: spec.alias.to_string(),
            title_ru: resolve_setting_title_ru(spec, Some(&topology)),
            subgroup_guid: spec.subgroup_guid.to_string(),
            setting_guid: spec.setting_guid.to_string(),
            ac_or_dc: spec.ac_or_dc.to_string(),
            unit: spec.unit.to_string(),
            supported,
            current_value: current_val,
            current_display,
            proposed_value: proposed_val,
            proposed_display: format_setting_value(spec.unit, proposed_val),
            reason_ru: target.reason_ru.to_string(),
        });
    }

    if !unsupported_aliases.is_empty() {
        unsupported_aliases.sort_unstable();
        unsupported_aliases.dedup();
        warnings.push(format!(
            "Пропущены неподдерживаемые CPU ключи: {}",
            unsupported_aliases.join(", ")
        ));
    }

    let idle_behavior_ru = compute_idle_behavior_ru(&changes);
    let plan_name = format!("ForceOpti · {}", goal_label_ru(goal));
    let summary_ru = format!(
        "Офлайн-пресет для {} ({}).",
        topology.arch_label, topology.cpu_name
    );

    Ok(AiPowerPlanProposal {
        goal,
        plan_name,
        summary_ru,
        active_scheme_guid: snapshot.active_guid,
        source: "offline".to_string(),
        base_scheme_label: if snapshot.balanced_present {
            "Balanced".to_string()
        } else {
            "Current".to_string()
        },
        idle_behavior_ru,
        warnings,
        topology: Some(topology),
        changes,
    })
}

// --- AI Mode Parsing & Validation ---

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

#[cfg(test)]
pub fn parse_and_validate_ai_power_plan(
    raw_content: &str,
    goal: PowerPlanGoal,
    active_scheme_guid: &str,
    current_values: &HashMap<String, u32>,
) -> Result<AiPowerPlanProposal, String> {
    parse_and_validate_ai_power_plan_with_context(
        raw_content,
        goal,
        active_scheme_guid,
        current_values,
        None,
        None,
        true,
    )
}

pub fn parse_and_validate_ai_power_plan_with_context(
    raw_content: &str,
    goal: PowerPlanGoal,
    active_scheme_guid: &str,
    current_values: &HashMap<String, u32>,
    supported_guids: Option<&HashSet<String>>,
    topology: Option<&CpuTopology>,
    balanced_present: bool,
) -> Result<AiPowerPlanProposal, String> {
    let cleaned = strip_markdown_fences(raw_content);
    let parsed: RawPowerPlanJson = serde_json::from_str(&cleaned)
        .map_err(|err| format!("ИИ вернул невалидный JSON для схемы питания: {err}"))?;

    if parsed.changes.is_empty() {
        return Err("ИИ вернул пустой список изменений параметров питания.".to_string());
    }

    let mut validated_changes = Vec::new();
    let mut seen_keys = HashSet::new();
    let mut warnings = Vec::new();

    if !balanced_present {
        warnings.push(
            "Базовая схема Balanced не найдена в системе — клонирование пойдёт от текущей схемы."
                .to_string(),
        );
    }

    let is_dual_ccd_x3d = topology
        .map(|t| t.arch == "amd_x3d_dual_ccd")
        .unwrap_or(false);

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

        if is_dual_ccd_x3d && (spec.alias == "CPMINCORES" || spec.alias == "CPMINCORES1") {
            warnings.push(format!(
                "Предохранитель AMD X3D (2 CCD): параметр {} отклонён для сохранения парковки второго чиплета.",
                spec.alias
            ));
            continue;
        }

        let mut proposed_u32 = item.proposed_value as u32;
        if spec.alias == "IDLEDISABLE" && proposed_u32 != 0 {
            proposed_u32 = 0;
            warnings.push(
                "Предохранитель: IDLEDISABLE = 1 заменён на 0 для сохранения турбобуста и нормальных температур в простое."
                    .to_string(),
            );
        }

        let supported = supported_guids
            .map(|set| set.is_empty() || set.contains(spec.setting_guid))
            .unwrap_or(true);

        if !supported {
            warnings.push(format!(
                "Параметр {} не поддерживается текущим CPU и будет пропущен при применении.",
                spec.alias
            ));
        }

        let current_val = if supported {
            current_values.get(spec.key).copied()
        } else {
            None
        };
        let current_display = if !supported {
            "не поддерживается CPU".to_string()
        } else {
            current_val
                .map(|v| format_setting_value(spec.unit, v))
                .unwrap_or_else(|| "н/д".to_string())
        };
        let proposed_display = format_setting_value(spec.unit, proposed_u32);
        let reason = item.reason_ru.trim();

        validated_changes.push(PowerPlanSettingChange {
            key: spec.key.to_string(),
            alias: spec.alias.to_string(),
            title_ru: resolve_setting_title_ru(spec, topology),
            subgroup_guid: spec.subgroup_guid.to_string(),
            setting_guid: spec.setting_guid.to_string(),
            ac_or_dc: spec.ac_or_dc.to_string(),
            unit: spec.unit.to_string(),
            supported,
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

    if validated_changes.is_empty() {
        return Err("После проверки предохранителей в схеме не осталось допустимых параметров.".to_string());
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

    let idle_behavior_ru = compute_idle_behavior_ru(&validated_changes);

    Ok(AiPowerPlanProposal {
        goal,
        plan_name,
        summary_ru,
        active_scheme_guid: active_scheme_guid.to_string(),
        source: "ai".to_string(),
        base_scheme_label: if balanced_present {
            "Balanced".to_string()
        } else {
            "Current".to_string()
        },
        idle_behavior_ru,
        warnings,
        topology: topology.cloned(),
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

    let os_pe = query_os_pe_core_counts();
    let gpu_name = specs
        .gpus
        .first()
        .map(|g| g.name.as_str())
        .unwrap_or("Unknown GPU");
    let topology = classify_cpu_topology(
        &specs.cpu.name,
        specs.cpu.physical_cores,
        specs.cpu.logical_threads,
        &specs.device_type,
        gpu_name,
        os_pe,
    );

    let snapshot = tauri::async_runtime::spawn_blocking(read_balanced_power_snapshot)
        .await
        .map_err(|err| format!("Ошибка чтения параметров powercfg: {err}"))??;

    let allowlist_payload: Vec<serde_json::Value> = POWERCFG_ALLOWLIST
        .iter()
        .filter(|s| {
            snapshot.supported_guids.is_empty()
                || snapshot.supported_guids.contains(s.setting_guid)
        })
        .map(|s| {
            serde_json::json!({
                "key": s.key,
                "alias": s.alias,
                "title": resolve_setting_title_ru(s, Some(&topology)),
                "subgroup_guid": s.subgroup_guid,
                "setting_guid": s.setting_guid,
                "ac_or_dc": s.ac_or_dc,
                "min": s.min_val,
                "max": s.max_val,
                "current_balanced_value": snapshot.current_values.get(s.key).copied(),
                "description": s.description,
            })
        })
        .collect();

    let hw_summary = serde_json::json!({
        "cpu_topology": topology,
        "on_battery": specs.on_battery,
        "ram_gb": specs.ram.total_gb,
        "gpus": specs.gpus,
        "disks": specs.disks,
    });

    let system_prompt = "Ты инженер по электропитанию Windows. Тебе передана точная архитектура CPU (CpuTopology), железо пользователя и allowlist поддерживаемых параметров powercfg с текущими значениями чистой базы Balanced.\n\
ПРАВИЛА:\n\
1) База клонирования всегда чистый Balanced (не имитируй старый Ultimate Performance).\n\
2) ЗАПРЕЩЕНО выставлять IDLEDISABLE = 1 (всегда оставляй 0 или не трогай).\n\
3) На Intel Hybrid Class 0 = E-ядра, Class 1 (*1) = P-ядра. ЗАПРЕЩЕНО ставить PROCTHROTTLEMIN = 100% по умолчанию на гибридном Intel — используй PERFEPP1 = 0, быстрые пороги PERFINCTHRESHOLD1 / PERFINCTIME1 и SCHEDPOLICY / SHORTSCHEDPOLICY, оставляя PROCTHROTTLEMIN = 5% для сброса частот в простое.\n\
4) Для amd_x3d_dual_ccd ЗАПРЕЩЕНО менять CPMINCORES / CPMINCORES1 (чтобы не сломать парковку второго CCD).\n\
5) Для ноутбуков разделяй AC и DC.\n\
6) Верни СТРОГО валидный JSON-объект без markdown и PowerShell-кода, используя ТОЛЬКО GUID из переданного allowlist:\n\
{\"plan_name\": \"ForceOpti · ...\", \"summary_ru\": \"короткое резюме до 140 символов\", \"changes\": [{\"subgroup_guid\": \"...\", \"setting_guid\": \"...\", \"ac_or_dc\": \"ac\" | \"dc\", \"proposed_value\": 0, \"reason_ru\": \"почему именно это значение под данную архитектуру (до 90 символов)\"}]}.";

    let user_prompt = serde_json::json!({
        "goal": goal_label_ru(goal),
        "user_comment": comment.trim(),
        "base_scheme": "Balanced (381b4222-f694-41f0-9685-ff5bb260df2e)",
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

    parse_and_validate_ai_power_plan_with_context(
        content,
        goal,
        &snapshot.active_guid,
        &snapshot.current_values,
        Some(&snapshot.supported_guids),
        Some(&topology),
        snapshot.balanced_present,
    )
}

pub fn build_apply_power_plan_script(
    final_name: &str,
    changes: &[PowerPlanSettingChange],
) -> String {
    let mut script = format!(
        "$activeOut = (powercfg /getactivescheme 2>$null) -join ' '\n\
         $prevGuid = ''\n\
         if ($activeOut -match '([0-9a-fA-F]{{8}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{12}})') {{ $prevGuid = $Matches[1].ToLowerInvariant() }}\n\
         $listOut = (powercfg /list 2>$null) -join ' '\n\
         $baseGuid = '{balanced}'\n\
         if ($listOut -notmatch '{balanced}') {{\n\
             $baseGuid = 'SCHEME_CURRENT'\n\
             Write-Output 'FORCEOPTI_WARN=Схема Balanced (381b4222-f694-41f0-9685-ff5bb260df2e) не найдена, использована текущая активная схема.'\n\
         }}\n\
         $dupOut = (powercfg /duplicatescheme $baseGuid 2>&1) -join ' '\n\
         if ($LASTEXITCODE -ne 0 -or $dupOut -notmatch '([0-9a-fA-F]{{8}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{4}}-[0-9a-fA-F]{{12}})') {{ throw \"Не удалось клонировать схему питания: $dupOut\" }}\n\
         $newGuid = $Matches[1].ToLowerInvariant()\n",
        balanced = BALANCED_SCHEME_GUID,
    );

    script.push_str(&format!(
        "powercfg /changename $newGuid '{final_name}' 'Создано ForceOpti Power Plan' | Out-Null\n"
    ));

    for item in changes {
        if !item.supported {
            continue;
        }
        let Some(spec) =
            find_allowlist_spec(&item.subgroup_guid, &item.setting_guid, &item.ac_or_dc)
        else {
            continue;
        };
        let mut val = item.proposed_value.clamp(spec.min_val, spec.max_val);
        if spec.alias == "IDLEDISABLE" && val != 0 {
            val = 0;
        }
        let cmd_flag = if spec.ac_or_dc == "dc" {
            "/setdcvalueindex"
        } else {
            "/setacvalueindex"
        };
        script.push_str(&format!(
            "powercfg {cmd_flag} $newGuid {sub} {set} {val} 2>$null | Out-Null\n\
             if ($LASTEXITCODE -ne 0) {{ Write-Output 'FORCEOPTI_SKIP={alias}' }}\n",
            sub = spec.subgroup_guid,
            set = spec.setting_guid,
            alias = spec.alias,
        ));
    }

    script.push_str(
        "powercfg /setactive $newGuid | Out-Null\n\
         if ($LASTEXITCODE -ne 0) { throw \"Не удалось активировать схему $newGuid\" }\n\
         Write-Output \"FORCEOPTI_PLAN_GUID=$newGuid\"\n\
         Write-Output \"FORCEOPTI_PREV_GUID=$prevGuid\"\n",
    );

    script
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

    let script = build_apply_power_plan_script(&final_name, &proposal.changes);

    let res = powershell::run_powershell(&script);
    if !res.success {
        return res;
    }

    let mut created_guid = String::new();
    let mut detected_prev = base_guid;
    let mut warn_lines = Vec::new();
    let mut skipped_aliases = Vec::new();

    for line in res.stdout.lines() {
        let trimmed = line.trim();
        if let Some(g) = trimmed.strip_prefix("FORCEOPTI_PLAN_GUID=") {
            created_guid = g.trim().to_string();
        } else if let Some(g) = trimmed.strip_prefix("FORCEOPTI_PREV_GUID=") {
            if detected_prev.trim().is_empty() {
                detected_prev = g.trim().to_string();
            }
        } else if let Some(w) = trimmed.strip_prefix("FORCEOPTI_WARN=") {
            warn_lines.push(w.trim().to_string());
        } else if let Some(s) = trimmed.strip_prefix("FORCEOPTI_SKIP=") {
            skipped_aliases.push(s.trim().to_string());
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
        if let Err(err) = save_power_plan_state(&state) {
            warn_lines.push(format_power_plan_save_warning(&created_guid, &err));
        }
    }

    let mut out_msg = format!("Активирована схема '{final_name}' ({created_guid}) на базе Balanced.");
    if !skipped_aliases.is_empty() {
        out_msg.push_str(&format!(
            " Пропущены неподдерживаемые ключи: {}.",
            skipped_aliases.join(", ")
        ));
    }

    CommandResult {
        success: true,
        stdout: out_msg,
        stderr: warn_lines.join(" "),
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
        BALANCED_SCHEME_GUID.to_string()
    } else {
        state.previous_scheme_guid.clone()
    };

    let script = format!(
        "powercfg /setactive {target_restore} | Out-Null\n\
         if ($LASTEXITCODE -ne 0) {{ powercfg /setactive {BALANCED_SCHEME_GUID} | Out-Null }}\n\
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
    use std::collections::{HashMap, HashSet};

    use super::{
        build_apply_power_plan_script, build_arch_power_plan, classify_cpu_topology,
        compute_idle_behavior_ru, extract_guid, find_allowlist_spec_by_key,
        format_setting_value, goal_label_ru, parse_and_validate_ai_power_plan,
        parse_and_validate_ai_power_plan_with_context, parse_powercfg_qh_block,
        parse_powercfg_qh_subgroup, resolve_setting_title_ru, truncate_utf8_safe,
        BALANCED_SCHEME_GUID,
    };
    use crate::models::{PowerPlanGoal, PowerPlanSettingChange};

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
            BALANCED_SCHEME_GUID,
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
            BALANCED_SCHEME_GUID,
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
            BALANCED_SCHEME_GUID,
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
            BALANCED_SCHEME_GUID,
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
            BALANCED_SCHEME_GUID,
            &HashMap::new(),
        )
        .expect("valid proposal");
        assert_eq!(proposal.changes[0].current_value, None);
        assert_eq!(proposal.changes[0].current_display, "н/д");
    }

    #[test]
    fn classify_cpu_topology_variants() {
        let intel_hybrid = classify_cpu_topology(
            "14th Gen Intel(R) Core(TM) i5-14400F",
            10,
            16,
            "Desktop",
            "RTX 4070",
            None,
        );
        assert_eq!(intel_hybrid.vendor, "intel");
        assert_eq!(intel_hybrid.arch, "intel_hybrid");
        assert_eq!(intel_hybrid.p_cores, Some(6));
        assert_eq!(intel_hybrid.e_cores, Some(4));
        assert_eq!(intel_hybrid.arch_label, "Intel Hybrid · 6P + 4E");

        let x3d_single = classify_cpu_topology(
            "AMD Ryzen 7 7800X3D 8-Core Processor",
            8,
            16,
            "Desktop",
            "RTX 4080",
            None,
        );
        assert_eq!(x3d_single.arch, "amd_x3d_single_ccd");
        assert!(x3d_single.is_x3d);

        let x3d_dual_7950 = classify_cpu_topology(
            "AMD Ryzen 9 7950X3D 16-Core Processor",
            16,
            32,
            "Desktop",
            "RTX 4090",
            None,
        );
        assert_eq!(x3d_dual_7950.arch, "amd_x3d_dual_ccd");
        assert!(x3d_dual_7950.is_x3d);

        let x3d_dual_9950 = classify_cpu_topology(
            "AMD Ryzen 9 9950X3D 16-Core Processor",
            16,
            32,
            "Desktop",
            "RTX 5090",
            None,
        );
        assert_eq!(x3d_dual_9950.arch, "amd_x3d_dual_ccd");

        let intel_classic = classify_cpu_topology(
            "Intel(R) Core(TM) i5-10400F CPU @ 2.90GHz",
            6,
            12,
            "Desktop",
            "GTX 1660",
            None,
        );
        assert_eq!(intel_classic.arch, "intel_classic");

        let amd_ryzen = classify_cpu_topology(
            "AMD Ryzen 5 7600 6-Core Processor",
            6,
            12,
            "Desktop",
            "RX 7700 XT",
            None,
        );
        assert_eq!(amd_ryzen.arch, "amd_ryzen");
        assert!(!amd_ryzen.is_x3d);
    }

    #[test]
    fn guard_clamps_idle_disable_to_zero() {
        let raw = r#"{
  "plan_name": "ForceOpti · Esports",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "5d76a2ca-e8c0-402f-a133-2158492d58ad",
      "ac_or_dc": "ac",
      "proposed_value": 1,
      "reason_ru": "Disable idle"
    }
  ]
}"#;
        let proposal = parse_and_validate_ai_power_plan_with_context(
            raw,
            PowerPlanGoal::Esports,
            BALANCED_SCHEME_GUID,
            &HashMap::new(),
            None,
            None,
            true,
        )
        .expect("clamped proposal");
        assert_eq!(proposal.changes[0].proposed_value, 0);
        assert!(
            proposal.warnings.iter().any(|w| w.contains("IDLEDISABLE")),
            "expected warning for IDLEDISABLE"
        );
    }

    #[test]
    fn guard_blocks_cpmincores_for_amd_dual_ccd_x3d() {
        let dual_x3d = classify_cpu_topology(
            "AMD Ryzen 9 7950X3D",
            16,
            32,
            "Desktop",
            "RTX 4090",
            None,
        );
        let raw = r#"{
  "plan_name": "ForceOpti · Esports",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "0cc5b647-c1df-4637-891a-dec35c318583",
      "ac_or_dc": "ac",
      "proposed_value": 100,
      "reason_ru": "Unpark all"
    },
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "36687f9e-e3a5-4dbf-b1dc-15eb381c6863",
      "ac_or_dc": "ac",
      "proposed_value": 0,
      "reason_ru": "EPP 0"
    }
  ]
}"#;
        let proposal = parse_and_validate_ai_power_plan_with_context(
            raw,
            PowerPlanGoal::Esports,
            BALANCED_SCHEME_GUID,
            &HashMap::new(),
            None,
            Some(&dual_x3d),
            true,
        )
        .expect("proposal must drop CPMINCORES and keep PERFEPP");
        assert_eq!(proposal.changes.len(), 1);
        assert_eq!(proposal.changes[0].alias, "PERFEPP");
        assert!(
            proposal.warnings.iter().any(|w| w.contains("CPMINCORES")),
            "expected dual-CCD warning"
        );
    }

    #[test]
    fn apply_script_clones_from_clean_balanced_guid() {
        let script = build_apply_power_plan_script("ForceOpti · Esports", &[]);
        assert!(
            script.contains(BALANCED_SCHEME_GUID),
            "script must clone from clean Balanced GUID"
        );
        assert!(
            script.contains("powercfg /duplicatescheme $baseGuid"),
            "script must duplicate $baseGuid"
        );
    }

    #[test]
    fn validator_marks_unsupported_setting_without_failing() {
        let mut supported = HashSet::new();
        supported.insert("893dee8e-2bef-41e0-89c6-b55d0929964c".to_string());
        let raw = r#"{
  "plan_name": "ForceOpti · Esports",
  "summary_ru": "Test",
  "changes": [
    {
      "subgroup_guid": "54533251-82be-4824-96c1-47b60b740d00",
      "setting_guid": "7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5",
      "ac_or_dc": "ac",
      "proposed_value": 0,
      "reason_ru": "Hetero"
    }
  ]
}"#;
        let proposal = parse_and_validate_ai_power_plan_with_context(
            raw,
            PowerPlanGoal::Esports,
            BALANCED_SCHEME_GUID,
            &HashMap::new(),
            Some(&supported),
            None,
            true,
        )
        .expect("unsupported key must not fail validation");
        assert!(!proposal.changes[0].supported);
        assert_eq!(proposal.changes[0].current_display, "не поддерживается CPU");
    }

    #[test]
    fn offline_esports_intel_hybrid_sets_low_epp_without_pinning_min_throttle() {
        let intel_hybrid = classify_cpu_topology(
            "Intel(R) Core(TM) i5-14400F",
            10,
            16,
            "Desktop",
            "RTX 4070",
            Some((6, 4)),
        );
        let targets = build_arch_power_plan(&intel_hybrid, PowerPlanGoal::Esports);
        let epp_p = targets.iter().find(|t| t.key == "cpu_epp_c1_ac").unwrap();
        let min_ac = targets.iter().find(|t| t.key == "cpu_min_ac").unwrap();
        let idle = targets.iter().find(|t| t.key == "cpu_idle_disable_ac").unwrap();
        assert_eq!(epp_p.value, 0);
        assert!(min_ac.value <= 10);
        assert_eq!(idle.value, 0);
    }

    #[test]
    fn extract_guid_and_subgroup_parse_russian_line_no_utf8_panic() {
        let line = "    GUID настройки питания: 06cadf0e-64ed-448a-8927-ce7bf90eb35d  (Порог увеличения производительности)";
        assert_eq!(&line.as_bytes()[36..38], "н".as_bytes());
        assert_eq!(
            extract_guid(line),
            Some("06cadf0e-64ed-448a-8927-ce7bf90eb35d".to_string())
        );

        let subgroup = format!(
            "{line}\n\
             Минимальная возможная настройка: 0x00000000\n\
             Максимальная возможная настройка: 0x00000064\n\
             Текущий индекс настройки питания от сети: 0x00000032\n\
             Текущий индекс настройки питания от батарей: 0x00000046\n"
        );
        let parsed = parse_powercfg_qh_subgroup(&subgroup);
        assert_eq!(
            parsed.get("06cadf0e-64ed-448a-8927-ce7bf90eb35d"),
            Some(&(Some(50), Some(70)))
        );
    }

    #[test]
    fn truncate_utf8_safe_handles_cyrillic_boundary_36_38_and_short_strings() {
        let line = "    GUID настройки питания: 06cadf0e-64ed-448a-8927-ce7bf90eb35d";
        assert_eq!(&line.as_bytes()[36..38], "н".as_bytes());

        // max_bytes = 40 -> limit = 37, which lands inside 'н' (36..38)
        let trunc_40 = truncate_utf8_safe(line, 40);
        assert!(trunc_40.len() <= 40);
        assert!(trunc_40.ends_with("..."));
        assert!(std::str::from_utf8(trunc_40.as_bytes()).is_ok());

        // max_bytes = 37 -> limit = 34
        let trunc_37 = truncate_utf8_safe(line, 37);
        assert!(trunc_37.len() <= 37);
        assert!(trunc_37.ends_with("..."));

        // Short and exact-length strings
        assert_eq!(truncate_utf8_safe("привет", 12), "привет");
        assert_eq!(truncate_utf8_safe("привет", 20), "привет");

        // Tiny max_bytes <= 3
        assert_eq!(truncate_utf8_safe("привет", 0), "");
        assert_eq!(truncate_utf8_safe("привет", 1), "");
        assert_eq!(truncate_utf8_safe("привет", 2), "п");
        assert_eq!(truncate_utf8_safe("abcde", 3), "abc");
    }

    #[test]
    fn offline_esports_plan_generation_intel_hybrid_and_amd_x3d_no_panic() {
        let topologies = [
            classify_cpu_topology(
                "Intel(R) Core(TM) i5-14400F",
                10,
                16,
                "Desktop",
                "RTX 4070",
                Some((6, 4)),
            ),
            classify_cpu_topology(
                "AMD Ryzen 7 7800X3D 8-Core Processor",
                8,
                16,
                "Desktop",
                "RTX 4080",
                None,
            ),
            classify_cpu_topology(
                "AMD Ryzen 9 7950X3D 16-Core Processor",
                16,
                32,
                "Desktop",
                "RTX 4090",
                None,
            ),
        ];

        for topology in &topologies {
            let targets = build_arch_power_plan(topology, PowerPlanGoal::Esports);
            assert!(!targets.is_empty());

            let changes: Vec<PowerPlanSettingChange> = targets
                .into_iter()
                .filter_map(|target| {
                    let spec = find_allowlist_spec_by_key(target.key)?;
                    let proposed = target.value.clamp(spec.min_val, spec.max_val);
                    Some(PowerPlanSettingChange {
                        key: spec.key.to_string(),
                        alias: spec.alias.to_string(),
                        title_ru: spec.title_ru.to_string(),
                        subgroup_guid: spec.subgroup_guid.to_string(),
                        setting_guid: spec.setting_guid.to_string(),
                        ac_or_dc: spec.ac_or_dc.to_string(),
                        unit: spec.unit.to_string(),
                        supported: true,
                        current_value: Some(50),
                        current_display: format_setting_value(spec.unit, 50),
                        proposed_value: proposed,
                        proposed_display: format_setting_value(spec.unit, proposed),
                        reason_ru: target.reason_ru.to_string(),
                    })
                })
                .collect();

            assert!(!changes.is_empty());
            for ch in &changes {
                assert!(!ch.title_ru.is_empty());
                assert!(!ch.reason_ru.is_empty());
            }

            let plan_name = format!("ForceOpti · {}", goal_label_ru(PowerPlanGoal::Esports));
            assert_eq!(plan_name, "ForceOpti · Esports / Low Latency");

            let idle_ru = compute_idle_behavior_ru(&changes);
            assert!(idle_ru.starts_with("Простой:"));
        }
    }

    #[test]
    fn procthrottlemin1_in_allowlist_and_intel_hybrid_class0_e_core_labels() {
        let spec_c1 = find_allowlist_spec_by_key("cpu_min_c1_ac")
            .expect("cpu_min_c1_ac must exist in allowlist");
        assert_eq!(spec_c1.alias, "PROCTHROTTLEMIN1");
        assert_eq!(spec_c1.setting_guid, "893dee8e-2bef-41e0-89c6-b55d0929964d");

        let intel_hybrid = classify_cpu_topology(
            "14th Gen Intel(R) Core(TM) i5-14400F",
            10,
            16,
            "Desktop",
            "RTX 4070",
            Some((6, 4)),
        );
        let amd_ryzen = classify_cpu_topology(
            "AMD Ryzen 7 7800X3D 8-Core Processor",
            8,
            16,
            "Desktop",
            "RTX 4080",
            None,
        );

        let epp_c0 = find_allowlist_spec_by_key("cpu_epp_c0_ac").unwrap();
        let min_c0 = find_allowlist_spec_by_key("cpu_min_ac").unwrap();

        assert!(
            resolve_setting_title_ru(epp_c0, Some(&intel_hybrid)).contains("Class 0 E-ядра"),
            "intel_hybrid Class 0 label must clarify E-ядра"
        );
        assert!(
            resolve_setting_title_ru(min_c0, Some(&intel_hybrid)).contains("Class 0 E-ядра"),
            "intel_hybrid PROCTHROTTLEMIN label must clarify Class 0 E-ядра"
        );
        assert!(
            !resolve_setting_title_ru(epp_c0, Some(&amd_ryzen)).contains("E-ядра"),
            "non-hybrid CPU should not be labeled E-ядра"
        );

        let targets = build_arch_power_plan(&intel_hybrid, PowerPlanGoal::Esports);
        assert!(
            targets.iter().any(|t| t.key == "cpu_min_c1_ac" && t.value == 5),
            "intel_hybrid Esports must include PROCTHROTTLEMIN1 = 5%"
        );

        let changes: Vec<PowerPlanSettingChange> = targets
            .into_iter()
            .filter_map(|target| {
                let spec = find_allowlist_spec_by_key(target.key)?;
                Some(PowerPlanSettingChange {
                    key: spec.key.to_string(),
                    alias: spec.alias.to_string(),
                    title_ru: resolve_setting_title_ru(spec, Some(&intel_hybrid)),
                    subgroup_guid: spec.subgroup_guid.to_string(),
                    setting_guid: spec.setting_guid.to_string(),
                    ac_or_dc: spec.ac_or_dc.to_string(),
                    unit: spec.unit.to_string(),
                    supported: true,
                    current_value: Some(5),
                    current_display: "5%".to_string(),
                    proposed_value: target.value,
                    proposed_display: format_setting_value(spec.unit, target.value),
                    reason_ru: target.reason_ru.to_string(),
                })
            })
            .collect();

        let idle_ru = compute_idle_behavior_ru(&changes);
        assert!(
            idle_ru.contains("движении мыши") && idle_ru.contains("IDLEDISABLE = 0"),
            "idle_behavior_ru for Esports with PERFEPP1=0% must explain mouse/background boost and IDLEDISABLE=0, got: {idle_ru}"
        );
    }

    #[test]
    fn power_plan_state_saves_atomically_and_warning_contains_guid() {
        use super::{format_power_plan_save_warning, save_power_plan_state_to};
        use crate::models::PowerPlanState;
        use std::fs;

        let dir = std::env::temp_dir().join(format!(
            "forceopti_power_plan_state_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("power_plan_state.json");

        let st = PowerPlanState {
            previous_scheme_guid: BALANCED_SCHEME_GUID.to_string(),
            created_scheme_guid: "11111111-2222-3333-4444-555555555555".to_string(),
            plan_name: "ForceOpti · Esports".to_string(),
            created_at: "2026-12-29T22:30:00Z".to_string(),
        };
        save_power_plan_state_to(&path, &st).expect("atomic save power plan state");
        let raw = fs::read_to_string(&path).unwrap();
        let parsed: PowerPlanState = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.created_scheme_guid, st.created_scheme_guid);

        let warn = format_power_plan_save_warning(&st.created_scheme_guid, "access denied");
        assert!(warn.contains(&st.created_scheme_guid));
        assert!(!warn.contains('!'));

        let _ = fs::remove_dir_all(&dir);
    }
}
