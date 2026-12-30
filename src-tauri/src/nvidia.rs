use std::collections::HashMap;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::baseline::{
    app_data_dir, load_json_checked, utc_now_iso, write_atomic, JsonLoadOutcome,
};
use crate::models::{
    NvidiaActionResult, NvidiaAppPowerActionResult, NvidiaAppPowerMode, NvidiaSettingItem,
    NvidiaSettingOption, NvidiaStatus,
};

#[cfg(windows)]
static NVAPI_LOCK: Mutex<()> = Mutex::new(());

pub const DRS_SHADER_CACHE_SIZE: u32 = 0x00AC_8497;
pub const DRS_POWER_MANAGEMENT: u32 = 0x1057_EB71;
pub const DRS_PRERENDER_LIMIT: u32 = 0x007B_A09E;
pub const DRS_TEX_FILTER_QUALITY: u32 = 0x00CE_2691;
pub const DRS_THREADED_OPT: u32 = 0x20C1_221E;

pub const SHADER_CACHE_10GB: u32 = 0x0000_2800;
pub const SHADER_CACHE_UNLIMITED: u32 = 0xFFFF_FFFF;

pub const POWER_MGMT_PREFER_MAX: u32 = 0x0000_0001;
pub const POWER_MGMT_NORMAL: u32 = 0x0000_0005;

pub const PRERENDER_OFF: u32 = 0x0000_0000;
pub const PRERENDER_ON: u32 = 0x0000_0001;

pub const TEX_QUALITY_DEFAULT: u32 = 0x0000_0000;
pub const TEX_QUALITY_PERFORMANCE: u32 = 0x0000_000A;
pub const TEX_QUALITY_HIGH_PERFORMANCE: u32 = 0x0000_0014;

pub const THREADED_OPT_AUTO: u32 = 0x0000_0000;
pub const THREADED_OPT_ON: u32 = 0x0000_0001;
pub const THREADED_OPT_OFF: u32 = 0x0000_0002;

const ALL_TRACKED_DRS_IDS: &[u32] = &[
    DRS_SHADER_CACHE_SIZE,
    DRS_POWER_MANAGEMENT,
    DRS_PRERENDER_LIMIT,
    DRS_TEX_FILTER_QUALITY,
    DRS_THREADED_OPT,
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaAppBaselineEntry {
    pub profile_existed: bool,
    pub power_management: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NvidiaBaseline {
    pub created_at: String,
    pub driver_version: Option<String>,
    pub raw_settings: HashMap<String, Option<u32>>,
    #[serde(default)]
    pub app_profiles: HashMap<String, NvidiaAppBaselineEntry>,
}

pub fn encode_utf16_fixed(input: &str) -> [u16; 2048] {
    let mut buf = [0u16; 2048];
    for (idx, unit) in input.encode_utf16().take(2047).enumerate() {
        buf[idx] = unit;
    }
    buf
}

pub fn decode_utf16_fixed(buf: &[u16]) -> String {
    let end = buf.iter().position(|&ch| ch == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end]).trim().to_string()
}

pub fn sanitize_exe_name(raw: &str) -> Result<String, String> {
    let cleaned: String = raw.chars().filter(|c| !c.is_control()).collect();
    let mut trimmed = cleaned.trim();
    loop {
        if let Some(inner) = trimmed.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
            trimmed = inner.trim();
        } else if let Some(inner) = trimmed.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
            trimmed = inner.trim();
        } else {
            break;
        }
    }

    if trimmed.is_empty() || trimmed.ends_with('\\') || trimmed.ends_with('/') {
        return Err("Укажите имя исполняемого файла игры (например, cs2.exe).".to_string());
    }

    let extracted = if trimmed.contains('\\') || trimmed.contains('/') {
        let normalized = trimmed.replace('/', "\\");
        std::path::Path::new(&normalized)
            .file_name()
            .and_then(|s| s.to_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string()
    } else {
        trimmed.to_string()
    };

    if extracted.is_empty() {
        return Err("Укажите имя исполняемого файла игры (например, cs2.exe).".to_string());
    }
    Ok(extracted)
}

pub fn decode_app_power_mode(override_dword: Option<u32>) -> (String, String) {
    match override_dword {
        None => ("inherited".to_string(), "Как в глобальных".to_string()),
        Some(0) | Some(POWER_MGMT_NORMAL) => ("normal".to_string(), "Normal".to_string()),
        Some(POWER_MGMT_PREFER_MAX) => (
            "prefer_max".to_string(),
            "Prefer Maximum Performance".to_string(),
        ),
        Some(other) => ("custom".to_string(), format!("Custom (0x{other:08X})")),
    }
}

pub fn encode_app_power_mode(mode: &str) -> Result<Option<u32>, String> {
    match mode.trim() {
        "inherited" => Ok(None),
        "normal" => Ok(Some(POWER_MGMT_NORMAL)),
        "prefer_max" => Ok(Some(POWER_MGMT_PREFER_MAX)),
        other => Err(format!(
            "Недопустимый режим Power Management для игры: '{other}'"
        )),
    }
}

pub fn unavailable_app_power_mode(exe_name: &str, message: &str) -> NvidiaAppPowerMode {
    NvidiaAppPowerMode {
        exe_name: exe_name.to_string(),
        profile_found: false,
        profile_name: None,
        mode: "inherited".to_string(),
        mode_label: "Как в глобальных".to_string(),
        raw_dword: None,
        inherited_dword: None,
        available: false,
        status_message: message.to_string(),
    }
}

pub fn drs_key(id: u32) -> String {
    format!("0x{id:08X}")
}

fn nvidia_baseline_path() -> PathBuf {
    app_data_dir().join("nvidia_baseline.json")
}

#[cfg(test)]
pub fn parse_nvidia_baseline(raw: &str) -> Option<NvidiaBaseline> {
    serde_json::from_str::<NvidiaBaseline>(raw).ok()
}

