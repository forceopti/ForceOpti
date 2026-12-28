use std::collections::BTreeSet;

use serde::Deserialize;
use sysinfo::{ProcessRefreshKind, RefreshKind, System};

use crate::baseline::utc_now_iso;
use crate::models::{DiagnosticItem, DiagnosticStatus, SystemDiagnostics};
use crate::powershell;

const POWER_SAVER_GUID: &str = "a1841308-3541-4fab-bc81-f71556f20b4a";

const DIAGNOSTICS_COLLECT_SCRIPT: &str = r#"
$dg = Get-CimInstance -Namespace root\Microsoft\Windows\DeviceGuard -ClassName Win32_DeviceGuard -ErrorAction SilentlyContinue | Select-Object -First 1
$vbsStatus = $null
$hvciRunning = $null
if ($dg) {
  if ($null -ne $dg.VirtualizationBasedSecurityStatus) {
    $vbsStatus = [int]$dg.VirtualizationBasedSecurityStatus
  }
  $running = @($dg.SecurityServicesRunning)
  $hvciRunning = ($running -contains 2)
}

$hvciRegProp = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity' -Name 'Enabled' -ErrorAction SilentlyContinue
$hvciReg = if ($hvciRegProp -and $null -ne $hvciRegProp.Enabled) { [int]$hvciRegProp.Enabled } else { $null }

$vbsRegProp = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard' -Name 'EnableVirtualizationBasedSecurity' -ErrorAction SilentlyContinue
$vbsReg = if ($vbsRegProp -and $null -ne $vbsRegProp.EnableVirtualizationBasedSecurity) { [int]$vbsRegProp.EnableVirtualizationBasedSecurity } else { $null }

$hagsProp = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' -Name 'HwSchMode' -ErrorAction SilentlyContinue
$hagsMode = if ($hagsProp -and $null -ne $hagsProp.HwSchMode) { [int]$hagsProp.HwSchMode } else { $null }

$gameBarProps = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\GameBar' -ErrorAction SilentlyContinue
$autoGameMode = if ($gameBarProps -and $null -ne $gameBarProps.AutoGameModeEnabled) { [int]$gameBarProps.AutoGameModeEnabled } else { $null }
$allowAutoGameMode = if ($gameBarProps -and $null -ne $gameBarProps.AllowAutoGameMode) { [int]$gameBarProps.AllowAutoGameMode } else { $null }

$dxProps = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\DirectX\UserGpuPreferences' -Name 'DirectXUserGlobalSettings' -ErrorAction SilentlyContinue
$dxGlobal = if ($dxProps -and $null -ne $dxProps.DirectXUserGlobalSettings) { [string]$dxProps.DirectXUserGlobalSettings } else { $null }

$vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.CurrentHorizontalResolution -and $_.CurrentVerticalResolution } | Select-Object -First 1
$monCurrentHz = if ($vc -and $vc.CurrentRefreshRate) { [uint32]$vc.CurrentRefreshRate } else { $null }
$monMaxHz = if ($vc -and $vc.MaxRefreshRate) { [uint32]$vc.MaxRefreshRate } else { $null }

$dimms = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue)
$arr = Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue | Select-Object -First 1
$speeds = @()
$ddrTypes = @()
foreach ($d in $dimms) {
  if ($d.ConfiguredClockSpeed -and [uint32]$d.ConfiguredClockSpeed -gt 0) {
    $speeds += [uint32]$d.ConfiguredClockSpeed
  } elseif ($d.Speed -and [uint32]$d.Speed -gt 0) {
    $speeds += [uint32]$d.Speed
  }
  $sm = if ($d.SMBIOSMemoryType) { [int]$d.SMBIOSMemoryType } else { 0 }
  $ddrLabel = switch ($sm) {
    24 { 'DDR3' }
    26 { 'DDR4' }
    30 { 'LPDDR4' }
    34 { 'DDR5' }
    35 { 'LPDDR5' }
    default { '' }
  }
  if ($ddrLabel) { $ddrTypes += $ddrLabel }
}
$slotsUsed = [uint32]$dimms.Count
$slotsTotal = if ($arr -and $arr.MemoryDevices) { [uint32]$arr.MemoryDevices } else { $slotsUsed }
$ramSpeed = if ($speeds.Count -gt 0) { [uint32](($speeds | Measure-Object -Maximum).Maximum) } else { [uint32]0 }
$ramDdr = if ($ddrTypes.Count -gt 0) { $ddrTypes[0] } else { '' }

$board = Get-CimInstance Win32_BaseBoard -ErrorAction SilentlyContinue | Select-Object -First 1
$boardProduct = if ($board -and $board.Product) { $board.Product.Trim() } else { '' }

$nvMemText = $null
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $nvOut = @(nvidia-smi -q -d MEMORY 2>$null)
  if ($nvOut.Count -gt 0) {
    $nvMemText = ($nvOut -join "`n")
  }
}

$activeScheme = (powercfg /getactivescheme 2>$null) -join ' '

