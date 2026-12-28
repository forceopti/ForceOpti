use std::sync::Mutex;

use sysinfo::{ProcessesToUpdate, System};

use crate::models::{CommandResult, SystemStats};
use crate::powershell;

pub struct AppState {
    pub system: Mutex<System>,
    pub is_admin: bool,
}

impl AppState {
    pub fn new() -> Self {
        let mut sys = System::new_all();
        sys.refresh_cpu_usage();
        Self {
            system: Mutex::new(sys),
            is_admin: is_process_elevated(),
        }
    }
}

#[cfg(windows)]
fn is_process_elevated() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 || token.is_null() {
            return false;
        }

        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut ret_len: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        );
        CloseHandle(token);

        ok != 0 && elevation.TokenIsElevated != 0
    }
}

#[cfg(not(windows))]
fn is_process_elevated() -> bool {
    false
}

pub fn collect_stats(state: &AppState) -> SystemStats {
    let mut sys = state.system.lock().unwrap_or_else(|e| e.into_inner());
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    sys.refresh_processes(ProcessesToUpdate::All, true);

    let cpu_usage = (sys.global_cpu_usage().clamp(0.0, 100.0) * 10.0).round() / 10.0;
    let gib = 1024.0_f64 * 1024.0 * 1024.0;
    let ram_used_gb = (((sys.used_memory() as f64) / gib) * 100.0).round() as f32 / 100.0;
    let ram_total_gb = (((sys.total_memory() as f64) / gib) * 100.0).round() as f32 / 100.0;
    let process_count = sys.processes().len();

    SystemStats {
        cpu_usage,
        ram_used_gb,
        ram_total_gb,
        process_count,
        is_admin: state.is_admin,
    }
}

pub fn create_system_restore_point(is_admin: bool, label: &str) -> CommandResult {
    let cleaned: String = label
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .to_string();

    let safe_label = if cleaned.is_empty() {
        "ForceOpti Backup".to_string()
    } else {
        cleaned
    }
    .replace('\'', "''");

    let script = format!(
        "Enable-ComputerRestore -Drive \"$env:SystemDrive\\\"; Checkpoint-Computer -Description '{safe_label}' -RestorePointType 'MODIFY_SETTINGS'; Write-Output 'Точка восстановления ''{safe_label}'' создана'"
    );

    if !is_admin {
        return CommandResult {
            success: false,
            stdout: String::new(),
            stderr: "Недостаточно прав: для создания системной точки восстановления запустите ForceOpti от имени администратора.".to_string(),
            executed_cmd: script,
        };
    }

    powershell::run_powershell(&script)
}

#[cfg(windows)]
fn to_wide_null(value: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    value.encode_wide().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub fn launch_elevated_self() -> Result<(), String> {
    use std::ffi::OsStr;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;

    let exe_path = std::env::current_exe()
        .map_err(|err| format!("Не удалось определить путь к исполняемому файлу: {err}"))?;
    let work_dir = exe_path.parent();

    let verb_w = to_wide_null(OsStr::new("runas"));
    let exe_w = to_wide_null(exe_path.as_os_str());
    let dir_w = work_dir.map(|d| to_wide_null(d.as_os_str()));

    let args: Vec<String> = std::env::args()
        .skip(1)
        .map(|arg| {
            if arg.contains(' ') || arg.contains('"') {
                format!("\"{}\"", arg.replace('"', "\\\""))
            } else {
                arg
            }
        })
        .collect();
    let params_w = if args.is_empty() {
        None
    } else {
        Some(to_wide_null(OsStr::new(&args.join(" "))))
    };

    const SW_SHOWNORMAL: i32 = 1;

    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb_w.as_ptr(),
            exe_w.as_ptr(),
            params_w.as_ref().map_or(std::ptr::null(), |p| p.as_ptr()),
            dir_w.as_ref().map_or(std::ptr::null(), |d| d.as_ptr()),
            SW_SHOWNORMAL,
        )
    };

    let code = result as isize;
    if code <= 32 {
        return Err(format!(
            "Запуск от имени администратора отменён или не выполнен (код ShellExecuteW: {code})."
        ));
    }

    Ok(())
}

#[cfg(not(windows))]
pub fn launch_elevated_self() -> Result<(), String> {
    Err("Перезапуск с правами администратора поддерживается только в Windows.".to_string())
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://")
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Разрешены только корректные HTTPS-ссылки.".to_string());
    }

    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;

        let verb_w = to_wide_null(OsStr::new("open"));
        let url_w = to_wide_null(OsStr::new(trimmed));
        const SW_SHOWNORMAL: i32 = 1;

        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb_w.as_ptr(),
                url_w.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };

        let code = result as isize;
        if code <= 32 {
            return Err(format!("Не удалось открыть браузер (код ShellExecuteW: {code})."));
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err("Открытие внешних ссылок поддерживается только в Windows.".to_string())
    }
}
