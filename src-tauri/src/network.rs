use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Deserialize;

use crate::baseline::{self, utc_now_iso};
use crate::models::{
    CommandResult, NetworkAdapterInfo, NetworkOverview, NetworkPingReport, NetworkTweakItem,
    PingTargetResult, TweakKind, VerifyStatus,
};
use crate::powershell;
use crate::tweaks::classify_verify_status;

const SKIP_OUTPUT_PREFIX: &str = "FORCEOPTI_SKIP:";

struct NetworkTweakDef {
    id: &'static str,
    title: &'static str,
    description: &'static str,
    apply_cmd: &'static str,
    revert_cmd: &'static str,
    check_cmd: &'static str,
}

const NETWORK_TWEAKS: &[NetworkTweakDef] = &[
    NetworkTweakDef {
        id: "net_disable_nagle",
        title: "Отключение алгоритма Nagle (TCPNoDelay / TcpAckFrequency)",
        description: "Выставляет TcpAckFrequency = 1 и TCPNoDelay = 1 для активных физических сетевых интерфейсов, снижая задержку отправки мелких TCP-пакетов в играх.",
        apply_cmd: r#"$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; $adapters = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and $_.InterfaceGuid -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) }); if ($adapters.Count -eq 0) { Write-Output 'FORCEOPTI_SKIP:Активные физические сетевые интерфейсы не найдены — пропуск без изменений.' } else { $updated = 0; foreach ($a in $adapters) { $p = "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\$($a.InterfaceGuid)"; if (Test-Path -LiteralPath $p) { Set-ItemProperty -LiteralPath $p -Name 'TcpAckFrequency' -Type DWord -Value 1 -ErrorAction Stop; Set-ItemProperty -LiteralPath $p -Name 'TCPNoDelay' -Type DWord -Value 1 -ErrorAction Stop; $updated++ } }; if ($updated -eq 0) { Write-Output 'FORCEOPTI_SKIP:Разделы реестра для активных физических интерфейсов не найдены.' } else { Write-Output ("Алгоритм Nagle отключён для физических интерфейсов: " + $updated) } }"#,
        revert_cmd: r#"$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; $adapters = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and $_.InterfaceGuid -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) }); $removed = 0; foreach ($a in $adapters) { $p = "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\$($a.InterfaceGuid)"; if (Test-Path -LiteralPath $p) { $props = Get-ItemProperty -LiteralPath $p -ErrorAction SilentlyContinue; foreach ($n in @('TcpAckFrequency','TCPNoDelay')) { if ($null -ne $props.$n) { Remove-ItemProperty -LiteralPath $p -Name $n -ErrorAction Stop; $removed++ } } } }; Write-Output ("Параметры Nagle удалены (возврат к стандартному поведению Windows): " + $removed)"#,
        check_cmd: r#"$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; $adapters = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and $_.InterfaceGuid -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) }); $checked = 0; $allOk = $true; foreach ($a in $adapters) { $p = "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\$($a.InterfaceGuid)"; if (Test-Path -LiteralPath $p) { $checked++; $k = Get-ItemProperty -LiteralPath $p -ErrorAction SilentlyContinue; if ($null -eq $k -or $null -eq $k.TcpAckFrequency -or $null -eq $k.TCPNoDelay -or [int]$k.TcpAckFrequency -ne 1 -or [int]$k.TCPNoDelay -ne 1) { $allOk = $false } } }; ($checked -gt 0) -and $allOk"#,
    },
    NetworkTweakDef {
        id: "net_disable_power_saving",
        title: "Отключение энергосбережения сетевой карты (фикс обрывов)",
        description: "Выключает Energy-Efficient Ethernet (EEE), Power Saving Mode и отключение питания активного физического адаптера, устраняя кратковременные обрывы связи.",
        apply_cmd: r#"$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); if (-not $isAdmin) { throw 'Недостаточно прав: для изменения энергосбережения сетевой карты требуются права администратора.' }; $vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object -Property RouteMetric | Select-Object -First 1; $routeAdapter = if ($route) { Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1 } else { $null }; $adapter = if ($routeAdapter -and $routeAdapter.Status -eq 'Up' -and $routeAdapter.HardwareInterface -eq $true -and ($routeAdapter.Name -notmatch $vp) -and ($routeAdapter.InterfaceDescription -notmatch $vp)) { $routeAdapter } else { Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) } | Sort-Object -Property Speed -Descending | Select-Object -First 1 }; if (-not $adapter) { Write-Output 'FORCEOPTI_SKIP:Активный физический сетевой адаптер не найден — пропуск без изменений.' } else { $changed = 0; $deniedErr = $null; $props = @(Get-NetAdapterAdvancedProperty -Name $adapter.Name -ErrorAction SilentlyContinue | Where-Object { $_.RegistryKeyword -in @('*EEE','EEE','EEELinkAdvertisement','AdvancedEEE','EnergyEfficientEthernet','GreenEthernet','PowerSavingMode','PowerSaveMode','*SelectiveSuspend','GigaLite','AutoDisableGigabit','UltraLowPowerMode') -or $_.DisplayName -match 'Energy[- ]Efficient|Green Ethernet|Power Saving|Энергосберег|Режим энергосбережения' }); foreach ($prop in $props) { try { Set-NetAdapterAdvancedProperty -Name $adapter.Name -RegistryKeyword $prop.RegistryKeyword -RegistryValue '0' -NoRestart -ErrorAction Stop; $changed++ } catch { if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'Access is denied|Unauthorized|Отказано в доступе|0x80070005') { $deniedErr = $_.Exception.Message } } }; try { $pm = Get-NetAdapterPowerManagement -Name $adapter.Name -ErrorAction SilentlyContinue; if ($pm -and $null -ne $pm.DeviceSleepOnDisconnect -and ([string]$pm.DeviceSleepOnDisconnect -ne 'Unsupported')) { Set-NetAdapterPowerManagement -Name $adapter.Name -DeviceSleepOnDisconnect Disabled -NoRestart -ErrorAction Stop | Out-Null; $changed++ } } catch { if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'Access is denied|Unauthorized|Отказано в доступе|0x80070005') { $deniedErr = $_.Exception.Message } }; try { if ($adapter.PnPDeviceID) { $pnpPrefix = $adapter.PnPDeviceID.ToLowerInvariant(); $wmiItems = @(Get-CimInstance -Namespace 'root\wmi' -ClassName 'MSPower_DeviceEnable' -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -and $_.InstanceName.ToLowerInvariant().StartsWith($pnpPrefix) }); foreach ($item in $wmiItems) { Set-CimInstance -InputObject $item -Property @{ Enable = $false } -ErrorAction Stop; $changed++ } } } catch { if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'Access is denied|Unauthorized|Отказано в доступе|0x80070005') { $deniedErr = $_.Exception.Message } }; if ($changed -eq 0 -and $deniedErr) { throw ("Отказано в доступе при изменении энергосбережения адаптера: " + $deniedErr) } elseif ($changed -eq 0) { Write-Output ("FORCEOPTI_SKIP:На адаптере '" + $adapter.Name + "' не обнаружено изменяемых параметров энергосбережения — пропуск без изменений.") } else { Write-Output ("Энергосбережение отключено на адаптере '" + $adapter.Name + "' (изменено параметров: " + $changed + ").") } }"#,
        revert_cmd: r#"$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); if (-not $isAdmin) { throw 'Недостаточно прав: для изменения энергосбережения сетевой карты требуются права администратора.' }; $vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object -Property RouteMetric | Select-Object -First 1; $routeAdapter = if ($route) { Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1 } else { $null }; $adapter = if ($routeAdapter -and $routeAdapter.Status -eq 'Up' -and $routeAdapter.HardwareInterface -eq $true -and ($routeAdapter.Name -notmatch $vp) -and ($routeAdapter.InterfaceDescription -notmatch $vp)) { $routeAdapter } else { Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) } | Sort-Object -Property Speed -Descending | Select-Object -First 1 }; if (-not $adapter) { Write-Output 'Активный физический сетевой адаптер не найден.' } else { $changed = 0; $deniedErr = $null; $props = @(Get-NetAdapterAdvancedProperty -Name $adapter.Name -ErrorAction SilentlyContinue | Where-Object { $_.RegistryKeyword -in @('*EEE','EEE','EEELinkAdvertisement','AdvancedEEE','EnergyEfficientEthernet','GreenEthernet','PowerSavingMode','PowerSaveMode','*SelectiveSuspend','GigaLite','AutoDisableGigabit','UltraLowPowerMode') -or $_.DisplayName -match 'Energy[- ]Efficient|Green Ethernet|Power Saving|Энергосберег|Режим энергосбережения' }); foreach ($prop in $props) { try { Set-NetAdapterAdvancedProperty -Name $adapter.Name -RegistryKeyword $prop.RegistryKeyword -RegistryValue '1' -NoRestart -ErrorAction Stop; $changed++ } catch { if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'Access is denied|Unauthorized|Отказано в доступе|0x80070005') { $deniedErr = $_.Exception.Message } } }; try { $pm = Get-NetAdapterPowerManagement -Name $adapter.Name -ErrorAction SilentlyContinue; if ($pm -and $null -ne $pm.DeviceSleepOnDisconnect -and ([string]$pm.DeviceSleepOnDisconnect -ne 'Unsupported')) { Set-NetAdapterPowerManagement -Name $adapter.Name -DeviceSleepOnDisconnect Enabled -NoRestart -ErrorAction Stop | Out-Null; $changed++ } } catch { if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'Access is denied|Unauthorized|Отказано в доступе|0x80070005') { $deniedErr = $_.Exception.Message } }; try { if ($adapter.PnPDeviceID) { $pnpPrefix = $adapter.PnPDeviceID.ToLowerInvariant(); $wmiItems = @(Get-CimInstance -Namespace 'root\wmi' -ClassName 'MSPower_DeviceEnable' -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -and $_.InstanceName.ToLowerInvariant().StartsWith($pnpPrefix) }); foreach ($item in $wmiItems) { Set-CimInstance -InputObject $item -Property @{ Enable = $true } -ErrorAction Stop; $changed++ } } } catch { if ($_.CategoryInfo.Category -eq 'PermissionDenied' -or $_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'Access is denied|Unauthorized|Отказано в доступе|0x80070005') { $deniedErr = $_.Exception.Message } }; if ($changed -eq 0 -and $deniedErr) { throw ("Отказано в доступе при откате энергосбережения адаптера: " + $deniedErr) }; Write-Output ("Энергосбережение адаптера '" + $adapter.Name + "' возвращено к стандартным значениям (обновлено параметров: " + $changed + ").") }"#,
        check_cmd: r#"$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object -Property RouteMetric | Select-Object -First 1; $routeAdapter = if ($route) { Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1 } else { $null }; $adapter = if ($routeAdapter -and $routeAdapter.Status -eq 'Up' -and $routeAdapter.HardwareInterface -eq $true -and ($routeAdapter.Name -notmatch $vp) -and ($routeAdapter.InterfaceDescription -notmatch $vp)) { $routeAdapter } else { Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) } | Sort-Object -Property Speed -Descending | Select-Object -First 1 }; if (-not $adapter) { $false } else { $foundAny = $false; $allDisabled = $true; $props = @(Get-NetAdapterAdvancedProperty -Name $adapter.Name -ErrorAction SilentlyContinue | Where-Object { $_.RegistryKeyword -in @('*EEE','EEE','EEELinkAdvertisement','AdvancedEEE','EnergyEfficientEthernet','GreenEthernet','PowerSavingMode','PowerSaveMode','*SelectiveSuspend','GigaLite','AutoDisableGigabit','UltraLowPowerMode') -or $_.DisplayName -match 'Energy[- ]Efficient|Green Ethernet|Power Saving|Энергосберег|Режим энергосбережения' }); if ($props.Count -gt 0) { $foundAny = $true; if (@($props | Where-Object { [string]$_.RegistryValue -ne '0' }).Count -gt 0) { $allDisabled = $false } }; if ($adapter.PnPDeviceID) { $pnpPrefix = $adapter.PnPDeviceID.ToLowerInvariant(); $wmiItems = @(Get-CimInstance -Namespace 'root\wmi' -ClassName 'MSPower_DeviceEnable' -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -and $_.InstanceName.ToLowerInvariant().StartsWith($pnpPrefix) }); if ($wmiItems.Count -gt 0) { $foundAny = $true; if (@($wmiItems | Where-Object { $_.Enable -eq $true }).Count -gt 0) { $allDisabled = $false } } }; $foundAny -and $allDisabled }"#,
    },
    NetworkTweakDef {
        id: "net_disable_throttling",
        title: "Отключение Network Throttling Windows",
        description: "Выставляет NetworkThrottlingIndex = 0xffffffff в Multimedia\\SystemProfile, снимая ограничение сетевого трафика при активном мультимедиа.",
        apply_cmd: r#"reg add "HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile" /v NetworkThrottlingIndex /t REG_DWORD /d 0xffffffff /f | Out-Null; if ($LASTEXITCODE -ne 0) { throw "reg.exe завершился с кодом $LASTEXITCODE. Требуются права администратора." }; Write-Output 'NetworkThrottlingIndex установлен в 0xffffffff (троттлинг сети отключён).'"#,
        revert_cmd: r#"$p = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'; Set-ItemProperty -LiteralPath $p -Name 'NetworkThrottlingIndex' -Type DWord -Value 10 -ErrorAction Stop; Write-Output 'NetworkThrottlingIndex возвращён к стандартному значению 10.'"#,
        check_cmd: r#"$v = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile' -Name 'NetworkThrottlingIndex' -ErrorAction SilentlyContinue).NetworkThrottlingIndex; ($null -ne $v) -and (([int64]$v -eq -1) -or ([int64]$v -eq 4294967295))"#,
    },
];