$out = [pscustomobject]@{
  vbs_status = $vbsStatus
  hvci_running = $hvciRunning
  hvci_reg = $hvciReg
  vbs_reg = $vbsReg
  hags_mode = $hagsMode
  auto_game_mode = $autoGameMode
  allow_auto_game_mode = $allowAutoGameMode
  dx_user_global_settings = $dxGlobal
  monitor_current_hz = $monCurrentHz
  monitor_max_hz = $monMaxHz
  ram_ddr_type = $ramDdr
  ram_speed_mts = $ramSpeed
  ram_slots_used = $slotsUsed
  ram_slots_total = $slotsTotal
  board_product = $boardProduct
  nvidia_smi_memory_output = $nvMemText
  active_power_scheme = $activeScheme
}
ConvertTo-Json -InputObject $out -Compress -Depth 4
"#;

#[derive(Debug, Default, Deserialize)]
pub struct RawDiagnosticsSnapshot {
    #[serde(default)]
    pub vbs_status: Option<i32>,
    #[serde(default)]
    pub hvci_running: Option<bool>,
    #[serde(default)]
    pub hvci_reg: Option<i32>,
    #[serde(default)]
    pub vbs_reg: Option<i32>,
    #[serde(default)]
    pub hags_mode: Option<i32>,
    #[serde(default)]
    pub auto_game_mode: Option<i32>,
    #[serde(default)]
    pub allow_auto_game_mode: Option<i32>,
    #[serde(default)]
    pub dx_user_global_settings: Option<String>,
    #[serde(default)]
    pub monitor_current_hz: Option<u32>,
    #[serde(default)]
    pub monitor_max_hz: Option<u32>,
    #[serde(default)]
    pub ram_ddr_type: String,
    #[serde(default)]
    pub ram_speed_mts: u32,
    #[serde(default)]
    pub ram_slots_used: u32,
    #[serde(default)]
    pub ram_slots_total: u32,
    #[serde(default)]
    pub board_product: String,
    #[serde(default)]
    pub nvidia_smi_memory_output: Option<String>,
    #[serde(default)]
    pub active_power_scheme: Option<String>,
}

pub fn eval_vbs_hvci(
    vbs_status: Option<i32>,
    hvci_running: Option<bool>,
    hvci_reg: Option<i32>,
    vbs_reg: Option<i32>,
) -> DiagnosticItem {
    let is_running = vbs_status == Some(2) || hvci_running == Some(true);
    let is_reg_enabled = hvci_reg == Some(1) || vbs_reg == Some(1);
    let is_explicitly_off = vbs_status == Some(0)
        || (vbs_status.is_none()
            && hvci_running != Some(true)
            && (hvci_reg == Some(0) || vbs_reg == Some(0)));

    if is_running || (vbs_status.is_none() && is_reg_enabled) {
        let label = if hvci_running == Some(true) || hvci_reg == Some(1) {
            "Включено (HVCI)"
        } else {
            "Включено (VBS)"
        };
        DiagnosticItem {
            id: "vbs_hvci".to_string(),
            title: "VBS / Изоляция ядра".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: label.to_string(),
            summary_ru: "Может снижать FPS на 3–10%. Отключение ослабляет защиту ОС и иногда блокируется античитами."
                .to_string(),
            where_to_fix: "Windows · Безопасность устройства → Изоляция ядра".to_string(),
        }
    } else if is_explicitly_off {
        DiagnosticItem {
            id: "vbs_hvci".to_string(),
            title: "VBS / Изоляция ядра".to_string(),
            status: DiagnosticStatus::Ok,
            current_value: "Выключено".to_string(),
            summary_ru: "Накладных расходов на виртуализацию нет. Учитывайте, что защита памяти ядра отключена и часть античитов может требовать HVCI."
                .to_string(),
            where_to_fix: "Windows".to_string(),
        }
    } else {
        DiagnosticItem {
            id: "vbs_hvci".to_string(),
            title: "VBS / Изоляция ядра".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Не удалось прочитать состояние Device Guard / HVCI в системе."
                .to_string(),
            where_to_fix: "Windows · Безопасность устройства → Изоляция ядра".to_string(),
        }
    }
}

pub fn eval_hags(hags_mode: Option<i32>) -> DiagnosticItem {
    match hags_mode {
        Some(2) => DiagnosticItem {
            id: "hags".to_string(),
            title: "HAGS (планирование GPU)".to_string(),
            status: DiagnosticStatus::Ok,
            current_value: "Включено".to_string(),
            summary_ru: "Аппаратное планирование GPU активно (поддерживается генерация кадров)."
                .to_string(),
            where_to_fix: "Windows".to_string(),
        },
        Some(1) => DiagnosticItem {
            id: "hags".to_string(),
            title: "HAGS (планирование GPU)".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: "Выключено".to_string(),
            summary_ru: "Включение HAGS разгружает CPU и открывает DLSS / FSR Frame Generation."
                .to_string(),
            where_to_fix: "Windows · Дисплей → Графика → Стандартные параметры".to_string(),
        },
        _ => DiagnosticItem {
            id: "hags".to_string(),
            title: "HAGS (планирование GPU)".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Ключ HwSchMode отсутствует или недоступен для чтения."
                .to_string(),
            where_to_fix: "Windows · Дисплей → Графика → Стандартные параметры".to_string(),
        },
    }
}

