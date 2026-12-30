import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AiConfig,
  AiConnectionTestResult,
  AiPowerPlanProposal,
  AiProviderPreset,
  AnalyzeProcessesResult,
  BackupPrefs,
  BackupStatus,
  CleanerMode,
  CommandResult,
  CpuTopology,
  DnsPresetId,
  HardwareSpecs,
  KillProcessTarget,
  KillProcessesResult,
  NetworkOverview,
  NetworkPingReport,
  NvidiaActionResult,
  NvidiaAppPowerActionResult,
  NvidiaAppPowerMode,
  NvidiaStatus,
  PowerPlanGoal,
  PowerPlanState,
  RestorePointResult,
  SystemDiagnostics,
  SystemStats,
  TweakWithStatus,
  UiPrefs,
} from "../types/contract";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const mockTweaksState: TweakWithStatus[] = [
  {
    id: "power_high_performance",
    title: "Схема питания высокой производительности",
    description:
      "Активирует профиль High/Ultimate Performance вместо сбалансированного для снижения задержек переключения частот CPU.",
    category: "Power",
    risk: "moderate",
    kind: "toggle",
    apply_cmd:
      "$plan = powercfg /list | Select-String 'e9a42b02-d5df-448d-aa00-03f14749eb61|8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c' | Select-Object -First 1; if ($plan) { $guid = ($plan.Line -split '\\s+')[3]; powercfg /setactive $guid } else { powercfg /duplicatescheme 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c | Out-Null }",
    revert_cmd: "powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e",
    check_cmd:
      "(powercfg /getactivescheme) -match 'e9a42b02-d5df-448d-aa00-03f14749eb61|8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'",
    enabled: false,
    status_checked: true,
    status_error: null,
    is_pre_existing: false,
    applied_by_app: false,
    verify_status: "INACTIVE",
  },
  {
    id: "system_disable_uwp_bg",
    title: "Отключение фоновых UWP-приложений",
    description:
      "Запрещает фоновую работу приложений Microsoft Store для экономии памяти и времени CPU.",
    category: "System",
    risk: "safe",
    kind: "toggle",
    apply_cmd:
      "New-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' -Name 'GlobalUserDisabled' -Type DWord -Value 1",
    revert_cmd:
      "Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' -Name 'GlobalUserDisabled' -Type DWord -Value 0",
    check_cmd:
      "(Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications' -Name 'GlobalUserDisabled' -ErrorAction SilentlyContinue).GlobalUserDisabled -eq 1",
    enabled: true,
    status_checked: true,
    status_error: null,
    is_pre_existing: true,
    applied_by_app: false,
    verify_status: "PRE_EXISTING",
  },
  {
    id: "gaming_disable_gamedvr",
    title: "Отключение Game DVR и фоновой записи",
    description:
      "Выключает захват видео Xbox Game Bar в фоне, снижая нагрузку на GPU и задержки кадра.",
    category: "Gaming",
    risk: "safe",
    kind: "toggle",
    apply_cmd:
      "New-Item -Path 'HKCU:\\System\\GameConfigStore' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -Type DWord -Value 0; New-Item -Path 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\GameDVR' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\GameDVR' -Name 'AppCaptureEnabled' -Type DWord -Value 0",
    revert_cmd:
      "Set-ItemProperty -Path 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -Type DWord -Value 1; Set-ItemProperty -Path 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\GameDVR' -Name 'AppCaptureEnabled' -Type DWord -Value 1",
    check_cmd:
      "(Get-ItemProperty -Path 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -ErrorAction SilentlyContinue).GameDVR_Enabled -eq 0",
    enabled: true,
    status_checked: true,
    status_error: null,
    is_pre_existing: false,
    applied_by_app: true,
    verify_status: "VERIFIED",
  },
  {
    id: "gaming_disable_mouse_accel",
    title: "Отключение ускорения мыши",
    description:
      "Выключает повышенную точность указателя для линейного и предсказуемого отклика курсора.",
    category: "Gaming",
    risk: "safe",
    kind: "toggle",
    apply_cmd:
      "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseSpeed' -Value '0'; Set-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseThreshold1' -Value '0'; Set-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseThreshold2' -Value '0'",
    revert_cmd:
      "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseSpeed' -Value '1'; Set-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseThreshold1' -Value '6'; Set-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseThreshold2' -Value '10'",
    check_cmd:
      "(Get-ItemProperty -Path 'HKCU:\\Control Panel\\Mouse' -Name 'MouseSpeed' -ErrorAction SilentlyContinue).MouseSpeed -eq '0'",
    enabled: false,
    status_checked: true,
    status_error: null,
    is_pre_existing: false,
    applied_by_app: false,
    verify_status: "INACTIVE",
  },
  {
    id: "cleanup_temp_and_dx_cache",
    title: "Очистка %TEMP% и кэша шейдеров DirectX",
    description:
      "Удаляет временные файлы пользователя и устаревший кэш DirectX Shader Cache.",
    category: "Cleanup",
    risk: "safe",
    kind: "action",
    apply_cmd:
      "Remove-Item -Path \"$env:TEMP\\*\" -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item -Path \"$env:LOCALAPPDATA\\D3DSCache\\*\" -Recurse -Force -ErrorAction SilentlyContinue",
    revert_cmd:
      "Write-Output 'Кэш временных файлов и шейдеров DirectX создается системой автоматически.'",
    check_cmd:
      "(Get-ChildItem -Path $env:TEMP -Force -ErrorAction SilentlyContinue).Count -lt 5",
    enabled: false,
    status_checked: true,
    status_error: null,
    is_pre_existing: false,
    applied_by_app: false,
    verify_status: "INACTIVE",
  },
];

let mockTick = 0;

