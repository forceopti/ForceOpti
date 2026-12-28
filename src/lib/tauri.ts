import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AiConfig,
  AiConnectionTestResult,
  AiProviderPreset,
  AnalyzeProcessesResult,
  CleanerMode,
  CommandResult,
  KillProcessesResult,
  SystemStats,
  TweakWithStatus,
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
    risk: "safe",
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
  },
  {
    id: "network_flush_dns",
    title: "Сброс DNS-кэша системы",
    description:
      "Очищает локальный кэш DNS-клиента Windows, устраняя устаревшие записи маршрутизации и задержки разрешения имён.",
    category: "Network",
    risk: "safe",
    kind: "action",
    requires_reboot: false,
    apply_cmd: "Clear-DnsClientCache; Write-Output 'DNS-кэш успешно очищен.'",
    revert_cmd:
      "Write-Output 'DNS-кэш наполняется системой автоматически при обращении к сети.'",
    check_cmd: "$false",
    enabled: false,
    status_checked: true,
    status_error: null,
    is_pre_existing: false,
    applied_by_app: false,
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
  return {
    success: true,
    stdout: `[preview] Твик '${target.id}' откачен`,
    stderr: "",
    executed_cmd: target.revert_cmd,
  };
}

export async function createRestorePoint(label: string): Promise<CommandResult> {
  if (isTauriRuntime()) {
    return invoke<CommandResult>("create_restore_point", { label });
  }
  const cmd = `Enable-ComputerRestore -Drive "$env:SystemDrive\\"; Checkpoint-Computer -Description '${label}' -RestorePointType 'MODIFY_SETTINGS'`;
  return {
    success: false,
    stdout: "",
    stderr:
      "Предпросмотр в браузере: создание точки восстановления доступно только в приложении Tauri с правами администратора.",
    executed_cmd: cmd,
  };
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
  names: string[]
): Promise<KillProcessesResult> {
  if (isTauriRuntime()) {
    return invoke<KillProcessesResult>("kill_selected_processes", { names });
  }
  return {
    killed_names: names,
    killed_pids_count: names.length * 2,
    skipped_whitelisted: [],
    failed_names: [],
    freed_mb: 240.5,
    freed_label: "240.5 MB",
    log_summary: `[preview] Завершено процессов: ${names.length * 2} (${names.join(", ")}), освобождено ~240.5 MB.`,
  };
}