pub fn serialize_nvidia_baseline(baseline: &NvidiaBaseline) -> Result<String, String> {
    serde_json::to_string_pretty(baseline)
        .map_err(|err| format!("Не удалось сериализовать nvidia_baseline.json: {err}"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppProfileRestoreAction {
    DeleteCreatedProfile,
    SetPowerManagement(u32),
    DeletePowerManagementOverride,
}

pub fn plan_app_profile_restore(entry: &NvidiaAppBaselineEntry) -> AppProfileRestoreAction {
    if !entry.profile_existed {
        AppProfileRestoreAction::DeleteCreatedProfile
    } else if let Some(val) = entry.power_management {
        AppProfileRestoreAction::SetPowerManagement(val)
    } else {
        AppProfileRestoreAction::DeletePowerManagementOverride
    }
}

fn format_corrupt_nvidia_baseline_error(backup_path: Option<&Path>, error: &str) -> String {
    match backup_path {
        Some(backup) => format!(
            "Файл nvidia_baseline.json повреждён ({error}). Копия сохранена в {}. Настройки драйвера не сброшены и снимок не перезаписан.",
            backup.display()
        ),
        None => format!(
            "Файл nvidia_baseline.json повреждён ({error}). Настройки драйвера не сброшены и снимок не перезаписан."
        ),
    }
}

pub fn load_nvidia_baseline_checked_from(path: &Path) -> JsonLoadOutcome<NvidiaBaseline> {
    load_json_checked(path)
}

pub fn load_nvidia_baseline_checked() -> JsonLoadOutcome<NvidiaBaseline> {
    load_nvidia_baseline_checked_from(&nvidia_baseline_path())
}

pub fn load_nvidia_baseline() -> Option<NvidiaBaseline> {
    match load_nvidia_baseline_checked() {
        JsonLoadOutcome::Loaded(baseline) => Some(baseline),
        _ => None,
    }
}

pub fn evaluate_nvidia_baseline_for_restore(path: &Path) -> Result<Option<NvidiaBaseline>, String> {
    match load_nvidia_baseline_checked_from(path) {
        JsonLoadOutcome::Loaded(base) => Ok(Some(base)),
        JsonLoadOutcome::NotFound => Ok(None),
        JsonLoadOutcome::Corrupted { backup_path, error } => Err(
            format_corrupt_nvidia_baseline_error(backup_path.as_deref(), &error),
        ),
        JsonLoadOutcome::IoError(err) => Err(format!(
            "Не удалось прочитать nvidia_baseline.json: {err}. Сброс к значениям по умолчанию отменён."
        )),
    }
}

pub fn save_nvidia_baseline_to(path: &Path, baseline: &NvidiaBaseline) -> Result<(), String> {
    let json = serialize_nvidia_baseline(baseline)?;
    write_atomic(path, &json)
        .map_err(|err| format!("Не удалось сохранить nvidia_baseline.json: {err}"))
}

fn save_nvidia_baseline(baseline: &NvidiaBaseline) -> Result<(), String> {
    save_nvidia_baseline_to(&nvidia_baseline_path(), baseline)
}

pub fn unavailable_status(message: &str) -> NvidiaStatus {
    let baseline = load_nvidia_baseline();
    NvidiaStatus {
        available: false,
        driver_version: None,
        driver_branch: None,
        status_message: message.to_string(),
        has_baseline: baseline.is_some(),
        baseline_created_at: baseline.map(|b| b.created_at),
        settings: Vec::new(),
    }
}

// --- Pure Value Mappers (DWORD <-> UI enum) ---

pub fn decode_shader_cache(raw: Option<u32>) -> (String, String) {
    match raw {
        None | Some(0xFFFF_FFFE) => ("driver_default".to_string(), "Driver Default".to_string()),
        Some(SHADER_CACHE_10GB) => ("10gb".to_string(), "10 GB".to_string()),
        Some(SHADER_CACHE_UNLIMITED) => ("unlimited".to_string(), "Unlimited".to_string()),
        Some(0) => ("custom".to_string(), "Отключён (0 MB)".to_string()),
        Some(mb) => {
            let label = if mb >= 1024 && mb % 1024 == 0 {
                format!("Custom ({} GB)", mb / 1024)
            } else {
                format!("Custom ({mb} MB)")
            };
            ("custom".to_string(), label)
        }
    }
}

pub fn encode_shader_cache(value: &str) -> Result<Option<u32>, String> {
    match value.trim() {
        "driver_default" => Ok(None),
        "10gb" => Ok(Some(SHADER_CACHE_10GB)),
        "unlimited" => Ok(Some(SHADER_CACHE_UNLIMITED)),
        other => Err(format!("Недопустимое значение Shader Cache Size: '{other}'")),
    }
}

pub fn decode_power_management(raw: Option<u32>) -> (String, String) {
    match raw {
        None | Some(0) | Some(POWER_MGMT_NORMAL) => ("normal".to_string(), "Normal".to_string()),
        Some(POWER_MGMT_PREFER_MAX) => (
            "prefer_max".to_string(),
            "Prefer Maximum Performance".to_string(),
        ),
        Some(other) => ("custom".to_string(), format!("Custom (0x{other:08X})")),
    }
}

pub fn encode_power_management(value: &str) -> Result<u32, String> {
    match value.trim() {
        "normal" => Ok(POWER_MGMT_NORMAL),
        "prefer_max" => Ok(POWER_MGMT_PREFER_MAX),
        other => Err(format!("Недопустимое значение Power Management: '{other}'")),
    }
}

pub fn decode_low_latency(raw: Option<u32>) -> (String, String) {
    match raw {
        None | Some(PRERENDER_OFF) => ("off".to_string(), "Off".to_string()),
        Some(PRERENDER_ON) => ("on".to_string(), "On".to_string()),
        Some(other) => ("custom".to_string(), format!("Custom ({other})")),
    }
}

pub fn encode_low_latency(value: &str) -> Result<u32, String> {
    match value.trim() {
        "off" => Ok(PRERENDER_OFF),
        "on" => Ok(PRERENDER_ON),
        other => Err(format!("Недопустимое значение Low Latency Mode: '{other}'")),
    }
}

pub fn decode_texture_quality(raw: Option<u32>) -> (String, String) {
    match raw {
        None | Some(TEX_QUALITY_DEFAULT) => ("quality".to_string(), "Quality".to_string()),
        Some(TEX_QUALITY_PERFORMANCE) => ("performance".to_string(), "Performance".to_string()),
        Some(TEX_QUALITY_HIGH_PERFORMANCE) => {
            ("high_performance".to_string(), "High Performance".to_string())
        }
        Some(0xFFFF_FFF6) => ("custom".to_string(), "High Quality".to_string()),
        Some(other) => ("custom".to_string(), format!("Custom (0x{other:08X})")),
    }
}

pub fn encode_texture_quality(value: &str) -> Result<u32, String> {
    match value.trim() {
        "quality" => Ok(TEX_QUALITY_DEFAULT),
        "performance" => Ok(TEX_QUALITY_PERFORMANCE),
        "high_performance" => Ok(TEX_QUALITY_HIGH_PERFORMANCE),
        other => Err(format!(
            "Недопустимое значение Texture Filtering Quality: '{other}'"
        )),
    }
}

pub fn decode_threaded_opt(raw: Option<u32>) -> (String, String) {
    match raw {
        None | Some(THREADED_OPT_AUTO) => ("auto".to_string(), "Auto".to_string()),
        Some(THREADED_OPT_ON) => ("on".to_string(), "On".to_string()),
        Some(THREADED_OPT_OFF) => ("off".to_string(), "Off".to_string()),
        Some(other) => ("custom".to_string(), format!("Custom (0x{other:08X})")),
    }
}

pub fn encode_threaded_opt(value: &str) -> Result<u32, String> {
    match value.trim() {
        "auto" => Ok(THREADED_OPT_AUTO),
        "on" => Ok(THREADED_OPT_ON),
        "off" => Ok(THREADED_OPT_OFF),
        other => Err(format!(
            "Недопустимое значение Threaded Optimization: '{other}'"
        )),
    }
}

fn build_settings_items(raw_map: &HashMap<u32, Option<u32>>) -> Vec<NvidiaSettingItem> {
    let sc_raw = raw_map.get(&DRS_SHADER_CACHE_SIZE).copied().flatten();
    let (sc_val, sc_label) = decode_shader_cache(sc_raw);

    let pm_raw = raw_map.get(&DRS_POWER_MANAGEMENT).copied().flatten();
    let (pm_val, pm_label) = decode_power_management(pm_raw);

    let ll_raw = raw_map.get(&DRS_PRERENDER_LIMIT).copied().flatten();
    let (ll_val, ll_label) = decode_low_latency(ll_raw);

    let tf_raw = raw_map.get(&DRS_TEX_FILTER_QUALITY).copied().flatten();
    let (tf_val, tf_label) = decode_texture_quality(tf_raw);

    let to_raw = raw_map.get(&DRS_THREADED_OPT).copied().flatten();
    let (to_val, to_label) = decode_threaded_opt(to_raw);

    vec![
        NvidiaSettingItem {
            id: "shader_cache_size".to_string(),
            title: "Shader Cache Size".to_string(),
            drs_id_hex: drs_key(DRS_SHADER_CACHE_SIZE),
            current_value: sc_val,
            current_label: sc_label,
            raw_dword: sc_raw,
            hint_ru: "Увеличенный кэш (10 GB или Unlimited) снижает риск статтеров от повторной компиляции шейдеров в играх."
                .to_string(),
            options: vec![
                NvidiaSettingOption {
                    value: "driver_default".to_string(),
                    label: "Driver Default".to_string(),
                },
                NvidiaSettingOption {
                    value: "10gb".to_string(),
                    label: "10 GB".to_string(),
                },
                NvidiaSettingOption {
                    value: "unlimited".to_string(),
                    label: "Unlimited".to_string(),
                },
            ],
        },
        NvidiaSettingItem {
            id: "power_management".to_string(),
            title: "Power Management Mode".to_string(),
            drs_id_hex: drs_key(DRS_POWER_MANAGEMENT),
            current_value: pm_val,
            current_label: pm_label,
            raw_dword: pm_raw,
            hint_ru: "Режим Prefer Maximum Performance удерживает повышенные частоты и потребление GPU на рабочем столе; игровой пресет оставляет Normal."
                .to_string(),
            options: vec![
                NvidiaSettingOption {
                    value: "normal".to_string(),
                    label: "Normal".to_string(),
                },
                NvidiaSettingOption {
                    value: "prefer_max".to_string(),
                    label: "Prefer Max Performance".to_string(),
                },
            ],
        },
        NvidiaSettingItem {
            id: "low_latency_mode".to_string(),
            title: "Low Latency Mode".to_string(),
            drs_id_hex: drs_key(DRS_PRERENDER_LIMIT),
            current_value: ll_val,
            current_label: ll_label,
            raw_dword: ll_raw,
            hint_ru: "Ограничивает очередь предварительно подготовленных кадров CPU (Off = приложение, On = 1 кадр). Не влияет на игры, где уже включён NVIDIA Reflex."
                .to_string(),
            options: vec![
                NvidiaSettingOption {
                    value: "off".to_string(),
                    label: "Off".to_string(),
                },
                NvidiaSettingOption {
                    value: "on".to_string(),
                    label: "On".to_string(),
                },
            ],
        },
        NvidiaSettingItem {
            id: "texture_filtering_quality".to_string(),
            title: "Texture Filtering - Quality".to_string(),
            drs_id_hex: drs_key(DRS_TEX_FILTER_QUALITY),
            current_value: tf_val,
            current_label: tf_label,
            raw_dword: tf_raw,
            hint_ru: "High Performance включает оптимизации трилинейной и анизотропной фильтрации для максимального FPS без заметной потери чёткости."
                .to_string(),
            options: vec![
                NvidiaSettingOption {
                    value: "quality".to_string(),
                    label: "Quality".to_string(),
                },
                NvidiaSettingOption {
                    value: "performance".to_string(),
                    label: "Performance".to_string(),
                },
                NvidiaSettingOption {
                    value: "high_performance".to_string(),
                    label: "High Performance".to_string(),
                },
            ],
        },
        NvidiaSettingItem {
            id: "threaded_optimization".to_string(),
            title: "Threaded Optimization".to_string(),
            drs_id_hex: drs_key(DRS_THREADED_OPT),
            current_value: to_val,
            current_label: to_label,
            raw_dword: to_raw,
            hint_ru: "Управление многопоточной обработкой драйвера (особенно актуально для OpenGL); Auto обычно оптимально для большинства игр."
                .to_string(),
            options: vec![
                NvidiaSettingOption {
                    value: "auto".to_string(),
                    label: "Auto".to_string(),
                },
                NvidiaSettingOption {
                    value: "on".to_string(),
                    label: "On".to_string(),
                },
                NvidiaSettingOption {
                    value: "off".to_string(),
                    label: "Off".to_string(),
                },
            ],
        },
    ]
}

// --- Windows NVAPI Dynamic FFI ---

#[cfg(windows)]
mod ffi {
    use std::collections::HashMap;
    use std::ffi::{c_char, c_void, CStr, OsStr};
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;

    pub const NVAPI_OK: i32 = 0;
    pub const NVAPI_SETTING_NOT_FOUND: i32 = -160;
    pub const NVAPI_PROFILE_NOT_FOUND: i32 = -163;
    pub const NVAPI_EXECUTABLE_NOT_FOUND: i32 = -166;
    pub const NVAPI_CURRENT_PROFILE_LOCATION: u32 = 0;
    pub const NVAPI_UNICODE_STRING_MAX: usize = 2048;
    pub const NVAPI_BINARY_DATA_MAX: usize = 4096;

    const ID_INITIALIZE: u32 = 0x0150_E828;
    const ID_UNLOAD: u32 = 0xD22B_DD7E;
    const ID_SYS_GET_DRIVER_AND_BRANCH_VERSION: u32 = 0x2926_AAAD;
    const ID_DRS_CREATE_SESSION: u32 = 0x0694_D52E;
    const ID_DRS_DESTROY_SESSION: u32 = 0xDAD9_CFF8;
    const ID_DRS_LOAD_SETTINGS: u32 = 0x375D_BD6B;
    const ID_DRS_SAVE_SETTINGS: u32 = 0xFCBC_7E14;
    const ID_DRS_GET_BASE_PROFILE: u32 = 0xDA84_66A0;
    const ID_DRS_CREATE_PROFILE: u32 = 0xCC17_6068;
    const ID_DRS_DELETE_PROFILE: u32 = 0x1709_3206;
    const ID_DRS_GET_PROFILE_INFO: u32 = 0x61CD_6FD6;
    const ID_DRS_FIND_APPLICATION_BY_NAME: u32 = 0xEEE5_66B2;
    const ID_DRS_CREATE_APPLICATION: u32 = 0x4347_A9DE;
    const ID_DRS_GET_SETTING: u32 = 0x73BF_8338;
    const ID_DRS_SET_SETTING: u32 = 0x577D_D202;
    const ID_DRS_DELETE_PROFILE_SETTING: u32 = 0xE4A2_6362;
    const ID_DRS_RESTORE_PROFILE_DEFAULT_SETTING: u32 = 0x53F0_381E;

    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const c_char) -> *mut c_void;
        fn FreeLibrary(h_lib_module: *mut c_void) -> i32;
    }

    #[repr(C)]
    pub struct OpenFileNameW {
        pub l_struct_size: u32,
        pub hwnd_owner: *mut c_void,
        pub h_instance: *mut c_void,
        pub lpstr_filter: *const u16,
        pub lpstr_custom_filter: *mut u16,
        pub n_max_custom_filter: u32,
        pub n_filter_index: u32,
        pub lpstr_file: *mut u16,
        pub n_max_file: u32,
        pub lpstr_file_title: *mut u16,
        pub n_max_file_title: u32,
        pub lpstr_initial_dir: *const u16,
        pub lpstr_title: *const u16,
        pub flags: u32,
        pub n_file_offset: u16,
        pub n_file_extension: u16,
        pub lpstr_def_ext: *const u16,
        pub l_cust_data: isize,
        pub lpfn_hook: *const c_void,
        pub lp_template_name: *const u16,
        pub pv_reserved: *mut c_void,
        pub dw_reserved: u32,
        pub flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        pub(super) fn GetOpenFileNameW(lpofn: *mut OpenFileNameW) -> i32;
        pub(super) fn CommDlgExtendedError() -> u32;
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct NvDrsBinarySetting {
        pub value_length: u32,
        pub value_data: [u8; NVAPI_BINARY_DATA_MAX],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub union NvDrsSettingValue {
        pub u32_value: u32,
        pub binary_value: NvDrsBinarySetting,
        pub wsz_value: [u16; NVAPI_UNICODE_STRING_MAX],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct NvDrsSettingV1 {
        pub version: u32,
        pub setting_name: [u16; NVAPI_UNICODE_STRING_MAX],
        pub setting_id: u32,
        pub setting_type: u32,
        pub setting_location: u32,
        pub is_current_predefined: u32,
        pub is_predefined_valid: u32,
        pub predefined_value: NvDrsSettingValue,
        pub current_value: NvDrsSettingValue,
    }

    pub const NVDRS_SETTING_VER1: u32 = (size_of::<NvDrsSettingV1>() as u32) | (1u32 << 16);

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct NvDrsApplicationV1 {
        pub version: u32,
        pub is_predefined: u32,
        pub app_name: [u16; NVAPI_UNICODE_STRING_MAX],
        pub user_friendly_name: [u16; NVAPI_UNICODE_STRING_MAX],
        pub launcher: [u16; NVAPI_UNICODE_STRING_MAX],
    }

    pub const NVDRS_APPLICATION_VER_V1: u32 =
        (size_of::<NvDrsApplicationV1>() as u32) | (1u32 << 16);

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct NvDrsProfileV1 {
        pub version: u32,
        pub profile_name: [u16; NVAPI_UNICODE_STRING_MAX],
        pub gpu_support: u32,
        pub is_predefined: u32,
        pub num_of_apps: u32,
        pub num_of_settings: u32,
    }

    pub const NVDRS_PROFILE_VER1: u32 = (size_of::<NvDrsProfileV1>() as u32) | (1u32 << 16);

    type QueryInterfaceFn = unsafe extern "C" fn(u32) -> *const c_void;
    type InitializeFn = unsafe extern "C" fn() -> i32;
    type UnloadFn = unsafe extern "C" fn() -> i32;
    type GetDriverVerFn = unsafe extern "C" fn(*mut u32, *mut c_char) -> i32;
    type DrsCreateSessionFn = unsafe extern "C" fn(*mut *mut c_void) -> i32;
    type DrsDestroySessionFn = unsafe extern "C" fn(*mut c_void) -> i32;
    type DrsLoadSettingsFn = unsafe extern "C" fn(*mut c_void) -> i32;
    type DrsSaveSettingsFn = unsafe extern "C" fn(*mut c_void) -> i32;
    type DrsGetBaseProfileFn = unsafe extern "C" fn(*mut c_void, *mut *mut c_void) -> i32;
    type DrsCreateProfileFn =
        unsafe extern "C" fn(*mut c_void, *mut NvDrsProfileV1, *mut *mut c_void) -> i32;
    type DrsDeleteProfileFn = unsafe extern "C" fn(*mut c_void, *mut c_void) -> i32;
    type DrsGetProfileInfoFn =
        unsafe extern "C" fn(*mut c_void, *mut c_void, *mut NvDrsProfileV1) -> i32;
    type DrsFindApplicationByNameFn = unsafe extern "C" fn(
        *mut c_void,
        *const u16,
        *mut *mut c_void,
        *mut NvDrsApplicationV1,
    ) -> i32;
    type DrsCreateApplicationFn =
        unsafe extern "C" fn(*mut c_void, *mut c_void, *mut NvDrsApplicationV1) -> i32;
    type DrsGetSettingFn =
        unsafe extern "C" fn(*mut c_void, *mut c_void, u32, *mut NvDrsSettingV1) -> i32;
    type DrsSetSettingFn =
        unsafe extern "C" fn(*mut c_void, *mut c_void, *mut NvDrsSettingV1) -> i32;
    type DrsDeleteProfileSettingFn = unsafe extern "C" fn(*mut c_void, *mut c_void, u32) -> i32;
    type DrsRestoreDefaultFn = unsafe extern "C" fn(*mut c_void, *mut c_void, u32) -> i32;

    fn resolve<T>(qi: QueryInterfaceFn, id: u32, name: &str) -> Result<T, (Option<i32>, String)> {
        let ptr = unsafe { qi(id) };
        if ptr.is_null() {
            return Err((
                None,
                format!("Функция NVAPI {name} (0x{id:08X}) недоступна в текущем драйвере."),
            ));
        }
        Ok(unsafe { std::mem::transmute_copy(&ptr) })
    }

    pub struct NvApiLib {
        module: *mut c_void,
        initialized: bool,
        unload: UnloadFn,
        get_driver_ver: GetDriverVerFn,
        drs_create_session: DrsCreateSessionFn,
        drs_destroy_session: DrsDestroySessionFn,
        drs_load_settings: DrsLoadSettingsFn,
        drs_save_settings: DrsSaveSettingsFn,
        drs_get_base_profile: DrsGetBaseProfileFn,
        drs_create_profile: DrsCreateProfileFn,
        drs_delete_profile: DrsDeleteProfileFn,
        drs_get_profile_info: DrsGetProfileInfoFn,
        drs_find_app_by_name: DrsFindApplicationByNameFn,
        drs_create_app: DrsCreateApplicationFn,
        drs_get_setting: DrsGetSettingFn,
        drs_set_setting: DrsSetSettingFn,
        drs_delete_setting: DrsDeleteProfileSettingFn,
        drs_restore_default: DrsRestoreDefaultFn,
        _lock: std::sync::MutexGuard<'static, ()>,
    }

    impl NvApiLib {
        pub fn load_default() -> Result<Self, (Option<i32>, String)> {
            Self::load_from_name("nvapi64.dll")
        }

        pub fn load_from_name(dll_name: &str) -> Result<Self, (Option<i32>, String)> {
            let lock = super::NVAPI_LOCK
                .lock()
                .unwrap_or_else(|err| err.into_inner());

            let wide: Vec<u16> = OsStr::new(dll_name)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();

            let module = unsafe { LoadLibraryW(wide.as_ptr()) };
            if module.is_null() {
                return Err((None, "Видеокарта NVIDIA или nvapi64.dll не обнаружены".to_string()));
            }

            let qi_name = b"nvapi_QueryInterface\0";
            let qi_ptr = unsafe { GetProcAddress(module, qi_name.as_ptr().cast()) };
            if qi_ptr.is_null() {
                unsafe {
                    FreeLibrary(module);
                }
                return Err((
                    None,
                    "В библиотеке nvapi64.dll отсутствует точка входа nvapi_QueryInterface."
                        .to_string(),
                ));
            }
            let qi: QueryInterfaceFn = unsafe { std::mem::transmute(qi_ptr) };

            let init_fn: InitializeFn = match resolve(qi, ID_INITIALIZE, "NvAPI_Initialize") {
                Ok(f) => f,
                Err(e) => {
                    unsafe {
                        FreeLibrary(module);
                    }
                    return Err(e);
                }
            };

            let unload: UnloadFn = match resolve(qi, ID_UNLOAD, "NvAPI_Unload") {
                Ok(f) => f,
                Err(e) => {
                    unsafe {
                        FreeLibrary(module);
                    }
                    return Err(e);
                }
            };

            let resolved = (|| -> Result<Self, (Option<i32>, String)> {
                let get_driver_ver: GetDriverVerFn = resolve(
                    qi,
                    ID_SYS_GET_DRIVER_AND_BRANCH_VERSION,
                    "NvAPI_SYS_GetDriverAndBranchVersion",
                )?;
                let drs_create_session: DrsCreateSessionFn =
                    resolve(qi, ID_DRS_CREATE_SESSION, "NvAPI_DRS_CreateSession")?;
                let drs_destroy_session: DrsDestroySessionFn =
                    resolve(qi, ID_DRS_DESTROY_SESSION, "NvAPI_DRS_DestroySession")?;
                let drs_load_settings: DrsLoadSettingsFn =
                    resolve(qi, ID_DRS_LOAD_SETTINGS, "NvAPI_DRS_LoadSettings")?;
                let drs_save_settings: DrsSaveSettingsFn =
                    resolve(qi, ID_DRS_SAVE_SETTINGS, "NvAPI_DRS_SaveSettings")?;
                let drs_get_base_profile: DrsGetBaseProfileFn =
                    resolve(qi, ID_DRS_GET_BASE_PROFILE, "NvAPI_DRS_GetBaseProfile")?;
                let drs_create_profile: DrsCreateProfileFn =
                    resolve(qi, ID_DRS_CREATE_PROFILE, "NvAPI_DRS_CreateProfile")?;
                let drs_delete_profile: DrsDeleteProfileFn =
                    resolve(qi, ID_DRS_DELETE_PROFILE, "NvAPI_DRS_DeleteProfile")?;
                let drs_get_profile_info: DrsGetProfileInfoFn =
                    resolve(qi, ID_DRS_GET_PROFILE_INFO, "NvAPI_DRS_GetProfileInfo")?;
                let drs_find_app_by_name: DrsFindApplicationByNameFn = resolve(
                    qi,
                    ID_DRS_FIND_APPLICATION_BY_NAME,
                    "NvAPI_DRS_FindApplicationByName",
                )?;
                let drs_create_app: DrsCreateApplicationFn =
                    resolve(qi, ID_DRS_CREATE_APPLICATION, "NvAPI_DRS_CreateApplication")?;
                let drs_get_setting: DrsGetSettingFn =
                    resolve(qi, ID_DRS_GET_SETTING, "NvAPI_DRS_GetSetting")?;
                let drs_set_setting: DrsSetSettingFn =
                    resolve(qi, ID_DRS_SET_SETTING, "NvAPI_DRS_SetSetting")?;
                let drs_delete_setting: DrsDeleteProfileSettingFn = resolve(
                    qi,
                    ID_DRS_DELETE_PROFILE_SETTING,
                    "NvAPI_DRS_DeleteProfileSetting",
                )?;
                let drs_restore_default: DrsRestoreDefaultFn = resolve(
                    qi,
                    ID_DRS_RESTORE_PROFILE_DEFAULT_SETTING,
                    "NvAPI_DRS_RestoreProfileDefaultSetting",
                )?;

                Ok(Self {
                    module,
                    initialized: false,
                    unload,
                    get_driver_ver,
                    drs_create_session,
                    drs_destroy_session,
                    drs_load_settings,
                    drs_save_settings,
                    drs_get_base_profile,
                    drs_create_profile,
                    drs_delete_profile,
                    drs_get_profile_info,
                    drs_find_app_by_name,
                    drs_create_app,
                    drs_get_setting,
                    drs_set_setting,
                    drs_delete_setting,
                    drs_restore_default,
                    _lock: lock,
                })
            })();

            let mut lib = match resolved {
                Ok(l) => l,
                Err(e) => {
                    unsafe {
                        FreeLibrary(module);
                    }
                    return Err(e);
                }
            };

            let status = unsafe { init_fn() };
            if status != NVAPI_OK {
                return Err((
                    Some(status),
                    format!("Видеокарта NVIDIA не инициализирована (NVAPI статус {status})."),
                ));
            }
            lib.initialized = true;
            Ok(lib)
        }

        pub fn driver_and_branch(&self) -> (Option<String>, Option<String>) {
            let mut ver: u32 = 0;
            let mut branch_buf = [0 as c_char; 64];
            let status = unsafe { (self.get_driver_ver)(&mut ver, branch_buf.as_mut_ptr()) };
            if status != NVAPI_OK || ver == 0 {
                return (None, None);
            }
            let ver_str = format!("{}.{:02}", ver / 100, ver % 100);
            let branch_str = unsafe { CStr::from_ptr(branch_buf.as_ptr()) }
                .to_string_lossy()
                .trim()
                .to_string();
            let branch_opt = if branch_str.is_empty() {
                None
            } else {
                Some(branch_str)
            };
            (Some(ver_str), branch_opt)
        }

        pub fn open_drs_session(&self) -> Result<DrsSession<'_>, (Option<i32>, String)> {
            let mut session: *mut c_void = std::ptr::null_mut();
            let st_create = unsafe { (self.drs_create_session)(&mut session) };
            if st_create != NVAPI_OK || session.is_null() {
                return Err((
                    Some(st_create),
                    format!("Не удалось создать сессию NVAPI DRS (статус {st_create})."),
                ));
            }

            let mut guard = DrsSession {
                lib: self,
                session,
                profile: std::ptr::null_mut(),
            };

            let st_load = unsafe { (self.drs_load_settings)(guard.session) };
            if st_load != NVAPI_OK {
                return Err((
                    Some(st_load),
                    format!("Не удалось загрузить профиль NVAPI DRS (статус {st_load})."),
                ));
            }

            let mut profile: *mut c_void = std::ptr::null_mut();
            let st_base = unsafe { (self.drs_get_base_profile)(guard.session, &mut profile) };
            if st_base != NVAPI_OK || profile.is_null() {
                return Err((
                    Some(st_base),
                    format!("Не удалось получить Base Profile NVAPI DRS (статус {st_base})."),
                ));
            }

            guard.profile = profile;
            Ok(guard)
        }
    }

    impl Drop for NvApiLib {
        fn drop(&mut self) {
            if self.initialized {
                unsafe {
                    (self.unload)();
                }
            }
            if !self.module.is_null() {
                unsafe {
                    FreeLibrary(self.module);
                }
            }
        }
    }

    pub fn format_nvapi_code(code: i32) -> String {
        match code {
            NVAPI_SETTING_NOT_FOUND => "NVAPI_SETTING_NOT_FOUND (-160)".to_string(),
            NVAPI_PROFILE_NOT_FOUND => "NVAPI_PROFILE_NOT_FOUND (-163)".to_string(),
            NVAPI_EXECUTABLE_NOT_FOUND => "NVAPI_EXECUTABLE_NOT_FOUND (-166)".to_string(),
            -9 => "NVAPI_INCOMPATIBLE_STRUCT_VERSION (-9)".to_string(),
            other => format!("NVAPI {other}"),
        }
    }

    type FoundAppProfile = (*mut c_void, Option<String>);

    pub struct DrsSession<'a> {
        lib: &'a NvApiLib,
        session: *mut c_void,
        profile: *mut c_void,
    }

    impl<'a> DrsSession<'a> {
        pub fn get_dword_setting(&self, setting_id: u32) -> Result<Option<u32>, (i32, String)> {
            let mut setting: NvDrsSettingV1 = unsafe { zeroed() };
            setting.version = NVDRS_SETTING_VER1;
            let status = unsafe {
                (self.lib.drs_get_setting)(self.session, self.profile, setting_id, &mut setting)
            };
            if status == NVAPI_SETTING_NOT_FOUND {
                return Ok(None);
            }
            if status != NVAPI_OK {
                return Err((
                    status,
                    format!(
                        "Ошибка чтения параметра 0x{setting_id:08X}: {}",
                        format_nvapi_code(status)
                    ),
                ));
            }
            Ok(Some(unsafe { setting.current_value.u32_value }))
        }

        pub fn set_dword_setting(&self, setting_id: u32, value: u32) -> Result<(), (i32, String)> {
            let mut setting: NvDrsSettingV1 = unsafe { zeroed() };
            setting.version = NVDRS_SETTING_VER1;
            setting.setting_id = setting_id;
            setting.setting_type = 0; // NVDRS_DWORD_TYPE
            setting.current_value.u32_value = value;

            let status = unsafe {
                (self.lib.drs_set_setting)(self.session, self.profile, &mut setting)
            };
            if status != NVAPI_OK {
                return Err((
                    status,
                    format!(
                        "Ошибка записи параметра 0x{setting_id:08X} = 0x{value:08X}: {}",
                        format_nvapi_code(status)
                    ),
                ));
            }
            Ok(())
        }

        pub fn restore_default_setting(&self, setting_id: u32) -> Result<(), (i32, String)> {
            let status =
                unsafe { (self.lib.drs_restore_default)(self.session, self.profile, setting_id) };
            if status == NVAPI_OK || status == NVAPI_SETTING_NOT_FOUND {
                return Ok(());
            }
            Err((
                status,
                format!(
                    "Ошибка сброса параметра 0x{setting_id:08X}: {}",
                    format_nvapi_code(status)
                ),
            ))
        }

        pub fn save_settings(&self) -> Result<(), (i32, String)> {
            let status = unsafe { (self.lib.drs_save_settings)(self.session) };
            if status != NVAPI_OK {
                return Err((
                    status,
                    format!(
                        "Ошибка сохранения профиля NVAPI DRS: {}",
                        format_nvapi_code(status)
                    ),
                ));
            }
            Ok(())
        }

        pub fn get_profile_dword_with_location(
            &self,
            profile: *mut c_void,
            setting_id: u32,
        ) -> Result<Option<(u32, u32)>, (i32, String)> {
            let mut setting: NvDrsSettingV1 = unsafe { zeroed() };
            setting.version = NVDRS_SETTING_VER1;
            let status = unsafe {
                (self.lib.drs_get_setting)(self.session, profile, setting_id, &mut setting)
            };
            if status == NVAPI_SETTING_NOT_FOUND {
                return Ok(None);
            }
            if status != NVAPI_OK {
                return Err((
                    status,
                    format!(
                        "Ошибка чтения параметра 0x{setting_id:08X}: {}",
                        format_nvapi_code(status)
                    ),
                ));
            }
            Ok(Some((
                unsafe { setting.current_value.u32_value },
                setting.setting_location,
            )))
        }

        pub fn set_profile_dword_setting(
            &self,
            profile: *mut c_void,
            setting_id: u32,
            value: u32,
        ) -> Result<(), (i32, String)> {
            let mut setting: NvDrsSettingV1 = unsafe { zeroed() };
            setting.version = NVDRS_SETTING_VER1;
            setting.setting_id = setting_id;
            setting.setting_type = 0; // NVDRS_DWORD_TYPE
            setting.current_value.u32_value = value;

            let status =
                unsafe { (self.lib.drs_set_setting)(self.session, profile, &mut setting) };
            if status != NVAPI_OK {
                return Err((
                    status,
                    format!(
                        "Ошибка записи параметра 0x{setting_id:08X} = 0x{value:08X}: {}",
                        format_nvapi_code(status)
                    ),
                ));
            }
            Ok(())
        }

        pub fn delete_profile_setting(
            &self,
            profile: *mut c_void,
            setting_id: u32,
        ) -> Result<(), (i32, String)> {
            let status =
                unsafe { (self.lib.drs_delete_setting)(self.session, profile, setting_id) };
            if status == NVAPI_OK || status == NVAPI_SETTING_NOT_FOUND {
                return Ok(());
            }
            Err((
                status,
                format!(
                    "Ошибка удаления параметра профиля 0x{setting_id:08X}: {}",
                    format_nvapi_code(status)
                ),
            ))
        }

        pub fn delete_profile(&self, profile: *mut c_void) -> Result<(), (i32, String)> {
            let status = unsafe { (self.lib.drs_delete_profile)(self.session, profile) };
            if status == NVAPI_OK || status == NVAPI_PROFILE_NOT_FOUND {
                return Ok(());
            }
            Err((
                status,
                format!(
                    "Ошибка удаления профиля NVAPI DRS: {}",
                    format_nvapi_code(status)
                ),
            ))
        }

        pub fn get_profile_name(&self, profile: *mut c_void) -> Option<String> {
            let mut info: NvDrsProfileV1 = unsafe { zeroed() };
            info.version = NVDRS_PROFILE_VER1;
            let status = unsafe { (self.lib.drs_get_profile_info)(self.session, profile, &mut info) };
            if status != NVAPI_OK {
                return None;
            }
            let name = super::decode_utf16_fixed(&info.profile_name);
            if name.is_empty() {
                None
            } else {
                Some(name)
            }
        }

        pub fn find_application_by_name(
            &self,
            exe_name: &str,
        ) -> Result<Option<FoundAppProfile>, (i32, String)> {
            let app_name_w = super::encode_utf16_fixed(exe_name);
            let mut app: NvDrsApplicationV1 = unsafe { zeroed() };
            app.version = NVDRS_APPLICATION_VER_V1;
            let mut profile: *mut c_void = std::ptr::null_mut();

            let status = unsafe {
                (self.lib.drs_find_app_by_name)(
                    self.session,
                    app_name_w.as_ptr(),
                    &mut profile,
                    &mut app,
                )
            };

            if status == NVAPI_EXECUTABLE_NOT_FOUND || status == NVAPI_PROFILE_NOT_FOUND {
                return Ok(None);
            }
            if status != NVAPI_OK || profile.is_null() {
                return Err((
                    status,
                    format!(
                        "Ошибка поиска профиля '{exe_name}': {}",
                        format_nvapi_code(status)
                    ),
                ));
            }
            let profile_name = self.get_profile_name(profile);
            Ok(Some((profile, profile_name)))
        }

        pub fn find_or_create_app_profile(
            &self,
            exe_name: &str,
        ) -> Result<(*mut c_void, Option<String>, bool), (i32, String)> {
            if let Some((profile, name)) = self.find_application_by_name(exe_name)? {
                return Ok((profile, name, true));
            }

            let custom_profile_title = format!("ForceOpti · {exe_name}");
            let mut profile_info: NvDrsProfileV1 = unsafe { zeroed() };
            profile_info.version = NVDRS_PROFILE_VER1;
            profile_info.profile_name = super::encode_utf16_fixed(&custom_profile_title);
            let mut new_profile: *mut c_void = std::ptr::null_mut();

            let st_prof = unsafe {
                (self.lib.drs_create_profile)(self.session, &mut profile_info, &mut new_profile)
            };
            if st_prof != NVAPI_OK || new_profile.is_null() {
                return Err((
                    st_prof,
                    format!(
                        "Не удалось создать профиль '{custom_profile_title}': {}",
                        format_nvapi_code(st_prof)
                    ),
                ));
            }

            let mut app: NvDrsApplicationV1 = unsafe { zeroed() };
            app.version = NVDRS_APPLICATION_VER_V1;
            app.app_name = super::encode_utf16_fixed(exe_name);
            app.user_friendly_name = super::encode_utf16_fixed(exe_name);

            let st_app =
                unsafe { (self.lib.drs_create_app)(self.session, new_profile, &mut app) };
            if st_app != NVAPI_OK {
                return Err((
                    st_app,
                    format!(
                        "Не удалось привязать '{exe_name}' к профилю: {}",
                        format_nvapi_code(st_app)
                    ),
                ));
            }

            Ok((new_profile, Some(custom_profile_title), false))
        }

        pub fn read_all_tracked(
            &self,
            ids: &[u32],
        ) -> Result<HashMap<u32, Option<u32>>, (i32, String)> {
            let mut out = HashMap::with_capacity(ids.len());
            for &id in ids {
                out.insert(id, self.get_dword_setting(id)?);
            }
            Ok(out)
        }
    }

    impl Drop for DrsSession<'_> {
        fn drop(&mut self) {
            if !self.session.is_null() {
                unsafe {
                    (self.lib.drs_destroy_session)(self.session);
                }
            }
        }
    }
}

#[cfg(windows)]
fn ensure_baseline_saved(
    session: &ffi::DrsSession<'_>,
    driver_version: Option<String>,
) -> Result<(), String> {
    match load_nvidia_baseline_checked() {
        JsonLoadOutcome::Loaded(_) => return Ok(()),
        JsonLoadOutcome::NotFound => {}
        JsonLoadOutcome::Corrupted { backup_path, error } => {
            return Err(format_corrupt_nvidia_baseline_error(
                backup_path.as_deref(),
                &error,
            ));
        }
        JsonLoadOutcome::IoError(err) => {
            return Err(format!(
                "Не удалось прочитать nvidia_baseline.json: {err}. Исходный снимок не перезаписан."
            ));
        }
    }
    let raw_map = session
        .read_all_tracked(ALL_TRACKED_DRS_IDS)
        .map_err(|(_, msg)| msg)?;
    let mut raw_settings = HashMap::with_capacity(raw_map.len());
    for (id, val) in raw_map {
        raw_settings.insert(drs_key(id), val);
    }
    let baseline = NvidiaBaseline {
        created_at: utc_now_iso(),
        driver_version,
        raw_settings,
        app_profiles: HashMap::new(),
    };
    save_nvidia_baseline(&baseline)
}

#[cfg(windows)]
fn ensure_app_baseline_saved(
    session: &ffi::DrsSession<'_>,
    driver_version: Option<String>,
    exe_name: &str,
    profile_existed: bool,
    current_override_dword: Option<u32>,
) -> Result<(), String> {
    ensure_baseline_saved(session, driver_version)?;
    let mut baseline = match load_nvidia_baseline_checked() {
        JsonLoadOutcome::Loaded(b) => b,
        JsonLoadOutcome::Corrupted { backup_path, error } => {
            return Err(format_corrupt_nvidia_baseline_error(
                backup_path.as_deref(),
                &error,
            ));
        }
        JsonLoadOutcome::IoError(err) => {
            return Err(format!(
                "Не удалось прочитать nvidia_baseline.json для записи профиля игры: {err}"
            ));
        }
        JsonLoadOutcome::NotFound => {
            return Err(
                "Не удалось загрузить nvidia_baseline.json для записи профиля игры.".to_string(),
            );
        }
    };
    let key = exe_name.trim().to_lowercase();
    if let std::collections::hash_map::Entry::Vacant(entry) = baseline.app_profiles.entry(key) {
        entry.insert(NvidiaAppBaselineEntry {
            profile_existed,
            power_management: current_override_dword,
        });
        save_nvidia_baseline(&baseline)?;
    }
    Ok(())
}

#[cfg(windows)]
fn read_status_from_session(
    lib: &ffi::NvApiLib,
    session: &ffi::DrsSession<'_>,
) -> Result<NvidiaStatus, (Option<i32>, String)> {
    let (driver_version, driver_branch) = lib.driver_and_branch();
    let raw_map = session
        .read_all_tracked(ALL_TRACKED_DRS_IDS)
        .map_err(|(code, msg)| (Some(code), msg))?;
    let baseline = load_nvidia_baseline();

    Ok(NvidiaStatus {
        available: true,
        driver_version,
        driver_branch,
        status_message: "Профиль NVIDIA Base Profile загружен".to_string(),
        has_baseline: baseline.is_some(),
        baseline_created_at: baseline.map(|b| b.created_at),
        settings: build_settings_items(&raw_map),
    })
}

#[cfg(windows)]
pub fn get_nvidia_status() -> NvidiaStatus {
    let lib = match ffi::NvApiLib::load_default() {
        Ok(l) => l,
        Err((_, msg)) => return unavailable_status(&msg),
    };
    let session = match lib.open_drs_session() {
        Ok(s) => s,
        Err((_, msg)) => return unavailable_status(&msg),
    };
    match read_status_from_session(&lib, &session) {
        Ok(st) => st,
        Err((_, msg)) => unavailable_status(&msg),
    }
}

#[cfg(not(windows))]
pub fn get_nvidia_status() -> NvidiaStatus {
    unavailable_status("NVAPI DRS поддерживается только в Windows")
}

#[cfg(windows)]
fn apply_setting_on_session(
    session: &ffi::DrsSession<'_>,
    setting_id: &str,
    value: &str,
) -> Result<String, (Option<i32>, String)> {
    match setting_id.trim() {
        "shader_cache_size" => {
            let encoded = encode_shader_cache(value).map_err(|m| (None, m))?;
            match encoded {
                None => session
                    .restore_default_setting(DRS_SHADER_CACHE_SIZE)
                    .map_err(|(c, m)| (Some(c), m))?,
                Some(v) => session
                    .set_dword_setting(DRS_SHADER_CACHE_SIZE, v)
                    .map_err(|(c, m)| (Some(c), m))?,
            }
            Ok(format!("Shader Cache Size установлен: {value}"))
        }
        "power_management" => {
            let v = encode_power_management(value).map_err(|m| (None, m))?;
            session
                .set_dword_setting(DRS_POWER_MANAGEMENT, v)
                .map_err(|(c, m)| (Some(c), m))?;
            Ok(format!("Power Management Mode установлен: {value}"))
        }
        "low_latency_mode" => {
            let v = encode_low_latency(value).map_err(|m| (None, m))?;
            session
                .set_dword_setting(DRS_PRERENDER_LIMIT, v)
                .map_err(|(c, m)| (Some(c), m))?;
            Ok(format!("Low Latency Mode установлен: {value}"))
        }
        "texture_filtering_quality" => {
            let v = encode_texture_quality(value).map_err(|m| (None, m))?;
            session
                .set_dword_setting(DRS_TEX_FILTER_QUALITY, v)
                .map_err(|(c, m)| (Some(c), m))?;
            Ok(format!("Texture Filtering Quality установлен: {value}"))
        }
        "threaded_optimization" => {
            let v = encode_threaded_opt(value).map_err(|m| (None, m))?;
            session
                .set_dword_setting(DRS_THREADED_OPT, v)
                .map_err(|(c, m)| (Some(c), m))?;
            Ok(format!("Threaded Optimization установлен: {value}"))
        }
        other => Err((None, format!("Неизвестный идентификатор настройки NVIDIA: '{other}'"))),
    }
}

#[cfg(windows)]
pub fn apply_nvidia_setting(setting_id: &str, value: &str) -> NvidiaActionResult {
    let lib = match ffi::NvApiLib::load_default() {
        Ok(l) => l,
        Err((code, msg)) => {
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                status: unavailable_status(&msg),
            };
        }
    };

    let session = match lib.open_drs_session() {
        Ok(s) => s,
        Err((code, msg)) => {
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                status: unavailable_status(&msg),
            };
        }
    };

    let (drv_ver, _) = lib.driver_and_branch();
    if let Err(err) = ensure_baseline_saved(&session, drv_ver) {
        let st = read_status_from_session(&lib, &session).unwrap_or_else(|(_, m)| unavailable_status(&m));
        return NvidiaActionResult {
            success: false,
            warning: true,
            nvapi_status: None,
            message_ru: err,
            status: st,
        };
    }

    let msg = match apply_setting_on_session(&session, setting_id, value) {
        Ok(m) => m,
        Err((code, err)) => {
            let st = read_status_from_session(&lib, &session)
                .unwrap_or_else(|(_, m)| unavailable_status(&m));
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: err,
                status: st,
            };
        }
    };

    if let Err((code, err)) = session.save_settings() {
        let st = read_status_from_session(&lib, &session)
            .unwrap_or_else(|(_, m)| unavailable_status(&m));
        return NvidiaActionResult {
            success: false,
            warning: true,
            nvapi_status: Some(code),
            message_ru: err,
            status: st,
        };
    }

    let updated = read_status_from_session(&lib, &session)
        .unwrap_or_else(|(_, m)| unavailable_status(&m));
    NvidiaActionResult {
        success: true,
        warning: false,
        nvapi_status: Some(ffi::NVAPI_OK),
        message_ru: msg,
        status: updated,
    }
}