const GET_NETWORK_ADAPTER_SCRIPT: &str = r#"
$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'
function Test-IsVirtualAdapter {
  param($a)
  if (-not $a) { return $true }
  if (-not $a.HardwareInterface) { return $true }
  if (([string]$a.Name -match $vp) -or ([string]$a.InterfaceDescription -match $vp)) { return $true }
  return $false
}

$routes = @(Get-NetRoute -ErrorAction SilentlyContinue | Where-Object {
  $_.DestinationPrefix -in @('0.0.0.0/0','0.0.0.0/1','128.0.0.0/1')
} | Sort-Object -Property @{Expression={ if ($_.DestinationPrefix -eq '0.0.0.0/0') { 1 } else { 0 } }}, RouteMetric, InterfaceMetric)
$routeAdapter = $null
$vpnTunActive = $false
$vpnTunName = $null

foreach ($r in $routes) {
  $cand = Get-NetAdapter -InterfaceIndex $r.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cand -and $cand.Status -eq 'Up') {
    if (-not $routeAdapter) { $routeAdapter = $cand }
    if (Test-IsVirtualAdapter $cand) {
      $vpnTunActive = $true
      if (-not $vpnTunName) { $vpnTunName = [string]$cand.Name }
    }
  }
}

$adapter = $null
if ($routeAdapter -and (-not (Test-IsVirtualAdapter $routeAdapter))) {
  $adapter = $routeAdapter
}
if (-not $adapter) {
  $adapter = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {
    $_.Status -eq 'Up' -and (-not (Test-IsVirtualAdapter $_))
  } | Sort-Object -Property Speed -Descending | Select-Object -First 1
}
if (-not $adapter) {
  Write-Output 'null'
  exit 0
}