pub fn eval_game_mode(
    auto_game_mode: Option<i32>,
    allow_auto_game_mode: Option<i32>,
) -> DiagnosticItem {
    match (auto_game_mode, allow_auto_game_mode) {
        (Some(1), _) | (None, Some(1)) => DiagnosticItem {
            id: "game_mode".to_string(),
            title: "Игровой режим Windows".to_string(),
            status: DiagnosticStatus::Ok,
            current_value: "Включено".to_string(),
            summary_ru: "Game Mode снижает фоновую активность обновлений и уведомлений во время игры."
                .to_string(),
            where_to_fix: "Windows".to_string(),
        },
        (Some(0), _) => DiagnosticItem {
            id: "game_mode".to_string(),
            title: "Игровой режим Windows".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: "Выключено".to_string(),
            summary_ru: "Рекомендуется включить Game Mode для стабильного времени кадра и работы 3D V-Cache."
                .to_string(),
            where_to_fix: "Windows · Параметры → Игры → Игровой режим".to_string(),
        },
        _ => DiagnosticItem {
            id: "game_mode".to_string(),
            title: "Игровой режим Windows".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Параметр AutoGameModeEnabled не задан в реестре пользователя."
                .to_string(),
            where_to_fix: "Windows · Параметры → Игры → Игровой режим".to_string(),
        },
    }
}

pub fn parse_swap_effect_upgrade(raw: Option<&str>) -> Option<bool> {
    let text = raw?;
    for token in text.split(';') {
        let trimmed = token.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim().eq_ignore_ascii_case("SwapEffectUpgradeEnable") {
                return match v.trim() {
                    "1" => Some(true),
                    "0" => Some(false),
                    _ => None,
                };
            }
        }
    }
    None
}

pub fn eval_windowed_optimizations(dx_global: Option<&str>) -> DiagnosticItem {
    match parse_swap_effect_upgrade(dx_global) {
        Some(true) => DiagnosticItem {
            id: "windowed_opt".to_string(),
            title: "Оптимизация игр в окне".to_string(),
            status: DiagnosticStatus::Ok,
            current_value: "Включено".to_string(),
            summary_ru: "Модель Flip Model активна — задержка в оконном режиме без рамок минимальна."
                .to_string(),
            where_to_fix: "Windows".to_string(),
        },
        Some(false) => DiagnosticItem {
            id: "windowed_opt".to_string(),
            title: "Оптимизация игр в окне".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: "Выключено".to_string(),
            summary_ru: "Включение Flip Model снижает input lag в DX10/DX11 играх в окне без рамок."
                .to_string(),
            where_to_fix: "Windows · Дисплей → Графика → Стандартные параметры".to_string(),
        },
        None => DiagnosticItem {
            id: "windowed_opt".to_string(),
            title: "Оптимизация игр в окне".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Флаг SwapEffectUpgradeEnable не найден в DirectXUserGlobalSettings."
                .to_string(),
            where_to_fix: "Windows · Дисплей → Графика → Стандартные параметры".to_string(),
        },
    }
}

pub fn eval_monitor_refresh(current_hz: Option<u32>, max_hz: Option<u32>) -> DiagnosticItem {
    match (current_hz, max_hz) {
        (Some(cur), Some(max)) if cur > 0 && max > 0 => {
            if max > cur && max - cur >= 5 {
                DiagnosticItem {
                    id: "monitor_hz".to_string(),
                    title: "Герцовка монитора".to_string(),
                    status: DiagnosticStatus::Warn,
                    current_value: format!("{cur} Гц (макс. {max} Гц)"),
                    summary_ru: "Монитор работает ниже максимальной частоты обновления — проверьте режим дисплея."
                        .to_string(),
                    where_to_fix: "Windows · Дисплей → Расширенные параметры дисплея".to_string(),
                }
            } else {
                DiagnosticItem {
                    id: "monitor_hz".to_string(),
                    title: "Герцовка монитора".to_string(),
                    status: DiagnosticStatus::Ok,
                    current_value: format!("{cur} Гц (макс. {max} Гц)"),
                    summary_ru: "Выбрана максимальная доступная частота обновления монитора."
                        .to_string(),
                    where_to_fix: "Windows".to_string(),
                }
            }
        }
        (Some(cur), _) if cur > 0 => DiagnosticItem {
            id: "monitor_hz".to_string(),
            title: "Герцовка монитора".to_string(),
            status: DiagnosticStatus::Na,
            current_value: format!("{cur} Гц"),
            summary_ru: "Текущая частота определена, но максимальная частота монитора недоступна через WMI."
                .to_string(),
            where_to_fix: "Windows · Дисплей → Расширенные параметры дисплея".to_string(),
        },
        _ => DiagnosticItem {
            id: "monitor_hz".to_string(),
            title: "Герцовка монитора".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Не удалось получить частоту обновления основного дисплея."
                .to_string(),
            where_to_fix: "Windows · Дисплей → Расширенные параметры дисплея".to_string(),
        },
    }
}