#[cfg(not(windows))]
pub fn apply_nvidia_setting(_setting_id: &str, _value: &str) -> NvidiaActionResult {
    let msg = "NVAPI DRS поддерживается только в Windows".to_string();
    NvidiaActionResult {
        success: false,
        warning: true,
        nvapi_status: None,
        message_ru: msg.clone(),
        status: unavailable_status(&msg),
    }
}

pub fn format_preset_outcome(
    applied: &[&str],
    skipped: &[String],
    errors: &[String],
    first_err_code: Option<i32>,
) -> (bool, bool, Option<i32>, String) {
    if applied.is_empty() {
        let detail = if !errors.is_empty() {
            errors.join("; ")
        } else if !skipped.is_empty() {
            format!(
                "Параметры не поддержаны драйвером (NVAPI_SETTING_NOT_FOUND -160): {}",
                skipped.join(", ")
            )
        } else {
            "Не удалось применить ни одной настройки игрового пресета.".to_string()
        };
        return (false, true, first_err_code, detail);
    }

    if skipped.is_empty() && errors.is_empty() {
        return (
            true,
            false,
            Some(0),
            format!("Применён игровой пресет NVIDIA: {}", applied.join(", ")),
        );
    }

    let mut parts = vec![format!("Применено: {}", applied.join(", "))];
    if !skipped.is_empty() {
        parts.push(format!(
            "пропущено (не поддержано драйвером, -160): {}",
            skipped.join(", ")
        ));
    }
    if !errors.is_empty() {
        parts.push(format!("ошибки: {}", errors.join("; ")));
    }
    (true, true, first_err_code, parts.join(" · "))
}