$phys = [string]$adapter.PhysicalMediaType
$connType = 'Other'
if ($phys -match '802\.11|Wireless|Wi-Fi' -or $adapter.Name -match 'Wi-Fi|WLAN|Wireless' -or $adapter.InterfaceDescription -match 'Wi-Fi|Wireless|802\.11') {
  $connType = 'Wi-Fi'
} elseif ($phys -match '802\.3|Ethernet' -or $adapter.Name -match 'Ethernet|Локальн' -or $adapter.InterfaceDescription -match 'Ethernet|GbE|LAN|PCIe') {
  $connType = 'Ethernet'
}

$driverVer = if ($adapter.DriverVersion) { [string]$adapter.DriverVersion } else { '' }
$driverDateStr = $null
$rawDate = $adapter.DriverDate
if ($rawDate -is [datetime]) {
  $driverDateStr = $rawDate.ToString('yyyy-MM-dd')
} elseif ($rawDate) {
  $parsedDate = [datetime]::MinValue
  if ([datetime]::TryParse([string]$rawDate, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$parsedDate) -or [datetime]::TryParse([string]$rawDate, [ref]$parsedDate)) {
    $driverDateStr = $parsedDate.ToString('yyyy-MM-dd')
  }
}

if ((-not $driverVer -or -not $driverDateStr) -and $adapter.PnPDeviceID) {
  $pnpId = $adapter.PnPDeviceID.Replace("'", "''")
  $drv = Get-CimInstance Win32_PnPSignedDriver -Filter "DeviceID='$pnpId'" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($drv) {
    if (-not $driverVer -and $drv.DriverVersion) { $driverVer = [string]$drv.DriverVersion }
    if (-not $driverDateStr -and $drv.DriverDate) {
      if ($drv.DriverDate -is [datetime]) {
        $driverDateStr = $drv.DriverDate.ToString('yyyy-MM-dd')
      }
    }
  }
}

$advProps = @(Get-NetAdapterAdvancedProperty -Name $adapter.Name -ErrorAction SilentlyContinue)
$eeeProps = @($advProps | Where-Object {
  $_.RegistryKeyword -in @('*EEE','EEE','EEELinkAdvertisement','AdvancedEEE','EnergyEfficientEthernet','GreenEthernet') -or
  $_.DisplayName -match 'Energy[- ]Efficient|Green Ethernet|Энергосберег'
})
$eeeEnabled = $null
if ($eeeProps.Count -gt 0) {
  $eeeEnabled = [bool](@($eeeProps | Where-Object { [string]$_.RegistryValue -ne '0' }).Count -gt 0)
}

$psProps = @($advProps | Where-Object {
  $_.RegistryKeyword -in @('PowerSavingMode','PowerSaveMode','*SelectiveSuspend','GigaLite','AutoDisableGigabit','UltraLowPowerMode') -or
  $_.DisplayName -match 'Power Saving|Режим энергосбережения|Энергосбережение при простое'
})
$powerSavingEnabled = $null
if ($psProps.Count -gt 0) {
  $powerSavingEnabled = [bool](@($psProps | Where-Object { [string]$_.RegistryValue -ne '0' }).Count -gt 0)
}

if ($adapter.PnPDeviceID) {
  $pnpPrefix = $adapter.PnPDeviceID.ToLowerInvariant()
  $wmiPower = @(Get-CimInstance -Namespace 'root\wmi' -ClassName 'MSPower_DeviceEnable' -ErrorAction SilentlyContinue | Where-Object {
    $_.InstanceName -and $_.InstanceName.ToLowerInvariant().StartsWith($pnpPrefix)
  })
  if ($wmiPower.Count -gt 0) {
    $wmiEnabled = [bool](@($wmiPower | Where-Object { $_.Enable -eq $true }).Count -gt 0)
    if ($null -eq $powerSavingEnabled) {
      $powerSavingEnabled = $wmiEnabled
    } elseif ($wmiEnabled) {
      $powerSavingEnabled = $true
    }
  }
}

$dnsServers = @()
$dnsObj = Get-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1
if ($dnsObj -and $dnsObj.ServerAddresses) {
  $dnsServers = @($dnsObj.ServerAddresses | Where-Object { $_ } | ForEach-Object { [string]$_ })
}

$isDhcpDns = $true
if ($adapter.InterfaceGuid) {
  $ifKey = "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\$($adapter.InterfaceGuid)"
  $ns = (Get-ItemProperty -LiteralPath $ifKey -Name 'NameServer' -ErrorAction SilentlyContinue).NameServer
  if ($ns -and ([string]$ns).Trim().Length -gt 0) {
    $isDhcpDns = $false
  }
}

$out = [pscustomobject]@{
  name = [string]$adapter.Name
  interface_description = [string]$adapter.InterfaceDescription
  interface_index = [int]$adapter.ifIndex
  connection_type = $connType
  link_speed = if ($adapter.LinkSpeed) { [string]$adapter.LinkSpeed } else { 'н/д' }
  driver_version = if ($driverVer) { $driverVer } else { 'н/д' }
  driver_date = $driverDateStr
  eee_enabled = $eeeEnabled
  power_saving_enabled = $powerSavingEnabled
  dns_servers = @($dnsServers)
  is_dhcp_dns = [bool]$isDhcpDns
  vpn_tun_active = [bool]$vpnTunActive
  vpn_tun_adapter = $vpnTunName
}
ConvertTo-Json -InputObject $out -Compress -Depth 3
"#;

const RUN_PING_TEST_SCRIPT: &str = r#"
$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\bTUN\b|\bTAP\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'
$vpnTunActive = $false
$routes = @(Get-NetRoute -ErrorAction SilentlyContinue | Where-Object {
  $_.DestinationPrefix -in @('0.0.0.0/0','0.0.0.0/1','128.0.0.0/1')
} | Sort-Object -Property @{Expression={ if ($_.DestinationPrefix -eq '0.0.0.0/0') { 1 } else { 0 } }}, RouteMetric, InterfaceMetric)
foreach ($r in $routes) {
  $cand = Get-NetAdapter -InterfaceIndex $r.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cand -and $cand.Status -eq 'Up') {
    if ((-not $cand.HardwareInterface) -or ([string]$cand.Name -match $vp) -or ([string]$cand.InterfaceDescription -match $vp)) {
      $vpnTunActive = $true
      break
    }
  }
}