export async function getSystemStats(): Promise<SystemStats> {
  if (isTauriRuntime()) {
    return invoke<SystemStats>("get_system_stats");
  }

  mockTick += 1;
  const wave = Math.sin(mockTick / 3) * 6 + Math.cos(mockTick / 5) * 4;
  const cpu = Math.max(4, Math.min(96, Math.round((22.4 + wave) * 10) / 10));
  const ramTotal = 32;
  const ramUsed = Math.round((11.6 + Math.sin(mockTick / 8) * 0.6) * 100) / 100;
  return {
    cpu_usage: cpu,
    ram_used_gb: ramUsed,
    ram_total_gb: ramTotal,
    process_count: 184 + (mockTick % 5) - 2,
    is_admin: false,
  };
}

export async function getTweaks(): Promise<TweakWithStatus[]> {
  if (isTauriRuntime()) {
    return invoke<TweakWithStatus[]>("get_tweaks");
  }
  return mockTweaksState.map((item) => ({ ...item }));
}

export async function applyTweak(id: string): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("apply_tweak", { id });
  }
  const target = mockTweaksState.find((t) => t.id === id);
  if (!target) {
    return {
      success: false,
      stdout: "",
      stderr: `Неизвестный твик: ${id}`,
      executed_cmd: "",
    };
  }
  if (target.kind === "action") {
    return {
      success: true,
      stdout:
        target.id === "network_flush_dns"
          ? "DNS-кэш успешно очищен."
          : "Освобождено: 142.8 MB",
      stderr: "",
      executed_cmd: target.apply_cmd,
    };
  }
  target.enabled = true;
  target.applied_by_app = true;
  target.verify_status = "VERIFIED";
  return {
    success: true,
    stdout: `[preview] Твик '${target.id}' применен`,
    stderr: "",
    executed_cmd: target.apply_cmd,
  };
}

export async function revertTweak(id: string): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("revert_tweak", { id });
  }
  const target = mockTweaksState.find((t) => t.id === id);
  if (!target) {
    return {
      success: false,
      stdout: "",
      stderr: `Неизвестный твик: ${id}`,
      executed_cmd: "",
    };
  }
  target.enabled = false;
  target.applied_by_app = false;
  target.verify_status = target.is_pre_existing ? "DRIFT" : "INACTIVE";
  return {
    success: true,
    stdout: `[preview] Твик '${target.id}' откачен`,
    stderr: "",
    executed_cmd: target.revert_cmd,
  };
}

export async function createRestorePoint(
  description: string
): Promise<RestorePointResult> {
  if (isTauriRuntime()) {
    return invoke<RestorePointResult>("create_restore_point", { description });
  }
  const cmd = `Checkpoint-Computer -Description '${description}' -RestorePointType 'MODIFY_SETTINGS'`;
  const msg =
    "Предпросмотр в браузере: создание точки восстановления доступно в приложении Tauri с правами администратора.";
  return {
    success: false,
    warning: true,
    outcome: "warn_no_admin",
    message_ru: msg,
    stdout: "",
    stderr: msg,
    executed_cmd: cmd,
    created_at: null,
  };
}

const PREVIEW_BACKUP_PREFS_KEY = "forceopti_backup_prefs";

export async function getBackupStatus(): Promise<BackupStatus> {
  if (isTauriRuntime()) {
    return invoke<BackupStatus>("get_backup_status");
  }
  return {
    service_state: "available",
    service_label_ru: "Доступна",
    service_detail_ru: "Предпросмотр: служба теневого копирования готова.",
    last_restore_point_at: "2026-12-28 19:20",
    last_restore_point_description: "ForceOpti Auto Backup",
    restore_points_count: 2,
    checked_at: new Date().toISOString(),
  };
}

export async function openSystemRestore(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("open_system_restore");
  }
}

export async function getBackupPrefs(): Promise<BackupPrefs> {
  if (isTauriRuntime()) {
    return invoke<BackupPrefs>("get_backup_prefs");
  }
  try {
    const raw = window.localStorage.getItem(PREVIEW_BACKUP_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BackupPrefs>;
      return {
        auto_backup_before_first_tweak:
          parsed.auto_backup_before_first_tweak ?? true,
        auto_backup_before_first_cleanup:
          parsed.auto_backup_before_first_cleanup ?? true,
        last_auto_backup_at: parsed.last_auto_backup_at ?? null,
      };
    }
  } catch {
    // ignore storage errors in preview
  }
  return {
    auto_backup_before_first_tweak: true,
    auto_backup_before_first_cleanup: true,
    last_auto_backup_at: null,
  };
}

export async function saveBackupPrefs(prefs: BackupPrefs): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_backup_prefs", { prefs });
  }
  try {
    window.localStorage.setItem(
      PREVIEW_BACKUP_PREFS_KEY,
      JSON.stringify(prefs)
    );
  } catch {
    // ignore storage errors in preview
  }
}

export async function windowMinimize(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().minimize();
}

export async function windowToggleMaximize(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().toggleMaximize();
}

export async function windowClose(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().close();
}

export async function windowIsMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWindow().isMaximized();
}

export async function restartAsAdmin(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("restart_as_admin");
  }
  throw new Error(
    "Предпросмотр в браузере: перезапуск от имени администратора доступен только в приложении Tauri."
  );
}