#[cfg(windows)]
pub fn apply_nvidia_gaming_preset() -> NvidiaActionResult {
    let lib = match ffi::NvApiLib::load_default() {
        Ok(l) => l,
        Err((code, msg)) => {
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                status: unavailable_status(&msg),
            };
        }
    };

    let session = match lib.open_drs_session() {
        Ok(s) => s,
        Err((code, msg)) => {
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                status: unavailable_status(&msg),
            };
        }
    };

    let (drv_ver, _) = lib.driver_and_branch();
    if let Err(err) = ensure_baseline_saved(&session, drv_ver) {
        let st = read_status_from_session(&lib, &session)
            .unwrap_or_else(|(_, m)| unavailable_status(&m));
        return NvidiaActionResult {
            success: false,
            warning: true,
            nvapi_status: None,
            message_ru: err,
            status: st,
        };
    }

    let preset = [
        ("shader_cache_size", "Shader Cache 10 GB", "10gb"),
        (
            "texture_filtering_quality",
            "Texture Filtering High Performance",
            "high_performance",
        ),
        ("low_latency_mode", "Low Latency On", "on"),
        ("threaded_optimization", "Threaded Auto", "auto"),
        ("power_management", "Global Power Normal", "normal"),
    ];

    let mut applied: Vec<&str> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut first_err_code: Option<i32> = None;

    for (id, label, val) in preset {
        match apply_setting_on_session(&session, id, val) {
            Ok(_) => applied.push(label),
            Err((Some(code), err)) if code == ffi::NVAPI_SETTING_NOT_FOUND => {
                if first_err_code.is_none() {
                    first_err_code = Some(code);
                }
                skipped.push(label.to_string());
                let _ = err;
            }
            Err((code, err)) => {
                if first_err_code.is_none() {
                    first_err_code = code;
                }
                errors.push(err);
            }
        }
    }

    let (drv_ver_app, _) = lib.driver_and_branch();
    match session.find_application_by_name("cs2.exe") {
        Ok(Some((cs2_profile, _))) => {
            let cs2_override = match session
                .get_profile_dword_with_location(cs2_profile, DRS_POWER_MANAGEMENT)
            {
                Ok(Some((val, loc))) if loc == ffi::NVAPI_CURRENT_PROFILE_LOCATION => Some(val),
                _ => None,
            };
            if let Err(err) =
                ensure_app_baseline_saved(&session, drv_ver_app, "cs2.exe", true, cs2_override)
            {
                errors.push(err);
            } else if let Err((code, err)) = session.set_profile_dword_setting(
                cs2_profile,
                DRS_POWER_MANAGEMENT,
                POWER_MGMT_PREFER_MAX,
            ) {
                if code == ffi::NVAPI_SETTING_NOT_FOUND {
                    skipped.push("cs2.exe Power Prefer Max".to_string());
                } else {
                    if first_err_code.is_none() {
                        first_err_code = Some(code);
                    }
                    errors.push(err);
                }
            } else {
                applied.push("cs2.exe: Prefer Max Performance");
            }
        }
        Ok(None) => {
            skipped.push("cs2.exe (профиль не найден)".to_string());
        }
        Err((code, err)) => {
            if first_err_code.is_none() {
                first_err_code = Some(code);
            }
            errors.push(err);
        }
    }

    if !applied.is_empty() {
        if let Err((code, err)) = session.save_settings() {
            let st = read_status_from_session(&lib, &session)
                .unwrap_or_else(|(_, m)| unavailable_status(&m));
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: Some(code),
                message_ru: err,
                status: st,
            };
        }
    }

    let (success, warning, nvapi_status, message_ru) =
        format_preset_outcome(&applied, &skipped, &errors, first_err_code);
    let updated = read_status_from_session(&lib, &session)
        .unwrap_or_else(|(_, m)| unavailable_status(&m));

    NvidiaActionResult {
        success,
        warning,
        nvapi_status,
        message_ru,
        status: updated,
    }
}