$targets = @(
  @{ host = '1.1.1.1'; label = 'Cloudflare' },
  @{ host = '8.8.8.8'; label = 'Google' }
)
$ping = New-Object System.Net.NetworkInformation.Ping
$buffer = [System.Text.Encoding]::ASCII.GetBytes('forceopti-network-ping-probe-32b')
$results = @()
foreach ($t in $targets) {
  $rtts = @()
  for ($i = 0; $i -lt 10; $i++) {
    try {
      $reply = $ping.Send($t.host, 1000, $buffer)
      if ($reply -and $reply.Status -eq [System.Net.NetworkInformation.IPStatus]::Success) {
        $rtts += [int]$reply.RoundtripTime
      } else {
        $rtts += $null
      }
    } catch {
      $rtts += $null
    }
    if ($i -lt 9) { Start-Sleep -Milliseconds 50 }
  }
  $results += [pscustomobject]@{
    host = $t.host
    label = $t.label
    rtts = @($rtts)
  }
}
$ping.Dispose()
$out = [pscustomobject]@{
  vpn_tun_active = [bool]$vpnTunActive
  targets = @($results)
}
ConvertTo-Json -InputObject $out -Compress -Depth 4
"#;

const FLUSH_DNS_SCRIPT: &str = r#"ipconfig /flushdns; if ($LASTEXITCODE -ne 0) { throw "ipconfig /flushdns завершился с кодом $LASTEXITCODE." }"#;

#[derive(Debug, Deserialize)]
struct RawAdapterJson {
    name: String,
    interface_description: String,
    interface_index: u32,
    connection_type: String,
    link_speed: String,
    driver_version: String,
    driver_date: Option<String>,
    eee_enabled: Option<bool>,
    power_saving_enabled: Option<bool>,
    #[serde(default)]
    dns_servers: Vec<String>,
    #[serde(default = "default_true")]
    is_dhcp_dns: bool,
    #[serde(default)]
    vpn_tun_active: bool,
    #[serde(default)]
    vpn_tun_adapter: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPingEnvelopeJson {
    #[serde(default)]
    vpn_tun_active: bool,
    #[serde(default)]
    targets: Vec<RawPingTargetJson>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
struct RawPingTargetJson {
    host: String,
    label: String,
    #[serde(default)]
    rtts: Vec<Option<u32>>,
}

#[derive(Debug, Deserialize)]
struct BatchCheckItem {
    id: String,
    enabled: bool,
    ok: bool,
    error: Option<String>,
}

fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    if !(1970..=2200).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m_adj = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * m_adj + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

fn today_epoch_days() -> i64 {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    secs.div_euclid(86_400)
}

pub fn compute_driver_age_years(driver_date: Option<&str>, now_epoch_days: i64) -> Option<f32> {
    let raw = driver_date?.trim();
    let mut parts = raw.split('-');
    let year: i64 = parts.next()?.parse().ok()?;
    let month: i64 = parts.next()?.parse().ok()?;
    let day: i64 = parts.next()?.parse().ok()?;
    let drv_days = days_from_civil(year, month, day)?;
    let diff_days = (now_epoch_days - drv_days).max(0);
    let years = (diff_days as f64) / 365.25;
    Some(((years * 10.0).round() as f32) / 10.0)
}

pub fn detect_dns_preset(is_dhcp_dns: bool, dns_servers: &[String]) -> String {
    if is_dhcp_dns {
        return "dhcp".to_string();
    }
    let primary = dns_servers.first().map(|s| s.trim()).unwrap_or("");
    if primary == "1.1.1.1" || primary == "1.0.0.1" {
        "cloudflare".to_string()
    } else if primary == "8.8.8.8" || primary == "8.8.4.4" {
        "google".to_string()
    } else {
        "custom".to_string()
    }
}

pub fn build_power_saving_summary(
    eee_enabled: Option<bool>,
    power_saving_enabled: Option<bool>,
) -> (bool, String) {
    let mut risk_parts = Vec::new();
    let mut ok_parts = Vec::new();

    match eee_enabled {
        Some(true) => risk_parts.push("EEE / Green Ethernet включено"),
        Some(false) => ok_parts.push("EEE отключено"),
        None => {}
    }

    match power_saving_enabled {
        Some(true) => risk_parts.push("Отключение питания адаптера разрешено"),
        Some(false) => ok_parts.push("Отключение питания запрещено"),
        None => {}
    }

    if !risk_parts.is_empty() {
        return (true, risk_parts.join(" · "));
    }
    if !ok_parts.is_empty() {
        return (false, ok_parts.join(" · "));
    }
    (
        false,
        "Адаптер не сообщает параметров EEE / энергосбережения".to_string(),
    )
}

pub fn parse_network_adapter_json(
    raw_json: &str,
    now_epoch_days: i64,
    scanned_at: String,
) -> Result<Option<NetworkAdapterInfo>, String> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(None);
    }

    let parsed: RawAdapterJson = serde_json::from_str(trimmed)
        .map_err(|err| format!("Не удалось разобрать параметры сетевого адаптера: {err}"))?;

    let driver_age_years = compute_driver_age_years(parsed.driver_date.as_deref(), now_epoch_days);
    let driver_outdated = driver_age_years.is_some_and(|y| y > 3.0);
    let (power_saving_risk, power_saving_detail_ru) =
        build_power_saving_summary(parsed.eee_enabled, parsed.power_saving_enabled);
    let dns_preset = detect_dns_preset(parsed.is_dhcp_dns, &parsed.dns_servers);

    let vpn_tun_adapter = parsed
        .vpn_tun_adapter
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Ok(Some(NetworkAdapterInfo {
        name: parsed.name,
        interface_description: parsed.interface_description,
        interface_index: parsed.interface_index,
        connection_type: parsed.connection_type,
        link_speed: parsed.link_speed,
        driver_version: parsed.driver_version,
        driver_date: parsed.driver_date,
        driver_age_years,
        driver_outdated,
        eee_enabled: parsed.eee_enabled,
        power_saving_enabled: parsed.power_saving_enabled,
        power_saving_detail_ru,
        power_saving_risk,
        dns_servers: parsed.dns_servers,
        dns_preset,
        is_dhcp_dns: parsed.is_dhcp_dns,
        vpn_tun_active: parsed.vpn_tun_active || vpn_tun_adapter.is_some(),
        vpn_tun_adapter,
        scanned_at,
    }))
}

pub fn compute_ping_target_result(
    host: String,
    label: String,
    rtts: &[Option<u32>],
) -> PingTargetResult {
    let sent = rtts.len() as u32;
    let valid: Vec<u32> = rtts.iter().copied().flatten().collect();
    let received = valid.len() as u32;
    let loss_percent = if sent == 0 {
        100.0
    } else {
        let lost = sent.saturating_sub(received);
        (((lost as f64 / sent as f64) * 1000.0).round() as f32) / 10.0
    };

    let (avg_ms, min_ms, max_ms) = if valid.is_empty() {
        (None, None, None)
    } else {
        let sum: u64 = valid.iter().map(|&v| u64::from(v)).sum();
        let avg = (((sum as f64 / valid.len() as f64) * 10.0).round() as f32) / 10.0;
        let min = *valid.iter().min().unwrap_or(&0) as f32;
        let max = *valid.iter().max().unwrap_or(&0) as f32;
        (Some(avg), Some(min), Some(max))
    };

    let jitter_ms = if valid.len() >= 2 {
        let diff_sum: f64 = valid
            .windows(2)
            .map(|w| (w[1] as f64 - w[0] as f64).abs())
            .sum();
        let jitter = diff_sum / ((valid.len() - 1) as f64);
        Some(((jitter * 10.0).round() as f32) / 10.0)
    } else if valid.len() == 1 {
        Some(0.0)
    } else {
        None
    };

    let warning = loss_percent > 0.0 || jitter_ms.is_some_and(|j| j > 15.0);

    PingTargetResult {
        host,
        label,
        sent,
        received,
        loss_percent,
        avg_ms,
        min_ms,
        max_ms,
        jitter_ms,
        warning,
    }
}