const MOCK_PROVIDERS: AiProviderPreset[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    short_name: "Gemini",
    badge: "FREE TIER",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
    default_model: "",
    preset_models: [],
    key_url: "https://aistudio.google.com/apikey",
    requires_key: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    short_name: "OpenRouter",
    badge: "FREE MODELS",
    base_url: "https://openrouter.ai/api/v1",
    default_model: "openrouter/free",
    preset_models: [
      "openrouter/free",
      "google/gemma-4-31b-it:free",
      "nvidia/nemotron-3.5-lightning:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
    ],
    key_url: "https://openrouter.ai/keys",
    requires_key: true,
  },
  {
    id: "groq",
    name: "Groq",
    short_name: "Groq",
    badge: "FREE TIER",
    base_url: "https://api.groq.com/openai/v1",
    default_model: "llama-3.3-70b-versatile",
    preset_models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    key_url: "https://console.groq.com/keys",
    requires_key: true,
  },
  {
    id: "custom",
    name: "Custom / Local",
    short_name: "Custom",
    badge: "LOCAL / API",
    base_url: "http://localhost:11434/v1",
    default_model: "llama3.2",
    preset_models: [],
    key_url: "",
    requires_key: false,
  },
];

let mockAiConfig: AiConfig = {
  provider_id: "gemini",
  base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
  api_key: "",
  model: "",
  provider_keys: {},
  provider_models: {},
};

export async function rescanSystem(): Promise<TweakWithStatus[]> {
  if (isTauriRuntime()) {
    return invoke<TweakWithStatus[]>("rescan_system");
  }
  return mockTweaksState.map((item) => ({ ...item }));
}

export async function refreshBaseline(): Promise<TweakWithStatus[]> {
  if (isTauriRuntime()) {
    return invoke<TweakWithStatus[]>("refresh_baseline");
  }
  for (const item of mockTweaksState) {
    if (item.kind === "toggle") {
      item.is_pre_existing = item.enabled;
      item.applied_by_app = false;
    }
  }
  for (const netItem of mockNetworkOverview.tweaks) {
    netItem.is_pre_existing = netItem.enabled;
    netItem.applied_by_app = false;
    netItem.verify_status = netItem.enabled ? "PRE_EXISTING" : "INACTIVE";
  }
  return mockTweaksState.map((item) => ({ ...item }));
}

export async function getAiConfig(): Promise<AiConfig> {
  if (isTauriRuntime()) {
    return invoke<AiConfig>("get_ai_config");
  }
  return { ...mockAiConfig };
}

export async function saveAiConfig(config: AiConfig): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_ai_config", { config });
  }
  mockAiConfig = {
    ...config,
    provider_keys: {
      ...config.provider_keys,
      [config.provider_id]: config.api_key,
    },
    provider_models: {
      ...config.provider_models,
      [config.provider_id]: config.model,
    },
  };
}

export async function getAiProviders(): Promise<AiProviderPreset[]> {
  if (isTauriRuntime()) {
    return invoke<AiProviderPreset[]>("get_ai_providers");
  }
  return MOCK_PROVIDERS.map((p) => ({
    ...p,
    preset_models: [...p.preset_models],
  }));
}

export async function testAiConnection(
  config: AiConfig
): Promise<AiConnectionTestResult> {
  if (isTauriRuntime()) {
    return invoke<AiConnectionTestResult>("test_ai_connection", { config });
  }
  const preset = MOCK_PROVIDERS.find((p) => p.id === config.provider_id);
  if (preset?.requires_key && !config.api_key.trim()) {
    return {
      ok: false,
      latency_ms: 0,
      message: "Не указан API-ключ для выбранного провайдера.",
      resolved_model: null,
    };
  }
  return {
    ok: true,
    latency_ms: 218,
    message: "Подключение успешно",
    resolved_model: config.model,
  };
}

export async function fetchProviderModels(
  config: AiConfig,
  onlyFree: boolean
): Promise<string[]> {
  if (isTauriRuntime()) {
    return invoke<string[]>("fetch_provider_models", {
      config,
      onlyFree,
    });
  }
  const preset = MOCK_PROVIDERS.find((p) => p.id === config.provider_id);
  return preset ? [...preset.preset_models] : [config.model];
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("open_external_url", { url });
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function openDataDir(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("open_data_dir");
  }
  return "%APPDATA%\\ForceOpti";
}

export async function getAppVersion(): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const version = await getVersion();
      if (version && version.trim()) {
        return version.trim();
      }
    } catch {
      // fallback to package version if app plugin call fails
    }
  }
  return "1.0.1";
}

let mockPowerPlanState: PowerPlanState | null = null;
let mockUiPrefs: UiPrefs = { theme: "dark", glass: false };

export async function getHardwareSpecs(
  forceRefresh: boolean
): Promise<HardwareSpecs> {
  if (isTauriRuntime()) {
    return invoke<HardwareSpecs>("get_hardware_specs", { forceRefresh });
  }
  return {
    collected_at: new Date().toISOString(),
    device_type: "Desktop",
    on_battery: false,
    cpu: {
      name: "AMD Ryzen 7 7800X3D 8-Core Processor",
      physical_cores: 8,
      logical_threads: 16,
      base_clock_mhz: 4200,
    },
    gpus: [
      {
        name: "NVIDIA GeForce RTX 4070 SUPER",
        driver_version: "566.36",
        vram_gb: 12.0,
        vram_source: "nvidia-smi",
      },
    ],
    ram: {
      total_gb: 32.0,
      slots_used: 2,
      slots_total: 4,
      channels_label: "Dual Channel",
      ddr_type: "DDR5",
      speed_mts: 6000,
    },
    board: {
      manufacturer: "ASUS",
      product: "ROG STRIX B650E-F GAMING WIFI",
      bios_version: "2613",
      bios_date: "2025-11-14",
    },
    disks: [
      {
        model: "Samsung SSD 990 PRO 2TB",
        media_type: "NVMe",
        total_gb: 1863.0,
        free_gb: 942.4,
        drive_letters: "C:, D:",
      },
    ],
    monitors: [
      {
        name: "LG UltraGear 27GR95QE",
        width: 2560,
        height: 1440,
        refresh_hz: 240,
      },
    ],
    os: {
      caption: "Microsoft Windows 11 Pro",
      display_version: "24H2",
      build_number: "26100.3476",
    },
  };
}