pub fn is_h610_chipset(board_product: &str) -> bool {
    let bytes = board_product.as_bytes();
    if bytes.len() < 4 {
        return false;
    }
    for i in 0..=bytes.len() - 4 {
        let is_match = (bytes[i] == b'h' || bytes[i] == b'H')
            && bytes[i + 1] == b'6'
            && bytes[i + 2] == b'1'
            && bytes[i + 3] == b'0';
        if !is_match {
            continue;
        }
        let left_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if !left_ok {
            continue;
        }
        let after = i + 4;
        let right_ok = if after >= bytes.len() {
            true
        } else if !bytes[after].is_ascii_alphanumeric() {
            true
        } else if matches!(bytes[after], b'm' | b'M' | b'i' | b'I') {
            after + 1 >= bytes.len() || !bytes[after + 1].is_ascii_alphanumeric()
        } else {
            false
        };
        if right_ok {
            return true;
        }
    }
    false
}

pub fn eval_ram_xmp_channels(
    ddr_type: &str,
    speed_mts: u32,
    slots_used: u32,
    slots_total: u32,
    board_product: &str,
) -> DiagnosticItem {
    if slots_used == 0 || speed_mts == 0 {
        return DiagnosticItem {
            id: "ram_xmp".to_string(),
            title: "ОЗУ: XMP/EXPO и каналы".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Не удалось определить частоту или конфигурацию слотов оперативной памяти."
                .to_string(),
            where_to_fix: "BIOS · XMP / EXPO".to_string(),
        };
    }

    let ddr_upper = ddr_type.trim().to_ascii_uppercase();
    let ddr_display = if ddr_upper.is_empty() {
        "DDR"
    } else {
        ddr_upper.as_str()
    };

    let h610 = is_h610_chipset(board_product);
    let is_single_channel = slots_used == 1;
    let is_ddr5_jedec = ddr_upper == "DDR5" && speed_mts <= 4800;
    let is_ddr4_jedec = ddr_upper == "DDR4" && speed_mts <= 2400;
    let is_h610_ddr5_4800_limit = h610 && ddr_upper == "DDR5" && speed_mts == 4800;

    let slots_label = if slots_total >= slots_used {
        format!("{slots_used}/{slots_total} слот.")
    } else {
        format!("{slots_used} слот.")
    };
    let current_value = format!("{ddr_display} {speed_mts} MT/s · {slots_label}");

    let mut issues = Vec::new();
    if is_ddr5_jedec && !is_h610_ddr5_4800_limit {
        issues.push("DDR5 на базовых 4800 MT/s (вероятно, выключен XMP/EXPO)");
    } else if is_ddr4_jedec {
        issues.push("DDR4 на базовых 2133–2400 MT/s (вероятно, выключен XMP/DOCP)");
    }
    if is_single_channel {
        issues.push("занят 1 слот (одноканальный режим снижает пропускную способность и 1% low FPS)");
    }

    if !issues.is_empty() {
        DiagnosticItem {
            id: "ram_xmp".to_string(),
            title: "ОЗУ: XMP/EXPO и каналы".to_string(),
            status: DiagnosticStatus::Warn,
            current_value,
            summary_ru: format!("{}.", issues.join("; ")),
            where_to_fix: "BIOS · XMP / EXPO и слоты A2/B2".to_string(),
        }
    } else if is_h610_ddr5_4800_limit {
        DiagnosticItem {
            id: "ram_xmp".to_string(),
            title: "ОЗУ: XMP/EXPO и каналы".to_string(),
            status: DiagnosticStatus::Ok,
            current_value,
            summary_ru: "На чипсете H610 XMP/разгон ОЗУ выше штатного лимита JEDEC процессора не поддерживается; память работает в двухканальном режиме."
                .to_string(),
            where_to_fix: "BIOS".to_string(),
        }
    } else {
        DiagnosticItem {
            id: "ram_xmp".to_string(),
            title: "ОЗУ: XMP/EXPO и каналы".to_string(),
            status: DiagnosticStatus::Ok,
            current_value,
            summary_ru: "Память работает в многоканальном режиме выше базовой JEDEC-частоты."
                .to_string(),
            where_to_fix: "BIOS".to_string(),
        }
    }
}

pub fn parse_nvidia_smi_bar1_and_fb_mib(output: &str) -> (Option<u64>, Option<u64>) {
    let mut section = "";
    let mut bar1_total: Option<u64> = None;
    let mut fb_total: Option<u64> = None;

    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.eq_ignore_ascii_case("BAR1 Memory Usage") {
            section = "bar1";
            continue;
        }
        if line.eq_ignore_ascii_case("FB Memory Usage") {
            section = "fb";
            continue;
        }
        if line.is_empty() || (!line.contains(':') && !line.starts_with("Total")) {
            if !line.contains(':') {
                section = "";
            }
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("Total") {
                let digits: String = v.trim().chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Ok(val) = digits.parse::<u64>() {
                    if section == "bar1" && bar1_total.is_none() {
                        bar1_total = Some(val);
                    } else if section == "fb" && fb_total.is_none() {
                        fb_total = Some(val);
                    }
                }
            }
        }
    }

    (bar1_total, fb_total)
}