pub fn parse_ping_report_json(
    raw_json: &str,
    tested_at: String,
) -> Result<NetworkPingReport, String> {
    let trimmed = raw_json.trim();
    let (vpn_tun_active, parsed): (bool, Vec<RawPingTargetJson>) =
        if let Ok(env) = serde_json::from_str::<RawPingEnvelopeJson>(trimmed) {
            (env.vpn_tun_active, env.targets)
        } else {
            let list: Vec<RawPingTargetJson> = serde_json::from_str(trimmed)
                .map_err(|err| format!("Не удалось разобрать результаты пинга: {err}"))?;
            (false, list)
        };

    let targets: Vec<PingTargetResult> = parsed
        .into_iter()
        .map(|item| compute_ping_target_result(item.host, item.label, &item.rtts))
        .collect();

    let total_sent: u32 = targets.iter().map(|t| t.sent).sum();
    let total_received: u32 = targets.iter().map(|t| t.received).sum();
    let loss_percent = if total_sent == 0 {
        100.0
    } else {
        let lost = total_sent.saturating_sub(total_received);
        (((lost as f64 / total_sent as f64) * 1000.0).round() as f32) / 10.0
    };

    let avgs: Vec<f64> = targets
        .iter()
        .filter_map(|t| t.avg_ms.map(f64::from))
        .collect();
    let avg_ms = if avgs.is_empty() {
        None
    } else {
        let mean = avgs.iter().sum::<f64>() / avgs.len() as f64;
        Some(((mean * 10.0).round() as f32) / 10.0)
    };

    let jitters: Vec<f64> = targets
        .iter()
        .filter_map(|t| t.jitter_ms.map(f64::from))
        .collect();
    let jitter_ms = if jitters.is_empty() {
        None
    } else {
        let mean = jitters.iter().sum::<f64>() / jitters.len() as f64;
        Some(((mean * 10.0).round() as f32) / 10.0)
    };

    let has_zero_min = targets
        .iter()
        .any(|t| t.received > 0 && t.min_ms.is_some_and(|m| m <= 0.0));
    let local_tun_reply =
        avg_ms.is_some_and(|avg| avg < 1.0) || (vpn_tun_active && has_zero_min);

    let has_warning = local_tun_reply
        || loss_percent > 0.0
        || jitter_ms.is_some_and(|j| j > 15.0)
        || targets.iter().any(|t| t.warning);

    Ok(NetworkPingReport {
        tested_at,
        avg_ms,
        jitter_ms,
        loss_percent,
        has_warning,
        local_tun_reply,
        targets,
    })
}

fn build_network_tweaks_check_script() -> String {
    let mut script = String::from(
        r#"function Test-NetCheck {
  param([string]$IdB64, [string]$CmdB64)
  $id = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($IdB64))
  try {
    $cmdText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($CmdB64))
    $sb = [ScriptBlock]::Create($cmdText)
    $raw = @(& $sb)
    $val = if ($raw.Count -eq 0) { $null } elseif ($raw.Count -eq 1) { $raw[0] } else { $raw[-1] }
    $enabled = $false
    if ($val -is [bool]) {
      $enabled = $val
    } elseif ($val -is [string]) {
      $t = $val.Trim().ToLowerInvariant()
      $enabled = ($t -eq 'true' -or $t -eq '1')
    }
    return [pscustomobject]@{ id = $id; enabled = [bool]$enabled; ok = $true; error = $null }
  } catch {
    return [pscustomobject]@{ id = $id; enabled = $false; ok = $false; error = $_.Exception.Message }
  }
}
$results = @(
"#,
    );

    for def in NETWORK_TWEAKS {
        let id_b64 = STANDARD.encode(def.id.as_bytes());
        let cmd_b64 = STANDARD.encode(def.check_cmd.as_bytes());
        script.push_str(&format!("  (Test-NetCheck '{id_b64}' '{cmd_b64}')\n"));
    }

    script.push_str(")\nConvertTo-Json -InputObject @($results) -Compress -Depth 3\n");
    script
}

pub fn is_toggleable_network_tweak_id(id: &str) -> bool {
    NETWORK_TWEAKS.iter().any(|t| t.id == id)
}

pub fn check_enabled_network_tweak_ids() -> Result<Vec<String>, String> {
    let check_script = build_network_tweaks_check_script();
    let json = powershell::run_powershell_raw(&check_script)?;
    let items: Vec<BatchCheckItem> = serde_json::from_str(&json)
        .map_err(|err| format!("Не удалось разобрать статус сетевых твиков: {err}"))?;
    Ok(items
        .into_iter()
        .filter(|item| item.ok && item.enabled && is_toggleable_network_tweak_id(&item.id))
        .map(|item| item.id)
        .collect())
}

#[cfg(test)]
pub fn plan_network_rollback_ids(
    store: &crate::models::BaselineStore,
    live_states: &[(String, bool)],
) -> Vec<String> {
    let mut ids = Vec::new();
    for (id, enabled) in live_states {
        if !*enabled || !is_toggleable_network_tweak_id(id) {
            continue;
        }
        let applied_by_app = store.applied_by_app_ids.iter().any(|item| item == id);
        let is_pre_existing = store.pre_existing_ids.iter().any(|item| item == id);
        if applied_by_app && !is_pre_existing {
            ids.push(id.clone());
        }
    }
    ids
}