#[cfg(not(windows))]
pub fn apply_nvidia_gaming_preset() -> NvidiaActionResult {
    let msg = "NVAPI DRS поддерживается только в Windows".to_string();
    NvidiaActionResult {
        success: false,
        warning: true,
        nvapi_status: None,
        message_ru: msg.clone(),
        status: unavailable_status(&msg),
    }
}

#[cfg(windows)]
pub fn restore_nvidia_baseline() -> NvidiaActionResult {
    let lib = match ffi::NvApiLib::load_default() {
        Ok(l) => l,
        Err((code, msg)) => {
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                status: unavailable_status(&msg),
            };
        }
    };

    let session = match lib.open_drs_session() {
        Ok(s) => s,
        Err((code, msg)) => {
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                status: unavailable_status(&msg),
            };
        }
    };

    let baseline = match evaluate_nvidia_baseline_for_restore(&nvidia_baseline_path()) {
        Ok(b) => b,
        Err(err) => {
            let st = read_status_from_session(&lib, &session)
                .unwrap_or_else(|(_, m)| unavailable_status(&m));
            return NvidiaActionResult {
                success: false,
                warning: true,
                nvapi_status: None,
                message_ru: err,
                status: st,
            };
        }
    };
    let msg = match baseline.as_ref() {
        Some(base) => {
            for &id in ALL_TRACKED_DRS_IDS {
                let key = drs_key(id);
                let target_val = base.raw_settings.get(&key).copied().flatten();
                let op_res = match target_val {
                    Some(v) => session.set_dword_setting(id, v),
                    None => session.restore_default_setting(id),
                };
                if let Err((code, err)) = op_res {
                    let st = read_status_from_session(&lib, &session)
                        .unwrap_or_else(|(_, m)| unavailable_status(&m));
                    return NvidiaActionResult {
                        success: false,
                        warning: true,
                        nvapi_status: Some(code),
                        message_ru: err,
                        status: st,
                    };
                }
            }
            for (exe_key, app_entry) in &base.app_profiles {
                if let Ok(Some((app_prof, _))) = session.find_application_by_name(exe_key) {
                    let app_res = match plan_app_profile_restore(app_entry) {
                        AppProfileRestoreAction::DeleteCreatedProfile => {
                            session.delete_profile(app_prof)
                        }
                        AppProfileRestoreAction::SetPowerManagement(v) => {
                            session.set_profile_dword_setting(app_prof, DRS_POWER_MANAGEMENT, v)
                        }
                        AppProfileRestoreAction::DeletePowerManagementOverride => {
                            session.delete_profile_setting(app_prof, DRS_POWER_MANAGEMENT)
                        }
                    };
                    if let Err((code, err)) = app_res {
                        let st = read_status_from_session(&lib, &session)
                            .unwrap_or_else(|(_, m)| unavailable_status(&m));
                        return NvidiaActionResult {
                            success: false,
                            warning: true,
                            nvapi_status: Some(code),
                            message_ru: err,
                            status: st,
                        };
                    }
                }
            }
            "Настройки NVIDIA (включая профили игр) восстановлены из сохранённого исходного снимка.".to_string()
        }
        None => {
            for &id in ALL_TRACKED_DRS_IDS {
                if let Err((code, err)) = session.restore_default_setting(id) {
                    let st = read_status_from_session(&lib, &session)
                        .unwrap_or_else(|(_, m)| unavailable_status(&m));
                    return NvidiaActionResult {
                        success: false,
                        warning: true,
                        nvapi_status: Some(code),
                        message_ru: err,
                        status: st,
                    };
                }
            }
            "Исходный снимок не найден — настройки NVIDIA сброшены к значениям драйвера по умолчанию.".to_string()
        }
    };

    if let Err((code, err)) = session.save_settings() {
        let st = read_status_from_session(&lib, &session)
            .unwrap_or_else(|(_, m)| unavailable_status(&m));
        return NvidiaActionResult {
            success: false,
            warning: true,
            nvapi_status: Some(code),
            message_ru: err,
            status: st,
        };
    }

    let updated = read_status_from_session(&lib, &session)
        .unwrap_or_else(|(_, m)| unavailable_status(&m));
    NvidiaActionResult {
        success: true,
        warning: false,
        nvapi_status: Some(ffi::NVAPI_OK),
        message_ru: msg,
        status: updated,
    }
}