pub fn eval_resizable_bar(nvidia_smi_output: Option<&str>) -> DiagnosticItem {
    let Some(text) = nvidia_smi_output else {
        return DiagnosticItem {
            id: "rebar".to_string(),
            title: "Resizable BAR".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Статус ReBAR не удалось безопасно прочитать без nvidia-smi."
                .to_string(),
            where_to_fix: "BIOS · Above 4G Decoding + Re-Size BAR".to_string(),
        };
    };

    let (bar1_mib, fb_mib) = parse_nvidia_smi_bar1_and_fb_mib(text);
    match bar1_mib {
        Some(bar1) if bar1 >= 2048 || fb_mib.is_some_and(|fb| fb > 0 && bar1 * 2 >= fb) => {
            DiagnosticItem {
                id: "rebar".to_string(),
                title: "Resizable BAR".to_string(),
                status: DiagnosticStatus::Ok,
                current_value: format!("Включено (BAR1 {bar1} MiB)"),
                summary_ru: "CPU имеет прямой доступ ко всей видеопамяти GPU."
                    .to_string(),
                where_to_fix: "BIOS".to_string(),
            }
        }
        Some(bar1) if bar1 > 0 && bar1 <= 512 => DiagnosticItem {
            id: "rebar".to_string(),
            title: "Resizable BAR".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: format!("Выключено (BAR1 {bar1} MiB)"),
            summary_ru: "Окно BAR1 ограничено 256 MiB — включение ReBAR ускоряет обмен данными CPU и GPU."
                .to_string(),
            where_to_fix: "BIOS · Above 4G Decoding + Re-Size BAR".to_string(),
        },
        _ => DiagnosticItem {
            id: "rebar".to_string(),
            title: "Resizable BAR".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Не удалось однозначно определить размер окна BAR1 из nvidia-smi."
                .to_string(),
            where_to_fix: "BIOS · Above 4G Decoding + Re-Size BAR".to_string(),
        },
    }
}

pub fn parse_active_power_scheme(raw: Option<&str>) -> Option<(String, String)> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }

    let bytes = text.as_bytes();
    let mut guid = String::new();
    if bytes.len() >= 36 {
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
                if let Ok(found) = std::str::from_utf8(b) {
                    guid = found.to_ascii_lowercase();
                    break;
                }
            }
        }
    }

    let name = match (text.find('('), text.rfind(')')) {
        (Some(open), Some(close)) if close > open + 1 => text[open + 1..close].trim().to_string(),
        _ => String::new(),
    };

    if guid.is_empty() && name.is_empty() {
        None
    } else {
        Some((guid, name))
    }
}

pub fn eval_active_power_scheme(raw: Option<&str>) -> DiagnosticItem {
    let Some((guid, name)) = parse_active_power_scheme(raw) else {
        return DiagnosticItem {
            id: "power_scheme".to_string(),
            title: "Схема электропитания".to_string(),
            status: DiagnosticStatus::Na,
            current_value: "Н/Д".to_string(),
            summary_ru: "Не удалось определить активную схему питания через powercfg."
                .to_string(),
            where_to_fix: "Windows · Панель управления / вкладка Power".to_string(),
        };
    };

    let name_lower = name.to_lowercase();
    let is_power_saver = guid == POWER_SAVER_GUID
        || name_lower.contains("экономия энергии")
        || name_lower.contains("power saver");

    let display = if !name.is_empty() {
        name
    } else {
        guid
    };

    if is_power_saver {
        DiagnosticItem {
            id: "power_scheme".to_string(),
            title: "Схема электропитания".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: display,
            summary_ru: "Активна схема «Экономия энергии» — частоты CPU и отклик в играх ограничены."
                .to_string(),
            where_to_fix: "Windows / вкладка Power в ForceOpti".to_string(),
        }
    } else {
        DiagnosticItem {
            id: "power_scheme".to_string(),
            title: "Схема электропитания".to_string(),
            status: DiagnosticStatus::Ok,
            current_value: display,
            summary_ru: "Схема питания не ограничивает производительность режимом Power Saver."
                .to_string(),
            where_to_fix: "Windows / вкладка Power".to_string(),
        }
    }
}