export async function verifyTweaks(): Promise<TweakWithStatus[]> {
  if (isTauriRuntime()) {
    return invoke<TweakWithStatus[]>("verify_tweaks");
  }
  return mockTweaksState.map((item) => ({ ...item }));
}

export async function runSystemDiagnostics(): Promise<SystemDiagnostics> {
  if (isTauriRuntime()) {
    return invoke<SystemDiagnostics>("run_system_diagnostics");
  }
  return {
    scanned_at: new Date().toISOString(),
    ok_count: 6,
    warn_count: 2,
    na_count: 1,
    items: [
      {
        id: "vbs_hvci",
        title: "VBS / Изоляция ядра",
        status: "warn",
        current_value: "Включено (HVCI)",
        summary_ru:
          "Может снижать FPS на 3–10%. Отключение ослабляет защиту ОС и иногда блокируется античитами.",
        where_to_fix: "Windows · Безопасность устройства → Изоляция ядра",
      },
      {
        id: "hags",
        title: "HAGS (планирование GPU)",
        status: "ok",
        current_value: "Включено",
        summary_ru:
          "Аппаратное планирование GPU активно (поддерживается генерация кадров).",
        where_to_fix: "Windows",
      },
      {
        id: "game_mode",
        title: "Игровой режим Windows",
        status: "ok",
        current_value: "Включено",
        summary_ru:
          "Game Mode снижает фоновую активность обновлений и уведомлений во время игры.",
        where_to_fix: "Windows",
      },
      {
        id: "windowed_opt",
        title: "Оптимизация игр в окне",
        status: "ok",
        current_value: "Включено",
        summary_ru:
          "Модель Flip Model активна — задержка в оконном режиме без рамок минимальна.",
        where_to_fix: "Windows",
      },
      {
        id: "monitor_hz",
        title: "Герцовка монитора",
        status: "ok",
        current_value: "240 Гц (макс. 240 Гц)",
        summary_ru:
          "Выбрана максимальная доступная частота обновления монитора.",
        where_to_fix: "Windows",
      },
      {
        id: "ram_xmp",
        title: "ОЗУ: XMP/EXPO и каналы",
        status: "ok",
        current_value: "DDR5 6000 MT/s · 2/4 слот.",
        summary_ru:
          "Память работает в многоканальном режиме выше базовой JEDEC-частоты.",
        where_to_fix: "BIOS",
      },
      {
        id: "rebar",
        title: "Resizable BAR",
        status: "na",
        current_value: "Н/Д",
        summary_ru:
          "Статус ReBAR не удалось безопасно прочитать без nvidia-smi.",
        where_to_fix: "BIOS · Above 4G Decoding + Re-Size BAR",
      },
      {
        id: "power_scheme",
        title: "Схема электропитания",
        status: "ok",
        current_value: "Сбалансированная",
        summary_ru:
          "Схема питания не ограничивает производительность режимом Power Saver.",
        where_to_fix: "Windows / вкладка Power",
      },
      {
        id: "overlays",
        title: "Фоновые оверлеи",
        status: "warn",
        current_value: "Discord, NVIDIA Overlay",
        summary_ru:
          "Оверлеи внедряются в рендер и могут добавлять микрофризы — отключите ненужные в настройках приложений.",
        where_to_fix: "Настройки приложений (Discord / NVIDIA / Game Bar)",
      },
    ],
  };
}

export async function getCpuTopology(): Promise<CpuTopology> {
  if (isTauriRuntime()) {
    return invoke<CpuTopology>("get_cpu_topology");
  }
  return {
    vendor: "amd",
    arch: "amd_x3d_single_ccd",
    arch_label: "AMD X3D · 1 CCD",
    cpu_name: "AMD Ryzen 7 7800X3D 8-Core Processor",
    physical_cores: 8,
    logical_threads: 16,
    p_cores: null,
    e_cores: null,
    is_x3d: true,
    form_factor: "desktop",
    gpu_name: "NVIDIA GeForce RTX 4070 SUPER",
  };
}

export async function proposeOfflinePowerPlan(
  goal: PowerPlanGoal
): Promise<AiPowerPlanProposal> {
  if (isTauriRuntime()) {
    return invoke<AiPowerPlanProposal>("propose_offline_power_plan", { goal });
  }
  return {
    goal,
    plan_name: `ForceOpti · ${goal}`,
    summary_ru: "Офлайн-пресет предпросмотра на базе Balanced.",
    active_scheme_guid: "381b4222-f694-41f0-9685-ff5bb260df2e",
    source: "offline",
    base_scheme_label: "Balanced",
    idle_behavior_ru:
      "Простой: сбрасывает частоты (мин. 5%), быстрый буст в нагрузке (EPP 0%).",
    warnings: [],
    topology: await getCpuTopology(),
    changes: [
      {
        key: "cpu_epp_c0_ac",
        alias: "PERFEPP",
        title_ru: "Энергопредпочтение EPP · Class 0 (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "36687f9e-e3a5-4dbf-b1dc-15eb381c6863",
        ac_or_dc: "ac",
        unit: "%",
        supported: true,
        current_value: 33,
        current_display: "33%",
        proposed_value: goal === "esports" ? 0 : 15,
        proposed_display: goal === "esports" ? "0%" : "15%",
        reason_ru: "Быстрый подъём частот без залипания в простое.",
      },
      {
        key: "cpu_min_ac",
        alias: "PROCTHROTTLEMIN",
        title_ru: "Минимальное состояние CPU (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964c",
        ac_or_dc: "ac",
        unit: "%",
        supported: true,
        current_value: 5,
        current_display: "5%",
        proposed_value: 5,
        proposed_display: "5%",
        reason_ru: "Сброс частот в простое.",
      },
    ],
  };
}