#[cfg(not(windows))]
pub fn restore_nvidia_baseline() -> NvidiaActionResult {
    let msg = "NVAPI DRS поддерживается только в Windows".to_string();
    NvidiaActionResult {
        success: false,
        warning: true,
        nvapi_status: None,
        message_ru: msg.clone(),
        status: unavailable_status(&msg),
    }
}

#[cfg(windows)]
fn read_app_power_from_session(
    session: &ffi::DrsSession<'_>,
    exe_name: &str,
) -> Result<NvidiaAppPowerMode, (Option<i32>, String)> {
    let inherited_dword = session
        .get_dword_setting(DRS_POWER_MANAGEMENT)
        .map_err(|(c, m)| (Some(c), m))?;

    match session.find_application_by_name(exe_name) {
        Ok(Some((profile, profile_name))) => {
            let override_dword = match session
                .get_profile_dword_with_location(profile, DRS_POWER_MANAGEMENT)
                .map_err(|(c, m)| (Some(c), m))?
            {
                Some((val, loc)) if loc == ffi::NVAPI_CURRENT_PROFILE_LOCATION => Some(val),
                _ => None,
            };
            let (mode, mode_label) = decode_app_power_mode(override_dword);
            Ok(NvidiaAppPowerMode {
                exe_name: exe_name.to_string(),
                profile_found: true,
                profile_name,
                mode,
                mode_label,
                raw_dword: override_dword,
                inherited_dword,
                available: true,
                status_message: "Профиль игры найден в NVAPI DRS".to_string(),
            })
        }
        Ok(None) => Ok(NvidiaAppPowerMode {
            exe_name: exe_name.to_string(),
            profile_found: false,
            profile_name: None,
            mode: "inherited".to_string(),
            mode_label: "Как в глобальных".to_string(),
            raw_dword: None,
            inherited_dword,
            available: true,
            status_message: "Отдельный профиль не найден — при сохранении будет создан пользовательский профиль".to_string(),
        }),
        Err((c, m)) => Err((Some(c), m)),
    }
}

#[cfg(windows)]
pub fn get_nvidia_app_power_mode(exe_name: &str) -> NvidiaAppPowerMode {
    let clean_exe = match sanitize_exe_name(exe_name) {
        Ok(v) => v,
        Err(msg) => return unavailable_app_power_mode(exe_name, &msg),
    };
    let lib = match ffi::NvApiLib::load_default() {
        Ok(l) => l,
        Err((_, msg)) => return unavailable_app_power_mode(&clean_exe, &msg),
    };
    let session = match lib.open_drs_session() {
        Ok(s) => s,
        Err((_, msg)) => return unavailable_app_power_mode(&clean_exe, &msg),
    };
    match read_app_power_from_session(&session, &clean_exe) {
        Ok(m) => m,
        Err((_, msg)) => unavailable_app_power_mode(&clean_exe, &msg),
    }
}

#[cfg(not(windows))]
pub fn get_nvidia_app_power_mode(exe_name: &str) -> NvidiaAppPowerMode {
    unavailable_app_power_mode(exe_name, "NVAPI DRS поддерживается только в Windows")
}