pub fn detect_overlay_labels<S: AsRef<str>>(process_names: &[S]) -> Vec<String> {
    let mut found = BTreeSet::new();
    for raw in process_names {
        let lower = raw.as_ref().trim().to_ascii_lowercase();
        let label = match lower.as_str() {
            "gamebar.exe" | "gamebarpresencewriter.exe" => Some("Xbox Game Bar"),
            "discord.exe" | "discordptb.exe" | "discordcanary.exe" => Some("Discord"),
            "nvidia overlay.exe" | "nvidia share.exe" | "nvsphelper64.exe" => {
                Some("NVIDIA Overlay")
            }
            "gameoverlayui.exe" => Some("Steam Overlay"),
            "rtss.exe" | "rivatunerstatisticsserver.exe" => Some("RivaTuner (RTSS)"),
            "overwolf.exe" | "overwolfbrowser.exe" => Some("Overwolf"),
            "igoproxy64.exe" => Some("EA Overlay"),
            "uplaywebcore.exe" => Some("Ubisoft Overlay"),
            "amdrsserv.exe" => Some("AMD Overlay"),
            _ => None,
        };
        if let Some(name) = label {
            found.insert(name.to_string());
        }
    }
    found.into_iter().collect()
}

pub fn eval_overlays<S: AsRef<str>>(process_names: &[S]) -> DiagnosticItem {
    let detected = detect_overlay_labels(process_names);
    if detected.is_empty() {
        DiagnosticItem {
            id: "overlays".to_string(),
            title: "Фоновые оверлеи".to_string(),
            status: DiagnosticStatus::Ok,
            current_value: "Не обнаружены".to_string(),
            summary_ru: "Активных процессов игровых оверлеев в памяти не найдено."
                .to_string(),
            where_to_fix: "Приложения".to_string(),
        }
    } else {
        DiagnosticItem {
            id: "overlays".to_string(),
            title: "Фоновые оверлеи".to_string(),
            status: DiagnosticStatus::Warn,
            current_value: detected.join(", "),
            summary_ru: "Оверлеи внедряются в рендер и могут добавлять микрофризы — отключите ненужные в настройках приложений."
                .to_string(),
            where_to_fix: "Настройки приложений (Discord / NVIDIA / Game Bar)".to_string(),
        }
    }
}

pub fn build_diagnostics_from_snapshot<S: AsRef<str>>(
    snapshot: &RawDiagnosticsSnapshot,
    process_names: &[S],
    scanned_at: String,
) -> SystemDiagnostics {
    let items = vec![
        eval_vbs_hvci(
            snapshot.vbs_status,
            snapshot.hvci_running,
            snapshot.hvci_reg,
            snapshot.vbs_reg,
        ),
        eval_hags(snapshot.hags_mode),
        eval_game_mode(snapshot.auto_game_mode, snapshot.allow_auto_game_mode),
        eval_windowed_optimizations(snapshot.dx_user_global_settings.as_deref()),
        eval_monitor_refresh(snapshot.monitor_current_hz, snapshot.monitor_max_hz),
        eval_ram_xmp_channels(
            &snapshot.ram_ddr_type,
            snapshot.ram_speed_mts,
            snapshot.ram_slots_used,
            snapshot.ram_slots_total,
            &snapshot.board_product,
        ),
        eval_resizable_bar(snapshot.nvidia_smi_memory_output.as_deref()),
        eval_active_power_scheme(snapshot.active_power_scheme.as_deref()),
        eval_overlays(process_names),
    ];

    let ok_count = items
        .iter()
        .filter(|i| i.status == DiagnosticStatus::Ok)
        .count();
    let warn_count = items
        .iter()
        .filter(|i| i.status == DiagnosticStatus::Warn)
        .count();
    let na_count = items
        .iter()
        .filter(|i| i.status == DiagnosticStatus::Na)
        .count();

    SystemDiagnostics {
        scanned_at,
        ok_count,
        warn_count,
        na_count,
        items,
    }
}