export async function proposeAiPowerPlan(
  goal: PowerPlanGoal,
  comment: string
): Promise<AiPowerPlanProposal> {
  if (isTauriRuntime()) {
    return invoke<AiPowerPlanProposal>("propose_ai_power_plan", {
      goal,
      comment,
    });
  }
  return {
    goal,
    plan_name: `ForceOpti · ${goal}`,
    summary_ru: "Профиль предпросмотра для Ryzen + NVMe.",
    active_scheme_guid: "381b4222-f694-41f0-9685-ff5bb260df2e",
    changes: [
      {
        key: "cpu_min_ac",
        title_ru: "Минимальное состояние CPU (от сети)",
        subgroup_guid: "54533251-82be-4824-96c1-47b60b740d00",
        setting_guid: "893dee8e-2bef-41e0-89c6-b55d0929964c",
        ac_or_dc: "ac",
        unit: "%",
        current_value: 5,
        current_display: "5%",
        proposed_value: goal === "esports" ? 100 : 10,
        proposed_display: goal === "esports" ? "100%" : "10%",
        reason_ru: "Снижает задержки переключения P-state при нагрузке.",
      },
      {
        key: "usb_suspend_ac",
        title_ru: "Временное отключение USB-портов (от сети)",
        subgroup_guid: "2a737441-1930-4402-8d77-b2bebba308a3",
        setting_guid: "48e6b7a6-50f5-4782-a5d4-53bb8f07e226",
        ac_or_dc: "ac",
        unit: "toggle",
        current_value: 1,
        current_display: "Разрешено (1)",
        proposed_value: 0,
        proposed_display: "Запрещено (0)",
        reason_ru: "Исключает микрозадержки USB-мыши и гарнитуры.",
      },
    ],
  };
}

export async function applyAiPowerPlan(
  proposal: AiPowerPlanProposal
): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("apply_ai_power_plan", { proposal });
  }
  mockPowerPlanState = {
    previous_scheme_guid: proposal.active_scheme_guid,
    created_scheme_guid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    plan_name: proposal.plan_name,
    created_at: new Date().toISOString(),
  };
  return {
    success: true,
    stdout: `[preview] Активирована схема '${proposal.plan_name}'`,
    stderr: "",
    executed_cmd: `powercfg /duplicatescheme SCHEME_CURRENT (${proposal.changes.length} параметров)`,
  };
}

export async function revertAiPowerPlan(): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("revert_ai_power_plan");
  }
  mockPowerPlanState = null;
  return {
    success: true,
    stdout: "[preview] Прежняя схема питания восстановлена.",
    stderr: "",
    executed_cmd: "powercfg /setactive <previous_guid>; powercfg /delete <created_guid>",
  };
}

export async function getAiPowerPlanState(): Promise<PowerPlanState | null> {
  if (isTauriRuntime()) {
    return invoke<PowerPlanState | null>("get_ai_power_plan_state");
  }
  return mockPowerPlanState;
}

export async function getUiPrefs(): Promise<UiPrefs> {
  if (isTauriRuntime()) {
    return invoke<UiPrefs>("get_ui_prefs");
  }
  return { ...mockUiPrefs };
}

export async function saveUiPrefs(prefs: UiPrefs): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_ui_prefs", { prefs });
  }
  mockUiPrefs = { ...prefs };
}

export async function analyzeProcesses(
  mode: CleanerMode
): Promise<AnalyzeProcessesResult> {
  if (isTauriRuntime()) {
    return invoke<AnalyzeProcessesResult>("analyze_processes", { mode });
  }
  if (mode === "ai" && !mockAiConfig.api_key.trim()) {
    throw new Error("Не указан API Key в настройках API Config.");
  }
  return {
    mode,
    total_scanned_groups: 24,
    summary_note:
      mode === "offline"
        ? "Offline-анализ (preview): проверено групп (>5 MB): 24, рекомендаций: 3."
        : `AI-анализ (${mockAiConfig.model}, preview): проверено 24 групп, рекомендаций: 3.`,
    recommendations: [
      {
        name: "OneDrive.exe",
        count: 1,
        memory_mb: 118.4,
        pids: [4120],
        verdict: "safe_kill",
        reason_ru: "Фоновая синхронизация OneDrive; можно закрыть перед игрой.",
      },
      {
        name: "GoogleUpdate.exe",
        count: 2,
        memory_mb: 34.2,
        pids: [5102, 5108],
        verdict: "safe_kill",
        reason_ru: "Фоновый сервис обновлений и телеметрии стороннего ПО.",
      },
      {
        name: "Discord.exe",
        count: 5,
        memory_mb: 412.6,
        pids: [6010, 6014, 6020, 6024, 6030],
        verdict: "optional",
        reason_ru:
          "Голосовой и текстовый клиент Discord; закройте, если не в звонке.",
      },
    ],
  };
}

export async function killSelectedProcesses(
  targets: KillProcessTarget[]
): Promise<KillProcessesResult> {
  if (isTauriRuntime()) {
    return invoke<KillProcessesResult>("kill_selected_processes", { targets });
  }
  const uniqueNames = Array.from(new Set(targets.map((t) => t.name)));
  return {
    killed_names: uniqueNames,
    killed_pids_count: targets.length,
    skipped_whitelisted: [],
    failed_names: [],
    freed_mb: 240.5,
    freed_label: "240.5 MB",
    log_summary: `[preview] Завершено процессов: ${targets.length} (${uniqueNames.join(", ")}), освобождено ~240.5 MB.`,
  };
}