pub fn get_network_overview() -> Result<NetworkOverview, String> {
    let (adapter, adapter_error) = match powershell::run_powershell_raw(GET_NETWORK_ADAPTER_SCRIPT) {
        Ok(raw) => match parse_network_adapter_json(&raw, today_epoch_days(), utc_now_iso()) {
            Ok(Some(info)) => (Some(info), None),
            Ok(None) => (
                None,
                Some("Активный сетевой адаптер не обнаружен.".to_string()),
            ),
            Err(err) => (None, Some(err)),
        },
        Err(err) => (None, Some(err)),
    };

    let mut status_map: HashMap<String, BatchCheckItem> = HashMap::new();
    let mut batch_err: Option<String> = None;

    let check_script = build_network_tweaks_check_script();
    match powershell::run_powershell_raw(&check_script) {
        Ok(json) => match serde_json::from_str::<Vec<BatchCheckItem>>(&json) {
            Ok(items) => {
                status_map = items
                    .into_iter()
                    .map(|item| (item.id.clone(), item))
                    .collect();
            }
            Err(err) => {
                batch_err = Some(format!(
                    "Не удалось разобрать статус сетевых твиков: {err}"
                ));
            }
        },
        Err(err) => {
            batch_err = Some(err);
        }
    }

    let baseline_store = if batch_err.is_none() {
        let enabled_net_ids: Vec<String> = NETWORK_TWEAKS
            .iter()
            .filter(|def| status_map.get(def.id).is_some_and(|s| s.ok && s.enabled))
            .map(|def| def.id.to_string())
            .collect();
        match baseline::merge_network_baseline(&enabled_net_ids) {
            Ok(Some(store)) => Some(store),
            Ok(None) | Err(_) => baseline::load_baseline(),
        }
    } else {
        baseline::load_baseline()
    };

    let tweaks = NETWORK_TWEAKS
        .iter()
        .map(|def| {
            let is_pre_existing = baseline_store
                .as_ref()
                .is_some_and(|s| s.pre_existing_ids.iter().any(|item| item == def.id));
            let applied_by_app = baseline_store
                .as_ref()
                .is_some_and(|s| s.applied_by_app_ids.iter().any(|item| item == def.id));

            if let Some(err) = &batch_err {
                return NetworkTweakItem {
                    id: def.id.to_string(),
                    title: def.title.to_string(),
                    description: def.description.to_string(),
                    risk: "safe".to_string(),
                    enabled: false,
                    status_checked: false,
                    status_error: Some(err.clone()),
                    is_pre_existing,
                    applied_by_app,
                    verify_status: VerifyStatus::Inactive,
                    apply_cmd: def.apply_cmd.to_string(),
                    revert_cmd: def.revert_cmd.to_string(),
                    check_cmd: def.check_cmd.to_string(),
                };
            }

            if let Some(item) = status_map.remove(def.id) {
                let verify_status = classify_verify_status(
                    TweakKind::Toggle,
                    item.enabled,
                    item.ok,
                    applied_by_app,
                    is_pre_existing,
                );
                NetworkTweakItem {
                    id: def.id.to_string(),
                    title: def.title.to_string(),
                    description: def.description.to_string(),
                    risk: "safe".to_string(),
                    enabled: item.enabled,
                    status_checked: item.ok,
                    status_error: if item.ok { None } else { item.error },
                    is_pre_existing,
                    applied_by_app,
                    verify_status,
                    apply_cmd: def.apply_cmd.to_string(),
                    revert_cmd: def.revert_cmd.to_string(),
                    check_cmd: def.check_cmd.to_string(),
                }
            } else {
                NetworkTweakItem {
                    id: def.id.to_string(),
                    title: def.title.to_string(),
                    description: def.description.to_string(),
                    risk: "safe".to_string(),
                    enabled: false,
                    status_checked: false,
                    status_error: Some("Статус твика не возвращён PowerShell.".to_string()),
                    is_pre_existing,
                    applied_by_app,
                    verify_status: VerifyStatus::Inactive,
                    apply_cmd: def.apply_cmd.to_string(),
                    revert_cmd: def.revert_cmd.to_string(),
                    check_cmd: def.check_cmd.to_string(),
                }
            }
        })
        .collect();

    Ok(NetworkOverview {
        adapter,
        adapter_error,
        tweaks,
    })
}

pub fn run_network_ping_test() -> Result<NetworkPingReport, String> {
    let raw = powershell::run_powershell_raw(RUN_PING_TEST_SCRIPT)?;
    parse_ping_report_json(&raw, utc_now_iso())
}

fn normalize_network_result(mut result: CommandResult) -> (CommandResult, bool) {
    if !result.success {
        return (result, false);
    }
    let trimmed = result.stdout.trim();
    if let Some(msg) = trimmed.strip_prefix(SKIP_OUTPUT_PREFIX) {
        result.stdout = msg.trim().to_string();
        if result.stderr.trim().is_empty() {
            result.stderr =
                "Адаптер не поддерживает часть параметров — выполнено без изменений."
                    .to_string();
        }
        return (result, true);
    }
    (result, false)
}

pub fn apply_network_tweak(id: &str) -> CommandResult {
    let Some(def) = NETWORK_TWEAKS.iter().find(|t| t.id == id) else {
        return CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Сетевой твик '{id}' не найден."),
            executed_cmd: String::new(),
        };
    };
    let (mut result, skipped) = normalize_network_result(powershell::run_powershell(def.apply_cmd));
    if result.success {
        let baseline_res = if skipped {
            baseline::unmark_applied_by_app(def.id)
        } else {
            baseline::mark_applied_by_app(def.id)
        };
        if let Err(warn) = baseline_res {
            if result.stderr.trim().is_empty() {
                result.stderr = warn;
            } else {
                result.stderr = format!("{} {warn}", result.stderr.trim());
            }
        }
    }
    result
}

pub fn revert_network_tweak(id: &str) -> CommandResult {
    let Some(def) = NETWORK_TWEAKS.iter().find(|t| t.id == id) else {
        return CommandResult {
            success: false,
            stdout: String::new(),
            stderr: format!("Сетевой твик '{id}' не найден."),
            executed_cmd: String::new(),
        };
    };
    let mut result = powershell::run_powershell(def.revert_cmd);
    if result.success {
        if let Err(warn) = baseline::unmark_applied_by_app(def.id) {
            if result.stderr.trim().is_empty() {
                result.stderr = warn;
            } else {
                result.stderr = format!("{} {warn}", result.stderr.trim());
            }
        }
    }
    result
}

pub fn flush_network_dns() -> CommandResult {
    let mut res = powershell::run_powershell(FLUSH_DNS_SCRIPT);
    if res.success && res.stdout.trim().is_empty() {
        res.stdout = "DNS-кэш Windows успешно очищен.".to_string();
    }
    res
}

pub fn build_set_dns_script(preset: &str) -> Result<String, String> {
    let action = match preset.trim() {
        "dhcp" => {
            "Set-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -ResetServerAddresses -ErrorAction Stop; Write-Output \"DNS для '$($adapter.Name)' сброшен на Авто (DHCP).\""
        }
        "cloudflare" => {
            "Set-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -ServerAddresses @('1.1.1.1','1.0.0.1') -ErrorAction Stop; Write-Output \"Для '$($adapter.Name)' установлен DNS Cloudflare (1.1.1.1 / 1.0.0.1).\""
        }
        "google" => {
            "Set-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -ServerAddresses @('8.8.8.8','8.8.4.4') -ErrorAction Stop; Write-Output \"Для '$($adapter.Name)' установлен DNS Google (8.8.8.8 / 8.8.4.4).\""
        }
        other => {
            return Err(format!("Неизвестный DNS-пресет: '{other}'."));
        }
    };

    Ok(format!(
        "$vp = 'Wintun|sing-tun|sing-box|happ|Tunnel|\\bTUN\\b|\\bTAP\\b|WireGuard|Tailscale|ZeroTier|Amnezia|OpenVPN|VPN|Hyper-V|vEthernet|VMware|VirtualBox|Bluetooth|Loopback|Pseudo'; \
         $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object -Property RouteMetric, InterfaceMetric | Select-Object -First 1; \
         $routeAdapter = if ($route) {{ Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1 }} else {{ $null }}; \
         $adapter = if ($routeAdapter -and $routeAdapter.Status -eq 'Up' -and $routeAdapter.HardwareInterface -eq $true -and ($routeAdapter.Name -notmatch $vp) -and ($routeAdapter.InterfaceDescription -notmatch $vp)) {{ $routeAdapter }} else {{ Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {{ $_.Status -eq 'Up' -and $_.HardwareInterface -eq $true -and ($_.Name -notmatch $vp) -and ($_.InterfaceDescription -notmatch $vp) }} | Sort-Object -Property Speed -Descending | Select-Object -First 1 }}; \
         if (-not $adapter) {{ throw 'Активный физический сетевой адаптер не найден.' }}; \
         {action}"
    ))
}

pub fn set_network_dns_preset(preset: &str) -> CommandResult {
    let script = match build_set_dns_script(preset) {
        Ok(s) => s,
        Err(err) => {
            return CommandResult {
                success: false,
                stdout: String::new(),
                stderr: err,
                executed_cmd: String::new(),
            };
        }
    };
    powershell::run_powershell(&script)
}