pub fn run_system_diagnostics() -> Result<SystemDiagnostics, String> {
    let raw_json = powershell::run_powershell_raw(DIAGNOSTICS_COLLECT_SCRIPT)?;
    let mut snapshot: RawDiagnosticsSnapshot = serde_json::from_str(&raw_json)
        .map_err(|err| format!("Не удалось разобрать результаты диагностики: {err}"))?;

    if snapshot.board_product.trim().is_empty() {
        if let Some(specs) = crate::hardware::get_cached_hardware_specs() {
            snapshot.board_product = specs.board.product;
        }
    }

    let sys = System::new_with_specifics(
        RefreshKind::nothing().with_processes(ProcessRefreshKind::nothing()),
    );
    let process_names: Vec<String> = sys
        .processes()
        .values()
        .map(|p| p.name().to_string_lossy().to_string())
        .collect();

    Ok(build_diagnostics_from_snapshot(
        &snapshot,
        &process_names,
        utc_now_iso(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostics_collect_script_parses_in_powershell_51() {
        #[cfg(windows)]
        {
            let tmp_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join("forceopti_diag_syntax_test.ps1");
            std::fs::write(&tmp_path, DIAGNOSTICS_COLLECT_SCRIPT)
                .expect("write temp ps1 for diagnostics syntax check");
            let path_escaped = tmp_path.to_string_lossy().replace('\'', "''");
            let validator = format!(
                "$code = [System.IO.File]::ReadAllText('{path_escaped}', [System.Text.Encoding]::UTF8)\n$t = $null; $e = $null\n[void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$t, [ref]$e)\nif ($e -and $e.Count -gt 0) {{ throw ($e[0].Message) }}\nWrite-Output 'DIAG_SYNTAX_OK'"
            );
            let res = crate::powershell::run_powershell(&validator);
            let _ = std::fs::remove_file(&tmp_path);
            assert!(
                res.success,
                "diagnostics script syntax validation failed: stdout='{}', stderr='{}'",
                res.stdout, res.stderr
            );
            assert_eq!(res.stdout.trim(), "DIAG_SYNTAX_OK");
        }
    }

    #[test]
    fn eval_vbs_hvci_handles_enabled_disabled_and_missing() {
        let on = eval_vbs_hvci(Some(2), Some(true), Some(1), Some(1));
        assert_eq!(on.status, DiagnosticStatus::Warn);
        assert!(on.current_value.contains("Включено"));
        assert!(on.summary_ru.contains("античит"));

        let off = eval_vbs_hvci(Some(0), Some(false), Some(0), Some(0));
        assert_eq!(off.status, DiagnosticStatus::Ok);
        assert_eq!(off.current_value, "Выключено");

        let na = eval_vbs_hvci(None, None, None, None);
        assert_eq!(na.status, DiagnosticStatus::Na);
        assert_eq!(na.current_value, "Н/Д");
    }

    #[test]
    fn eval_hags_game_mode_and_windowed_opt_handle_valid_and_missing() {
        assert_eq!(eval_hags(Some(2)).status, DiagnosticStatus::Ok);
        assert_eq!(eval_hags(Some(1)).status, DiagnosticStatus::Warn);
        assert_eq!(eval_hags(None).status, DiagnosticStatus::Na);

        assert_eq!(eval_game_mode(Some(1), None).status, DiagnosticStatus::Ok);
        assert_eq!(eval_game_mode(Some(0), Some(1)).status, DiagnosticStatus::Warn);
        assert_eq!(eval_game_mode(None, None).status, DiagnosticStatus::Na);

        assert_eq!(
            eval_windowed_optimizations(Some("VRROptimizeEnable=0;SwapEffectUpgradeEnable=1;"))
                .status,
            DiagnosticStatus::Ok
        );
        assert_eq!(
            eval_windowed_optimizations(Some("SwapEffectUpgradeEnable=0;")).status,
            DiagnosticStatus::Warn
        );
        assert_eq!(
            eval_windowed_optimizations(None).status,
            DiagnosticStatus::Na
        );
    }

    #[test]
    fn eval_ram_xmp_warns_on_jedec_ddr5_ddr4_and_single_channel() {
        let ddr5_base = eval_ram_xmp_channels("DDR5", 4800, 2, 4, "PRO B760M-A");
        assert_eq!(ddr5_base.status, DiagnosticStatus::Warn);
        assert!(ddr5_base.summary_ru.contains("XMP/EXPO"));

        let ddr4_base = eval_ram_xmp_channels("DDR4", 2133, 2, 4, "");
        assert_eq!(ddr4_base.status, DiagnosticStatus::Warn);
        assert!(ddr4_base.summary_ru.contains("2133"));

        let ddr4_2400 = eval_ram_xmp_channels("DDR4", 2400, 2, 4, "PRO B660M-A");
        assert_eq!(ddr4_2400.status, DiagnosticStatus::Warn);

        let single_ch = eval_ram_xmp_channels("DDR5", 6000, 1, 4, "ROG STRIX Z790-F");
        assert_eq!(single_ch.status, DiagnosticStatus::Warn);
        assert!(single_ch.summary_ru.contains("одноканальный"));

        let ok_ddr5 = eval_ram_xmp_channels("DDR5", 6000, 2, 4, "PRO B760M-A");
        assert_eq!(ok_ddr5.status, DiagnosticStatus::Ok);

        let na = eval_ram_xmp_channels("", 0, 0, 0, "");
        assert_eq!(na.status, DiagnosticStatus::Na);
    }

    #[test]
    fn eval_ram_xmp_respects_h610_ddr5_4800_limit_and_boundaries() {
        assert!(is_h610_chipset("PRO H610M-G (MS-7D46)"));
        assert!(is_h610_chipset("PRIME H610M-K D4"));
        assert!(is_h610_chipset("H610I-PLUS"));
        assert!(is_h610_chipset("H610"));
        assert!(!is_h610_chipset("PRO H6100M"));
        assert!(!is_h610_chipset("XH610M"));
        assert!(!is_h610_chipset("PRO B760M-A"));
        assert!(!is_h610_chipset(""));

        let h610_dual = eval_ram_xmp_channels("DDR5", 4800, 2, 2, "PRO H610M-G (MS-7D46)");
        assert_eq!(h610_dual.status, DiagnosticStatus::Ok);
        assert!(h610_dual.summary_ru.contains("H610"));

        let h610_single = eval_ram_xmp_channels("DDR5", 4800, 1, 2, "PRO H610M-G (MS-7D46)");
        assert_eq!(h610_single.status, DiagnosticStatus::Warn);
        assert!(h610_single.summary_ru.contains("одноканальный"));

        let b760_dual = eval_ram_xmp_channels("DDR5", 4800, 2, 4, "PRO B760M-A WIFI");
        assert_eq!(b760_dual.status, DiagnosticStatus::Warn);

        let unknown_dual = eval_ram_xmp_channels("DDR5", 4800, 2, 2, "");
        assert_eq!(unknown_dual.status, DiagnosticStatus::Warn);

        let h610_ddr4_2400 = eval_ram_xmp_channels("DDR4", 2400, 2, 2, "PRIME H610M-K D4");
        assert_eq!(h610_ddr4_2400.status, DiagnosticStatus::Warn);
    }

    #[test]
    fn eval_active_power_scheme_handles_russian_and_english_power_saver() {
        let ru_saver = eval_active_power_scheme(Some(
            "GUID схемы питания: a1841308-3541-4fab-bc81-f71556f20b4a  (Экономия энергии)",
        ));
        assert_eq!(ru_saver.status, DiagnosticStatus::Warn);
        assert_eq!(ru_saver.current_value, "Экономия энергии");

        let en_saver = eval_active_power_scheme(Some(
            "Power Scheme GUID: a1841308-3541-4fab-bc81-f71556f20b4a  (Power saver)",
        ));
        assert_eq!(en_saver.status, DiagnosticStatus::Warn);

        let ru_balanced = eval_active_power_scheme(Some(
            "GUID схемы питания: 381b4222-f694-41f0-9685-ff5bb260df2e  (Сбалансированная)",
        ));
        assert_eq!(ru_balanced.status, DiagnosticStatus::Ok);
        assert_eq!(ru_balanced.current_value, "Сбалансированная");

        let na = eval_active_power_scheme(None);
        assert_eq!(na.status, DiagnosticStatus::Na);
    }

    #[test]
    fn eval_resizable_bar_parses_nvidia_smi_and_handles_missing() {
        let rebar_on = "\
==============NVSMI LOG==============
GPU 00000000:01:00.0
    FB Memory Usage
        Total                             : 12288 MiB
    BAR1 Memory Usage
        Total                             : 16384 MiB
        Used                              : 12 MiB
";
        let on = eval_resizable_bar(Some(rebar_on));
        assert_eq!(on.status, DiagnosticStatus::Ok);
        assert!(on.current_value.contains("16384"));

        let rebar_off = "\
    FB Memory Usage
        Total                             : 8192 MiB
    BAR1 Memory Usage
        Total                             : 256 MiB
";
        let off = eval_resizable_bar(Some(rebar_off));
        assert_eq!(off.status, DiagnosticStatus::Warn);

        let na = eval_resizable_bar(None);
        assert_eq!(na.status, DiagnosticStatus::Na);
    }

    #[test]
    fn eval_monitor_refresh_and_overlays() {
        let low_hz = eval_monitor_refresh(Some(60), Some(144));
        assert_eq!(low_hz.status, DiagnosticStatus::Warn);

        let ok_hz = eval_monitor_refresh(Some(144), Some(144));
        assert_eq!(ok_hz.status, DiagnosticStatus::Ok);

        let na_hz = eval_monitor_refresh(None, None);
        assert_eq!(na_hz.status, DiagnosticStatus::Na);

        let overlays = eval_overlays(&[
            "explorer.exe",
            "Discord.exe",
            "NVIDIA Overlay.exe",
            "GameBar.exe",
            "Discord.exe",
        ]);
        assert_eq!(overlays.status, DiagnosticStatus::Warn);
        assert_eq!(
            overlays.current_value,
            "Discord, NVIDIA Overlay, Xbox Game Bar"
        );

        let clean = eval_overlays(&["explorer.exe", "svchost.exe"]);
        assert_eq!(clean.status, DiagnosticStatus::Ok);
    }

    #[test]
    fn build_diagnostics_aggregates_counts_for_all_nine_checks() {
        let snap = RawDiagnosticsSnapshot {
            vbs_status: Some(0),
            hvci_running: Some(false),
            hags_mode: Some(2),
            auto_game_mode: Some(1),
            dx_user_global_settings: Some("SwapEffectUpgradeEnable=1;".to_string()),
            monitor_current_hz: Some(240),
            monitor_max_hz: Some(240),
            ram_ddr_type: "DDR5".to_string(),
            ram_speed_mts: 4800,
            ram_slots_used: 2,
            ram_slots_total: 4,
            nvidia_smi_memory_output: None,
            active_power_scheme: Some(
                "GUID схемы питания: a1841308-3541-4fab-bc81-f71556f20b4a  (Экономия энергии)"
                    .to_string(),
            ),
            ..Default::default()
        };
        let result =
            build_diagnostics_from_snapshot(&snap, &["explorer.exe"], "2026-12-28T00:00:00Z".into());
        assert_eq!(result.items.len(), 9);
        assert_eq!(result.ok_count, 6);
        assert_eq!(result.warn_count, 2);
        assert_eq!(result.na_count, 1);
    }
}