#[cfg(windows)]
pub fn set_nvidia_app_power_mode(exe_name: &str, mode: &str) -> NvidiaAppPowerActionResult {
    let clean_exe = match sanitize_exe_name(exe_name) {
        Ok(v) => v,
        Err(msg) => {
            return NvidiaAppPowerActionResult {
                success: false,
                warning: true,
                nvapi_status: None,
                message_ru: msg.clone(),
                app_mode: unavailable_app_power_mode(exe_name, &msg),
                status: get_nvidia_status(),
            };
        }
    };

    let target_dword = match encode_app_power_mode(mode) {
        Ok(v) => v,
        Err(msg) => {
            return NvidiaAppPowerActionResult {
                success: false,
                warning: true,
                nvapi_status: None,
                message_ru: msg.clone(),
                app_mode: get_nvidia_app_power_mode(&clean_exe),
                status: get_nvidia_status(),
            };
        }
    };

    let lib = match ffi::NvApiLib::load_default() {
        Ok(l) => l,
        Err((code, msg)) => {
            return NvidiaAppPowerActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                app_mode: unavailable_app_power_mode(&clean_exe, &msg),
                status: unavailable_status(&msg),
            };
        }
    };

    let session = match lib.open_drs_session() {
        Ok(s) => s,
        Err((code, msg)) => {
            return NvidiaAppPowerActionResult {
                success: false,
                warning: true,
                nvapi_status: code,
                message_ru: msg.clone(),
                app_mode: unavailable_app_power_mode(&clean_exe, &msg),
                status: unavailable_status(&msg),
            };
        }
    };

    let (drv_ver, _) = lib.driver_and_branch();
    let (profile, _profile_name, existed) = match target_dword {
        Some(_) => match session.find_or_create_app_profile(&clean_exe) {
            Ok(res) => res,
            Err((code, err)) => {
                let st = read_status_from_session(&lib, &session)
                    .unwrap_or_else(|(_, m)| unavailable_status(&m));
                let am = read_app_power_from_session(&session, &clean_exe)
                    .unwrap_or_else(|(_, m)| unavailable_app_power_mode(&clean_exe, &m));
                return NvidiaAppPowerActionResult {
                    success: false,
                    warning: true,
                    nvapi_status: Some(code),
                    message_ru: err,
                    app_mode: am,
                    status: st,
                };
            }
        },
        None => match session.find_application_by_name(&clean_exe) {
            Ok(Some((prof, name))) => (prof, name, true),
            Ok(None) => {
                let st = read_status_from_session(&lib, &session)
                    .unwrap_or_else(|(_, m)| unavailable_status(&m));
                let am = read_app_power_from_session(&session, &clean_exe)
                    .unwrap_or_else(|(_, m)| unavailable_app_power_mode(&clean_exe, &m));
                return NvidiaAppPowerActionResult {
                    success: true,
                    warning: false,
                    nvapi_status: Some(ffi::NVAPI_OK),
                    message_ru: format!(
                        "Для '{clean_exe}' уже используется наследование от глобального профиля."
                    ),
                    app_mode: am,
                    status: st,
                };
            }
            Err((code, err)) => {
                let st = read_status_from_session(&lib, &session)
                    .unwrap_or_else(|(_, m)| unavailable_status(&m));
                return NvidiaAppPowerActionResult {
                    success: false,
                    warning: true,
                    nvapi_status: Some(code),
                    message_ru: err.clone(),
                    app_mode: unavailable_app_power_mode(&clean_exe, &err),
                    status: st,
                };
            }
        },
    };

    let current_override = match session.get_profile_dword_with_location(profile, DRS_POWER_MANAGEMENT) {
        Ok(Some((val, loc))) if loc == ffi::NVAPI_CURRENT_PROFILE_LOCATION => Some(val),
        _ => None,
    };

    if let Err(err) =
        ensure_app_baseline_saved(&session, drv_ver, &clean_exe, existed, current_override)
    {
        let st = read_status_from_session(&lib, &session)
            .unwrap_or_else(|(_, m)| unavailable_status(&m));
        let am = read_app_power_from_session(&session, &clean_exe)
            .unwrap_or_else(|(_, m)| unavailable_app_power_mode(&clean_exe, &m));
        return NvidiaAppPowerActionResult {
            success: false,
            warning: true,
            nvapi_status: None,
            message_ru: err,
            app_mode: am,
            status: st,
        };
    }

    let op_res = match target_dword {
        Some(v) => session.set_profile_dword_setting(profile, DRS_POWER_MANAGEMENT, v),
        None => session.delete_profile_setting(profile, DRS_POWER_MANAGEMENT),
    };

    if let Err((code, err)) = op_res {
        let st = read_status_from_session(&lib, &session)
            .unwrap_or_else(|(_, m)| unavailable_status(&m));
        let am = read_app_power_from_session(&session, &clean_exe)
            .unwrap_or_else(|(_, m)| unavailable_app_power_mode(&clean_exe, &m));
        return NvidiaAppPowerActionResult {
            success: false,
            warning: true,
            nvapi_status: Some(code),
            message_ru: err,
            app_mode: am,
            status: st,
        };
    }

    if let Err((code, err)) = session.save_settings() {
        let st = read_status_from_session(&lib, &session)
            .unwrap_or_else(|(_, m)| unavailable_status(&m));
        let am = read_app_power_from_session(&session, &clean_exe)
            .unwrap_or_else(|(_, m)| unavailable_app_power_mode(&clean_exe, &m));
        return NvidiaAppPowerActionResult {
            success: false,
            warning: true,
            nvapi_status: Some(code),
            message_ru: err,
            app_mode: am,
            status: st,
        };
    }

    let updated_status = read_status_from_session(&lib, &session)
        .unwrap_or_else(|(_, m)| unavailable_status(&m));
    let updated_app = read_app_power_from_session(&session, &clean_exe)
        .unwrap_or_else(|(_, m)| unavailable_app_power_mode(&clean_exe, &m));

    NvidiaAppPowerActionResult {
        success: true,
        warning: false,
        nvapi_status: Some(ffi::NVAPI_OK),
        message_ru: format!(
            "Профиль {clean_exe}: Power Management -> {}",
            updated_app.mode_label
        ),
        app_mode: updated_app,
        status: updated_status,
    }
}

#[cfg(not(windows))]
pub fn set_nvidia_app_power_mode(exe_name: &str, _mode: &str) -> NvidiaAppPowerActionResult {
    let msg = "NVAPI DRS поддерживается только в Windows".to_string();
    NvidiaAppPowerActionResult {
        success: false,
        warning: true,
        nvapi_status: None,
        message_ru: msg.clone(),
        app_mode: unavailable_app_power_mode(exe_name, &msg),
        status: unavailable_status(&msg),
    }
}

#[cfg(windows)]
pub fn pick_game_executable(owner_hwnd: Option<isize>) -> Result<Option<String>, String> {
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_EXPLORER: u32 = 0x0008_0000;

    let filter: Vec<u16> = "Исполняемые файлы (*.exe)\0*.exe\0Все файлы (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let title: Vec<u16> = "Выберите исполняемый файл игры\0".encode_utf16().collect();
    let mut file_buf = vec![0u16; 4096];

    let mut ofn: ffi::OpenFileNameW = unsafe { std::mem::zeroed() };
    ofn.l_struct_size = std::mem::size_of::<ffi::OpenFileNameW>() as u32;
    ofn.hwnd_owner = owner_hwnd
        .filter(|&h| h != 0)
        .map_or(std::ptr::null_mut(), |h| h as *mut std::ffi::c_void);
    ofn.lpstr_filter = filter.as_ptr();
    ofn.n_filter_index = 1;
    ofn.lpstr_file = file_buf.as_mut_ptr();
    ofn.n_max_file = file_buf.len() as u32;
    ofn.lpstr_title = title.as_ptr();
    ofn.flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER;

    let ok = unsafe { ffi::GetOpenFileNameW(&mut ofn) };
    if ok != 0 {
        let selected = decode_utf16_fixed(&file_buf);
        if selected.is_empty() {
            return Ok(None);
        }
        return Ok(Some(selected));
    }

    let err_code = unsafe { ffi::CommDlgExtendedError() };
    if err_code == 0 {
        Ok(None)
    } else {
        Err(format!("Ошибка диалога выбора файла (код 0x{err_code:X})."))
    }
}

