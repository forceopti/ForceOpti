use std::sync::{Mutex, OnceLock};

use crate::baseline::utc_now_iso;
use crate::models::HardwareSpecs;
use crate::powershell;

static HARDWARE_CACHE: OnceLock<Mutex<Option<HardwareSpecs>>> = OnceLock::new();

const HARDWARE_COLLECT_SCRIPT: &str = r#"
$proc = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$cpuObj = [pscustomobject]@{
  name = if ($proc -and $proc.Name) { ($proc.Name -replace '\s+', ' ').Trim() } else { 'Неизвестный CPU' }
  physical_cores = if ($proc -and $proc.NumberOfCores) { [uint32]$proc.NumberOfCores } else { [uint32]0 }
  logical_threads = if ($proc -and $proc.NumberOfLogicalProcessors) { [uint32]$proc.NumberOfLogicalProcessors } else { [uint32]0 }
  base_clock_mhz = if ($proc -and $proc.MaxClockSpeed) { [uint32]$proc.MaxClockSpeed } else { [uint32]0 }
}

$nvidiaMap = @{}
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $nvLines = @(nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits 2>$null)
  foreach ($line in $nvLines) {
    if ($line -match '^\s*(.+?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(.+?)\s*$') {
      $nvName = $Matches[1].Trim().ToLowerInvariant()
      $nvMb = [double]$Matches[2]
      $nvidiaMap[$nvName] = [pscustomobject]@{
        vram_gb = [Math]::Round($nvMb / 1024.0, 2)
        driver = $Matches[3].Trim()
      }
    }
  }
}

$regVramMap = @{}
$gpuClassRoot = 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
if (Test-Path $gpuClassRoot) {
  foreach ($sub in Get-ChildItem -Path $gpuClassRoot -ErrorAction SilentlyContinue) {
    if ($sub.PSChildName -match '^\d{4}$') {
      $props = Get-ItemProperty -Path $sub.PSPath -ErrorAction SilentlyContinue
      if ($props) {
        $desc = [string]$props.DriverDesc
        $qw = $props.'HardwareInformation.qwMemorySize'
        if ($desc -and $null -ne $qw) {
          $bytes = [uint64]0
          if ($qw -is [byte[]] -and $qw.Length -ge 8) {
            $bytes = [BitConverter]::ToUInt64($qw, 0)
          } elseif ($qw -is [int64] -or $qw -is [uint64] -or $qw -is [int32] -or $qw -is [uint32]) {
            $bytes = [uint64]$qw
          }
          if ($bytes -gt 0) {
            $regVramMap[$desc.Trim().ToLowerInvariant()] = [Math]::Round($bytes / 1GB, 2)
          }
        }
      }
    }
  }
}

$gpus = @()
foreach ($g in @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue)) {
  $gName = if ($g.Name) { $g.Name.Trim() } else { 'Видеоадаптер' }
  $key = $gName.ToLowerInvariant()
  $driver = if ($g.DriverVersion) { $g.DriverVersion.Trim() } else { '—' }
  $vramGb = 0.0
  $vramSrc = 'WMI'
  if ($nvidiaMap.ContainsKey($key)) {
    $vramGb = $nvidiaMap[$key].vram_gb
    $driver = $nvidiaMap[$key].driver
    $vramSrc = 'nvidia-smi'
  } elseif ($regVramMap.ContainsKey($key)) {
    $vramGb = $regVramMap[$key]
    $vramSrc = 'Registry 64-bit'
  } elseif ($g.AdapterRAM) {
    $vramGb = [Math]::Round(([double]$g.AdapterRAM) / 1GB, 2)
    $vramSrc = 'WMI AdapterRAM'
  }
  $gpus += [pscustomobject]@{
    name = $gName
    driver_version = $driver
    vram_gb = [double]$vramGb
    vram_source = $vramSrc
  }
}