#[cfg(test)]
mod tests {
    use super::{
        build_network_tweaks_check_script, build_set_dns_script, compute_driver_age_years,
        compute_ping_target_result, days_from_civil, detect_dns_preset,
        is_toggleable_network_tweak_id, normalize_network_result, parse_network_adapter_json,
        parse_ping_report_json, plan_network_rollback_ids, FLUSH_DNS_SCRIPT,
        GET_NETWORK_ADAPTER_SCRIPT, NETWORK_TWEAKS, RUN_PING_TEST_SCRIPT,
    };
    use crate::baseline::{
        load_baseline_checked_from, mark_applied_by_app_at,
        sync_baseline_with_scan_with_network_at, unmark_applied_by_app_at, JsonLoadOutcome,
    };
    use crate::models::{BaselineStore, CommandResult};

    #[test]
    fn driver_age_and_outdated_threshold_work_accurately() {
        let now = days_from_civil(2026, 12, 30).unwrap();
        let old_age = compute_driver_age_years(Some("2022-06-15"), now).unwrap();
        assert!(old_age > 3.0);

        let fresh_age = compute_driver_age_years(Some("2025-11-01"), now).unwrap();
        assert!(fresh_age < 3.0);

        assert_eq!(compute_driver_age_years(None, now), None);
        assert_eq!(compute_driver_age_years(Some("invalid"), now), None);
    }

    #[test]
    fn dns_preset_detection_covers_dhcp_cloudflare_google_and_custom() {
        assert_eq!(detect_dns_preset(true, &["1.1.1.1".to_string()]), "dhcp");
        assert_eq!(
            detect_dns_preset(false, &["1.1.1.1".to_string(), "1.0.0.1".to_string()]),
            "cloudflare"
        );
        assert_eq!(
            detect_dns_preset(false, &["8.8.8.8".to_string(), "8.8.4.4".to_string()]),
            "google"
        );
        assert_eq!(
            detect_dns_preset(false, &["9.9.9.9".to_string()]),
            "custom"
        );
    }

    #[test]
    fn parse_network_adapter_handles_outdated_driver_eee_and_wifi_missing_props() {
        let now = days_from_civil(2026, 12, 30).unwrap();
        let eth_json = r#"{
            "name": "Ethernet",
            "interface_description": "Realtek Gaming 2.5GbE Family Controller",
            "interface_index": 12,
            "connection_type": "Ethernet",
            "link_speed": "1 Gbps",
            "driver_version": "10.50.511.2021",
            "driver_date": "2021-05-11",
            "eee_enabled": true,
            "power_saving_enabled": false,
            "dns_servers": ["1.1.1.1", "1.0.0.1"],
            "is_dhcp_dns": false
        }"#;
        let eth = parse_network_adapter_json(eth_json, now, "2026-12-30T10:00:00Z".to_string())
            .expect("must parse ethernet")
            .expect("adapter present");
        assert!(eth.driver_outdated);
        assert!(eth.power_saving_risk);
        assert_eq!(eth.dns_preset, "cloudflare");