let mockNvidiaStatus: NvidiaStatus = {
  available: true,
  driver_version: "566.36",
  driver_branch: "r565_00",
  status_message: "Профиль NVIDIA Base Profile загружен",
  has_baseline: false,
  baseline_created_at: null,
  settings: [
    {
      id: "shader_cache_size",
      title: "Shader Cache Size",
      drs_id_hex: "0x00AC8497",
      current_value: "driver_default",
      current_label: "Driver Default",
      raw_dword: null,
      hint_ru:
        "Увеличенный кэш (10 GB или Unlimited) снижает риск статтеров от повторной компиляции шейдеров в играх.",
      options: [
        { value: "driver_default", label: "Driver Default" },
        { value: "10gb", label: "10 GB" },
        { value: "unlimited", label: "Unlimited" },
      ],
    },
    {
      id: "power_management",
      title: "Power Management Mode",
      drs_id_hex: "0x1057EB71",
      current_value: "normal",
      current_label: "Normal",
      raw_dword: 5,
      hint_ru:
        "Режим Prefer Maximum Performance удерживает повышенные частоты и потребление GPU на рабочем столе; игровой пресет оставляет Normal.",
      options: [
        { value: "normal", label: "Normal" },
        { value: "prefer_max", label: "Prefer Max Performance" },
      ],
    },
    {
      id: "low_latency_mode",
      title: "Low Latency Mode",
      drs_id_hex: "0x007BA09E",
      current_value: "off",
      current_label: "Off",
      raw_dword: 0,
      hint_ru:
        "Ограничивает очередь предварительно подготовленных кадров CPU (Off = приложение, On = 1 кадр). Не влияет на игры, где уже включён NVIDIA Reflex.",
      options: [
        { value: "off", label: "Off" },
        { value: "on", label: "On" },
      ],
    },
    {
      id: "texture_filtering_quality",
      title: "Texture Filtering - Quality",
      drs_id_hex: "0x00CE2691",
      current_value: "quality",
      current_label: "Quality",
      raw_dword: 0,
      hint_ru:
        "High Performance включает оптимизации трилинейной и анизотропной фильтрации для максимального FPS без заметной потери чёткости.",
      options: [
        { value: "quality", label: "Quality" },
        { value: "performance", label: "Performance" },
        { value: "high_performance", label: "High Performance" },
      ],
    },
    {
      id: "threaded_optimization",
      title: "Threaded Optimization",
      drs_id_hex: "0x20C1221E",
      current_value: "auto",
      current_label: "Auto",
      raw_dword: 0,
      hint_ru:
        "Управление многопоточной обработкой драйвера (особенно актуально для OpenGL); Auto обычно оптимально для большинства игр.",
      options: [
        { value: "auto", label: "Auto" },
        { value: "on", label: "On" },
        { value: "off", label: "Off" },
      ],
    },
  ],
};

export async function getNvidiaStatus(): Promise<NvidiaStatus> {
  if (isTauriRuntime()) {
    return invoke<NvidiaStatus>("get_nvidia_status");
  }
  return {
    ...mockNvidiaStatus,
    settings: mockNvidiaStatus.settings.map((s) => ({
      ...s,
      options: s.options.map((o) => ({ ...o })),
    })),
  };
}

export async function applyNvidiaSetting(
  settingId: string,
  value: string
): Promise<NvidiaActionResult> {
  if (isTauriRuntime()) {
    return invoke<NvidiaActionResult>("apply_nvidia_setting", {
      settingId,
      value,
    });
  }
  mockNvidiaStatus = {
    ...mockNvidiaStatus,
    has_baseline: true,
    baseline_created_at:
      mockNvidiaStatus.baseline_created_at ?? new Date().toISOString(),
    settings: mockNvidiaStatus.settings.map((s) => {
      if (s.id !== settingId) return s;
      const opt = s.options.find((o) => o.value === value);
      return {
        ...s,
        current_value: value,
        current_label: opt?.label ?? value,
      };
    }),
  };
  return {
    success: true,
    warning: false,
    nvapi_status: 0,
    message_ru: `[preview] Настройка '${settingId}' установлена: ${value}`,
    status: await getNvidiaStatus(),
  };
}

export async function applyNvidiaGamingPreset(): Promise<NvidiaActionResult> {
  if (isTauriRuntime()) {
    return invoke<NvidiaActionResult>("apply_nvidia_gaming_preset");
  }
  const preset: Record<string, string> = {
    shader_cache_size: "10gb",
    texture_filtering_quality: "high_performance",
    low_latency_mode: "on",
    threaded_optimization: "auto",
  };
  for (const [id, val] of Object.entries(preset)) {
    await applyNvidiaSetting(id, val);
  }
  return {
    success: true,
    warning: false,
    nvapi_status: 0,
    message_ru: "[preview] Применён игровой пресет NVIDIA.",
    status: await getNvidiaStatus(),
  };
}

export async function restoreNvidiaBaseline(): Promise<NvidiaActionResult> {
  if (isTauriRuntime()) {
    return invoke<NvidiaActionResult>("restore_nvidia_baseline");
  }
  const defaults: Record<string, string> = {
    shader_cache_size: "driver_default",
    power_management: "normal",
    low_latency_mode: "off",
    texture_filtering_quality: "quality",
    threaded_optimization: "auto",
  };
  for (const [id, val] of Object.entries(defaults)) {
    await applyNvidiaSetting(id, val);
  }
  return {
    success: true,
    warning: false,
    nvapi_status: 0,
    message_ru: "[preview] Настройки NVIDIA восстановлены к исходным.",
    status: await getNvidiaStatus(),
  };
}