$dimms = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue)
$arr = Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue | Select-Object -First 1
$ramBytes = [uint64]0
$speeds = @()
$ddrTypes = @()
foreach ($d in $dimms) {
  if ($d.Capacity) { $ramBytes += [uint64]$d.Capacity }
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
$channelsLabel = if ($slotsUsed -ge 4) { 'Dual / Multi' } elseif ($slotsUsed -ge 2) { 'Dual Channel' } elseif ($slotsUsed -eq 1) { 'Single Channel' } else { '—' }
$ramObj = [pscustomobject]@{
  total_gb = [Math]::Round($ramBytes / 1GB, 1)
  slots_used = $slotsUsed
  slots_total = $slotsTotal
  channels_label = $channelsLabel
  ddr_type = if ($ddrTypes.Count -gt 0) { $ddrTypes[0] } else { 'DDR' }
  speed_mts = if ($speeds.Count -gt 0) { [uint32](($speeds | Measure-Object -Maximum).Maximum) } else { [uint32]0 }
}

$board = Get-CimInstance Win32_BaseBoard -ErrorAction SilentlyContinue | Select-Object -First 1
$bios = Get-CimInstance Win32_BIOS -ErrorAction SilentlyContinue | Select-Object -First 1
$biosDate = '—'
if ($bios -and $bios.ReleaseDate) {
  try { $biosDate = ([datetime]$bios.ReleaseDate).ToString('yyyy-MM-dd') } catch { $biosDate = [string]$bios.ReleaseDate }
}
$boardObj = [pscustomobject]@{
  manufacturer = if ($board -and $board.Manufacturer) { $board.Manufacturer.Trim() } else { '—' }
  product = if ($board -and $board.Product) { $board.Product.Trim() } else { '—' }
  bios_version = if ($bios -and $bios.SMBIOSBIOSVersion) { $bios.SMBIOSBIOSVersion.Trim() } else { '—' }
  bios_date = $biosDate
}

$disks = @()
$physDisks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue)
if ($physDisks.Count -gt 0) {
  foreach ($pd in $physDisks) {
    $bus = [string]$pd.BusType
    $media = [string]$pd.MediaType
    $kindLabel = if ($bus -eq 'NVMe') { 'NVMe' } elseif ($media -eq 'SSD') { 'SSD' } elseif ($media -eq 'HDD') { 'HDD' } elseif ($media) { $media } else { 'Disk' }
    $letters = @()
    $freeBytes = [uint64]0
    try {
      $diskObj = Get-Disk -Number $pd.DeviceId -ErrorAction SilentlyContinue
      if ($diskObj) {
        foreach ($part in @(Get-Partition -DiskNumber $diskObj.Number -ErrorAction SilentlyContinue)) {
          if ($part.DriveLetter) {
            $dl = [string]$part.DriveLetter
            $letters += ($dl + ':')
            $vol = Get-Volume -DriveLetter $part.DriveLetter -ErrorAction SilentlyContinue
            if ($vol -and $vol.SizeRemaining) { $freeBytes += [uint64]$vol.SizeRemaining }
          }
        }
      }
    } catch {}
    $disks += [pscustomobject]@{
      model = if ($pd.FriendlyName) { $pd.FriendlyName.Trim() } else { 'Накопитель' }
      media_type = $kindLabel
      total_gb = if ($pd.Size) { [Math]::Round(([double]$pd.Size) / 1GB, 1) } else { 0.0 }
      free_gb = [Math]::Round(([double]$freeBytes) / 1GB, 1)
      drive_letters = if ($letters.Count -gt 0) { ($letters -join ', ') } else { '—' }
    }
  }
}

$monitors = @()
$vcPrimary = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.CurrentHorizontalResolution -and $_.CurrentVerticalResolution } | Select-Object -First 1
$wmiMons = @(Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorID -ErrorAction SilentlyContinue)
if ($wmiMons.Count -gt 0) {
  foreach ($m in $wmiMons) {
    $mName = ''
    if ($m.UserFriendlyName) {
      $chars = @($m.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ })
      $mName = (-join $chars).Trim()
    }
    if (-not $mName) { $mName = 'Монитор' }
    $monitors += [pscustomobject]@{
      name = $mName
      width = if ($vcPrimary) { [uint32]$vcPrimary.CurrentHorizontalResolution } else { [uint32]0 }
      height = if ($vcPrimary) { [uint32]$vcPrimary.CurrentVerticalResolution } else { [uint32]0 }
      refresh_hz = if ($vcPrimary -and $vcPrimary.CurrentRefreshRate) { [uint32]$vcPrimary.CurrentRefreshRate } else { [uint32]0 }
    }
  }
} elseif ($vcPrimary) {
  $monitors += [pscustomobject]@{
    name = 'Основной дисплей'
    width = [uint32]$vcPrimary.CurrentHorizontalResolution
    height = [uint32]$vcPrimary.CurrentVerticalResolution
    refresh_hz = if ($vcPrimary.CurrentRefreshRate) { [uint32]$vcPrimary.CurrentRefreshRate } else { [uint32]0 }
  }
}