#[cfg(not(windows))]
pub fn pick_game_executable(_owner_hwnd: Option<isize>) -> Result<Option<String>, String> {
    Err("Диалог выбора файла поддерживается только в Windows.".to_string())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::{
        decode_app_power_mode, decode_low_latency, decode_power_management, decode_shader_cache,
        decode_texture_quality, decode_threaded_opt, decode_utf16_fixed, drs_key,
        encode_app_power_mode, encode_low_latency, encode_power_management, encode_shader_cache,
        encode_texture_quality, encode_threaded_opt, encode_utf16_fixed, format_preset_outcome,
        get_nvidia_app_power_mode, get_nvidia_status, parse_nvidia_baseline, sanitize_exe_name,
        serialize_nvidia_baseline, unavailable_status, NvidiaAppBaselineEntry, NvidiaBaseline,
        DRS_POWER_MANAGEMENT, DRS_PRERENDER_LIMIT, DRS_SHADER_CACHE_SIZE, DRS_TEX_FILTER_QUALITY,
        DRS_THREADED_OPT, POWER_MGMT_NORMAL, POWER_MGMT_PREFER_MAX, PRERENDER_OFF, PRERENDER_ON,
        SHADER_CACHE_10GB, SHADER_CACHE_UNLIMITED, TEX_QUALITY_DEFAULT,
        TEX_QUALITY_HIGH_PERFORMANCE, TEX_QUALITY_PERFORMANCE, THREADED_OPT_AUTO,
        THREADED_OPT_OFF, THREADED_OPT_ON,
    };

    #[cfg(windows)]
    #[test]
    fn nvdrs_setting_v1_layout_matches_nvapi_abi() {
        use super::ffi::{
            NvDrsApplicationV1, NvDrsProfileV1, NvDrsSettingV1, OpenFileNameW,
            NVDRS_APPLICATION_VER_V1, NVDRS_PROFILE_VER1, NVDRS_SETTING_VER1,
        };
        assert_eq!(std::mem::size_of::<NvDrsSettingV1>(), 12320);
        assert_eq!(NVDRS_SETTING_VER1, 0x0001_3020);
        assert_eq!(std::mem::size_of::<NvDrsApplicationV1>(), 12296);
        assert_eq!(NVDRS_APPLICATION_VER_V1, 0x0001_3008);
        assert_eq!(std::mem::size_of::<NvDrsProfileV1>(), 4116);
        assert_eq!(NVDRS_PROFILE_VER1, 0x0001_1014);
        #[cfg(target_pointer_width = "64")]
        assert_eq!(std::mem::size_of::<OpenFileNameW>(), 152);
    }

    #[test]
    fn utf16_exe_encoding_roundtrips_ascii_and_cyrillic_safely() {
        let encoded = encode_utf16_fixed("cs2.exe");
        assert_eq!(decode_utf16_fixed(&encoded), "cs2.exe");

        let cyrillic = "Игровой_профиль_cs2.exe";
        let cyr_buf = encode_utf16_fixed(cyrillic);
        assert_eq!(decode_utf16_fixed(&cyr_buf), cyrillic);

        assert_eq!(sanitize_exe_name("  cs2.exe \r\n ").unwrap(), "cs2.exe");
        assert!(sanitize_exe_name("   \n ").is_err());
    }

    #[test]
    fn sanitize_exe_name_extracts_filename_from_paths_quotes_and_cyrillic() {
        assert_eq!(
            sanitize_exe_name(r"C:\Program Files\Game\cs2.exe").unwrap(),
            "cs2.exe"
        );
        assert_eq!(
            sanitize_exe_name(r#"  "C:\Игры\Counter-Strike 2\game\bin\win64\cs2.exe"  "#)
                .unwrap(),
            "cs2.exe"
        );
        assert_eq!(
            sanitize_exe_name("'D:/SteamLibrary/Кириллица/RustClient.exe'").unwrap(),
            "RustClient.exe"
        );
        assert_eq!(sanitize_exe_name("cs2.exe").unwrap(), "cs2.exe");
        assert!(sanitize_exe_name(r"C:\Games\").is_err());
        assert!(sanitize_exe_name("").is_err());
    }

    #[test]
    fn nvidia_baseline_serde_roundtrip_preserves_none_and_values() {
        let mut raw = HashMap::new();
        raw.insert(drs_key(DRS_SHADER_CACHE_SIZE), Some(0x0000_4000));
        raw.insert(drs_key(DRS_POWER_MANAGEMENT), Some(POWER_MGMT_PREFER_MAX));
        raw.insert(drs_key(DRS_PRERENDER_LIMIT), None);
        raw.insert(drs_key(DRS_TEX_FILTER_QUALITY), Some(TEX_QUALITY_DEFAULT));
        raw.insert(drs_key(DRS_THREADED_OPT), Some(THREADED_OPT_AUTO));

        let mut app_profiles = HashMap::new();
        app_profiles.insert(
            "cs2.exe".to_string(),
            NvidiaAppBaselineEntry {
                profile_existed: true,
                power_management: None,
            },
        );
        app_profiles.insert(
            "rustclient.exe".to_string(),
            NvidiaAppBaselineEntry {
                profile_existed: true,
                power_management: Some(POWER_MGMT_PREFER_MAX),
            },
        );

        let baseline = NvidiaBaseline {
            created_at: "2026-12-29T16:00:00Z".to_string(),
            driver_version: Some("621.40".to_string()),
            raw_settings: raw,
            app_profiles,
        };

        let json = serialize_nvidia_baseline(&baseline).expect("serialize baseline");
        let parsed = parse_nvidia_baseline(&json).expect("deserialize baseline");
        assert_eq!(parsed, baseline);
        assert!(parse_nvidia_baseline("not json").is_none());

        // Backwards compatibility with legacy baseline JSON without app_profiles
        let legacy = r#"{"created_at":"2026-12-29T10:00:00Z","driver_version":"621.40","raw_settings":{}}"#;
        let parsed_legacy = parse_nvidia_baseline(legacy).expect("legacy baseline parses");
        assert!(parsed_legacy.app_profiles.is_empty());
    }

    #[test]
    fn app_power_mode_mapping_covers_inherited_normal_and_prefer_max() {
        assert_eq!(encode_app_power_mode("inherited").unwrap(), None);
        assert_eq!(
            encode_app_power_mode("normal").unwrap(),
            Some(POWER_MGMT_NORMAL)
        );
        assert_eq!(
            encode_app_power_mode("prefer_max").unwrap(),
            Some(POWER_MGMT_PREFER_MAX)
        );
        assert!(encode_app_power_mode("invalid").is_err());

        assert_eq!(decode_app_power_mode(None).0, "inherited");
        assert_eq!(decode_app_power_mode(Some(POWER_MGMT_NORMAL)).0, "normal");
        assert_eq!(
            decode_app_power_mode(Some(POWER_MGMT_PREFER_MAX)).0,
            "prefer_max"
        );
    }

    #[test]
    fn dword_enum_mapping_covers_all_five_settings_and_custom_values() {
        // Shader Cache Size
        assert_eq!(encode_shader_cache("driver_default").unwrap(), None);
        assert_eq!(encode_shader_cache("10gb").unwrap(), Some(SHADER_CACHE_10GB));
        assert_eq!(
            encode_shader_cache("unlimited").unwrap(),
            Some(SHADER_CACHE_UNLIMITED)
        );
        assert_eq!(decode_shader_cache(None).0, "driver_default");
        assert_eq!(decode_shader_cache(Some(SHADER_CACHE_10GB)).0, "10gb");
        assert_eq!(
            decode_shader_cache(Some(SHADER_CACHE_UNLIMITED)).0,
            "unlimited"
        );
        assert_eq!(decode_shader_cache(Some(0x0000_4000)).1, "Custom (16 GB)");

        // Power Management
        assert_eq!(encode_power_management("normal").unwrap(), POWER_MGMT_NORMAL);
        assert_eq!(
            encode_power_management("prefer_max").unwrap(),
            POWER_MGMT_PREFER_MAX
        );
        assert_eq!(decode_power_management(None).0, "normal");
        assert_eq!(decode_power_management(Some(POWER_MGMT_NORMAL)).0, "normal");
        assert_eq!(
            decode_power_management(Some(POWER_MGMT_PREFER_MAX)).0,
            "prefer_max"
        );

        // Low Latency Mode (PRERENDERLIMIT_ID = 0x007BA09E)
        assert_eq!(encode_low_latency("off").unwrap(), PRERENDER_OFF);
        assert_eq!(encode_low_latency("on").unwrap(), PRERENDER_ON);
        assert!(encode_low_latency("ultra").is_err());
        assert_eq!(decode_low_latency(None).0, "off");
        assert_eq!(decode_low_latency(Some(PRERENDER_OFF)).0, "off");
        assert_eq!(decode_low_latency(Some(PRERENDER_ON)).0, "on");
        assert_eq!(decode_low_latency(Some(3)).1, "Custom (3)");

        // Texture Filtering - Quality
        assert_eq!(
            encode_texture_quality("quality").unwrap(),
            TEX_QUALITY_DEFAULT
        );
        assert_eq!(
            encode_texture_quality("performance").unwrap(),
            TEX_QUALITY_PERFORMANCE
        );
        assert_eq!(
            encode_texture_quality("high_performance").unwrap(),
            TEX_QUALITY_HIGH_PERFORMANCE
        );
        assert_eq!(decode_texture_quality(None).0, "quality");
        assert_eq!(
            decode_texture_quality(Some(TEX_QUALITY_PERFORMANCE)).0,
            "performance"
        );
        assert_eq!(
            decode_texture_quality(Some(TEX_QUALITY_HIGH_PERFORMANCE)).0,
            "high_performance"
        );
        assert_eq!(decode_texture_quality(Some(0xFFFF_FFF6)).1, "High Quality");

        // Threaded Optimization
        assert_eq!(encode_threaded_opt("auto").unwrap(), THREADED_OPT_AUTO);
        assert_eq!(encode_threaded_opt("on").unwrap(), THREADED_OPT_ON);
        assert_eq!(encode_threaded_opt("off").unwrap(), THREADED_OPT_OFF);
        assert_eq!(decode_threaded_opt(None).0, "auto");
        assert_eq!(decode_threaded_opt(Some(THREADED_OPT_ON)).0, "on");
        assert_eq!(decode_threaded_opt(Some(THREADED_OPT_OFF)).0, "off");
    }

    #[test]
    fn missing_dll_returns_unavailable_status_cleanly() {
        let st = unavailable_status("Видеокарта NVIDIA или nvapi64.dll не обнаружены");
        assert!(!st.available);
        assert!(st.settings.is_empty());

        #[cfg(windows)]
        {
            let err = super::ffi::NvApiLib::load_from_name("nonexistent_forceopti_nvapi_missing.dll")
                .err()
                .expect("missing dll must return Err cleanly without panic");
            assert!(err.1.contains("nvapi64.dll"));
        }
    }

    #[test]
    fn preset_partial_not_found_returns_warning_without_aborting() {
        let applied = ["Shader Cache 10 GB", "Texture Filtering High Performance", "Threaded Auto"];
        let skipped = vec!["Low Latency On".to_string()];
        let (ok, warn, code, msg) = format_preset_outcome(&applied, &skipped, &[], Some(-160));
        assert!(ok);
        assert!(warn);
        assert_eq!(code, Some(-160));
        assert!(msg.contains("Применено:"));
        assert!(msg.contains("Low Latency On"));
        assert!(msg.contains("-160"));

        let (all_fail, all_warn, _, fail_msg) =
            format_preset_outcome(&[], &skipped, &[], Some(-160));
        assert!(!all_fail);
        assert!(all_warn);
        assert!(fail_msg.contains("NVAPI_SETTING_NOT_FOUND"));
    }

    #[test]
    fn live_readonly_probe_does_not_fail_with_incompatible_struct_version() {
        let st = get_nvidia_status();
        assert!(!st.status_message.contains("INCOMPATIBLE_STRUCT_VERSION"));
        if st.available {
            assert_eq!(st.settings.len(), 5);
            let ll = st
                .settings
                .iter()
                .find(|s| s.id == "low_latency_mode")
                .expect("low_latency_mode present");
            assert_eq!(ll.drs_id_hex, "0x007BA09E");
            assert_eq!(ll.options.len(), 2);

            let cs2 = get_nvidia_app_power_mode("cs2.exe");
            assert!(cs2.available);
            assert!(cs2.profile_found);
        } else {
            assert!(st.settings.is_empty());
        }
    }

    #[test]
    fn app_profile_restore_deletes_created_profile_when_profile_existed_false() {
        use super::{plan_app_profile_restore, AppProfileRestoreAction};

        assert_eq!(
            plan_app_profile_restore(&NvidiaAppBaselineEntry {
                profile_existed: false,
                power_management: None,
            }),
            AppProfileRestoreAction::DeleteCreatedProfile
        );
        assert_eq!(
            plan_app_profile_restore(&NvidiaAppBaselineEntry {
                profile_existed: false,
                power_management: Some(POWER_MGMT_PREFER_MAX),
            }),
            AppProfileRestoreAction::DeleteCreatedProfile
        );
        assert_eq!(
            plan_app_profile_restore(&NvidiaAppBaselineEntry {
                profile_existed: true,
                power_management: Some(POWER_MGMT_NORMAL),
            }),
            AppProfileRestoreAction::SetPowerManagement(POWER_MGMT_NORMAL)
        );
        assert_eq!(
            plan_app_profile_restore(&NvidiaAppBaselineEntry {
                profile_existed: true,
                power_management: None,
            }),
            AppProfileRestoreAction::DeletePowerManagementOverride
        );
    }

    #[test]
    fn corrupted_nvidia_baseline_creates_corrupt_backup_and_aborts_restore() {
        use super::{evaluate_nvidia_baseline_for_restore, save_nvidia_baseline_to};
        use crate::baseline::corrupt_backup_path;
        use std::fs;

        let dir = std::env::temp_dir().join(format!(
            "forceopti_nvidia_baseline_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let missing = dir.join("missing_nvidia_baseline.json");
        assert_eq!(
            evaluate_nvidia_baseline_for_restore(&missing).unwrap(),
            None
        );

        let broken_path = dir.join("nvidia_baseline.json");
        let broken_raw = r#"{"created_at": invalid"#;
        fs::write(&broken_path, broken_raw).unwrap();

        let err = evaluate_nvidia_baseline_for_restore(&broken_path)
            .expect_err("corrupted nvidia_baseline.json must abort restore instead of resetting defaults");
        assert!(err.contains("повреждён"));
        assert!(!err.contains('!'));

        let backup = corrupt_backup_path(&broken_path);
        assert!(backup.exists(), "nvidia_baseline.json.corrupt must be created");
        assert_eq!(fs::read_to_string(&backup).unwrap(), broken_raw);
        assert_eq!(fs::read_to_string(&broken_path).unwrap(), broken_raw);

        let valid_path = dir.join("valid_nvidia_baseline.json");
        let mut raw_settings = HashMap::new();
        raw_settings.insert(drs_key(DRS_POWER_MANAGEMENT), Some(POWER_MGMT_NORMAL));
        let baseline = NvidiaBaseline {
            created_at: "2026-12-29T22:00:00Z".to_string(),
            driver_version: Some("621.40".to_string()),
            raw_settings,
            app_profiles: HashMap::new(),
        };
        save_nvidia_baseline_to(&valid_path, &baseline).expect("atomic save nvidia baseline");
        assert_eq!(
            evaluate_nvidia_baseline_for_restore(&valid_path).unwrap(),
            Some(baseline)
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_nvapi_probes_are_serialized_without_panic() {
        let t1 = std::thread::spawn(get_nvidia_status);
        let t2 = std::thread::spawn(|| get_nvidia_app_power_mode("cs2.exe"));
        let st = t1.join().expect("get_nvidia_status thread must not panic");
        let app = t2
            .join()
            .expect("get_nvidia_app_power_mode thread must not panic");
        assert_eq!(st.available, app.available);
    }
}