const mockAppPowerByExe: Record<string, NvidiaAppPowerMode> = {
  "cs2.exe": {
    exe_name: "cs2.exe",
    profile_found: true,
    profile_name: "Counter-strike 2",
    mode: "inherited",
    mode_label: "Как в глобальных",
    raw_dword: null,
    inherited_dword: 5,
    available: true,
    status_message: "Профиль игры найден в NVAPI DRS",
  },
  "rustclient.exe": {
    exe_name: "RustClient.exe",
    profile_found: true,
    profile_name: "RUST",
    mode: "inherited",
    mode_label: "Как в глобальных",
    raw_dword: null,
    inherited_dword: 5,
    available: true,
    status_message: "Профиль игры найден в NVAPI DRS",
  },
};

export async function getNvidiaAppPowerMode(
  exeName: string
): Promise<NvidiaAppPowerMode> {
  if (isTauriRuntime()) {
    return invoke<NvidiaAppPowerMode>("get_nvidia_app_power_mode", {
      exeName,
    });
  }
  const clean = exeName.trim() || "cs2.exe";
  const key = clean.toLowerCase();
  const existing = mockAppPowerByExe[key];
  if (existing) {
    return { ...existing };
  }
  return {
    exe_name: clean,
    profile_found: false,
    profile_name: null,
    mode: "inherited",
    mode_label: "Как в глобальных",
    raw_dword: null,
    inherited_dword: 5,
    available: true,
    status_message:
      "Отдельный профиль не найден — при сохранении будет создан пользовательский профиль",
  };
}

export async function setNvidiaAppPowerMode(
  exeName: string,
  mode: string
): Promise<NvidiaAppPowerActionResult> {
  if (isTauriRuntime()) {
    return invoke<NvidiaAppPowerActionResult>("set_nvidia_app_power_mode", {
      exeName,
      mode,
    });
  }
  const clean = exeName.trim() || "cs2.exe";
  const key = clean.toLowerCase();
  const label =
    mode === "prefer_max"
      ? "Prefer Maximum Performance"
      : mode === "normal"
        ? "Normal"
        : "Как в глобальных";
  const raw = mode === "prefer_max" ? 1 : mode === "normal" ? 5 : null;
  const updated: NvidiaAppPowerMode = {
    exe_name: clean,
    profile_found: mode !== "inherited" || Boolean(mockAppPowerByExe[key]?.profile_found),
    profile_name:
      mockAppPowerByExe[key]?.profile_name ??
      (mode !== "inherited" ? `ForceOpti · ${clean}` : null),
    mode,
    mode_label: label,
    raw_dword: raw,
    inherited_dword: 5,
    available: true,
    status_message: "Профиль игры найден в NVAPI DRS",
  };
  mockAppPowerByExe[key] = updated;
  return {
    success: true,
    warning: false,
    nvapi_status: 0,
    message_ru: `[preview] Профиль ${clean}: Power Management -> ${label}`,
    app_mode: { ...updated },
    status: await getNvidiaStatus(),
  };
}

export async function pickGameExecutable(): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>("pick_game_executable");
  }
  return null;
}

let mockNetworkOverview: NetworkOverview = {
  adapter: {
    name: "Ethernet",
    interface_description: "Realtek Gaming 2.5GbE Family Controller",
    interface_index: 12,
    connection_type: "Ethernet",
    link_speed: "1 Gbps",
    driver_version: "10.68.815.2023",
    driver_date: "2023-08-15",
    driver_age_years: 3.4,
    driver_outdated: true,
    eee_enabled: true,
    power_saving_enabled: false,
    power_saving_detail_ru: "EEE / Green Ethernet включено",
    power_saving_risk: true,
    dns_servers: ["192.168.1.1"],
    dns_preset: "dhcp",
    is_dhcp_dns: true,
    vpn_tun_active: false,
    vpn_tun_adapter: null,
    scanned_at: new Date().toISOString(),
  },
  adapter_error: null,
  tweaks: [
    {
      id: "net_disable_nagle",
      title: "Отключение алгоритма Nagle (TCPNoDelay / TcpAckFrequency)",
      description:
        "Выставляет TcpAckFrequency = 1 и TCPNoDelay = 1 для активных сетевых интерфейсов, снижая задержку отправки мелких TCP-пакетов в играх.",
      risk: "safe",
      enabled: false,
      status_checked: true,
      status_error: null,
      is_pre_existing: false,
      applied_by_app: false,
      verify_status: "INACTIVE",
      apply_cmd:
        "Set-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{GUID}' -Name 'TcpAckFrequency' -Type DWord -Value 1; Set-ItemProperty ... -Name 'TCPNoDelay' -Type DWord -Value 1",
      revert_cmd:
        "Remove-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{GUID}' -Name 'TcpAckFrequency','TCPNoDelay'",
      check_cmd: "(TcpAckFrequency -eq 1) -and (TCPNoDelay -eq 1)",
    },
    {
      id: "net_disable_power_saving",
      title: "Отключение энергосбережения сетевой карты (фикс обрывов)",
      description:
        "Выключает Energy-Efficient Ethernet (EEE), Power Saving Mode и отключение питания активного адаптера, устраняя кратковременные обрывы связи.",
      risk: "safe",
      enabled: false,
      status_checked: true,
      status_error: null,
      is_pre_existing: false,
      applied_by_app: false,
      verify_status: "INACTIVE",
      apply_cmd:
        "Set-NetAdapterAdvancedProperty -Name 'Ethernet' -RegistryKeyword '*EEE' -RegistryValue '0' -NoRestart",
      revert_cmd:
        "Set-NetAdapterAdvancedProperty -Name 'Ethernet' -RegistryKeyword '*EEE' -RegistryValue '1' -NoRestart",
      check_cmd: "(Get-NetAdapterAdvancedProperty ...).RegistryValue -eq '0'",
    },
    {
      id: "net_disable_throttling",
      title: "Отключение Network Throttling Windows",
      description:
        "Выставляет NetworkThrottlingIndex = 0xffffffff в Multimedia\\SystemProfile, снимая ограничение сетевого трафика при активном мультимедиа.",
      risk: "safe",
      enabled: false,
      status_checked: true,
      status_error: null,
      is_pre_existing: false,
      applied_by_app: false,
      verify_status: "INACTIVE",
      apply_cmd:
        'reg add "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" /v NetworkThrottlingIndex /t REG_DWORD /d 0xffffffff /f',
      revert_cmd:
        "Set-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile' -Name 'NetworkThrottlingIndex' -Type DWord -Value 10",
      check_cmd: "NetworkThrottlingIndex -eq 0xffffffff",
    },
  ],
};