        let wifi_json = r#"{
            "name": "Wi-Fi",
            "interface_description": "Intel(R) Wi-Fi 6E AX211 160MHz",
            "interface_index": 15,
            "connection_type": "Wi-Fi",
            "link_speed": "866.7 Mbps",
            "driver_version": "23.80.1.3",
            "driver_date": "2025-10-01",
            "eee_enabled": null,
            "power_saving_enabled": null,
            "dns_servers": ["192.168.1.1"],
            "is_dhcp_dns": true
        }"#;
        let wifi = parse_network_adapter_json(wifi_json, now, "2026-12-30T10:00:00Z".to_string())
            .expect("must parse wifi")
            .expect("adapter present");
        assert!(!wifi.driver_outdated);
        assert!(!wifi.power_saving_risk);
        assert_eq!(wifi.dns_preset, "dhcp");
    }

    #[test]
    fn ping_metrics_calculate_avg_jitter_loss_and_warnings() {
        let stable = compute_ping_target_result(
            "1.1.1.1".to_string(),
            "Cloudflare".to_string(),
            &[
                Some(12),
                Some(13),
                Some(12),
                Some(14),
                Some(13),
                Some(12),
                Some(13),
                Some(12),
                Some(13),
                Some(12),
            ],
        );
        assert_eq!(stable.sent, 10);
        assert_eq!(stable.received, 10);
        assert_eq!(stable.loss_percent, 0.0);
        assert!(!stable.warning);
        assert!(stable.jitter_ms.unwrap() < 2.0);

        let jittery = compute_ping_target_result(
            "8.8.8.8".to_string(),
            "Google".to_string(),
            &[Some(10), Some(40), Some(12), Some(45), None],
        );
        assert_eq!(jittery.loss_percent, 20.0);
        assert!(jittery.jitter_ms.unwrap() > 15.0);
        assert!(jittery.warning);

        let json = r#"[
            {"host":"1.1.1.1","label":"Cloudflare","rtts":[10,12,11,10,12,11,10,11,12,11]},
            {"host":"8.8.8.8","label":"Google","rtts":[18,19,null,20,18,19,21,18,19,20]}
        ]"#;
        let report = parse_ping_report_json(json, "2026-12-30T10:00:00Z".to_string())
            .expect("report parses");
        assert_eq!(report.targets.len(), 2);
        assert_eq!(report.loss_percent, 5.0);
        assert!(report.has_warning);
        assert!(!report.local_tun_reply);

        let tun_local_json = r#"{
            "vpn_tun_active": true,
            "targets": [
                {"host":"1.1.1.1","label":"Cloudflare","rtts":[0,0,0,0,1,0,0,0,0,0]},
                {"host":"8.8.8.8","label":"Google","rtts":[0,0,1,0,0,0,0,0,0,0]}
            ]
        }"#;
        let tun_report =
            parse_ping_report_json(tun_local_json, "2026-12-30T10:00:00Z".to_string())
                .expect("tun envelope parses");
        assert!(tun_report.local_tun_reply);
        assert!(tun_report.has_warning);

        let tun_min_zero_json = r#"{
            "vpn_tun_active": true,
            "targets": [
                {"host":"1.1.1.1","label":"Cloudflare","rtts":[0,2,2,2,2,2,2,2,2,2]},
                {"host":"8.8.8.8","label":"Google","rtts":[2,2,2,2,2,2,2,2,2,2]}
            ]
        }"#;
        let tun_min_zero =
            parse_ping_report_json(tun_min_zero_json, "2026-12-30T10:00:00Z".to_string())
                .expect("tun min_zero parses");
        assert!(tun_min_zero.local_tun_reply);
        assert!(tun_min_zero.has_warning);
    }

    #[test]
    fn adapter_json_preserves_vpn_tun_badge_fields_separately_from_physical_driver() {
        let now = days_from_civil(2026, 12, 30).unwrap();
        let json = r#"{
            "name": "Ethernet",
            "interface_description": "Realtek Gaming 2.5GbE Family Controller",
            "interface_index": 7,
            "connection_type": "Ethernet",
            "link_speed": "1 Gbps",
            "driver_version": "10.71.312.2025",
            "driver_date": "2025-03-12",
            "eee_enabled": false,
            "power_saving_enabled": false,
            "dns_servers": ["1.1.1.1"],
            "is_dhcp_dns": false,
            "vpn_tun_active": true,
            "vpn_tun_adapter": "happ-tun"
        }"#;
        let info = parse_network_adapter_json(json, now, "2026-12-30T10:00:00Z".to_string())
            .expect("must parse")
            .expect("adapter present");
        assert!(info.vpn_tun_active);
        assert_eq!(info.vpn_tun_adapter.as_deref(), Some("happ-tun"));
        assert!(!info.driver_outdated);
        assert_eq!(info.name, "Ethernet");
    }

    #[test]
    fn network_powershell_scripts_parse_in_powershell_51() {
        #[cfg(windows)]
        {
            use base64::engine::general_purpose::STANDARD;
            use base64::Engine;

            let check_script = build_network_tweaks_check_script();
            let dns_dhcp = build_set_dns_script("dhcp").unwrap();
            let dns_cf = build_set_dns_script("cloudflare").unwrap();
            let dns_gg = build_set_dns_script("google").unwrap();

            let mut scripts: Vec<(String, String)> = vec![
                (
                    "GET_NETWORK_ADAPTER_SCRIPT".to_string(),
                    GET_NETWORK_ADAPTER_SCRIPT.to_string(),
                ),
                (
                    "RUN_PING_TEST_SCRIPT".to_string(),
                    RUN_PING_TEST_SCRIPT.to_string(),
                ),
                (
                    "FLUSH_DNS_SCRIPT".to_string(),
                    FLUSH_DNS_SCRIPT.to_string(),
                ),
                ("NETWORK_BATCH_CHECK".to_string(), check_script),
                ("DNS_DHCP".to_string(), dns_dhcp),
                ("DNS_CLOUDFLARE".to_string(), dns_cf),
                ("DNS_GOOGLE".to_string(), dns_gg),
            ];

            for t in NETWORK_TWEAKS {
                scripts.push((format!("{}.apply", t.id), t.apply_cmd.to_string()));
                scripts.push((format!("{}.revert", t.id), t.revert_cmd.to_string()));
                scripts.push((format!("{}.check", t.id), t.check_cmd.to_string()));
                assert!(
                    !t.apply_cmd.contains("netsh int ip reset"),
                    "dangerous reset command is forbidden"
                );
            }

            assert!(
                GET_NETWORK_ADAPTER_SCRIPT.contains("0.0.0.0/1")
                    && GET_NETWORK_ADAPTER_SCRIPT.contains("128.0.0.0/1"),
                "adapter script must detect split-default VPN/TUN routes"
            );
            assert!(
                RUN_PING_TEST_SCRIPT.contains("0.0.0.0/1")
                    && RUN_PING_TEST_SCRIPT.contains("128.0.0.0/1"),
                "ping script must detect split-default VPN/TUN routes"
            );
            let ps_tweak = NETWORK_TWEAKS
                .iter()
                .find(|t| t.id == "net_disable_power_saving")
                .expect("net_disable_power_saving exists");
            assert!(
                ps_tweak.apply_cmd.contains("PermissionDenied")
                    && ps_tweak.apply_cmd.contains("WindowsBuiltInRole]::Administrator"),
                "net_disable_power_saving must surface admin/access denied errors instead of swallowing them"
            );

            for (label, code) in scripts {
                let b64 = STANDARD.encode(code.as_bytes());
                let validator = format!(
                    "$code = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{b64}'))\n\
                     $tokens = $null\n\
                     $parseErrors = $null\n\
                     [void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$tokens, [ref]$parseErrors)\n\
                     if ($parseErrors -and $parseErrors.Count -gt 0) {{ throw (\"{label}: \" + $parseErrors[0].Message) }}\n\
                     Write-Output 'NET_SYNTAX_OK'\n"
                );

                let out = crate::powershell::run_powershell_raw(&validator)
                    .unwrap_or_else(|e| panic!("PowerShell 5.1 syntax validation failed for {label}: {e}"));
                assert_eq!(out.trim(), "NET_SYNTAX_OK");
            }
        }
    }

    #[test]
    fn network_rollback_plan_reverts_only_applied_toggleable_non_pre_existing_tweaks() {
        assert!(is_toggleable_network_tweak_id("net_disable_nagle"));
        assert!(is_toggleable_network_tweak_id("net_disable_power_saving"));
        assert!(is_toggleable_network_tweak_id("net_disable_throttling"));
        assert!(!is_toggleable_network_tweak_id("flush_network_dns"));
        assert!(!is_toggleable_network_tweak_id("network_flush_dns"));

        let store = BaselineStore {
            created_at: "2026-12-30T10:00:00Z".to_string(),
            pre_existing_ids: vec!["net_disable_throttling".to_string()],
            applied_by_app_ids: vec![
                "net_disable_nagle".to_string(),
                "net_disable_power_saving".to_string(),
                "net_disable_throttling".to_string(),
                "network_flush_dns".to_string(),
            ],
            network_baseline_initialized: true,
        };

        let live_states = vec![
            ("net_disable_nagle".to_string(), true),
            ("net_disable_power_saving".to_string(), false),
            ("net_disable_throttling".to_string(), true),
            ("network_flush_dns".to_string(), true),
        ];

        let to_revert = plan_network_rollback_ids(&store, &live_states);
        assert_eq!(
            to_revert,
            vec!["net_disable_nagle".to_string()],
            "must revert only enabled toggleable network tweaks applied by app and absent from pre_existing_ids"
        );
    }

    #[test]
    fn network_baseline_lifecycle_handles_apply_skip_and_revert() {
        let dir = std::env::temp_dir().join(format!(
            "forceopti_net_lifecycle_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("baseline.json");

        // 1. Initial baseline records pre-existing net_disable_throttling.
        let initial = sync_baseline_with_scan_with_network_at(
            &path,
            &[
                "gaming_disable_gamedvr".to_string(),
                "net_disable_throttling".to_string(),
            ],
            true,
            false,
        )
        .expect("baseline init");
        assert!(initial
            .pre_existing_ids
            .contains(&"net_disable_throttling".to_string()));

        // 2. Applying net_disable_nagle marks it in applied_by_app_ids.
        mark_applied_by_app_at(&path, "net_disable_nagle").unwrap();

        // 3. A skipped FORCEOPTI_SKIP result must be detected as skipped so it is not marked applied.
        let (norm_skip, was_skipped) = normalize_network_result(CommandResult {
            success: true,
            stdout: "FORCEOPTI_SKIP:На адаптере нет параметров EEE.".to_string(),
            stderr: String::new(),
            executed_cmd: "cmd".to_string(),
        });
        assert!(was_skipped);
        assert!(!norm_skip.stdout.contains("FORCEOPTI_SKIP:"));

        // 4. Plan rollback finds net_disable_nagle, not pre-existing net_disable_throttling.
        let loaded = match load_baseline_checked_from(&path) {
            JsonLoadOutcome::Loaded(s) => s,
            other => panic!("expected Loaded baseline, got {other:?}"),
        };
        let planned = plan_network_rollback_ids(
            &loaded,
            &[
                ("net_disable_nagle".to_string(), true),
                ("net_disable_power_saving".to_string(), false),
                ("net_disable_throttling".to_string(), true),
            ],
        );
        assert_eq!(planned, vec!["net_disable_nagle".to_string()]);

        // 5. Reverting net_disable_nagle unmarks it so rollback plan becomes empty.
        unmark_applied_by_app_at(&path, "net_disable_nagle").unwrap();
        let after_revert = match load_baseline_checked_from(&path) {
            JsonLoadOutcome::Loaded(s) => s,
            other => panic!("expected Loaded baseline, got {other:?}"),
        };
        let planned_after = plan_network_rollback_ids(
            &after_revert,
            &[
                ("net_disable_nagle".to_string(), false),
                ("net_disable_throttling".to_string(), true),
            ],
        );
        assert!(planned_after.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