$bats = @(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue)
$enc = Get-CimInstance Win32_SystemEnclosure -ErrorAction SilentlyContinue | Select-Object -First 1
$laptopChassis = @(8, 9, 10, 11, 12, 14, 18, 21, 30, 31, 32)
$isLaptop = ($bats.Count -gt 0)
if (-not $isLaptop -and $enc -and $enc.ChassisTypes) {
  foreach ($ct in $enc.ChassisTypes) {
    if ($laptopChassis -contains [int]$ct) { $isLaptop = $true }
  }
}
$onBattery = $false
foreach ($b in $bats) {
  if ($b.BatteryStatus -and [int]$b.BatteryStatus -eq 1) { $onBattery = $true }
}

$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue | Select-Object -First 1
$cv = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
$dispVer = if ($cv -and $cv.DisplayVersion) { [string]$cv.DisplayVersion } else { '' }
$ubr = if ($cv -and $null -ne $cv.UBR) { '.' + [string]$cv.UBR } else { '' }
$buildNum = if ($os -and $os.BuildNumber) { [string]$os.BuildNumber + $ubr } else { '—' }
$osObj = [pscustomobject]@{
  caption = if ($os -and $os.Caption) { $os.Caption.Trim() } else { 'Microsoft Windows' }
  display_version = $dispVer
  build_number = $buildNum
}

$out = [pscustomobject]@{
  collected_at = ''
  device_type = if ($isLaptop) { 'Laptop' } else { 'Desktop' }
  on_battery = [bool]$onBattery
  cpu = $cpuObj
  gpus = @($gpus)
  ram = $ramObj
  board = $boardObj
  disks = @($disks)
  monitors = @($monitors)
  os = $osObj
}
ConvertTo-Json -InputObject $out -Compress -Depth 5
"#;

pub fn get_hardware_specs(force_refresh: bool) -> Result<HardwareSpecs, String> {
    let cache = HARDWARE_CACHE.get_or_init(|| Mutex::new(None));
    if !force_refresh {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(specs) = guard.as_ref() {
            return Ok(specs.clone());
        }
    }

    let raw_json = powershell::run_powershell_raw(HARDWARE_COLLECT_SCRIPT)?;
    let mut specs: HardwareSpecs = serde_json::from_str(&raw_json)
        .map_err(|err| format!("Не удалось разобрать паспорт железа: {err}"))?;
    specs.collected_at = utc_now_iso();

    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(specs.clone());
    Ok(specs)
}

pub fn get_cached_hardware_specs() -> Option<HardwareSpecs> {
    let cache = HARDWARE_CACHE.get_or_init(|| Mutex::new(None));
    let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    guard.clone()
}

#[cfg(test)]
mod tests {
    use super::HARDWARE_COLLECT_SCRIPT;

    #[test]
    fn hardware_collect_script_parses_in_powershell_51() {
        #[cfg(windows)]
        {
            let tmp_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join("forceopti_hw_syntax_test.ps1");
            std::fs::write(&tmp_path, HARDWARE_COLLECT_SCRIPT)
                .expect("write temp ps1 for syntax check");
            let path_escaped = tmp_path.to_string_lossy().replace('\'', "''");
            let validator = format!(
                "$code = [System.IO.File]::ReadAllText('{path_escaped}', [System.Text.Encoding]::UTF8)\n$t = $null; $e = $null\n[void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$t, [ref]$e)\nif ($e -and $e.Count -gt 0) {{ throw ($e[0].Message) }}\nWrite-Output 'HW_SYNTAX_OK'"
            );
            let res = crate::powershell::run_powershell(&validator);
            let _ = std::fs::remove_file(&tmp_path);
            assert!(
                res.success,
                "hardware script syntax validation failed: stdout='{}', stderr='{}'",
                res.stdout, res.stderr
            );
            assert_eq!(res.stdout.trim(), "HW_SYNTAX_OK");
        }
    }
}