export async function getNetworkOverview(): Promise<NetworkOverview> {
  if (isTauriRuntime()) {
    return invoke<NetworkOverview>("get_network_overview");
  }
  return {
    adapter: mockNetworkOverview.adapter
      ? {
          ...mockNetworkOverview.adapter,
          dns_servers: [...mockNetworkOverview.adapter.dns_servers],
        }
      : null,
    adapter_error: mockNetworkOverview.adapter_error,
    tweaks: mockNetworkOverview.tweaks.map((t) => ({ ...t })),
  };
}

export async function runNetworkPingTest(): Promise<NetworkPingReport> {
  if (isTauriRuntime()) {
    return invoke<NetworkPingReport>("run_network_ping_test");
  }
  return {
    tested_at: new Date().toISOString(),
    avg_ms: 14.2,
    jitter_ms: 1.8,
    loss_percent: 0,
    has_warning: false,
    local_tun_reply: false,
    targets: [
      {
        host: "1.1.1.1",
        label: "Cloudflare",
        sent: 10,
        received: 10,
        loss_percent: 0,
        avg_ms: 11.4,
        min_ms: 10,
        max_ms: 14,
        jitter_ms: 1.3,
        warning: false,
      },
      {
        host: "8.8.8.8",
        label: "Google",
        sent: 10,
        received: 10,
        loss_percent: 0,
        avg_ms: 17.0,
        min_ms: 15,
        max_ms: 21,
        jitter_ms: 2.3,
        warning: false,
      },
    ],
  };
}

export async function applyNetworkTweak(id: string): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("apply_network_tweak", { id });
  }
  const t = mockNetworkOverview.tweaks.find((item) => item.id === id);
  if (!t) {
    return {
      success: false,
      stdout: "",
      stderr: `Сетевой твик '${id}' не найден.`,
      executed_cmd: "",
    };
  }
  t.enabled = true;
  t.applied_by_app = true;
  t.verify_status = "VERIFIED";
  if (id === "net_disable_power_saving" && mockNetworkOverview.adapter) {
    mockNetworkOverview.adapter.eee_enabled = false;
    mockNetworkOverview.adapter.power_saving_risk = false;
    mockNetworkOverview.adapter.power_saving_detail_ru =
      "EEE отключено · Отключение питания запрещено";
  }
  return {
    success: true,
    stdout: `[preview] Сетевой твик '${t.title}' применён.`,
    stderr: "",
    executed_cmd: t.apply_cmd,
  };
}

export async function revertNetworkTweak(id: string): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("revert_network_tweak", { id });
  }
  const t = mockNetworkOverview.tweaks.find((item) => item.id === id);
  if (!t) {
    return {
      success: false,
      stdout: "",
      stderr: `Сетевой твик '${id}' не найден.`,
      executed_cmd: "",
    };
  }
  t.enabled = false;
  t.applied_by_app = false;
  t.verify_status = t.is_pre_existing ? "DRIFT" : "INACTIVE";
  if (id === "net_disable_power_saving" && mockNetworkOverview.adapter) {
    mockNetworkOverview.adapter.eee_enabled = true;
    mockNetworkOverview.adapter.power_saving_risk = true;
    mockNetworkOverview.adapter.power_saving_detail_ru =
      "EEE / Green Ethernet включено";
  }
  return {
    success: true,
    stdout: `[preview] Сетевой твик '${t.title}' откачен.`,
    stderr: "",
    executed_cmd: t.revert_cmd,
  };
}

export async function flushNetworkDns(): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("flush_network_dns");
  }
  return {
    success: true,
    stdout: "[preview] Кэш сопоставителя DNS успешно очищен.",
    stderr: "",
    executed_cmd: "ipconfig /flushdns",
  };
}

export async function setNetworkDnsPreset(
  preset: DnsPresetId
): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("set_network_dns_preset", { preset });
  }
  if (mockNetworkOverview.adapter) {
    mockNetworkOverview.adapter.dns_preset = preset;
    mockNetworkOverview.adapter.is_dhcp_dns = preset === "dhcp";
    mockNetworkOverview.adapter.dns_servers =
      preset === "cloudflare"
        ? ["1.1.1.1", "1.0.0.1"]
        : preset === "google"
          ? ["8.8.8.8", "8.8.4.4"]
          : ["192.168.1.1"];
  }
  const cmd =
    preset === "cloudflare"
      ? "Set-DnsClientServerAddress -InterfaceIndex 12 -ServerAddresses @('1.1.1.1','1.0.0.1')"
      : preset === "google"
        ? "Set-DnsClientServerAddress -InterfaceIndex 12 -ServerAddresses @('8.8.8.8','8.8.4.4')"
        : "Set-DnsClientServerAddress -InterfaceIndex 12 -ResetServerAddresses";
  return {
    success: true,
    stdout: `[preview] DNS переключён на ${preset}.`,
    stderr: "",
    executed_cmd: cmd,
  };
}
